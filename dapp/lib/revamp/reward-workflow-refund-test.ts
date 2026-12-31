import {ccc} from "@ckb-ccc/connector-react";
import config from "@/config/reward-workflow-refund-test.json";
import {REWARD_QA_PROFILE} from "./reward-qa-scope";
import {REWARD_WORKFLOW_OWNER,type WorkflowDeploymentStorage} from "./reward-workflow-deployment";
import {readWorkflowReviewers} from "./reward-workflow-reviewers";
import {createWorkflowSignedAction} from "./reward-workflow-signed-action";
import {readCreationAuthorization} from "./creation-authorization";
import {prepareWorkflowInitialization,validateWorkflowInitialization,freshWorkflowInitialization,readWorkflowPool,type WorkflowInitializationPrepared,workflowCampaignFacts} from "./reward-workflow-initialization";
import {workflowOperatorLock,workflowCheck as check,workflowCurrent as current,readConfirmedRewardWorkflowCode,workflowInitializationSeed,rewardWorkflowPoolScript} from "./reward-workflow-code";
import {decodeRewardWorkflow} from "./reward-workflow-codec";
export const WORKFLOW_REFUND_TEST=config;
export interface WorkflowRefundTestPrepared extends Omit<WorkflowInitializationPrepared,"schema"> {schema:"ckboost-workflow-refund-test-initialize-prepared/v1";actorLockHash:ccc.Hex}
export interface WorkflowRefundTestReceipt extends Omit<WorkflowRefundTestPrepared,"schema"> {schema:"ckboost-workflow-refund-test-initialize-receipt/v1";phase:"signed"|"broadcast-attempted"}
type Review=WorkflowRefundTestPrepared|WorkflowRefundTestReceipt;
export function validateWorkflowRefundTest(value:Review){
  check(value.profileHash===REWARD_QA_PROFILE&&value.campaignTypeId===config.campaignTypeId&&value.ownerLockHash===REWARD_WORKFLOW_OWNER&&value.actorLockHash===REWARD_WORKFLOW_OWNER,"This receipt is not the dedicated Account 1 QA refund-test initialization.");
  const campaign=ccc.Cell.from(value.campaign);check(campaign.cellOutput.type?.hash()===config.campaignTypeHash&&ccc.OutPoint.from(workflowInitializationSeed(campaign.cellOutput.type!)).eq(config.initializationSeed),"The dedicated QA campaign or fixed initialization input changed.");
  return validateWorkflowInitialization({...value,schema:"ckboost-workflow-initialize-prepared/v1"});
}
export async function readWorkflowRefundTest(signer:ccc.Signer,guard:()=>boolean=()=>true){
  const snapshot=await readCreationAuthorization(signer,config.campaignTypeId,guard);check(snapshot.campaignCell,"The QA refund-test campaign could not be loaded.");
  const facts=workflowCampaignFacts(snapshot.protocolCell,snapshot.campaignCell,config.campaignTypeId);
  check(facts.ownership.ownerLockHash===config.ownerLockHash&&snapshot.campaignCell.cellOutput.type?.hash()===config.campaignTypeHash,"The dedicated QA refund-test campaign owner changed.");
  await readConfirmedRewardWorkflowCode(signer.client,guard);const pool=await readWorkflowPool(signer.client,snapshot.campaignCell,guard);current(guard);
  if(pool)await readWorkflowReviewers(signer,config.campaignTypeId,guard);current(guard);
  return {title:facts.campaignData.metadata.title,ownerLockHash:config.ownerLockHash,pool:pool?{outPoint:pool.outPoint,state:decodeRewardWorkflow(pool.outputData)}:null,canInitialize:snapshot.lockHash===REWARD_WORKFLOW_OWNER&&snapshot.capabilities.roles.admin&&!pool,stateTypeHash:rewardWorkflowPoolScript(snapshot.campaignCell.cellOutput.type!).hash()};
}
export async function prepareWorkflowRefundTest(signer:ccc.Signer,guard:()=>boolean=()=>true):Promise<WorkflowRefundTestPrepared>{
  const p=await prepareWorkflowInitialization(signer,config.campaignTypeId,guard),value:WorkflowRefundTestPrepared={...p,schema:"ckboost-workflow-refund-test-initialize-prepared/v1",actorLockHash:REWARD_WORKFLOW_OWNER};validateWorkflowRefundTest(value);return value;
}
async function fresh(signer:ccc.Signer,value:Review,guard:()=>boolean){
  validateWorkflowRefundTest(value);check(signer.client.addressPrefix==="ckt"&&(await signer.getRecommendedAddressObj()).script.eq(workflowOperatorLock()),"Use Account 1 on QA Testnet to initialize this acceptance pool.");current(guard);
  return freshWorkflowInitialization(signer,{...value,schema:"ckboost-workflow-initialize-prepared/v1"},guard);
}
export const workflowRefundTestReceiptKey=(id:string,actor:ccc.Hex)=>`ckboost:reward-workflow:refund-test-initialize:${REWARD_QA_PROFILE}:${config.purpose}:${id}:${actor}`;
const action=createWorkflowSignedAction<WorkflowRefundTestPrepared,WorkflowRefundTestReceipt>({receiptSchema:"ckboost-workflow-refund-test-initialize-receipt/v1",key:workflowRefundTestReceiptKey,label:"Initialize QA unused-reward refund test",validate:validateWorkflowRefundTest,fresh,receipt:(value,transactionHex)=>({...value,schema:"ckboost-workflow-refund-test-initialize-receipt/v1",phase:"signed",transactionHex})});
export const readWorkflowRefundTestReceipt=(storage?:WorkflowDeploymentStorage)=>action.read(config.campaignTypeId,REWARD_WORKFLOW_OWNER,storage);
export const signWorkflowRefundTest=action.sign;
export const broadcastWorkflowRefundTest=(signer:ccc.Signer,guard?:()=>boolean,storage?:WorkflowDeploymentStorage)=>action.broadcast(signer,config.campaignTypeId,REWARD_WORKFLOW_OWNER,guard,storage);
export const checkWorkflowRefundTest=action.confirmation;
