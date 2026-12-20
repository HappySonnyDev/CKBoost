import {ccc} from "@ckb-ccc/connector-react";
import {REWARD_QA_PROFILE} from "./reward-qa-scope";
import {readWorkflowQaudt,workflowQaudtAction} from "./reward-workflow-qaudt";
import {readWorkflowRewardAuthority,workflowRewardActor,workflowRewardContext} from "./reward-workflow-funding";
import {loadWorkflowWinnerUser,checkedWorkflowWinner} from "./reward-workflow-conclusion";
import {concludeRewardWorkflow,encodeRewardWorkflow,workflowTotals,WORKFLOW_LIMITS,type WorkflowAward} from "./reward-workflow-codec";
import {assertMixedV2Pool,workflowCodeOutPoint,workflowWalletDeps,readConfirmedRewardWorkflowCode,sameWorkflowCell,workflowCellJson,workflowCheck as check,workflowCurrent as current} from "./reward-workflow-code";
import {checkWorkflowTokenDependency,workflowTokenOutPoint,workflowTokenSlot,type WorkflowTokenKind} from "./reward-workflow-token";
import {workflowQaudtResultsReceiptKey} from "./reward-workflow-qaudt-pending";
import {createWorkflowSignedAction} from "./reward-workflow-signed-action";
import type {WorkflowDeploymentCell,WorkflowDeploymentStorage} from "./reward-workflow-deployment";

