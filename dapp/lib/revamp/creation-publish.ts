import { ccc, ssri } from "@ckb-ccc/connector-react";
import { Campaign } from "ssri-ckboost";
import { CampaignData, ProtocolData, type CampaignDataLike, type QuestDataLike } from "ssri-ckboost/types";
import { fetchProtocolCell } from "@/lib/ckb/protocol-cells";
import { fetchCampaignByTypeId } from "@/lib/ckb/campaign-cells";
import { deploymentManager } from "@/lib/ckb/deployment-manager";
import { buildQuestChainStub, buildQuestContentPayload, getQuestContentNeventId, mergeQuestContentPayload, QUEST_CONTENT_FORMAT, QUEST_CONTENT_VERSION } from "@/lib/utils/campaign-nostr-content";
import { registerPendingTransaction } from "@/lib/pending-transactions";
import { encodeCreationDescription } from "./creation-content";
import { getCreationCapabilities } from "./creation-authorization";
import { assertCreationEditDeployment } from "./creation-deployment";
import { createCreationCampaignService } from "./creation-service";
import { creationScheduleUnix, getCreationQuestDeletionReason, validateCreation, type CreationModel } from "./creation-model";
import {prepareCreationRewardFunding} from "./creation-reward-funding";
import {creationQuestRewardAssets} from "./creation-rewards";
import {assertReviewerTransition,decodeCampaignReviewers,REVIEWER_QA_PROTOCOL} from "./reviewer-access";
import {verifyReviewerCodes} from "./reviewer-access-code";
import {assertCampaignReviewerInvitations} from "./reviewer-invitation";
import {assertRewardQaScope} from "./reward-qa-scope";
import {buildRewardQaDeadlineData} from "./reward-qa-deadline";
import {assertCampaignCanReopen} from "./campaign-reopen-check";
import {assertCampaignMutable,hasFixedCampaignSettings,needsConclusionCheck,REVIEWER_CLOSE_READ_ONLY} from "./campaign-mutation";

export type CreationPublishStage = "storage" | "wallet" | "broadcast" | "confirming" | "confirmed";
export interface CreationStorageInput {
  campaignTypeId:string;contentType:"cover_image"|"long_description"|"quest_content";content:string;metadata?:Record<string,string>;
}
export interface CreationPublishOptions {
  model:CreationModel; signer:ccc.Signer; expectedSignerLockHash:string; expectedProtocolHash?:string; campaignTypeId?:string;
  /** Re-check the mounted account after every asynchronous storage step. */
  isCurrentAccount:()=>boolean;
  storeContent:(input:CreationStorageInput)=>Promise<string>;
  fetchContent?:(reference:string)=>Promise<string|null>;
  onStage:(stage:CreationPublishStage,detail:string)=>void;
  /** Persist the signed hash before sending. Throw to stop submission. */
  onSubmissionAttempt?:(txHash:ccc.Hex)=>void;
  /** Only a definite node rejection can release an attempted submission. */
  onSubmissionRejected?:(txHash:ccc.Hex)=>void;
}

/** Only editable content comes from the draft. Counters, assets and acceptance
 * state are always copied from the current chain cell. */
export function buildCreationQuest(model:CreationModel, index:number, current?:QuestDataLike):QuestDataLike {
  const quest=model.quests[index];
  const editedDetails=quest.longDescription!==undefined && quest.longDescription!==quest.original?.metadata.long_description;
  const longDescription=editedDetails ? quest.longDescription : current?.metadata.long_description??quest.longDescription;
  return {
    quest_id:quest.id,
    metadata:{...current?.metadata,title:quest.title.trim(),short_description:quest.description,long_description:longDescription??quest.description,
      requirements:current?.metadata.requirements??quest.requirements??"",difficulty:quest.difficulty,time_estimate:BigInt(quest.minutes || "0")},
    points:BigInt(quest.points),rewards_on_completion:current?.rewards_on_completion??quest.rewardAssets??[],
    accepted_submission_user_type_ids:current?.accepted_submission_user_type_ids??[],
    completion_deadline:current?.completion_deadline??BigInt(creationScheduleUnix(model,"end")),
    status:current?.status??0,completion_count:current?.completion_count??0,
    sub_tasks:quest.subtasks.map(task=>({id:task.id,title:task.title.trim(),type:task.type,description:task.description,proof_required:task.evidence,
      ...(typeof task.required==="boolean"?{required_response:task.required}:{})})),
  };
}

