"use client";
import {QueryClientContext} from "@tanstack/react-query";
import {freshCampaign, invalidateCampaignReads} from "@/lib/revamp/campaign-read-cache";

import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { ccc } from "@ckb-ccc/connector-react";
import { ProtocolData,type QuestDataLike } from "ssri-ckboost/types";
import { useProtocol } from "@/lib/providers/protocol-provider";
import { DEFAULT_NOSTR_RELAYS, useNostr } from "@/lib/providers/nostr-provider";
import { fetchNeventWithCache } from "@/lib/nostr/browser-fetch";
import { fetchCampaignByTypeId } from "@/lib/ckb/campaign-cells";
import { getQuestContentNeventId, mergeQuestContentPayload, parseQuestContentPayload, unwrapStorageReference } from "@/lib/utils/campaign-nostr-content";
import type { CampaignDisplay } from "@/lib/utils/campaign-utils";
import { useNostrStorage } from "@/hooks/use-nostr-storage";
import { UserService } from "@/lib/services/user-service";
import { usePendingTransactions } from "@/lib/providers/pending-transaction-provider";
import { createContributorSigner } from "./contributor-transaction";
import { checkBeforeSend, checkSubmissionAttempt, readSubmissionAttempt, saveSubmissionAttempt, submissionScope, type SubmissionAttempt } from "./contributor-submission-receipt";
import { archiveDeletion, checkDeletion, deletePendingSubmission, deletionKey, readDeletion, type ContributorDeleteInput, type ContributorDeleteScope, type DeletionReceipt } from "./contributor-delete";
import { loadContributorStats } from "./contributor-stats";
import { contributorRewardDisplay } from "./contributor-rewards";
import type { CampaignRewardDisplay } from "./campaign-rewards";
import { readContributorApprovalTimes } from "./contributor-approval-time";
import { contributorCapabilities, contributorQuestState, decodeContributorCampaign, loadContributorEligibility, loadContributorIdentity, refreshContributorFacts, type ContributorIdentity } from "./contributor-data";
import { descriptionReadError, type DescriptionReadError } from "./campaign-description-error";
import { campaignEventContent as eventContent, decodeCreationDescription } from "./creation-content";
import { buildContributorSubmission, contributorTasks, validateContributorResponses, type ContributorResponses } from "./contributor-model";

