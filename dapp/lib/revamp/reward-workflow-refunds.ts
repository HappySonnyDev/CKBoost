import {ccc} from "@ckb-ccc/connector-react";
import {REWARD_QA_PROFILE} from "./reward-qa-scope";
import {reclaimWorkflowUnused,encodeRewardWorkflow,workflowTotals,workflowReserved} from "./reward-workflow-codec";
import {readWorkflowFunding,readWorkflowRewardAuthority,workflowRewardActor,workflowRewardContext} from "./reward-workflow-funding";
import type {WorkflowDeploymentCell,WorkflowDeploymentStorage} from "./reward-workflow-deployment";
import {WORKFLOW_CODE,isMixedV2Campaign,readConfirmedRewardWorkflowCode,sameWorkflowCell,workflowCellJson,workflowCheck as check,workflowCurrent as current,workflowWalletDeps} from "./reward-workflow-code";
import {createWorkflowSignedAction} from "./reward-workflow-signed-action";

const FEE=100_000n,MAX_U64=(1n<<64n)-1n;
type Guard=()=>boolean;
export interface WorkflowRefundPrepared {
  schema:"ckboost-workflow-refund-native-prepared/v1";profileHash:string;campaignTypeId:string;campaignTitle:string;
  actorLockHash:ccc.Hex;actorLock:ccc.Hex;address:string;stateTypeHash:ccc.Hex;sourceOutPoint:ccc.Hex;
  amountShannons:string;feeShannons:string;poolStorageShannons:string;
  transactionHash:ccc.Hex;transactionHex:ccc.Hex;
  protocol:WorkflowDeploymentCell;campaign:WorkflowDeploymentCell;pool:WorkflowDeploymentCell;funds:WorkflowDeploymentCell;
}
export interface WorkflowRefundReceipt extends Omit<WorkflowRefundPrepared,"schema"> {schema:"ckboost-workflow-refund-native-receipt/v1";phase:"signed"|"broadcast-attempted"}
type Review=WorkflowRefundPrepared|WorkflowRefundReceipt;
function nextRefund(pool:ccc.Cell,protocol:ccc.Cell,campaign:ccc.Cell,id:string,actor:ccc.Script){
  const facts=workflowRewardContext(pool,protocol,campaign,id,actor.hash()),before=facts.state;
  check(!isMixedV2Campaign(campaign.cellOutput.type!),"The mixed reward pool must preserve the Points escrow even when empty.");
  check(before.concluded,"Conclude the QA reward pool before returning unused rewards.");
  check(before.owner===actor.hash()&&(facts.access.owner||facts.access.admin),"Only the original campaign owner, with a current Organizer or admin grant, may return unused funds to the same wallet.");
  check(before.quotas.every(q=>q.balances.slice(1).every(n=>n===0n)),"This native-only refund requires token balances to be zero.");
  const next=reclaimWorkflowUnused(before),amount=workflowTotals(before)[0]-workflowTotals(next)[0],storage=pool.cellOutput.capacity-workflowTotals(before)[0],outputData=encodeRewardWorkflow(next);
  check(storage>=ccc.CellOutput.from({lock:facts.script,type:facts.script},pool.outputData).capacity&&ccc.bytesFrom(outputData).length===ccc.bytesFrom(pool.outputData).length,"The protected reward storage changed.");
  const output=ccc.CellOutput.from({capacity:pool.cellOutput.capacity-amount,lock:facts.script,type:facts.script},outputData);
  check(output.capacity-storage===workflowTotals(next)[0]&&amount>0n&&amount<=MAX_U64,"There are no unused native rewards to return.");
  return {...facts,before,next,amount,storage,output,outputData};
}
export function validateWorkflowRefund(value:Review){
  check(value.profileHash===REWARD_QA_PROFILE&&/^0x[0-9a-f]{64}$/.test(value.campaignTypeId)&&typeof value.transactionHex==="string"&&value.transactionHex.length<300_000&&JSON.stringify(value).length<380_000,"Invalid QA refund scope or saved-preview size.");
  const protocol=ccc.Cell.from(value.protocol),campaign=ccc.Cell.from(value.campaign),pool=ccc.Cell.from(value.pool),funds=ccc.Cell.from(value.funds),actor=workflowRewardActor(value.actorLock);
  const expected=nextRefund(pool,protocol,campaign,value.campaignTypeId,actor),tx=ccc.Transaction.fromBytes(value.transactionHex);
  check(value.actorLockHash===actor.hash()&&value.address.startsWith("ckt1")&&value.address.length<=300&&value.stateTypeHash===expected.script.hash()&&value.sourceOutPoint===ccc.hexFrom(pool.outPoint.toBytes())&&value.campaignTitle===expected.campaignData.metadata.title,"The reviewed Organizer, reward pool or campaign identity changed.");
  check(ccc.hexFrom(tx.toBytes())===value.transactionHex&&tx.hash()===value.transactionHash&&tx.version===0n&&tx.headerDeps.length===0&&tx.inputs.length===2&&tx.inputs[0].previousOutput.eq(pool.outPoint)&&tx.inputs[1].previousOutput.eq(funds.outPoint)&&tx.inputs.every(i=>i.since===0n)&&!pool.outPoint.eq(funds.outPoint),"The reviewed reward refund inputs changed.");
  check(funds.cellOutput.lock.eq(actor)&&!funds.cellOutput.type&&funds.outputData==="0x","Returning unused funds may spend only the reward pool and the Organizer owner's plain wallet input.");
  const payout=funds.cellOutput.capacity+expected.amount-FEE;
  check(payout<=MAX_U64&&payout>=ccc.CellOutput.from({lock:actor},"0x").capacity,"The Organizer refund output exceeds capacity bounds.");
  const output=ccc.CellOutput.from({capacity:payout,lock:actor},"0x");
  check(tx.outputs.length===2&&tx.outputsData.length===2&&tx.outputs[0].eq(expected.output)&&tx.outputsData[0]===expected.outputData&&tx.outputs[1].eq(output)&&tx.outputsData[1]==="0x","The refund changed winner records, refund recipient, reserved bonuses, protected storage or wallet payout.");
  const deps:ccc.CellDepLike[]=[{outPoint:WORKFLOW_CODE.codeOutPoint,depType:"code"},{outPoint:protocol.outPoint,depType:"code"},{outPoint:campaign.outPoint,depType:"code"},...workflowWalletDeps()];
  check(tx.cellDeps.length===deps.length&&deps.every((d,i)=>tx.cellDeps[i].outPoint.eq(d.outPoint)&&tx.cellDeps[i].depType===d.depType)&&new Set(deps.map(d=>ccc.hexFrom(ccc.OutPoint.from(d.outPoint).toBytes()))).size===deps.length,"The exact reward refund dependencies changed.");
  check(value.amountShannons===expected.amount.toString()&&value.feeShannons===FEE.toString()&&value.poolStorageShannons===expected.storage.toString()&&pool.cellOutput.capacity+funds.cellOutput.capacity-tx.getOutputsCapacity()===FEE,"The reviewed unused balance, protected storage or exact refund fee changed.");
  return {tx,protocol,campaign,pool,funds,actor,...expected};
}
export function describeWorkflowRefund(value:Review){
  const checked=validateWorkflowRefund(value),reserved=workflowReserved(checked.before);
  return checked.before.quotas.flatMap((q,i)=>{const amount=q.balances[0]-reserved[i][0];return amount>0n?[{quest:q.quest,questTitle:checked.campaignData.quests.find(c=>Number(c.quest_id)===q.quest)?.metadata.title??`Quest ${q.quest}`,amountShannons:amount.toString()}]:[];});
}
export async function readWorkflowRefunds(signer:ccc.Signer,id:string,guard:Guard=()=>true){
  const loaded=await readWorkflowFunding(signer,id,guard),address=await signer.getRecommendedAddressObj();current(guard);
  check(address.script.hash()===loaded.snapshot.lockHash,"The current wallet changed. Refresh unused reward balances.");
  const facts=workflowRewardContext(loaded.pool,loaded.snapshot.protocolCell,loaded.snapshot.campaignCell!,id,address.script.hash()),reserved=workflowReserved(loaded.state),liability=reserved.reduce((n,q)=>n+q[0],0n),unused=loaded.nativeTotal-liability;
  const nativeOnly=!isMixedV2Campaign(loaded.snapshot.campaignCell!.cellOutput.type!)&&loaded.state.quotas.every(q=>q.balances.slice(1).every(n=>n===0n));
  const isOwner=loaded.state.owner===address.script.hash()&&(facts.access.owner||facts.access.admin);
  return {...loaded,address:address.toString(),liability,unused,isOwner,canRefund:loaded.state.concluded&&nativeOnly&&isOwner&&unused>0n};
}
async function fresh(signer:ccc.Signer,value:Review,guard:Guard){
  const reviewed=validateWorkflowRefund(value),snapshot=await readWorkflowRewardAuthority(signer,value.campaignTypeId,guard);
  check(snapshot.actor.eq(reviewed.actor)&&snapshot.lockHash===value.actorLockHash,"Only the reviewed Organizer owner may sign this refund.");
  const address=await ccc.Address.fromString(value.address,signer.client);current(guard);check(address.script.eq(reviewed.actor),"The saved refund address differs from the Organizer owner lock.");
  check(sameWorkflowCell(snapshot.protocolCell,reviewed.protocol)&&sameWorkflowCell(snapshot.campaignCell,reviewed.campaign),"QA protocol or campaign data changed. Refresh the refund review.");
  await readConfirmedRewardWorkflowCode(signer.client,guard);
  const cells=[reviewed.protocol,reviewed.campaign,reviewed.pool,reviewed.funds];
  const [lives,known]=await Promise.all([Promise.all(cells.map(c=>signer.client.getCellLiveNoCache(c.outPoint,true,true))),signer.client.getTransactionNoCache(value.transactionHash)]);current(guard);
  check(!known,"This refund is already known. Check its confirmation.");cells.forEach((c,i)=>check(sameWorkflowCell(lives[i],c),"The reviewed reward pool, protocol, campaign or wallet input changed or was spent. Check the saved refund before continuing."));return reviewed.tx;
}
export async function prepareWorkflowRefund(signer:ccc.Signer,id:string,guard:Guard=()=>true):Promise<WorkflowRefundPrepared>{
  const snapshot=await readWorkflowRewardAuthority(signer,id,guard),loaded=await readWorkflowFunding(signer,id,guard),expected=nextRefund(loaded.pool,snapshot.protocolCell,snapshot.campaignCell,id,snapshot.actor);
  let funds:ccc.Cell|undefined,count=0;const minimum=ccc.CellOutput.from({lock:snapshot.actor},"0x").capacity+FEE;
  for await(const cell of signer.client.findCells({script:snapshot.actor,scriptType:"lock",scriptSearchMode:"exact",withData:true})){
    current(guard);if(!cell.cellOutput.type&&cell.outputData==="0x"&&cell.cellOutput.capacity>=minimum&&cell.cellOutput.capacity+expected.amount-FEE<=MAX_U64){funds=cell;break;}if(++count>=64)break;
  }
  check(funds,"The Organizer wallet needs one plain Testnet CKB cell for wallet change and the 0.001 tCKB network fee.");
  const tx=ccc.Transaction.from({cellDeps:[{outPoint:WORKFLOW_CODE.codeOutPoint,depType:"code"},{outPoint:snapshot.protocolCell.outPoint,depType:"code"},{outPoint:snapshot.campaignCell.outPoint,depType:"code"},...workflowWalletDeps()],inputs:[{previousOutput:loaded.pool.outPoint},{previousOutput:funds.outPoint}],outputs:[expected.output,{capacity:funds.cellOutput.capacity+expected.amount-FEE,lock:snapshot.actor}],outputsData:[expected.outputData,"0x"],witnesses:["0x",ccc.hexFrom(ccc.WitnessArgs.from({lock:ccc.hexFrom(new Uint8Array(85))}).toBytes())]});
  const value:WorkflowRefundPrepared={schema:"ckboost-workflow-refund-native-prepared/v1",profileHash:REWARD_QA_PROFILE,campaignTypeId:id,campaignTitle:expected.campaignData.metadata.title,actorLockHash:snapshot.actor.hash(),actorLock:ccc.hexFrom(snapshot.actor.toBytes()),address:snapshot.address,stateTypeHash:expected.script.hash(),sourceOutPoint:ccc.hexFrom(loaded.pool.outPoint.toBytes()),amountShannons:expected.amount.toString(),feeShannons:FEE.toString(),poolStorageShannons:expected.storage.toString(),transactionHash:tx.hash(),transactionHex:ccc.hexFrom(tx.toBytes()),protocol:workflowCellJson(snapshot.protocolCell),campaign:workflowCellJson(snapshot.campaignCell),pool:workflowCellJson(loaded.pool),funds:workflowCellJson(funds)};
  check(JSON.stringify(value).length<350_000,"The reward refund preview is too large to save safely.");await fresh(signer,value,guard);return value;
}
export const workflowRefundReceiptKey=(id:string,actor:ccc.Hex,source:ccc.Hex)=>`ckboost:reward-workflow:refund-native:${REWARD_QA_PROFILE}:${id}:${actor}:${source}`;
const actions=new Map<ccc.Hex,ReturnType<typeof createAction>>();
function createAction(source:ccc.Hex){
  check(/^0x[0-9a-f]{72}$/.test(source),"Invalid reward pool source output.");
  return createWorkflowSignedAction<WorkflowRefundPrepared,WorkflowRefundReceipt>({receiptSchema:"ckboost-workflow-refund-native-receipt/v1",key:(id,actor)=>workflowRefundReceiptKey(id,actor,source),label:"Return unused QA quest CKB rewards",validate:value=>{check(value.sourceOutPoint===source,"The refund receipt belongs to a different reward pool version.");return validateWorkflowRefund(value);},fresh,receipt:(value,transactionHex)=>({...value,schema:"ckboost-workflow-refund-native-receipt/v1",phase:"signed",transactionHex})});
}
function action(source:ccc.Hex){let value=actions.get(source);if(!value){value=createAction(source);actions.set(source,value);}return value;}
const latestKey=(id:string,actor:ccc.Hex)=>`ckboost:reward-workflow:refund-native-latest:${REWARD_QA_PROFILE}:${id}:${actor}`;
export function readLatestWorkflowRefundReceipt(id:string,actor:ccc.Hex,storage:WorkflowDeploymentStorage=localStorage){const source=storage.getItem(latestKey(id,actor));return source?action(source as ccc.Hex).read(id,actor,storage):null;}
export async function signWorkflowRefund(signer:ccc.Signer,value:WorkflowRefundPrepared,guard:Guard=()=>true,storage:WorkflowDeploymentStorage=localStorage,onWalletRequest?:()=>void){
  validateWorkflowRefund(value);current(guard);check(!readLatestWorkflowRefundReceipt(value.campaignTypeId,value.actorLockHash,storage),"A reward refund is already saved. Check its confirmation first.");
  const key=latestKey(value.campaignTypeId,value.actorLockHash);storage.setItem(key,value.sourceOutPoint);check(storage.getItem(key)===value.sourceOutPoint,"The refund recovery index could not be saved. Nothing was signed.");return action(value.sourceOutPoint).sign(signer,value,guard,storage,onWalletRequest);
}
export const broadcastWorkflowRefund=(signer:ccc.Signer,id:string,actor:ccc.Hex,source:ccc.Hex,guard?:Guard,storage?:WorkflowDeploymentStorage)=>action(source).broadcast(signer,id,actor,guard,storage);
export async function checkWorkflowRefund(client:ccc.Client,receipt:WorkflowRefundReceipt,guard:Guard=()=>true,storage?:WorkflowDeploymentStorage){
  const result=await action(receipt.sourceOutPoint).confirmation(client,receipt,guard);current(guard);
  if(result.status==="confirmed"&&storage){const key=latestKey(receipt.campaignTypeId,receipt.actorLockHash);if(storage.getItem(key)===receipt.sourceOutPoint)storage.removeItem(key);}return result;
}
