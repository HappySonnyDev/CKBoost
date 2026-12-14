import {ccc} from "@ckb-ccc/connector-react";
import {ProtocolData,CampaignData,ConnectedTypeID,UserData} from "ssri-ckboost/types";
import {rewardQaFixture,h,CKB} from "./reward-qa.fixture";
import {readCreationAuthorization} from "../creation-authorization";
import {readConfirmedRewardWorkflowCode,rewardWorkflowPoolScript,workflowOperatorLock} from "../reward-workflow-code";
import {REWARD_WORKFLOW_OWNER} from "../reward-workflow-deployment";
import {encodeRewardWorkflow,decodeRewardWorkflow,workflowTotals,type WorkflowState} from "../reward-workflow-codec";
import {readWorkflowRefunds,prepareWorkflowRefund,validateWorkflowRefund,describeWorkflowRefund,signWorkflowRefund,broadcastWorkflowRefund,checkWorkflowRefund,readLatestWorkflowRefundReceipt} from "../reward-workflow-refunds";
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
  const owner=ccc.Script.from({codeHash:recipient.codeHash,hashType:"type",args:`0x12${"22".repeat(20)}00`});
  state.owner=owner.hash();state.quotas[0].balances[0]=2n*CKB;
  f.campaignCell.cellOutput.lock.args=ccc.hexFrom(ConnectedTypeID.encode({type_id:owner.hash(),connected_key:f.runtime.protocol.typeHash}));
  f.snapshot.protocolData.endorsers_whitelist.push({endorser_lock_hash:owner.hash(),endorser_name:"Organizer",endorser_description:"QA",website:"",social_links:[],verified:1});wallet(owner);sync();
  return {...f,pool,state,recipient,owner,user,userCell,users,winners,known,getTransactionNoCache,sync,wallet,addUser,register,preview:()=>prepareWorkflowRefund(f.signer,f.campaignId)};
}
beforeEach(()=>jest.clearAllMocks());
test("owner receives only unused native funds; unclaimed winner liabilities and protected storage remain exact",async()=>{
  const f=fixture(),read=await readWorkflowRefunds(f.signer,f.campaignId);expect(read.unused).toBe(CKB);expect(read.liability).toBe(CKB);expect(read.canRefund).toBe(true);
  const p=await f.preview(),{tx,before,next}=validateWorkflowRefund(p);expect(p.amountShannons).toBe(String(CKB));expect(p.poolStorageShannons).toBe(String(642n*CKB));expect(tx.outputs[0].capacity).toBe(643n*CKB);expect(tx.outputs[1].capacity-f.plain.cellOutput.capacity).toBe(CKB-100_000n);expect(tx.outputs[1].lock.eq(f.owner)).toBe(true);
  expect(next.awards).toEqual(before.awards);expect(next.reviewers).toEqual(before.reviewers);expect(next.assets).toEqual(before.assets);expect(next.quotas[0].balances).toEqual([CKB,0n]);expect(next.revision).toBe(5n);expect(next.owner).toBe(before.owner);expect(next.concluded).toBe(true);expect(describeWorkflowRefund(p)).toMatchObject([{quest:1,amountShannons:String(CKB)}]);expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();
});
test("no-winner conclusion permits refunding all principal, while claimed records never change",async()=>{
  const f=fixture();f.state.awards=[];f.sync();let v=validateWorkflowRefund(await f.preview());expect(v.amount).toBe(2n*CKB);expect(v.next.quotas[0].balances).toEqual([0n,0n]);expect(v.tx.outputs[0].capacity).toBe(v.storage);
  const g=fixture();g.state.awards[0].claimed=true;g.sync();v=validateWorkflowRefund(await g.preview());expect(v.next.awards).toEqual(g.state.awards);expect(v.amount).toBe(2n*CKB);
});
test.each(["runtime","network","code","open","zero unused","tokens","admin","view","edit","revoked owner","stale pool","pending pool","fee input"])("%s cannot start a refund signature",async kind=>{
  const f=fixture();if(kind==="runtime")mockRuntime=null;if(kind==="network")Object.assign(f.client,{addressPrefix:"ckb"});if(kind==="code")jest.mocked(readConfirmedRewardWorkflowCode).mockRejectedValue(Error("code changed"));if(kind==="open"){f.state.concluded=false;f.state.awards=[];f.sync();}if(kind==="zero unused"){f.state.quotas[0].balances[0]=CKB;f.sync();}if(kind==="tokens"){f.state.quotas[0].balances[1]=1n;f.sync();}if(kind==="admin")f.wallet(workflowOperatorLock());
  if(kind==="view"||kind==="edit"){f.wallet(f.recipient);f.state.reviewers[0].edit=kind==="edit";f.sync();}if(kind==="revoked owner"){f.snapshot.protocolData.endorsers_whitelist=[];f.sync();}if(kind==="stale pool")f.lives.delete(f.point(f.pool.outPoint));if(kind==="pending pool")f.client.getTipHeader=jest.fn(async()=>({number:104n}))as never;if(kind==="fee input")f.plain.cellOutput.capacity=ccc.CellOutput.from({lock:f.owner},"0x").capacity;
  await expect(f.preview()).rejects.toThrow();expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();
});
test("withdrawal cannot consume winner liabilities, mutate results, drain storage or pay a different wallet",async()=>{
  for(const kind of ["recipient","payout","storage","award","claimed","quota","reviewers","fee","deps","metadata"]){const f=fixture(),p=await f.preview(),tx=ccc.Transaction.fromBytes(p.transactionHex);
    if(kind==="recipient")tx.outputs[1].lock=workflowOperatorLock();if(kind==="payout")tx.outputs[1].capacity+=CKB;if(kind==="storage")tx.outputs[0].capacity--;
    if(["award","claimed","quota","reviewers"].includes(kind)){const state=decodeRewardWorkflow(tx.outputsData[0]);if(kind==="award")state.awards[0].rank=2;if(kind==="claimed")state.awards[0].claimed=true;if(kind==="quota"){state.awards[0].claimed=true;state.quotas[0].balances[0]=0n;}if(kind==="reviewers")state.reviewers[0].edit=true;tx.outputsData[0]=encodeRewardWorkflow(state);}
    if(kind==="fee")tx.outputs[1].capacity--;if(kind==="deps")tx.cellDeps.pop();if(kind==="metadata")p.amountShannons=String(2n*CKB);
    expect(()=>validateWorkflowRefund({...p,transactionHash:tx.hash(),transactionHex:ccc.hexFrom(tx.toBytes())})).toThrow();
  }
});
test("fresh ownership, pool and wallet checks apply before signing and at the raw RPC boundary",async()=>{
  const f=fixture(),p=await f.preview();f.snapshot.protocolData.endorsers_whitelist=[];f.sync();await expect(signWorkflowRefund(f.signer,p,()=>true,f.storage)).rejects.toThrow();expect(f.signOnly).not.toHaveBeenCalled();
  const g=fixture(),q=await g.preview();await signWorkflowRefund(g.signer,q,()=>true,g.storage);g.client.estimateCycles=jest.fn(async()=>{g.lives.delete(g.point(g.pool.outPoint));return 1n;});await expect(broadcastWorkflowRefund(g.signer,g.campaignId,q.actorLockHash,q.sourceOutPoint,()=>true,g.storage)).rejects.toThrow(/changed or was spent/);expect(g.rawSend).not.toHaveBeenCalled();
});
test("saved signed refund precedes RPC and uncertain broadcasts cannot be repeated",async()=>{
  const f=fixture(),p=await f.preview();await signWorkflowRefund(f.signer,p,()=>true,f.storage);expect(f.rawSend).not.toHaveBeenCalled();f.rawSend.mockImplementation(async()=>{expect(readLatestWorkflowRefundReceipt(f.campaignId,p.actorLockHash,f.storage)?.phase).toBe("broadcast-attempted");throw Error("RPC timeout");});await expect(broadcastWorkflowRefund(f.signer,f.campaignId,p.actorLockHash,p.sourceOutPoint,()=>true,f.storage)).rejects.toThrow("RPC timeout");await expect(broadcastWorkflowRefund(f.signer,f.campaignId,p.actorLockHash,p.sourceOutPoint,()=>true,f.storage)).rejects.toThrow(/no unsubmitted/i);await expect(signWorkflowRefund(f.signer,p,()=>true,f.storage)).rejects.toThrow(/already saved/);expect(f.rawSend).toHaveBeenCalledTimes(1);
});
test("storage failure and account switching cannot cause an automatic submission",async()=>{
  const f=fixture(),p=await f.preview();await expect(signWorkflowRefund(f.signer,p,()=>true,{...f.storage,setItem:()=>{throw Error("storage failure");}})).rejects.toThrow(/storage/);expect(f.signOnly).not.toHaveBeenCalled();let active=true;f.signOnly.mockImplementation(async tx=>{active=false;return tx;});await expect(signWorkflowRefund(f.signer,p,()=>active,f.storage)).rejects.toThrow(/wallet or page changed/);expect(readLatestWorkflowRefundReceipt(f.campaignId,p.actorLockHash,f.storage)?.phase).toBe("signed");expect(f.rawSend).not.toHaveBeenCalled();
});
test("six canonical confirmations clear matching recovery pointer; pending or reorg states preserve it",async()=>{
  const f=fixture(),p=await f.preview(),r=await signWorkflowRefund(f.signer,p,()=>true,f.storage),tx=ccc.Transaction.fromBytes(r.transactionHex);f.register(tx);f.client.getTipHeader=jest.fn(async()=>({number:104n}))as never;expect(await checkWorkflowRefund(f.client,r,()=>true,f.storage)).toEqual({status:"pending",confirmations:5});expect(readLatestWorkflowRefundReceipt(f.campaignId,p.actorLockHash,f.storage)).not.toBeNull();f.client.getTipHeader=jest.fn(async()=>({number:105n}))as never;f.client.getHeaderByNumberNoCache=jest.fn(async()=>({hash:h(91)}))as never;expect(await checkWorkflowRefund(f.client,r)).toEqual({status:"unknown",confirmations:0});f.client.getHeaderByNumberNoCache=jest.fn(async()=>({hash:h(90)}))as never;expect(await checkWorkflowRefund(f.client,r,()=>true,f.storage)).toEqual({status:"confirmed",confirmations:6});expect(readLatestWorkflowRefundReceipt(f.campaignId,p.actorLockHash,f.storage)).toBeNull();
});
test("a current admin who is also the original owner can return funds only to that same owner wallet",async()=>{
  const f=fixture();f.snapshot.protocolData.endorsers_whitelist=[];f.snapshot.protocolData.protocol_config.admin_lock_hash_vec.push(f.owner.hash());f.sync();const p=await f.preview(),v=validateWorkflowRefund(p);expect(v.tx.outputs[1].lock.eq(f.owner)).toBe(true);expect((await readWorkflowRefunds(f.signer,f.campaignId)).canRefund).toBe(true);
});
