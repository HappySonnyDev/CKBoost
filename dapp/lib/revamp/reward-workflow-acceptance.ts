import {ccc} from "@ckb-ccc/connector-react";
import {readCreationAuthorization} from "./creation-authorization";
import {assertRewardQaScope,REWARD_QA_PROFILE} from "./reward-qa-scope";
import {decodeRewardWorkflow,encodeRewardWorkflow,acceptWorkflowReviewer} from "./reward-workflow-codec";
import {workflowCampaignFacts} from "./reward-workflow-initialization";
import {readWorkflowReviewers} from "./reward-workflow-reviewers";
import type {WorkflowDeploymentCell} from "./reward-workflow-deployment";
import {WORKFLOW_CODE,readConfirmedRewardWorkflowCode,rewardWorkflowPoolScript,sameWorkflowCell,workflowCellJson,workflowCheck as check,workflowCurrent as current,workflowOperatorLock,workflowWalletDeps} from "./reward-workflow-code";
import {createWorkflowSignedAction} from "./reward-workflow-signed-action";

const FEE=100_000n;
type Guard=()=>boolean;
export interface WorkflowAcceptancePrepared {
  schema:"ckboost-workflow-accept-prepared/v1";profileHash:string;campaignTypeId:string;campaignTitle:string;
  actorLockHash:ccc.Hex;actorLock:ccc.Hex;address:string;edit:boolean;stateTypeHash:ccc.Hex;
  transactionHash:ccc.Hex;transactionHex:ccc.Hex;
  protocol:WorkflowDeploymentCell;campaign:WorkflowDeploymentCell;pool:WorkflowDeploymentCell;funds:WorkflowDeploymentCell;
  feeShannons:string;
}
export interface WorkflowAcceptanceReceipt extends Omit<WorkflowAcceptancePrepared,"schema"> {schema:"ckboost-workflow-accept-receipt/v1";phase:"signed"|"broadcast-attempted"}
type Review=WorkflowAcceptancePrepared|WorkflowAcceptanceReceipt;

