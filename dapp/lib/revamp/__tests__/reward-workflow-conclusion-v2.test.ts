import {ccc} from "@ckb-ccc/connector-react";
import {CampaignData,ConnectedTypeID,ProtocolData} from "ssri-ckboost/types";
import {CKB,h,rewardQaFixture} from "./reward-qa.fixture";
import {encodeCreationDescription} from "../creation-content";
import {readCreationAuthorization} from "../creation-authorization";
import {encodeCampaignReviewers} from "../reviewer-access";
import {QA_D05_WIN_ADDRESS,QA_D05_WIN_LOCK,QA_FIRST_WIN_ADDRESS,QA_FIRST_WIN_LOCK} from "../qa-achievements-pins";
import {readConfirmedRewardWorkflowCode,rewardWorkflowPoolScript,workflowUnrankedOwner,WORKFLOW_CODE} from "../reward-workflow-code";
import {REWARD_WORKFLOW_OWNER} from "../reward-workflow-deployment";
import {encodeRewardWorkflow,type WorkflowState} from "../reward-workflow-codec";
import {readWorkflowConclusion,prepareWorkflowConclusion,validateWorkflowConclusion} from "../reward-workflow-conclusion";
import {prepareWorkflowFunding,readWorkflowFunding} from "../reward-workflow-funding";
import {readConclusionScope} from "../campaign-conclusion-action";
import type {ReviewDataset} from "../use-submission-review";

let mockRuntime:unknown;
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime}));
jest.mock("@/lib/ckb/protocol-cells",()=>({fetchProtocolCell:jest.fn()}));
jest.mock("@/lib/ckb/campaign-cells",()=>({fetchCampaignByTypeId:jest.fn()}));
jest.mock("../creation-authorization",()=>({...jest.requireActual("../creation-authorization"),readCreationAuthorization:jest.fn()}));
jest.mock("../reward-workflow-code",()=>({...jest.requireActual("../reward-workflow-code"),readConfirmedRewardWorkflowCode:jest.fn()}));
jest.mock("@/lib/pending-transactions",()=>({registerPendingTransaction:jest.fn()}));
jest.mock("../use-submission-review",()=>({assertReviewComplete:jest.fn()}));
const id="0x8206ed74ae944757b9cef7e30929614defaebe3994bb7ba34f09413326b23970";
const release="0x799560787b91aeaf58b867c4a44809033e727bdeb852a8c64accf5837dd934b5";
const acceptedData="0x68eab3c585f0a2ceef70bd920922f89893644f2cdf80c88f12fcda3b34eeffd5";

