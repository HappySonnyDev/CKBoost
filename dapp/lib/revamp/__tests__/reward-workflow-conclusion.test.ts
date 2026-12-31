import {ccc} from "@ckb-ccc/connector-react";
import {readConclusionScope,readCampaignWinners,prepareCampaignResults} from "../campaign-conclusion-action";
import {assertReviewComplete,type ReviewDataset} from "../use-submission-review";
import {newQuestWinners,summarizeWinners} from "../campaign-conclusion";
import {ProtocolData,CampaignData,ConnectedTypeID,UserData} from "ssri-ckboost/types";
import {rewardQaFixture,h,CKB} from "./reward-qa.fixture";
import {readCreationAuthorization} from "../creation-authorization";
import {readConfirmedRewardWorkflowCode,rewardWorkflowPoolScript,workflowOperatorLock} from "../reward-workflow-code";
import {REWARD_WORKFLOW_OWNER} from "../reward-workflow-deployment";
import {encodeRewardWorkflow,decodeRewardWorkflow,workflowTotals,type WorkflowState} from "../reward-workflow-codec";
import {readWorkflowConclusion,prepareWorkflowConclusion,validateWorkflowConclusion,describeWorkflowConclusion,signWorkflowConclusion,broadcastWorkflowConclusion,checkWorkflowConclusion,readWorkflowConclusionReceipt,type WorkflowNativeWinner} from "../reward-workflow-conclusion";
import {workflowTokenScript} from "../reward-workflow-token";
import {verifyOriginalClaimPins} from "../completion-claim-code";
import {validateWorkflowQaudtResults} from "../reward-workflow-qaudt-results";
let mockRuntime:unknown;
jest.mock("../completion-claim-code",()=>({verifyOriginalClaimPins:jest.fn()}));
jest.mock("../use-submission-review",()=>({assertReviewComplete:jest.fn()}));
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime}));
jest.mock("@/lib/ckb/protocol-cells",()=>({fetchProtocolCell:jest.fn()}));
jest.mock("@/lib/ckb/campaign-cells",()=>({fetchCampaignByTypeId:jest.fn()}));
jest.mock("../creation-authorization",()=>({...jest.requireActual("../creation-authorization"),readCreationAuthorization:jest.fn()}));
jest.mock("../reward-workflow-code",()=>({...jest.requireActual("../reward-workflow-code"),readConfirmedRewardWorkflowCode:jest.fn()}));
jest.mock("@/lib/pending-transactions",()=>({registerPendingTransaction:jest.fn()}));
function fixture(){
  const f=rewardQaFixture();mockRuntime=f.runtime;let actor=workflowOperatorLock();const recipient=ccc.Script.from({codeHash:actor.codeHash,hashType:"type",args:`0x12${"11".repeat(20)}00`});
  f.plain.cellOutput.lock=actor;f.plain.cellOutput.capacity=2000n*CKB;f.snapshot.lockHash=actor.hash();f.snapshot.protocolData.protocol_config.admin_lock_hash_vec=[REWARD_WORKFLOW_OWNER];f.snapshot.protocolData.campaigns_approved=[f.campaignId];
  f.signer.getRecommendedAddressObj=async()=>ccc.Address.fromScript(actor,f.client);jest.mocked(readCreationAuthorization).mockResolvedValue(f.snapshot);jest.mocked(readConfirmedRewardWorkflowCode).mockResolvedValue({cell:f.plain,confirmations:6});
  const script=rewardWorkflowPoolScript(f.campaignCell.cellOutput.type!),points=ccc.Script.from({codeHash:f.snapshot.protocolData.protocol_config.script_code_hashes.ckb_boost_points_udt_type_code_hash,hashType:"type",args:f.runtime.protocol.typeHash});
  const state:WorkflowState={owner:f.actorHash,revision:3n,concluded:false,assets:["0x",ccc.hexFrom(points.toBytes())],quotas:[{quest:1,balances:[CKB,0n]}],reviewers:[{lock:recipient.hash(),edit:false,accepted:true}],awards:[]};
  const parent=ccc.Transaction.from({inputs:[{previousOutput:{txHash:h(9),index:0}}],outputs:[{lock:script,type:script}],outputsData:[encodeRewardWorkflow(state)]});
  const pool=ccc.Cell.from({outPoint:{txHash:parent.hash(),index:0},cellOutput:parent.outputs[0],outputData:parent.outputsData[0]}),users=new Map<ccc.Hex,ccc.Cell>();
  function addUser(id:ccc.Hex,lock=recipient){
    const type=ccc.Script.from({codeHash:f.snapshot.protocolData.protocol_config.script_code_hashes.ckb_boost_user_type_code_hash,hashType:"type",args:ccc.hexFrom(ConnectedTypeID.encode({type_id:id,connected_key:f.runtime.protocol.typeHash}))});
    const cell=ccc.Cell.from({outPoint:{txHash:id,index:0},cellOutput:{capacity:1000n*CKB,lock,type},outputData:ccc.hexFrom(UserData.encode({verification_data:{telegram_personal_chat_id:0,identity_verification_data:"0x"},total_points_earned:0,last_activity_timestamp:1,submission_records:[],profile_data:[ccc.bytesFrom(JSON.stringify({kind:"display_name",version:1,createdAt:1,payload:{value:"QA Contributor"}}),"utf8")],last_bonus_streak_at:0}))});
    users.set(id,cell);f.lives.set(f.point(cell.outPoint),cell);return cell;
  }
  const user=h(321),userCell=addUser(user),winners:WorkflowNativeWinner[]=[{quest:1,user,rank:1,amountShannons:CKB.toString()}],known=new Map<ccc.Hex,ccc.ClientTransactionResponse>();
  function register(tx:ccc.Transaction){known.set(tx.hash(),{transaction:tx,status:"committed",blockHash:h(90),blockNumber:100n}as ccc.ClientTransactionResponse);}
  function sync(){f.protocolCell.outputData=ccc.hexFrom(ProtocolData.encode(f.snapshot.protocolData));f.campaignCell.outputData=ccc.hexFrom(CampaignData.encode(f.snapshot.campaignData!));pool.outputData=encodeRewardWorkflow(state);pool.cellOutput.capacity=ccc.CellOutput.from({lock:script,type:script},pool.outputData).capacity+workflowTotals(state)[0];parent.outputs[0]=pool.cellOutput.clone();parent.outputsData[0]=pool.outputData;pool.outPoint.txHash=parent.hash();f.lives.set(f.point(pool.outPoint),pool);register(parent);}
  function wallet(next:ccc.Script){actor=next;f.plain.cellOutput.lock=next;f.snapshot.lockHash=next.hash();}
  sync();const getTransactionNoCache=jest.fn(async(hash:ccc.Hex)=>known.get(hash));
  Object.assign(f.client,{getTransactionNoCache,estimateCycles:jest.fn(async()=>1_000_000n),getHeaderByNumberNoCache:jest.fn(async()=>({hash:h(90)})),getTipHeader:jest.fn(async()=>({number:105n})),findCells:async function*(key:{scriptType:string;script:ccc.ScriptLike}){if(key.scriptType==="lock"){yield f.plain;return;}const wanted=ccc.Script.from(key.script);if(wanted.eq(script)){yield pool;return;}for(const cell of users.values())if(cell.cellOutput.type?.eq(wanted))yield cell;}});
  return {...f,pool,state,recipient,user,userCell,users,winners,known,getTransactionNoCache,sync,wallet,addUser,register,preview:()=>prepareWorkflowConclusion(f.signer,f.campaignId,"winners",winners)};
}
beforeEach(()=>jest.clearAllMocks());
test("campaign wizard prepares only after checking owner, current queue, pool, and selected wallet",async()=>{
  const f=fixture(),current=()=>true;
  const data={signer:f.signer,campaignTypeId:f.campaignId,context:f.snapshot} as unknown as ReviewDataset;
  const access=f.snapshot.capabilities;
  Object.assign(access,{status:"completed",canEditCampaign:true,isApproved:true});
  const scope=await readConclusionScope(data,current);
  expect(scope.canPublish).toBe(true);
  const quests=await readCampaignWinners(data,scope,current);
  const choice=newQuestWinners("native");
  choice.selected=[f.user];choice.same.amount="0.5";
  const summary=summarizeWinners(quests,[choice],"native");
  jest.mocked(assertReviewComplete).mockRejectedValueOnce(Error("pending submissions"));
  await expect(prepareCampaignResults(data,scope,summary,current)).rejects.toThrow("pending submissions");
  const preview=await prepareCampaignResults(data,scope,summary,current);
  expect(preview).toMatchObject({mode:"winners",reservedShannons:"50000000"});
  const empty=await prepareCampaignResults(data,scope,null,current);
  expect(empty).toMatchObject({mode:"no-winners",reservedShannons:"0"});
  summary.rows[0].candidate.address="different";
  await expect(prepareCampaignResults(data,scope,summary,current)).rejects.toThrow("changed wallets");
  Object.assign(access,{canEditCampaign:false});
  await expect(readConclusionScope(data,current)).rejects.toThrow("access");
  expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();
});
test("records an organizer-paid Mainnet declaration without reserving or sending CKB",async()=>{
  const f=fixture(),winner={...f.winners[0],amountShannons:"0",rank:0,mainnetCkbShannons:"12345"};
  const preview=await prepareWorkflowConclusion(f.signer,f.campaignId,"winners",[winner]);
  expect(validateWorkflowConclusion(preview).next.awards[0].mainnetCkb).toBe(12345n);
  expect(preview.reservedShannons).toBe("0");
  expect(preview.unusedShannons).toBe(CKB.toString());
  for(const amount of ["-1","1.5",(1n<<64n).toString()]){
    await expect(prepareWorkflowConclusion(f.signer,f.campaignId,"winners",[{...winner,mainnetCkbShannons:amount}])).rejects.toThrow();
  }
  expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();
});
test("publishes fixed winner/recipient and reserves the existing bonus, charging only exact added result storage plus fee",async()=>{
  const f=fixture(),p=await f.preview(),{tx,next,before}=validateWorkflowConclusion(p);
  expect(next.concluded).toBe(true);expect(next.revision).toBe(4n);expect(next.quotas).toEqual(before.quotas);expect(next.reviewers).toEqual(before.reviewers);expect(next.assets).toEqual(before.assets);expect(next.owner).toBe(before.owner);
  expect(next.awards).toEqual([{quest:1,user:f.user,lock:ccc.hexFrom(f.recipient.toBytes()),rank:1,amounts:[CKB,0n],mainnetCkb:0n,claimed:false}]);expect(p.addedStorageShannons).toBe(String(156n*CKB));expect(p.reservedShannons).toBe(String(CKB));expect(p.unusedShannons).toBe("0");expect(tx.outputs[0].capacity).toBe(643n*CKB);expect(tx.outputs[1].capacity).toBe(f.plain.cellOutput.capacity-156n*CKB-100_000n);
  expect(tx.inputs).toHaveLength(2);expect(tx.cellDeps).toHaveLength(6);expect(tx.cellDeps[3].outPoint.eq(f.userCell.outPoint)).toBe(true);expect(describeWorkflowConclusion(p)[0]).toMatchObject({name:"QA Contributor",address:ccc.Address.fromScript(f.recipient,f.client).toString(),amountShannons:CKB.toString()});expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();
});
test("explicit no-winner conclusion preserves all funds without adding profile deps or storage",async()=>{
  const f=fixture(),p=await prepareWorkflowConclusion(f.signer,f.campaignId,"no-winners",[]),{tx,next}=validateWorkflowConclusion(p);expect(next.concluded).toBe(true);expect(next.awards).toEqual([]);expect(next.quotas).toEqual(f.state.quotas);expect(p.addedStorageShannons).toBe("0");expect(p.reservedShannons).toBe("0");expect(p.unusedShannons).toBe(String(CKB));expect(tx.cellDeps).toHaveLength(5);
  await expect(prepareWorkflowConclusion(f.signer,f.campaignId,"winners",[])).rejects.toThrow();await expect(prepareWorkflowConclusion(f.signer,f.campaignId,"no-winners",f.winners)).rejects.toThrow();
});
test("multiple placements share a bounded quest budget and repeated users across quests need only one profile dependency",async()=>{
  const f=fixture();f.state.quotas.push({quest:2,balances:[CKB,0n]});f.snapshot.campaignData!.quests.push({...f.data.quests[0],quest_id:2});f.sync();const winners=[...f.winners,{...f.winners[0],quest:2}];
  const p=await prepareWorkflowConclusion(f.signer,f.campaignId,"winners",winners);expect(p.users).toHaveLength(1);expect(validateWorkflowConclusion(p).next.awards).toHaveLength(2);expect(p.reservedShannons).toBe(String(2n*CKB));
});
test("accepted Edit reviewers may publish but View and unaccepted Edit reviewers cannot",async()=>{
  for(const role of ["edit","view","pending"]){const f=fixture();f.wallet(f.recipient);f.state.reviewers[0].edit=role!=="view";f.state.reviewers[0].accepted=role!=="pending";f.sync();if(role==="edit")expect((await f.preview()).actorLockHash).toBe(f.recipient.hash());else await expect(f.preview()).rejects.toThrow(/View permission is read only/);expect(f.signOnly).not.toHaveBeenCalled();}
});
test.each(["runtime","network","code","concluded","tokens","unknown quest","unaccepted","missing user","wrong user","budget","duplicate placement","duplicate user","funds"])("wrong %s blocks before signing",async kind=>{
  const f=fixture();if(kind==="runtime")mockRuntime=null;if(kind==="network")Object.assign(f.client,{addressPrefix:"ckb"});if(kind==="code")jest.mocked(readConfirmedRewardWorkflowCode).mockRejectedValue(Error("code changed"));if(kind==="concluded"){f.state.concluded=true;f.sync();}if(kind==="tokens"){f.state.quotas[0].balances[1]=1n;f.sync();}
  if(kind==="unknown quest")f.winners[0].quest=9;if(kind==="unaccepted"){f.data.quests[0].accepted_submission_user_type_ids=[];f.sync();}if(kind==="missing user")f.users.clear();if(kind==="wrong user")f.userCell.cellOutput.type!.args=ccc.hexFrom(ConnectedTypeID.encode({type_id:f.user,connected_key:h(90)}));if(kind==="budget")f.winners[0].amountShannons=(2n*CKB).toString();
  if(kind==="duplicate user")f.winners.push({...f.winners[0],rank:2,amountShannons:"0"});
  if(kind==="duplicate placement"){const other=h(322);f.addUser(other);f.data.quests[0].accepted_submission_user_type_ids.push(other);f.sync();f.winners.push({...f.winners[0],user:other,amountShannons:"0"});}
  if(kind==="funds")f.plain.cellOutput.capacity=100n*CKB;
  await expect(f.preview()).rejects.toThrow();expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();
});
test("current candidate profiles determine names and wallets; duplicate/stale profile indices cannot be used",async()=>{
  const f=fixture(),read=await readWorkflowConclusion(f.signer,f.campaignId);expect(read.candidates).toMatchObject([{user:f.user,name:"QA Contributor",quests:[1]}]);
  f.lives.delete(f.point(f.userCell.outPoint));await expect(readWorkflowConclusion(f.signer,f.campaignId)).rejects.toThrow(/index is stale/);expect(f.signOnly).not.toHaveBeenCalled();
});
test("tampered recipient, rank, claimed flag, external reward, budgets, storage, change or deps are rejected under a new raw hash",async()=>{
  for(const kind of ["recipient","rank","claimed","external","budget","reviewers","storage","change","fee","deps","metadata"]){
    const f=fixture(),p=await f.preview(),tx=ccc.Transaction.fromBytes(p.transactionHex);
    if(["recipient","rank","claimed","external","budget","reviewers"].includes(kind)){const state=decodeRewardWorkflow(tx.outputsData[0]);if(kind==="recipient")state.awards[0].lock=ccc.hexFrom(workflowOperatorLock().toBytes());if(kind==="rank")state.awards[0].rank=2;if(kind==="claimed")state.awards[0].claimed=true;if(kind==="external")state.awards[0].mainnetCkb=1n;if(kind==="budget")state.quotas[0].balances[0]=2n*CKB;if(kind==="reviewers")state.reviewers[0].edit=true;tx.outputsData[0]=encodeRewardWorkflow(state);}
    if(kind==="storage")tx.outputs[0].capacity--;if(kind==="change")tx.outputs[1].lock=f.recipient;if(kind==="fee")tx.outputs[1].capacity--;if(kind==="deps")tx.cellDeps.splice(3,1);if(kind==="metadata")p.reservedShannons="0";
    expect(()=>validateWorkflowConclusion({...p,transactionHash:tx.hash(),transactionHex:ccc.hexFrom(tx.toBytes())})).toThrow();
  }
});
test("winner profile changes, revoked acceptance or spent pool/input block the wallet, including at the final RPC boundary",async()=>{
  for(const kind of ["profile","accepted","pool","input"]){const f=fixture(),p=await f.preview();if(kind==="profile")f.lives.delete(f.point(f.userCell.outPoint));if(kind==="accepted"){f.data.quests[0].accepted_submission_user_type_ids=[];f.sync();}if(kind==="pool")f.lives.delete(f.point(f.pool.outPoint));if(kind==="input")f.lives.delete(f.point(f.plain.outPoint));await expect(signWorkflowConclusion(f.signer,p,()=>true,f.storage)).rejects.toThrow();expect(f.signOnly).not.toHaveBeenCalled();}
  const f=fixture(),p=await f.preview();await signWorkflowConclusion(f.signer,p,()=>true,f.storage);f.client.estimateCycles=jest.fn(async()=>{f.lives.delete(f.point(f.userCell.outPoint));return 1n;});await expect(broadcastWorkflowConclusion(f.signer,f.campaignId,p.actorLockHash,()=>true,f.storage)).rejects.toThrow(/changed or was spent/);expect(f.rawSend).not.toHaveBeenCalled();
});
test("one saved signature precedes the raw RPC and uncertainty prevents repeating it",async()=>{
  const f=fixture(),p=await f.preview();await signWorkflowConclusion(f.signer,p,()=>true,f.storage);expect(f.signOnly).toHaveBeenCalledTimes(1);expect(f.rawSend).not.toHaveBeenCalled();
  f.rawSend.mockImplementation(async()=>{expect(readWorkflowConclusionReceipt(f.campaignId,p.actorLockHash,f.storage)?.phase).toBe("broadcast-attempted");throw Error("RPC timeout");});await expect(broadcastWorkflowConclusion(f.signer,f.campaignId,p.actorLockHash,()=>true,f.storage)).rejects.toThrow("RPC timeout");await expect(broadcastWorkflowConclusion(f.signer,f.campaignId,p.actorLockHash,()=>true,f.storage)).rejects.toThrow(/no unsubmitted/i);await expect(signWorkflowConclusion(f.signer,p,()=>true,f.storage)).rejects.toThrow(/already saved/);expect(f.rawSend).toHaveBeenCalledTimes(1);
});
test("storage failure blocks signing and an account change preserves the signature without submitting it",async()=>{
  const f=fixture(),p=await f.preview();await expect(signWorkflowConclusion(f.signer,p,()=>true,{...f.storage,setItem:()=>{throw Error("storage failure");}})).rejects.toThrow(/storage/);expect(f.signOnly).not.toHaveBeenCalled();let active=true;f.signOnly.mockImplementation(async tx=>{active=false;return tx;});await expect(signWorkflowConclusion(f.signer,p,()=>active,f.storage)).rejects.toThrow(/wallet or page changed/);expect(readWorkflowConclusionReceipt(f.campaignId,p.actorLockHash,f.storage)?.phase).toBe("signed");expect(f.rawSend).not.toHaveBeenCalled();
});
test("only six canonical confirmations complete publication; later claims keep historical publication confirmed",async()=>{
  const f=fixture(),p=await f.preview(),r=await signWorkflowConclusion(f.signer,p,()=>true,f.storage),tx=ccc.Transaction.fromBytes(r.transactionHex);f.register(tx);const live=ccc.Cell.from({outPoint:{txHash:r.transactionHash,index:0},cellOutput:tx.outputs[0],outputData:tx.outputsData[0]});f.lives.set(f.point(live.outPoint),live);
  expect(await checkWorkflowConclusion(f.client,r)).toEqual({status:"confirmed",confirmations:6});f.client.getTipHeader=jest.fn(async()=>({number:104n}))as never;expect(await checkWorkflowConclusion(f.client,r)).toEqual({status:"pending",confirmations:5});f.client.getHeaderByNumberNoCache=jest.fn(async()=>({hash:h(91)}))as never;expect(await checkWorkflowConclusion(f.client,r)).toEqual({status:"unknown",confirmations:0});f.client.getHeaderByNumberNoCache=jest.fn(async()=>({hash:h(90)}))as never;f.client.getTipHeader=jest.fn(async()=>({number:105n}))as never;f.lives.delete(f.point(live.outPoint));expect(await checkWorkflowConclusion(f.client,r)).toEqual({status:"confirmed",confirmations:6});
});

