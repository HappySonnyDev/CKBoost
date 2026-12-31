import {ccc,ssri} from "@ckb-ccc/connector-react";
import {Campaign} from "ssri-ckboost";
import {CampaignData,type CampaignDataLike} from "ssri-ckboost/types";
import {registerPendingTransaction} from "@/lib/pending-transactions";
import {readCreationAuthorization,type CreationAuthorizationSnapshot} from "./creation-authorization";
import {assertCreationEditDeployment} from "./creation-deployment";
import {assertCampaignCanReopen,CampaignConcludedError} from "./campaign-reopen-check";
import {assertCampaignMutable, hasEarlyResultPool, hasFixedCampaignSettings, REVIEWER_CLOSE_READ_ONLY} from "./campaign-mutation";
import {createCreationCampaignService} from "./creation-service";
import {assertRewardQaRuntime,assertRewardQaScope,REWARD_QA_PROFILE} from "./reward-qa-scope";
import {saveRewardQaDeadlineReceipt,readRewardQaDeadlineReceipt,type RewardQaReceiptStorage} from "./reward-qa-receipt";

export interface RewardQaDeadlineReview {
 profileHash:string;campaignTypeId:string;campaignOutPoint:string;campaignDataHex:string;
 protocolOutPoint:string;protocolDataHex:string;signerLockHash:string;newEndSeconds:string;
 title:string;oldEndSeconds:string;followingQuestIds:number[];
}
export const rewardQaOutPoint=(cell:ccc.Cell)=>`${cell.outPoint.txHash}:${cell.outPoint.index.toString()}`;
const check:(ok:unknown,message:string)=>asserts ok=(ok,message)=>{if(!ok)throw new Error(message);};
export const REWARD_QA_MAX_DEADLINE_FEE=100_000_000n;
export function buildRewardQaDeadlineData(data:CampaignDataLike,newEndSeconds:string,nowSeconds=Math.floor(Date.now()/1000)):CampaignDataLike{
 check(/^[1-9]\d{0,15}$/.test(newEndSeconds),"Enter a complete whole-second deadline.");
 const end=BigInt(newEndSeconds),old=ccc.numFrom(data.ending_time),now=BigInt(nowSeconds);
 check(end>old&&end>ccc.numFrom(data.starting_time)&&end>now&&end<=BigInt(Number.MAX_SAFE_INTEGER),"The new deadline must be after the current deadline, start time and current time.");
 if(ccc.numFrom(data.status)>=5n)throw new CampaignConcludedError("A concluded campaign cannot be reopened by extending its deadline.");
 return {...data,ending_time:end,metadata:{...data.metadata,last_updated:now},quests:data.quests.map(quest=>({...quest,completion_deadline:ccc.numFrom(quest.completion_deadline)===old?end:quest.completion_deadline}))};
}
function authority(snapshot:CreationAuthorizationSnapshot){
 assertRewardQaScope(snapshot);
 check(snapshot.campaignCell&&snapshot.campaignData&&snapshot.campaignTypeId,"A current QA campaign is required.");
 check(!hasFixedCampaignSettings(snapshot.campaignTypeId, snapshot.protocolCell.cellOutput.type?.hash()), REVIEWER_CLOSE_READ_ONLY);
 check(snapshot.capabilities.canEditCampaign,"Only a current platform admin, authorized Organizer owner or accepted Edit reviewer can extend this deadline.");
 assertCreationEditDeployment(snapshot.capabilities.roles.admin,snapshot.campaignCell.cellOutput.lock.codeHash);
 return {cell:snapshot.campaignCell,data:snapshot.campaignData,id:snapshot.campaignTypeId};
}
export function reviewRewardQaDeadline(snapshot:CreationAuthorizationSnapshot,newEndSeconds:string):RewardQaDeadlineReview{
 const {cell,data,id}=authority(snapshot);buildRewardQaDeadlineData(data,newEndSeconds);
 return {profileHash:REWARD_QA_PROFILE,campaignTypeId:id,campaignOutPoint:rewardQaOutPoint(cell),campaignDataHex:cell.outputData,protocolOutPoint:rewardQaOutPoint(snapshot.protocolCell),protocolDataHex:snapshot.protocolCell.outputData,signerLockHash:snapshot.lockHash,newEndSeconds,title:data.metadata.title,oldEndSeconds:ccc.numFrom(data.ending_time).toString(),followingQuestIds:data.quests.filter(quest=>ccc.numFrom(quest.completion_deadline)===ccc.numFrom(data.ending_time)).map(quest=>Number(quest.quest_id))};
}
export function assertRewardQaDeadlineUnchanged(review:RewardQaDeadlineReview,snapshot:CreationAuthorizationSnapshot){
 const {cell}=authority(snapshot);
 check(review.profileHash===REWARD_QA_PROFILE&&snapshot.campaignTypeId===review.campaignTypeId&&snapshot.lockHash===review.signerLockHash&&rewardQaOutPoint(cell)===review.campaignOutPoint&&cell.outputData===review.campaignDataHex&&rewardQaOutPoint(snapshot.protocolCell)===review.protocolOutPoint&&snapshot.protocolCell.outputData===review.protocolDataHex,"The wallet, permissions, campaign or Protocol changed. Refresh and review the deadline again.");
}
/** Restrict the reused builder to this one reviewed update. No protocol, token,
 * funding, profile or other campaign inputs/outputs can be spent by this action. */