export function useContributorCampaign(campaignId: string) {
  const campaignCache = useContext(QueryClientContext);
  const { client } = ccc.useCcc();
  const signer = ccc.useSigner();
  const protocolContext = useProtocol();
  const { protocolCell, error:protocolError, refreshProtocolData } = protocolContext;
  // ProtocolProvider's grant editor has local unsaved whitelist changes. Only
  // the fetched cell is authoritative for Organizer/admin/approval decisions.
  const protocolSnapshot=useMemo(()=>{
    if(!protocolCell)return{data:null,error:null};
    try{return{data:ProtocolData.decode(protocolCell.outputData),error:null};}
    catch{return{data:null,error:"The protocol data is invalid. Reload before continuing."};}
  },[protocolCell]);
  const protocolData=protocolSnapshot.data;
  const { nostr } = useNostr();
  const [revision,setRevision] = useState(0);
  const [walletRevision,setWalletRevision] = useState(0);
  // A connector may replace the active account without replacing its signer.
  // Re-arm the listener even when the user switches back to the original wallet.
  useEffect(()=>signer?.onReplaced?.(()=>setWalletRevision(value=>value+1)),[signer,walletRevision]);
  const reload = useCallback(() => {setRevision(value => value+1);if(protocolError)void refreshProtocolData().catch(error=>console.warn("Protocol refresh failed",error));},[protocolError,refreshProtocolData]);
  const request = useMemo(()=>({client,campaignId,protocolCell}),[client,campaignId,protocolCell]);
  const [loaded,setLoaded] = useState<{request:typeof request;campaign:CampaignDisplay;rewardDisplay?:CampaignRewardDisplay}|null>(null);
  const [error,setError] = useState<string|null>(null);
  const [loading,setLoading] = useState(false);
  const [content,setContent] = useState<{campaign:CampaignDisplay;description:string;timeZone?:string;quests:QuestDataLike[];errors:Record<number,string>;error:DescriptionReadError|null;loading:boolean}|null>(null);
  const [evidence,setEvidence] = useState<{identity:ContributorIdentity;values:Record<number,string>;errors:Record<number,string>}|null>(null);
  const [stats,setStats]=useState<{campaign:CampaignDisplay;participants:number;submissions:number;error:boolean}|null>(null);
  useEffect(() => {
    const {client,campaignId,protocolCell}=request;
    let cancelled = false;
    setError(null);
    if (!protocolCell || !protocolData) return;
    if (!/^0x[0-9a-f]{64}$/i.test(campaignId)) { setError("This campaign link is invalid."); return; }
    setLoading(true);
    const code = ccc.hexFrom(protocolData.protocol_config.script_code_hashes.ckb_boost_campaign_type_code_hash);
    const protocolTypeHash = protocolCell.cellOutput?.type?.hash();
    const id = campaignId.toLowerCase();
    const network = client.addressPrefix === "ckt" ? "testnet" : client.addressPrefix === "ckb" ? "mainnet" : null;
    const source = network && protocolTypeHash && protocolData.campaigns_approved.some(value => ccc.hexFrom(value) === id)
      ? {network, protocolTypeHash, campaignCodeHash: code} : null;
    // A user-triggered reload or confirmed submission must reach the chain.
    const prior = source && campaignCache && !revision
      ? freshCampaign(campaignCache, source, id, 30_000) : undefined;
    (prior ? Promise.resolve(prior) : fetchCampaignByTypeId(campaignId as ccc.Hex,code,client,protocolCell)).then(async cell => {
      if (!cell) throw new Error("The campaign was not found or could not be loaded.");
      const campaign = decodeContributorCampaign(cell,protocolData);
      // Wallet reads can include pending outputs. Never publish them to the shared list.
      const rewardDisplay = await contributorRewardDisplay(protocolCell,cell,protocolData.protocol_config.script_code_hashes.accepted_udt_type_scripts).catch(()=>undefined);
      if (!cancelled) setLoaded({request,campaign,rewardDisplay});
    }).catch(error => { if (!cancelled) {setLoaded(null);setError(error instanceof Error ? error.message : "Unable to load campaign.");} }).finally(() => {if (!cancelled) setLoading(false);});
    return () => {cancelled=true;};
  },[request,protocolData,revision,campaignCache]);
  const campaign = loaded?.request === request ? loaded.campaign : null;
  useEffect(()=>{if(!campaign || !protocolCell || !protocolData)return;let cancelled=false;loadContributorStats(client,protocolCell,protocolData,campaignId,campaign.quests.map(quest=>Number(quest.quest_id)),()=>cancelled).then(counts=>{if(!cancelled)setStats({campaign,...counts,error:false});}).catch(()=>{if(!cancelled)setStats({campaign,participants:0,submissions:0,error:true});});return()=>{cancelled=true;};},[client,campaign,protocolCell,protocolData,campaignId]);
  useEffect(() => {
    if (!campaign) return;
    let cancelled = false;
    setContent({campaign,description:"",quests:[],errors:{},error:null,loading:true});
    const fetchText = async (reference:string,campaignDescription=false) => eventContent((await fetchNeventWithCache({nostr,neventId:reference,configuredRelays:DEFAULT_NOSTR_RELAYS,campaignDescription})).event.content);
    const errors:Record<number,string> = {};
    const quests = Promise.all(campaign.quests.map(async quest => {
      const reference = getQuestContentNeventId(quest);
      if (!reference) return quest;
      try {
        const raw=await fetchText(reference),payload=parseQuestContentPayload(raw);
        if (!payload || Number(payload.quest_id)!==Number(quest.quest_id) || !payload.sub_tasks.every(task=>task && typeof task.title==="string" && typeof task.type==="string" && typeof task.description==="string" && typeof task.proof_required==="string" && ((task as {required_response?:unknown}).required_response===undefined || typeof (task as {required_response?:unknown}).required_response==="boolean"))) throw new Error("Invalid quest requirements.");
        const resolved = mergeQuestContentPayload(quest,raw);
        if (!resolved) throw new Error("Invalid quest content.");
        return resolved;
      } catch {errors[Number(quest.quest_id)]="Quest requirements could not be loaded. Retry before submitting.";return quest;}
    }));
    const description = (async () => {
      let value = campaign.metadata.long_description;
      for (let depth=0;depth<3;depth++) {
        value = unwrapStorageReference(value);
        if (!value.startsWith("nevent1")) return decodeCreationDescription(eventContent(value));
        value = await fetchText(value,true);
      }
      throw new Error("The campaign description could not be resolved.");
    })();
    Promise.allSettled([description,quests]).then(([descriptionResult,questResult]) => {
      if (cancelled) return;
      setContent({campaign,...(descriptionResult.status === "fulfilled" ? descriptionResult.value : {description:""}),quests:questResult.status === "fulfilled" ? questResult.value : campaign.quests,errors,error:descriptionResult.status === "rejected" ? descriptionReadError(descriptionResult.reason,"Campaign description is unavailable. Retry to load it.") : null,loading:false});
    });
    return () => {cancelled=true;};
  },[campaign,nostr,revision]);
  const signerClient=signer?.client;
  const session=useMemo(()=>({signer,signerClient,campaign,walletRevision}),[signer,signerClient,campaign,walletRevision]);
  const [account,setAccount] = useState<{session:typeof session;identity:ContributorIdentity|null;eligible:boolean;missing:string[];error:string|null}|null>(null);
  useEffect(() => {
    const {signer,signerClient,campaign}=session;
    if (!signer || !campaign || !protocolCell || !protocolData) return;
    let cancelled=false;
    (async () => {
      if (signerClient!==client) throw new Error("The wallet network changed. Reconnect before continuing.");
      const identity = await loadContributorIdentity(signer,protocolCell,protocolData);
      if (cancelled) return;
      const eligibility = await loadContributorEligibility(identity,campaign);
      if (cancelled) return;
      const address = await signer.getRecommendedAddressObj();
      if (cancelled) return;
      if (signer.client!==signerClient || address.script.hash()!==identity.lockHash) throw new Error("The wallet changed. Retry with your current account.");
      setAccount({session,identity,eligible:eligibility.eligible,missing:eligibility.missingVerifications,error:null});
    })().catch(error => {if (!cancelled) setAccount({session,identity:null,eligible:false,missing:[],error:error instanceof Error ? error.message : "Your profile could not be loaded."});});
    return () => {cancelled=true;};
  },[session,client,protocolCell,protocolData,revision]);
  const currentAccount = account?.session===session ? account : null;
  const identity = currentAccount?.identity ?? null;
  const [approvals,setApprovals]=useState<{identity:ContributorIdentity;campaign:CampaignDisplay;times:Record<number,number>}|null>(null);
  useEffect(()=>{
    if (!campaign || !identity?.userTypeId) return;
    let active=true;
    // History is optional. Do not delay the response or carry dates between wallets.
    void readContributorApprovalTimes(campaign,identity).then(times=>{
      if(active)setApprovals({identity,campaign,times});
    }).catch(()=>{if(active)setApprovals(null);});
    return ()=>{active=false;};
  },[identity,campaign]);
  const approvalTimes=approvals && approvals.identity===identity && approvals.campaign===campaign ? approvals.times : undefined;
  useEffect(() => {
    if (!identity || !campaign) return;
    let cancelled=false;
    const values:Record<number,string> = {}, errors:Record<number,string> = {};
    Promise.all(campaign.quests.map(async quest => {
      const state = contributorQuestState(campaign,identity,Number(quest.quest_id));
      if (!state.submission) return;
      const reference = unwrapStorageReference(state.submission.submission_content);
      try { values[Number(quest.quest_id)] = reference.startsWith("nevent1") ? eventContent((await fetchNeventWithCache({nostr,neventId:reference,configuredRelays:DEFAULT_NOSTR_RELAYS})).event.content) : reference; }
      catch { errors[Number(quest.quest_id)]="Your submitted evidence is unavailable. Retry before editing."; }
    })).then(() => {if (!cancelled) setEvidence({identity,values,errors});});
    return () => {cancelled=true;};
  },[identity,campaign,nostr,revision]);
  return {client,rewardDisplay:campaign ? loaded?.rewardDisplay : undefined,approvalTimes,stats:stats?.campaign===campaign ? stats : null,campaign,protocol:protocolData,protocolCell,signer,identity,eligible:currentAccount?.eligible ?? false,missing:currentAccount?.missing ?? [],accountError:currentAccount?.error ?? null,accountLoading:Boolean(signer && campaign && !currentAccount),description:content?.campaign===campaign ? content.description : "",timeZone:content?.campaign===campaign ? content.timeZone : undefined,quests:content?.campaign===campaign ? content.quests : [],contentLoading:content?.campaign!==campaign || content.loading,contentErrors:content?.campaign===campaign ? content.errors : {},descriptionError:content?.campaign===campaign ? content.error : null,evidence:identity && evidence?.identity===identity ? evidence.values : {},evidenceErrors:identity && evidence?.identity===identity ? evidence.errors : {},evidenceLoading:Boolean(identity && evidence?.identity!==identity),loading:protocolContext.isLoading || loading || (!campaign && !error && !protocolSnapshot.error && !protocolContext.error),error:error || protocolSnapshot.error || protocolContext.error,reload};
}

