import {ccc} from "@ckb-ccc/connector-react";
import config from "@/config/reward-workflow-qaudt-test.json";
import {REWARD_QA_PROFILE} from "./reward-qa-scope";
import {REWARD_WORKFLOW_OWNER,type WorkflowDeploymentStorage} from "./reward-workflow-deployment";
import {readWorkflowReviewers} from "./reward-workflow-reviewers";
import {createWorkflowSignedAction} from "./reward-workflow-signed-action";
import {readCreationAuthorization} from "./creation-authorization";
import {prepareWorkflowInitialization,validateWorkflowInitialization,freshWorkflowInitialization,readWorkflowPool,type WorkflowInitializationPrepared,workflowCampaignFacts} from "./reward-workflow-initialization";
import {workflowOperatorLock,workflowCheck as check,workflowCurrent as current,readConfirmedRewardWorkflowCode,workflowInitializationSeed,rewardWorkflowPoolScript} from "./reward-workflow-code";
import {decodeRewardWorkflow} from "./reward-workflow-codec";
export const WORKFLOW_QAUDT_TEST=config;
export interface WorkflowQaudtTestPrepared extends Omit<WorkflowInitializationPrepared,"schema"> {schema:"ckboost-workflow-qaudt-test-initialize-prepared/v1";actorLockHash:ccc.Hex}
export interface WorkflowQaudtTestReceipt extends Omit<WorkflowQaudtTestPrepared,"schema"> {schema:"ckboost-workflow-qaudt-test-initialize-receipt/v1";phase:"signed"|"broadcast-attempted"}
type Review=WorkflowQaudtTestPrepared|WorkflowQaudtTestReceipt;
export function validateWorkflowQaudtTest(value:Review){
  check(value.profileHash===REWARD_QA_PROFILE&&value.campaignTypeId===config.campaignTypeId&&value.ownerLockHash===REWARD_WORKFLOW_OWNER&&value.actorLockHash===REWARD_WORKFLOW_OWNER,"This receipt is not the dedicated Account 1 QA qaudt-test initialization.");
  const campaign=ccc.Cell.from(value.campaign);check(campaign.cellOutput.type?.hash()===config.campaignTypeHash&&ccc.OutPoint.from(workflowInitializationSeed(campaign.cellOutput.type!)).eq(config.initializationSeed),"The dedicated QA campaign or fixed initialization input changed.");
  return validateWorkflowInitialization({...value,schema:"ckboost-workflow-initialize-prepared/v1"});
}
export async function readWorkflowQaudtTest(signer:ccc.Signer,guard:()=>boolean=()=>true){
  const snapshot=await readCreationAuthorization(signer,config.campaignTypeId,guard);check(snapshot.campaignCell,"The QA qaudt-test campaign could not be loaded.");
  const facts=workflowCampaignFacts(snapshot.protocolCell,snapshot.campaignCell,config.campaignTypeId);
  check(facts.ownership.ownerLockHash===config.ownerLockHash&&snapshot.campaignCell.cellOutput.type?.hash()===config.campaignTypeHash,"The dedicated QA qaudt-test campaign owner changed.");
  await readConfirmedRewardWorkflowCode(signer.client,guard);const pool=await readWorkflowPool(signer.client,snapshot.campaignCell,guard);current(guard);
  if(pool)await readWorkflowReviewers(signer,config.campaignTypeId,guard);current(guard);
  return {title:facts.campaignData.metadata.title,ownerLockHash:config.ownerLockHash,pool:pool?{outPoint:pool.outPoint,state:decodeRewardWorkflow(pool.outputData)}:null,canInitialize:snapshot.lockHash===REWARD_WORKFLOW_OWNER&&snapshot.capabilities.roles.admin&&!pool,stateTypeHash:rewardWorkflowPoolScript(snapshot.campaignCell.cellOutput.type!).hash()};
}
export async function prepareWorkflowQaudtTest(signer:ccc.Signer,guard:()=>boolean=()=>true):Promise<WorkflowQaudtTestPrepared>{
  const p=await prepareWorkflowInitialization(signer,config.campaignTypeId,guard),value:WorkflowQaudtTestPrepared={...p,schema:"ckboost-workflow-qaudt-test-initialize-prepared/v1",actorLockHash:REWARD_WORKFLOW_OWNER};validateWorkflowQaudtTest(value);return value;
}
async function fresh(signer:ccc.Signer,value:Review,guard:()=>boolean){
  validateWorkflowQaudtTest(value);check(signer.client.addressPrefix==="ckt"&&(await signer.getRecommendedAddressObj()).script.eq(workflowOperatorLock()),"Use Account 1 on QA Testnet to initialize this acceptance pool.");current(guard);
  return freshWorkflowInitialization(signer,{...value,schema:"ckboost-workflow-initialize-prepared/v1"},guard);
}
export const workflowQaudtTestReceiptKey=(id:string,actor:ccc.Hex)=>`ckboost:reward-workflow:qaudt-test-initialize:${REWARD_QA_PROFILE}:${config.purpose}:${id}:${actor}`;
const action=createWorkflowSignedAction<WorkflowQaudtTestPrepared,WorkflowQaudtTestReceipt>({receiptSchema:"ckboost-workflow-qaudt-test-initialize-receipt/v1",key:workflowQaudtTestReceiptKey,label:"Initialize QA unused-reward QAUDT refund test",validate:validateWorkflowQaudtTest,fresh,receipt:(value,transactionHex)=>({...value,schema:"ckboost-workflow-qaudt-test-initialize-receipt/v1",phase:"signed",transactionHex})});
export const readWorkflowQaudtTestReceipt=(storage?:WorkflowDeploymentStorage)=>action.read(config.campaignTypeId,REWARD_WORKFLOW_OWNER,storage);
export const signWorkflowQaudtTest=action.sign;
export const broadcastWorkflowQaudtTest=(signer:ccc.Signer,guard?:()=>boolean,storage?:WorkflowDeploymentStorage)=>action.broadcast(signer,config.campaignTypeId,REWARD_WORKFLOW_OWNER,guard,storage);
export const checkWorkflowQaudtTest=action.confirmation;