function pointsReviewFixture() {
  const f = fixture(), current = () => true;
  const data = {signer: f.signer, campaignTypeId: f.campaignId, context: f.snapshot} as unknown as ReviewDataset;
  Object.assign(f.snapshot.capabilities, {status: "completed", canEditCampaign: true, isApproved: true});
  const points = workflowTokenScript("points");
  f.snapshot.protocolData.protocol_config.script_code_hashes.ckb_boost_points_udt_type_code_hash = points.codeHash;
  // Both slots exist. Only the protocol's Points are funded.
  f.state.assets = ["0x", ccc.hexFrom(workflowTokenScript("qaudt").toBytes()), ccc.hexFrom(points.toBytes())];
  f.state.quotas[0].balances = [0n, 0n, 12n];
  f.sync();
  const escrow = ccc.Cell.from({
    outPoint: {txHash: h(123), index: 1},
    cellOutput: {lock: f.pool.cellOutput.lock, type: points},
    outputData: ccc.hexFrom(ccc.numToBytes(12n, 16)),
  });
  f.lives.set(f.point(escrow.outPoint), escrow);
  const find = f.client.findCells.bind(f.client);
  Object.assign(f.client, {
    url: f.runtime.rpcUrl,
    findCells: async function* (query: Parameters<typeof find>[0]) {
      if (query.scriptType === "lock" && ccc.Script.from(query.script).eq(f.pool.cellOutput.lock)) {
        yield f.pool;
        yield escrow;
      } else yield* find(query);
    },
  });
  return {...f, data, current, escrow, read: () => readConclusionScope(data, current)};
}

