import {ccc} from "@ckb-ccc/connector-react";
import {ProtocolData,CampaignData,ConnectedTypeID} from "ssri-ckboost/types";
import {rewardQaFixture,h,CKB} from "./reward-qa.fixture";
import {readCreationAuthorization} from "../creation-authorization";
import {readConfirmedRewardWorkflowCode,rewardWorkflowPoolScript,workflowOperatorLock} from "../reward-workflow-code";
import {REWARD_WORKFLOW_OWNER} from "../reward-workflow-deployment";
import {encodeRewardWorkflow,decodeRewardWorkflow,workflowTotals,type WorkflowState} from "../reward-workflow-codec";
import {parseWorkflowCkbAmount,readWorkflowFunding,prepareWorkflowFunding,validateWorkflowFunding,signWorkflowFunding,broadcastWorkflowFunding,checkWorkflowFunding,readWorkflowFundingReceipt,readLatestWorkflowFundingReceipt,workflowFundingReceiptKey} from "../reward-workflow-funding";
let mockRuntime:unknown;
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime}));
jest.mock("@/lib/ckb/protocol-cells",()=>({fetchProtocolCell:jest.fn()}));
jest.mock("@/lib/ckb/campaign-cells",()=>({fetchCampaignByTypeId:jest.fn()}));
jest.mock("../creation-authorization",()=>({...jest.requireActual("../creation-authorization"),readCreationAuthorization:jest.fn()}));
jest.mock("../reward-workflow-code",()=>({...jest.requireActual("../reward-workflow-code"),readConfirmedRewardWorkflowCode:jest.fn()}));
jest.mock("@/lib/pending-transactions",()=>({registerPendingTransaction:jest.fn()}));
function fixture(){
  const f=rewardQaFixture();mockRuntime=f.runtime;let actor=workflowOperatorLock();
  const editor=ccc.Script.from({codeHash:actor.codeHash,hashType:"type",args:`0x12${"11".repeat(20)}00`});
  f.plain.cellOutput.lock=actor;f.plain.cellOutput.capacity=1000n*CKB;f.snapshot.protocolData.protocol_config.admin_lock_hash_vec=[REWARD_WORKFLOW_OWNER];f.snapshot.protocolData.campaigns_approved=[f.campaignId];f.snapshot.lockHash=actor.hash();
  f.signer.getRecommendedAddressObj=async()=>ccc.Address.fromScript(actor,f.client);jest.mocked(readCreationAuthorization).mockResolvedValue(f.snapshot);jest.mocked(readConfirmedRewardWorkflowCode).mockResolvedValue({cell:f.plain,confirmations:6});
  const script=rewardWorkflowPoolScript(f.campaignCell.cellOutput.type!),points=ccc.Script.from({codeHash:f.snapshot.protocolData.protocol_config.script_code_hashes.ckb_boost_points_udt_type_code_hash,hashType:"type",args:f.runtime.protocol.typeHash});
  const state:WorkflowState={owner:f.actorHash,revision:2n,concluded:false,assets:["0x",ccc.hexFrom(points.toBytes())],quotas:[{quest:1,balances:[0n,0n]}],reviewers:[{lock:editor.hash(),edit:false,accepted:true}],awards:[]};
  const parent=ccc.Transaction.from({inputs:[{previousOutput:{txHash:h(9),index:0}}],outputs:[{lock:script,type:script}],outputsData:[encodeRewardWorkflow(state)]});
  const pool=ccc.Cell.from({outPoint:{txHash:parent.hash(),index:0},cellOutput:parent.outputs[0],outputData:parent.outputsData[0]});
  const known=new Map<ccc.Hex,ccc.ClientTransactionResponse>();
  function register(tx:ccc.Transaction){known.set(tx.hash(),{transaction:tx,status:"committed",blockHash:h(90),blockNumber:100n}as ccc.ClientTransactionResponse);}
  function sync(){
    f.protocolCell.outputData=ccc.hexFrom(ProtocolData.encode(f.snapshot.protocolData));f.campaignCell.outputData=ccc.hexFrom(CampaignData.encode(f.snapshot.campaignData!));
    pool.outputData=encodeRewardWorkflow(state);pool.cellOutput.capacity=ccc.CellOutput.from({lock:script,type:script},pool.outputData).capacity+workflowTotals(state)[0];parent.outputs[0]=pool.cellOutput.clone();parent.outputsData[0]=pool.outputData;pool.outPoint.txHash=parent.hash();f.lives.set(f.point(pool.outPoint),pool);register(parent);
  }
  function wallet(next:ccc.Script){actor=next;f.plain.cellOutput.lock=next;f.snapshot.lockHash=next.hash();}
  function adopt(tx:ccc.Transaction){
    f.lives.delete(f.point(pool.outPoint));f.lives.delete(f.point(f.plain.outPoint));register(tx);
    pool.outPoint=ccc.OutPoint.from({txHash:tx.hash(),index:0});pool.cellOutput=tx.outputs[0].clone();pool.outputData=tx.outputsData[0];f.lives.set(f.point(pool.outPoint),pool);
    f.plain.outPoint=ccc.OutPoint.from({txHash:tx.hash(),index:1});f.plain.cellOutput=tx.outputs[1].clone();f.lives.set(f.point(f.plain.outPoint),f.plain);
  }
  sync();const getTransactionNoCache=jest.fn(async(hash:ccc.Hex)=>known.get(hash));
  Object.assign(f.client,{getTransactionNoCache,estimateCycles:jest.fn(async()=>1_000_000n),getHeaderByNumberNoCache:jest.fn(async()=>({hash:h(90)})),getTipHeader:jest.fn(async()=>({number:105n})),findCells:async function*(key:{scriptType:string}){yield key.scriptType==="type"?pool:f.plain;}});
  return {...f,pool,state,editor,known,getTransactionNoCache,sync,wallet,adopt,preview:()=>prepareWorkflowFunding(f.signer,f.campaignId,1,"1")};
}
beforeEach(()=>jest.clearAllMocks());
test("native amount parsing is exact, rejects incomplete/lossy inputs and enforces uint64 bounds",()=>{
  expect(parseWorkflowCkbAmount("1")).toBe(CKB);expect(parseWorkflowCkbAmount("0.00000001")).toBe(1n);expect(parseWorkflowCkbAmount("184467440737.09551615")).toBe((1n<<64n)-1n);
  for(const text of ["0","-1","1.",".1","01"," 1","1e2","1,000","0.000000001","184467440737.09551616"]){expect(()=>parseWorkflowCkbAmount(text)).toThrow();}
});
test("one tCKB increases only the selected quest/native escrow and preserves protected storage and permissions",async()=>{
  const f=fixture(),p=await f.preview(),{tx,before,next}=validateWorkflowFunding(p);
  expect(next.quotas).toEqual([{quest:1,balances:[CKB,0n]}]);expect({...next,revision:before.revision,quotas:before.quotas}).toEqual(before);
  expect(p.poolStorageShannons).toBe(String(486n*CKB));expect(tx.outputs[0].capacity).toBe(487n*CKB);expect(tx.outputs[1].capacity).toBe(f.plain.cellOutput.capacity-CKB-100_000n);expect(p.feeShannons).toBe("100000");
  expect(tx.inputs).toHaveLength(2);expect(tx.cellDeps).toHaveLength(5);expect(tx.witnesses[0]).toBe("0x");expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();
});
test("existing native rewards and unrelated quests are preserved when topping up one quest",async()=>{
  const f=fixture();f.state.quotas[0].balances[0]=2n*CKB;f.state.quotas.push({quest:2,balances:[3n*CKB,0n]});f.snapshot.campaignData!.quests.push({...f.data.quests[0],quest_id:2});f.sync();
  const p=await f.preview(),{next,tx}=validateWorkflowFunding(p);expect(next.quotas).toEqual([{quest:1,balances:[3n*CKB,0n]},{quest:2,balances:[3n*CKB,0n]}]);expect(p.questBalanceBeforeShannons).toBe(String(2n*CKB));expect(p.questBalanceAfterShannons).toBe(String(3n*CKB));expect(tx.outputs[0].capacity-f.pool.cellOutput.capacity).toBe(CKB);
});
test("accepted Edit reviewer and current Organizer owner may fund; View and unaccepted Edit may not",async()=>{
  for(const role of ["edit","view","pending","owner","former-owner"]){
    const f=fixture();f.wallet(f.editor);
    if(role==="edit")f.state.reviewers[0].edit=true;
    if(role==="pending"){f.state.reviewers[0].edit=true;f.state.reviewers[0].accepted=false;}
    if(role==="owner"||role==="former-owner"){
      f.state.owner=f.editor.hash();f.campaignCell.cellOutput.lock.args=ccc.hexFrom(ConnectedTypeID.encode({type_id:f.editor.hash(),connected_key:f.runtime.protocol.typeHash}));
      if(role==="owner")f.snapshot.protocolData.endorsers_whitelist.push({endorser_lock_hash:f.editor.hash(),endorser_name:"Organizer",endorser_description:"QA",website:"",social_links:[],verified:1});
    }
    f.sync();const read=await readWorkflowFunding(f.signer,f.campaignId);
    if(role==="edit"||role==="owner"){expect(read.canFund).toBe(true);expect((await f.preview()).actorLockHash).toBe(f.editor.hash());}
    else{expect(read.canFund).toBe(false);await expect(f.preview()).rejects.toThrow(/Only a current QA admin/);expect(f.signOnly).not.toHaveBeenCalled();}
  }
});
test.each(["runtime","network","code","concluded","tokens","funds","quest","capacity"])("wrong %s blocks preparation before signing",async kind=>{
  const f=fixture();if(kind==="runtime")mockRuntime=null;if(kind==="network")Object.assign(f.client,{addressPrefix:"ckb"});if(kind==="code")jest.mocked(readConfirmedRewardWorkflowCode).mockRejectedValue(Error("code changed"));if(kind==="concluded"){f.state.concluded=true;f.sync();}if(kind==="tokens"){f.state.quotas[0].balances[1]=1n;f.sync();}if(kind==="funds")f.plain.cellOutput.capacity=1n;
  const quest=kind==="quest"?9:1,text=kind==="capacity"?"184467440737.09551615":"1";
  await expect(prepareWorkflowFunding(f.signer,f.campaignId,quest,text)).rejects.toThrow();expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();
});
test("tampered rewards, permissions, recipient, storage, fee, dependencies or metadata are rejected under a new raw hash",async()=>{
  for(const kind of ["amount","tokens","reviewer","owner","recipient","storage","fee","deps","metadata","source"]){
    const f=fixture(),p=await f.preview(),tx=ccc.Transaction.fromBytes(p.transactionHex);
    if(["amount","tokens","reviewer","owner"].includes(kind)){const s=decodeRewardWorkflow(tx.outputsData[0]);if(kind==="amount")s.quotas[0].balances[0]+=CKB;if(kind==="tokens")s.quotas[0].balances[1]=1n;if(kind==="reviewer")s.reviewers[0].edit=true;if(kind==="owner")s.owner=h(66);tx.outputsData[0]=encodeRewardWorkflow(s);}
    if(kind==="recipient")tx.outputs[1].lock=f.editor;if(kind==="storage")tx.outputs[0].capacity++;if(kind==="fee")tx.outputs[1].capacity--;if(kind==="deps")tx.cellDeps.pop();if(kind==="metadata")p.questBalanceAfterShannons="0";if(kind==="source")p.sourceOutPoint=ccc.hexFrom(f.plain.outPoint.toBytes());
    expect(()=>validateWorkflowFunding({...p,transactionHash:tx.hash(),transactionHex:ccc.hexFrom(tx.toBytes())})).toThrow();
  }
});
test("spent pool/input, revoked authority and a changed wallet body cannot reach signing",async()=>{
  for(const kind of ["pool","funds","admin","wallet"]){
    const f=fixture(),p=await f.preview();if(kind==="pool")f.lives.delete(f.point(f.pool.outPoint));if(kind==="funds")f.lives.delete(f.point(f.plain.outPoint));if(kind==="admin"){f.snapshot.protocolData.protocol_config.admin_lock_hash_vec=[];f.sync();}if(kind==="wallet")f.prepare.mockImplementation(async tx=>{tx.outputs[1].capacity--;return tx;});
    await expect(signWorkflowFunding(f.signer,p,()=>true,f.storage)).rejects.toThrow();expect(f.signOnly).not.toHaveBeenCalled();
  }
});
test("saved signature and recovery index precede one raw broadcast; uncertainty cannot repeat signing or sending",async()=>{
  const f=fixture(),p=await f.preview();await signWorkflowFunding(f.signer,p,()=>true,f.storage);expect(readLatestWorkflowFundingReceipt(f.campaignId,p.actorLockHash,f.storage)?.phase).toBe("signed");expect(f.rawSend).not.toHaveBeenCalled();
  f.rawSend.mockImplementation(async()=>{expect(readLatestWorkflowFundingReceipt(f.campaignId,p.actorLockHash,f.storage)?.phase).toBe("broadcast-attempted");throw Error("RPC timeout");});
  await expect(broadcastWorkflowFunding(f.signer,f.campaignId,p.actorLockHash,p.sourceOutPoint,()=>true,f.storage)).rejects.toThrow("RPC timeout");await expect(broadcastWorkflowFunding(f.signer,f.campaignId,p.actorLockHash,p.sourceOutPoint,()=>true,f.storage)).rejects.toThrow(/no unsubmitted/i);await expect(signWorkflowFunding(f.signer,p,()=>true,f.storage)).rejects.toThrow(/already saved/);expect(f.rawSend).toHaveBeenCalledTimes(1);
});
test("storage failure blocks the wallet; a page change after signing retains recovery but cannot broadcast",async()=>{
  const f=fixture(),p=await f.preview();await expect(signWorkflowFunding(f.signer,p,()=>true,{...f.storage,setItem:()=>{throw Error("storage failure");}})).rejects.toThrow(/storage/);expect(f.signOnly).not.toHaveBeenCalled();let active=true;f.signOnly.mockImplementation(async tx=>{active=false;return tx;});
  await expect(signWorkflowFunding(f.signer,p,()=>active,f.storage)).rejects.toThrow(/wallet or page changed/);expect(readLatestWorkflowFundingReceipt(f.campaignId,p.actorLockHash,f.storage)?.phase).toBe("signed");await expect(broadcastWorkflowFunding(f.signer,f.campaignId,p.actorLockHash,p.sourceOutPoint,()=>active,f.storage)).rejects.toThrow();expect(f.rawSend).not.toHaveBeenCalled();
});
test("a permission/pool change after cycle estimation still prevents the final raw RPC",async()=>{
  const f=fixture(),p=await f.preview();await signWorkflowFunding(f.signer,p,()=>true,f.storage);f.client.estimateCycles=jest.fn(async()=>{f.lives.delete(f.point(f.pool.outPoint));return 1_000_000n;});
  await expect(broadcastWorkflowFunding(f.signer,f.campaignId,p.actorLockHash,p.sourceOutPoint,()=>true,f.storage)).rejects.toThrow(/changed or was spent/);expect(f.rawSend).not.toHaveBeenCalled();
});
test("confirmed funding clears only the recovery pointer, preserves its receipt and permits a new top-up of the new pool version",async()=>{
  const f=fixture(),p=await f.preview(),r=await signWorkflowFunding(f.signer,p,()=>true,f.storage);await broadcastWorkflowFunding(f.signer,f.campaignId,p.actorLockHash,p.sourceOutPoint,()=>true,f.storage);f.adopt(ccc.Transaction.fromBytes(r.transactionHex));
  expect(await checkWorkflowFunding(f.client,r,()=>true,f.storage)).toEqual({status:"confirmed",confirmations:6});expect(readLatestWorkflowFundingReceipt(f.campaignId,p.actorLockHash,f.storage)).toBeNull();expect(readWorkflowFundingReceipt(f.campaignId,p.actorLockHash,p.sourceOutPoint,f.storage)).not.toBeNull();
  const next=await f.preview();expect(next.sourceOutPoint).not.toBe(p.sourceOutPoint);expect(next.questBalanceBeforeShannons).toBe(String(CKB));expect(next.questBalanceAfterShannons).toBe(String(2n*CKB));await signWorkflowFunding(f.signer,next,()=>true,f.storage);expect(f.signOnly).toHaveBeenCalledTimes(2);
  f.storage.setItem(workflowFundingReceiptKey(f.campaignId,p.actorLockHash,next.sourceOutPoint),JSON.stringify(r));expect(()=>readWorkflowFundingReceipt(f.campaignId,p.actorLockHash,next.sourceOutPoint,f.storage)).toThrow();
});
test("pending/reorged deposits do not clear recovery; tampered live outputs cannot be confirmed",async()=>{
  const f=fixture(),p=await f.preview(),r=await signWorkflowFunding(f.signer,p,()=>true,f.storage);f.adopt(ccc.Transaction.fromBytes(r.transactionHex));
  f.client.getTipHeader=jest.fn(async()=>({number:104n}))as never;expect(await checkWorkflowFunding(f.client,r,()=>true,f.storage)).toEqual({status:"pending",confirmations:5});expect(readLatestWorkflowFundingReceipt(f.campaignId,p.actorLockHash,f.storage)).not.toBeNull();
  f.client.getHeaderByNumberNoCache=jest.fn(async()=>({hash:h(91)}))as never;expect(await checkWorkflowFunding(f.client,r)).toEqual({status:"unknown",confirmations:0});f.client.getHeaderByNumberNoCache=jest.fn(async()=>({hash:h(90)}))as never;f.pool.outputData="0x";await expect(checkWorkflowFunding(f.client,r)).rejects.toThrow(/output has changed/);
});
