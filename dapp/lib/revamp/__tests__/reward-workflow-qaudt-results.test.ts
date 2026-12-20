import {ccc} from "@ckb-ccc/connector-react";
import {ProtocolData,CampaignData,ConnectedTypeID,UserData} from "ssri-ckboost/types";
import {rewardQaFixture,h,CKB} from "./reward-qa.fixture";
import {readCreationAuthorization} from "../creation-authorization";
import {readConfirmedRewardWorkflowCode,rewardWorkflowPoolScript,workflowOperatorLock} from "../reward-workflow-code";
import {REWARD_WORKFLOW_OWNER} from "../reward-workflow-deployment";
import {encodeRewardWorkflow,decodeRewardWorkflow,workflowTotals,type WorkflowState} from "../reward-workflow-codec";
import {readWorkflowQaudtResults,prepareWorkflowQaudtResults,validateWorkflowQaudtResults,describeWorkflowQaudtResults,signWorkflowQaudtResults,broadcastWorkflowQaudtResults,checkWorkflowQaudtResults,readWorkflowQaudtResultsReceipt,type WorkflowTokenWinner} from "../reward-workflow-qaudt-results";
import {QA_UDT_CODE_PIN,QA_UDT_TYPE_SCRIPT} from "../qa-udt-setup";
import {qaCompletionTokenDependency} from "../qa-completion-token";
import {workflowQaudtResultsReceiptKey} from "../reward-workflow-qaudt-pending";
import {verifyOriginalClaimPins} from "../completion-claim-code";
import {workflowTokenScript} from "../reward-workflow-token";
jest.mock("../completion-claim-code",()=>({verifyOriginalClaimPins:jest.fn()}));
let mockRuntime:unknown;
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime}));
jest.mock("@/lib/ckb/protocol-cells",()=>({fetchProtocolCell:jest.fn()}));
jest.mock("@/lib/ckb/campaign-cells",()=>({fetchCampaignByTypeId:jest.fn()}));
jest.mock("../creation-authorization",()=>({...jest.requireActual("../creation-authorization"),readCreationAuthorization:jest.fn()}));
jest.mock("../reward-workflow-code",()=>({...jest.requireActual("../reward-workflow-code"),readConfirmedRewardWorkflowCode:jest.fn()}));
jest.mock("@/lib/pending-transactions",()=>({registerPendingTransaction:jest.fn()}));
jest.mock("../qa-completion-token",()=>({qaCompletionTokenDependency:jest.fn()}));
function fixture(){
  const f=rewardQaFixture();mockRuntime=f.runtime;let actor=workflowOperatorLock();const recipient=ccc.Script.from({codeHash:actor.codeHash,hashType:"type",args:`0x12${"11".repeat(20)}00`});
  f.plain.cellOutput.lock=actor;f.plain.cellOutput.capacity=2000n*CKB;f.snapshot.lockHash=actor.hash();f.snapshot.protocolData.protocol_config.admin_lock_hash_vec=[REWARD_WORKFLOW_OWNER];f.snapshot.protocolData.campaigns_approved=[f.campaignId];
  f.signer.getRecommendedAddressObj=async()=>ccc.Address.fromScript(actor,f.client);jest.mocked(readCreationAuthorization).mockResolvedValue(f.snapshot);jest.mocked(readConfirmedRewardWorkflowCode).mockResolvedValue({cell:f.plain,confirmations:6});
  const script=rewardWorkflowPoolScript(f.campaignCell.cellOutput.type!),points=ccc.Script.from({codeHash:f.snapshot.protocolData.protocol_config.script_code_hashes.ckb_boost_points_udt_type_code_hash,hashType:"type",args:f.runtime.protocol.typeHash});
  const qaudt=ccc.Script.from(QA_UDT_TYPE_SCRIPT);f.snapshot.protocolData.protocol_config.script_code_hashes.accepted_udt_type_scripts=[qaudt];jest.mocked(qaCompletionTokenDependency).mockResolvedValue({outPoint:QA_UDT_CODE_PIN.outPoint,depType:"code"});
  const state:WorkflowState={owner:f.actorHash,revision:3n,concluded:false,assets:["0x",ccc.hexFrom(points.toBytes()),ccc.hexFrom(qaudt.toBytes())],quotas:[{quest:1,balances:[0n,0n,10n]}],reviewers:[{lock:recipient.hash(),edit:false,accepted:true}],awards:[]};
  const parent=ccc.Transaction.from({inputs:[{previousOutput:{txHash:h(9),index:0}}],outputs:[{lock:script,type:script}],outputsData:[encodeRewardWorkflow(state)]});
  const pool=ccc.Cell.from({outPoint:{txHash:parent.hash(),index:0},cellOutput:parent.outputs[0],outputData:parent.outputsData[0]}),users=new Map<ccc.Hex,ccc.Cell>();
  function addUser(id:ccc.Hex,lock=recipient){
    const type=ccc.Script.from({codeHash:f.snapshot.protocolData.protocol_config.script_code_hashes.ckb_boost_user_type_code_hash,hashType:"type",args:ccc.hexFrom(ConnectedTypeID.encode({type_id:id,connected_key:f.runtime.protocol.typeHash}))});
    const cell=ccc.Cell.from({outPoint:{txHash:id,index:0},cellOutput:{capacity:1000n*CKB,lock,type},outputData:ccc.hexFrom(UserData.encode({verification_data:{telegram_personal_chat_id:0,identity_verification_data:"0x"},total_points_earned:0,last_activity_timestamp:1,submission_records:[],profile_data:[ccc.bytesFrom(JSON.stringify({kind:"display_name",version:1,createdAt:1,payload:{value:"QA Contributor"}}),"utf8")],last_bonus_streak_at:0}))});
    users.set(id,cell);f.lives.set(f.point(cell.outPoint),cell);return cell;
  }
  const user=h(321),userCell=addUser(user),winners:WorkflowTokenWinner[]=[{quest:1,user,rank:1,amountUnits:"5",mainnetCkbShannons:"0"}],known=new Map<ccc.Hex,ccc.ClientTransactionResponse>();
  function register(tx:ccc.Transaction){known.set(tx.hash(),{transaction:tx,status:"committed",blockHash:h(90),blockNumber:100n}as ccc.ClientTransactionResponse);}
  const escrow=ccc.Cell.from({outPoint:{txHash:h(222),index:0},cellOutput:{lock:script,type:qaudt},outputData:ccc.hexFrom(ccc.numToBytes(10n,16))});f.lives.set(f.point(escrow.outPoint),escrow);
  function sync(){escrow.outputData=ccc.hexFrom(ccc.numToBytes(state.quotas[0].balances[2],16));f.protocolCell.outputData=ccc.hexFrom(ProtocolData.encode(f.snapshot.protocolData));f.campaignCell.outputData=ccc.hexFrom(CampaignData.encode(f.snapshot.campaignData!));pool.outputData=encodeRewardWorkflow(state);pool.cellOutput.capacity=ccc.CellOutput.from({lock:script,type:script},pool.outputData).capacity+workflowTotals(state)[0];parent.outputs[0]=pool.cellOutput.clone();parent.outputsData[0]=pool.outputData;pool.outPoint.txHash=parent.hash();f.lives.set(f.point(pool.outPoint),pool);register(parent);}
  function wallet(next:ccc.Script){actor=next;f.plain.cellOutput.lock=next;f.snapshot.lockHash=next.hash();}
  sync();const getTransactionNoCache=jest.fn(async(hash:ccc.Hex)=>known.get(hash));
  Object.assign(f.client,{getTransactionNoCache,estimateCycles:jest.fn(async()=>1_000_000n),getHeaderByNumberNoCache:jest.fn(async()=>({hash:h(90)})),getTipHeader:jest.fn(async()=>({number:105n})),findCells:async function*(key:{scriptType:string;script:ccc.ScriptLike}){const wanted=ccc.Script.from(key.script);if(key.scriptType==="lock"){if(wanted.eq(script)){yield pool;yield escrow;}else yield f.plain;return;}if(wanted.eq(script)){yield pool;return;}for(const cell of users.values())if(cell.cellOutput.type?.eq(wanted))yield cell;}});
  return {...f,pool,escrow,state,recipient,user,userCell,users,winners,known,getTransactionNoCache,sync,wallet,addUser,register,preview:()=>prepareWorkflowQaudtResults(f.signer,f.campaignId,"winners",winners)};
}
beforeEach(()=>{jest.clearAllMocks();localStorage.clear();});
test("publishing reserves 5 of 10 QAUDT with a fixed profile recipient, exact result storage and unchanged escrow",async()=>{
 const f=fixture(),p=await f.preview(),v=validateWorkflowQaudtResults(p);
 expect(v.after).toMatchObject({revision:4n,concluded:true,owner:f.state.owner,quotas:f.state.quotas,reviewers:f.state.reviewers,assets:f.state.assets});
 expect(v.after.awards).toEqual([{quest:1,user:f.user,lock:ccc.hexFrom(f.recipient.toBytes()),rank:1,amounts:[0n,0n,5n],mainnetCkb:0n,claimed:false}]);
 expect(p.reservedUnits).toBe("5");expect(p.unusedUnits).toBe("5");expect(p.addedStorageShannons).toBe(String(172n*CKB));expect(v.tx.outputs[0].capacity).toBe(f.pool.cellOutput.capacity+172n*CKB);expect(v.tx.outputs[1].eq(f.escrow.cellOutput)).toBe(true);expect(v.tx.outputsData[1]).toBe(f.escrow.outputData);expect(v.tx.outputs[2].capacity).toBe(f.plain.cellOutput.capacity-172n*CKB-100_000n);
 expect(describeWorkflowQaudtResults(p)[0]).toMatchObject({name:"QA Contributor",amountUnits:"5",mainnetCkbShannons:"0",address:ccc.Address.fromScript(f.recipient,f.client).toString()});expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();
});
test("all 128 QAUDT bits are retained and external Mainnet CKB is an independent declaration",async()=>{
 const f=fixture(),max=(1n<<128n)-1n;f.state.quotas[0].balances[2]=max;f.winners[0].amountUnits=max.toString();f.winners[0].mainnetCkbShannons=((1n<<64n)-1n).toString();f.sync();const p=await f.preview(),v=validateWorkflowQaudtResults(p);expect(v.after.awards[0].amounts[2]).toBe(max);expect(v.after.awards[0].mainnetCkb).toBe((1n<<64n)-1n);expect(p.unusedUnits).toBe("0");expect(ccc.numFromBytes(v.tx.outputsData[1])).toBe(max);expect(v.tx.outputs).toHaveLength(3);
 f.winners[0].amountUnits=(max+1n).toString();await expect(f.preview()).rejects.toThrow();
});
test("rank-only and organizer-prize-only awards reserve no token; no-winner is explicit",async()=>{
 const f=fixture();f.winners[0].amountUnits="0";expect((await f.preview()).reservedUnits).toBe("0");f.winners[0].rank=0;f.winners[0].mainnetCkbShannons="1";expect(validateWorkflowQaudtResults(await f.preview()).after.awards[0].mainnetCkb).toBe(1n);
 const p=await prepareWorkflowQaudtResults(f.signer,f.campaignId,"no-winners",[]);expect(p.users).toEqual([]);expect(p.addedStorageShannons).toBe("0");expect(p.unusedUnits).toBe("10");await expect(prepareWorkflowQaudtResults(f.signer,f.campaignId,"no-winners",f.winners)).rejects.toThrow();
});
test.each(["budget","unknown quest","unaccepted","wrong user","missing user","duplicate user","duplicate rank","invalid units","external overflow","concluded","foreign balance","missing code","spent input","escrow changed"])("fails closed before signing: %s",async mode=>{
 const f=fixture();if(mode==="budget")f.winners[0].amountUnits="11";if(mode==="unknown quest")f.winners[0].quest=9;if(mode==="unaccepted"){f.data.quests[0].accepted_submission_user_type_ids=[];f.sync();}if(mode==="wrong user")f.userCell.cellOutput.type!.args=ccc.hexFrom(ConnectedTypeID.encode({type_id:f.user,connected_key:h(90)}));if(mode==="missing user")f.users.clear();if(mode==="duplicate user")f.winners.push({...f.winners[0],rank:2});if(mode==="duplicate rank"){const other=h(322);f.addUser(other);f.data.quests[0].accepted_submission_user_type_ids.push(other);f.sync();f.winners.push({...f.winners[0],user:other});}if(mode==="invalid units")f.winners[0].amountUnits="1.5";if(mode==="external overflow")f.winners[0].mainnetCkbShannons=(1n<<64n).toString();if(mode==="concluded"){f.state.concluded=true;f.sync();}if(mode==="foreign balance"){f.state.quotas[0].balances[0]=1n;f.sync();}if(mode==="missing code")jest.mocked(qaCompletionTokenDependency).mockResolvedValue(null);if(mode==="spent input")f.lives.delete(f.point(f.plain.outPoint));if(mode==="escrow changed")f.escrow.outputData=ccc.hexFrom(ccc.numToBytes(11n,16));
 await expect(f.preview()).rejects.toThrow();expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();
});
test("accepted Edit may publish; View and unaccepted Edit cannot",async()=>{
 for(const role of ["edit","view","pending"]){const f=fixture();f.wallet(f.recipient);f.state.reviewers[0].edit=role!=="view";f.state.reviewers[0].accepted=role!=="pending";f.sync();if(role==="edit")expect((await f.preview()).actorLockHash).toBe(f.recipient.hash());else await expect(f.preview()).rejects.toThrow();}
});
test("closed body reconstruction rejects payout, escrow, winner, dependency, signature and display-label tampering",async()=>{
 for(const mode of ["recipient","rank","claimed","external","budget","storage","escrow storage","escrow amount","fee","deps","signature","labels"]){const f=fixture(),p=await f.preview(),tx=ccc.Transaction.fromBytes(p.transactionHex);if(["recipient","rank","claimed","external","budget"].includes(mode)){const s=decodeRewardWorkflow(tx.outputsData[0]);if(mode==="recipient")s.awards[0].lock=ccc.hexFrom(workflowOperatorLock().toBytes());if(mode==="rank")s.awards[0].rank=2;if(mode==="claimed")s.awards[0].claimed=true;if(mode==="external")s.awards[0].mainnetCkb=1n;if(mode==="budget")s.quotas[0].balances[2]=11n;tx.outputsData[0]=encodeRewardWorkflow(s);}if(mode==="storage")tx.outputs[0].capacity--;if(mode==="escrow storage")tx.outputs[1].capacity--;if(mode==="escrow amount")tx.outputsData[1]=ccc.hexFrom(ccc.numToBytes(9n,16));if(mode==="fee")tx.outputs[2].capacity--;if(mode==="deps")tx.cellDeps.pop();if(mode==="signature")tx.witnesses[0]="0x12";if(mode==="labels")p.reservedUnits="6";expect(()=>validateWorkflowQaudtResults({...p,transactionHash:tx.hash(),transactionHex:ccc.hexFrom(tx.toBytes())})).toThrow();}
});
test("fresh profile, permission and input validation repeats at signing and raw broadcast",async()=>{
 const f=fixture(),p=await f.preview();f.lives.delete(f.point(f.userCell.outPoint));await expect(signWorkflowQaudtResults(f.signer,p,()=>true,f.storage)).rejects.toThrow();expect(f.signOnly).not.toHaveBeenCalled();const g=fixture(),q=await g.preview();await signWorkflowQaudtResults(g.signer,q,()=>true,g.storage);g.client.estimateCycles=jest.fn(async()=>{g.lives.delete(g.point(g.escrow.outPoint));return 1n;});await expect(broadcastWorkflowQaudtResults(g.signer,g.campaignId,q.actorLockHash,()=>true,g.storage)).rejects.toThrow();expect(g.rawSend).not.toHaveBeenCalled();
});
test("saved receipt precedes raw RPC; lost acknowledgement cannot repeat a broadcast",async()=>{
 const f=fixture(),p=await f.preview();await signWorkflowQaudtResults(f.signer,p,()=>true,f.storage);f.rawSend.mockImplementation(async()=>{expect(readWorkflowQaudtResultsReceipt(f.campaignId,p.actorLockHash,f.storage)?.phase).toBe("broadcast-attempted");throw Error("lost ACK");});await expect(broadcastWorkflowQaudtResults(f.signer,f.campaignId,p.actorLockHash,()=>true,f.storage)).rejects.toThrow("lost ACK");await expect(broadcastWorkflowQaudtResults(f.signer,f.campaignId,p.actorLockHash,()=>true,f.storage)).rejects.toThrow(/no unsubmitted/i);expect(f.rawSend).toHaveBeenCalledTimes(1);
});
test("only six canonical blocks archive a result; archive is idempotent and preserves history",async()=>{
 const f=fixture(),p=await f.preview(),r=await signWorkflowQaudtResults(f.signer,p,()=>true,f.storage),tx=ccc.Transaction.fromBytes(r.transactionHex);f.register(tx);expect(await checkWorkflowQaudtResults(f.client,r,()=>true,f.storage)).toEqual({status:"confirmed",confirmations:6});expect(readWorkflowQaudtResultsReceipt(f.campaignId,p.actorLockHash,f.storage)).toBeNull();expect(await checkWorkflowQaudtResults(f.client,r,()=>true,f.storage)).toEqual({status:"confirmed",confirmations:6});
 f.client.getHeaderByNumberNoCache=jest.fn(async()=>({hash:h(91)}))as never;expect(await checkWorkflowQaudtResults(f.client,r)).toEqual({status:"unknown",confirmations:0});
});
test("candidate reading requires live exact QA profiles and never prepares or signs",async()=>{const f=fixture(),loaded=await readWorkflowQaudtResults(f.signer,f.campaignId);expect(loaded.candidates).toMatchObject([{user:f.user,quests:[1]}]);f.lives.delete(f.point(f.userCell.outPoint));await expect(readWorkflowQaudtResults(f.signer,f.campaignId)).rejects.toThrow(/stale/);expect(f.signOnly).not.toHaveBeenCalled();});
test("saved token result receipt blocks another funding/conclusion action before another signature",async()=>{
 const f=fixture();localStorage.setItem(workflowQaudtResultsReceiptKey(f.campaignId,f.snapshot.lockHash as ccc.Hex),"pending receipt retained for recovery");const {prepareWorkflowQaudt}=await import("../reward-workflow-qaudt");await expect(prepareWorkflowQaudt(f.signer,f.campaignId,"conclude")).rejects.toThrow(/result signature is saved/);expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();
});