export async function publishCreation(options:CreationPublishOptions):Promise<string> {
  const {model,signer,campaignTypeId,onStage}=options;
  const hasFunding=model.quests.some(quest=>(quest.rewards?.length??0)>0);
  if(!hasFunding&&Object.keys(validateCreation(model)).length) throw new Error("Complete the required campaign fields before publishing.");
  if(hasFunding&&campaignTypeId)throw Error("Published reward definitions are preserved. Use the campaign’s funding and approval flow to top up existing rewards.");
  const assertAccount=async()=>{
    if(!options.isCurrentAccount()) throw new Error("The connected account changed. Reopen this draft with its original account.");
    const hash=(await signer.getRecommendedAddressObj()).script.hash();
    if(hash.toLowerCase()!==options.expectedSignerLockHash.toLowerCase()||!options.isCurrentAccount()) throw new Error("The connected account changed. Reopen this draft with its original account.");
    return hash;
  };
  const loadAuthority=async()=>{
    const hash=await assertAccount();
    const cell=await fetchProtocolCell(signer.client);
    if(!cell) throw new Error("The current protocol could not be loaded. Nothing was published.");
    if(options.expectedProtocolHash&&cell.cellOutput.type?.hash().toLowerCase()!==options.expectedProtocolHash.toLowerCase()) throw new Error("The current protocol changed. Reopen this draft before publishing.");
    const data=ProtocolData.decode(cell.outputData);
    const permission=getCreationCapabilities(hash,cell,data);
    if(!campaignTypeId&&!permission.canCreateCampaign) throw new Error("Only a currently authorized Organizer or platform admin can create campaigns.");
    if(!campaignTypeId)assertCampaignReviewerInvitations({lockHash:hash,protocolCell:cell,protocolData:data},model.staff);
    return {hash,cell,data};
  };
  const initial=await loadAuthority();
  if(campaignTypeId && hasFixedCampaignSettings(campaignTypeId,initial.cell.cellOutput.type?.hash()))throw Error(REVIEWER_CLOSE_READ_ONLY);
  const funding=hasFunding?await prepareCreationRewardFunding(signer,initial.cell,model.quests,options.isCurrentAccount,options.onSubmissionAttempt):null;
  if(Object.keys(validateCreation(model,funding?.assets)).length)throw Error("Complete the required campaign and reward fields before publishing.");
  const campaignHash=ccc.hexFrom(initial.data.protocol_config.script_code_hashes.ckb_boost_campaign_type_code_hash);
  const endingTime=BigInt(creationScheduleUnix(model,"end"));
  let existing:ccc.Cell|null=null;
  let current:CampaignDataLike|undefined;
  const resolvedQuests=new Map<number,QuestDataLike>();
  let guardEdit=false;
  const checkQaEdit=async(authority:typeof initial,cell:ccc.Cell,data:CampaignDataLike)=>{
    if(!campaignTypeId||authority.cell.cellOutput.type?.hash()!==REVIEWER_QA_PROTOCOL)return data.quests;
    const before=data.staff_lock_hash_vec.map(v=>ccc.hexFrom(v)),after=model.staff;
    const granular=decodeCampaignReviewers(before,REVIEWER_QA_PROTOCOL).version===2||decodeCampaignReviewers(after,REVIEWER_QA_PROTOCOL).version===2;
    const extending=endingTime>ccc.numFrom(data.ending_time);
    const caps=getCreationCapabilities(authority.hash,authority.cell,authority.data,{id:campaignTypeId,cell,data});
    const snapshot={signer,client:signer.client,lockHash:authority.hash,protocolCell:authority.cell,protocolData:authority.data,
      campaignTypeId,campaignCell:cell,campaignData:data,capabilities:caps};
    if(!granular&&!extending&&!needsConclusionCheck(snapshot))return data.quests;
    guardEdit=true;
    if(!caps.canEditCampaign)throw Error("Your current campaign permission does not allow editing.");
    let quests=data.quests;
    // Editing other fields alongside the deadline uses the full publisher.
    // The reward pool can be concluded without changing the campaign cell.
    if(extending){
      assertRewardQaScope(snapshot);
      quests=buildRewardQaDeadlineData(data,endingTime.toString()).quests;
    }
    if(extending && ccc.numFrom(data.ending_time)<=BigInt(Math.floor(Date.now()/1000))){
      await assertCampaignCanReopen(snapshot,options.isCurrentAccount);
    }else{
      await assertCampaignMutable(snapshot,options.isCurrentAccount);
    }
    if(!granular)return quests;
    if(caps.canManageStaff){
      assertReviewerTransition(before,after,authority.hash,true);
      assertCampaignReviewerInvitations({lockHash:authority.hash,protocolCell:authority.cell,protocolData:authority.data,campaignTypeId,campaignCell:cell,campaignData:data},after);
    }
    else if(JSON.stringify(before)!==JSON.stringify(after))throw Error("Only the campaign owner or a platform admin can manage reviewers.");
    await verifyReviewerCodes(signer.client,()=>{if(!options.isCurrentAccount())throw Error("The connected account changed.");});
    return quests;
  };
  let changedRequirements:number[]=[];
  let deletedIds:number[]=[];
  const verifyRequirements=async(authority:typeof initial)=>{
    if(!campaignTypeId||(!changedRequirements.length&&!deletedIds.length))return;
    const protocolHash=authority.cell.cellOutput.type?.hash();
    if(!protocolHash) throw new Error("The current protocol is unavailable.");
    const checker=createCreationCampaignService(signer,authority.cell,authority.data);
    const review=await checker.fetchCampaignSubmissions(campaignTypeId as ccc.Hex);
    for(const id of changedRequirements){
      const chain=current?.quests.find(item=>Number(item.quest_id)===id);
      if(chain?.accepted_submission_user_type_ids.length||review.submissions.get(id)?.length) throw new Error(`Quest #${id} has submissions. Its response requirements are locked.`);
    }
    for(const id of deletedIds){
      const chain=review.campaignData?.quests.find(quest=>Number(quest.quest_id)===id)??current?.quests.find(quest=>Number(quest.quest_id)===id);
      if(!chain)throw new Error(`Quest #${id} changed on-chain. Reload before deleting it.`);
      const reason=getCreationQuestDeletionReason(chain,review.submissions.get(id)?.length??0);
      if(reason)throw new Error(`Quest #${id}: ${reason}`);
    }
  };
  if(campaignTypeId){
    existing=(await fetchCampaignByTypeId(campaignTypeId as ccc.Hex,campaignHash,signer.client,initial.cell))??null;
    if(!existing?.cellOutput.type) throw new Error("Campaign not found. Refresh before editing.");
    current=CampaignData.decode(existing.outputData);
    const permission=getCreationCapabilities(initial.hash,initial.cell,initial.data,{id:campaignTypeId,cell:existing,data:current});
    if(!permission.canEditCampaign)throw new Error("Only the currently authorized Organizer who owns this campaign, or a platform admin, can edit it.");
    assertCreationEditDeployment(permission.roles.admin,existing.cellOutput.lock.codeHash);
    const sourceQuests=await checkQaEdit(initial,existing,current);
    if(model.sourceOutPoint&&model.sourceOutPoint!==`${existing.outPoint.txHash}:${String(existing.outPoint.index)}`) throw new Error("This campaign changed on-chain. Reload it before saving your edits.");
    if(!model.original||String(current.metadata.last_updated)!==String(model.original.metadata.last_updated)) throw new Error("This campaign changed on-chain. Reload it before saving your edits.");
    const ids=new Set(model.quests.map(quest=>quest.id));
    deletedIds=current.quests.filter(quest=>!ids.has(Number(quest.quest_id))).map(quest=>Number(quest.quest_id));
    // Deletion keeps every other ID unchanged and does not need the removed
    // quest's off-chain definition. Its current submissions are checked below.
    for(const quest of sourceQuests){
      if(!ids.has(Number(quest.quest_id)))continue;
      let resolved=quest;
      const reference=getQuestContentNeventId(quest);
      if(reference){
        const content=await options.fetchContent?.(reference);
        const merged=content?mergeQuestContentPayload(quest,content):null;
        if(!merged)throw new Error(`Quest #${Number(quest.quest_id)} content could not be verified. Reload before editing.`);
        resolved=merged;
      }
      resolvedQuests.set(Number(quest.quest_id),resolved);
    }
    changedRequirements=model.quests.filter(quest=>{const fresh=resolvedQuests.get(quest.id);return fresh&&JSON.stringify(quest.subtasks.map(task=>[task.id,task.required]))!==JSON.stringify(fresh.sub_tasks.map(task=>[Number(task.id),(task as {required_response?:boolean}).required_response]));}).map(quest=>quest.id);
    await verifyRequirements(initial);
  }
  onStage("storage","Uploading campaign content…");
  const reference=campaignTypeId??`draft-${crypto.randomUUID()}`;
  const quests:QuestDataLike[]=[];
  for(let index=0;index<model.quests.length;index++){
    const quest=model.quests[index];
    const old=resolvedQuests.get(quest.id);
    const normalized=buildCreationQuest(model,index,old);
    if(funding)normalized.rewards_on_completion=creationQuestRewardAssets(quest.id,funding.summary,funding.scripts);
    const content=JSON.stringify(buildQuestContentPayload(normalized),(_key,value)=>typeof value==="bigint"?value.toString():value);
    const nevent=await options.storeContent({campaignTypeId:reference,contentType:"quest_content",content,metadata:{format:"json",type:"quest_content",content_format:QUEST_CONTENT_FORMAT,version:String(QUEST_CONTENT_VERSION),quest_id:String(quest.id)}});
    await assertAccount();
    quests.push(buildQuestChainStub(normalized,nevent));
  }
  let image=model.cover;
  if(model.coverDirty&&image) image=await options.storeContent({campaignTypeId:reference,contentType:"cover_image",content:image,metadata:{encoding:"base64",type:"cover_image"}});
  await assertAccount();
  const description=await options.storeContent({campaignTypeId:reference,contentType:"long_description",content:encodeCreationDescription(model.description,model.timeZone),metadata:{format:"html",type:"long_description"}});
  // Fetch a fresh protocol snapshot again after relay work. A stale admin flag
  // or wallet switch must never authorize the transaction.
  const authority=await loadAuthority();
  if(ccc.hexFrom(authority.data.protocol_config.script_code_hashes.ckb_boost_campaign_type_code_hash).toLowerCase()!==campaignHash.toLowerCase())throw new Error("Campaign contract configuration changed while content was being verified. Reload before publishing.");
  if(campaignTypeId){
    const latest=await fetchCampaignByTypeId(campaignTypeId as ccc.Hex,campaignHash,signer.client,authority.cell);
    if(!latest||!existing||latest.outPoint.txHash!==existing.outPoint.txHash||latest.outPoint.index!==existing.outPoint.index) throw new Error("This campaign changed while content was being verified. Reload before saving.");
    const latestData=CampaignData.decode(latest.outputData);
    const permission=getCreationCapabilities(authority.hash,authority.cell,authority.data,{id:campaignTypeId,cell:latest,data:latestData});
    if(!permission.canEditCampaign)throw new Error("Campaign editing access changed while content was being verified. Your draft is preserved.");
    assertCreationEditDeployment(permission.roles.admin,latest.cellOutput.lock.codeHash);
    await checkQaEdit(authority,latest,latestData);
  }
  // Pending contributor responses live in user cells, so they can change even
  // while the campaign outpoint is unchanged. Recheck after relay verification.
  await verifyRequirements(authority);
  const now=BigInt(Math.floor(Date.now()/1000));
  const data:CampaignDataLike={
    ...current,endorser_lock_hash:current?.endorser_lock_hash??authority.hash,staff_lock_hash_vec:model.staff as ccc.Hex[],
    created_at:current?.created_at??now,starting_time:BigInt(creationScheduleUnix(model,"start")),ending_time:endingTime,
    rules:model.rules.filter(rule=>rule.trim()),metadata:{...current?.metadata,title:model.title.trim(),short_description:model.summary.trim(),long_description:description,
      image_url:image,total_rewards:current?.metadata.total_rewards??{points_amount:0,ckb_amount:0,nft_assets:[],udt_assets:[]},
      verification_requirements:current&&Number(current.metadata.verification_requirements[0]??0)===model.verification?current.metadata.verification_requirements:[model.verification],last_updated:now,categories:model.categories,difficulty:model.difficulty},
    quests,status:current?.status??0,participants_count:current?.participants_count??0,total_completions:current?.total_completions??0,
  };
  const outPoint=deploymentManager.getContractOutPoint(deploymentManager.getCurrentNetwork(),"ckboostCampaignType");
  const deployedHash=deploymentManager.getContractCodeHash(deploymentManager.getCurrentNetwork(),"ckboostCampaignType");
  const protocolHash=authority.cell.cellOutput.type?.hash();
  if(!outPoint||!protocolHash||deployedHash?.toLowerCase()!==campaignHash.toLowerCase()) throw new Error("Campaign deployment does not match the current protocol configuration. Reload before publishing.");
  const executor=new ssri.ExecutorJsonRpc(process.env.NEXT_PUBLIC_SSRI_EXECUTOR_URL||"http://localhost:9090");
  const instance=new Campaign(outPoint,existing?.cellOutput.type??ccc.Script.from({codeHash:campaignHash,hashType:"type",args:"0x"}),authority.cell,{executor});
  // Recheck reviewer access and reopening eligibility before each wallet or broadcast step.
  const verifyEdit=async()=>{
    const fresh=await loadAuthority();
    const cell=await fetchCampaignByTypeId(campaignTypeId as ccc.Hex,campaignHash,signer.client,fresh.cell);
    if(!cell||!existing||!cell.outPoint.eq(existing.outPoint)||cell.outputData!==existing.outputData)throw Error("Campaign permissions changed. Reload your preserved draft.");
    await checkQaEdit(fresh,cell,CampaignData.decode(cell.outputData));
    await assertAccount();
  };
  // A funded launch already records the signed hash at its own send boundary.
  let sending = false;
  let attemptedHash: ccc.Hex | undefined;
  const guardedClient = new Proxy(signer.client, {
    get(target, key, receiver) {
      const fn = Reflect.get(target, key, target);
      if (key === "sendTransaction" || key === "sendTransactionNoCache") {
        return async (...args: unknown[]) => {
          if (guardEdit) await verifyEdit();
          if (!options.isCurrentAccount()) throw new Error("Campaign preparation stopped.");
          // CCC checks fees in sendTransaction before delegating to the RPC.
          // Keep the proxy as its receiver so we observe the final signed body.
          if (key === "sendTransaction" && typeof target.sendTransactionNoCache === "function") {
            return fn.apply(receiver, args);
          }
          if (attemptedHash) throw Error("Check the previous transaction before sending again.");
          if (!funding && options.onSubmissionAttempt) {
            const hash = ccc.Transaction.from(args[0] as ccc.TransactionLike).hash();
            options.onSubmissionAttempt(hash);
            attemptedHash = hash;
          }
          sending = true;
          onStage("broadcast", "Sending transaction to CKB…");
          try {
            return await fn.apply(target, args);
          } catch (error) {
            // Transport errors and duplicate responses can mean the node accepted
            // the transaction. Keep its receipt and only check confirmation.
            if (attemptedHash && (error instanceof ccc.ErrorClientResolveUnknown ||
                error instanceof ccc.ErrorClientVerification || error instanceof ccc.ErrorClientRBFRejected ||
                (error instanceof ccc.ErrorClientBase && error.message.includes("PoolRejectedTransactionByMinFeeRate")))) {
              options.onSubmissionRejected?.(attemptedHash);
              attemptedHash = undefined;
            }
            throw error;
          }
        };
      }
      return typeof fn === "function" ? fn.bind(target) : fn;
    },
  });
  const guardedSigner = funding && !guardEdit ? signer : new Proxy(signer, {
    get(target, key, receiver) {
      if (key === "client") return guardedClient;
      const fn = Reflect.get(target, key, target);
      if (["prepareTransaction", "signTransaction", "signOnlyTransaction", "sendTransaction"].includes(String(key))) {
        return async (...args: unknown[]) => {
          if (guardEdit) await verifyEdit();
          return fn.apply(receiver, args);
        };
      }
      return typeof fn === "function" ? fn.bind(target) : fn;
    },
  });
  const service=createCreationCampaignService(guardedSigner,authority.cell,authority.data,instance);
  onStage("wallet","Waiting for wallet signature");
  await assertAccount();
  const txHash=funding?await service.updateCampaign(data,undefined,undefined,undefined,undefined,funding.funding):await service.updateCampaign(data,undefined,undefined);
  if (!sending) onStage("broadcast","Transaction sent to the network.");
  registerPendingTransaction(txHash,{actorLockHash:options.expectedSignerLockHash,label:campaignTypeId?"Update campaign":"Launch campaign",description:model.title,context:"revamp-creation"});
  onStage("confirming","Waiting for CKB confirmation");
  return txHash;
}