export type ContributorSubmissionStage = "uploading" | "signing" | "broadcasting" | "submitted" | "confirmed" | "error";
export interface ContributorTransaction {operation?:"delete";signatureReceived?:boolean;receiptChanged?:boolean;checking?:boolean;unknown?:boolean;cancelling?:boolean;message?:string;stage:ContributorSubmissionStage;questId:number;txHash?:ccc.Hex;neventId?:string;verifiedCopies?:number;error?:string;minimized:boolean;walletStarted:boolean}
const pausedDeletion="Submissions, edits and deletions for this campaign are paused. Check this transaction again before signing anything else.";
export function useContributorSubmit(onConfirmed:()=>void, scope?:ContributorDeleteScope) {
  const campaignCache = useContext(QueryClientContext);
  function submissionConfirmed() {
    invalidateCampaignReads(campaignCache, scope?.identity?.protocolHash,
      {id: scope?.campaign?.typeId ?? undefined, actor: scope?.identity?.lockHash});
    onConfirmed();
  }
  const signer = ccc.useSigner();
  const currentSigner = useRef(signer); currentSigner.current=signer;
  const {storeSubmission} = useNostrStorage();
  const {confirmationTarget}=usePendingTransactions();
  const [transaction,setTransaction] = useState<ContributorTransaction|null>(null);
  const cancelled=useRef(false);
  // React can still be rendering the signing view when the client starts
  // broadcasting. Close the cancellation window synchronously at that boundary.
  const canCancel=useRef(false);
  const retryConfirmation=useRef<(()=>Promise<void>)|null>(null);
  const unresolved=useRef<ContributorTransaction|null>(null);
  const identity=scope?.identity, campaign=scope?.campaign;
  const key=useMemo(()=>identity && campaign && identity.signer===signer ? deletionKey({identity,campaign}) : null,[signer,campaign,identity]);
  const qa=useMemo(()=>identity && campaign && identity.signer===signer ? submissionScope({identity,campaign}) : null,[signer,campaign,identity]);
  const submitKey=qa?.key;
  const session=useMemo(()=>({key,signer,submitKey}),[key,signer,submitKey]);
  const inFlight=useRef<typeof session|null>(null);
  const activeSession=useRef(session); activeSession.current=session;
  const deletionFlight=useRef<typeof session|null>(null);
  const verifiedDeletion=useRef<{key:string;receipt:DeletionReceipt}|null>(null);
  const processing=()=>inFlight.current===session || Boolean(inFlight.current && !inFlight.current.submitKey) || deletionFlight.current===session;
  const previousSession=useRef(session);
  const previous=previousSession.current;
  const switched=Boolean((submitKey || previous.submitKey) &&
    (previous.signer!==signer || (submitKey && previous.submitKey!==submitKey)));
  const mounted=useRef(true);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;cancelled.current=true;};},[]);
  const current=()=>Boolean(key && mounted.current && session===activeSession.current && currentSigner.current===signer);
  const sameSession=()=>mounted.current && session===activeSession.current;
  function recoverSubmission(){
    if(!qa)return false;
    try {
      const saved=readSubmissionAttempt(qa);
      if(!saved)return false;
      setTransaction({stage:"error",walletStarted:true,questId:saved.questId,txHash:saved.txHash,minimized:false,
        message:"Check the original submission before sending another response. No new signature is needed."});
    } catch(error) {
      setTransaction({stage:"error",walletStarted:false,questId:0,minimized:false,
        error:error instanceof Error?error.message:"Could not read the previous submission."});
    }
    return true;
  }
  async function checkOriginal(saved:SubmissionAttempt){
    if(!qa || !sameSession())return;
    setTransaction({stage:"submitted",walletStarted:true,questId:saved.questId,txHash:saved.txHash,minimized:false,checking:true});
    const neventId=await checkSubmissionAttempt(qa,saved,sameSession,confirmationTarget);
    if(!sameSession())return;
    if(!neventId){
      setTransaction(previous=>previous ? {...previous,checking:false,message:`Waiting for ${Math.max(6,confirmationTarget)} confirmations. Check the original transaction again.`}:null);
      return;
    }
    setTransaction({stage:"confirmed",walletStarted:true,questId:saved.questId,txHash:saved.txHash,minimized:false,neventId});
    submissionConfirmed();
  }
  function showDeleteError(error:unknown,questId:number,txHash?:ccc.Hex,signatureReceived=false) {
    if(current())setTransaction({operation:"delete",stage:"error",walletStarted:signatureReceived || Boolean(txHash),signatureReceived,minimized:false,
      questId,txHash,message:txHash?pausedDeletion:undefined,error:error instanceof Error?error.message:"Could not check the deletion. Reload this campaign."});
  }
  async function confirmDeletion(saved:DeletionReceipt,wait=false){
    if(!current() || !key || !scope || !signer || processing())return;
    deletionFlight.current=session;
    verifiedDeletion.current=null;
    const {questId,txHash}=saved;
    const pending:ContributorTransaction={operation:"delete",stage:"submitted",walletStarted:true,minimized:false,questId,txHash};
    setTransaction({...pending,checking:true});
    try {
      // CCC counts blocks after inclusion. The app includes the transaction's
      // own block in its confirmation count.
      const target=Math.max(6,confirmationTarget);
      if(wait) await signer.client.waitTransaction(txHash,target-1,300_000,2_000);
      const status=await checkDeletion(scope,key,saved,current,target);
      if(current()){
        const verified=status==="confirmed";
        const message=status==="unknown"?"The node has no record of this deletion yet. ":`Waiting for ${target} confirmations. `;
        if(verified)verifiedDeletion.current={key,receipt:{...saved,confirmed:true}};
        setTransaction(previous=>({...pending,stage:verified?"confirmed":"submitted",minimized:previous?.minimized??false,
          unknown:status==="unknown",message:verified?undefined:message+pausedDeletion}));
        if(verified && !saved.confirmed) submissionConfirmed();
      }
    } catch(error){showDeleteError(error,questId,txHash);}
    finally {if(deletionFlight.current===session)deletionFlight.current=null;}
  }
  // Recover the existing hash, including when a page reload interrupts the
  // broadcast response. Recovery only reads chain data and never signs.
  useEffect(()=>{
    if(deletionFlight.current===session)return;
    verifiedDeletion.current=null;
    if(submitKey || previous.signer!==signer)previousSession.current=session;
    if(switched || (previous.submitKey && !submitKey && inFlight.current)){
      canCancel.current=false;
      retryConfirmation.current=null;
      unresolved.current=null;
      setTransaction(null);
    }else{
      setTransaction(previous=>previous?.operation==="delete" ? null : previous);
      if(processing() || unresolved.current || (transaction && transaction.operation!=="delete" && (!qa || !transaction.txHash || transaction.stage==="confirmed")))return;
    }
    if(processing() || recoverSubmission() || !key)return;
    try {
      const saved=readDeletion(key);
      if(saved) void confirmDeletion(saved);
    } catch(error){showDeleteError(error,0);}
  },[session]);
  function hasDeletion(){
    if(!key)return false;
    try {
      const saved=readDeletion(key);
      if(!saved)return false;
      // A new explicit action can replace a verified success notice. An
      // unchecked receipt from storage can only be used to query its hash.
      const verified=verifiedDeletion.current;
      if(saved.confirmed && verified?.key===key && JSON.stringify(verified.receipt)===JSON.stringify(saved)){
        archiveDeletion(key,verified.receipt);
        verifiedDeletion.current=null;
        return false;
      }
      void confirmDeletion(saved);
    } catch(error){showDeleteError(error,0);}
    return true;
  }
  // Deletion has its own receipt lock. Use the same outer lock as edits and
  // submissions so a second tab cannot start a competing wallet request.
  async function exclusiveWrite<T>(send:()=>Promise<T>):Promise<T>{
    if(!qa)return send();
    if(!navigator.locks)throw new Error("Enable Web Locks to prevent duplicate submissions.");
    return navigator.locks.request(qa.key,{ifAvailable:true},async lock=>{
      if(!lock || !sameSession() || readSubmissionAttempt(qa) || (key && readDeletion(key)))
        throw new Error("A submission or deletion needs confirmation. Check the original transaction.");
      return send();
    });
  }
  async function deleteSubmission(input:ContributorDeleteInput) {
    if(!current() || !key || processing() || recoverSubmission() || hasDeletion())return;
    if(unresolved.current){setTransaction({...unresolved.current,stage:"error",minimized:false,error:"Check your pending submission before deleting."});return;}
    const questId=Number(input.quest.quest_id);
    deletionFlight.current=session;
    retryConfirmation.current=null;
    let txHash:ccc.Hex|undefined;
    let signatureReceived=false;
    setTransaction({operation:"delete",stage:"signing",walletStarted:false,minimized:false,questId});
    try {
      const saved=await exclusiveWrite(()=>deletePendingSubmission(input,key,current,
        ()=>setTransaction(previous=>({...previous!,walletStarted:true})),
        receipt=>{
          txHash=receipt.txHash;
          setTransaction(previous=>({...previous!,stage:"broadcasting",txHash}));
        },()=>{
          signatureReceived=true;
          setTransaction(previous=>({...previous!,signatureReceived:true}));
        }));
      if(deletionFlight.current===session)deletionFlight.current=null;
      await confirmDeletion(saved,true);
    } catch(error){showDeleteError(error,questId,txHash,signatureReceived);}
    finally {if(deletionFlight.current===session)deletionFlight.current=null;}
  }
  function dismiss(){
    if(processing())return;
    const verified=verifiedDeletion.current;
    verifiedDeletion.current=null;
    if(key && transaction?.operation==="delete" && transaction.stage==="confirmed" && transaction.txHash){
      try {
        if(verified?.key!==key || verified.receipt.txHash!==transaction.txHash)throw new Error("Check this deletion again.");
        archiveDeletion(key,verified.receipt);
      }
      catch(error){showDeleteError(error,transaction.questId,transaction.txHash);return;}
    }
    setTransaction(null);
  }
  const submit=async (input:{campaign:CampaignDisplay;identity:ContributorIdentity;quest:QuestDataLike;responses:ContributorResponses;richFields?:ReadonlySet<number>;editing:boolean;name:string}) => {
    if (!sameSession() || processing() || recoverSubmission() || hasDeletion()) return;
    if (unresolved.current) {setTransaction({...unresolved.current,stage:"error",minimized:false,error:"A submitted transaction is still awaiting confirmation. Retry confirmation before sending another response."});return;}
    inFlight.current=session; cancelled.current=false; canCancel.current=true; retryConfirmation.current=null;
    const capturedSigner=signer;
    const capturedClient=capturedSigner?.client;
    let signatureReceived=false;
    const questId=Number(input.quest.quest_id);
    const assertIdentity=async () => {
      const message="The wallet changed or submission was cancelled. Reopen this quest with the current wallet.";
      if (qa && (!sameSession() || capturedSigner?.client!==capturedClient || input.campaign.typeId!==qa.campaign || input.identity.protocolHash!==qa.identity.protocolHash || input.identity.lockHash!==qa.identity.lockHash)) throw new Error(message);
      if (!capturedSigner || currentSigner.current!==capturedSigner || capturedSigner!==input.identity.signer || cancelled.current) throw new Error(message);
      const address=await capturedSigner.getRecommendedAddressObj();
      if ((qa && (!sameSession() || capturedSigner.client!==capturedClient)) || cancelled.current || currentSigner.current!==capturedSigner || address.script.hash().toLowerCase()!==input.identity.lockHash.toLowerCase()) throw new Error(message);
    };
    const readFacts=async () => {
      if(qa && (!sameSession() || readSubmissionAttempt(qa)))throw new Error("The wallet changed or a previous submission needs confirmation.");
      await assertIdentity();
      const facts=await refreshContributorFacts(capturedSigner!,input.campaign.typeId as ccc.Hex,input.identity.protocolHash);
      await assertIdentity();
      const capabilities=contributorCapabilities(facts.campaign,facts.protocol,facts.identity,facts.eligibility.eligible,questId,facts.protocolCell);
      if (!(input.editing ? capabilities.canEditSubmission : capabilities.canSubmitQuest)) throw new Error("This quest can no longer be submitted or edited. Reload to check its approval, deadline, eligibility and submission status.");
      if(input.editing){
        const original=contributorQuestState(input.campaign,input.identity,questId).submission;
        const current=contributorQuestState(facts.campaign,facts.identity,questId).submission;
        if(input.identity.userTypeId?.toLowerCase()!==facts.identity.userTypeId?.toLowerCase() || !original || !current || ccc.stringify(original)!==ccc.stringify(current))throw new Error("Your saved response changed. Reload its latest version before editing.");
      }
      const freshQuest=facts.campaign.quests.find(quest=>Number(quest.quest_id)===questId);
      const originalQuest=input.campaign.quests.find(quest=>Number(quest.quest_id)===questId);
      if (!freshQuest || ccc.stringify(freshQuest.metadata)!==ccc.stringify(originalQuest?.metadata) || ccc.stringify(freshQuest.sub_tasks)!==ccc.stringify(originalQuest?.sub_tasks)) throw new Error("This quest was updated. Reload its current requirements before submitting.");
      if (!facts.identity.userTypeId && !input.name.trim()) throw new Error("Enter a display name to create your profile.");
      return facts;
    };
    const check=()=>qa
      ? checkBeforeSend("submission",readFacts,signatureReceived,()=>sameSession() && !cancelled.current)
      : readFacts();
    try {
      setTransaction({stage:"uploading",questId,minimized:false,walletStarted:false});
      if (Object.keys(validateContributorResponses(contributorTasks(input.quest.sub_tasks),input.responses,input.richFields)).length) throw new Error("Complete the required responses before submitting.");
      await check();
      if(cancelled.current)return;
      const result=await storeSubmission.mutateAsync({campaignTypeId:input.campaign.typeId!,questId,userAddress:input.identity.address,content:buildContributorSubmission(contributorTasks(input.quest.sub_tasks),input.responses),timestamp:Date.now()});
      if(qa && sameSession() && !cancelled.current){
        setTransaction(current=>current ? {...current,stage:"signing",neventId:result.neventId,verifiedCopies:result.verifiedRelays.length}:null);
      }
      const facts=await check();
      if(cancelled.current)return;
      if(!qa)setTransaction({stage:"signing",questId,minimized:false,walletStarted:false,neventId:result.neventId,verifiedCopies:result.verifiedRelays.length});
      // CCC awaits preparation before opening the wallet. Guard signOnlyTransaction
      // after that await, and close cancellation at the client's actual RPC send.
      const original=facts.identity.signer;
      let attempted:SubmissionAttempt|undefined;
      const writer=qa ? new ccc.ClientPublicTestnet({url:qa.rpc,fallbacks:[],timeout:12_000}) : undefined;
      const guardedSigner=createContributorSigner(original,check,tx=>{
        if(cancelled.current)throw new Error("Submission cancelled before broadcast.");
        if(qa){
          if(!sameSession() || original.client!==capturedClient)throw new Error("The connected wallet changed. Nothing was sent.");
          attempted=saveSubmissionAttempt(qa,questId,result.neventId,tx);
        }
        canCancel.current=false;
        setTransaction(current=>current ? {...current,stage:"broadcasting",txHash:attempted?.txHash}:null);
      },true,writer,qa ? {
        onSigning(){
          if(!sameSession() || cancelled.current || original.client!==capturedClient)throw new Error("The wallet changed or submission was cancelled.");
          setTransaction(current=>current ? {...current,walletStarted:true}:null);
        },
        onSigned(){
          if(!sameSession() || cancelled.current)return;
          signatureReceived=true;
          setTransaction(current=>current ? {...current,walletStarted:true,signatureReceived:true}:null);
        },
      } : ()=>setTransaction(previous=>previous ? {...previous,walletStarted:true} : null));
      const service=new UserService(guardedSigner,ccc.hexFrom(facts.protocol.protocol_config.script_code_hashes.ckb_boost_user_type_code_hash),facts.identity.protocolHash,true);
      const send=()=>service.submitQuestWithAutoCreate(input.campaign.typeId as ccc.Hex,questId,result.neventId,facts.protocolCell,facts.identity.userTypeId ? undefined : {name:input.name.trim()});
      const {txHash}=await exclusiveWrite(send);
      if(qa){
        if(!sameSession())return;
        if(!attempted || attempted.txHash!==txHash)throw new Error("Unexpected submission response. Check the original transaction.");
        setTransaction(current=>current ? {...current,stage:"submitted"}:null);
        await original.client.waitTransaction(txHash,Math.max(6,confirmationTarget)-1,300_000,2_000);
        await checkOriginal(attempted);
        return;
      }
      canCancel.current=false;
      const confirm=async () => {
        unresolved.current={stage:"submitted",questId,txHash,neventId:result.neventId,verifiedCopies:result.verifiedRelays.length,minimized:false,walletStarted:true};
        setTransaction(current=>({...current!,stage:"submitted",txHash,error:undefined,walletStarted:true,cancelling:undefined}));
        const committed=await original.client.waitTransaction(txHash,confirmationTarget,300_000,2_000);
        if (!committed) throw new Error("The transaction has not been confirmed yet. Check its status before retrying confirmation.");
        unresolved.current=null;
        setTransaction(current=>({...current!,stage:"confirmed",txHash,error:undefined,walletStarted:true}));
        if (currentSigner.current===capturedSigner) submissionConfirmed();
      };
      retryConfirmation.current=confirm;
      await confirm();
    } catch(error) {if(!qa || sameSession())setTransaction(current=>current ? {...current,stage:"error",checking:false,error:error instanceof Error ? error.message : "Submission failed. Your draft is still available."} : null);}
    finally {
      if(inFlight.current===session){
        if(cancelled.current && canCancel.current && mounted.current)setTransaction(null);
        canCancel.current=false;
        inFlight.current=null;
      }
    }
  };
  async function retry(){
    if(processing())return;
    if(transaction?.operation==="delete"){
      if(!key || !transaction.txHash)return;
      try {
        const saved=readDeletion(key);
        if(!saved || saved.txHash!==transaction.txHash)throw new Error("The deletion receipt changed. Reload this campaign.");
        await confirmDeletion(saved);
      } catch(error){showDeleteError(error,transaction.questId,transaction.txHash);}
      return;
    }
    if(!sameSession() || (!qa && !retryConfirmation.current))return;
    inFlight.current=session;
    try {
      if(qa){
        const saved=readSubmissionAttempt(qa);
        if(!saved || saved.txHash!==transaction?.txHash || saved.questId!==transaction.questId)throw new Error("The submission receipt changed. Refresh this campaign.");
        await checkOriginal(saved);
      }else await retryConfirmation.current!();
    }
    catch(error){if(sameSession())setTransaction(current=>current ? {...current,stage:"error",checking:false,error:error instanceof Error ? error.message:"Confirmation is unavailable."}:null);}
    finally{if(inFlight.current===session)inFlight.current=null;}
  }
  // Hide the previous wallet's receipt while the replacement identity resolves.
  // Its saved hash remains available when the original contributor reconnects.
  const visible=switched || (previous.submitKey && !submitKey) ? null : transaction;
  // Another tab can finish checking a saved attempt. Losing the receipt
  // alone is not proof of success. Keep its hash and offer a fresh read.
  const receiptKey=visible?.operation==="delete" ? key : submitKey;
  const pendingHash=visible?.stage==="error" || (visible?.stage==="submitted" && visible.checking===false)
    ? visible.txHash : undefined;
  useEffect(()=>{
    if(!receiptKey || !pendingHash || visible?.receiptChanged)return;
    const compare=(event?:StorageEvent)=>{
      if(event && event.key!==null && event.key!==receiptKey)return;
      try {
        const raw=localStorage.getItem(receiptKey);
        if(raw && JSON.parse(raw)?.txHash===pendingHash)return;
      } catch {return;}
      setTransaction(tx=>tx?.txHash===pendingHash && (tx.stage==="error" || (tx.stage==="submitted" && tx.checking===false))
        ? {...tx,stage:"error",receiptChanged:true,message:undefined,error:"This transaction receipt changed. Refresh the campaign to see its current status."}
        : tx);
    };
    window.addEventListener("storage",compare);
    compare();
    return ()=>window.removeEventListener("storage",compare);
  },[receiptKey,pendingHash,visible?.receiptChanged]);
  const busy=visible?.stage==="uploading" || visible?.stage==="signing" || visible?.stage==="broadcasting" || visible?.stage==="submitted";
  return {transaction:visible,submit,busy,deleteEnabled:Boolean(key),deleteSubmission,dismiss,retry,
    minimize:()=>setTransaction(current=>current ? {...current,minimized:!current.minimized}:null),
    cancel:()=>{
      if(!canCancel.current || transaction?.operation==="delete" ||
         (transaction?.stage!=="uploading" && transaction?.stage!=="signing"))return;
      cancelled.current=true;
      // The wallet owns the prompt. Stay busy until it returns, then discard
      // any late signature before the client can send the transaction.
      setTransaction(current=>current ? {...current,cancelling:true,minimized:false} : null);
    }};
}