function pointsResultsFixture() {
  const f = fixture(), points = workflowTokenScript("points");
  Object.assign(f.client, {url: f.runtime.rpcUrl});
  const codes = f.snapshot.protocolData.protocol_config.script_code_hashes;
  codes.ckb_boost_points_udt_type_code_hash = points.codeHash;
  codes.accepted_udt_type_scripts = [];
  f.state.assets[1] = ccc.hexFrom(points.toBytes());
  f.state.quotas[0].balances = [0n, 10n, 0n];
  f.escrow.cellOutput.type = points.clone();
  function syncPoints() {
    f.sync();
    f.escrow.outputData = ccc.hexFrom(ccc.numToBytes(f.state.quotas[0].balances[1], 16));
  }
  syncPoints();
  const publishPoints = () => prepareWorkflowQaudtResults(f.signer, f.campaignId, "winners", f.winners, () => true, "points");
  return {...f, points, publishPoints, syncPoints};
}

test("single-asset results freeze the selected Points allocation and keep the escrow intact", async () => {
  const f = pointsResultsFixture();
  const loaded = await readWorkflowQaudtResults(f.signer, f.campaignId, () => true, "points");
  expect(loaded).toMatchObject({tokenKind: "points", canPublish: true, total: 10n, candidates: [{user: f.user}]});
  const p = await f.publishPoints(), v = validateWorkflowQaudtResults(p);
  expect(p).toMatchObject({tokenKind: "points", reservedUnits: "5", unusedUnits: "5"});
  expect(v.after.awards).toEqual([{
    quest: 1, user: f.user, lock: ccc.hexFrom(f.recipient.toBytes()),
    rank: 1, amounts: [0n, 5n, 0n], mainnetCkb: 0n, claimed: false,
  }]);
  expect(v.tx.outputs).toHaveLength(3);
  expect(v.tx.outputs[1].eq(f.escrow.cellOutput)).toBe(true);
  expect(v.tx.outputsData[1]).toBe(f.escrow.outputData);
  expect(v.tx.cellDeps[3].outPoint.txHash).toBe(f.runtime.current.testnet.ckboostPointsUdt!.transactionHash);
  expect(verifyOriginalClaimPins).toHaveBeenCalled();
  expect(qaCompletionTokenDependency).not.toHaveBeenCalled();
  expect(() => validateWorkflowQaudtResults({...p, tokenKind: undefined})).toThrow();
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
});