test("Review picks the funded Points slot and prepares the exact publication without a wallet request", async () => {
  const f = pointsReviewFixture(), scope = await f.read();
  expect(scope).toMatchObject({
    asset: "points", index: 2, canPublish: true, concluded: false,
    href: `/revamp/rewards/qa/${f.campaignId}/token-results?asset=points`,
  });
  const quests = await readCampaignWinners(f.data, scope, f.current);
  expect(quests).toMatchObject([{id: 1, funded: 12n, candidates: [{user: f.user}]}]);
  const choice = newQuestWinners(scope.asset);
  choice.selected = [f.user];
  choice.same.points = "7";
  const summary = summarizeWinners(quests, [choice], scope.asset);
  const preview = await prepareCampaignResults(f.data, scope, summary, f.current);
  expect(assertReviewComplete).toHaveBeenCalledWith(f.data, f.current);
  expect(preview).toMatchObject({mode: "winners", tokenKind: "points", reservedUnits: "7", unusedUnits: "5"});
  if (!("tokenKind" in preview)) throw Error("Expected Points publication.");
  const {after, tx} = validateWorkflowQaudtResults(preview);
  expect(after.awards).toEqual([{
    quest: 1, user: f.user, lock: ccc.hexFrom(f.recipient.toBytes()), rank: 0,
    amounts: [0n, 0n, 7n], mainnetCkb: 0n, claimed: false,
  }]);
  expect(tx.outputs[1].eq(f.escrow.cellOutput)).toBe(true);
  expect(tx.outputsData[1]).toBe(f.escrow.outputData);
  expect(tx.cellDeps[3].outPoint.txHash).toBe(f.runtime.current.testnet.ckboostPointsUdt!.transactionHash);
  expect(verifyOriginalClaimPins).toHaveBeenCalled();
  await expect(prepareCampaignResults(f.data, scope, null, f.current)).resolves.toMatchObject({
    mode: "no-winners", tokenKind: "points", reservedUnits: "0", unusedUnits: "12",
  });
  expect(f.prepare).not.toHaveBeenCalled();
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
});

