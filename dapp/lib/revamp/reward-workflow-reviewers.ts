import {ccc} from "@ckb-ccc/connector-react";
import {readCreationAuthorization} from "./creation-authorization";
import {ReviewerPoolPendingError} from "./campaign-mutation";
import {assertRewardQaScope,REWARD_QA_PROFILE,REWARD_QA_PROTOCOL} from "./reward-qa-scope";
import {decodeCampaignReviewers} from "./reviewer-access";
import {decodeRewardWorkflow,encodeRewardWorkflow,inviteWorkflowReviewers} from "./reward-workflow-codec";
import {readWorkflowPool,workflowCampaignFacts} from "./reward-workflow-initialization";
import {REWARD_WORKFLOW_OWNER,type WorkflowDeploymentCell,type WorkflowDeploymentStorage} from "./reward-workflow-deployment";
import {WORKFLOW_CODE,assertMixedV2Pool,isMixedV2Campaign,isReviewerV2Campaign,readConfirmedRewardWorkflowCode,rewardWorkflowPoolScript,sameWorkflowCell,workflowCellJson,workflowCheck as check,workflowCurrent as current,workflowOperatorLock,workflowWalletDeps} from "./reward-workflow-code";
import {registerPendingTransaction} from "@/lib/pending-transactions";

const FEE=100_000n;
type Guard=()=>boolean;
export interface WorkflowReviewerPrepared {
  schema:"ckboost-workflow-reviewer-prepared/v1";profileHash:string;campaignTypeId:string;campaignTitle:string;
  address:string;recipientLock:ccc.Hex;edit:boolean;stateTypeHash:ccc.Hex;
  transactionHash:ccc.Hex;transactionHex:ccc.Hex;
  protocol:WorkflowDeploymentCell;campaign:WorkflowDeploymentCell;pool:WorkflowDeploymentCell;funds:WorkflowDeploymentCell;
  addedStorageShannons:string;feeShannons:string;
}
export interface WorkflowReviewerReceipt extends Omit<WorkflowReviewerPrepared,"schema"> {schema:"ckboost-workflow-reviewer-receipt/v1";phase:"signed"|"broadcast-attempted"}
type Review=WorkflowReviewerPrepared|WorkflowReviewerReceipt;

function nextReviewer(pool:ccc.Cell,protocol:ccc.Cell,campaign:ccc.Cell,id:string,lock:ccc.Hex,edit:boolean){
  check(campaign.cellOutput.type&&!isReviewerV2Campaign(campaign.cellOutput.type),"Manage reviewers on the campaign for this QA pool.");
  check(!isMixedV2Campaign(campaign.cellOutput.type),"The dedicated QA mixed pool cannot grant reviewer permissions.");
  const facts=workflowCampaignFacts(protocol,campaign,id),script=rewardWorkflowPoolScript(campaign.cellOutput.type!),before=decodeRewardWorkflow(pool.outputData);
  check(pool.cellOutput.type?.eq(script)&&pool.cellOutput.lock.eq(script)&&before.owner===facts.ownership.ownerLockHash,"The pool controlling scripts or campaign owner changed.");
  // This rollout configures reviewers before reward funding. Token escrow must
  // be carried through by a separate funded-state builder, never omitted.
  check(before.quotas.every(q=>q.balances.every(n=>n===0n))&&!before.concluded,"Configure reviewers before funding or concluding this QA reward pool.");
  check(typeof edit==="boolean"&&lock!==before.owner&&lock!==REWARD_WORKFLOW_OWNER,"Choose a reviewer wallet other than the campaign owner or QA admin.");
  check(!before.reviewers.some(r=>r.lock===lock&&r.edit===edit),"This wallet already has that reviewer invitation or permission.");
  const next=inviteWorkflowReviewers(before,[...before.reviewers.filter(r=>r.lock!==lock).map(r=>({lock:r.lock,edit:r.edit})),{lock,edit}]);
  const outputData=encodeRewardWorkflow(next),minimum=ccc.CellOutput.from({lock:script,type:script},outputData).capacity;
  const output=ccc.CellOutput.from({capacity:minimum>pool.cellOutput.capacity?minimum:pool.cellOutput.capacity,lock:script,type:script},outputData);
  return {...facts,before,next,script,outputData,output};
}