test("a Points receipt authenticates the separate declaration even after reopening", async () => {
  const f = pointsResultsFixture();
  f.winners[0].mainnetCkbShannons = "25000001";
  const p = await f.publishPoints();
  expect(describeWorkflowQaudtResults(p)[0]).toMatchObject({amountUnits:"5", mainnetCkbShannons:"25000001"});
  await signWorkflowQaudtResults(f.signer, p, () => true, f.storage);
  const key = workflowQaudtResultsReceiptKey(f.campaignId, p.actorLockHash);
  const saved = readWorkflowQaudtResultsReceipt(f.campaignId, p.actorLockHash, f.storage)!;
  expect(validateWorkflowQaudtResults(saved).after.awards[0]).toMatchObject({mainnetCkb:25000001n, amounts:[0n,5n,0n]});
  f.storage.setItem(key, JSON.stringify({...saved, winners:[{...saved.winners[0],mainnetCkbShannons:"0"}]}));
  expect(() => readWorkflowQaudtResultsReceipt(f.campaignId, p.actorLockHash, f.storage)).toThrow();
  expect(f.rawSend).not.toHaveBeenCalled();
});

test.each(["mixed", "overflowing declaration", "fractional shannons", "numeric declaration", "exceeds budget", "not accepted", "wrong asset", "wrong executable", "View reviewer"])(
  "Points results reject %s before the wallet", async mode => {
    const f = pointsResultsFixture();
    if (mode === "mixed") f.state.quotas[0].balances[2] = 1n;
    if (mode === "overflowing declaration") f.winners[0].mainnetCkbShannons = (1n << 64n).toString();
    if (mode === "fractional shannons") f.winners[0].mainnetCkbShannons = "1.5";
    if (mode === "numeric declaration") f.winners[0].mainnetCkbShannons = 0 as never;
    if (mode === "exceeds budget") f.winners[0].amountUnits = "11";
    if (mode === "not accepted") f.data.quests[0].accepted_submission_user_type_ids = [];
    if (mode === "wrong asset") f.escrow.cellOutput.type = ccc.Script.from(QA_UDT_TYPE_SCRIPT);
    if (mode === "wrong executable") f.runtime.current.testnet.ckboostPointsUdt!.dataHash = h(991);
    if (mode === "View reviewer") f.wallet(f.recipient);
    f.syncPoints();
    await expect(f.publishPoints()).rejects.toThrow();
    expect(f.signOnly).not.toHaveBeenCalled();
    expect(f.rawSend).not.toHaveBeenCalled();
  });