export async function assertRewardQaDeadlineTransaction(signer:ccc.Signer,transaction:ccc.TransactionLike,snapshot:CreationAuthorizationSnapshot,expected:CampaignDataLike,options:{unsignedPreparation?:boolean}={}){
 const {cell}=authority(snapshot),tx=ccc.Transaction.from(transaction);let campaignInputs=0,campaignOutputs=0,inputCapacity=0n;
 const seen=new Set<string>();
 for(const input of tx.inputs){
  const key=`${input.previousOutput.txHash}:${input.previousOutput.index}`;check(!seen.has(key),"The transaction repeats an input.");seen.add(key);
  if(input.previousOutput.txHash===cell.outPoint.txHash&&input.previousOutput.index===cell.outPoint.index){campaignInputs++;inputCapacity+=cell.cellOutput.capacity;continue;}
  const source=await signer.client.getCellLiveNoCache(input.previousOutput,true,true);
  check(source&&!source.cellOutput.type&&source.outputData==="0x"&&source.cellOutput.lock.hash()===snapshot.lockHash,"Deadline extension may spend only the reviewed QA campaign and plain CKB from the current wallet.");
  inputCapacity+=source.cellOutput.capacity;
 }
 for(let index=0;index<tx.outputs.length;index++){
  const output=tx.outputs[index],data=tx.outputsData[index];
  if(output.type?.eq(cell.cellOutput.type!)){
   campaignOutputs++;check(output.lock.eq(cell.cellOutput.lock)&&output.capacity===cell.cellOutput.capacity&&data===ccc.hexFrom(CampaignData.encode(expected)),"The deadline transaction changed campaign ownership, capacity or unreviewed fields.");
  }else check(!output.type&&data==="0x"&&output.lock.hash()===snapshot.lockHash,"Deadline extension may return only plain CKB change to the current wallet.");
 }
 check(campaignInputs===1&&campaignOutputs===1,"The transaction must update exactly the reviewed QA campaign once.");
 // The original wrapper prepares the signer before it adds fee inputs/change.
 // Only that unsigned preparation boundary may have an unfinished balance.
 if(!options.unsignedPreparation){const fee=inputCapacity-tx.outputs.reduce((sum,output)=>sum+output.capacity,0n);check(fee>=0n&&fee<=REWARD_QA_MAX_DEADLINE_FEE,"The deadline transaction exceeds the reviewed maximum fee of 1 tCKB.");}
}