test("publishing Points with an organizer declaration changes only the declaration in the pool record", async () => {
  const f = pointsReviewFixture(), scope = await f.read();
  const quests = await readCampaignWinners(f.data, scope, f.current);
  const choice = newQuestWinners(scope.asset);
  choice.selected = [f.user];
  choice.same = {asset: "mainnet", amount: "0.00000001", points: "7"};
  const summary = summarizeWinners(quests, [choice], scope.asset);
  const result = await prepareCampaignResults(f.data, scope, summary, f.current);
  if (!("tokenKind" in result)) throw Error("Expected Points publication.");
  const {after, tx} = validateWorkflowQaudtResults(result);
  expect(after.awards[0]).toMatchObject({amounts: [0n, 0n, 7n], mainnetCkb: 1n, claimed: false});
  expect(result).toMatchObject({tokenKind: "points", reservedUnits: "7", unusedUnits: "5"});
  expect(tx.outputs).toHaveLength(3);
  expect(tx.outputs[1].eq(f.escrow.cellOutput)).toBe(true);
  expect(tx.outputsData[1]).toBe(f.escrow.outputData);
  expect(tx.outputs[2].capacity).toBe(f.plain.cellOutput.capacity - BigInt(result.addedStorageShannons) - BigInt(result.feeShannons));
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
});