function actorScript(raw:ccc.Hex){
  const actor=ccc.Script.fromBytes(raw),args=ccc.bytesFrom(actor.args);
  check(ccc.hexFrom(actor.toBytes())===raw&&actor.codeHash===workflowOperatorLock().codeHash&&actor.hashType==="type"&&args.length===22&&args[0]===0x12&&args[21]===0,"Accept this QA invitation using the invited Testnet EVM wallet.");
  return actor;
}
function nextAcceptance(pool:ccc.Cell,protocol:ccc.Cell,campaign:ccc.Cell,id:string,actor:ccc.Script){
  const facts=workflowCampaignFacts(protocol,campaign,id),script=rewardWorkflowPoolScript(campaign.cellOutput.type!),before=decodeRewardWorkflow(pool.outputData),hash=actor.hash();
  check(pool.cellOutput.type?.eq(script)&&pool.cellOutput.lock.eq(script)&&before.owner===facts.ownership.ownerLockHash,"The pool controlling scripts or campaign owner changed.");
  check(before.quotas.every(q=>q.balances.every(n=>n===0n))&&!before.concluded,"Accept this QA invitation before the reward pool is funded or concluded.");
  // The contract treats owner/admin changes as invitation management. A genuine
  // invitee must accept only its own pending bit, without management authority.
  check(hash!==before.owner&&!facts.data.protocol_config.admin_lock_hash_vec.some(h=>ccc.hexFrom(h)===hash),"A campaign owner or QA admin cannot accept an invitation for another wallet.");
  const invitation=before.reviewers.find(r=>r.lock===hash);check(invitation&&!invitation.accepted,"There is no pending invitation for this wallet.");
  const next=acceptWorkflowReviewer(before,hash),outputData=encodeRewardWorkflow(next);
  check(ccc.CellOutput.from({lock:script,type:script},outputData).capacity<=pool.cellOutput.capacity,"The acceptance unexpectedly requires additional storage.");
  const output=ccc.CellOutput.from({capacity:pool.cellOutput.capacity,lock:script,type:script},outputData);
  return {...facts,before,next,invitation,script,outputData,output};
}
export function validateWorkflowAcceptance(value:Review){
  check(value.profileHash===REWARD_QA_PROFILE&&/^0x[0-9a-f]{64}$/.test(value.campaignTypeId)&&typeof value.transactionHex==="string"&&value.transactionHex.length<300_000,"Invalid QA invitation acceptance scope or receipt size.");
  const protocol=ccc.Cell.from(value.protocol),campaign=ccc.Cell.from(value.campaign),pool=ccc.Cell.from(value.pool),funds=ccc.Cell.from(value.funds),actor=actorScript(value.actorLock);
  const expected=nextAcceptance(pool,protocol,campaign,value.campaignTypeId,actor),tx=ccc.Transaction.fromBytes(value.transactionHex);
  check(value.actorLockHash===actor.hash()&&value.address.startsWith("ckt1")&&value.address.length<=300&&value.edit===expected.invitation.edit&&value.stateTypeHash===expected.script.hash()&&value.campaignTitle===expected.campaignData.metadata.title,"The reviewed wallet, permission or pool identity changed.");
  check(ccc.hexFrom(tx.toBytes())===value.transactionHex&&tx.hash()===value.transactionHash&&tx.version===0n&&tx.headerDeps.length===0&&tx.inputs.length===2&&tx.inputs[0].previousOutput.eq(pool.outPoint)&&tx.inputs[1].previousOutput.eq(funds.outPoint)&&tx.inputs.every(i=>i.since===0n)&&!pool.outPoint.eq(funds.outPoint),"The invitation acceptance inputs changed.");
  check(funds.cellOutput.lock.eq(actor)&&!funds.cellOutput.type&&funds.outputData==="0x","Acceptance may spend only the current pool and the invitee’s plain fee input.");
  const change=ccc.CellOutput.from({capacity:funds.cellOutput.capacity-FEE,lock:actor},"0x");
  check(change.capacity>=ccc.CellOutput.from({lock:actor},"0x").capacity&&tx.outputs.length===2&&tx.outputsData.length===2&&tx.outputs[0].eq(expected.output)&&tx.outputsData[0]===expected.outputData&&tx.outputs[1].eq(change)&&tx.outputsData[1]==="0x","Acceptance changed the permission, other reviewers, rewards, pool storage or wallet change.");
  const deps:ccc.CellDepLike[]=[{outPoint:WORKFLOW_CODE.codeOutPoint,depType:"code"},{outPoint:protocol.outPoint,depType:"code"},{outPoint:campaign.outPoint,depType:"code"},...workflowWalletDeps()];
  check(tx.cellDeps.length===deps.length&&deps.every((d,i)=>tx.cellDeps[i].outPoint.eq(d.outPoint)&&tx.cellDeps[i].depType===d.depType)&&value.feeShannons===FEE.toString()&&pool.cellOutput.capacity+funds.cellOutput.capacity-tx.getOutputsCapacity()===FEE,"The acceptance code dependencies or exact fee changed.");
  return {tx,protocol,campaign,pool,funds,actor,...expected};
}
async function authority(signer:ccc.Signer,id:string,guard:Guard){
  current(guard);check(signer.client.addressPrefix==="ckt","Use the invited wallet on CKB Testnet.");
  const address=await signer.getRecommendedAddressObj();current(guard);const actor=actorScript(ccc.hexFrom(address.script.toBytes()));
  const snapshot=await readCreationAuthorization(signer,id,guard);assertRewardQaScope(snapshot);current(guard);
  check(snapshot.campaignCell&&snapshot.campaignData&&snapshot.lockHash===actor.hash(),"The current wallet or QA campaign changed.");
  return {...snapshot,campaignCell:snapshot.campaignCell,campaignData:snapshot.campaignData,actor,address:address.toString()};
}
async function fresh(signer:ccc.Signer,value:Review,guard:Guard){
  const reviewed=validateWorkflowAcceptance(value),snapshot=await authority(signer,value.campaignTypeId,guard);
  check(snapshot.actor.eq(reviewed.actor)&&snapshot.lockHash===value.actorLockHash,"Only the invited wallet may sign its own acceptance.");
  const decoded=await ccc.Address.fromString(value.address,signer.client);current(guard);check(decoded.script.eq(reviewed.actor),"The saved acceptance address differs from its wallet lock.");
  check(sameWorkflowCell(snapshot.protocolCell,reviewed.protocol)&&sameWorkflowCell(snapshot.campaignCell,reviewed.campaign),"QA permissions or campaign details changed. Refresh the invitation acceptance.");
  await readConfirmedRewardWorkflowCode(signer.client,guard);
  const [lives,known]=await Promise.all([Promise.all([reviewed.protocol,reviewed.campaign,reviewed.pool,reviewed.funds].map(c=>signer.client.getCellLiveNoCache(c.outPoint,true,true))),signer.client.getTransactionNoCache(value.transactionHash)]);current(guard);
  check(!known,"This acceptance transaction is already known. Check its confirmation.");
  [reviewed.protocol,reviewed.campaign,reviewed.pool,reviewed.funds].forEach((c,i)=>check(sameWorkflowCell(lives[i],c),"The invitation, permission or fee input changed or was spent. Refresh or check the saved transaction."));return reviewed.tx;
}
export async function prepareWorkflowAcceptance(signer:ccc.Signer,id:string,guard:Guard=()=>true):Promise<WorkflowAcceptancePrepared>{
  const snapshot=await authority(signer,id,guard),{pool}=await readWorkflowReviewers(signer,id,guard),expected=nextAcceptance(pool,snapshot.protocolCell,snapshot.campaignCell,id,snapshot.actor);
  let funds:ccc.Cell|undefined,count=0;const minimum=FEE+ccc.CellOutput.from({lock:snapshot.actor},"0x").capacity;
  for await(const cell of signer.client.findCells({script:snapshot.actor,scriptType:"lock",scriptSearchMode:"exact",withData:true})){
    current(guard);if(!cell.cellOutput.type&&cell.outputData==="0x"&&cell.cellOutput.capacity>=minimum){funds=cell;break;}if(++count>=64)break;
  }
  check(funds,"The invited wallet needs one plain Testnet CKB cell for the fee and wallet change.");
  const tx=ccc.Transaction.from({cellDeps:[{outPoint:WORKFLOW_CODE.codeOutPoint,depType:"code"},{outPoint:snapshot.protocolCell.outPoint,depType:"code"},{outPoint:snapshot.campaignCell.outPoint,depType:"code"},...workflowWalletDeps()],inputs:[{previousOutput:pool.outPoint},{previousOutput:funds.outPoint}],outputs:[expected.output,{capacity:funds.cellOutput.capacity-FEE,lock:snapshot.actor}],outputsData:[expected.outputData,"0x"],witnesses:["0x",ccc.hexFrom(ccc.WitnessArgs.from({lock:ccc.hexFrom(new Uint8Array(85))}).toBytes())]});
  const value:WorkflowAcceptancePrepared={schema:"ckboost-workflow-accept-prepared/v1",profileHash:REWARD_QA_PROFILE,campaignTypeId:id,campaignTitle:expected.campaignData.metadata.title,actorLockHash:snapshot.actor.hash(),actorLock:ccc.hexFrom(snapshot.actor.toBytes()),address:snapshot.address,edit:expected.invitation.edit,stateTypeHash:expected.script.hash(),transactionHash:tx.hash(),transactionHex:ccc.hexFrom(tx.toBytes()),protocol:workflowCellJson(snapshot.protocolCell),campaign:workflowCellJson(snapshot.campaignCell),pool:workflowCellJson(pool),funds:workflowCellJson(funds),feeShannons:FEE.toString()};
  await fresh(signer,value,guard);return value;
}

export const workflowAcceptanceReceiptKey=(id:string,actor:ccc.Hex)=>`ckboost:reward-workflow:accept:${REWARD_QA_PROFILE}:${id}:${actor}`;
const action=createWorkflowSignedAction<WorkflowAcceptancePrepared,WorkflowAcceptanceReceipt>({receiptSchema:"ckboost-workflow-accept-receipt/v1",key:workflowAcceptanceReceiptKey,label:"Accept QA reward reviewer invitation",validate:validateWorkflowAcceptance,fresh,receipt:(value,transactionHex)=>({...value,schema:"ckboost-workflow-accept-receipt/v1",phase:"signed",transactionHex})});
export const readWorkflowAcceptanceReceipt=action.read;
export const signWorkflowAcceptance=action.sign;
export const broadcastWorkflowAcceptance=action.broadcast;
export const checkWorkflowAcceptance=action.confirmation;
