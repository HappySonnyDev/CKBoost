import {ccc} from "@ckb-ccc/connector-react";
import {ProtocolData} from "ssri-ckboost/types";
import {rewardQaFixture,h,CKB} from "./reward-qa.fixture";
import {readCreationAuthorization} from "../creation-authorization";
import {WORKFLOW_CODE,readConfirmedRewardWorkflowCode,workflowOperatorLock} from "../reward-workflow-code";
import {REWARD_WORKFLOW_OWNER} from "../reward-workflow-deployment";
import {decodeRewardWorkflow} from "../reward-workflow-codec";
import {prepareWorkflowInitialization,validateWorkflowInitialization,signWorkflowInitialization,broadcastWorkflowInitialization,readWorkflowInitializationReceipt,checkWorkflowInitialization} from "../reward-workflow-initialization";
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
  const lock=workflowOperatorLock();f.plain.outPoint=ccc.OutPoint.from(WORKFLOW_CODE.initializationSeed);f.plain.cellOutput.lock=lock;f.plain.cellOutput.capacity=200_000n*CKB;f.lives.set(f.point(f.plain.outPoint),f.plain);
  f.snapshot.protocolData.protocol_config.admin_lock_hash_vec=[REWARD_WORKFLOW_OWNER];f.snapshot.protocolData.campaigns_approved=[f.campaignId];
  f.protocolCell.outputData=ccc.hexFrom(ProtocolData.encode(f.snapshot.protocolData));
  f.snapshot.lockHash=REWARD_WORKFLOW_OWNER;f.snapshot.capabilities.roles.admin=true;
  f.signer.getRecommendedAddressObj=jest.fn(async()=>({script:lock}) as ccc.Address);
  jest.mocked(readCreationAuthorization).mockResolvedValue(f.snapshot);
  jest.mocked(readConfirmedRewardWorkflowCode).mockResolvedValue({cell:f.plain,confirmations:6});
  const getTransactionNoCache=jest.fn(async(_hash:ccc.Hex)=>undefined as ccc.ClientTransactionResponse|undefined),estimateCycles=jest.fn(async()=>1_000_000n);
  Object.assign(f.client,{findCells:async function*(){},getTransactionNoCache,estimateCycles,getHeaderByNumberNoCache:jest.fn(async()=>({hash:h(90)})),getTipHeader:jest.fn(async()=>({number:105n}))});
  return {...f,getTransactionNoCache,estimateCycles,preview:()=>prepareWorkflowInitialization(f.signer,f.campaignId)};
}
beforeEach(()=>jest.clearAllMocks());
test("prepares exact zero-funded state, verified campaign owner, minimum storage and plain change without signing",async()=>{
  const f=fixture(),value=await f.preview(),{tx}=validateWorkflowInitialization(value),state=decodeRewardWorkflow(tx.outputsData[0]);
  expect(state.owner).toBe(f.actorHash);expect(state.revision).toBe(0n);expect(state.assets).toHaveLength(2);expect(state.quotas).toEqual([{quest:1,balances:[0n,0n]}]);
  expect(value.storageShannons).toBe(String(452n*CKB));expect(value.feeShannons).toBe("100000");expect(tx.inputs).toHaveLength(1);expect(tx.inputs[0].previousOutput.eq(WORKFLOW_CODE.initializationSeed)).toBe(true);
  expect(tx.outputs[0].type?.eq(tx.outputs[0].lock)).toBe(true);expect(tx.outputs[1].lock.eq(workflowOperatorLock())).toBe(true);expect(tx.cellDeps).toHaveLength(5);
  expect(ccc.WitnessArgs.fromBytes(tx.witnesses[0]).lock?.length).toBe(172);expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();
});
test.each(["runtime","wallet","admin","approved","seed","code"])("wrong %s blocks before requesting a signature",async kind=>{
  const f=fixture();
  if(kind==="runtime")mockRuntime=null;
  if(kind==="wallet")f.signer.getRecommendedAddressObj=async()=>({script:f.actor}) as ccc.Address;
  if(kind==="admin")f.snapshot.capabilities.roles.admin=false;
  if(kind==="approved"){f.snapshot.protocolData.campaigns_approved=[];f.protocolCell.outputData=ccc.hexFrom(ProtocolData.encode(f.snapshot.protocolData));}
  if(kind==="seed")f.lives.delete(f.point(f.plain.outPoint));
  if(kind==="code")jest.mocked(readConfirmedRewardWorkflowCode).mockRejectedValue(Error("code changed"));
  await expect(f.preview()).rejects.toThrow();expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();
});
test("body validation rejects changed owner, rewards, identity, outputs, dependency, seed or fee even with a new raw hash",async()=>{
  for(const kind of ["owner","rewards","identity","output","dependency","seed","fee"]){
    const f=fixture(),value=await f.preview(),tx=ccc.Transaction.fromBytes(value.transactionHex);
    if(kind==="owner")tx.outputs[1].lock=f.actor;
    if(kind==="rewards")tx.outputsData[0]=ccc.hexFrom(tx.outputsData[0].slice(0,-2)+"01");
    if(kind==="identity")tx.outputs[0].type!.args=h(99);
    if(kind==="output"){tx.outputs.push(tx.outputs[1]);tx.outputsData.push("0x");}
    if(kind==="dependency")tx.cellDeps.pop();
    if(kind==="seed")tx.inputs[0].previousOutput.index=0n;
    if(kind==="fee")tx.outputs[1].capacity--;
    expect(()=>validateWorkflowInitialization({...value,transactionHex:ccc.hexFrom(tx.toBytes()),transactionHash:tx.hash()})).toThrow();
  }
});
test("stale campaign, changed admin, existing pool and spent seed block signing",async()=>{
  for(const kind of ["campaign","admin","pool","seed"]){
    const f=fixture(),p=await f.preview();
    if(kind==="campaign")f.campaignCell.cellOutput.capacity++;
    if(kind==="admin")f.snapshot.capabilities.roles.admin=false;
    if(kind==="seed")f.lives.delete(f.point(f.plain.outPoint));
    if(kind==="pool"){
      const tx=ccc.Transaction.fromBytes(p.transactionHex),pool=ccc.Cell.from({outPoint:{txHash:p.transactionHash,index:0},cellOutput:tx.outputs[0],outputData:tx.outputsData[0]});
      f.lives.set(f.point(pool.outPoint),pool);f.client.findCells=async function*(){yield pool;};
    }
    await expect(signWorkflowInitialization(f.signer,p,()=>true,f.storage)).rejects.toThrow();expect(f.signOnly).not.toHaveBeenCalled();
  }
});
test("one signature is saved before one broadcast; a timeout retains attempted state and prevents duplicate actions",async()=>{
  const f=fixture(),p=await f.preview();await signWorkflowInitialization(f.signer,p,()=>true,f.storage);
  expect(f.signOnly).toHaveBeenCalledTimes(1);expect(f.rawSend).not.toHaveBeenCalled();
  f.rawSend.mockImplementation(async()=>{expect(readWorkflowInitializationReceipt(f.storage)?.phase).toBe("broadcast-attempted");throw Error("RPC timeout");});
  await expect(broadcastWorkflowInitialization(f.signer,()=>true,f.storage)).rejects.toThrow("RPC timeout");
  await expect(broadcastWorkflowInitialization(f.signer,()=>true,f.storage)).rejects.toThrow(/no unsubmitted/i);
  await expect(signWorkflowInitialization(f.signer,p,()=>true,f.storage)).rejects.toThrow(/already saved/);expect(f.rawSend).toHaveBeenCalledTimes(1);
});
test("storage failure blocks wallet; page changes after signing preserve receipt and block broadcast",async()=>{
  const f=fixture(),p=await f.preview();await expect(signWorkflowInitialization(f.signer,p,()=>true,{...f.storage,setItem:()=>{throw Error("storage failure");}})).rejects.toThrow(/storage/);expect(f.signOnly).not.toHaveBeenCalled();
  let active=true;f.signOnly.mockImplementation(async tx=>{active=false;return tx;});
  await expect(signWorkflowInitialization(f.signer,p,()=>active,f.storage)).rejects.toThrow(/wallet or page changed/);expect(readWorkflowInitializationReceipt(f.storage)?.phase).toBe("signed");
  await expect(broadcastWorkflowInitialization(f.signer,()=>active,f.storage)).rejects.toThrow();expect(f.rawSend).not.toHaveBeenCalled();
});
test("successful submission uses saved exact bytes and confirmation requires six canonical blocks and exact pool",async()=>{
  const f=fixture(),p=await f.preview(),receipt=await signWorkflowInitialization(f.signer,p,()=>true,f.storage);
  await broadcastWorkflowInitialization(f.signer,()=>true,f.storage);expect(f.rawSend).toHaveBeenCalledTimes(1);expect(ccc.hexFrom(ccc.Transaction.from(f.rawSend.mock.calls[0][0]).toBytes())).toBe(receipt.transactionHex);
  const tx=ccc.Transaction.fromBytes(receipt.transactionHex);f.getTransactionNoCache.mockResolvedValue({transaction:tx,status:"committed",blockHash:h(90),blockNumber:100n}as ccc.ClientTransactionResponse);
  const pool=ccc.Cell.from({outPoint:{txHash:receipt.transactionHash,index:0},cellOutput:tx.outputs[0],outputData:tx.outputsData[0]});f.lives.set(f.point(pool.outPoint),pool);
  expect(await checkWorkflowInitialization(f.client,receipt)).toEqual({status:"confirmed",confirmations:6});
  f.client.getHeaderByNumberNoCache=jest.fn(async()=>({hash:h(91)}))as never;
  expect(await checkWorkflowInitialization(f.client,receipt)).toEqual({status:"unknown",confirmations:0});
  f.client.getHeaderByNumberNoCache=jest.fn(async()=>({hash:h(90)}))as never;pool.outputData="0x";
  await expect(checkWorkflowInitialization(f.client,receipt)).rejects.toThrow(/exact reviewed/);
  f.lives.delete(f.point(pool.outPoint));expect(await checkWorkflowInitialization(f.client,receipt)).toEqual({status:"confirmed",confirmations:6});
});