test.each(["native", "mainnet", "token", "bad total", "wrong escrow", "changed address"])(
  "Points review refuses a changed or mixed selection (%s)", async mode => {
    const f = pointsReviewFixture(), scope = await f.read();
    const quests = await readCampaignWinners(f.data, scope, f.current);
    const choice = newQuestWinners(scope.asset);
    choice.selected = [f.user];
    choice.same.points = "7";
    const summary = summarizeWinners(quests, [choice], scope.asset);
    if (mode === "native" || mode === "mainnet" || mode === "token") {
      summary.rows[0].amounts[mode] = 1n;
      summary.total[mode] = 1n;
    }
    if (mode === "bad total") summary.total.points++;
    if (mode === "wrong escrow") f.escrow.cellOutput.type = workflowTokenScript("qaudt");
    if (mode === "changed address") summary.rows[0].candidate.address = "different";
    await expect(prepareCampaignResults(f.data, scope, summary, f.current)).rejects.toThrow();
    expect(f.prepare).not.toHaveBeenCalled();
    expect(f.signOnly).not.toHaveBeenCalled();
    expect(f.rawSend).not.toHaveBeenCalled();
  });

test.each([0, 1])("Review does not treat Points plus funded slot %i as a single asset", async index => {
  const f = pointsReviewFixture();
  f.state.quotas[0].balances[index] = 1n;
  f.sync();
  await expect(f.read()).rejects.toThrow(/combination of assets/);
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
});

test("reopening a fully refunded Points campaign keeps its token results route without any winners", async () => {
  const f = pointsReviewFixture();
  f.state.concluded = true;
  f.state.quotas[0].balances[2] = 0n;
  f.escrow.outputData = ccc.hexFrom(ccc.numToBytes(0n, 16));
  f.sync();
  expect(await f.read()).toMatchObject({
    asset: "points", index: 2, canPublish: false, concluded: true,
    href: `/revamp/rewards/qa/${f.campaignId}/token-results?asset=points`,
  });
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
});
