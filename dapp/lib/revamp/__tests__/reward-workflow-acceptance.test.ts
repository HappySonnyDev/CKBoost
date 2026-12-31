import {ccc} from "@ckb-ccc/connector-react";
import {ProtocolData} from "ssri-ckboost/types";
import {rewardQaFixture,h,CKB} from "./reward-qa.fixture";
import {readCreationAuthorization} from "../creation-authorization";
import {readConfirmedRewardWorkflowCode,rewardWorkflowPoolScript,workflowOperatorLock} from "../reward-workflow-code";
import {REWARD_WORKFLOW_OWNER} from "../reward-workflow-deployment";
import {encodeRewardWorkflow,decodeRewardWorkflow,type WorkflowState} from "../reward-workflow-codec";
import {prepareWorkflowAcceptance,validateWorkflowAcceptance,signWorkflowAcceptance,broadcastWorkflowAcceptance,checkWorkflowAcceptance,readWorkflowAcceptanceReceipt,workflowAcceptanceReceiptKey} from "../reward-workflow-acceptance";
let mockRuntime:unknown;
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime}));
jest.mock("@/lib/ckb/protocol-cells",()=>({fetchProtocolCell:jest.fn()}));
jest.mock("@/lib/ckb/campaign-cells",()=>({fetchCampaignByTypeId:jest.fn()}));
jest.mock("../creation-authorization",()=>({...jest.requireActual("../creation-authorization"),readCreationAuthorization:jest.fn()}));
jest.mock("../reward-workflow-code",()=>({...jest.requireActual("../reward-workflow-code"),readConfirmedRewardWorkflowCode:jest.fn()}));
jest.mock("@/lib/pending-transactions",()=>({registerPendingTransaction:jest.fn()}));
function fixture(){
  const f=rewardQaFixture();mockRuntime=f.runtime;
  const actor=ccc.Script.from({codeHash:workflowOperatorLock().codeHash,hashType:"type",args:`0x12${"11".repeat(20)}00`}),actorHash=actor.hash(),address=ccc.Address.fromScript(actor,f.client);
  f.plain.cellOutput.lock=actor;f.plain.cellOutput.capacity=1000n*CKB;f.snapshot.protocolData.protocol_config.admin_lock_hash_vec=[REWARD_WORKFLOW_OWNER];f.snapshot.protocolData.campaigns_approved=[f.campaignId];f.protocolCell.outputData=ccc.hexFrom(ProtocolData.encode(f.snapshot.protocolData));
  f.snapshot.lockHash=actorHash;f.snapshot.capabilities.roles.admin=false;f.signer.getRecommendedAddressObj=async()=>address;
  jest.mocked(readCreationAuthorization).mockResolvedValue(f.snapshot);jest.mocked(readConfirmedRewardWorkflowCode).mockResolvedValue({cell:f.plain,confirmations:6});
  const script=rewardWorkflowPoolScript(f.campaignCell.cellOutput.type!),points=ccc.Script.from({codeHash:f.snapshot.protocolData.protocol_config.script_code_hashes.ckb_boost_points_udt_type_code_hash,hashType:"type",args:f.runtime.protocol.typeHash});
  const state:WorkflowState={owner:f.actorHash,revision:1n,concluded:false,assets:["0x",ccc.hexFrom(points.toBytes())],quotas:[{quest:1,balances:[0n,0n]}],reviewers:[{lock:actorHash,edit:false,accepted:false}],awards:[]};
  const parent=ccc.Transaction.from({inputs:[{previousOutput:{txHash:h(9),index:0}}],outputs:[{lock:script,type:script}],outputsData:[encodeRewardWorkflow(state)]});
  const pool=ccc.Cell.from({outPoint:{txHash:parent.hash(),index:0},cellOutput:parent.outputs[0],outputData:parent.outputsData[0]});f.lives.set(f.point(pool.outPoint),pool);
  const getTransactionNoCache=jest.fn(async(hash:ccc.Hex)=>hash===parent.hash()?{transaction:parent,status:"committed",blockHash:h(90),blockNumber:100n}as ccc.ClientTransactionResponse:undefined);
  Object.assign(f.client,{getTransactionNoCache,estimateCycles:jest.fn(async()=>1_000_000n),getHeaderByNumberNoCache:jest.fn(async()=>({hash:h(90)})),getTipHeader:jest.fn(async()=>({number:105n})),findCells:async function*(key:{scriptType:string}){yield key.scriptType==="type"?pool:f.plain;}});
  function syncPool(){pool.outputData=encodeRewardWorkflow(state);pool.cellOutput.capacity=ccc.CellOutput.from({lock:script,type:script},pool.outputData).capacity;parent.outputs[0]=pool.cellOutput.clone();parent.outputsData[0]=pool.outputData;pool.outPoint.txHash=parent.hash();f.lives.set(f.point(pool.outPoint),pool);}
  return {...f,invitee:actor,inviteeHash:actorHash,address,pool,parent,state,getTransactionNoCache,syncPool,preview:()=>prepareWorkflowAcceptance(f.signer,f.campaignId)};
}
beforeEach(()=>jest.clearAllMocks());
test("only the invitee's pending acceptance and revision change; no new storage or reward spending",async()=>{
  const f=fixture(),p=await f.preview(),{tx,next,before}=validateWorkflowAcceptance(p);
  expect(next.reviewers).toEqual([{lock:f.inviteeHash,edit:false,accepted:true}]);expect(next.revision).toBe(2n);
  expect({...next,reviewers:before.reviewers,revision:before.revision}).toEqual(before);expect(tx.outputs[0].capacity).toBe(f.pool.cellOutput.capacity);expect(p.feeShannons).toBe("100000");
  expect(tx.inputs).toHaveLength(2);expect(tx.inputs[0].previousOutput.eq(f.pool.outPoint)).toBe(true);expect(tx.outputs[1].lock.eq(f.invitee)).toBe(true);expect(tx.outputs[1].capacity).toBe(f.plain.cellOutput.capacity-100_000n);
  expect(tx.witnesses[0]).toBe("0x");expect(tx.cellDeps).toHaveLength(5);expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();
});
test("accepting Edit keeps that permission and unrelated accepted reviewers unchanged",async()=>{
  const f=fixture();f.state.reviewers[0].edit=true;f.state.reviewers.push({lock:h(61),edit:false,accepted:true});f.state.reviewers.sort((a,b)=>a.lock.localeCompare(b.lock));f.syncPool();
  const p=await f.preview(),{next}=validateWorkflowAcceptance(p);expect(p.edit).toBe(true);expect(next.reviewers.find(r=>r.lock===f.inviteeHash)).toEqual({lock:f.inviteeHash,edit:true,accepted:true});expect(next.reviewers.find(r=>r.lock===h(61))).toEqual({lock:h(61),edit:false,accepted:true});
});
test.each(["runtime","network","wallet","admin","missing","accepted","funded","concluded","fee input","code","confirmations"])("wrong %s blocks acceptance before wallet signing",async kind=>{
  const f=fixture();
  if(kind==="runtime")mockRuntime=null;if(kind==="network")Object.assign(f.client,{addressPrefix:"ckb"});
  if(kind==="wallet")f.signer.getRecommendedAddressObj=async()=>ccc.Address.fromScript(workflowOperatorLock(),f.client);
  if(kind==="admin"){f.snapshot.protocolData.protocol_config.admin_lock_hash_vec.push(f.inviteeHash);f.protocolCell.outputData=ccc.hexFrom(ProtocolData.encode(f.snapshot.protocolData));}
  if(kind==="missing")f.state.reviewers=[];if(kind==="accepted")f.state.reviewers[0].accepted=true;if(kind==="funded")f.state.quotas[0].balances[0]=1n;if(kind==="concluded")f.state.concluded=true;
  if(["missing","accepted","funded","concluded"].includes(kind))f.syncPool();
  if(kind==="fee input")f.plain.cellOutput.capacity=1n;if(kind==="code")jest.mocked(readConfirmedRewardWorkflowCode).mockRejectedValue(Error("code changed"));if(kind==="confirmations")f.client.getTipHeader=jest.fn(async()=>({number:101n}))as never;
  await expect(f.preview()).rejects.toThrow();expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();
});
test("self-elevated permissions, rewards, owner, wallet change, fee, storage or deps are rejected even under a new raw hash",async()=>{
  for(const kind of ["permission","rewards","owner","wallet change","fee","storage","deps"]){
    const f=fixture(),p=await f.preview(),tx=ccc.Transaction.fromBytes(p.transactionHex);
    if(["permission","rewards","owner"].includes(kind)){const s=decodeRewardWorkflow(tx.outputsData[0]);if(kind==="permission"){s.reviewers[0].edit=true;p.edit=true;}if(kind==="rewards")s.quotas[0].balances[0]=1n;if(kind==="owner")s.owner=h(62);tx.outputsData[0]=encodeRewardWorkflow(s);}
    if(kind==="wallet change")tx.outputs[1].lock=workflowOperatorLock();if(kind==="fee")tx.outputs[1].capacity--;if(kind==="storage")tx.outputs[0].capacity++;if(kind==="deps")tx.cellDeps.pop();
    expect(()=>validateWorkflowAcceptance({...p,transactionHash:tx.hash(),transactionHex:ccc.hexFrom(tx.toBytes())})).toThrow();
  }
});
test("revoked or changed invitation, spent input, wrong signer and wallet mutation all block signing",async()=>{
  for(const kind of ["pool","input","signer","body"]){
    const f=fixture(),p=await f.preview();if(kind==="pool")f.lives.delete(f.point(f.pool.outPoint));if(kind==="input")f.lives.delete(f.point(f.plain.outPoint));if(kind==="signer")f.signer.getRecommendedAddressObj=async()=>ccc.Address.fromScript(workflowOperatorLock(),f.client);if(kind==="body")f.prepare.mockImplementation(async tx=>{tx.outputs[1].capacity--;return tx;});
    await expect(signWorkflowAcceptance(f.signer,p,()=>true,f.storage)).rejects.toThrow();expect(f.signOnly).not.toHaveBeenCalled();
  }
});
test("saved acceptance is durable before one raw broadcast; uncertain outcomes cannot repeat sign or send",async()=>{
  const f=fixture(),p=await f.preview(),r=await signWorkflowAcceptance(f.signer,p,()=>true,f.storage);expect(r.phase).toBe("signed");expect(f.signOnly).toHaveBeenCalledTimes(1);expect(f.rawSend).not.toHaveBeenCalled();
  f.rawSend.mockImplementation(async()=>{expect(readWorkflowAcceptanceReceipt(f.campaignId,f.inviteeHash,f.storage)?.phase).toBe("broadcast-attempted");throw Error("RPC timeout");});
  await expect(broadcastWorkflowAcceptance(f.signer,f.campaignId,f.inviteeHash,()=>true,f.storage)).rejects.toThrow("RPC timeout");await expect(broadcastWorkflowAcceptance(f.signer,f.campaignId,f.inviteeHash,()=>true,f.storage)).rejects.toThrow(/no unsubmitted/i);await expect(signWorkflowAcceptance(f.signer,p,()=>true,f.storage)).rejects.toThrow(/already saved/);expect(f.rawSend).toHaveBeenCalledTimes(1);
});
test("a pool change after cycle estimation still blocks the final raw RPC",async()=>{
  const f=fixture(),p=await f.preview();await signWorkflowAcceptance(f.signer,p,()=>true,f.storage);
  f.client.estimateCycles=jest.fn(async()=>{f.lives.delete(f.point(f.pool.outPoint));return 1_000_000n;});
  await expect(broadcastWorkflowAcceptance(f.signer,f.campaignId,f.inviteeHash,()=>true,f.storage)).rejects.toThrow(/changed or was spent/);expect(f.rawSend).not.toHaveBeenCalled();expect(readWorkflowAcceptanceReceipt(f.campaignId,f.inviteeHash,f.storage)?.phase).toBe("signed");
});
test("a storage failure blocks the wallet; an account switch during signing preserves receipt and forbids broadcast",async()=>{
  const f=fixture(),p=await f.preview();await expect(signWorkflowAcceptance(f.signer,p,()=>true,{...f.storage,setItem:()=>{throw Error("storage failure");}})).rejects.toThrow(/storage/);expect(f.signOnly).not.toHaveBeenCalled();let active=true;
  f.signOnly.mockImplementation(async tx=>{active=false;return tx;});await expect(signWorkflowAcceptance(f.signer,p,()=>active,f.storage)).rejects.toThrow(/wallet or page changed/);expect(readWorkflowAcceptanceReceipt(f.campaignId,f.inviteeHash,f.storage)?.phase).toBe("signed");await expect(broadcastWorkflowAcceptance(f.signer,f.campaignId,f.inviteeHash,()=>active,f.storage)).rejects.toThrow();expect(f.rawSend).not.toHaveBeenCalled();
});
test("receipts cannot be copied to another actor or silently downgraded after an attempted broadcast",async()=>{
  const f=fixture(),p=await f.preview(),r=await signWorkflowAcceptance(f.signer,p,()=>true,f.storage);const other=h(60);f.storage.setItem(workflowAcceptanceReceiptKey(f.campaignId,other),JSON.stringify(r));expect(()=>readWorkflowAcceptanceReceipt(f.campaignId,other,f.storage)).toThrow(/Invalid saved/);
  await broadcastWorkflowAcceptance(f.signer,f.campaignId,f.inviteeHash,()=>true,f.storage);f.storage.setItem(workflowAcceptanceReceiptKey(f.campaignId,f.inviteeHash),JSON.stringify(r));expect(readWorkflowAcceptanceReceipt(f.campaignId,f.inviteeHash,f.storage)?.phase).toBe("broadcast-attempted");expect(f.rawSend).toHaveBeenCalledTimes(1);
});
test("confirmation requires six canonical blocks and matches the reviewed output; a later spend retains historical confirmation",async()=>{
  const f=fixture(),p=await f.preview(),r=await signWorkflowAcceptance(f.signer,p,()=>true,f.storage),tx=ccc.Transaction.fromBytes(r.transactionHex);f.getTransactionNoCache.mockResolvedValue({transaction:tx,status:"committed",blockHash:h(90),blockNumber:100n}as ccc.ClientTransactionResponse);
  const live=ccc.Cell.from({outPoint:{txHash:r.transactionHash,index:0},cellOutput:tx.outputs[0],outputData:tx.outputsData[0]});f.lives.set(f.point(live.outPoint),live);
  expect(await checkWorkflowAcceptance(f.client,r)).toEqual({status:"confirmed",confirmations:6});f.client.getTipHeader=jest.fn(async()=>({number:104n}))as never;expect(await checkWorkflowAcceptance(f.client,r)).toEqual({status:"pending",confirmations:5});f.client.getTipHeader=jest.fn(async()=>({number:105n}))as never;
  f.client.getHeaderByNumberNoCache=jest.fn(async()=>({hash:h(91)}))as never;expect(await checkWorkflowAcceptance(f.client,r)).toEqual({status:"unknown",confirmations:0});f.client.getHeaderByNumberNoCache=jest.fn(async()=>({hash:h(90)}))as never;
  live.outputData="0x";await expect(checkWorkflowAcceptance(f.client,r)).rejects.toThrow(/output has changed/);f.lives.delete(f.point(live.outPoint));expect(await checkWorkflowAcceptance(f.client,r)).toEqual({status:"confirmed",confirmations:6});
});