const busy=new WeakSet<object>();
export async function submitRewardQaDeadline(signer:ccc.Signer,review:RewardQaDeadlineReview,isCurrent:()=>boolean,onStage:(stage:"checking"|"signing"|"broadcasting",message:string)=>void,storage:RewardQaReceiptStorage=localStorage):Promise<ccc.Hex>{
 check(!busy.has(signer),"A deadline update is already in progress.");busy.add(signer);
 try{
  const current=()=>check(isCurrent(),"The connected wallet or page changed. Reopen this deadline review.");
  const fresh=async()=>{
   current();assertRewardQaRuntime();const snapshot=await readCreationAuthorization(signer,review.campaignTypeId,isCurrent);current();assertRewardQaDeadlineUnchanged(review,snapshot);
   if(ccc.numFrom(snapshot.campaignData!.ending_time)<=BigInt(Math.floor(Date.now()/1000))){
    await assertCampaignCanReopen(snapshot,isCurrent);
    current();
   }else if(hasEarlyResultPool(snapshot.campaignTypeId)){
    // This guard verifies both live cells as well as the separate result.
    await assertCampaignMutable(snapshot,isCurrent);
    current();
   }else{
    for(const cell of [snapshot.protocolCell,snapshot.campaignCell!]){const live=await signer.client.getCellLiveNoCache(cell.outPoint,true,true);current();check(live&&live.cellOutput.eq(cell.cellOutput)&&live.outputData===cell.outputData,"The reviewed QA state is no longer live. Refresh and review again.");}
   }
   return snapshot;
  };
  check(!readRewardQaDeadlineReceipt(review.signerLockHash,review.campaignTypeId,storage),"A deadline transaction was already submitted. Check its status before starting another update.");
  onStage("checking","Checking the current QA campaign and permissions…");
  const snapshot=await fresh(),runtime=assertRewardQaScope(snapshot),expected=buildRewardQaDeadlineData(snapshot.campaignData!,review.newEndSeconds);
  // A TypeID alone is not proof of the binary at that identity: verify the live
  // executable output and data hash before every wallet or broadcast boundary.
  const guard=async(transaction:ccc.TransactionLike,unsignedPreparation=false)=>{
   check(!readRewardQaDeadlineReceipt(review.signerLockHash,review.campaignTypeId,storage),"A deadline submission is already saved. No automatic retry or new signature is allowed; check confirmation first.");
   const latest=await fresh();
   buildRewardQaDeadlineData(latest.campaignData!,review.newEndSeconds);
   for(const name of ["ckboostCampaignType","ckboostProtocolLock"]){const code=runtime.current.testnet[name]!;const live=await signer.client.getCellLiveNoCache({txHash:code.transactionHash as ccc.Hex,index:ccc.numFrom(code.index)},true,true);current();check(live?.cellOutput.type?.hash()===code.typeHash&&ccc.hashCkb(live.outputData)===code.dataHash&&ccc.bytesFrom(live.outputData).length===code.contractSize,"A reviewed QA executable changed or is no longer live. Rebuild the QA configuration before signing.");}
   await assertRewardQaDeadlineTransaction(signer,transaction,latest,expected,{unsignedPreparation});current();
  };
  const client=new Proxy(signer.client,{get(target,key,receiver){const fn=Reflect.get(target,key,target);if(key==="sendTransaction"||key==="sendTransactionNoCache")return async(...args:unknown[])=>{
   await guard(args[0] as ccc.TransactionLike);
   if(key==="sendTransactionNoCache"){
    check(!readRewardQaDeadlineReceipt(review.signerLockHash,review.campaignTypeId,storage),"This deadline transaction was already broadcast-attempted. Check its status; no automatic retry is allowed.");
    const hash=ccc.Transaction.from(args[0] as ccc.TransactionLike).hash();
    saveRewardQaDeadlineReceipt({version:1,profileHash:REWARD_QA_PROFILE,actor:review.signerLockHash,campaignTypeId:review.campaignTypeId,transactionHash:hash,newEndSeconds:review.newEndSeconds},storage);
    registerPendingTransaction(hash,{actorLockHash:review.signerLockHash,label:"Extend QA campaign deadline",description:review.title,context:"revamp-reward-qa"});
   }
   onStage("broadcasting","Submitting the reviewed QA deadline update…");return fn.apply(key==="sendTransaction"?receiver:target,args);
  };return typeof fn==="function"?fn.bind(target):fn;}});
  const guarded=new Proxy(signer,{get(target,key,receiver){if(key==="client")return client;const fn=Reflect.get(target,key,target);if(["prepareTransaction","signTransaction","signOnlyTransaction","sendTransaction"].includes(String(key)))return async(...args:unknown[])=>{const preparing=key==="prepareTransaction";await guard(args[0] as ccc.TransactionLike,preparing);onStage(preparing?"checking":"signing",preparing?"Preparing the QA transaction and wallet change…":"Confirm this QA deadline update in your wallet.");return fn.apply(receiver,args);};return typeof fn==="function"?fn.bind(target):fn;}});
  const code=runtime.current.testnet.ckboostCampaignType!;
  const instance=new Campaign({txHash:code.transactionHash as ccc.Hex,index:ccc.numFrom(code.index)},snapshot.campaignCell!.cellOutput.type!,snapshot.protocolCell,{executor:new ssri.ExecutorJsonRpc(runtime.executorUrl)});
  const service=createCreationCampaignService(guarded,snapshot.protocolCell,snapshot.protocolData,instance);
  // The existing service updates its already-bound SSRI instance; passing a
  // type ID here is the legacy, explicitly rejected overload.
  const hash=await service.updateCampaign(expected);
  registerPendingTransaction(hash,{actorLockHash:review.signerLockHash,label:"Extend QA campaign deadline",description:review.title,context:"revamp-reward-qa"});return hash;
 }finally{busy.delete(signer);}
}
