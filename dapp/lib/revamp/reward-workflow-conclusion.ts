import {ccc} from "@ckb-ccc/connector-react";
import {ConnectedTypeID,ProtocolData,UserData} from "ssri-ckboost/types";
import {getLatestDisplayName} from "@/lib/profile/profile-data";
import {REWARD_QA_PROFILE,REWARD_QA_PROTOCOL} from "./reward-qa-scope";
import {concludeRewardWorkflow,encodeRewardWorkflow,workflowTotals,WORKFLOW_LIMITS,type WorkflowAward} from "./reward-workflow-codec";
import {readWorkflowFunding,readWorkflowRewardAuthority,workflowRewardActor,workflowRewardContext} from "./reward-workflow-funding";
import type {WorkflowDeploymentCell} from "./reward-workflow-deployment";
import {isMixedV2Campaign,isReviewerV2Campaign,workflowCodeOutPoint,readConfirmedRewardWorkflowCode,sameWorkflowCell,workflowCellJson,workflowCheck as check,workflowCurrent as current,workflowWalletDeps} from "./reward-workflow-code";
import {createWorkflowSignedAction} from "./reward-workflow-signed-action";

const FEE=100_000n,MAX_U64=(1n<<64n)-1n;
type Guard=()=>boolean;
export interface WorkflowNativeWinner {
  quest:number;user:ccc.Hex;rank:number;amountShannons:string;
  // An organizer's separate payout declaration, never an output or a reservation.
  // Older receipts do not contain this field.
  mainnetCkbShannons?:string;
}
export interface WorkflowConclusionPrepared {
  schema:"ckboost-workflow-conclude-native-prepared/v1";profileHash:string;campaignTypeId:string;campaignTitle:string;
  actorLockHash:ccc.Hex;actorLock:ccc.Hex;address:string;stateTypeHash:ccc.Hex;
  mode:"winners"|"no-winners";winners:WorkflowNativeWinner[];users:WorkflowDeploymentCell[];
  addedStorageShannons:string;reservedShannons:string;unusedShannons:string;feeShannons:string;
  transactionHash:ccc.Hex;transactionHex:ccc.Hex;
  protocol:WorkflowDeploymentCell;campaign:WorkflowDeploymentCell;pool:WorkflowDeploymentCell;funds:WorkflowDeploymentCell;
}
export interface WorkflowConclusionReceipt extends Omit<WorkflowConclusionPrepared,"schema"> {schema:"ckboost-workflow-conclude-native-receipt/v1";phase:"signed"|"broadcast-attempted"}
type Review=WorkflowConclusionPrepared|WorkflowConclusionReceipt;
function userScript(protocol:ccc.Cell,user:ccc.Hex){
  check(/^0x[0-9a-f]{64}$/.test(user)&&user!==`0x${"00".repeat(32)}`,"Choose a complete QA user identity.");
  const code=ProtocolData.decode(protocol.outputData).protocol_config.script_code_hashes.ckb_boost_user_type_code_hash;
  return ccc.Script.from({codeHash:code,hashType:"type",args:ccc.hexFrom(ConnectedTypeID.encode({type_id:user,connected_key:REWARD_QA_PROTOCOL}))});
}
function checkedUser(protocol:ccc.Cell,user:ccc.Hex,cell:ccc.Cell){
  check(cell.cellOutput.type?.eq(userScript(protocol,user)),"A winner profile belongs to a different user or QA namespace.");
  check(ccc.bytesFrom(cell.outputData).length<=WORKFLOW_LIMITS.bytes,"A winner profile exceeds the QA contract's dependency data limit.");
  const data=UserData.decode(cell.outputData);check(ccc.hexFrom(UserData.encode(data))===cell.outputData,"The winner profile encoding is not canonical.");
  return {user,cell,name:(getLatestDisplayName(data.profile_data)??`${user.slice(0,10)}…${user.slice(-6)}`).slice(0,160)};
}
async function loadUser(client:ccc.Client,protocol:ccc.Cell,user:ccc.Hex,guard:Guard){
  const script=userScript(protocol,user);let found:ccc.Cell|undefined;
  for await(const cell of client.findCells({script,scriptType:"type",scriptSearchMode:"exact",withData:true})){
    current(guard);check(!found,"Multiple live profiles claim this QA user identity.");
    const live=await client.getCellLiveNoCache(cell.outPoint,true,true);current(guard);
    check(sameWorkflowCell(live,cell),"A winner profile index is stale. Refresh the results preview.");checkedUser(protocol,user,live!);found=live;
  }
  current(guard);return found;
}
function nextConclusion(pool:ccc.Cell,protocol:ccc.Cell,campaign:ccc.Cell,id:string,actor:ccc.Script,mode:Review["mode"],winners:WorkflowNativeWinner[],users:ccc.Cell[]){
  const facts=workflowRewardContext(pool,protocol,campaign,id,actor.hash()),before=facts.state;
  check(!isMixedV2Campaign(campaign.cellOutput.type!), "Review both CKB and Points together for this campaign.");
  check(facts.access.canEdit,"Only a current QA admin, authorized Organizer owner or accepted Edit reviewer may publish results. View permission is read only.");
  check(!before.concluded,"This reward pool already has published results.");
  if(isReviewerV2Campaign(campaign.cellOutput.type!)){
    check(mode==="no-winners"&&facts.canPublish,
      "Only the accepted QA Edit reviewer can conclude the reviewed empty campaign without winners.");
  }
  check(before.quotas.every(q=>q.balances.slice(1).every(n=>n===0n)),"This native-only result step requires token balances to be zero.");
  check(Array.isArray(winners)&&winners.length<=WORKFLOW_LIMITS.awards&&((mode==="winners"&&winners.length>0)||(mode==="no-winners"&&winners.length===0)),"Select winners, or explicitly choose to conclude without winners.");
  const ids=[...new Set(winners.map(w=>w.user))].sort();check(users.length===ids.length,"Each selected winner needs exactly one current QA profile.");
  const profiles=ids.map((user,i)=>checkedUser(protocol,user,users[i]));
  const awards:Omit<WorkflowAward,"claimed">[]=winners.map(w=>{
    const quest=facts.campaignData.quests.find(q=>Number(q.quest_id)===w.quest),profile=profiles.find(p=>p.user===w.user);
    check(Number.isInteger(w.quest)&&before.quotas.some(q=>q.quest===w.quest)&&quest?.accepted_submission_user_type_ids.some(user=>ccc.hexFrom(user)===w.user)&&profile,"A selected winner must have an accepted submission for that current QA quest.");
    check(Number.isInteger(w.rank)&&w.rank>=0&&w.rank<=3&&/^(0|[1-9]\d{0,19})$/.test(w.amountShannons),"Choose a valid placement and exact native bonus amount.");
    const external=w.mainnetCkbShannons===undefined?"0":w.mainnetCkbShannons;
    check(typeof external==="string"&&/^(0|[1-9]\d{0,19})$/.test(external)&&BigInt(external)<=MAX_U64,"Invalid external CKB declaration.");
    const amount=BigInt(w.amountShannons);check(amount<=MAX_U64&&(w.rank>0||amount>0n||BigInt(external)>0n),"A winner needs a placement, a funded bonus or a separate organizer award.");
    if(amount>0n)workflowRewardActor(ccc.hexFrom(profile.cell.cellOutput.lock.toBytes()));
    return {quest:w.quest,user:w.user,lock:ccc.hexFrom(profile.cell.cellOutput.lock.toBytes()),rank:w.rank,amounts:before.assets.map((_a,i)=>i===0?amount:0n),mainnetCkb:BigInt(external)};
  });
  const next=concludeRewardWorkflow(before,awards),outputData=encodeRewardWorkflow(next),native=workflowTotals(before)[0],base=pool.cellOutput.capacity-native;
  check(base>=ccc.CellOutput.from({lock:facts.script,type:facts.script},pool.outputData).capacity,"The protected pool storage is invalid.");
  const minimum=ccc.CellOutput.from({lock:facts.script,type:facts.script},outputData).capacity,storage=base>minimum?base:minimum;
  check(storage+native<=MAX_U64,"The result records exceed the native capacity limit.");
  const output=ccc.CellOutput.from({capacity:storage+native,lock:facts.script,type:facts.script},outputData),reserved=awards.reduce((n,w)=>n+w.amounts[0],0n);
  return {...facts,before,next,profiles,outputData,output,added:storage-base,reserved,unused:native-reserved};
}
export function validateWorkflowConclusion(value:Review){
  check(value.profileHash===REWARD_QA_PROFILE&&/^0x[0-9a-f]{64}$/.test(value.campaignTypeId)&&typeof value.transactionHex==="string"&&value.transactionHex.length<300_000&&JSON.stringify(value).length<380_000,"Invalid QA result scope or saved-preview size.");
  const protocol=ccc.Cell.from(value.protocol),campaign=ccc.Cell.from(value.campaign),pool=ccc.Cell.from(value.pool),funds=ccc.Cell.from(value.funds),users=value.users.map(c=>ccc.Cell.from(c)),actor=workflowRewardActor(value.actorLock);
  const expected=nextConclusion(pool,protocol,campaign,value.campaignTypeId,actor,value.mode,value.winners,users),tx=ccc.Transaction.fromBytes(value.transactionHex);
  check(value.actorLockHash===actor.hash()&&value.address.startsWith("ckt1")&&value.address.length<=300&&value.stateTypeHash===expected.script.hash()&&value.campaignTitle===expected.campaignData.metadata.title,"The reviewed publishing wallet or reward pool identity changed.");
  check(ccc.hexFrom(tx.toBytes())===value.transactionHex&&tx.hash()===value.transactionHash&&tx.version===0n&&tx.headerDeps.length===0&&tx.inputs.length===2&&tx.inputs[0].previousOutput.eq(pool.outPoint)&&tx.inputs[1].previousOutput.eq(funds.outPoint)&&tx.inputs.every(i=>i.since===0n)&&!pool.outPoint.eq(funds.outPoint),"The result publication inputs changed.");
  check(funds.cellOutput.lock.eq(actor)&&!funds.cellOutput.type&&funds.outputData==="0x","Publishing may spend only the current pool and this wallet’s plain storage/fee input.");
  const change=ccc.CellOutput.from({capacity:funds.cellOutput.capacity-expected.added-FEE,lock:actor},"0x");
  check(change.capacity>=ccc.CellOutput.from({lock:actor},"0x").capacity&&tx.outputs.length===2&&tx.outputsData.length===2&&tx.outputs[0].eq(expected.output)&&tx.outputsData[0]===expected.outputData&&tx.outputs[1].eq(change)&&tx.outputsData[1]==="0x","Publication changed the selected winners, recipients, budgets, reviewers or wallet change.");
  const deps:ccc.CellDepLike[]=[{outPoint:workflowCodeOutPoint(campaign.cellOutput.type!),depType:"code"},{outPoint:protocol.outPoint,depType:"code"},{outPoint:campaign.outPoint,depType:"code"},...users.map(c=>({outPoint:c.outPoint,depType:"code"as const})),...workflowWalletDeps()];
  check(tx.cellDeps.length===deps.length&&deps.every((d,i)=>tx.cellDeps[i].outPoint.eq(d.outPoint)&&tx.cellDeps[i].depType===d.depType)&&new Set(deps.map(d=>ccc.hexFrom(ccc.OutPoint.from(d.outPoint).toBytes()))).size===deps.length,"The exact result/profile dependencies changed or contain duplicates.");
  check(value.addedStorageShannons===expected.added.toString()&&value.reservedShannons===expected.reserved.toString()&&value.unusedShannons===expected.unused.toString()&&value.feeShannons===FEE.toString()&&pool.cellOutput.capacity+funds.cellOutput.capacity-tx.getOutputsCapacity()===FEE,"The reviewed result storage, reserved bonuses or exact fee changed.");
  return {tx,protocol,campaign,pool,funds,users,actor,...expected};
}
export function describeWorkflowConclusion(value:Review){
  const checked=validateWorkflowConclusion(value);
  return checked.next.awards.map(w=>({quest:w.quest,questTitle:checked.campaignData.quests.find(q=>Number(q.quest_id)===w.quest)!.metadata.title,user:w.user,name:checked.profiles.find(p=>p.user===w.user)!.name,rank:w.rank,amountShannons:w.amounts[0].toString(),mainnetCkbShannons:w.mainnetCkb.toString(),address:ccc.Address.from({script:ccc.Script.fromBytes(w.lock),prefix:"ckt"}).toString()}));
}
export async function readWorkflowConclusion(signer:ccc.Signer,id:string,guard:Guard=()=>true){
  const loaded=await readWorkflowFunding(signer,id,guard);if(loaded.state.concluded)return {...loaded,canPublish:false,candidates:[]};
  const quests=loaded.snapshot.campaignData!.quests.filter(q=>loaded.state.quotas.some(quota=>quota.quest===Number(q.quest_id))),ids=[...new Set(quests.flatMap(q=>q.accepted_submission_user_type_ids.map(user=>ccc.hexFrom(user))))].sort();
  check(ids.length<=WORKFLOW_LIMITS.awards,"This QA screen supports at most 64 current candidate profiles.");
  const cells=await Promise.all(ids.map(id=>loadUser(signer.client,loaded.snapshot.protocolCell,id,guard)));current(guard);
  const candidates=ids.flatMap((user,i)=>{const cell=cells[i];if(!cell)return[];const profile=checkedUser(loaded.snapshot.protocolCell,user,cell);return [{user,name:profile.name,lock:ccc.hexFrom(cell.cellOutput.lock.toBytes()),address:ccc.Address.fromScript(cell.cellOutput.lock,signer.client).toString(),quests:quests.filter(q=>q.accepted_submission_user_type_ids.some(h=>ccc.hexFrom(h)===user)).map(q=>Number(q.quest_id))}];});
  return {...loaded,candidates};
}
async function fresh(signer:ccc.Signer,value:Review,guard:Guard){
  const reviewed=validateWorkflowConclusion(value),snapshot=await readWorkflowRewardAuthority(signer,value.campaignTypeId,guard);
  check(snapshot.actor.eq(reviewed.actor)&&snapshot.lockHash===value.actorLockHash,"Only the reviewed publishing wallet may sign these results.");
  const address=await ccc.Address.fromString(value.address,signer.client);current(guard);check(address.script.eq(reviewed.actor),"The saved publisher address differs from its wallet lock.");
  check(sameWorkflowCell(snapshot.protocolCell,reviewed.protocol)&&sameWorkflowCell(snapshot.campaignCell,reviewed.campaign),"QA permissions, accepted submissions or campaign details changed. Refresh the results review.");
  const type=reviewed.campaign.cellOutput.type!;
  if(isReviewerV2Campaign(type)){
    const latest=await readWorkflowConclusion(signer,value.campaignTypeId,guard);
    check(latest.canPublish&&sameWorkflowCell(latest.pool,reviewed.pool)&&
      sameWorkflowCell(latest.snapshot.campaignCell,reviewed.campaign)&&sameWorkflowCell(latest.snapshot.protocolCell,reviewed.protocol),
      "The reviewer campaign, access or empty pool changed. Refresh the review.");
  }
  await readConfirmedRewardWorkflowCode(signer.client,guard,type);
  const cells=[reviewed.protocol,reviewed.campaign,reviewed.pool,reviewed.funds,...reviewed.users];
  const [lives,known]=await Promise.all([Promise.all(cells.map(c=>signer.client.getCellLiveNoCache(c.outPoint,true,true))),signer.client.getTransactionNoCache(value.transactionHash)]);current(guard);
  check(!known,"This result transaction is already known. Check its confirmation.");cells.forEach((c,i)=>check(sameWorkflowCell(lives[i],c),"The reviewed pool, permissions, winner profile or storage input changed or was spent. Refresh or check the saved transaction."));return reviewed.tx;
}
export async function prepareWorkflowConclusion(signer:ccc.Signer,id:string,mode:Review["mode"],winners:WorkflowNativeWinner[],guard:Guard=()=>true):Promise<WorkflowConclusionPrepared>{
  check(Array.isArray(winners)&&winners.length<=WORKFLOW_LIMITS.awards&&((mode==="winners"&&winners.length>0)||(mode==="no-winners"&&winners.length===0)),"Select winners, or explicitly choose to conclude without winners.");
  const snapshot=await readWorkflowRewardAuthority(signer,id,guard),loaded=await readWorkflowFunding(signer,id,guard),ids=[...new Set(winners.map(w=>w.user))].sort();
  const type=snapshot.campaignCell.cellOutput.type!;
  check(!isReviewerV2Campaign(type)||mode==="no-winners","This QA reviewer campaign can only conclude without winners.");
  check(winners.length<=WORKFLOW_LIMITS.awards,"A QA conclusion supports at most 64 winners.");
  const users=await Promise.all(ids.map(async id=>{const cell=await loadUser(signer.client,snapshot.protocolCell,id,guard);check(cell,"A selected winner profile is unavailable. Refresh the candidates.");return cell;}));
  const selected=winners.map(w=>({...w})),expected=nextConclusion(loaded.pool,snapshot.protocolCell,snapshot.campaignCell,id,snapshot.actor,mode,selected,users);
  let funds:ccc.Cell|undefined,count=0;const minimum=expected.added+FEE+ccc.CellOutput.from({lock:snapshot.actor},"0x").capacity;
  for await(const cell of signer.client.findCells({script:snapshot.actor,scriptType:"lock",scriptSearchMode:"exact",withData:true})){current(guard);if(!cell.cellOutput.type&&cell.outputData==="0x"&&cell.cellOutput.capacity>=minimum){funds=cell;break;}if(++count>=64)break;}
  check(funds,"The publishing wallet needs one plain Testnet CKB cell for result storage, the network fee and wallet change.");
  const tx=ccc.Transaction.from({cellDeps:[{outPoint:workflowCodeOutPoint(type),depType:"code"},{outPoint:snapshot.protocolCell.outPoint,depType:"code"},{outPoint:snapshot.campaignCell.outPoint,depType:"code"},...users.map(c=>({outPoint:c.outPoint,depType:"code"as const})),...workflowWalletDeps()],inputs:[{previousOutput:loaded.pool.outPoint},{previousOutput:funds.outPoint}],outputs:[expected.output,{capacity:funds.cellOutput.capacity-expected.added-FEE,lock:snapshot.actor}],outputsData:[expected.outputData,"0x"],witnesses:["0x",ccc.hexFrom(ccc.WitnessArgs.from({lock:ccc.hexFrom(new Uint8Array(85))}).toBytes())]});
  const value:WorkflowConclusionPrepared={schema:"ckboost-workflow-conclude-native-prepared/v1",profileHash:REWARD_QA_PROFILE,campaignTypeId:id,campaignTitle:expected.campaignData.metadata.title,actorLockHash:snapshot.actor.hash(),actorLock:ccc.hexFrom(snapshot.actor.toBytes()),address:snapshot.address,stateTypeHash:expected.script.hash(),mode,winners:selected,users:users.map(workflowCellJson),addedStorageShannons:expected.added.toString(),reservedShannons:expected.reserved.toString(),unusedShannons:expected.unused.toString(),feeShannons:FEE.toString(),transactionHash:tx.hash(),transactionHex:ccc.hexFrom(tx.toBytes()),protocol:workflowCellJson(snapshot.protocolCell),campaign:workflowCellJson(snapshot.campaignCell),pool:workflowCellJson(loaded.pool),funds:workflowCellJson(funds)};
  check(JSON.stringify(value).length<350_000,"The selected profile/result preview is too large to save safely. Select fewer winners.");await fresh(signer,value,guard);return value;
}
export const workflowConclusionReceiptKey=(id:string,actor:ccc.Hex)=>`ckboost:reward-workflow:conclude-native:${REWARD_QA_PROFILE}:${id}:${actor}`;
const action=createWorkflowSignedAction<WorkflowConclusionPrepared,WorkflowConclusionReceipt>({receiptSchema:"ckboost-workflow-conclude-native-receipt/v1",key:workflowConclusionReceiptKey,label:"Publish QA reward results",validate:validateWorkflowConclusion,fresh,receipt:(value,transactionHex)=>({...value,schema:"ckboost-workflow-conclude-native-receipt/v1",phase:"signed",transactionHex})});
export const readWorkflowConclusionReceipt=action.read;
export const signWorkflowConclusion=action.sign;
export const broadcastWorkflowConclusion=action.broadcast;
export const checkWorkflowConclusion=action.confirmation;
// Reuse the same profile/QA namespace checks for token result publication.
export {loadUser as loadWorkflowWinnerUser,checkedUser as checkedWorkflowWinner};
