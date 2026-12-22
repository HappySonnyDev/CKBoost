import {ccc} from "@ckb-ccc/connector-react";
import {ProtocolData,CampaignData,ConnectedTypeID,UserData} from "ssri-ckboost/types";
import {rewardQaFixture,h,CKB} from "./reward-qa.fixture";
import {readCreationAuthorization} from "../creation-authorization";
import {readConfirmedRewardWorkflowCode,rewardWorkflowPoolScript,workflowOperatorLock} from "../reward-workflow-code";
import {REWARD_WORKFLOW_OWNER} from "../reward-workflow-deployment";
import {encodeRewardWorkflow,decodeRewardWorkflow,workflowTotals,type WorkflowState} from "../reward-workflow-codec";
import {readWorkflowClaims,prepareWorkflowClaim,validateWorkflowClaim,describeWorkflowClaim,signWorkflowClaim,broadcastWorkflowClaim,checkWorkflowClaim,readLatestWorkflowClaimReceipt} from "../reward-workflow-claims";
let mockRuntime:unknown;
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
  const user=h(321),userCell=addUser(user),winners=[{quest:1,user,rank:1,amountShannons:CKB.toString()}],known=new Map<ccc.Hex,ccc.ClientTransactionResponse>();
  function register(tx:ccc.Transaction){known.set(tx.hash(),{transaction:tx,status:"committed",blockHash:h(90),blockNumber:100n}as ccc.ClientTransactionResponse);}
  function sync(){f.protocolCell.outputData=ccc.hexFrom(ProtocolData.encode(f.snapshot.protocolData));f.campaignCell.outputData=ccc.hexFrom(CampaignData.encode(f.snapshot.campaignData!));pool.outputData=encodeRewardWorkflow(state);pool.cellOutput.capacity=ccc.CellOutput.from({lock:script,type:script},pool.outputData).capacity+workflowTotals(state)[0];parent.outputs[0]=pool.cellOutput.clone();parent.outputsData[0]=pool.outputData;pool.outPoint.txHash=parent.hash();f.lives.set(f.point(pool.outPoint),pool);register(parent);}
  function wallet(next:ccc.Script){actor=next;f.plain.cellOutput.lock=next;f.snapshot.lockHash=next.hash();}
  sync();const getTransactionNoCache=jest.fn(async(hash:ccc.Hex)=>known.get(hash));
  Object.assign(f.client,{getTransactionNoCache,estimateCycles:jest.fn(async()=>1_000_000n),getHeaderByNumberNoCache:jest.fn(async()=>({hash:h(90)})),getTipHeader:jest.fn(async()=>({number:105n})),findCells:async function*(key:{scriptType:string;script:ccc.ScriptLike}){if(key.scriptType==="lock"){yield f.plain;return;}const wanted=ccc.Script.from(key.script);if(wanted.eq(script)){yield pool;return;}for(const cell of users.values())if(cell.cellOutput.type?.eq(wanted))yield cell;}});
  state.concluded=true;state.revision=4n;state.awards=[{quest:1,user,lock:ccc.hexFrom(recipient.toBytes()),rank:1,amounts:[CKB,0n],mainnetCkb:0n,claimed:false}];wallet(recipient);sync();
  return {...f,pool,state,recipient,user,userCell,users,winners,known,getTransactionNoCache,sync,wallet,addUser,register,preview:()=>prepareWorkflowClaim(f.signer,f.campaignId)};
}
beforeEach(()=>jest.clearAllMocks());
test("a frozen winner can claim without Edit permission; one exact payout preserves 642 tCKB storage and all other records",async()=>{
  const f=fixture(),p=await f.preview(),{tx,before,next}=validateWorkflowClaim(p);
  expect(p.amountShannons).toBe(String(CKB));expect(p.feeShannons).toBe("100000");expect(p.poolStorageShannons).toBe(String(642n*CKB));
  expect(next.awards).toEqual([{...before.awards[0],claimed:true}]);expect(next.quotas[0].balances).toEqual([0n,0n]);expect(next.revision).toBe(5n);expect(next.owner).toBe(before.owner);expect(next.reviewers).toEqual(before.reviewers);expect(next.assets).toEqual(before.assets);expect(next.concluded).toBe(true);
  expect(tx.outputs[0].capacity).toBe(642n*CKB);expect(tx.outputs[1].capacity-f.plain.cellOutput.capacity).toBe(CKB-100_000n);expect(tx.outputs[1].lock.eq(f.recipient)).toBe(true);expect(tx.cellDeps).toHaveLength(5);expect(describeWorkflowClaim(p)).toMatchObject([{quest:1,user:f.user,rank:1,amountShannons:String(CKB)}]);expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();
});
test("read-only claims list is fixed by the winner lock; a deleted or changed profile cannot redirect it",async()=>{
  const f=fixture();f.users.clear();f.lives.delete(f.point(f.userCell.outPoint));const read=await readWorkflowClaims(f.signer,f.campaignId);expect(read.canClaim).toBe(true);expect(read.amount).toBe(CKB);expect(read.own).toHaveLength(1);expect(read.available).toHaveLength(1);expect((await f.preview()).actorLockHash).toBe(f.recipient.hash());
});
test.each(["runtime","network","code","not concluded","already claimed","zero bonus","tokens","admin","wrong wallet","funds","pending pool","stale index"])("%s blocks before wallet signing",async kind=>{
  const f=fixture();if(kind==="runtime")mockRuntime=null;if(kind==="network")Object.assign(f.client,{addressPrefix:"ckb"});if(kind==="code")jest.mocked(readConfirmedRewardWorkflowCode).mockRejectedValue(Error("code changed"));
  if(kind==="not concluded"){f.state.concluded=false;f.state.awards=[];f.sync();}if(kind==="already claimed"){f.state.awards[0].claimed=true;f.state.quotas[0].balances[0]=0n;f.sync();}if(kind==="zero bonus"){f.state.awards[0].amounts[0]=0n;f.state.awards[0].mainnetCkb=CKB;f.sync();}if(kind==="tokens"){f.state.quotas[0].balances[1]=1n;f.sync();}
  if(kind==="admin")f.wallet(workflowOperatorLock());if(kind==="wrong wallet")f.wallet(ccc.Script.from({codeHash:f.recipient.codeHash,hashType:"type",args:`0x12${"22".repeat(20)}00`}));if(kind==="funds")f.plain.cellOutput.capacity=ccc.CellOutput.from({lock:f.recipient},"0x").capacity;
  if(kind==="pending pool")f.client.getTipHeader=jest.fn(async()=>({number:104n}))as never;if(kind==="stale index")f.lives.delete(f.point(f.pool.outPoint));
  await expect(f.preview()).rejects.toThrow();expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();
});
test("unrelated and already claimed awards are preserved and only 16 current-wallet awards enter one claim",async()=>{
  const f=fixture();f.state.awards=Array.from({length:18},(_,i)=>({...f.state.awards[0],user:h(321+i),rank:i===0?1:0,claimed:i===17}));f.state.quotas[0].balances[0]=17n*CKB;f.sync();
  const read=await readWorkflowClaims(f.signer,f.campaignId);expect(read.available).toHaveLength(17);expect(read.amount).toBe(16n*CKB);
  const p=await f.preview(),v=validateWorkflowClaim(p);expect(v.awards).toHaveLength(16);expect(v.next.awards[16].claimed).toBe(false);expect(v.next.awards[17].claimed).toBe(true);expect(v.next.quotas[0].balances[0]).toBe(CKB);
  f.state.awards=[f.state.awards[0],{...f.state.awards[1],lock:ccc.hexFrom(workflowOperatorLock().toBytes())}];f.state.quotas[0].balances[0]=2n*CKB;f.sync();const other=validateWorkflowClaim(await f.preview());expect(other.next.awards[1].claimed).toBe(false);expect(other.next.quotas[0].balances[0]).toBe(CKB);
});
test("recipient, payout, storage, claimed flags, awards, budgets and dependency tampering fail even with a new hash",async()=>{
  for(const kind of ["recipient","payout","storage","claimed","award","budget","reviewers","fee","deps","inputs","metadata"]){
    const f=fixture(),p=await f.preview(),tx=ccc.Transaction.fromBytes(p.transactionHex);
    if(kind==="recipient")tx.outputs[1].lock=workflowOperatorLock();if(kind==="payout")tx.outputs[1].capacity++;if(kind==="storage")tx.outputs[0].capacity--;
    if(["claimed","award","budget","reviewers"].includes(kind)){const state=decodeRewardWorkflow(tx.outputsData[0]);if(kind==="claimed")state.awards[0].claimed=false;if(kind==="award")state.awards[0].rank=2;if(kind==="budget")state.quotas[0].balances[0]=CKB;if(kind==="reviewers")state.reviewers[0].edit=true;try{tx.outputsData[0]=encodeRewardWorkflow(state);}catch{continue;}}
    if(kind==="fee")tx.outputs[1].capacity--;if(kind==="deps")tx.cellDeps.pop();if(kind==="inputs")tx.inputs[1].since=1n;if(kind==="metadata")p.amountShannons="1";
    expect(()=>validateWorkflowClaim({...p,transactionHash:tx.hash(),transactionHex:ccc.hexFrom(tx.toBytes())})).toThrow();
  }
});
test("fresh input, pool, protocol and wallet changes block signing and final RPC submission",async()=>{
  for(const kind of ["input","pool","protocol","wallet"]){const f=fixture(),p=await f.preview();if(kind==="input")f.lives.delete(f.point(f.plain.outPoint));if(kind==="pool")f.lives.delete(f.point(f.pool.outPoint));if(kind==="protocol")f.lives.delete(f.point(f.protocolCell.outPoint));if(kind==="wallet")f.wallet(workflowOperatorLock());await expect(signWorkflowClaim(f.signer,p,()=>true,f.storage)).rejects.toThrow();expect(f.signOnly).not.toHaveBeenCalled();}
  const f=fixture(),p=await f.preview();await signWorkflowClaim(f.signer,p,()=>true,f.storage);f.client.estimateCycles=jest.fn(async()=>{f.lives.delete(f.point(f.pool.outPoint));return 1n;});await expect(broadcastWorkflowClaim(f.signer,f.campaignId,p.actorLockHash,p.sourceOutPoint,()=>true,f.storage)).rejects.toThrow(/changed or was spent/);expect(f.rawSend).not.toHaveBeenCalled();
});
test("signature is durable before RPC, and an uncertain claim cannot be signed or broadcast twice",async()=>{
  const f=fixture(),p=await f.preview();await signWorkflowClaim(f.signer,p,()=>true,f.storage);expect(f.signOnly).toHaveBeenCalledTimes(1);expect(f.rawSend).not.toHaveBeenCalled();
  f.rawSend.mockImplementation(async()=>{expect(readLatestWorkflowClaimReceipt(f.campaignId,p.actorLockHash,f.storage)?.phase).toBe("broadcast-attempted");throw Error("RPC timeout");});await expect(broadcastWorkflowClaim(f.signer,f.campaignId,p.actorLockHash,p.sourceOutPoint,()=>true,f.storage)).rejects.toThrow("RPC timeout");await expect(broadcastWorkflowClaim(f.signer,f.campaignId,p.actorLockHash,p.sourceOutPoint,()=>true,f.storage)).rejects.toThrow(/no unsubmitted/i);await expect(signWorkflowClaim(f.signer,p,()=>true,f.storage)).rejects.toThrow(/already saved/);expect(f.rawSend).toHaveBeenCalledTimes(1);
});
test("durable storage failure blocks signing; switching account during wallet confirmation saves but does not broadcast",async()=>{
  const f=fixture(),p=await f.preview();await expect(signWorkflowClaim(f.signer,p,()=>true,{...f.storage,setItem:()=>{throw Error("storage failure");}})).rejects.toThrow(/storage/);expect(f.signOnly).not.toHaveBeenCalled();let active=true;f.signOnly.mockImplementation(async tx=>{active=false;return tx;});await expect(signWorkflowClaim(f.signer,p,()=>active,f.storage)).rejects.toThrow(/wallet or page changed/);expect(readLatestWorkflowClaimReceipt(f.campaignId,p.actorLockHash,f.storage)?.phase).toBe("signed");expect(f.rawSend).not.toHaveBeenCalled();
});
test("six canonical confirmations finalize a claim; confirmation removes only its matching recovery pointer",async()=>{
  const f=fixture(),p=await f.preview(),r=await signWorkflowClaim(f.signer,p,()=>true,f.storage),tx=ccc.Transaction.fromBytes(r.transactionHex);f.register(tx);
  const live=ccc.Cell.from({outPoint:{txHash:r.transactionHash,index:0},cellOutput:tx.outputs[0],outputData:tx.outputsData[0]});f.lives.set(f.point(live.outPoint),live);
  f.client.getTipHeader=jest.fn(async()=>({number:104n}))as never;expect(await checkWorkflowClaim(f.client,r,()=>true,f.storage)).toEqual({status:"pending",confirmations:5});expect(readLatestWorkflowClaimReceipt(f.campaignId,p.actorLockHash,f.storage)).not.toBeNull();
  f.client.getTipHeader=jest.fn(async()=>({number:105n}))as never;f.client.getHeaderByNumberNoCache=jest.fn(async()=>({hash:h(91)}))as never;expect(await checkWorkflowClaim(f.client,r)).toEqual({status:"unknown",confirmations:0});
  f.client.getHeaderByNumberNoCache=jest.fn(async()=>({hash:h(90)}))as never;
  await expect(checkWorkflowClaim(f.client,r,()=>true,f.storage,async()=>{throw Error("Wallet disconnected");})).rejects.toThrow("Wallet disconnected");
  expect(readLatestWorkflowClaimReceipt(f.campaignId,p.actorLockHash,f.storage)?.transactionHash).toBe(r.transactionHash);
  expect(await checkWorkflowClaim(f.client,r,()=>true,f.storage)).toEqual({status:"confirmed",confirmations:6});
  expect(readLatestWorkflowClaimReceipt(f.campaignId,p.actorLockHash,f.storage)).toBeNull();
  f.lives.delete(f.point(live.outPoint));
  expect(await checkWorkflowClaim(f.client,r)).toEqual({status:"confirmed",confirmations:6});
});
