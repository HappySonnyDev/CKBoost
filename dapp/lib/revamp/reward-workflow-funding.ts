import {ccc} from "@ckb-ccc/connector-react";
import reviewerTest from "@/config/reward-workflow-reviewer-test.json";
import {readCreationAuthorization} from "./creation-authorization";
import {assertRewardQaScope,REWARD_QA_PROFILE,REWARD_QA_PROTOCOL} from "./reward-qa-scope";
import {decodeCampaignReviewers} from "./reviewer-access";
import {decodeRewardWorkflow,encodeRewardWorkflow,fundWorkflowQuest,workflowAccess,workflowTotals} from "./reward-workflow-codec";
import {workflowCampaignFacts} from "./reward-workflow-initialization";
import {readWorkflowReviewers} from "./reward-workflow-reviewers";
import type {WorkflowDeploymentCell,WorkflowDeploymentStorage} from "./reward-workflow-deployment";
import {assertMixedV2Pool,isMixedV2Campaign,isReviewerV2Campaign,readConfirmedRewardWorkflowCode,readMixedV2Pool,rewardWorkflowPoolScript,sameWorkflowCell,workflowCellJson,workflowCheck as check,workflowCodeOutPoint,workflowCurrent as current,workflowOperatorLock,workflowWalletDeps} from "./reward-workflow-code";
import {createWorkflowSignedAction} from "./reward-workflow-signed-action";

