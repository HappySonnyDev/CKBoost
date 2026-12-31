import {ccc} from "@ckb-ccc/connector-react";
import {ProtocolData} from "ssri-ckboost/types";
import {rewardQaFixture,h,CKB} from "./reward-qa.fixture";
import {readCreationAuthorization} from "../creation-authorization";
import {readConfirmedRewardWorkflowCode,rewardWorkflowPoolScript,workflowOperatorLock} from "../reward-workflow-code";
import {REWARD_WORKFLOW_OWNER} from "../reward-workflow-deployment";
import {encodeRewardWorkflow,decodeRewardWorkflow,type WorkflowState} from "../reward-workflow-codec";
import {prepareWorkflowReviewer,validateWorkflowReviewer,signWorkflowReviewer,broadcastWorkflowReviewer,checkWorkflowReviewer,readWorkflowReviewerReceipt} from "../reward-workflow-reviewers";
let mockRuntime:unknown;
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime}));
jest.mock("@/lib/ckb/protocol-cells",()=>({fetchProtocolCell:jest.fn()}));
jest.mock("@/lib/ckb/campaign-cells",()=>({fetchCampaignByTypeId:jest.fn()}));
jest.mock("../creation-authorization",()=>({...jest.requireActual("../creation-authorization"),readCreationAuthorization:jest.fn()}));
jest.mock("../reward-workflow-code",()=>({...jest.requireActual("../reward-workflow-code"),readConfirmedRewardWorkflowCode:jest.fn()}));
jest.mock("@/lib/pending-transactions",()=>({registerPendingTransaction:jest.fn()}));
function fixture(){
  const f=rewardQaFixture();mockRuntime=f.runtime;f.plain.cellOutput.lock=workflowOperatorLock();f.plain.cellOutput.capacity=1000n*CKB;
  f.snapshot.protocolData.protocol_config.admin_lock_hash_vec=[REWARD_WORKFLOW_OWNER];f.snapshot.protocolData.campaigns_approved=[f.campaignId];f.protocolCell.outputData=ccc.hexFrom(ProtocolData.encode(f.snapshot.protocolData));
  f.snapshot.lockHash=REWARD_WORKFLOW_OWNER;f.snapshot.capabilities.roles.admin=true;f.signer.getRecommendedAddressObj=async()=>({script:workflowOperatorLock()})as ccc.Address;
  jest.mocked(readCreationAuthorization).mockResolvedValue(f.snapshot);jest.mocked(readConfirmedRewardWorkflowCode).mockResolvedValue({cell:f.plain,confirmations:6});
  const recipient=ccc.Script.from({codeHash:h(77),hashType:"type",args:"0xabcdef"}),address=ccc.Address.fromScript(recipient,f.client).toString();
  const script=rewardWorkflowPoolScript(f.campaignCell.cellOutput.type!);
  const points=ccc.Script.from({codeHash:f.snapshot.protocolData.protocol_config.script_code_hashes.ckb_boost_points_udt_type_code_hash,hashType:"type",args:f.runtime.protocol.typeHash});
  const state:WorkflowState={owner:f.actorHash,revision:0n,concluded:false,assets:["0x",ccc.hexFrom(points.toBytes())],quotas:[{quest:1,balances:[0n,0n]}],reviewers:[],awards:[]};
  const parent=ccc.Transaction.from({inputs:[{previousOutput:{txHash:h(9),index:0}}],outputs:[{lock:script,type:script}],outputsData:[encodeRewardWorkflow(state)]});
  const pool=ccc.Cell.from({outPoint:{txHash:parent.hash(),index:0},cellOutput:parent.outputs[0],outputData:parent.outputsData[0]});f.lives.set(f.point(pool.outPoint),pool);
  const getTransactionNoCache=jest.fn(async(hash:ccc.Hex)=>hash===parent.hash()?{transaction:parent,status:"committed",blockHash:h(90),blockNumber:100n}as ccc.ClientTransactionResponse:undefined);
  Object.assign(f.client,{getTransactionNoCache,estimateCycles:jest.fn(async()=>1_000_000n),getHeaderByNumberNoCache:jest.fn(async()=>({hash:h(90)})),getTipHeader:jest.fn(async()=>({number:105n})),findCells:async function*(key:{scriptType:string}){yield key.scriptType==="type"?pool:f.plain;}});
  return {...f,pool,parent,state,recipient,address,getTransactionNoCache,preview:()=>prepareWorkflowReviewer(f.signer,f.campaignId,address,false)};
}
beforeEach(()=>jest.clearAllMocks());
test("invites a pending View reviewer with exact storage and fee, preserving reward fields and pool identity",async()=>{
  const f=fixture(),p=await f.preview(),{tx,next}=validateWorkflowReviewer(p);
  expect(next.reviewers).toEqual([{lock:f.recipient.hash(),edit:false,accepted:false}]);expect(next.revision).toBe(1n);expect(next.owner).toBe(f.state.owner);expect(next.quotas).toEqual(f.state.quotas);expect(next.assets).toEqual(f.state.assets);
  expect(p.addedStorageShannons).toBe(String(34n*CKB));expect(p.feeShannons).toBe("100000");expect(tx.outputs[0].capacity).toBe(486n*CKB);expect(tx.outputs[0].type?.eq(f.pool.cellOutput.type!)).toBe(true);
  expect(tx.inputs).toHaveLength(2);expect(tx.cellDeps).toHaveLength(5);expect(tx.witnesses[0]).toBe("0x");expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();
});
test("permission change requires renewed acceptance and preserves other accepted reviewers",async()=>{
  const f=fixture(),other=h(56);f.state.reviewers=[{lock:f.recipient.hash(),edit:false,accepted:true},{lock:other,edit:true,accepted:true}].sort((a,b)=>a.lock.localeCompare(b.lock));
  f.pool.outputData=encodeRewardWorkflow(f.state);f.pool.cellOutput.capacity=ccc.CellOutput.from({lock:f.pool.cellOutput.lock,type:f.pool.cellOutput.type},f.pool.outputData).capacity;
  f.parent.outputs[0]=f.pool.cellOutput.clone();f.parent.outputsData[0]=f.pool.outputData;f.pool.outPoint.txHash=f.parent.hash();f.lives.set(f.point(f.pool.outPoint),f.pool);
  const p=await prepareWorkflowReviewer(f.signer,f.campaignId,f.address,true),next=decodeRewardWorkflow(ccc.Transaction.fromBytes(p.transactionHex).outputsData[0]);
  expect(next.reviewers.find(r=>r.lock===f.recipient.hash())).toEqual({lock:f.recipient.hash(),edit:true,accepted:false});expect(next.reviewers.find(r=>r.lock===other)?.accepted).toBe(true);expect(p.addedStorageShannons).toBe("0");
});
test.each(["runtime","wallet","admin","mainnet","pool","code","funded","concluded","confirmations"])("wrong %s blocks preparation without signing",async kind=>{
  const f=fixture();let address=f.address;
  if(kind==="runtime")mockRuntime=null;
  if(kind==="wallet")f.signer.getRecommendedAddressObj=async()=>({script:f.actor})as ccc.Address;
  if(kind==="admin")f.snapshot.capabilities.roles.admin=false;
  if(kind==="mainnet")address=address.replace(/^ckt/,"ckb");
  if(kind==="pool")f.lives.delete(f.point(f.pool.outPoint));
  if(kind==="code")jest.mocked(readConfirmedRewardWorkflowCode).mockRejectedValue(Error("code changed"));
  if(kind==="funded"||kind==="concluded"){if(kind==="funded")f.state.quotas[0].balances[0]=1n;else f.state.concluded=true;f.pool.outputData=encodeRewardWorkflow(f.state);}
  if(kind==="confirmations")f.client.getTipHeader=jest.fn(async()=>({number:101n}))as never;
  await expect(prepareWorkflowReviewer(f.signer,f.campaignId,address,false)).rejects.toThrow();expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();
});
test("tampering with acceptance, rewards, permission, recipient, output, fee or dependencies cannot reach the wallet",async()=>{
  for(const kind of ["acceptance","rewards","permission","recipient","output","fee","deps"]){
    const f=fixture(),p=await f.preview(),tx=ccc.Transaction.fromBytes(p.transactionHex);
    if(kind==="acceptance"||kind==="rewards"){const s=decodeRewardWorkflow(tx.outputsData[0]);if(kind==="acceptance")s.reviewers[0].accepted=true;else s.quotas[0].balances[0]=1n;tx.outputsData[0]=encodeRewardWorkflow(s);}
    if(kind==="permission")p.edit=true;if(kind==="recipient")p.recipientLock=ccc.hexFrom(f.actor.toBytes());
    if(kind==="output")tx.outputs[1].lock=f.actor;if(kind==="fee")tx.outputs[1].capacity--;if(kind==="deps")tx.cellDeps.pop();
    expect(()=>validateWorkflowReviewer({...p,transactionHash:tx.hash(),transactionHex:ccc.hexFrom(tx.toBytes())})).toThrow();
  }
});
test("pool changes and wallet preparation mutations block before signing",async()=>{
  for(const kind of ["pool","wallet"]){const f=fixture(),p=await f.preview();if(kind==="pool")f.lives.delete(f.point(f.pool.outPoint));else f.prepare.mockImplementation(async tx=>{tx.outputs[1].capacity--;return tx;});await expect(signWorkflowReviewer(f.signer,p,()=>true,f.storage)).rejects.toThrow();expect(f.signOnly).not.toHaveBeenCalled();}
});
test("one saved signature precedes the raw RPC; uncertainty cannot repeat the broadcast",async()=>{
  const f=fixture(),p=await f.preview();await signWorkflowReviewer(f.signer,p,()=>true,f.storage);expect(f.signOnly).toHaveBeenCalledTimes(1);expect(f.rawSend).not.toHaveBeenCalled();
  f.rawSend.mockImplementation(async()=>{expect(readWorkflowReviewerReceipt(f.campaignId,f.storage)?.phase).toBe("broadcast-attempted");throw Error("timeout");});
  await expect(broadcastWorkflowReviewer(f.signer,f.campaignId,()=>true,f.storage)).rejects.toThrow("timeout");await expect(broadcastWorkflowReviewer(f.signer,f.campaignId,()=>true,f.storage)).rejects.toThrow(/no unsubmitted/i);await expect(signWorkflowReviewer(f.signer,p,()=>true,f.storage)).rejects.toThrow(/already saved/);expect(f.rawSend).toHaveBeenCalledTimes(1);
});
test("storage failure prevents signing; a wallet change after signing preserves the saved receipt",async()=>{
  const f=fixture(),p=await f.preview();await expect(signWorkflowReviewer(f.signer,p,()=>true,{...f.storage,setItem:()=>{throw Error("storage");}})).rejects.toThrow("storage");expect(f.signOnly).not.toHaveBeenCalled();
  let active=true;f.signOnly.mockImplementation(async tx=>{active=false;return tx;});await expect(signWorkflowReviewer(f.signer,p,()=>active,f.storage)).rejects.toThrow(/wallet or page changed/);expect(readWorkflowReviewerReceipt(f.campaignId,f.storage)?.phase).toBe("signed");expect(f.rawSend).not.toHaveBeenCalled();
});
test("confirmation requires six canonical blocks of the exact invitation output",async()=>{
  const f=fixture(),p=await f.preview(),r=await signWorkflowReviewer(f.signer,p,()=>true,f.storage),tx=ccc.Transaction.fromBytes(r.transactionHex);
  await broadcastWorkflowReviewer(f.signer,f.campaignId,()=>true,f.storage);expect(f.rawSend).toHaveBeenCalledTimes(1);
  f.getTransactionNoCache.mockResolvedValue({transaction:tx,status:"committed",blockHash:h(90),blockNumber:100n}as ccc.ClientTransactionResponse);
  const live=ccc.Cell.from({outPoint:{txHash:r.transactionHash,index:0},cellOutput:tx.outputs[0],outputData:tx.outputsData[0]});f.lives.set(f.point(live.outPoint),live);
  expect(await checkWorkflowReviewer(f.client,r)).toEqual({status:"confirmed",confirmations:6});f.client.getHeaderByNumberNoCache=jest.fn(async()=>({hash:h(91)}))as never;
  expect(await checkWorkflowReviewer(f.client,r)).toEqual({status:"unknown",confirmations:0});f.client.getHeaderByNumberNoCache=jest.fn(async()=>({hash:h(90)}))as never;live.outputData="0x";await expect(checkWorkflowReviewer(f.client,r)).rejects.toThrow(/output has changed/);
  f.lives.delete(f.point(live.outPoint));expect(await checkWorkflowReviewer(f.client,r)).toEqual({status:"confirmed",confirmations:6});
});