export function validateWorkflowReviewer(value:Review){
  check(value.profileHash===REWARD_QA_PROFILE&&/^0x[0-9a-f]{64}$/.test(value.campaignTypeId)&&typeof value.transactionHex==="string"&&value.transactionHex.length<300_000,"Invalid QA reviewer receipt scope or size.");
  const protocol=ccc.Cell.from(value.protocol),campaign=ccc.Cell.from(value.campaign),pool=ccc.Cell.from(value.pool),funds=ccc.Cell.from(value.funds);
  const lock=ccc.Script.fromBytes(value.recipientLock);check(ccc.hexFrom(lock.toBytes())===value.recipientLock,"The reviewer lock encoding changed.");
  const expected=nextReviewer(pool,protocol,campaign,value.campaignTypeId,lock.hash(),value.edit),tx=ccc.Transaction.fromBytes(value.transactionHex);
  check(value.address.startsWith("ckt1")&&value.address.length<=300,"Choose a Testnet reviewer address.");
  check(ccc.hexFrom(tx.toBytes())===value.transactionHex&&tx.hash()===value.transactionHash&&tx.version===0n&&tx.headerDeps.length===0&&tx.inputs.length===2&&tx.inputs[0].previousOutput.eq(pool.outPoint)&&tx.inputs[1].previousOutput.eq(funds.outPoint)&&tx.inputs.every(i=>i.since===0n)&&!pool.outPoint.eq(funds.outPoint),"The reviewed reviewer transaction inputs changed.");
  check(funds.cellOutput.lock.eq(workflowOperatorLock())&&!funds.cellOutput.type&&funds.outputData==="0x","Reviewer invitations may spend only the selected pool and Account 1’s plain fee/storage input.");
  const change=ccc.CellOutput.from({capacity:pool.cellOutput.capacity+funds.cellOutput.capacity-expected.output.capacity-FEE,lock:workflowOperatorLock()},"0x");
  check(change.capacity>=ccc.CellOutput.from({lock:workflowOperatorLock()},"0x").capacity&&tx.outputs.length===2&&tx.outputsData.length===2&&tx.outputs[0].eq(expected.output)&&tx.outputsData[0]===expected.outputData&&tx.outputs[1].eq(change)&&tx.outputsData[1]==="0x","The reviewer invitation changed rewards, acceptance, storage or wallet change.");
  const deps:ccc.CellDepLike[]=[{outPoint:WORKFLOW_CODE.codeOutPoint,depType:"code"},{outPoint:protocol.outPoint,depType:"code"},{outPoint:campaign.outPoint,depType:"code"},...workflowWalletDeps()];
  check(tx.cellDeps.length===deps.length&&deps.every((d,i)=>tx.cellDeps[i].outPoint.eq(d.outPoint)&&tx.cellDeps[i].depType===d.depType),"The reviewed reviewer code dependencies changed.");
  check(value.stateTypeHash===expected.script.hash()&&value.campaignTitle===expected.campaignData.metadata.title&&value.addedStorageShannons===(expected.output.capacity-pool.cellOutput.capacity).toString()&&value.feeShannons===FEE.toString()&&pool.cellOutput.capacity+funds.cellOutput.capacity-tx.getOutputsCapacity()===FEE,"The reviewed campaign, pool identity, storage cost or fee changed.");
  return {tx,protocol,campaign,pool,funds,...expected};
}
async function authority(signer:ccc.Signer,id:string,guard:Guard){
  current(guard);check(signer.client.addressPrefix==="ckt"&&(await signer.getRecommendedAddressObj()).script.eq(workflowOperatorLock()),"Switch to Account 1 on Testnet to invite a QA reward reviewer.");current(guard);
  const snapshot=await readCreationAuthorization(signer,id,guard);assertRewardQaScope(snapshot);
  check(snapshot.lockHash===REWARD_WORKFLOW_OWNER&&snapshot.capabilities.roles.admin&&snapshot.campaignCell&&snapshot.campaignData,"Account 1 must remain a current QA platform admin.");current(guard);
  return {...snapshot,campaignCell:snapshot.campaignCell,campaignData:snapshot.campaignData};
}
export async function readWorkflowReviewers(signer:ccc.Signer,id:string,guard:Guard=()=>true){
  const snapshot=await readCreationAuthorization(signer,id,guard);assertRewardQaScope(snapshot);check(snapshot.campaignCell?.cellOutput.type,"Choose a current QA campaign.");
  await readConfirmedRewardWorkflowCode(signer.client,guard,snapshot.campaignCell.cellOutput.type);
  const pool=await readWorkflowPool(signer.client,snapshot.campaignCell,guard);
  if(!pool && isReviewerV2Campaign(snapshot.campaignCell.cellOutput.type!)) throw new ReviewerPoolPendingError();
  check(pool,"Initialize this campaign’s QA reward pool first.");
  const state=await confirmedWorkflowState(signer.client,snapshot.protocolCell,snapshot.campaignCell,id,pool,guard);
  return {snapshot,pool,state};
}