const FEE=100_000n,MAX_U64=(1n<<64n)-1n,MAX_U128=(1n<<128n)-1n;
type Guard=()=>boolean;
export interface WorkflowTokenWinner{quest:number;user:ccc.Hex;rank:number;amountUnits:string;nativeShannons?:string;mainnetCkbShannons:string}
export interface WorkflowQaudtResultsPrepared{
 schema:"ckboost-workflow-conclude-qaudt-prepared/v1";profileHash:string;campaignTypeId:string;campaignTitle:string;tokenKind?:WorkflowTokenKind;
 actorLockHash:ccc.Hex;actorLock:ccc.Hex;mode:"winners"|"no-winners";winners:WorkflowTokenWinner[];users:WorkflowDeploymentCell[];
 addedStorageShannons:string;reservedUnits:string;unusedUnits:string;feeShannons:string;transactionHash:ccc.Hex;transactionHex:ccc.Hex;
 protocol:WorkflowDeploymentCell;campaign:WorkflowDeploymentCell;pool:WorkflowDeploymentCell;escrow:WorkflowDeploymentCell|null;funds:WorkflowDeploymentCell;
}
export interface WorkflowQaudtResultsReceipt extends Omit<WorkflowQaudtResultsPrepared,"schema">{schema:"ckboost-workflow-conclude-qaudt-receipt/v1";phase:"signed"|"broadcast-attempted"}
type Review=WorkflowQaudtResultsPrepared|WorkflowQaudtResultsReceipt;
function exactUint(value:string,max:bigint){check(typeof value==="string"&&/^(0|[1-9]\d{0,38})$/.test(value),"Use an exact nonnegative whole reward amount.");const amount=BigInt(value);check(amount<=max,"The reward exceeds its asset limit.");return amount;}
function expected(value:Review){
 const pool=ccc.Cell.from(value.pool),protocol=ccc.Cell.from(value.protocol),campaign=ccc.Cell.from(value.campaign),funds=ccc.Cell.from(value.funds),actor=workflowRewardActor(value.actorLock),users=value.users.map(v=>ccc.Cell.from(v)),escrow=value.escrow?ccc.Cell.from(value.escrow):null;
 const facts=workflowRewardContext(pool,protocol,campaign,value.campaignTypeId,actor.hash()),before=facts.state,{index,token,tokenKind,mixed}=workflowTokenSlot(before,protocol,value.tokenKind,campaign);
 if(mixed)check(facts.canPublish&&value.mode==="winners"&&escrow,"Review both funded awards before publishing mixed results.");
 check(facts.access.canEdit&&!before.concluded,"Only a current owner/admin or accepted Edit reviewer may conclude this open reward pool.");
 check(Array.isArray(value.winners)&&value.winners.length<=WORKFLOW_LIMITS.awards&&((value.mode==="winners"&&value.winners.length>0)||(value.mode==="no-winners"&&value.winners.length===0)),"Choose eligible winners, or explicitly conclude without winners.");
 const ids=[...new Set(value.winners.map(w=>w.user))].sort();check(users.length===ids.length,"Each winner requires exactly one current QA profile.");
 const profiles=ids.map((id,i)=>checkedWorkflowWinner(protocol,id,users[i]));
 const awards:Omit<WorkflowAward,"claimed">[]=value.winners.map(w=>{
  const q=facts.campaignData.quests.find(q=>Number(q.quest_id)===w.quest),profile=profiles.find(p=>p.user===w.user);
  check(Number.isInteger(w.quest)&&before.quotas.some(q=>q.quest===w.quest)&&q?.accepted_submission_user_type_ids.some(u=>ccc.hexFrom(u)===w.user)&&profile,"Winners must have accepted submissions and a matching current QA profile.");
  const units=exactUint(w.amountUnits,MAX_U128),external=exactUint(w.mainnetCkbShannons,MAX_U64);
  // Testnet CKB belongs in slot zero. A Mainnet declaration never funds it.
  check(mixed||w.nativeShannons===undefined,"A token-only award cannot include a Testnet CKB payout.");
  const native=mixed?exactUint(w.nativeShannons!,MAX_U64):0n;
  check(Number.isInteger(w.rank)&&w.rank>=0&&w.rank<=3&&(w.rank>0||units>0n||native>0n||external>0n),"A winner needs a valid placement, funded bonus or external organizer prize.");
  if(units>0n||native>0n)workflowRewardActor(ccc.hexFrom(profile.cell.cellOutput.lock.toBytes()));
  return{quest:w.quest,user:w.user,lock:ccc.hexFrom(profile.cell.cellOutput.lock.toBytes()),rank:w.rank,amounts:before.assets.map((_a,i)=>i===0?native:i===index?units:0n),mainnetCkb:external};
 });
 const after=concludeRewardWorkflow(before,awards),data=encodeRewardWorkflow(after),minimum=ccc.CellOutput.from({lock:facts.script,type:facts.script},data).capacity+workflowTotals(before)[0];
 check(pool.cellOutput.capacity>=ccc.CellOutput.from({lock:facts.script,type:facts.script},pool.outputData).capacity,"The reward pool storage is below its minimum.");
 const capacity=minimum>pool.cellOutput.capacity?minimum:pool.cellOutput.capacity,added=capacity-pool.cellOutput.capacity,total=workflowTotals(before)[index],reserved=after.awards.reduce((n,w)=>n+w.amounts[index],0n);
 if(escrow)check(escrow.cellOutput.lock.eq(facts.script)&&escrow.cellOutput.type?.eq(token)&&ccc.bytesFrom(escrow.outputData).length===16&&ccc.numFromBytes(escrow.outputData)===total&&escrow.cellOutput.capacity>=ccc.CellOutput.from({lock:facts.script,type:token},escrow.outputData).capacity,"The exact token escrow or its protected storage changed.");else check(total===0n,"The funded token escrow is missing.");
 check(funds.cellOutput.lock.eq(actor)&&!funds.cellOutput.type&&funds.outputData==="0x","Publishing uses only the publisher's plain fee/storage input.");
 const change=funds.cellOutput.capacity-added-FEE;check(change>=ccc.CellOutput.from({lock:actor},"0x").capacity,"A plain wallet cell must cover result storage, fee and change.");
 const inputs=[pool,...(escrow?[escrow]:[]),funds],walletIndex=escrow?2:1;
 check(new Set(inputs.map(c=>ccc.hexFrom(c.outPoint.toBytes()))).size===inputs.length,"Duplicate result inputs.");
 const deps:ccc.CellDepLike[]=[{outPoint:workflowCodeOutPoint(campaign.cellOutput.type!),depType:"code"},{outPoint:protocol.outPoint,depType:"code"},{outPoint:campaign.outPoint,depType:"code"},{outPoint:workflowTokenOutPoint(value.tokenKind),depType:"code"},...users.map(c=>({outPoint:c.outPoint,depType:"code"as const})),...workflowWalletDeps()];
 check(new Set(deps.map(d=>ccc.hexFrom(ccc.OutPoint.from(d.outPoint).toBytes()))).size===deps.length,"Duplicate result dependencies.");
 const tx=ccc.Transaction.from({cellDeps:deps,inputs:inputs.map(c=>({previousOutput:c.outPoint,since:0})),outputs:[{capacity,lock:facts.script,type:facts.script},...(escrow?[escrow.cellOutput]:[]),{capacity:change,lock:actor}],outputsData:[data,...(escrow?[escrow.outputData]:[]),"0x"],witnesses:inputs.map((_c,i)=>i===walletIndex?ccc.hexFrom(ccc.WitnessArgs.from({lock:ccc.hexFrom(new Uint8Array(85))}).toBytes()):"0x")});
 if(mixed)assertMixedV2Pool(ccc.Cell.from({outPoint:pool.outPoint,cellOutput:tx.outputs[0],outputData:data}),campaign);
 check(inputs.reduce((n,c)=>n+c.cellOutput.capacity,0n)-tx.getOutputsCapacity()===FEE,"The result publication fee is not exact.");
 return{...facts,before,after,index,tokenKind,mixed,profiles,pool,protocol,campaign,funds,actor,users,escrow,inputs,walletIndex,tx,added,total,reserved,unused:total-reserved};
}
export function validateWorkflowQaudtResults(value:Review){
 check(value.profileHash===REWARD_QA_PROFILE&&/^0x[0-9a-f]{64}$/.test(value.campaignTypeId)&&Array.isArray(value.users)&&JSON.stringify(value).length<380_000,"Invalid token result scope or receipt size.");
 const e=expected(value),tx=ccc.Transaction.fromBytes(value.transactionHex);
 check(value.actorLockHash===e.actor.hash()&&value.campaignTitle===e.campaignData.metadata.title&&value.addedStorageShannons===e.added.toString()&&value.reservedUnits===e.reserved.toString()&&value.unusedUnits===e.unused.toString()&&value.feeShannons===FEE.toString(),"The reviewed winner budgets, publisher or storage labels changed.");
 check(tx.hash()===value.transactionHash&&tx.hash()===e.tx.hash()&&ccc.hexFrom(tx.toBytes())===value.transactionHex&&tx.witnesses.length===e.tx.witnesses.length,"Result recipients, allocations, inputs, outputs or dependencies changed.");
 tx.witnesses.forEach((raw,i)=>{if(i!==e.walletIndex)check(raw==="0x","Unexpected result witness.");else{const w=ccc.WitnessArgs.fromBytes(raw);check(w.lock&&ccc.bytesFrom(w.lock).length===85&&(!w.inputType||w.inputType==="0x")&&(!w.outputType||w.outputType==="0x"),"Unexpected publisher signature witness.");}});
 return {...e,tx};
}
export function describeWorkflowQaudtResults(value:Review){const e=validateWorkflowQaudtResults(value);return e.after.awards.map(w=>({quest:w.quest,user:w.user,name:e.profiles.find(p=>p.user===w.user)!.name,rank:w.rank,amountUnits:w.amounts[e.index].toString(),...(e.mixed?{nativeShannons:String(w.amounts[0])}:{}),mainnetCkbShannons:w.mainnetCkb.toString(),address:ccc.Address.from({script:ccc.Script.fromBytes(w.lock),prefix:"ckt"}).toString()}));}
export async function readWorkflowQaudtResults(signer:ccc.Signer,id:string,guard:Guard=()=>true,tokenKind:WorkflowTokenKind="qaudt"){
 const loaded=await readWorkflowQaudt(signer,id,guard,tokenKind);if(loaded.state.concluded)return{...loaded,canPublish:false,candidates:[]};
 const quests=loaded.snapshot.campaignData!.quests.filter(q=>loaded.state.quotas.some(v=>v.quest===Number(q.quest_id))),ids=[...new Set(quests.flatMap(q=>q.accepted_submission_user_type_ids.map(u=>ccc.hexFrom(u))))].sort();check(ids.length<=64,"At most 64 QA winner profiles are supported.");
 const cells=await Promise.all(ids.map(id=>loadWorkflowWinnerUser(signer.client,loaded.snapshot.protocolCell,id,guard)));current(guard);
 const candidates=ids.flatMap((user,i)=>{const cell=cells[i];if(!cell)return[];const p=checkedWorkflowWinner(loaded.snapshot.protocolCell,user,cell);return[{user,name:p.name,lock:ccc.hexFrom(cell.cellOutput.lock.toBytes()),address:ccc.Address.fromScript(cell.cellOutput.lock,signer.client).toString(),quests:quests.filter(q=>q.accepted_submission_user_type_ids.some(v=>ccc.hexFrom(v)===user)).map(q=>Number(q.quest_id))}];});return{...loaded,canPublish:loaded.canConclude,candidates};
}
function noPendingFunding(id:string,actor:ccc.Hex){if(typeof localStorage!=="undefined")check(!workflowQaudtAction.read(id,actor),"Confirm and archive the saved token funding action before publishing results.");}
async function fresh(signer:ccc.Signer,value:Review,guard:Guard){
 noPendingFunding(value.campaignTypeId,value.actorLockHash);const v=validateWorkflowQaudtResults(value),snapshot=await readWorkflowRewardAuthority(signer,value.campaignTypeId,guard);
 check(snapshot.actor.eq(v.actor)&&snapshot.lockHash===value.actorLockHash&&sameWorkflowCell(snapshot.protocolCell,v.protocol)&&sameWorkflowCell(snapshot.campaignCell,v.campaign),"Publisher, Protocol or accepted submissions changed. Review results again.");
 if(v.mixed){
  const tip=await signer.client.getTipHeader();current(guard);
  check(snapshot.capabilities.status==="completed"&&ccc.numFrom(tip.timestamp)>=ccc.numFrom(snapshot.campaignData.ending_time)*1000n,
    "The mixed campaign must finish on Testnet before publishing awards.");
 }
 await checkWorkflowTokenDependency(signer.client,snapshot.protocolCell,value.tokenKind,false,guard);
 const cells=[...v.inputs,...v.users], [lives,known,,loaded]=await Promise.all([Promise.all(cells.map(c=>signer.client.getCellLiveNoCache(c.outPoint,true,true))),signer.client.getTransactionNoCache(value.transactionHash),readConfirmedRewardWorkflowCode(signer.client,guard,v.campaign.cellOutput.type!),readWorkflowQaudt(signer,value.campaignTypeId,guard,value.tokenKind)]);current(guard);
 check(!known&&sameWorkflowCell(loaded.pool,v.pool)&&(v.escrow?loaded.escrow&&sameWorkflowCell(loaded.escrow,v.escrow):!loaded.escrow),"This result is known or the pool/escrow changed. Check the saved receipt.");cells.forEach((c,i)=>check(sameWorkflowCell(lives[i],c),"A reviewed profile, pool or wallet input changed or was spent."));return v.tx;
}
export async function prepareWorkflowQaudtResults(signer:ccc.Signer,id:string,mode:Review["mode"],winners:WorkflowTokenWinner[],guard:Guard=()=>true,tokenKind:WorkflowTokenKind="qaudt"):Promise<WorkflowQaudtResultsPrepared>{
 check(Array.isArray(winners)&&winners.length<=64,"At most 64 winner rows are supported.");const loaded=await readWorkflowQaudt(signer,id,guard,tokenKind);noPendingFunding(id,loaded.actor.hash());
 const ids=[...new Set(winners.map(w=>w.user))].sort(),users=await Promise.all(ids.map(async id=>{const cell=await loadWorkflowWinnerUser(signer.client,loaded.snapshot.protocolCell,id,guard);check(cell,"A selected winner profile is unavailable.");return cell;}));
 let funds:ccc.Cell|undefined,count=0;for await(const cell of signer.client.findCells({script:loaded.actor,scriptType:"lock",scriptSearchMode:"exact",withData:true})){current(guard);if(!cell.cellOutput.type&&cell.outputData==="0x"&&(!funds||cell.cellOutput.capacity>funds.cellOutput.capacity))funds=cell;if(++count>=64)break;}
 check(funds,"A plain publisher storage/fee input is required.");
 const draft={...(tokenKind==="points"?{tokenKind}:{}),schema:"ckboost-workflow-conclude-qaudt-prepared/v1"as const,profileHash:REWARD_QA_PROFILE,campaignTypeId:id,campaignTitle:loaded.snapshot.campaignData!.metadata.title,actorLockHash:loaded.actor.hash(),actorLock:ccc.hexFrom(loaded.actor.toBytes()),mode,winners:winners.map(w=>({...w})),users:users.map(workflowCellJson),addedStorageShannons:"",reservedUnits:"",unusedUnits:"",feeShannons:FEE.toString(),transactionHash:"0x"as ccc.Hex,transactionHex:"0x"as ccc.Hex,protocol:workflowCellJson(loaded.snapshot.protocolCell),campaign:workflowCellJson(loaded.snapshot.campaignCell!),pool:workflowCellJson(loaded.pool),escrow:loaded.escrow?workflowCellJson(loaded.escrow):null,funds:workflowCellJson(funds)};
 const e=expected(draft),p={...draft,addedStorageShannons:e.added.toString(),reservedUnits:e.reserved.toString(),unusedUnits:e.unused.toString(),transactionHash:e.tx.hash(),transactionHex:ccc.hexFrom(e.tx.toBytes())};await fresh(signer,p,guard);return p;
}
const action=createWorkflowSignedAction<WorkflowQaudtResultsPrepared,WorkflowQaudtResultsReceipt>({receiptSchema:"ckboost-workflow-conclude-qaudt-receipt/v1",key:workflowQaudtResultsReceiptKey,label:"Publish token winner results",validate:validateWorkflowQaudtResults,fresh,receipt:(value,transactionHex)=>({...value,schema:"ckboost-workflow-conclude-qaudt-receipt/v1",phase:"signed",transactionHex})});
export const readWorkflowQaudtResultsReceipt=action.read,signWorkflowQaudtResults=action.sign,broadcastWorkflowQaudtResults=action.broadcast;
export async function checkWorkflowQaudtResults(client:ccc.Client,receipt:WorkflowQaudtResultsReceipt,guard:Guard=()=>true,storage?:WorkflowDeploymentStorage){const result=await action.confirmation(client,receipt,guard);if(result.status==="confirmed"&&storage){const saved=action.read(receipt.campaignTypeId,receipt.actorLockHash,storage);if(saved){check(saved.transactionHex===receipt.transactionHex,"The saved result changed; keep it for recovery.");await action.archiveConfirmed(client,receipt,guard,storage);}}return result;}