async function fixture(address=QA_FIRST_WIN_ADDRESS as string) {
  const f=rewardQaFixture();
  mockRuntime=f.runtime;
  const owner=workflowUnrankedOwner().hash();
  const addr=await ccc.Address.fromString(address,f.client);
  f.plain.cellOutput.lock=addr.script;
  f.signer.getRecommendedAddressObj=async()=>addr;
  f.snapshot.campaignTypeId=id;
  f.snapshot.lockHash=addr.script.hash();
  const protocol=f.snapshot.protocolData;
  protocol.protocol_config.admin_lock_hash_vec=[REWARD_WORKFLOW_OWNER];
  protocol.campaigns_approved=[id];
  f.protocolCell.outputData=ccc.hexFrom(ProtocolData.encode(protocol));
  const args=(type_id:string)=>ccc.hexFrom(ConnectedTypeID.encode({type_id:type_id as ccc.Hex,connected_key:f.runtime.protocol.typeHash}));
  const type=f.campaignCell.cellOutput.type!;
  type.args=args(id);
  f.campaignCell.cellOutput.lock.args=args(owner);
  const reviewers=[
    {lock:QA_D05_WIN_LOCK,permission:"view" as const,accepted:true},
    {lock:QA_FIRST_WIN_LOCK,permission:"edit" as const,accepted:true},
  ];
  const created=1797694982,end=1797694860;
  Object.assign(f.data,{endorser_lock_hash:owner,created_at:created,starting_time:end-3600,ending_time:end,
    rules:["QA accounts only"],status:0,participants_count:0,total_completions:0});
  Object.assign(f.data.metadata,{title:"CKBoost QA · D07 reviewer close 1219",short_description:"Close with no winners",
    long_description:encodeCreationDescription("Independent QA only. No rewards or deposits.","Asia/Shanghai"),
    verification_requirements:[0],categories:["Education"],last_updated:created});
  f.data.metadata.total_rewards.points_amount=0n;
  Object.assign(f.data.quests[0],{points:0n,rewards_on_completion:[],accepted_submission_user_type_ids:[],
    completion_deadline:end,status:0,completion_count:0});
  Object.assign(f.data.quests[0].metadata,{title:"Check reviewer permissions",short_description:"Check the result and ranking.",
    long_description:"Check the result and ranking.",difficulty:1,requirements:""});
  const script=rewardWorkflowPoolScript(type);
  const state:WorkflowState={owner,revision:0n,concluded:false,assets:["0x"],quotas:[{quest:1,balances:[0n]}],reviewers:[],awards:[]};
  const pool=ccc.Cell.from({outPoint:{txHash:h(4),index:0},cellOutput:{capacity:349n*CKB,lock:script,type:script},outputData:"0x"});
  const parent=ccc.Transaction.from({inputs:[{previousOutput:{txHash:h(9),index:0}}],outputs:[pool.cellOutput],outputsData:["0x"]});
  function sync(){
    f.data.staff_lock_hash_vec=encodeCampaignReviewers(reviewers) as ccc.Hex[];
    f.campaignCell.outputData=ccc.hexFrom(CampaignData.encode(f.data));
    pool.outputData=encodeRewardWorkflow(state);
    parent.outputsData[0]=pool.outputData;
    pool.outPoint.txHash=parent.hash();
    f.lives.set(f.point(pool.outPoint),pool);
  }
  sync();
  jest.mocked(readCreationAuthorization).mockResolvedValue(f.snapshot);
  jest.mocked(readConfirmedRewardWorkflowCode).mockResolvedValue({cell:f.plain,confirmations:14});
  Object.assign(f.client,{
    url:f.runtime.rpcUrl,
    findCellsPagedNoCache:async(key:{script:ccc.ScriptLike})=>({cells:key.script.codeHash===script.codeHash?[pool]:[]}),
    getTransactionNoCache:async(hash:ccc.Hex)=>hash===parent.hash()?{transaction:parent,status:"committed",blockHash:h(90),blockNumber:100n}:undefined,
    getHeaderByNumberNoCache:async()=>({hash:h(90)}),getTipHeader:async()=>({number:105n,timestamp:1797696000000n}),
    findCells:async function*(key:{scriptType:string;script:ccc.ScriptLike}){
      if(key.scriptType==="lock")yield f.plain;
      else if(ccc.Script.from(key.script).eq(script))yield pool;
    },
  });
  return {...f,pool,script,type,state,reviewers,sync,preview:()=>prepareWorkflowConclusion(f.signer,id,"no-winners",[])};
}
beforeEach(()=>jest.clearAllMocks());
test("R134 uses the exact accepted campaign and v2 code with no payouts, reservation, storage increase or campaign input",async()=>{
  const f=await fixture();
  expect(ccc.hashCkb(f.campaignCell.outputData)).toBe(acceptedData);
  expect(f.script.hash()).toBe("0xf754a0097e8dd24b94f4a5ce7d4488826b0cd233af4e34f84e3e1408888546c5");
  expect(await readWorkflowConclusion(f.signer,id)).toMatchObject({canPublish:true,candidates:[]});
  const v=await f.preview();
  const {tx,next}=validateWorkflowConclusion(v);
  expect(v).toMatchObject({mode:"no-winners",winners:[],reservedShannons:"0",unusedShannons:"0",addedStorageShannons:"0",feeShannons:"100000"});
  expect(tx.cellDeps[0].outPoint).toMatchObject({txHash:release,index:0n});
  expect(tx.cellDeps[2].outPoint.eq(f.campaignCell.outPoint)).toBe(true);
  expect(tx.inputs.map(i=>i.previousOutput)).toEqual([f.pool.outPoint,f.plain.outPoint]);
  expect(tx.outputs[0].eq(f.pool.cellOutput)).toBe(true);
  expect(next).toEqual({...f.state,revision:1n,concluded:true});
  expect(readConfirmedRewardWorkflowCode).toHaveBeenLastCalledWith(f.client,expect.any(Function),f.type);
  expect(f.prepare).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
  tx.cellDeps[0].outPoint=ccc.OutPoint.from(WORKFLOW_CODE.codeOutPoint);
  expect(()=>validateWorkflowConclusion({...v,transactionHex:ccc.hexFrom(tx.toBytes()),transactionHash:tx.hash()})).toThrow(/dependencies/);
});
test("an accepted View reviewer has no write access",async()=>{
  const f=await fixture(QA_D05_WIN_ADDRESS);
  expect((await readWorkflowConclusion(f.signer,id)).canPublish).toBe(false);
  await expect(f.preview()).rejects.toThrow();
});
test("the Edit reviewer can enter no-winner review without gaining permission to fund",async()=>{
  const f=await fixture();
  Object.assign(f.snapshot.capabilities,{isApproved:true,canEditCampaign:true,status:"completed"});
  const data={signer:f.signer,campaignTypeId:id,context:f.snapshot} as unknown as ReviewDataset;
  expect(await readConclusionScope(data,()=>true)).toMatchObject({canPublish:true,asset:"native"});
  expect(await readWorkflowFunding(f.signer,id)).toMatchObject({canFund:false,canPublish:true});
  await expect(prepareWorkflowFunding(f.signer,id,1,"1")).rejects.toThrow(/cannot accept funds/);
  expect(f.rawSend).not.toHaveBeenCalled();
});
test("the exact authored campaign is read-only once concluded",async()=>{
  const f=await fixture();
  f.state.revision=1n;
  f.state.concluded=true;
  f.sync();
  expect(await readWorkflowConclusion(f.signer,id)).toMatchObject({canPublish:false,canFund:false,candidates:[]});
  await expect(f.preview()).rejects.toThrow(/already has published/);
});
test.each(["pending Edit","pending View","removed Edit","pooled reviewer","funded","revised","campaign changed","winner"])(
  "R134 rejects %s before the wallet",async cause=>{
    const f=await fixture();
    if(cause==="pending Edit")f.reviewers[1].accepted=false;
    if(cause==="pending View")f.reviewers[0].accepted=false;
    if(cause==="removed Edit")f.reviewers.pop();
    if(cause==="pooled reviewer")f.state.reviewers.push({lock:QA_FIRST_WIN_LOCK,edit:true,accepted:true});
    if(cause==="funded"){f.state.quotas[0].balances[0]=CKB;f.pool.cellOutput.capacity+=CKB;}
    if(cause==="revised")f.state.revision=1n;
    if(cause==="campaign changed")f.data.metadata.total_rewards.points_amount=1n;
    f.sync();
    const result=cause==="winner"?prepareWorkflowConclusion(f.signer,id,"winners",[{quest:1,rank:1,user:h(25),amountShannons:"0"}]):f.preview();
    await expect(result).rejects.toThrow();
    expect(f.prepare).not.toHaveBeenCalled();
    expect(f.rawSend).not.toHaveBeenCalled();
  });