// Public results have no signer. Apply exactly the same owner, inclusion and
// canonical depth checks as the reviewer workspace before showing awards.
export async function confirmedWorkflowState(client:ccc.Client,protocol:ccc.Cell,campaign:ccc.Cell,id:string,pool:ccc.Cell,guard:Guard){
  const facts=workflowCampaignFacts(protocol,campaign,id),state=decodeRewardWorkflow(pool.outputData);
  check(state.owner===facts.ownership.ownerLockHash,"The reward pool owner differs from the current campaign owner.");
  if(isMixedV2Campaign(campaign.cellOutput.type!))assertMixedV2Pool(pool,campaign);
  if(isReviewerV2Campaign(campaign.cellOutput.type!)){
    const script=rewardWorkflowPoolScript(campaign.cellOutput.type!);
    check(pool.cellOutput.type?.eq(script)&&pool.cellOutput.lock.eq(script)&&!state.reviewers.length,
      "The QA reviewer pool must use the dedicated code and keep all reviewer permissions on the campaign.");
    const policy=decodeCampaignReviewers(facts.campaignData.staff_lock_hash_vec.map(h=>ccc.hexFrom(h)),REWARD_QA_PROTOCOL);
    check(policy.version===2,"The current campaign reviewer permissions are unavailable.");
  }
  const result=await client.getTransactionNoCache(pool.outPoint.txHash);current(guard);
  check(result?.status==="committed"&&result.blockNumber!=null&&result.blockHash&&result.transaction.hash()===pool.outPoint.txHash&&result.transaction.outputs[Number(pool.outPoint.index)]?.eq(pool.cellOutput)&&result.transaction.outputsData[Number(pool.outPoint.index)]===pool.outputData,"The current QA pool transaction cannot be verified.");
  const [header,tip]=await Promise.all([client.getHeaderByNumberNoCache(result.blockNumber),client.getTipHeader()]);current(guard);
  check(header?.hash===result.blockHash&&tip.number>=result.blockNumber+5n,"The current reward pool needs six canonical confirmations.");
  return state;
}
async function fresh(signer:ccc.Signer,value:Review,guard:Guard){
  const reviewed=validateWorkflowReviewer(value),snapshot=await authority(signer,value.campaignTypeId,guard);
  const decoded=await ccc.Address.fromString(value.address,signer.client);current(guard);check(ccc.hexFrom(decoded.script.toBytes())===value.recipientLock,"The reviewer address differs from the reviewed wallet lock.");
  check(sameWorkflowCell(snapshot.protocolCell,reviewed.protocol)&&sameWorkflowCell(snapshot.campaignCell,reviewed.campaign),"QA permissions or campaign details changed. Refresh the invitation review.");
  await readConfirmedRewardWorkflowCode(signer.client,guard,reviewed.campaign.cellOutput.type!);
  const [lives,known]=await Promise.all([Promise.all([reviewed.protocol,reviewed.campaign,reviewed.pool,reviewed.funds].map(c=>signer.client.getCellLiveNoCache(c.outPoint,true,true))),signer.client.getTransactionNoCache(value.transactionHash)]);current(guard);
  check(!known,"This invitation transaction is already known. Check its confirmation.");
  [reviewed.protocol,reviewed.campaign,reviewed.pool,reviewed.funds].forEach((c,i)=>check(sameWorkflowCell(lives[i],c),"The reviewed pool, permission or storage input changed or was spent. Refresh or check the saved transaction."));
  return reviewed.tx;
}
export async function prepareWorkflowReviewer(signer:ccc.Signer,id:string,address:string,edit:boolean,guard:Guard=()=>true):Promise<WorkflowReviewerPrepared>{
  const snapshot=await authority(signer,id,guard),reviewer=await ccc.Address.fromString(address.trim(),signer.client);current(guard);
  check(address.trim().startsWith("ckt1"),"Enter the reviewer’s CKB Testnet wallet address.");
  const {pool}=await readWorkflowReviewers(signer,id,guard),expected=nextReviewer(pool,snapshot.protocolCell,snapshot.campaignCell,id,reviewer.script.hash(),edit);
  let funds:ccc.Cell|undefined,count=0;
  const added=expected.output.capacity-pool.cellOutput.capacity,minimum=added+FEE+ccc.CellOutput.from({lock:workflowOperatorLock()},"0x").capacity;
  for await(const candidate of signer.client.findCells({script:workflowOperatorLock(),scriptType:"lock",scriptSearchMode:"exact",withData:true})){
    current(guard);if(!candidate.cellOutput.type&&candidate.outputData==="0x"&&candidate.cellOutput.capacity>=minimum){funds=candidate;break;}if(++count>=64)break;
  }
  check(funds,"Account 1 needs one plain Testnet CKB cell covering invitation storage, wallet change and fees.");
  const tx=ccc.Transaction.from({cellDeps:[{outPoint:WORKFLOW_CODE.codeOutPoint,depType:"code"},{outPoint:snapshot.protocolCell.outPoint,depType:"code"},{outPoint:snapshot.campaignCell.outPoint,depType:"code"},...workflowWalletDeps()],inputs:[{previousOutput:pool.outPoint},{previousOutput:funds.outPoint}],outputs:[expected.output,{capacity:funds.cellOutput.capacity-added-FEE,lock:workflowOperatorLock()}],outputsData:[expected.outputData,"0x"],witnesses:["0x",ccc.hexFrom(ccc.WitnessArgs.from({lock:ccc.hexFrom(new Uint8Array(85))}).toBytes())]});
  const value:WorkflowReviewerPrepared={schema:"ckboost-workflow-reviewer-prepared/v1",profileHash:REWARD_QA_PROFILE,campaignTypeId:id,campaignTitle:expected.campaignData.metadata.title,address:address.trim(),recipientLock:ccc.hexFrom(reviewer.script.toBytes()),edit,stateTypeHash:expected.script.hash(),transactionHash:tx.hash(),transactionHex:ccc.hexFrom(tx.toBytes()),protocol:workflowCellJson(snapshot.protocolCell),campaign:workflowCellJson(snapshot.campaignCell),pool:workflowCellJson(pool),funds:workflowCellJson(funds),addedStorageShannons:added.toString(),feeShannons:FEE.toString()};
  await fresh(signer,value,guard);return value;
}

