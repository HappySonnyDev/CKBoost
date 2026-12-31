import {ccc} from "@ckb-ccc/connector-react";
import {REWARD_QA_PROFILE} from "./reward-qa-scope";
import {claimWorkflowAwards,encodeRewardWorkflow,workflowTotals} from "./reward-workflow-codec";
import {readWorkflowFunding,readWorkflowRewardAuthority,workflowRewardActor,workflowRewardContext} from "./reward-workflow-funding";
import type {WorkflowDeploymentCell,WorkflowDeploymentStorage} from "./reward-workflow-deployment";
import {WORKFLOW_CODE,isMixedV2Campaign,readConfirmedRewardWorkflowCode,sameWorkflowCell,workflowCellJson,workflowCheck as check,workflowCurrent as current,workflowWalletDeps} from "./reward-workflow-code";
import {createWorkflowSignedAction} from "./reward-workflow-signed-action";

const FEE=100_000n,MAX_U64=(1n<<64n)-1n;
type Guard=()=>boolean;
export interface WorkflowClaimPrepared {
  schema:"ckboost-workflow-claim-native-prepared/v1";profileHash:string;campaignTypeId:string;campaignTitle:string;
  actorLockHash:ccc.Hex;actorLock:ccc.Hex;address:string;stateTypeHash:ccc.Hex;sourceOutPoint:ccc.Hex;
  amountShannons:string;feeShannons:string;poolStorageShannons:string;
  transactionHash:ccc.Hex;transactionHex:ccc.Hex;
  protocol:WorkflowDeploymentCell;campaign:WorkflowDeploymentCell;pool:WorkflowDeploymentCell;funds:WorkflowDeploymentCell;
}
export interface WorkflowClaimReceipt extends Omit<WorkflowClaimPrepared,"schema"> {schema:"ckboost-workflow-claim-native-receipt/v1";phase:"signed"|"broadcast-attempted"}
type Review=WorkflowClaimPrepared|WorkflowClaimReceipt;
function nextClaim(pool:ccc.Cell,protocol:ccc.Cell,campaign:ccc.Cell,id:string,actor:ccc.Script){
  const facts=workflowRewardContext(pool,protocol,campaign,id,actor.hash()),before=facts.state;
  check(!isMixedV2Campaign(campaign.cellOutput.type!),"The mixed reward pool must preserve the Points escrow even when empty.");
  check(before.concluded,"Publish and confirm the QA reward results before claiming.");
  check(before.quotas.every(q=>q.balances.slice(1).every(n=>n===0n)),"This native-only claim requires token balances to be zero.");
  // The frozen winner lock controls claims. Current profile edits or reviewer
  // permissions cannot redirect a prize or authorize another wallet to claim it.
  const next=claimWorkflowAwards(before,actor.hash()),awards=before.awards.filter((a,i)=>!a.claimed&&next.awards[i].claimed);
  check(awards.every(a=>a.lock===ccc.hexFrom(actor.toBytes())&&a.amounts[0]>0n&&a.amounts.slice(1).every(n=>n===0n)),"Only this wallet's fixed native winner bonuses may be claimed.");
  const amount=awards.reduce((total,a)=>total+a.amounts[0],0n),native=workflowTotals(before)[0],storage=pool.cellOutput.capacity-native,outputData=encodeRewardWorkflow(next);
  check(storage>=ccc.CellOutput.from({lock:facts.script,type:facts.script},pool.outputData).capacity&&ccc.bytesFrom(outputData).length===ccc.bytesFrom(pool.outputData).length,"The protected reward storage changed.");
  const output=ccc.CellOutput.from({capacity:pool.cellOutput.capacity-amount,lock:facts.script,type:facts.script},outputData);
  check(output.capacity-storage===workflowTotals(next)[0]&&amount>0n&&amount<=MAX_U64,"The claim payout or remaining reward balance is invalid.");
  return {...facts,before,next,awards,amount,storage,output,outputData};
}
export function validateWorkflowClaim(value:Review){
  check(value.profileHash===REWARD_QA_PROFILE&&/^0x[0-9a-f]{64}$/.test(value.campaignTypeId)&&typeof value.transactionHex==="string"&&value.transactionHex.length<300_000&&JSON.stringify(value).length<380_000,"Invalid QA claim scope or saved-preview size.");
  const protocol=ccc.Cell.from(value.protocol),campaign=ccc.Cell.from(value.campaign),pool=ccc.Cell.from(value.pool),funds=ccc.Cell.from(value.funds),actor=workflowRewardActor(value.actorLock);
  const expected=nextClaim(pool,protocol,campaign,value.campaignTypeId,actor),tx=ccc.Transaction.fromBytes(value.transactionHex);
  check(value.actorLockHash===actor.hash()&&value.address.startsWith("ckt1")&&value.address.length<=300&&value.stateTypeHash===expected.script.hash()&&value.sourceOutPoint===ccc.hexFrom(pool.outPoint.toBytes())&&value.campaignTitle===expected.campaignData.metadata.title,"The reviewed claimant, reward pool or campaign identity changed.");
  check(ccc.hexFrom(tx.toBytes())===value.transactionHex&&tx.hash()===value.transactionHash&&tx.version===0n&&tx.headerDeps.length===0&&tx.inputs.length===2&&tx.inputs[0].previousOutput.eq(pool.outPoint)&&tx.inputs[1].previousOutput.eq(funds.outPoint)&&tx.inputs.every(i=>i.since===0n)&&!pool.outPoint.eq(funds.outPoint),"The reviewed reward claim inputs changed.");
  check(funds.cellOutput.lock.eq(actor)&&!funds.cellOutput.type&&funds.outputData==="0x","Claiming may spend only the reward pool and this winner's plain wallet input.");
  const payout=funds.cellOutput.capacity+expected.amount-FEE;
  check(payout<=MAX_U64&&payout>=ccc.CellOutput.from({lock:actor},"0x").capacity,"The winner wallet payout exceeds capacity bounds.");
  const output=ccc.CellOutput.from({capacity:payout,lock:actor},"0x");
  check(tx.outputs.length===2&&tx.outputsData.length===2&&tx.outputs[0].eq(expected.output)&&tx.outputsData[0]===expected.outputData&&tx.outputs[1].eq(output)&&tx.outputsData[1]==="0x","The claim changed winner records, recipient, other rewards, protected storage or wallet payout.");
  const deps:ccc.CellDepLike[]=[{outPoint:WORKFLOW_CODE.codeOutPoint,depType:"code"},{outPoint:protocol.outPoint,depType:"code"},{outPoint:campaign.outPoint,depType:"code"},...workflowWalletDeps()];
  check(tx.cellDeps.length===deps.length&&deps.every((d,i)=>tx.cellDeps[i].outPoint.eq(d.outPoint)&&tx.cellDeps[i].depType===d.depType)&&new Set(deps.map(d=>ccc.hexFrom(ccc.OutPoint.from(d.outPoint).toBytes()))).size===deps.length,"The exact reward claim dependencies changed.");
  check(value.amountShannons===expected.amount.toString()&&value.feeShannons===FEE.toString()&&value.poolStorageShannons===expected.storage.toString()&&pool.cellOutput.capacity+funds.cellOutput.capacity-tx.getOutputsCapacity()===FEE,"The reviewed bonus, protected storage or exact claim fee changed.");
  return {tx,protocol,campaign,pool,funds,actor,...expected};
}
export function describeWorkflowClaim(value:Review){
  const checked=validateWorkflowClaim(value);
  return checked.awards.map(a=>({quest:a.quest,questTitle:checked.campaignData.quests.find(q=>Number(q.quest_id)===a.quest)?.metadata.title??`Quest ${a.quest}`,user:a.user,rank:a.rank,amountShannons:a.amounts[0].toString()}));
}
export async function readWorkflowClaims(signer:ccc.Signer,id:string,guard:Guard=()=>true){
  const loaded=await readWorkflowFunding(signer,id,guard),address=await signer.getRecommendedAddressObj();current(guard);
  check(address.script.hash()===loaded.snapshot.lockHash,"The current winner wallet changed. Refresh reward claims.");
  const own=loaded.state.awards.filter(a=>ccc.Script.fromBytes(a.lock).eq(address.script));
  const nativeOnly=!isMixedV2Campaign(loaded.snapshot.campaignCell!.cellOutput.type!)&&loaded.state.quotas.every(q=>q.balances.slice(1).every(n=>n===0n));
  const available=own.filter(a=>!a.claimed&&a.amounts[0]>0n&&a.amounts.slice(1).every(n=>n===0n));
  return {...loaded,address:address.toString(),own,available,amount:available.slice(0,16).reduce((total,a)=>total+a.amounts[0],0n),canClaim:loaded.state.concluded&&nativeOnly&&available.length>0};
}
async function fresh(signer:ccc.Signer,value:Review,guard:Guard){
  const reviewed=validateWorkflowClaim(value),snapshot=await readWorkflowRewardAuthority(signer,value.campaignTypeId,guard);
  check(snapshot.actor.eq(reviewed.actor)&&snapshot.lockHash===value.actorLockHash,"Only the frozen winner wallet may sign this claim.");
  const address=await ccc.Address.fromString(value.address,signer.client);current(guard);check(address.script.eq(reviewed.actor),"The saved claim address differs from the fixed winner lock.");
  check(sameWorkflowCell(snapshot.protocolCell,reviewed.protocol)&&sameWorkflowCell(snapshot.campaignCell,reviewed.campaign),"QA protocol or campaign data changed. Refresh the claim review.");
  await readConfirmedRewardWorkflowCode(signer.client,guard);
  const cells=[reviewed.protocol,reviewed.campaign,reviewed.pool,reviewed.funds];
  const [lives,known]=await Promise.all([Promise.all(cells.map(c=>signer.client.getCellLiveNoCache(c.outPoint,true,true))),signer.client.getTransactionNoCache(value.transactionHash)]);current(guard);
  check(!known,"This claim is already known. Check its confirmation.");cells.forEach((c,i)=>check(sameWorkflowCell(lives[i],c),"The reviewed reward pool, protocol, campaign or wallet input changed or was spent. Check the saved claim before continuing."));return reviewed.tx;
}
export async function prepareWorkflowClaim(signer:ccc.Signer,id:string,guard:Guard=()=>true):Promise<WorkflowClaimPrepared>{
  const snapshot=await readWorkflowRewardAuthority(signer,id,guard),loaded=await readWorkflowFunding(signer,id,guard),expected=nextClaim(loaded.pool,snapshot.protocolCell,snapshot.campaignCell,id,snapshot.actor);
  let funds:ccc.Cell|undefined,count=0;const minimum=ccc.CellOutput.from({lock:snapshot.actor},"0x").capacity+FEE;
  for await(const cell of signer.client.findCells({script:snapshot.actor,scriptType:"lock",scriptSearchMode:"exact",withData:true})){
    current(guard);if(!cell.cellOutput.type&&cell.outputData==="0x"&&cell.cellOutput.capacity>=minimum&&cell.cellOutput.capacity+expected.amount-FEE<=MAX_U64){funds=cell;break;}if(++count>=64)break;
  }
  check(funds,"The winner wallet needs one plain Testnet CKB cell for wallet change and the 0.001 tCKB network fee.");
  const tx=ccc.Transaction.from({cellDeps:[{outPoint:WORKFLOW_CODE.codeOutPoint,depType:"code"},{outPoint:snapshot.protocolCell.outPoint,depType:"code"},{outPoint:snapshot.campaignCell.outPoint,depType:"code"},...workflowWalletDeps()],inputs:[{previousOutput:loaded.pool.outPoint},{previousOutput:funds.outPoint}],outputs:[expected.output,{capacity:funds.cellOutput.capacity+expected.amount-FEE,lock:snapshot.actor}],outputsData:[expected.outputData,"0x"],witnesses:["0x",ccc.hexFrom(ccc.WitnessArgs.from({lock:ccc.hexFrom(new Uint8Array(85))}).toBytes())]});
  const value:WorkflowClaimPrepared={schema:"ckboost-workflow-claim-native-prepared/v1",profileHash:REWARD_QA_PROFILE,campaignTypeId:id,campaignTitle:expected.campaignData.metadata.title,actorLockHash:snapshot.actor.hash(),actorLock:ccc.hexFrom(snapshot.actor.toBytes()),address:snapshot.address,stateTypeHash:expected.script.hash(),sourceOutPoint:ccc.hexFrom(loaded.pool.outPoint.toBytes()),amountShannons:expected.amount.toString(),feeShannons:FEE.toString(),poolStorageShannons:expected.storage.toString(),transactionHash:tx.hash(),transactionHex:ccc.hexFrom(tx.toBytes()),protocol:workflowCellJson(snapshot.protocolCell),campaign:workflowCellJson(snapshot.campaignCell),pool:workflowCellJson(loaded.pool),funds:workflowCellJson(funds)};
  check(JSON.stringify(value).length<350_000,"The reward claim preview is too large to save safely.");await fresh(signer,value,guard);return value;
}
export const workflowClaimReceiptKey=(id:string,actor:ccc.Hex,source:ccc.Hex)=>`ckboost:reward-workflow:claim-native:${REWARD_QA_PROFILE}:${id}:${actor}:${source}`;
const actions=new Map<ccc.Hex,ReturnType<typeof createAction>>();
function createAction(source:ccc.Hex){
  check(/^0x[0-9a-f]{72}$/.test(source),"Invalid reward pool source output.");
  return createWorkflowSignedAction<WorkflowClaimPrepared,WorkflowClaimReceipt>({receiptSchema:"ckboost-workflow-claim-native-receipt/v1",key:(id,actor)=>workflowClaimReceiptKey(id,actor,source),label:"Claim QA quest CKB rewards",validate:value=>{check(value.sourceOutPoint===source,"The claim receipt belongs to a different reward pool version.");return validateWorkflowClaim(value);},fresh,receipt:(value,transactionHex)=>({...value,schema:"ckboost-workflow-claim-native-receipt/v1",phase:"signed",transactionHex})});
}
function action(source:ccc.Hex){let value=actions.get(source);if(!value){value=createAction(source);actions.set(source,value);}return value;}
const latestKey=(id:string,actor:ccc.Hex)=>`ckboost:reward-workflow:claim-native-latest:${REWARD_QA_PROFILE}:${id}:${actor}`;
export function readLatestWorkflowClaimReceipt(id:string,actor:ccc.Hex,storage:WorkflowDeploymentStorage=localStorage){const source=storage.getItem(latestKey(id,actor));return source?action(source as ccc.Hex).read(id,actor,storage):null;}
export async function signWorkflowClaim(signer:ccc.Signer,value:WorkflowClaimPrepared,guard:Guard=()=>true,storage:WorkflowDeploymentStorage=localStorage,onWalletRequest?:()=>void){
  validateWorkflowClaim(value);current(guard);check(!readLatestWorkflowClaimReceipt(value.campaignTypeId,value.actorLockHash,storage),"A reward claim is already saved. Check its confirmation first.");
  const key=latestKey(value.campaignTypeId,value.actorLockHash);storage.setItem(key,value.sourceOutPoint);check(storage.getItem(key)===value.sourceOutPoint,"The claim recovery index could not be saved. Nothing was signed.");return action(value.sourceOutPoint).sign(signer,value,guard,storage,onWalletRequest);
}
export const broadcastWorkflowClaim=(signer:ccc.Signer,id:string,actor:ccc.Hex,source:ccc.Hex,guard?:Guard,storage?:WorkflowDeploymentStorage)=>action(source).broadcast(signer,id,actor,guard,storage);
export async function checkWorkflowClaim(client:ccc.Client,receipt:WorkflowClaimReceipt,guard:Guard=()=>true,storage?:WorkflowDeploymentStorage,beforeArchive?:()=>Promise<void>){
  const result=await action(receipt.sourceOutPoint).confirmation(client,receipt,guard);current(guard);
  if(result.status==="confirmed"&&result.confirmations>=6&&storage){
    if(beforeArchive)await beforeArchive();
    current(guard);
    const key=latestKey(receipt.campaignTypeId,receipt.actorLockHash);
    if(storage.getItem(key)===receipt.sourceOutPoint)storage.removeItem(key);
  }
  return result;
}
