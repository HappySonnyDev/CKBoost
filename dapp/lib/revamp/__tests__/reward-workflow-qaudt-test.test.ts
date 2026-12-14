import {ccc} from "@ckb-ccc/connector-react";
import {ProtocolData,ConnectedTypeID} from "ssri-ckboost/types";
import {rewardQaFixture,h,CKB} from "./reward-qa.fixture";
import {readCreationAuthorization} from "../creation-authorization";
import {WORKFLOW_CODE,readConfirmedRewardWorkflowCode,workflowOperatorLock,workflowInitializationSeed,rewardWorkflowPoolScript} from "../reward-workflow-code";
import {REWARD_WORKFLOW_OWNER} from "../reward-workflow-deployment";
import {decodeRewardWorkflow} from "../reward-workflow-codec";
import {WORKFLOW_QAUDT_TEST,prepareWorkflowQaudtTest,validateWorkflowQaudtTest,readWorkflowQaudtTestReceipt,signWorkflowQaudtTest,broadcastWorkflowQaudtTest,checkWorkflowQaudtTest,readWorkflowQaudtTest} from "../reward-workflow-qaudt-test";
import {QA_UDT_TYPE_SCRIPT} from "../qa-udt-setup";
import {workflowInitializationReceiptKey} from "../reward-workflow-initialization";
let mockRuntime:unknown;
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime}));
jest.mock("@/lib/ckb/protocol-cells",()=>({fetchProtocolCell:jest.fn()}));
jest.mock("@/lib/ckb/campaign-cells",()=>({fetchCampaignByTypeId:jest.fn()}));
jest.mock("../creation-authorization",()=>({...jest.requireActual("../creation-authorization"),readCreationAuthorization:jest.fn()}));
jest.mock("../reward-workflow-code",()=>({...jest.requireActual("../reward-workflow-code"),readConfirmedRewardWorkflowCode:jest.fn()}));
jest.mock("@/lib/pending-transactions",()=>({registerPendingTransaction:jest.fn()}));
function fixture(){
  const f=rewardQaFixture();mockRuntime=f.runtime;const config=WORKFLOW_QAUDT_TEST,lock=workflowOperatorLock();
  f.campaignCell.cellOutput.type=ccc.Script.fromBytes(config.campaignType);f.campaignCell.cellOutput.lock.args=ccc.hexFrom(ConnectedTypeID.encode({type_id:REWARD_WORKFLOW_OWNER,connected_key:f.runtime.protocol.typeHash}));
  f.snapshot.campaignTypeId=config.campaignTypeId;f.snapshot.protocolData.campaigns_approved=[config.campaignTypeId];f.snapshot.protocolData.protocol_config.admin_lock_hash_vec=[REWARD_WORKFLOW_OWNER];f.snapshot.protocolData.protocol_config.script_code_hashes.accepted_udt_type_scripts=[ccc.Script.from(QA_UDT_TYPE_SCRIPT)];f.protocolCell.outputData=ccc.hexFrom(ProtocolData.encode(f.snapshot.protocolData));f.snapshot.lockHash=REWARD_WORKFLOW_OWNER;f.snapshot.capabilities.roles.admin=true;
  f.plain.outPoint=ccc.OutPoint.from(config.initializationSeed);f.plain.cellOutput.lock=lock;f.plain.cellOutput.capacity=2000n*CKB;f.lives.set(f.point(f.plain.outPoint),f.plain);f.signer.getRecommendedAddressObj=async()=>({script:lock})as ccc.Address;
  jest.mocked(readCreationAuthorization).mockResolvedValue(f.snapshot);jest.mocked(readConfirmedRewardWorkflowCode).mockResolvedValue({cell:f.plain,confirmations:6});
  const getTransactionNoCache=jest.fn(async(_hash:ccc.Hex)=>undefined as ccc.ClientTransactionResponse|undefined);
  Object.assign(f.client,{findCells:async function*(){},getTransactionNoCache,estimateCycles:jest.fn(async()=>1_000_000n),getHeaderByNumberNoCache:jest.fn(async()=>({hash:h(90)})),getTipHeader:jest.fn(async()=>({number:105n}))});
  return {...f,config,getTransactionNoCache,preview:()=>prepareWorkflowQaudtTest(f.signer)};
}
beforeEach(()=>jest.clearAllMocks());
test("a separate pinned input initializes only the other QA campaign, with zero rewards and exact 555 + 0.001 tCKB cost",async()=>{
  const f=fixture(),p=await f.preview(),{tx}=validateWorkflowQaudtTest(p),state=decodeRewardWorkflow(tx.outputsData[0]);
  expect(p.campaignTypeId).toBe(f.config.campaignTypeId);expect(p.ownerLockHash).toBe(REWARD_WORKFLOW_OWNER);expect(tx.inputs[0].previousOutput.eq(f.config.initializationSeed)).toBe(true);expect(tx.inputs[0].previousOutput.eq(WORKFLOW_CODE.initializationSeed)).toBe(false);expect(tx.outputs[0].capacity).toBe(555n*CKB);expect(tx.outputs[1].capacity).toBe(f.plain.cellOutput.capacity-555n*CKB-100_000n);expect(tx.outputs[1].lock.eq(workflowOperatorLock())).toBe(true);expect(tx.cellDeps).toHaveLength(5);
  expect(state).toMatchObject({owner:REWARD_WORKFLOW_OWNER,revision:0n,concluded:false,reviewers:[],awards:[],quotas:[{quest:1,balances:[0n,0n,0n]}]});expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();
});
test("the completed original pool identity and seed remain unchanged",()=>{
  const f=fixture(),type=ccc.Script.from({codeHash:f.runtime.current.testnet.ckboostCampaignType!.typeHash,hashType:"type",args:ccc.hexFrom(ConnectedTypeID.encode({type_id:"0x8a05055c554cc72ffbd47473116caef14956b2972913d83736fec1fc909bad32",connected_key:f.runtime.protocol.typeHash}))});
  expect(workflowInitializationSeed(type)).toEqual(WORKFLOW_CODE.initializationSeed);expect(rewardWorkflowPoolScript(type).hash()).toBe("0xf12b68ccba29436147f2ff6ff1d6a1bf929e6f8617ff04584bf69ff6d08bbd30");expect(rewardWorkflowPoolScript(ccc.Script.fromBytes(f.config.campaignType)).hash()).not.toBe(rewardWorkflowPoolScript(type).hash());
});
test("the first initialization receipt is preserved and does not collide with acceptance recovery",async()=>{
  const f=fixture();f.storage.setItem(workflowInitializationReceiptKey(),"saved first pool receipt");expect(readWorkflowQaudtTestReceipt(f.storage)).toBeNull();const p=await f.preview();await signWorkflowQaudtTest(f.signer,p,()=>true,f.storage);expect(readWorkflowQaudtTestReceipt(f.storage)?.phase).toBe("signed");expect(f.storage.getItem(workflowInitializationReceiptKey())).toBe("saved first pool receipt");
});
test.each(["scope","wallet","admin","owner","seed","code","existing pool","other campaign"])("%s blocks this separate initialization",async kind=>{
  const f=fixture();if(kind==="scope")mockRuntime=null;if(kind==="wallet")f.signer.getRecommendedAddressObj=async()=>({script:f.actor})as ccc.Address;if(kind==="admin")f.snapshot.capabilities.roles.admin=false;if(kind==="owner")f.campaignCell.cellOutput.lock.args=ccc.hexFrom(ConnectedTypeID.encode({type_id:h(88),connected_key:f.runtime.protocol.typeHash}));if(kind==="seed")f.lives.delete(f.point(f.plain.outPoint));if(kind==="code")jest.mocked(readConfirmedRewardWorkflowCode).mockRejectedValue(Error("code changed"));
  if(kind==="existing pool"){const p=await f.preview(),tx=ccc.Transaction.fromBytes(p.transactionHex),pool=ccc.Cell.from({outPoint:{txHash:p.transactionHash,index:0},cellOutput:tx.outputs[0],outputData:tx.outputsData[0]});f.lives.set(f.point(pool.outPoint),pool);f.client.findCells=async function*(){yield pool;};}
  if(kind==="other campaign")f.campaignCell.cellOutput.type!.args=ccc.hexFrom(ConnectedTypeID.encode({type_id:h(99),connected_key:f.runtime.protocol.typeHash}));
  await expect(f.preview()).rejects.toThrow();expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();
});
test("recipient, seed, rewards, type identity, fee and capture metadata tampering fail with a new hash",async()=>{
  for(const kind of ["recipient","seed","rewards","identity","fee","metadata"]){const f=fixture(),p=await f.preview(),tx=ccc.Transaction.fromBytes(p.transactionHex);if(kind==="recipient")tx.outputs[1].lock=f.actor;if(kind==="seed")tx.inputs[0].previousOutput=ccc.OutPoint.from(WORKFLOW_CODE.initializationSeed);if(kind==="rewards")tx.outputsData[0]="0x";if(kind==="identity")tx.outputs[0].lock.args=h(99);if(kind==="fee")tx.outputs[1].capacity--;if(kind==="metadata")p.actorLockHash=h(1);expect(()=>validateWorkflowQaudtTest({...p,transactionHash:tx.hash(),transactionHex:ccc.hexFrom(tx.toBytes())})).toThrow();}
});
test("a spent fixed seed or another transaction cannot trigger a replacement input",async()=>{
  const f=fixture(),p=await f.preview();f.lives.delete(f.point(f.plain.outPoint));await expect(signWorkflowQaudtTest(f.signer,p,()=>true,f.storage)).rejects.toThrow();expect(f.signOnly).not.toHaveBeenCalled();
});
test("one durable signature precedes one raw RPC and uncertainty cannot cause a second attempt",async()=>{
  const f=fixture(),p=await f.preview();await signWorkflowQaudtTest(f.signer,p,()=>true,f.storage);f.rawSend.mockImplementation(async()=>{expect(readWorkflowQaudtTestReceipt(f.storage)?.phase).toBe("broadcast-attempted");throw Error("RPC timeout");});await expect(broadcastWorkflowQaudtTest(f.signer,()=>true,f.storage)).rejects.toThrow("RPC timeout");await expect(broadcastWorkflowQaudtTest(f.signer,()=>true,f.storage)).rejects.toThrow(/no unsubmitted/i);await expect(signWorkflowQaudtTest(f.signer,p,()=>true,f.storage)).rejects.toThrow(/already saved/);expect(f.rawSend).toHaveBeenCalledTimes(1);
});
test("six canonical blocks finalize the exact empty pool; reorgs do not",async()=>{
  const f=fixture(),p=await f.preview(),r=await signWorkflowQaudtTest(f.signer,p,()=>true,f.storage),tx=ccc.Transaction.fromBytes(r.transactionHex);f.getTransactionNoCache.mockResolvedValue({transaction:tx,status:"committed",blockHash:h(90),blockNumber:100n}as ccc.ClientTransactionResponse);expect(await checkWorkflowQaudtTest(f.client,r)).toEqual({status:"confirmed",confirmations:6});f.client.getHeaderByNumberNoCache=jest.fn(async()=>({hash:h(91)}))as never;expect(await checkWorkflowQaudtTest(f.client,r)).toEqual({status:"unknown",confirmations:0});
});
test("reading the dedicated campaign never prepares or signs it",async()=>{
  const f=fixture(),loaded=await readWorkflowQaudtTest(f.signer);expect(loaded.canInitialize).toBe(true);expect(loaded.pool).toBeNull();expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();
});
test("the original initialization transport cannot sign the separately keyed acceptance seed",async()=>{
  const f=fixture(),p=await f.preview(),{signWorkflowInitialization}=await import("../reward-workflow-initialization");await expect(signWorkflowInitialization(f.signer,{...p,schema:"ckboost-workflow-initialize-prepared/v1"},()=>true,f.storage)).rejects.toThrow(/dedicated QA refund-test/);expect(f.signOnly).not.toHaveBeenCalled();
});