export const workflowReviewerReceiptKey=(id:string)=>`ckboost:reward-workflow:reviewer:${REWARD_QA_PROFILE}:${id}:${REWARD_WORKFLOW_OWNER}`;
const memories=new WeakMap<object,Map<string,WorkflowReviewerReceipt>>(),busy=new WeakSet<object>();
export function readWorkflowReviewerReceipt(id:string,storage:WorkflowDeploymentStorage=localStorage):WorkflowReviewerReceipt|null{
  const key=workflowReviewerReceiptKey(id),memory=memories.get(storage)?.get(key);let raw:string|null;
  try{raw=storage.getItem(key);}catch(e){if(memory)return memory;throw e;}if(raw===null)return memory??null;
  check(raw.length<400_000,"The saved reviewer receipt is too large.");const receipt=JSON.parse(raw)as WorkflowReviewerReceipt;
  check(receipt.schema==="ckboost-workflow-reviewer-receipt/v1"&&receipt.campaignTypeId===id&&["signed","broadcast-attempted"].includes(receipt.phase),"Invalid saved reviewer receipt. Keep it for recovery.");validateWorkflowReviewer(receipt);
  if(memory){check(memory.transactionHash===receipt.transactionHash&&memory.transactionHex===receipt.transactionHex,"Conflicting reviewer receipts require recovery.");if(memory.phase==="broadcast-attempted")return memory;}
  if(!memories.has(storage))memories.set(storage,new Map());memories.get(storage)!.set(key,receipt);return receipt;
}
function save(receipt:WorkflowReviewerReceipt,storage:WorkflowDeploymentStorage){
  validateWorkflowReviewer(receipt);const key=workflowReviewerReceiptKey(receipt.campaignTypeId);if(!memories.has(storage))memories.set(storage,new Map());memories.get(storage)!.set(key,receipt);
  const raw=JSON.stringify(receipt);storage.setItem(key,raw);check(storage.getItem(key)===raw,"The reviewer signature could not be saved durably. No broadcast is permitted.");
}
async function exclusive<T>(signer:ccc.Signer,fn:()=>Promise<T>){check(!busy.has(signer),"A reviewer invitation is already running.");busy.add(signer);try{return await fn();}finally{busy.delete(signer);}}
export async function signWorkflowReviewer(signer:ccc.Signer,value:WorkflowReviewerPrepared,guard:Guard=()=>true,storage:WorkflowDeploymentStorage=localStorage,onWalletRequest?:()=>void){return exclusive(signer,async()=>{
  check(!readWorkflowReviewerReceipt(value.campaignTypeId,storage),"A reviewer signature is already saved. Recover that transaction first.");const key=workflowReviewerReceiptKey(value.campaignTypeId)+":probe";
  try{storage.setItem(key,"0".repeat(200_000));check(storage.getItem(key)?.length===200_000,"Durable receipt storage is unavailable.");}finally{storage.removeItem(key);}
  const tx=await fresh(signer,value,guard),prepared=await signer.prepareTransaction(tx);check(prepared.hash()===value.transactionHash,"Wallet preparation changed the invitation. Nothing was signed.");await fresh(signer,value,guard);
  current(guard);onWalletRequest?.();
  const signed=ccc.Transaction.fromBytes((await signer.signTransaction(prepared)).toBytes());check(signed.hash()===value.transactionHash,"Wallet signing changed the reviewed invitation body.");
  const receipt:WorkflowReviewerReceipt={...value,schema:"ckboost-workflow-reviewer-receipt/v1",transactionHex:ccc.hexFrom(signed.toBytes()),phase:"signed"};save(receipt,storage);current(guard);return receipt;
});}
export async function broadcastWorkflowReviewer(signer:ccc.Signer,id:string,guard:Guard=()=>true,storage:WorkflowDeploymentStorage=localStorage){return exclusive(signer,async()=>{
  const receipt=readWorkflowReviewerReceipt(id,storage);check(receipt?.phase==="signed","There is no unsubmitted reviewer signature. Check confirmation instead.");
  const tx=await fresh(signer,receipt,guard);await signer.client.estimateCycles(tx);current(guard);await fresh(signer,receipt,guard);let attempted:WorkflowReviewerReceipt|undefined;
  const client=signer.client,proxy=new Proxy(client,{get(target,key,receiver){const fn=Reflect.get(target,key,target);if(key==="sendTransactionNoCache")return async(...args:Parameters<ccc.Client["sendTransactionNoCache"]>)=>{check(!attempted,"No automatic repeat broadcast is permitted.");await fresh(signer,receipt,guard);check(signer.client===client&&ccc.hexFrom(ccc.Transaction.from(args[0]).toBytes())===receipt.transactionHex,"The signed invitation or wallet client changed.");current(guard);attempted={...receipt,phase:"broadcast-attempted"};save(attempted,storage);return fn.apply(target,args);};return typeof fn==="function"?fn.bind(key==="sendTransaction"?receiver:target):fn;}});
  const result=await proxy.sendTransaction(tx);check(attempted&&result===receipt.transactionHash,"The node returned a different hash or bypassed the final submission check. Keep the receipt.");registerPendingTransaction(result,{actorLockHash:REWARD_WORKFLOW_OWNER,label:"Invite QA reward reviewer",context:"revamp-reward-workflow"});return attempted;
});}
export async function checkWorkflowReviewer(client:ccc.Client,receipt:WorkflowReviewerReceipt,guard:Guard=()=>true){
  const {tx}=validateWorkflowReviewer(receipt);current(guard);check(client.addressPrefix==="ckt","Use the independent QA Testnet client.");const result=await client.getTransactionNoCache(receipt.transactionHash);current(guard);
  if(!result||result.status!=="committed")return {status:result?.status==="rejected"?"rejected"as const:result?"pending"as const:"unknown"as const,confirmations:0};
  check(result.transaction.hash()===receipt.transactionHash&&result.blockNumber!=null&&result.blockHash,"The canonical reviewer transaction is unavailable.");
  const [header,tip,live]=await Promise.all([client.getHeaderByNumberNoCache(result.blockNumber),client.getTipHeader(),client.getCellLiveNoCache({txHash:receipt.transactionHash,index:0},true,true)]);current(guard);
  if(header?.hash!==result.blockHash)return {status:"unknown"as const,confirmations:0};
  // A later valid acceptance consumes this output. Canonical transaction
  // confirmation remains true; the UI separately loads current permissions.
  check(!live||(live.cellOutput.eq(tx.outputs[0])&&live.outputData===tx.outputsData[0]),"The invitation output has changed. Refresh the current reviewer state before continuing.");const confirmations=Math.max(0,Number(tip.number-result.blockNumber+1n));return {status:confirmations>=6?"confirmed"as const:"pending"as const,confirmations};
}
