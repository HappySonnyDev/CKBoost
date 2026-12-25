import type {ccc as Ccc} from "@ckb-ccc/connector-react";
import {AchievementDataVec,ConnectedTypeID,ProtocolData,UserData} from "ssri-ckboost/types";
import publicQa from "@/config/qa/ckboost-testnet-admin-v4.json";
import {adminUsersFixture} from "./admin-users-fixtures";
import type {QaFirstSubmissionEligibility, QaFirstSubmissionClaimOptions} from "../qa-achievements-model";
import type {QaFirstSubmissionRead, QaFirstSubmissionReadOptions} from "../qa-achievements-reader";

// Pure eligibility/current-state rules are covered independently by the real
// model, eligibility and reader suites. This transaction suite uses honest
// synthetic canonical code parents and injected reads, never fake live pins.
let mockRuntime: typeof publicQa | null = null;
let mockRead: (options: QaFirstSubmissionReadOptions) => Promise<QaFirstSubmissionRead>;
jest.mock("@ckb-ccc/connector-react", () => ({ccc: jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({getIsolatedRuntime: () => mockRuntime}));
jest.mock("../qa-achievements-reader", () => ({
  readQaFirstSubmissionEligibility: (options: QaFirstSubmissionReadOptions) => mockRead(options),
}));

// Resolve both modules after each reset so the signer spy and receipt cache
// belong to the same simulated browser session as the code under test.
function mockCcc() {
  return jest.requireMock<{ccc: typeof Ccc}>("@ckb-ccc/connector-react").ccc;
}
function loadClaimApi() {
  return jest.requireActual<typeof import("../qa-achievements-claim-transactions")>("../qa-achievements-claim-transactions");
}

function mockEligibility(scope: ReadScope, definition: Ccc.Cell, user: Ccc.Cell): QaFirstSubmissionEligibility {
  const ccc = mockCcc();
  const point = (cell: Ccc.Cell) => `${cell.outPoint.txHash}:${ccc.numToHex(cell.outPoint.index)}`;
  const {submission_records} = UserData.decode(user.outputData);
  const entry = AchievementDataVec.decode(definition.outputData).find(e => e.achievement_title === "First Submission");
  const userType = user.cellOutput.type!, userTypeHash = userType.hash(), definitionTypeHash = definition.cellOutput.type!.hash();
  const claimed = !!entry?.receiver_user_record_vec.some(r => r.receiver_user_type_hash === userTypeHash);
  const published = scope.protocol.protocol_config.achievement_type_hashes.includes(definitionTypeHash);
  return {
    schema: "ckboost-qa-first-submission-eligibility/v1",
    profileHash: ccc.hexFrom(publicQa.profileHash), protocolHash: ccc.hexFrom(publicQa.protocol.typeHash),
    protocolOutPoint: point(scope.protocolCell), protocolDataHash: ccc.hashCkb(scope.protocolCell.outputData),
    walletLockHash: scope.walletLock.hash(), userTypeId: ccc.hexFrom(ConnectedTypeID.decode(userType.args).type_id),
    userTypeHash, userOutPoint: point(user), userDataHash: ccc.hashCkb(user.outputData),
    userCellOutputHash: ccc.hashCkb(user.cellOutput.toBytes()), definitionTypeHash, definitionOutPoint: point(definition),
    definitionDataHash: ccc.hashCkb(definition.outputData), definitionCellOutputHash: ccc.hashCkb(definition.cellOutput.toBytes()),
    submissionCount: submission_records.length, claimed, eligible: published && !!entry && !claimed && submission_records.length > 0,
    reason: !published || !entry ? "not-published" : claimed ? "already-claimed" : submission_records.length ? "eligible" : "no-submissions",
  };
}

function mockClaim(scope: ReadScope, definition: Ccc.Cell, user: Ccc.Cell, time: Ccc.NumLike,
  options: QaFirstSubmissionClaimOptions = {}) {
  const ccc = mockCcc(), eligibility = mockEligibility(scope, definition, user);
  if (options.expectedEligibility && JSON.stringify(eligibility) !== JSON.stringify(options.expectedEligibility))
    throw Error("Eligibility snapshot changed");
  if (!eligibility.eligible) throw Error("Claim is not eligible: " + eligibility.reason);
  const definitions = AchievementDataVec.decode(definition.outputData);
  definitions.find(e => e.achievement_title === "First Submission")!.receiver_user_record_vec.push({
    receiver_user_type_hash: eligibility.userTypeHash, granted_at: ccc.numFrom(time),
  });
  return {eligibility, definitions, outputData: ccc.hexFrom(AchievementDataVec.encode(definitions)), grantedAt: String(time)};
}
type WinProof = import("../qa-first-win-eligibility").QaFirstWinEligibility;
type TelegramProof = import("../qa-telegram-badge-eligibility").QaTelegramBadgeProof;
type ReadScope = import("../profile-model").ProfileReadScope;
let mockWinOverrides: Partial<WinProof> = {};
let mockTelegramOverrides: Partial<TelegramProof> = {};
function mockWinProof(scope: ReadScope): WinProof {
  return {eligible: true, earnedAt: 1796499900000, lockHash: scope.lockHash, userTypeId: h(801),
    campaignTypeId: h(802), stateTypeHash: h(810), publicationTxHash: h(811), ...mockWinOverrides};
}
jest.mock("../qa-first-win-eligibility", () => ({
  readQaFirstWinEligibility: async (scope: ReadScope) => mockWinProof(scope),
  assertQaFirstWinEligibility: (proof: WinProof) => {
    if (!proof.eligible) throw Error("No verified win");
  },
}));
function mockTelegramProof(scope: ReadScope): TelegramProof {
  return {eligible: true, earnedAt: 1796499900000, verificationTxHash: h(821), lockHash: scope.lockHash,
    userTypeId: h(801), ...mockTelegramOverrides};
}
function mockAssertTelegramProof(proof: TelegramProof, user: Ccc.Cell) {
  if (!proof.eligible || proof.lockHash !== user.cellOutput.lock.hash() ||
      proof.userTypeId !== ConnectedTypeID.decode(user.cellOutput.type!.args).type_id ||
      !UserData.decode(user.outputData).verification_data.telegram_personal_chat_id)
    throw Error("No verified Telegram proof");
}
jest.mock("../qa-telegram-badge-eligibility", () => ({
  readQaTelegramBadgeProof: async (scope: ReadScope) => mockTelegramProof(scope),
  assertQaTelegramBadgeProof: mockAssertTelegramProof,
}));
function mockWinDefinition(_scope: ReadScope, definition: Ccc.Cell) {
  const entries = AchievementDataVec.decode(definition.outputData);
  const titles = ["First Submission", "First Quest Win", "Telegram Verification"];
  if (![2, 3].includes(entries.length) || entries.some((entry, i) =>
    entry.achievement_title !== titles[i] || entry.achievement_metadata !== ""))
    throw Error("Missing registered win definition");
  return entries;
}
function mockTelegramDefinition(scope: ReadScope, definition: Ccc.Cell) {
  const entries = mockWinDefinition(scope, definition);
  if (entries.length !== 3) throw Error("Missing registered Telegram definition");
  return entries;
}
function mockTelegramClaim(scope: ReadScope, definition: Ccc.Cell, user: Ccc.Cell, time: string,
  proof: TelegramProof, expected?: unknown) {
  const ccc = mockCcc();
  mockAssertTelegramProof(proof, user);
  const entries = mockTelegramDefinition(scope, definition);
  const eligibility = {...mockEligibility(scope, definition, user), schema: "ckboost-qa-telegram-badge-eligibility/v1",
    eligible: true, claimed: false, reason: "eligible"};
  const records = entries[2].receiver_user_record_vec;
  if (records.some(record => record.receiver_user_type_hash === eligibility.userTypeHash) ||
      BigInt(time) < BigInt(Math.floor(proof.earnedAt / 1000)) ||
      expected && JSON.stringify(eligibility) !== JSON.stringify(expected)) throw Error("Invalid Telegram eligibility");
  records.push({receiver_user_type_hash: eligibility.userTypeHash, granted_at: BigInt(time)});
  return {eligibility, definitions: entries, outputData: ccc.hexFrom(AchievementDataVec.encode(entries)), grantedAt: String(time)};
}
function mockWinClaim(scope: ReadScope, definition: Ccc.Cell, user: Ccc.Cell, time: string, proof: WinProof, expected?: unknown) {
  const ccc = mockCcc();
  const entries = mockWinDefinition(scope, definition);
  const eligibility = {...mockEligibility(scope, definition, user), schema: "ckboost-qa-first-quest-win-eligibility/v1",
    eligible: true, claimed: false, reason: "eligible"};
  if (!proof.eligible || entries[1].receiver_user_record_vec.length || expected && JSON.stringify(eligibility) !== JSON.stringify(expected))
    throw Error("Invalid win eligibility");
  entries[1].receiver_user_record_vec.push({receiver_user_type_hash: eligibility.userTypeHash, granted_at: BigInt(time)});
  return {eligibility, definitions: entries, outputData: ccc.hexFrom(AchievementDataVec.encode(entries)), grantedAt: String(time)};
}
jest.mock("../qa-achievements-model", () => ({
  ...jest.requireActual("../qa-achievements-model"),
  makeQaFirstWinClaim: mockWinClaim,
  validateQaFirstWinDefinition: mockWinDefinition,
  makeQaTelegramBadgeClaim: mockTelegramClaim,
  validateQaTelegramDefinition: mockTelegramDefinition,
  makeQaFirstSubmissionClaim: mockClaim,
  validateQaFirstSubmissionClaim: (scope: ReadScope, before: Ccc.Cell, after: Ccc.Cell,
    user: Ccc.Cell, time: string, options: QaFirstSubmissionClaimOptions) => {
    const value = mockClaim(scope, before, user, time, options);
    if (after.outputData !== value.outputData) throw Error("Receiver delta changed");
    return value;
  },
}));
const h=(n:number)=>`0x${n.toString(16).padStart(64,"0")}` as Ccc.Hex;
function fixture(){
 const ccc = mockCcc(), api = loadClaimApi();
 const owner=ccc.Script.from({codeHash:"0xf329effd1c475a2978453c8600e1eaf0bc2087ee093c3ee64cc96ec6847752cb",hashType:"type",args:"0x1270de01d042a23bfab1dc06375138b48ea03d006900"}),wallet=ccc.Script.from({...owner,args:"0x121eed0a14e8cc8d5f81e2a82abc4e8f70bc772d4400"}),address=ccc.Address.from({script:wallet,prefix:"ckt"}).toString(),parents=new Map<string,Ccc.ClientTransactionResponse>(),live=new Map<string,Ccc.Cell>(),key=(p:Ccc.OutPointLike)=>ccc.hexFrom(ccc.OutPoint.from(p).toBytes());let seq=600,currentActor=owner,highWater=0,activeReads=0;const header=(n:bigint)=>({number:n,hash:h(Number(n)),timestamp:1796500000000n} as Ccc.ClientBlockHeader);
 function add(tx:Ccc.Transaction,block=1n){parents.set(tx.hash(),{transaction:tx,status:"committed",blockNumber:block,blockHash:header(block).hash} as Ccc.ClientTransactionResponse);const cells=tx.outputs.map((o,i)=>ccc.Cell.from({outPoint:{txHash:tx.hash(),index:i},cellOutput:o,outputData:tx.outputsData[i]}));cells.forEach(c=>live.set(key(c.outPoint),c));return cells;}
 function state(output:Ccc.CellOutputLike,data:Ccc.Hex,block=1n){return add(ccc.Transaction.from({inputs:[{previousOutput:{txHash:h(++seq),index:0}}],outputs:[output],outputsData:[data]}),block)[0];}
 let current = {...publicQa.current.testnet};
 const codes: Record<string, Ccc.Cell> = {};
 for (const name of ["ckboostAchievementType", "ckboostProtocolLock", "ckboostProtocolType", "ckboostUserType"] as const) {
   const input = ccc.CellInput.from({previousOutput: {txHash: h(++seq), index: 0}});
   const type = {codeHash: "0x00000000000000000000000000000000000000000000000000545950455f4944",
     hashType: "type" as const, args: ccc.hashTypeId(input, 0)};
   const data = ccc.hexFrom(new Uint8Array([127, 69, 76, 70, seq % 256]));
   const cell = add(ccc.Transaction.from({inputs: [input], outputs: [{lock: owner, type}], outputsData: [data]}))[0];
   codes[name] = cell;
   current = {...current, [name]: {...current[name], transactionHash: cell.outPoint.txHash, index: "0x0",
     typeHash: cell.cellOutput.type!.hash(), dataHash: ccc.hashCkb(data), contractSize: 5, isTypeId: true}};
 }
 const connection=(id:Ccc.Hex)=>ccc.hexFrom(ConnectedTypeID.encode({type_id:id,connected_key:publicQa.protocol.typeHash})),lock={codeHash:"0xe91b5a78463c293318331c21d372e031eb9ffad87b379fbe0563222fcdd28815",hashType:"type" as const,args:connection(owner.hash())};let definition=state({lock,type:{codeHash:current.ckboostAchievementType.typeHash,hashType:"type",args:connection(h(800))}},ccc.hexFrom(AchievementDataVec.encode([{achievement_title:"First Submission",achievement_metadata:"",receiver_user_record_vec:[]}]))),user=state({capacity:100000000000n,lock:wallet,type:{codeHash:publicQa.current.testnet.ckboostUserType.typeHash,hashType:"type",args:connection(h(801))}},ccc.hexFrom(UserData.encode({verification_data:{telegram_personal_chat_id:0,identity_verification_data:"0x"},total_points_earned:1,last_activity_timestamp:1796400000,last_bonus_streak_at:0,profile_data:[],submission_records:[{campaign_type_id:h(802),quest_id:1,submission_timestamp:1796300000,submission_content:"public-submission"}]})));
 const data=ProtocolData.decode(ProtocolData.encode(adminUsersFixture().protocol));data.protocol_config.admin_lock_hash_vec=[owner.hash()];data.protocol_config.achievement_type_hashes=[definition.cellOutput.type!.hash()];data.last_updated=1796400000n;let protocol=state({capacity:200000000000n,lock,type:publicQa.protocol.typeScript as Ccc.ScriptLike},ccc.hexFrom(ProtocolData.encode(data))),adminNative=state({capacity:800000000000n,lock:owner},"0x"),contributorNative=state({capacity:100000000000n,lock:wallet},"0x");mockRuntime={...publicQa,current:{...publicQa.current,testnet:current}};
 async function tracked<T>(fn:()=>T){activeReads++;highWater=Math.max(highWater,activeReads);try{await Promise.resolve();await Promise.resolve();return fn();}finally{activeReads--;}}
 const client={url:"https://testnet.ckbapp.dev/",addressPrefix:"ckt",getTransactionNoCache:jest.fn(async(hash:Ccc.Hex)=>tracked(()=>parents.get(hash))),getHeaderByNumberNoCache:jest.fn(async(n:Ccc.NumLike)=>tracked(()=>header(ccc.numFrom(n)))),getTipHeader:jest.fn(async()=>tracked(()=>header(30n))),getCellLiveNoCache:jest.fn(async(p:Ccc.OutPointLike)=>tracked(()=>live.get(key(p)))),findCellsPagedNoCache:jest.fn(async(search:Ccc.ClientIndexerSearchKeyLike)=>tracked(()=>({cells:[...live.values()].filter(c=>search.scriptType==="lock"?c.cellOutput.lock.eq(search.script):c.cellOutput.type?.eq(search.script)),lastCursor:"end"}))),estimateCycles:jest.fn(async()=>1000n),sendTransactionNoCache:jest.fn(async(t:Ccc.TransactionLike)=>ccc.Transaction.from(t).hash()),sendTransaction:jest.fn(async function(this:Ccc.Client,t:Ccc.TransactionLike){return this.sendTransactionNoCache(t);})} as unknown as Ccc.Client;
 const signer={client,getRecommendedAddressObj:jest.fn(async()=>ccc.Address.fromScript(currentActor,client)),prepareTransaction:jest.fn(async(t:Ccc.TransactionLike)=>ccc.Transaction.from(t)),signOnlyTransaction:jest.fn(async(value:Ccc.TransactionLike)=>{const tx=ccc.Transaction.from(value).clone(),index=currentActor.eq(owner)?1:2,bytes=new Uint8Array(85),view=new DataView(bytes.buffer);[85,16,85,85,65].forEach((n,i)=>view.setUint32(i*4,n,true));bytes.fill(index+10,20,84);const w=ccc.WitnessArgs.fromBytes(tx.witnesses[index]);w.lock=ccc.hexFrom(bytes);tx.witnesses[index]=ccc.hexFrom(w.toBytes());return tx;}),signTransaction:jest.fn(async()=>{throw Error("full signing must not be called");})} as unknown as Ccc.Signer;
 jest.spyOn(ccc.Signer,"verifyMessage").mockResolvedValue(true);const values=new Map<string,string>(),storage={getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>{values.set(k,v);},removeItem:(k:string)=>{values.delete(k);}};
 mockRead = async options => {
   if (await options.assertCurrent?.() === false) throw Error("Stale reader");
   const {makeProfileReadScope} = jest.requireActual<typeof import("../profile-model")>("../profile-model");
   const scope = makeProfileReadScope(options.client, protocol, ccc.Address.fromScript(wallet, options.client), "testnet");
   if (!scope.protocol.protocol_config.admin_lock_hash_vec.includes(owner.hash())) throw Error("Current Admin revoked");
   return {scope, definitionCell: definition, userCell: user, eligibility: mockEligibility(scope, definition, user)};
 };
 function commit(r:{transactionHex:Ccc.Hex},block=10n){const tx=ccc.Transaction.fromBytes(r.transactionHex);tx.inputs.forEach(i=>live.delete(key(i.previousOutput)));const cells=add(tx,block);definition=cells[0];adminNative=cells[1];contributorNative=cells[2];return cells;}
 const actor=(role:"admin"|"contributor"|"other")=>{currentActor=role==="admin"?owner:role==="contributor"?wallet:ccc.Script.from({...owner,args:"0x12"+"99".repeat(20)+"00"});};
 return{ccc,api,owner,wallet,address,client,signer,parents,live,key,header,state,add,storage,values,codes,commit,actor,get protocol(){return protocol;},set protocol(c:Ccc.Cell){protocol=c;},get definition(){return definition;},set definition(c:Ccc.Cell){definition=c;},get user(){return user;},set user(c:Ccc.Cell){user=c;},get adminNative(){return adminNative;},get contributorNative(){return contributorNative;},set contributorNative(c:Ccc.Cell){contributorNative=c;},get highWater(){return highWater;}};
}
beforeEach(() => {
  jest.resetModules();
  mockRuntime = null;
  mockWinOverrides = {};
  mockTelegramOverrides = {};
  jest.spyOn(Date, "now").mockReturnValue(1796500000000);
});
afterEach(() => jest.restoreAllMocks());
async function adminSigned(f:ReturnType<typeof fixture>){const p=await f.api.prepareQaAchievementClaim(f.signer,f.address,()=>true,f.storage);return f.api.signQaAchievementClaimAdmin(f.signer,p,()=>true,f.storage);}

test("the First Submission preview authenticates the saved administrator signature, costs and badge type", async () => {
  const f = fixture();
  const receipt = await adminSigned(f);
  const verify = f.api.verifyQaFirstSubmissionClaimReceipt;
  await expect(verify(receipt, f.client)).resolves.toBeUndefined();
  for (const change of [{ feeShannons: "0" }, { adminLockHash: "0x00" }, { phase: "unknown" },
    { schema: "ckboost-qa-first-quest-win-receipt/v1" }, { adminSignedTransactionHex: "0x00" }]) {
    await expect(verify({ ...receipt, ...change } as typeof receipt, f.client)).rejects.toThrow();
  }
  expect(f.signer.signOnlyTransaction).toHaveBeenCalledTimes(1);
  expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();
});
async function bothSigned(f:ReturnType<typeof fixture>){const first=await adminSigned(f);f.actor("contributor");const both=await f.api.signQaAchievementClaimContributor(f.signer,f.address,()=>true,f.storage);return{first,both};}
test("read-only preview fixes receiver, actual56 storage, full Admin refund and contributor-funded fee before either signature",async()=>{const f=fixture(),p=await f.api.prepareQaAchievementClaim(f.signer,f.address,()=>true,f.storage),tx=f.ccc.Transaction.fromBytes(p.transactionHex),after=AchievementDataVec.decode(tx.outputsData[0]);expect(p.storageIncreaseShannons).toBe("5600000000");expect(tx.outputs[0].capacity).toBe(33400000000n);expect(tx.outputs[1].eq(f.adminNative.cellOutput)).toBe(true);expect(f.contributorNative.cellOutput.capacity-tx.outputs[2].capacity).toBe(5600000000n+BigInt(p.feeShannons));expect(after[0].receiver_user_record_vec).toEqual([{receiver_user_type_hash:f.user.cellOutput.type!.hash(),granted_at:1796500000n}]);expect(p.adminWitnessIndex).toBe(1);expect(p.contributorWitnessIndex).toBe(2);expect(f.signer.signOnlyTransaction).not.toHaveBeenCalled();expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();expect(f.highWater).toBeLessThanOrEqual(4);});
test("Admin signs only its group, Contributor keeps exact Admin witness and raw body, and nothing sends implicitly",async()=>{const f=fixture(),{first,both}=await bothSigned(f),a=f.ccc.Transaction.fromBytes(first.transactionHex),b=f.ccc.Transaction.fromBytes(both.transactionHex);expect(first.phase).toBe("admin-signed");expect(both.phase).toBe("contributor-signed");expect(both.adminSignedTransactionHex).toBe(first.transactionHex);expect(a.hash()).toBe(b.hash());expect(a.witnesses[1]).toBe(b.witnesses[1]);expect(a.witnesses[2]).not.toBe(b.witnesses[2]);expect(f.signer.signOnlyTransaction).toHaveBeenCalledTimes(2);expect(f.signer.signTransaction).not.toHaveBeenCalled();expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();});
test.each(["not-admin","wrong-target","no-submission","already-claimed","unregistered","missing-code"])("rejects %s before any wallet signature",async mode=>{const f=fixture();if(mode==="not-admin")f.actor("other");if(mode==="wrong-target")f.address=f.ccc.Address.fromScript(f.owner,f.client).toString();if(mode==="no-submission"){const d=UserData.decode(f.user.outputData);d.submission_records=[];f.user.outputData=f.ccc.hexFrom(UserData.encode(d));}if(mode==="already-claimed"){const d=AchievementDataVec.decode(f.definition.outputData);d[0].receiver_user_record_vec.push({receiver_user_type_hash:f.user.cellOutput.type!.hash(),granted_at:1796400000n});f.definition.outputData=f.ccc.hexFrom(AchievementDataVec.encode(d));}if(mode==="unregistered"){const d=ProtocolData.decode(f.protocol.outputData);d.protocol_config.achievement_type_hashes=[];f.protocol.outputData=f.ccc.hexFrom(ProtocolData.encode(d));}if(mode==="missing-code")f.live.delete(f.key(f.codes.ckboostAchievementType.outPoint));await expect(f.api.prepareQaAchievementClaim(f.signer,f.address,()=>true,f.storage)).rejects.toThrow();expect(f.signer.signOnlyTransaction).not.toHaveBeenCalled();expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();});
test("wrong contributor and changed current User/definition/Protocol block the second signature",async()=>{for(const mode of ["actor","user","definition","protocol"]){jest.resetModules();const f=fixture();await adminSigned(f);f.actor(mode==="actor"?"other":"contributor");if(mode==="user"){const d=UserData.decode(f.user.outputData);d.total_points_earned=2n;f.user.outputData=f.ccc.hexFrom(UserData.encode(d));}if(mode==="definition"){const d=AchievementDataVec.decode(f.definition.outputData);d[0].achievement_metadata="changed";f.definition.outputData=f.ccc.hexFrom(AchievementDataVec.encode(d));}if(mode==="protocol"){const d=ProtocolData.decode(f.protocol.outputData);d.last_updated=1796500001n;f.protocol.outputData=f.ccc.hexFrom(ProtocolData.encode(d));}await expect(f.api.signQaAchievementClaimContributor(f.signer,f.address,()=>true,f.storage)).rejects.toThrow();expect(f.signer.signOnlyTransaction).toHaveBeenCalledTimes(1);expect(f.api.readQaAchievementClaimReceipt(f.address,f.storage)?.phase).toBe("admin-signed");expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();}});
test.each(["body","Admin-witness"])("Contributor prepare changing %s refuses the wallet prompt",async mode=>{const f=fixture();await adminSigned(f);f.actor("contributor");jest.mocked(f.signer.prepareTransaction).mockImplementation(async value=>{const t=f.ccc.Transaction.from(value).clone();if(mode==="body")t.outputs[2].capacity--;else t.witnesses[1]=f.ccc.hexFrom(f.ccc.WitnessArgs.from({lock:new Uint8Array(85)}).toBytes());return t;});await expect(f.api.signQaAchievementClaimContributor(f.signer,f.address,()=>true,f.storage)).rejects.toThrow(/frozen body|another input/);expect(f.signer.signOnlyTransaction).toHaveBeenCalledTimes(1);expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();});
test("a Contributor wallet that overwrites Admin signature is never saved as fully signed",async()=>{const f=fixture();await adminSigned(f);f.actor("contributor");const sign=jest.mocked(f.signer.signOnlyTransaction).getMockImplementation()!;jest.mocked(f.signer.signOnlyTransaction).mockImplementation(async value=>{const t=await sign(value);t.witnesses[1]=f.ccc.hexFrom(f.ccc.WitnessArgs.from({lock:new Uint8Array(85)}).toBytes());return t;});await expect(f.api.signQaAchievementClaimContributor(f.signer,f.address,()=>true,f.storage)).rejects.toThrow(/another input/);expect(f.api.readQaAchievementClaimReceipt(f.address,f.storage)?.phase).toBe("admin-signed");expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();});
test("failed signature recovery rejects the authorization before persistence or broadcast",async()=>{const f=fixture(),p=await f.api.prepareQaAchievementClaim(f.signer,f.address,()=>true,f.storage);jest.spyOn(f.ccc.Signer,"verifyMessage").mockResolvedValue(false);await expect(f.api.signQaAchievementClaimAdmin(f.signer,p,()=>true,f.storage)).rejects.toThrow(/EVM signature/);expect(f.api.readQaAchievementClaimReceipt(f.address,f.storage)).toBeNull();expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();});
test("storage failure before Admin signing blocks prompt; after signing retains public recovery bytes without send",async()=>{const f=fixture(),p=await f.api.prepareQaAchievementClaim(f.signer,f.address,()=>true,f.storage),blocked={...f.storage,setItem:()=>{throw Error("Quota");}};await expect(f.api.signQaAchievementClaimAdmin(f.signer,p,()=>true,blocked)).rejects.toThrow(/Quota/);expect(f.signer.signOnlyTransaction).not.toHaveBeenCalled();const failAfter={...f.storage,setItem:(k:string,v:string)=>{if(k.endsWith(":probe"))f.storage.setItem(k,v);else throw Error("Receipt failed");}};await expect(f.api.signQaAchievementClaimAdmin(f.signer,p,()=>true,failAfter)).rejects.toThrow(/Receipt failed/);expect(f.api.readQaAchievementClaimReceipt(f.address,f.storage)?.phase).toBe("admin-signed");expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();});
test("single broadcast persists attempt before lost ACK, never sends twice, and exact committed claim confirms",async()=>{const f=fixture(),{both}=await bothSigned(f);jest.mocked(f.client.sendTransactionNoCache).mockImplementation(async()=>{expect(f.api.readQaAchievementClaimReceipt(f.address,f.storage)?.phase).toBe("broadcast-attempted");throw Error("ACK lost");});await expect(f.api.broadcastQaAchievementClaim(f.signer,f.address,()=>true,f.storage)).rejects.toThrow(/ACK/);await expect(f.api.broadcastQaAchievementClaim(f.signer,f.address,()=>true,f.storage)).rejects.toThrow(/Only Check/);await expect(f.api.prepareQaAchievementClaim(f.signer,f.address,()=>true,f.storage)).rejects.toThrow(/saved claim/);expect(f.client.sendTransactionNoCache).toHaveBeenCalledTimes(1);f.commit(both);expect(await f.api.checkQaAchievementClaim(f.client,f.address,()=>true,f.storage)).toMatchObject({status:"confirmed",userTypeHash:f.user.cellOutput.type!.hash()});});
test("real CCC fee-await account change never reaches raw NoCache send and keeps both signatures recoverable",async()=>{const f=fixture();await bothSigned(f);Object.defineProperty(f.client,"cache",{value:{markTransactions:jest.fn()},configurable:true});jest.mocked(f.client.sendTransaction).mockImplementation(function(this:Ccc.Client,...args:Parameters<Ccc.Client["sendTransaction"]>){return f.ccc.Client.prototype.sendTransaction.apply(this,args);});const rate=jest.spyOn(f.ccc.Transaction.prototype,"getFeeRate").mockImplementation(async()=>{await Promise.resolve();f.actor("other");return 1000n;});try{await expect(f.api.broadcastQaAchievementClaim(f.signer,f.address,()=>true,f.storage)).rejects.toThrow(/exact contributor/);expect(rate).toHaveBeenCalled();expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();expect(f.api.readQaAchievementClaimReceipt(f.address,f.storage)?.phase).toBe("contributor-signed");}finally{rate.mockRestore();}});
test("an Admin-only receipt cannot be broadcast and unknown/pending/rejected Checks never sign or resend",async()=>{const f=fixture(),r=await adminSigned(f);await expect(f.api.broadcastQaAchievementClaim(f.signer,f.address,()=>true,f.storage)).rejects.toThrow(/Both saved signatures/);expect((await f.api.checkQaAchievementClaim(f.client,f.address,()=>true,f.storage)).status).toBe("unknown");f.parents.set(r.transactionHash,{transaction:f.ccc.Transaction.fromBytes(r.transactionHex),status:"pending"} as Ccc.ClientTransactionResponse);expect((await f.api.checkQaAchievementClaim(f.client,f.address,()=>true,f.storage)).status).toBe("pending");f.parents.set(r.transactionHash,{transaction:f.ccc.Transaction.fromBytes(r.transactionHex),status:"rejected",reason:"bad lock"} as Ccc.ClientTransactionResponse);expect(await f.api.checkQaAchievementClaim(f.client,f.address,()=>true,f.storage)).toMatchObject({status:"rejected",reason:"bad lock"});expect(f.signer.signOnlyTransaction).toHaveBeenCalledTimes(1);expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();});
test("fewer than six confirmations and altered actual signed witness do not report success",async()=>{const f=fixture(),{both}=await bothSigned(f);f.commit(both,28n);expect(await f.api.checkQaAchievementClaim(f.client,f.address,()=>true,f.storage)).toMatchObject({status:"pending",confirmations:"3"});const actual=f.parents.get(both.transactionHash)!;actual.transaction=actual.transaction.clone();actual.transaction.witnesses[2]="0x";await expect(f.api.checkQaAchievementClaim(f.client,f.address,()=>true,f.storage)).rejects.toThrow(/committed full transaction differs/);});
test("a legitimate later receiver append preserves confirmation of the first claim; deleting prior receiver fails",async()=>{const f=fixture(),{both}=await bothSigned(f);f.commit(both);const old=f.definition,data=AchievementDataVec.decode(old.outputData);data[0].receiver_user_record_vec.push({receiver_user_type_hash:h(999),granted_at:1796500001n});f.live.delete(f.key(old.outPoint));f.definition=f.add(f.ccc.Transaction.from({inputs:[{previousOutput:old.outPoint}],outputs:[{...old.cellOutput,capacity:old.cellOutput.capacity+5600000000n}],outputsData:[f.ccc.hexFrom(AchievementDataVec.encode(data))]}),12n)[0];expect((await f.api.checkQaAchievementClaim(f.client,f.address,()=>true,f.storage)).status).toBe("confirmed");const changed=AchievementDataVec.decode(f.definition.outputData);changed[0].receiver_user_record_vec[0].granted_at=1796500002n;f.definition.outputData=f.ccc.hexFrom(AchievementDataVec.encode(changed));await expect(f.api.checkQaAchievementClaim(f.client,f.address,()=>true,f.storage)).rejects.toThrow(/receiver prefix/);});
test("claim read interleaving stays within four actual network calls",async()=>{const f=fixture();await f.api.prepareQaAchievementClaim(f.signer,f.address,()=>true,f.storage);expect(f.highWater).toBeLessThanOrEqual(4);expect(f.highWater).toBeGreaterThan(1);});
test("a read-only preview may age but Admin signing still re-proves current eligibility before the wallet prompt",async()=>{const f=fixture(),p=await f.api.prepareQaAchievementClaim(f.signer,f.address,()=>true,f.storage),d=UserData.decode(f.user.outputData);d.submission_records=[];f.user.outputData=f.ccc.hexFrom(UserData.encode(d));await expect(f.api.signQaAchievementClaimAdmin(f.signer,p,()=>true,f.storage)).rejects.toThrow();expect(f.signer.signOnlyTransaction).not.toHaveBeenCalled();expect(f.api.readQaAchievementClaimReceipt(f.address,f.storage)).toBeNull();expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();});
test("a state change during read-only cycle estimation is rejected by the final full proof before NoCache send",async()=>{const f=fixture();await bothSigned(f);jest.mocked(f.client.estimateCycles).mockImplementation(async()=>{const d=ProtocolData.decode(f.protocol.outputData);d.protocol_config.admin_lock_hash_vec=[];f.protocol.outputData=f.ccc.hexFrom(ProtocolData.encode(d));return 1000n;});await expect(f.api.broadcastQaAchievementClaim(f.signer,f.address,()=>true,f.storage)).rejects.toThrow(/Admin revoked|Protocol|eligibility/);expect(f.client.estimateCycles).toHaveBeenCalledTimes(1);expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();expect(f.api.readQaAchievementClaimReceipt(f.address,f.storage)?.phase).toBe("contributor-signed");});
test.each(["admin","contributor"])("%s signature is durably retained if its actual wallet client changes while the popup is open",async role=>{const f=fixture();let prepared:import("../qa-achievements-claim-transactions").QaAchievementClaimPrepared|undefined;if(role==="admin")prepared=await f.api.prepareQaAchievementClaim(f.signer,f.address,()=>true,f.storage);else{await adminSigned(f);f.actor("contributor");}const sign=jest.mocked(f.signer.signOnlyTransaction).getMockImplementation()!;jest.mocked(f.signer.signOnlyTransaction).mockImplementation(async value=>{const result=await sign(value);(f.signer as {client:Ccc.Client}).client={...f.client,url:"https://mainnet.ckb.dev/",addressPrefix:"ckb"} as Ccc.Client;return result;});const operation=role==="admin"?f.api.signQaAchievementClaimAdmin(f.signer,prepared!,()=>true,f.storage):f.api.signQaAchievementClaimContributor(f.signer,f.address,()=>true,f.storage);await expect(operation).rejects.toThrow(/wallet client changed/);expect(f.api.readQaAchievementClaimReceipt(f.address,f.storage)?.phase).toBe(role==="admin"?"admin-signed":"contributor-signed");expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();});

test("a witness change during the final asynchronous wallet check blocks raw claim submission", async () => {
  const f = fixture();
  const {both} = await bothSigned(f);
  let reverified = false;
  jest.mocked(f.client.sendTransaction).mockImplementationOnce(async function(this: Ccc.Client, value) {
    const tx = f.ccc.Transaction.from(value);
    jest.mocked(f.ccc.Signer.verifyMessage).mockImplementation(async () => {
      reverified = true;
      return true;
    });
    const readActor = jest.mocked(f.signer.getRecommendedAddressObj).getMockImplementation()!;
    jest.mocked(f.signer.getRecommendedAddressObj).mockImplementation(async () => {
      const address = await readActor();
      if (reverified) tx.witnesses[2] = "0x";
      return address;
    });
    return this.sendTransactionNoCache(tx);
  });
  await expect(f.api.broadcastQaAchievementClaim(f.signer, f.address, () => true, f.storage))
    .rejects.toThrow(/changed at final submission/);
  expect(reverified).toBe(true);
  expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();
  expect(f.api.readQaAchievementClaimReceipt(f.address, f.storage)).toEqual(both);
});

test("claim submission forwards only a detached copy even if persistence mutates the original transaction", async () => {
  const f = fixture();
  const {both} = await bothSigned(f);
  let original: Ccc.Transaction | undefined;
  jest.mocked(f.client.sendTransaction).mockImplementationOnce(async function(this: Ccc.Client, value) {
    original = f.ccc.Transaction.from(value);
    return this.sendTransactionNoCache(original);
  });
  const storage = {...f.storage, setItem(key: string, value: string) {
    f.storage.setItem(key, value);
    if (original && JSON.parse(value).phase === "broadcast-attempted") original.witnesses[1] = "0x";
  }};
  await f.api.broadcastQaAchievementClaim(f.signer, f.address, () => true, storage);
  const outgoing = jest.mocked(f.client.sendTransactionNoCache).mock.calls[0][0];
  expect(original?.witnesses[1]).toBe("0x");
  expect(outgoing).not.toBe(original);
  expect(f.ccc.hexFrom(f.ccc.Transaction.from(outgoing).toBytes())).toBe(both.transactionHex);
});

async function externalClaim(block = 10n) {
  const { first, both } = await bothSigned(fixture());
  // Independent browser with only the exported administrator receipt.
  jest.resetModules();
  const f = fixture();
  f.storage.setItem(f.api.qaAchievementClaimReceiptKey(f.address), JSON.stringify(first));
  f.commit(both, block);
  return { f, first, both };
}

test("an administrator can check an externally completed claim without signing, sending or upgrading the stored receipt", async () => {
  const { f, first } = await externalClaim();
  const value = await f.api.checkQaAchievementClaim(f.client, f.address, () => true, f.storage);
  expect(value).toMatchObject({ status: "confirmed", transactionHash: first.transactionHash, confirmations: "21" });
  expect(f.api.readQaAchievementClaimReceipt(f.address, f.storage)).toEqual(first);
  expect(f.signer.signOnlyTransaction).not.toHaveBeenCalled();
  expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();
  await expect(f.api.broadcastQaAchievementClaim(f.signer, f.address, () => true, f.storage)).rejects.toThrow(/Both saved signatures/);
});

test("external claims must reach six confirmations and keep both witnesses", async () => {
  const { f, both } = await externalClaim(28n);
  expect(await f.api.checkQaAchievementClaim(f.client, f.address, () => true, f.storage)).toMatchObject({ status: "pending", confirmations: "3" });
  const actual = f.parents.get(both.transactionHash)!;
  for (const index of [1, 2]) {
    actual.transaction = f.ccc.Transaction.fromBytes(both.transactionHex);
    actual.transaction.witnesses[index] = "0x";
    await expect(f.api.checkQaAchievementClaim(f.client, f.address, () => true, f.storage)).rejects.toThrow();
  }
  expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();
});

function publishWin(f: ReturnType<typeof fixture>) {
  const old = f.definition, definitions = AchievementDataVec.decode(old.outputData);
  definitions.push({achievement_title: "First Quest Win", achievement_metadata: "", receiver_user_record_vec: []});
  f.live.delete(f.key(old.outPoint));
  f.definition = f.state({lock: old.cellOutput.lock, type: old.cellOutput.type}, f.ccc.hexFrom(AchievementDataVec.encode(definitions)), 12n);
}

test("a later First Quest Win preserves a legacy confirmation only with the original definitions and receivers intact", async () => {
  const f = fixture(), {both} = await bothSigned(f);
  f.commit(both);
  publishWin(f);
  const check = () => f.api.checkQaAchievementClaim(f.client, f.address, () => true, f.storage);
  const definitions = AchievementDataVec.decode(f.definition.outputData);
  const update = () => { f.definition.outputData = f.ccc.hexFrom(AchievementDataVec.encode(definitions)); };
  expect((await check()).status).toBe("confirmed");
  definitions[1].receiver_user_record_vec.push({receiver_user_type_hash: h(993), granted_at: 1796500001n});
  update();
  expect((await check()).status).toBe("confirmed");
  definitions[1].achievement_metadata = "unexpected";
  update();
  await expect(check()).rejects.toThrow(/prefix/);
  definitions[1].achievement_metadata = "";
  definitions[1].achievement_title = "Different Badge";
  update();
  await expect(check()).rejects.toThrow(/prefix/);
  definitions[1].achievement_title = "First Quest Win";
  definitions[0].receiver_user_record_vec[0].granted_at = 1796500002n;
  update();
  await expect(check()).rejects.toThrow(/prefix/);
});

test("First Quest Win has a separate schema and can confirm both claims for the same wallet without replay", async () => {
  const f = fixture(), {both} = await bothSigned(f);
  f.commit(both);
  publishWin(f);
  f.actor("admin");
  const {api, signer, address, storage, client} = f, guard = () => true;
  const legacy = api.qaAchievementClaimReceiptKey(address), win = api.qaFirstWinClaimReceiptKey(address);
  expect(win).not.toBe(legacy);
  expect(api.readQaFirstWinClaimReceipt(address, storage)).toBeNull();
  const review = await api.prepareQaFirstWinClaim(signer, address, guard, storage);
  expect(review.schema).toBe("ckboost-qa-first-quest-win-prepared/v1");
  const approval = await api.signQaFirstWinClaimAdmin(signer, review, guard, storage);
  expect(approval.schema).toBe("ckboost-qa-first-quest-win-receipt/v1");
  await expect(api.verifyQaFirstWinClaimReceipt(approval, client)).resolves.toBeUndefined();
  await expect(api.verifyQaFirstWinClaimReceipt({...approval, feeShannons:"0"}, client)).rejects.toThrow(/fee/);
  await expect(api.verifyQaFirstWinClaimReceipt({...approval, storageIncreaseShannons:"0"}, client)).rejects.toThrow(/storage/);
  await expect(api.verifyQaFirstWinClaimReceipt({...approval, adminSignedTransactionHex:review.transactionHex}, client)).rejects.toThrow();
  await expect(api.verifyQaFirstWinClaimReceipt({...approval, adminLockHash:"0x00" as typeof approval.adminLockHash}, client)).rejects.toThrow();
  expect(client.sendTransactionNoCache).not.toHaveBeenCalled();
  expect(approval.phase).toBe("admin-signed");
  f.actor("contributor");
  const complete = await api.signQaFirstWinClaimContributor(signer, address, guard, storage);
  expect(complete.adminSignedTransactionHex).toBe(approval.transactionHex);
  expect(complete.phase).toBe("contributor-signed");
  expect(client.sendTransactionNoCache).not.toHaveBeenCalled();
  const attempted = await api.broadcastQaFirstWinClaim(signer, address, guard, storage);
  expect(attempted.phase).toBe("broadcast-attempted");
  f.commit(attempted, 17n);
  expect((await api.checkQaFirstWinClaim(client, address, guard, storage)).status).toBe("confirmed");
  expect((await api.checkQaAchievementClaim(client, address, guard, storage)).status).toBe("confirmed");
  expect(client.sendTransactionNoCache).toHaveBeenCalledTimes(1);
  expect(signer.signOnlyTransaction).toHaveBeenCalledTimes(4);
  expect(api.readQaAchievementClaimReceipt(address, storage)?.transactionHash).toBe(both.transactionHash);
  storage.setItem(win, storage.getItem(legacy)!);
  expect(() => api.readQaFirstWinClaimReceipt(address, storage)).toThrow(/foreign/);
});

test("a changed or absent winner proof blocks review, either signature, submission and confirmation", async () => {
  const f = fixture(), {api, signer, address, storage, client} = f, guard = () => true;
  publishWin(f);
  mockWinOverrides = {eligible: false, earnedAt: null};
  await expect(api.prepareQaFirstWinClaim(signer, address, guard, storage)).rejects.toThrow(/verified win/);
  mockWinOverrides = {};
  const review = await api.prepareQaFirstWinClaim(signer, address, guard, storage);
  await expect(api.signQaAchievementClaimAdmin(signer, review as never, guard, storage)).rejects.toThrow(/different badge/);
  mockWinOverrides = {earnedAt: 1796499899000};
  await expect(api.signQaFirstWinClaimAdmin(signer, review, guard, storage)).rejects.toThrow(/proof changed/);
  expect(signer.signOnlyTransaction).not.toHaveBeenCalled();
  mockWinOverrides = {};
  await api.signQaFirstWinClaimAdmin(signer, review, guard, storage);
  f.actor("contributor");
  mockWinOverrides = {publicationTxHash: h(866)};
  await expect(api.signQaFirstWinClaimContributor(signer, address, guard, storage)).rejects.toThrow(/proof changed/);
  expect(signer.signOnlyTransaction).toHaveBeenCalledTimes(1);
  mockWinOverrides = {};
  const complete = await api.signQaFirstWinClaimContributor(signer, address, guard, storage);
  mockWinOverrides = {stateTypeHash: h(867)};
  await expect(api.broadcastQaFirstWinClaim(signer, address, guard, storage)).rejects.toThrow(/proof changed/);
  expect(client.sendTransactionNoCache).not.toHaveBeenCalled();
  f.commit(complete, 14n);
  await expect(api.checkQaFirstWinClaim(client, address, guard, storage)).rejects.toThrow(/proof changed/);
});

async function winApproval() {
  const f = fixture();
  publishWin(f);
  const {api, signer, address, storage} = f, guard = () => true;
  const review = await api.prepareQaFirstWinClaim(signer, address, guard, storage);
  const approval = await api.signQaFirstWinClaimAdmin(signer, review, guard, storage);
  f.actor("contributor");
  return {...f, guard, approval, key: api.qaFirstWinClaimReceiptKey(address)};
}

test("a First Quest Win lock held in another tab prevents wallet prompts and releases local busy state", async () => {
  const {api, signer, address, storage, guard, key} = await winApproval();
  const original = Object.getOwnPropertyDescriptor(navigator, "locks");
  const request = jest.fn(async (_key, _options, callback) => callback(null));
  Object.defineProperty(navigator, "locks", {configurable: true, value: {request}});
  try {
    await expect(api.signQaFirstWinClaimContributor(signer, address, guard, storage)).rejects.toThrow(/Another tab/);
    expect(request).toHaveBeenCalledWith(key, {ifAvailable: true}, expect.any(Function));
    expect(signer.signOnlyTransaction).toHaveBeenCalledTimes(1);
    request.mockImplementation(async (_key, _options, callback) => callback({}));
    await expect(api.signQaFirstWinClaimContributor(signer, address, guard, storage)).resolves.toMatchObject({phase: "contributor-signed"});
  } finally {
    if (original) Object.defineProperty(navigator, "locks", original);
    else Reflect.deleteProperty(navigator, "locks");
  }
});

test("First Quest Win checks durable authorization immediately before prompting and after wallet return", async () => {
  const {api, signer, address, storage, guard, approval, key, client, ccc} = await winApproval();
  const sign = () => api.signQaFirstWinClaimContributor(signer, address, guard, storage);
  jest.mocked(signer.prepareTransaction).mockImplementationOnce(async value => {
    storage.removeItem(key);
    return ccc.Transaction.from(value);
  });
  await expect(sign()).rejects.toThrow(/claim changed/);
  expect(signer.signOnlyTransaction).toHaveBeenCalledTimes(1);
  storage.setItem(key, JSON.stringify(approval));
  const wallet = jest.mocked(signer.signOnlyTransaction).getMockImplementation()!;
  jest.mocked(signer.signOnlyTransaction).mockImplementationOnce(async value => {
    const signed = await wallet(value);
    storage.setItem(key, JSON.stringify({...approval, phase: "broadcast-attempted", transactionHex: ccc.hexFrom(signed.toBytes())}));
    return signed;
  });
  await expect(sign()).rejects.toThrow(/claim changed/);
  expect(api.readQaFirstWinClaimReceipt(address, storage)?.phase).toBe("broadcast-attempted");
  expect(client.sendTransactionNoCache).not.toHaveBeenCalled();
});

test("another First Quest Win attempt during estimation blocks duplicate submission and cannot be downgraded", async () => {
  const {api, signer, address, storage, guard, key, client} = await winApproval();
  const signed = await api.signQaFirstWinClaimContributor(signer, address, guard, storage);
  const attempted = JSON.stringify({...signed, phase: "broadcast-attempted"});
  jest.mocked(client.estimateCycles).mockImplementationOnce(async () => {
    storage.setItem(key, attempted);
    return 1000n;
  });
  await expect(api.broadcastQaFirstWinClaim(signer, address, guard, storage)).rejects.toThrow(/claim changed/);
  expect(storage.getItem(key)).toBe(attempted);
  expect(api.readQaFirstWinClaimReceipt(address, storage)?.phase).toBe("broadcast-attempted");
  expect(client.sendTransactionNoCache).not.toHaveBeenCalled();
});

test("First Quest Win retains a signature for recovery but never submits from memory or records a failed attempt write", async () => {
  const {api, signer, address, storage, guard, key, client} = await winApproval();
  const blocked = {...storage, setItem: (k: string, value: string) => {
    if (k === key) throw Error("Quota");
    storage.setItem(k, value);
  }};
  await expect(api.signQaFirstWinClaimContributor(signer, address, guard, blocked)).rejects.toThrow(/Quota/);
  const recovered = api.readQaFirstWinClaimReceipt(address, storage)!;
  expect(recovered.phase).toBe("contributor-signed");
  await expect(api.broadcastQaFirstWinClaim(signer, address, guard, storage)).rejects.toThrow(/claim changed/);
  storage.setItem(key, JSON.stringify(recovered));
  await expect(api.broadcastQaFirstWinClaim(signer, address, guard, blocked)).rejects.toThrow(/Quota/);
  expect(api.readQaFirstWinClaimReceipt(address, storage)).toEqual(recovered);
  expect(client.sendTransactionNoCache).not.toHaveBeenCalled();
});

function verifiedFixture(noSubmissions = false) {
  const f = fixture();
  const data = UserData.decode(f.user.outputData);
  data.verification_data.telegram_personal_chat_id = (1n << 62n) + 1n;
  if (noSubmissions) data.submission_records = [];
  f.live.delete(f.key(f.user.outPoint));
  f.user = f.state(f.user.cellOutput, f.ccc.hexFrom(UserData.encode(data)));
  return f;
}

function publishTelegram(f: ReturnType<typeof fixture>) {
  const old = f.definition, definitions = AchievementDataVec.decode(old.outputData);
  definitions.push({achievement_title: "Telegram Verification", achievement_metadata: "", receiver_user_record_vec: []});
  f.live.delete(f.key(old.outPoint));
  f.definition = f.state({lock: old.cellOutput.lock, type: old.cellOutput.type},
    f.ccc.hexFrom(AchievementDataVec.encode(definitions)), 15n);
}

const guard = () => true;
test("the Telegram badge appends only the third receiver and keeps both older receipts independently verifiable", async () => {
  const f = verifiedFixture(), {api, signer, address, client, storage, ccc} = f;
  const {both: submission} = await bothSigned(f);
  f.commit(submission);
  publishWin(f);
  f.actor("admin");
  const winReview = await api.prepareQaFirstWinClaim(signer, address, guard, storage);
  await api.signQaFirstWinClaimAdmin(signer, winReview, guard, storage);
  f.actor("contributor");
  const win = await api.signQaFirstWinClaimContributor(signer, address, guard, storage);
  f.commit(win, 14n);
  publishTelegram(f);
  const checkSubmission = () => api.checkQaAchievementClaim(client, address, guard, storage);
  const checkWin = () => api.checkQaFirstWinClaim(client, address, guard, storage);
  expect((await checkSubmission()).status).toBe("confirmed");
  expect((await checkWin()).status).toBe("confirmed");
  const keys = [api.qaAchievementClaimReceiptKey(address), api.qaFirstWinClaimReceiptKey(address),
    api.qaTelegramBadgeClaimReceiptKey(address)];
  expect(new Set(keys).size).toBe(3);
  expect(api.readQaTelegramBadgeClaimReceipt(address, storage)).toBeNull();
  f.actor("admin");
  const review = await api.prepareQaTelegramBadgeClaim(signer, address, guard, storage);
  expect(review).toMatchObject({schema: "ckboost-qa-telegram-badge-prepared/v1",
    eligibility: {schema: "ckboost-qa-telegram-badge-eligibility/v1"}, telegramProof: {verificationTxHash: h(821)}});
  const draft = ccc.Transaction.fromBytes(review.transactionHex);
  const before = AchievementDataVec.decode(f.definition.outputData), after = AchievementDataVec.decode(draft.outputsData[0]);
  expect(after.slice(0, 2)).toEqual(before.slice(0, 2));
  expect(after[2].receiver_user_record_vec).toEqual([{receiver_user_type_hash: review.userTypeHash, granted_at: 1796500000n}]);
  expect(draft.outputs[1].eq(f.adminNative.cellOutput)).toBe(true);
  expect(f.contributorNative.cellOutput.capacity - draft.outputs[2].capacity).toBe(5600000000n + BigInt(review.feeShannons));
  expect(draft.cellDeps.some(d => d.outPoint.eq(f.user.outPoint))).toBe(true);
  expect(draft.inputs.some(i => i.previousOutput.eq(f.user.outPoint))).toBe(false);
  const approval = await api.signQaTelegramBadgeClaimAdmin(signer, review, guard, storage);
  expect(approval.schema).toBe("ckboost-qa-telegram-badge-receipt/v1");
  await expect(api.verifyQaTelegramBadgeClaimReceipt(approval, client)).resolves.toBeUndefined();
  await expect(api.verifyQaTelegramBadgeClaimReceipt({...approval, feeShannons: "0"}, client)).rejects.toThrow(/fee/);
  await expect(api.verifyQaTelegramBadgeClaimReceipt({...approval, telegramProof: {...approval.telegramProof, lockHash: h(3)}},
    client)).rejects.toThrow();
  await expect(api.verifyQaTelegramBadgeClaimReceipt({...approval, adminSignedTransactionHex: review.transactionHex},
    client)).rejects.toThrow();
  await expect(api.verifyQaTelegramBadgeClaimReceipt({...approval, winProof: win.winProof} as never, client)).rejects.toThrow(/badge/);
  f.actor("contributor");
  const complete = await api.signQaTelegramBadgeClaimContributor(signer, address, guard, storage);
  expect(complete.adminSignedTransactionHex).toBe(approval.transactionHex);
  expect(client.sendTransactionNoCache).not.toHaveBeenCalled();
  const attempted = await api.broadcastQaTelegramBadgeClaim(signer, address, guard, storage);
  f.commit(attempted, 25n);
  await expect(api.checkQaTelegramBadgeClaim(client, address, guard, storage)).resolves.toMatchObject({
    status: "confirmed", confirmations: "6", transactionHash: complete.transactionHash,
  });
  expect((await checkSubmission()).status).toBe("confirmed");
  expect((await checkWin()).status).toBe("confirmed");
  expect(api.readQaAchievementClaimReceipt(address, storage)?.transactionHash).toBe(submission.transactionHash);
  expect(api.readQaFirstWinClaimReceipt(address, storage)?.transactionHash).toBe(win.transactionHash);
  const liveDefinitions = AchievementDataVec.decode(f.definition.outputData);
  const update = () => { f.definition.outputData = ccc.hexFrom(AchievementDataVec.encode(liveDefinitions)); };
  liveDefinitions[2].achievement_metadata = "changed";
  update();
  await expect(checkSubmission()).rejects.toThrow();
  await expect(checkWin()).rejects.toThrow();
  liveDefinitions[2].achievement_metadata = "";
  liveDefinitions[0].receiver_user_record_vec[0].granted_at++;
  update();
  for (const check of [checkSubmission, checkWin, () => api.checkQaTelegramBadgeClaim(client, address, guard, storage)])
    await expect(check()).rejects.toThrow(/prefix/);
  storage.setItem(keys[2], storage.getItem(keys[1])!);
  expect(() => api.readQaTelegramBadgeClaimReceipt(address, storage)).toThrow(/foreign/);
  expect(client.sendTransactionNoCache).toHaveBeenCalledTimes(1);
});

test("Telegram eligibility is independent of submissions and is rechecked at every handoff and confirmation", async () => {
  const f = verifiedFixture(true), {api, signer, address, client, storage} = f;
  const prepare = () => api.prepareQaTelegramBadgeClaim(signer, address, guard, storage);
  publishWin(f);
  await expect(prepare()).rejects.toThrow(/Telegram definition/);
  publishTelegram(f);
  const other = f.ccc.Address.fromScript(f.owner, client).toString();
  await expect(api.prepareQaTelegramBadgeClaim(signer, other, guard, storage)).rejects.toThrow(/reviewed QA Telegram/);
  mockTelegramOverrides = {eligible: false};
  await expect(prepare()).rejects.toThrow(/verified Telegram/);
  mockTelegramOverrides = {};
  const review = await prepare();
  expect(review.eligibility.submissionCount).toBe(0);
  await expect(api.signQaFirstWinClaimAdmin(signer, review as never, guard, storage)).rejects.toThrow(/different badge/);
  mockTelegramOverrides = {earnedAt: 1796499899000};
  await expect(api.signQaTelegramBadgeClaimAdmin(signer, review, guard, storage)).rejects.toThrow(/proof changed/);
  expect(signer.signOnlyTransaction).not.toHaveBeenCalled();
  mockTelegramOverrides = {};
  await api.signQaTelegramBadgeClaimAdmin(signer, review, guard, storage);
  f.actor("contributor");
  mockTelegramOverrides = {verificationTxHash: h(999)};
  await expect(api.signQaTelegramBadgeClaimContributor(signer, address, guard, storage)).rejects.toThrow(/proof changed/);
  expect(signer.signOnlyTransaction).toHaveBeenCalledTimes(1);
  mockTelegramOverrides = {};
  const signed = await api.signQaTelegramBadgeClaimContributor(signer, address, guard, storage);
  mockTelegramOverrides = {verificationTxHash: h(996)};
  await expect(api.broadcastQaTelegramBadgeClaim(signer, address, guard, storage)).rejects.toThrow(/proof changed/);
  expect(client.sendTransactionNoCache).not.toHaveBeenCalled();
  f.commit(signed, 18n);
  await expect(api.checkQaTelegramBadgeClaim(client, address, guard, storage)).rejects.toThrow(/proof changed/);
  mockTelegramOverrides = {};
  const empty = {getItem: () => null, setItem: jest.fn(), removeItem: jest.fn()};
  jest.resetModules();
  const independent = loadClaimApi();
  f.actor("admin");
  await expect(independent.prepareQaTelegramBadgeClaim(signer, address, guard, empty)).rejects.toThrow(/Telegram eligibility/);
  expect(signer.signOnlyTransaction).toHaveBeenCalledTimes(2);
});

test("the Telegram proof and receipt stay frozen across storage failures, another tab and a lost acknowledgment", async () => {
  const f = verifiedFixture(), {api, signer, address, client, storage} = f;
  publishWin(f);
  publishTelegram(f);
  const key = api.qaTelegramBadgeClaimReceiptKey(address);
  const prepared = await api.prepareQaTelegramBadgeClaim(signer, address, guard, storage);
  const pending = api.signQaTelegramBadgeClaimAdmin(signer, prepared, guard, storage);
  prepared.telegramProof.verificationTxHash = h(951);
  const approval = await pending;
  expect(approval.telegramProof.verificationTxHash).toBe(h(821));
  api.readQaTelegramBadgeClaimReceipt(address, storage)!.telegramProof.eligible = false;
  expect(api.readQaTelegramBadgeClaimReceipt(address, storage)).toEqual(approval);
  f.actor("contributor");
  const blocked = {...storage, setItem: (k: string, value: string) => {
    if (k === key) throw Error("Quota");
    storage.setItem(k, value);
  }};
  await expect(api.signQaTelegramBadgeClaimContributor(signer, address, guard, blocked)).rejects.toThrow(/Quota/);
  const recovered = api.readQaTelegramBadgeClaimReceipt(address, storage)!;
  expect(recovered.phase).toBe("contributor-signed");
  const submit = () => api.broadcastQaTelegramBadgeClaim(signer, address, guard, storage);
  await expect(submit()).rejects.toThrow(/claim changed/);
  storage.setItem(key, JSON.stringify(recovered));
  jest.mocked(client.estimateCycles).mockImplementationOnce(async () => {
    storage.removeItem(key);
    return 1000n;
  });
  await expect(submit()).rejects.toThrow(/claim changed/);
  expect(client.sendTransactionNoCache).not.toHaveBeenCalled();
  storage.setItem(key, JSON.stringify(recovered));
  jest.mocked(client.sendTransactionNoCache).mockImplementationOnce(async () => {
    expect(JSON.parse(storage.getItem(key)!).phase).toBe("broadcast-attempted");
    throw Error("ACK lost");
  });
  await expect(submit()).rejects.toThrow(/ACK lost/);
  await expect(submit()).rejects.toThrow(/Only Check/);
  await expect(api.prepareQaTelegramBadgeClaim(signer, address, guard, storage)).rejects.toThrow(/saved claim/);
  expect(client.sendTransactionNoCache).toHaveBeenCalledTimes(1);
  expect(signer.signOnlyTransaction).toHaveBeenCalledTimes(2);
});