test("Points results preserve the original recovery key and stop stale code before broadcast", async () => {
  const f = pointsResultsFixture();
  const p = await prepareWorkflowQaudtResults(f.signer, f.campaignId, "no-winners", [], () => true, "points");
  expect(p.unusedUnits).toBe("10");
  await signWorkflowQaudtResults(f.signer, p, () => true, f.storage);
  const key = workflowQaudtResultsReceiptKey(f.campaignId, p.actorLockHash);
  const saved = f.storage.getItem(key)!;
  expect(JSON.parse(saved).tokenKind).toBe("points");
  f.storage.setItem(key, JSON.stringify({...JSON.parse(saved), tokenKind: "qaudt"}));
  expect(() => readWorkflowQaudtResultsReceipt(f.campaignId, p.actorLockHash, f.storage)).toThrow();
  f.storage.setItem(key, saved);
  jest.mocked(verifyOriginalClaimPins).mockRejectedValueOnce(Error("spent Points code"));
  await expect(broadcastWorkflowQaudtResults(f.signer, f.campaignId, p.actorLockHash, () => true, f.storage)).rejects.toThrow("spent Points code");
  expect(f.rawSend).not.toHaveBeenCalled();
  expect(readWorkflowQaudtResultsReceipt(f.campaignId, p.actorLockHash, f.storage)?.phase).toBe("signed");
});