const FEE=100_000n,MAX_U64=(1n<<64n)-1n;
type Guard=()=>boolean;
export function parseWorkflowCkbAmount(value:string){
  check(/^(0|[1-9]\d{0,11})(?:\.(\d{1,8}))?$/.test(value),"Enter a positive complete tCKB amount with at most 8 decimal places.");
  const [whole,fraction=""]=value.split("."),amount=BigInt(whole)*100_000_000n+BigInt(fraction.padEnd(8,"0"));
  check(amount>0n&&amount<=MAX_U64,"The tCKB amount must be positive and fit the native CKB capacity limit.");return amount;
}
export interface WorkflowFundingPrepared {
  schema:"ckboost-workflow-fund-native-prepared/v1";profileHash:string;campaignTypeId:string;campaignTitle:string;
  actorLockHash:ccc.Hex;actorLock:ccc.Hex;address:string;stateTypeHash:ccc.Hex;sourceOutPoint:ccc.Hex;
  quest:number;questTitle:string;amountShannons:string;feeShannons:string;poolStorageShannons:string;
  questBalanceBeforeShannons:string;questBalanceAfterShannons:string;
  transactionHash:ccc.Hex;transactionHex:ccc.Hex;
  protocol:WorkflowDeploymentCell;campaign:WorkflowDeploymentCell;pool:WorkflowDeploymentCell;funds:WorkflowDeploymentCell;
}
export interface WorkflowFundingReceipt extends Omit<WorkflowFundingPrepared,"schema"> {schema:"ckboost-workflow-fund-native-receipt/v1";phase:"signed"|"broadcast-attempted"}
type Review=WorkflowFundingPrepared|WorkflowFundingReceipt;
export function workflowRewardActor(raw:ccc.Hex){
  const actor=ccc.Script.fromBytes(raw),args=ccc.bytesFrom(actor.args);
  check(ccc.hexFrom(actor.toBytes())===raw&&actor.codeHash===workflowOperatorLock().codeHash&&actor.hashType==="type"&&args.length===22&&args[0]===0x12&&args[21]===0,"Use a reviewed QA Testnet EVM wallet for this reward action.");return actor;
}
export function workflowRewardContext(pool:ccc.Cell,protocol:ccc.Cell,campaign:ccc.Cell,id:string,hash:ccc.Hex){
  const facts=workflowCampaignFacts(protocol,campaign,id),script=rewardWorkflowPoolScript(campaign.cellOutput.type!),state=decodeRewardWorkflow(pool.outputData);
  check(pool.cellOutput.type?.eq(script)&&pool.cellOutput.lock.eq(script)&&state.owner===facts.ownership.ownerLockHash,"The reward pool controlling scripts or campaign owner changed.");
  const admin=facts.data.protocol_config.admin_lock_hash_vec.some(h=>ccc.hexFrom(h)===hash),organizer=facts.data.endorsers_whitelist.some(e=>ccc.hexFrom(e.endorser_lock_hash)===hash);
  const access=workflowAccess(state,hash,admin,organizer);
  if(isMixedV2Campaign(campaign.cellOutput.type!)){
    assertMixedV2Pool(pool,campaign);
    const authorized=access.owner && (typeof window==="undefined" || window.location.origin==="http://localhost:9014");
    const ready=authorized && facts.campaignData.quests[0].accepted_submission_user_type_ids.length===2 && !state.concluded;
    return {...facts,script,state,canPublish:ready&&state.revision===2n,canFund:ready&&state.revision<2n,
      access:{...access,canEdit:authorized,canManageReviewers:false,canAccept:false,canReclaim:false}};
  }
  if(isReviewerV2Campaign(campaign.cellOutput.type!)){
    // R134 is a zero-budget exercise. The live campaign is the only reviewer
    // authority. The pool must never carry a second grant or a balance.
    check(state.assets.length===1&&state.quotas.length===1&&state.quotas[0].quest===1&&
      state.quotas[0].balances[0]===0n&&!state.reviewers.length&&!state.awards.length&&
      state.revision===(state.concluded?1n:0n)&&pool.cellOutput.capacity===34900000000n,
      "The QA reviewer pool differs from its reviewed empty state.");
    const policy=decodeCampaignReviewers(facts.campaignData.staff_lock_hash_vec.map(h=>ccc.hexFrom(h)),REWARD_QA_PROTOCOL);
    const editor=policy.version===2&&policy.reviewers.some(r=>r.lock===hash&&r.accepted&&r.permission==="edit");
    // Exact campaign after both acceptances, including the closed deadline,
    // zero budget, empty submissions and reviewed Edit and View lock hashes.
    const canPublish=editor&&!state.concluded&&
      ccc.hashCkb(campaign.outputData)===reviewerTest.acceptedCampaignDataHash;
    return {...facts,script,state,canPublish,canFund:false,access:{...access,canEdit:access.owner||editor,
      canManageReviewers:false,canAccept:false,canReclaim:false}};
  }
  const canFund=access.canEdit&&!state.concluded;
  return {...facts,script,state,access,canPublish:canFund,canFund};
}
function nextFunding(pool:ccc.Cell,protocol:ccc.Cell,campaign:ccc.Cell,id:string,actor:ccc.Script,quest:number,amount:bigint){
  const facts=workflowRewardContext(pool,protocol,campaign,id,actor.hash()),before=facts.state;
  check(facts.access.canEdit,"Only a current QA admin, authorized campaign Organizer owner or accepted Edit reviewer may fund rewards. View permission is read only.");
  check(!before.concluded,"This reward pool is concluded and cannot accept new funds.");
  if(isMixedV2Campaign(campaign.cellOutput.type!)){
    check(facts.canFund&&before.revision===0n&&quest===1&&amount===200000000n,
      "The mixed pool requires both approvals and a single 2 tCKB deposit before Points.");
  }else check(facts.canFund,"The dedicated QA reviewer pool cannot accept funds.");
  check(before.quotas.every(q=>q.balances.slice(1).every(n=>n===0n)),"This native-only QA funding step requires token balances to be zero.");
  const campaignQuest=facts.campaignData.quests.find(q=>Number(q.quest_id)===quest),oldQuota=before.quotas.find(q=>q.quest===quest);
  check(Number.isInteger(quest)&&campaignQuest&&oldQuota,"Choose a current quest included in this reward pool.");
  check(amount>0n&&amount<=MAX_U64,"Enter a positive native CKB amount.");
  const next=fundWorkflowQuest(before,quest,0,amount),outputData=encodeRewardWorkflow(next);
  const storage=pool.cellOutput.capacity-workflowTotals(before)[0],minimum=ccc.CellOutput.from({lock:facts.script,type:facts.script},pool.outputData).capacity;
  check(storage>=minimum&&pool.cellOutput.capacity+amount<=MAX_U64,"The pool storage or total native capacity exceeds its allowed bounds.");
  const output=ccc.CellOutput.from({capacity:pool.cellOutput.capacity+amount,lock:facts.script,type:facts.script},outputData);
  return {...facts,before,next,outputData,output,storage,campaignQuest,oldQuota};
}
export function validateWorkflowFunding(value:Review){
  check(value.profileHash===REWARD_QA_PROFILE&&/^0x[0-9a-f]{64}$/.test(value.campaignTypeId)&&typeof value.transactionHex==="string"&&value.transactionHex.length<300_000&&/^[1-9]\d{0,19}$/.test(value.amountShannons),"Invalid QA native funding scope, amount or receipt size.");
  const protocol=ccc.Cell.from(value.protocol),campaign=ccc.Cell.from(value.campaign),pool=ccc.Cell.from(value.pool),funds=ccc.Cell.from(value.funds),actor=workflowRewardActor(value.actorLock),amount=BigInt(value.amountShannons);
  const expected=nextFunding(pool,protocol,campaign,value.campaignTypeId,actor,value.quest,amount),tx=ccc.Transaction.fromBytes(value.transactionHex);
  check(value.actorLockHash===actor.hash()&&value.address.startsWith("ckt1")&&value.address.length<=300&&value.sourceOutPoint===ccc.hexFrom(pool.outPoint.toBytes())&&value.stateTypeHash===expected.script.hash()&&value.campaignTitle===expected.campaignData.metadata.title&&value.questTitle===expected.campaignQuest.metadata.title,"The reviewed wallet, quest or reward pool identity changed.");
  check(value.poolStorageShannons===expected.storage.toString()&&value.questBalanceBeforeShannons===expected.oldQuota.balances[0].toString()&&value.questBalanceAfterShannons===(expected.oldQuota.balances[0]+amount).toString(),"The reviewed quest balance or protected storage changed.");
  check(ccc.hexFrom(tx.toBytes())===value.transactionHex&&tx.hash()===value.transactionHash&&tx.version===0n&&tx.headerDeps.length===0&&tx.inputs.length===2&&tx.inputs[0].previousOutput.eq(pool.outPoint)&&tx.inputs[1].previousOutput.eq(funds.outPoint)&&tx.inputs.every(i=>i.since===0n)&&!pool.outPoint.eq(funds.outPoint),"The reviewed native funding inputs changed.");
  check(funds.cellOutput.lock.eq(actor)&&!funds.cellOutput.type&&funds.outputData==="0x","Funding may spend only the selected pool and this wallet’s plain CKB input.");
  const change=ccc.CellOutput.from({capacity:funds.cellOutput.capacity-amount-FEE,lock:actor},"0x");
  check(change.capacity>=ccc.CellOutput.from({lock:actor},"0x").capacity&&tx.outputs.length===2&&tx.outputsData.length===2&&tx.outputs[0].eq(expected.output)&&tx.outputsData[0]===expected.outputData&&tx.outputs[1].eq(change)&&tx.outputsData[1]==="0x","Funding changed its exact quest allocation, other rewards, permissions, storage or wallet change.");
  if(isMixedV2Campaign(campaign.cellOutput.type!)){
    check(tx.witnesses.length===2&&tx.witnesses[0]==="0x","Unexpected mixed pool funding witnesses.");
    const witness=ccc.WitnessArgs.fromBytes(tx.witnesses[1]);
    check(witness.lock&&ccc.bytesFrom(witness.lock).length===85&&!witness.inputType&&!witness.outputType&&
      ccc.hexFrom(witness.toBytes())===tx.witnesses[1],"Unexpected mixed pool owner witness.");
  }
  const deps:ccc.CellDepLike[]=[{outPoint:workflowCodeOutPoint(campaign.cellOutput.type!),depType:"code"},{outPoint:protocol.outPoint,depType:"code"},{outPoint:campaign.outPoint,depType:"code"},...workflowWalletDeps()];
  check(tx.cellDeps.length===deps.length&&deps.every((d,i)=>tx.cellDeps[i].outPoint.eq(d.outPoint)&&tx.cellDeps[i].depType===d.depType)&&value.feeShannons===FEE.toString()&&pool.cellOutput.capacity+funds.cellOutput.capacity-tx.getOutputsCapacity()===FEE,"The native funding dependencies or exact fee changed.");
  return {tx,protocol,campaign,pool,funds,actor,...expected};
}
export async function readWorkflowRewardAuthority(signer:ccc.Signer,id:string,guard:Guard){
  current(guard);check(signer.client.addressPrefix==="ckt","Use the independent QA Testnet wallet.");
  const address=await signer.getRecommendedAddressObj();current(guard);const actor=workflowRewardActor(ccc.hexFrom(address.script.toBytes()));
  const snapshot=await readCreationAuthorization(signer,id,guard);assertRewardQaScope(snapshot);current(guard);
  check(snapshot.campaignCell&&snapshot.campaignData&&snapshot.lockHash===actor.hash(),"The current wallet or QA campaign changed.");return {...snapshot,campaignCell:snapshot.campaignCell,campaignData:snapshot.campaignData,actor,address:address.toString()};
}
export async function readWorkflowFunding(signer:ccc.Signer,id:string,guard:Guard=()=>true){
  const loaded=await readWorkflowReviewers(signer,id,guard),facts=workflowRewardContext(loaded.pool,loaded.snapshot.protocolCell,loaded.snapshot.campaignCell!,id,loaded.snapshot.lockHash as ccc.Hex);
  return {...loaded,canFund:facts.canFund,canPublish:facts.canPublish,nativeTotal:workflowTotals(facts.state)[0],storage:loaded.pool.cellOutput.capacity-workflowTotals(facts.state)[0],sourceOutPoint:ccc.hexFrom(loaded.pool.outPoint.toBytes())};
}
async function fresh(signer:ccc.Signer,value:Review,guard:Guard){
  const reviewed=validateWorkflowFunding(value),snapshot=await readWorkflowRewardAuthority(signer,value.campaignTypeId,guard);
  check(snapshot.actor.eq(reviewed.actor)&&snapshot.lockHash===value.actorLockHash,"Only the reviewed funding wallet may sign this transaction.");
  const decoded=await ccc.Address.fromString(value.address,signer.client);current(guard);check(decoded.script.eq(reviewed.actor),"The saved funding address differs from its wallet lock.");
  check(sameWorkflowCell(snapshot.protocolCell,reviewed.protocol)&&sameWorkflowCell(snapshot.campaignCell,reviewed.campaign),"QA permissions or campaign details changed. Refresh the funding review.");
  await readConfirmedRewardWorkflowCode(signer.client,guard,reviewed.campaign.cellOutput.type!);
  if(isMixedV2Campaign(reviewed.campaign.cellOutput.type!)){
    const currentPool=await readMixedV2Pool(signer.client,reviewed.campaign,guard);
    check(sameWorkflowCell(currentPool,reviewed.pool),"The reviewed QA mixed pool changed before funding.");
  }
  const [lives,known]=await Promise.all([Promise.all([reviewed.protocol,reviewed.campaign,reviewed.pool,reviewed.funds].map(c=>signer.client.getCellLiveNoCache(c.outPoint,true,true))),signer.client.getTransactionNoCache(value.transactionHash)]);current(guard);
  check(!known,"This funding transaction is already known. Check its confirmation.");
  [reviewed.protocol,reviewed.campaign,reviewed.pool,reviewed.funds].forEach((c,i)=>check(sameWorkflowCell(lives[i],c),"The reviewed pool, permissions or funding input changed or was spent. Refresh or check the saved transaction."));return reviewed.tx;
}
export async function prepareWorkflowFunding(signer:ccc.Signer,id:string,quest:number,amountText:string,guard:Guard=()=>true):Promise<WorkflowFundingPrepared>{
  const amount=parseWorkflowCkbAmount(amountText),snapshot=await readWorkflowRewardAuthority(signer,id,guard),{pool}=await readWorkflowFunding(signer,id,guard),expected=nextFunding(pool,snapshot.protocolCell,snapshot.campaignCell,id,snapshot.actor,quest,amount);
  let funds:ccc.Cell|undefined,count=0;const minimum=amount+FEE+ccc.CellOutput.from({lock:snapshot.actor},"0x").capacity;
  for await(const cell of signer.client.findCells({script:snapshot.actor,scriptType:"lock",scriptSearchMode:"exact",withData:true})){
    current(guard);if(cell.cellOutput.lock.eq(snapshot.actor)&&!cell.cellOutput.type&&cell.outputData==="0x"&&cell.cellOutput.capacity>=minimum){funds=cell;break;}if(++count>=64)break;
  }
  check(funds,"The funding wallet needs one plain Testnet CKB cell covering this deposit, the fee and wallet change.");
  const tx=ccc.Transaction.from({cellDeps:[{outPoint:workflowCodeOutPoint(snapshot.campaignCell.cellOutput.type!),depType:"code"},{outPoint:snapshot.protocolCell.outPoint,depType:"code"},{outPoint:snapshot.campaignCell.outPoint,depType:"code"},...workflowWalletDeps()],inputs:[{previousOutput:pool.outPoint},{previousOutput:funds.outPoint}],outputs:[expected.output,{capacity:funds.cellOutput.capacity-amount-FEE,lock:snapshot.actor}],outputsData:[expected.outputData,"0x"],witnesses:["0x",ccc.hexFrom(ccc.WitnessArgs.from({lock:ccc.hexFrom(new Uint8Array(85))}).toBytes())]});
  const value:WorkflowFundingPrepared={schema:"ckboost-workflow-fund-native-prepared/v1",profileHash:REWARD_QA_PROFILE,campaignTypeId:id,campaignTitle:expected.campaignData.metadata.title,actorLockHash:snapshot.actor.hash(),actorLock:ccc.hexFrom(snapshot.actor.toBytes()),address:snapshot.address,stateTypeHash:expected.script.hash(),sourceOutPoint:ccc.hexFrom(pool.outPoint.toBytes()),quest,questTitle:expected.campaignQuest.metadata.title,amountShannons:amount.toString(),feeShannons:FEE.toString(),poolStorageShannons:expected.storage.toString(),questBalanceBeforeShannons:expected.oldQuota.balances[0].toString(),questBalanceAfterShannons:(expected.oldQuota.balances[0]+amount).toString(),transactionHash:tx.hash(),transactionHex:ccc.hexFrom(tx.toBytes()),protocol:workflowCellJson(snapshot.protocolCell),campaign:workflowCellJson(snapshot.campaignCell),pool:workflowCellJson(pool),funds:workflowCellJson(funds)};
  await fresh(signer,value,guard);return value;
}

