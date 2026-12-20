import {ccc} from "@ckb-ccc/connector-react";
import {CampaignData,ProtocolData,TransactionRecipe} from "ssri-ckboost/types";
import {readCreationAuthorization,getCreationCapabilities} from "./creation-authorization";
import {assertRewardQaRuntime,assertRewardQaScope,REWARD_QA_PROFILE} from "./reward-qa-scope";
import {acceptCampaignReviewer,assertReviewerTransition,decodeCampaignReviewers,REVIEWER_QA_PROTOCOL,type CampaignReviewer} from "./reviewer-access";
import {reviewerCodePins,verifyReviewerCodes} from "./reviewer-access-code";
import {assertCampaignReviewerInvitations} from "./reviewer-invitation";
import {assertCampaignMutable, assertReviewerInvitationAcceptable} from "./campaign-mutation";
import {createWorkflowSignedAction} from "./reward-workflow-signed-action";
import {sameWorkflowCell,workflowCellJson,workflowWalletDeps} from "./reward-workflow-code";
import type {WorkflowDeploymentCell,WorkflowDeploymentStorage} from "./reward-workflow-deployment";
type Guard=()=>boolean;
export interface CampaignReviewerPrepared {
 schema:"ckboost-campaign-reviewers-prepared/v2";profileHash:string;campaignTypeId:string;actorLockHash:ccc.Hex;actorLock:ccc.Hex;operation:"manage"|"accept";
 transactionHash:ccc.Hex;transactionHex:ccc.Hex;protocol:WorkflowDeploymentCell;campaign:WorkflowDeploymentCell;funds:WorkflowDeploymentCell;
 nextWords:string[];addedStorageShannons:string;feeShannons:string;
}
export interface CampaignReviewerReceipt extends Omit<CampaignReviewerPrepared,"schema">{schema:"ckboost-campaign-reviewers-receipt/v2";phase:"signed"|"broadcast-attempted"}
type Review=CampaignReviewerPrepared|CampaignReviewerReceipt;
const FEE=100000n;
const check:(ok:unknown,message:string)=>asserts ok=(ok,message)=>{if(!ok)throw Error(message);};
const current=(guard:Guard)=>check(guard(),"The wallet or operation changed. Review this campaign's permissions again.");
const recipe=()=>ccc.hexFrom(TransactionRecipe.encode({method_path:ccc.hexFrom(ccc.bytesFrom("CKBoostCampaign.update_campaign","utf8")),arguments:[{arg_type:2,data:ccc.numToBytes(0,4)}],cell_deps:null,header_deps:null}));
function expected(value:Review){
 check(value.profileHash===REWARD_QA_PROFILE&&/^0x[0-9a-f]{64}$/.test(value.campaignTypeId)&&["manage","accept"].includes(value.operation),"Invalid campaign reviewer action scope.");
 const r=assertRewardQaRuntime(),protocol=ccc.Cell.from(value.protocol),campaign=ccc.Cell.from(value.campaign),funds=ccc.Cell.from(value.funds),actor=ccc.Script.fromBytes(value.actorLock);
 check(actor.hash()===value.actorLockHash&&ccc.hexFrom(actor.toBytes())===value.actorLock&&protocol.cellOutput.type?.eq(r.protocol.typeScript)&&protocol.cellOutput.lock.eq(r.sources.protocolManifest.protocolLockScript as ccc.ScriptLike),"The reviewer actor or Protocol differs from the independent QA scope.");
 const before=CampaignData.decode(campaign.outputData),data=ProtocolData.decode(protocol.outputData),caps=getCreationCapabilities(actor.hash(),protocol,data,{id:value.campaignTypeId,cell:campaign,data:before});
 check(caps.roles.owner||caps.roles.admin||value.operation==="accept","Reviewer management is an owner/admin operation.");
 const old=before.staff_lock_hash_vec.map(v=>ccc.hexFrom(v));decodeCampaignReviewers(value.nextWords,REVIEWER_QA_PROTOCOL);
 if(value.operation==="manage"){check(caps.canManageStaff,"Current ownership and Organizer/admin authority are required.");assertReviewerTransition(old,value.nextWords,actor.hash(),true);}
 else {check(!caps.canManageStaff&&JSON.stringify(acceptCampaignReviewer(old,actor.hash()))===JSON.stringify(value.nextWords),"Only your own unchanged pending invitation may be accepted.");}
 const outputData=ccc.hexFrom(CampaignData.encode({...before,staff_lock_hash_vec:value.nextWords as ccc.Hex[]}));check(outputData!==campaign.outputData,"No reviewer changes are pending.");
 const output=ccc.CellOutput.from({lock:campaign.cellOutput.lock,type:campaign.cellOutput.type},outputData);output.capacity=output.capacity>campaign.cellOutput.capacity?output.capacity:campaign.cellOutput.capacity;
 check(funds.cellOutput.lock.eq(actor)&&!funds.cellOutput.type&&funds.outputData==="0x"&&!funds.outPoint.eq(campaign.outPoint),"Reviewer updates may use only one plain cell owned by the signing wallet.");
 const change=ccc.CellOutput.from({lock:actor,capacity:campaign.cellOutput.capacity+funds.cellOutput.capacity-output.capacity-FEE},"0x");check(change.capacity>=ccc.CellOutput.from({lock:actor},"0x").capacity,"Insufficient wallet capacity for reviewer storage, fee and change.");
 return{protocol,campaign,funds,actor,output,outputData,change,caps};
}
export function validateCampaignReviewer(value:Review){
 const e=expected(value);check(typeof value.transactionHex==="string"&&value.transactionHex.length<300000,"The reviewer transaction exceeds its size budget.");const tx=ccc.Transaction.fromBytes(value.transactionHex);
 check(ccc.hexFrom(tx.toBytes())===value.transactionHex&&tx.hash()===value.transactionHash&&tx.version===0n&&!tx.headerDeps.length&&tx.inputs.length===2&&tx.inputs[0].previousOutput.eq(e.campaign.outPoint)&&tx.inputs[1].previousOutput.eq(e.funds.outPoint)&&tx.inputs.every(i=>i.since===0n),"The reviewed reviewer inputs or transaction body changed.");
 check(tx.outputs.length===2&&tx.outputsData.length===2&&tx.outputs[0].eq(e.output)&&tx.outputsData[0]===e.outputData&&tx.outputs[1].eq(e.change)&&tx.outputsData[1]==="0x","Reviewer permissions, campaign details, storage or wallet change were altered.");
 const deps:ccc.CellDepLike[]=[...reviewerCodePins().map(p=>({outPoint:p.outPoint,depType:"code"as const})),{outPoint:e.protocol.outPoint,depType:"code"},...workflowWalletDeps()];check(tx.cellDeps.length===deps.length&&deps.every((p,i)=>tx.cellDeps[i].depType===p.depType&&tx.cellDeps[i].outPoint.eq(p.outPoint)),"Only the current Protocol, pinned authorization and wallet code dependencies are permitted.");
 check(tx.witnesses.length===2,"Unexpected reviewer witnesses.");const first=ccc.WitnessArgs.fromBytes(tx.witnesses[0]),wallet=ccc.WitnessArgs.fromBytes(tx.witnesses[1]);check((!first.lock||first.lock==="0x")&&(!first.inputType||first.inputType==="0x")&&first.outputType===recipe()&&(!wallet.inputType||wallet.inputType==="0x")&&(!wallet.outputType||wallet.outputType==="0x")&&wallet.lock&&ccc.bytesFrom(wallet.lock).length===85,"The reviewer recipe or wallet signature witness changed.");
 check(value.feeShannons===FEE.toString()&&value.addedStorageShannons===(e.output.capacity-e.campaign.cellOutput.capacity).toString()&&e.campaign.cellOutput.capacity+e.funds.cellOutput.capacity-tx.getOutputsCapacity()===FEE,"The exact reviewer storage or fee changed.");return{tx,...e};
}
async function fresh(signer:ccc.Signer,value:Review,guard:Guard){
 current(guard);const client=signer.client,e=validateCampaignReviewer(value),snap=await readCreationAuthorization(signer,value.campaignTypeId,guard);current(guard);assertRewardQaScope(snap);
 check(signer.client===client&&snap.lockHash===value.actorLockHash&&sameWorkflowCell(snap.protocolCell,e.protocol)&&sameWorkflowCell(snap.campaignCell,e.campaign),"Wallet, current permissions or campaign state changed. Review again.");await verifyReviewerCodes(client,()=>current(guard));
 if(value.operation==="accept")await assertReviewerInvitationAcceptable(snap,guard);
 else await assertCampaignMutable(snap,guard);
 const known=await client.getTransactionNoCache(value.transactionHash);current(guard);check(!known,"This exact reviewer transaction is already known. Check its confirmation.");
 await Promise.all([e.protocol,e.campaign,e.funds].map(async cell=>{const [live,parent]=await Promise.all([client.getCellLiveNoCache(cell.outPoint,true,true),client.getTransactionNoCache(cell.outPoint.txHash)]);current(guard);check(sameWorkflowCell(live,cell)&&parent?.status==="committed"&&parent.blockNumber!=null&&parent.blockHash&&parent.transaction.hash()===cell.outPoint.txHash&&parent.transaction.outputs[Number(cell.outPoint.index)]?.eq(cell.cellOutput)&&parent.transaction.outputsData[Number(cell.outPoint.index)]===cell.outputData,"A reviewer prerequisite changed, was spent or lacks a canonical parent.");const header=await client.getHeaderByNumberNoCache(parent.blockNumber);current(guard);check(header?.hash===parent.blockHash,"A reviewer prerequisite was reorganized.");}));
 check((await signer.getRecommendedAddressObj()).script.eq(e.actor)&&signer.client===client,"The signing wallet changed during reviewer verification.");current(guard);return e.tx;
}
export const campaignReviewerReceiptKey=(id:string,actor:ccc.Hex)=>`ckboost:campaign-reviewers:v2:${REWARD_QA_PROFILE}:${id}:${actor}`;
export const campaignReviewerAction=createWorkflowSignedAction<CampaignReviewerPrepared,CampaignReviewerReceipt>({receiptSchema:"ckboost-campaign-reviewers-receipt/v2",key:campaignReviewerReceiptKey,label:"Update campaign reviewer permissions",validate:validateCampaignReviewer,fresh,receipt:(v,hex)=>({...v,schema:"ckboost-campaign-reviewers-receipt/v2",transactionHex:hex,phase:"signed"})});
export async function prepareCampaignReviewers(signer:ccc.Signer,id:string,nextWords:readonly string[],operation:"manage"|"accept",guard:Guard=()=>true,storage:WorkflowDeploymentStorage=localStorage):Promise<CampaignReviewerPrepared>{
 current(guard);assertRewardQaRuntime();const snap=await readCreationAuthorization(signer,id,guard);assertRewardQaScope(snap);check(snap.campaignCell&&snap.campaignData,"Choose a current QA campaign.");check(!campaignReviewerAction.read(id,snap.lockHash as ccc.Hex,storage),"A reviewer signature is already saved. Check that transaction before preparing another.");
 if(operation==="accept")await assertReviewerInvitationAcceptable(snap,guard);
 else await assertCampaignMutable(snap,guard);
 if(operation==="manage")assertCampaignReviewerInvitations(snap,nextWords);
 await verifyReviewerCodes(signer.client,()=>current(guard));const actor=(await signer.getRecommendedAddressObj()).script;current(guard);check(actor.hash()===snap.lockHash,"The wallet changed.");
 const data=ccc.hexFrom(CampaignData.encode({...snap.campaignData,staff_lock_hash_vec:nextWords as ccc.Hex[]})),minimum=ccc.CellOutput.from({lock:snap.campaignCell.cellOutput.lock,type:snap.campaignCell.cellOutput.type},data).capacity,growth=minimum>snap.campaignCell.cellOutput.capacity?minimum-snap.campaignCell.cellOutput.capacity:0n;
 let funds:ccc.Cell|undefined,count=0;for await(const c of signer.client.findCells({script:actor,scriptType:"lock",scriptSearchMode:"exact",withData:true})){current(guard);if(++count>64)break;if(c.cellOutput.lock.eq(actor)&&!c.cellOutput.type&&c.outputData==="0x"&&c.cellOutput.capacity>=growth+FEE+ccc.CellOutput.from({lock:actor},"0x").capacity){funds=c;break;}}
 check(funds,"This wallet needs one plain Testnet CKB cell for reviewer storage, fees and change.");const base={schema:"ckboost-campaign-reviewers-prepared/v2"as const,profileHash:REWARD_QA_PROFILE,campaignTypeId:id,actorLockHash:actor.hash(),actorLock:ccc.hexFrom(actor.toBytes()),operation,protocol:workflowCellJson(snap.protocolCell),campaign:workflowCellJson(snap.campaignCell),funds:workflowCellJson(funds),nextWords:[...nextWords],addedStorageShannons:growth.toString(),feeShannons:FEE.toString(),transactionHash:"0x"as ccc.Hex,transactionHex:"0x"as ccc.Hex};const e=expected(base);
 const tx=ccc.Transaction.from({inputs:[{previousOutput:e.campaign.outPoint},{previousOutput:funds.outPoint}],outputs:[e.output,e.change],outputsData:[e.outputData,"0x"],cellDeps:[...reviewerCodePins().map(p=>({outPoint:p.outPoint,depType:"code"as const})),{outPoint:e.protocol.outPoint,depType:"code"},...workflowWalletDeps()],witnesses:[ccc.hexFrom(ccc.WitnessArgs.from({outputType:recipe()}).toBytes()),ccc.hexFrom(ccc.WitnessArgs.from({lock:new Uint8Array(85)}).toBytes())]});
 const result={...base,transactionHash:tx.hash(),transactionHex:ccc.hexFrom(tx.toBytes())};await fresh(signer,result,guard);return result;
}