// Each pool version is consumed once. A receipt for that version prevents a
// duplicate send, while a later confirmed pool version can receive a new top-up.
export const workflowFundingReceiptKey=(id:string,actor:ccc.Hex,source:ccc.Hex)=>`ckboost:reward-workflow:fund-native:${REWARD_QA_PROFILE}:${id}:${actor}:${source}`;
const actions=new Map<ccc.Hex,ReturnType<typeof createAction>>();
function createAction(source:ccc.Hex){
  check(/^0x[0-9a-f]{72}$/.test(source),"Invalid reward pool source output.");
  return createWorkflowSignedAction<WorkflowFundingPrepared,WorkflowFundingReceipt>({receiptSchema:"ckboost-workflow-fund-native-receipt/v1",key:(id,actor)=>workflowFundingReceiptKey(id,actor,source),label:"Fund QA quest CKB rewards",validate:value=>{check(value.sourceOutPoint===source,"The funding receipt belongs to a different pool version.");return validateWorkflowFunding(value);},fresh,receipt:(value,transactionHex)=>({...value,schema:"ckboost-workflow-fund-native-receipt/v1",phase:"signed",transactionHex})});
}
function action(source:ccc.Hex){let value=actions.get(source);if(!value){value=createAction(source);actions.set(source,value);}return value;}
export const readWorkflowFundingReceipt=(id:string,actor:ccc.Hex,source:ccc.Hex,storage?:Parameters<ReturnType<typeof createAction>["read"]>[2])=>action(source).read(id,actor,storage);
const latestKey=(id:string,actor:ccc.Hex)=>`ckboost:reward-workflow:fund-native-latest:${REWARD_QA_PROFILE}:${id}:${actor}`;
export function readLatestWorkflowFundingReceipt(id:string,actor:ccc.Hex,storage:WorkflowDeploymentStorage=localStorage){
  const source=storage.getItem(latestKey(id,actor));if(!source)return null;
  return readWorkflowFundingReceipt(id,actor,source as ccc.Hex,storage);
}
export async function signWorkflowFunding(signer:ccc.Signer,value:WorkflowFundingPrepared,guard:Guard=()=>true,storage:WorkflowDeploymentStorage=localStorage,onWalletRequest?:()=>void){
  validateWorkflowFunding(value);current(guard);
  check(!readLatestWorkflowFundingReceipt(value.campaignTypeId,value.actorLockHash,storage),"A funding transaction is already saved. Check its confirmation first.");
  const key=latestKey(value.campaignTypeId,value.actorLockHash);storage.setItem(key,value.sourceOutPoint);
  check(storage.getItem(key)===value.sourceOutPoint,"The funding recovery index could not be saved. Nothing was signed.");
  return action(value.sourceOutPoint).sign(signer,value,guard,storage,onWalletRequest);
}
export const broadcastWorkflowFunding=(signer:ccc.Signer,id:string,actor:ccc.Hex,source:ccc.Hex,guard?:Guard,storage?:Parameters<ReturnType<typeof createAction>["broadcast"]>[4])=>action(source).broadcast(signer,id,actor,guard,storage);
export async function checkWorkflowFunding(client:ccc.Client,receipt:WorkflowFundingReceipt,guard:Guard=()=>true,storage?:WorkflowDeploymentStorage){
  const result=await action(receipt.sourceOutPoint).confirmation(client,receipt,guard);current(guard);
  if(result.status==="confirmed"&&storage){const key=latestKey(receipt.campaignTypeId,receipt.actorLockHash);if(storage.getItem(key)===receipt.sourceOutPoint)storage.removeItem(key);}
  return result;
}
