"use client";

import { ThemeIcon } from "./theme-icon";
import { subtaskTypeLabel } from "@/lib/revamp/subtask-types";
import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ccc } from "@ckb-ccc/connector-react";
import type { QuestDataLike } from "ssri-ckboost/types";
import { formatQuestPoints } from "@/lib/revamp/campaign-labels";
import { buildCampaignRewards } from "@/lib/revamp/campaign-rewards";
import { contributorCapabilities, contributorQuestState } from "@/lib/revamp/contributor-data";
import type { useContributorCampaign, useContributorSubmit } from "@/lib/revamp/contributor-hooks";
import { contributorDraftKey, contributorFieldKind, contributorTasks, MAX_CONTRIBUTOR_FILE_BYTES, parseContributorResponses, readContributorDraft, validateContributorResponses, type ContributorResponses } from "@/lib/revamp/contributor-model";
import { isNeventReference, unwrapStorageReference } from "@/lib/utils/campaign-nostr-content";
import { RequiredFieldsSubmit, RevampButton, RevampInput, RevampTag } from "./ui";
import { CreationModal } from "./creation-modal";
import { FigmaIcon } from "./figma-icon";
import { SafeEvidenceValue } from "./submission-evidence";
import { ContributorRichText } from "./contributor-rich-text";
import { ContributorEvidencePanel } from "./contributor-evidence";
import { ContributorResponseTextarea } from "./contributor-response-input";
import styles from "./contributor.module.css";
import responseStyles from "./contributor-response.module.css";

const responseDate = new Intl.DateTimeFormat("en-US", {
  month:"short", day:"numeric", year:"numeric", hour:"numeric", minute:"2-digit",
  hour12:true, timeZoneName:"longOffset",
});
function responseTime(ms?: number) {
  if (!ms || ms < 0 || !Number.isFinite(new Date(ms).getTime())) return null;
  const parts=responseDate.formatToParts(ms);
  const field=(key:Intl.DateTimeFormatPartTypes)=>parts.find(item=>item.type===key)?.value ?? "";
  const zone=field("timeZoneName").replace(/^GMT/, "UTC");
  return `${field("month")} ${field("day")}, ${field("year")}, ${field("hour")}:${field("minute")} ${field("dayPeriod").toLowerCase()} ${zone==="UTC" ? "UTC+00:00" : zone}`;
}

export function ContributorQuest({quest,index,expanded,onToggle,data,submission,resultGuard}:{resultGuard?:"checking"|"failed"|"published";quest:QuestDataLike;index:number;expanded:boolean;onToggle:()=>void;data:ReturnType<typeof useContributorCampaign>;submission:ReturnType<typeof useContributorSubmit>}) {
  const {open}=ccc.useCcc();
  const campaign=data.campaign!, protocol=data.protocol!;
  const questId=Number(quest.quest_id);
  const assets=useMemo(()=>buildCampaignRewards({quests:[quest]},data.rewardDisplay).filter(reward=>reward.kind!=="points"),[quest,data.rewardDisplay]);
  const points=<span className={styles.points}><FigmaIcon name="trophy" size={18}/>{formatQuestPoints(quest.points, "public")}</span>;
  const tasks=contributorTasks(quest.sub_tasks);
  const state=contributorQuestState(campaign,data.identity,questId);
  const capabilities=contributorCapabilities(campaign,protocol,data.identity,data.eligible,questId,data.protocolCell);
  const submissionsOpen = capabilities.submissionsOpen && !resultGuard;
  const [editing,setEditing]=useState(false), [responses,setResponses]=useState<ContributorResponses>({}), [name,setName]=useState("");
  const [errors,setErrors]=useState<Record<number,string>>({}), [message,setMessage]=useState<string|null>(null), [fileLoading,setFileLoading]=useState(false);
  const [deleteReview, setDeleteReview] = useState<{
    campaign: typeof campaign;
    identity: typeof data.identity;
    record: typeof state.submission;
  } | null>(null);
  const existing=data.evidence[questId];
  const evidenceError=data.evidenceErrors[questId];
  const contentError=data.contentErrors[questId];
  // User SDK writes submission_timestamp with Date.now() (milliseconds),
  // independently of campaign starting_time/ending_time's Unix seconds.
  const submittedTime=Number(state.submission?.submission_timestamp ?? 0);
  const submittedLabel=responseTime(submittedTime);
  const approvedLabel=state.accepted ? responseTime(data.approvalTimes?.[questId]) : null;
  const key=data.identity ? contributorDraftKey(data.identity.protocolHash,data.identity.lockHash,campaign.typeId!,questId) : null;
  useEffect(()=>{
    setEditing(false);setResponses({});setName("");setErrors({});setMessage(null);
    if (!key || state.submission || state.accepted) return;
    try { const draft=readContributorDraft(localStorage.getItem(key),tasks.length); if (draft) {setResponses(draft);setMessage("Saved progress restored for this wallet.");} } catch { /* A form can be used when local storage is unavailable. */ }
  },[key,Boolean(state.submission),state.accepted]);
  // A retry snapshot is no longer a draft once exactly those answers load
  // from the submitted record. Leave manual saves and newer edits alone.
  useEffect(() => {
    if (!key || !state.submission || !existing || data.evidenceLoading || evidenceError) return;
    try {
      const raw = localStorage.getItem(key);
      if (!raw || JSON.parse(raw)?.source !== "submission") return;
      const snapshot = readContributorDraft(raw, tasks.length);
      const submitted = parseContributorResponses(existing, tasks.length);
      if (snapshot && submitted && tasks.every((_,i)=>(snapshot[i] ?? "") === (submitted[i] ?? "")) &&
          localStorage.getItem(key) === raw) localStorage.removeItem(key);
    } catch { /* Storage can be disabled. Never block evidence display. */ }
  }, [key, state.submission, existing, data.evidenceLoading, evidenceError, tasks.length]);
  const editable=Boolean(data.identity && data.eligible && submissionsOpen && !state.accepted && !contentError && (state.submission ? editing && capabilities.canEditSubmission : editing && capabilities.canSubmitQuest));
  const form=useRef<HTMLFormElement>(null);
  const focusRequest=useRef<"response"|"edit"|null>(null);
  const editButton=useRef<HTMLButtonElement>(null);
  const questHeader=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    if (submissionsOpen || (!editing && !deleteReview)) return;
    setEditing(false);setErrors({});setMessage(null);
    // At the deadline the active editor or deletion dialog disappears. Leave unrelated focus intact.
    if (document.activeElement===document.body) questHeader.current?.focus();
  },[submissionsOpen,editing,deleteReview]);
  useEffect(()=>{
    if (editable && focusRequest.current==="response")
      form.current?.querySelector<HTMLInputElement|HTMLTextAreaElement>("input:not([type=hidden]), textarea")?.focus();
    if (!editable && focusRequest.current==="edit") editButton.current?.focus();
    focusRequest.current=null;
  },[editable]);
  const shown=state.submission && !editable ? parseContributorResponses(existing ?? "",tasks.length) ?? {} : responses;
  const started=editing || Object.values(responses).some(Boolean);
  const status=state.accepted ? "Approved" : state.submission ? "Under review" : started ? "In progress" : "Not started";
  const statusTone=state.accepted ? "green" : state.submission ? "amber" : started ? "violet" : "neutral";
  const reference=state.submission?.submission_content ? unwrapStorageReference(state.submission.submission_content) : "";
  const showEvidence=!editable && reference.startsWith("nevent1");
  const showingConfirmation=submission.transaction?.stage==="confirmed" && !submission.transaction.operation && submission.transaction.questId===questId;
  const pendingReceipt=submission.transaction?.stage==="error" && submission.transaction.txHash
    ? submission.transaction : null;
  const busy=submission.busy || fileLoading || Boolean(pendingReceipt);
  const sending=submission.busy && submission.transaction?.questId===questId && !submission.transaction.operation;
  // The dialog belongs only to the exact record and wallet that opened it.
  const deadline = Number(quest.completion_deadline ?? 0);
  const canDelete = submissionsOpen && (deadline === 0 || deadline * 1000 > Date.now()) && Boolean(submission.deleteEnabled && state.submission && !state.accepted && !editing &&
    capabilities.canDeleteSubmission && data.identity && !data.accountLoading && !data.accountError &&
    !contentError && !evidenceError && !data.evidenceLoading && !busy);
  const reviewingDelete = canDelete && expanded && deleteReview?.campaign === campaign &&
    deleteReview.identity === data.identity && deleteReview.record === state.submission;
  useEffect(() => {
    if (!reviewingDelete) setDeleteReview(null);
  }, [reviewingDelete]);
  function confirmDelete() {
    if (!reviewingDelete || !data.identity) return;
    setDeleteReview(null);
    void submission.deleteSubmission({campaign, identity:data.identity, quest});
  }
  const invalidResponses=Object.keys(validateContributorResponses(tasks,responses)).length>0;
  const missingName = !data.identity?.userTypeId && !name.trim();
  const invalid = invalidResponses || missingName;
  const nameError = message === "Enter a display name to create your profile.";
  useEffect(()=>{if(!invalidResponses && message==="Complete all required fields.")setMessage(null);},[invalidResponses,message]);
  useEffect(()=>{if(!expanded){setEditing(false);setErrors({});}},[expanded]);
  useEffect(()=>{const remaining=validateContributorResponses(tasks,responses);setErrors(previous=>{const next=Object.fromEntries(Object.entries(previous).filter(([field])=>Boolean(remaining[Number(field)])));return Object.keys(next).length===Object.keys(previous).length?previous:next;});},[responses,tasks]);
  const cancel=()=>{focusRequest.current="edit";setEditing(false);setErrors({});if(state.submission)setResponses({});setMessage(null);};
  function start() {
    setErrors({});setMessage(null);
    if (state.submission) {const parsed=parseContributorResponses(existing ?? "",tasks.length);if(!parsed){setMessage("Your existing evidence must load successfully before it can be edited.");return;}setResponses(parsed);}
    focusRequest.current="response";
    setEditing(true);
  }
  function saveProgress(){if(!key)return;try{localStorage.setItem(key,JSON.stringify({version:1,responses,updatedAt:Date.now()}));setMessage("Progress saved on this device for this wallet.");}catch{setMessage("Unable to save progress on this device. Your current responses remain in the form.");}}
  async function attachFile(file:File|undefined,field:number){
    if(!file)return;
    if(!file.size || file.size>MAX_CONTRIBUTOR_FILE_BYTES){setErrors(previous=>({...previous,[field]:"Choose a non-empty file up to 10 MB."}));return;}
    setFileLoading(true);
    try {const dataUrl=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(new Error("Unable to read this file."));reader.readAsDataURL(file);});setResponses(previous=>({...previous,[field]:JSON.stringify({format:"ckboost-file",name:file.name,type:file.type || "application/octet-stream",size:file.size,data_url:dataUrl})}));setErrors(previous=>{const next={...previous};delete next[field];return next;});}
    catch{setErrors(previous=>({...previous,[field]:"Unable to read this file. Try again."}));}finally{setFileLoading(false);}
  }
  async function handleSubmit(event:FormEvent){
    event.preventDefault();
    if(busy || !editable)return;
    const validation=validateContributorResponses(tasks,responses);
    if(Object.keys(validation).length)setMessage("Complete all required fields.");else if(missingName)setMessage("Enter a display name to create your profile.");else setMessage(null);
    setErrors(validation);
    if(Object.keys(validation).length || !data.identity || !editable || missingName)return;
    if(key){try{localStorage.setItem(key,JSON.stringify({version:1,source:"submission",responses,updatedAt:Date.now()}));}catch{/* The submission remains usable if storage is full. */}}
    await submission.submit({campaign,identity:data.identity,quest,responses,editing:Boolean(state.submission),name});
  }
  const {short_description:summary,long_description:details}=quest.metadata;
  return <article className={styles.quest} data-editing={editable || undefined} data-submitted={Boolean(state.submission) || undefined}>
    <button ref={questHeader} className={styles.questHeader} aria-expanded={expanded} aria-controls={`quest-${questId}-body`} onClick={onToggle}>
      <ThemeIcon className={`${styles.caret} ${expanded?styles.caretOpen:""}`} name="contributor-caret" size={24}/>
      <span className={styles.questHeading}>
        <span className={styles.questLabel}>Quest #{index+1}</span><strong>{quest.metadata.title || `Quest ${index+1}`}</strong>
        {assets.length>0&&<span className={styles.questRewards}>
          {points}
          {assets.map(reward=><span className={styles.points} key={reward.key}><FigmaIcon name={reward.kind==="ckb"?"ckb":"udt"} size={16}/>{reward.amount} {reward.label}</span>)}
        </span>}
      </span>
      <span className={styles.questMeta}>
        <RevampTag pill tone={statusTone} className={statusTone==="neutral" ? styles.notStarted : undefined}>{status}</RevampTag>
        {assets.length===0&&points}
      </span>
    </button>
    {expanded && <div id={`quest-${questId}-body`}>
      <div className={styles.questDescription}>
        {summary && <ContributorRichText content={summary}/>}
        {details && details!==summary && !isNeventReference(details) && <ContributorRichText content={details}/>}
      </div>
      {contentError && <div className={styles.prerequisite} role="alert">{contentError}<RevampButton variant="secondary" size="small" onClick={data.reload}>Retry quest content</RevampButton></div>}
      {state.submission && (data.evidenceLoading || evidenceError) && <div className={styles.prerequisite} role={evidenceError?"alert":"status"}>{evidenceError || "Loading your submitted responses…"}{evidenceError && <RevampButton variant="secondary" size="small" onClick={data.reload}>Retry evidence</RevampButton>}</div>}
      <form ref={form} onSubmit={handleSubmit} noValidate data-pending-evidence={showEvidence && !state.accepted && !showingConfirmation || undefined}>
        <div className={styles.fields} data-sending={sending || undefined}>
          {showEvidence && <ContributorEvidencePanel reference={reference} verified={!data.evidenceLoading && !evidenceError && typeof existing==="string"}/>}
          {(editable || state.submission) && <h3 className={styles.responsesHeading}>Subtask responses</h3>}
          {tasks.map((task,field)=>{
          const kind=contributorFieldKind(task), id=`quest-${questId}-response-${field}`;
          const typeLabel=subtaskTypeLabel(task.type) ?? {text:"Text",link:"Link",social:"Social",file:"File"}[kind];
          return <section className={styles.field} key={field}><div className={styles.fieldHeader}><span className={styles.number}>{String(field+1).padStart(2,"0")}</span><div className={styles.fieldBody}>
            <div className={styles.fieldTitle}><label htmlFor={editable?id:undefined}>{task.title || `Task ${field+1}`}{editable && task.required_response===true && <span className={styles.required} aria-label="required">*</span>}</label><RevampTag className={styles.responseType}>{typeLabel}</RevampTag></div>
            {task.description && <div className={styles.fieldDescription}><ContributorRichText content={task.description}/></div>}{task.proof_required && <p className={styles.proof}>{task.proof_required}</p>}
            </div></div>{(editable || state.submission) && <div className={`${styles.fieldResponse} ${responseStyles.response}`}>
            {editable ? <>
              {kind==="text" ? <ContributorResponseTextarea compact={Boolean(state.submission || errors[field])} id={id}
                placeholder="Write your response…" value={responses[field] ?? ""} disabled={busy} aria-required={task.required_response===true}
                aria-invalid={Boolean(errors[field])} aria-describedby={errors[field]?`${id}-error`:undefined}
                onChange={event=>setResponses(previous=>({...previous,[field]:event.target.value}))}/>
                : <RevampInput id={id} type={kind==="link"?"url":"text"} value={kind==="file" && (responses[field] ?? "").startsWith("{") ? "" : responses[field] ?? ""} disabled={busy} placeholder={kind==="social"?"@your_handle":"https://"} aria-required={task.required_response===true} aria-invalid={Boolean(errors[field])} aria-describedby={errors[field]?`${id}-error`:undefined} onChange={event=>setResponses(previous=>({...previous,[field]:event.target.value}))}/>}
              {kind==="file" && <><div className={styles.file}><input aria-label={`Attach file for ${task.title || `Task ${field+1}`}`} type="file" disabled={busy} onChange={event=>void attachFile(event.target.files?.[0],field)}/><span className={styles.label}>File or public link · maximum 10 MB</span></div>{(responses[field] ?? "").startsWith("{") && <SafeEvidenceValue value={responses[field]}/>}</>}
            </> : state.submission && !data.evidenceLoading && !evidenceError ? <div className={styles.responseValue} data-multiline={kind==="text" || undefined}><SafeEvidenceValue value={shown[field] ?? ""} type={task.type}/></div> : null}
            {errors[field] && <p className={styles.error} id={`${id}-error`} role="alert">
              {errors[field]==="This response is required." ? "This field is required." : errors[field]}
            </p>}
          </div>}
          {!submissionsOpen && !state.submission && !contentError &&
            <p className={styles.closedResponse} aria-hidden="true">Answer</p>}
          </section>;
        })}</div>
        {data.accountLoading && <p className={styles.prerequisite}><LoadingSkeleton label="Checking your current wallet profile and eligibility…" lines={3}/></p>}
        {data.accountError && <div className={styles.prerequisite} role="alert">{data.accountError}<RevampButton variant="secondary" size="small" onClick={data.reload}>Retry profile</RevampButton></div>}
        {!resultGuard && data.identity && !data.eligible && <p className={styles.prerequisite}>Complete {data.missing.length?data.missing.join(", "):"the campaign verification requirements"} on your <Link href="/profile">profile</Link> before contributing.</p>}
        {editable && !data.identity?.userTypeId && <div className={styles.prerequisite}><strong>Create your profile with this submission</strong><label htmlFor={`quest-${questId}-name`}>Display name *</label><RevampInput id={`quest-${questId}-name`} value={name} maxLength={80} aria-required="true" aria-invalid={nameError}
          aria-describedby={nameError ? `quest-${questId}-name-error` : undefined} disabled={busy}
          onChange={event=>{setName(event.target.value);if(nameError && event.target.value.trim())setMessage(null);}}/>
          {nameError && <p className={styles.error} id={`quest-${questId}-name-error`} role="alert">{message}</p>}</div>}
        {resultGuard && <p role="status" className={styles.prerequisite}>
          {resultGuard==="published" ? "Results are published. This quest is read-only."
            : resultGuard==="checking" ? "Checking campaign results. Responses are read-only for now."
            : "Responses are read-only until campaign results can be verified."}
        </p>}
        {message && !nameError && message!=="Complete all required fields." && <p className={styles.message} role="status">{message}</p>}
        <div className={`${styles.questFooter} ${responseStyles.footer}`} data-submitted={Boolean(state.submission) || undefined}>
        {submittedLabel && <p className={styles.submissionTime}>Last submitted on {submittedLabel}</p>}
        <div className={styles.questActions}>
          {canDelete && <RevampButton className={styles.deleteButton} variant="secondary" intent="danger"
            onClick={()=>setDeleteReview({campaign,identity:data.identity,record:state.submission})}>
            <FigmaIcon name="trash" size={16}/>Delete submission
          </RevampButton>}
          {pendingReceipt && submissionsOpen && !state.accepted
            ? <p role="status" className={styles.message}>Check the transaction for Quest #{pendingReceipt.questId} in the progress panel before making changes.</p>
            : editable ? <>
            {!sending && (state.submission
              ? <RevampButton variant="secondary" disabled={busy} onClick={cancel}>Cancel</RevampButton>
              : <RevampButton variant="secondary" disabled={busy} onClick={saveProgress}>Save progress</RevampButton>)}
            <RequiredFieldsSubmit className={styles.submitButton} loading={sending || fileLoading}
              disabled={busy} aria-disabled={invalid || undefined} incomplete={invalid}
              pinned={message==="Complete all required fields."}>
              {sending?"Submitting…":state.submission?"Save changes":"Submit quest"}
            </RequiredFieldsSubmit>
          </> : !data.signer && submissionsOpen ? <RevampButton onClick={open}>Connect wallet</RevampButton>
            : state.submission ? submissionsOpen && capabilities.canEditSubmission && !contentError && !evidenceError && !data.evidenceLoading &&
              <RevampButton ref={editButton} className={responseStyles.editButton} variant="secondary" disabled={submission.busy} onClick={start}>
                {showingConfirmation && <span className={responseStyles.editIcon} aria-hidden="true" />}
                Edit submission
              </RevampButton>
            : submissionsOpen && capabilities.canSubmitQuest && !contentError && <RevampButton className={styles.startQuest} disabled={submission.busy} onClick={start}>Start quest</RevampButton>}
          {state.accepted && <p className={styles.approvedNote}>{approvedLabel ? `Approved on ${approvedLabel}` : "Approved on chain"}</p>}
        </div></div>
      </form>
      {reviewingDelete && <CreationModal open kind="compact" title="Delete submission?"
        description="This removes your current submission from review on CKB Testnet. Earlier transactions and any published Nostr content remain public. Your wallet will show the network fee."
        onClose={()=>setDeleteReview(null)}>
        <dl className={styles.deleteDetails}>
          <div><dt>Campaign</dt><dd>{campaign.title}</dd></div>
          <div><dt>Quest #{index+1}</dt><dd>{quest.metadata.title}</dd></div>
          {submittedLabel && <div><dt>Last submitted</dt><dd>{submittedLabel}</dd></div>}
          <div><dt>Signing wallet</dt><dd>{data.identity?.address}</dd></div>
        </dl>
        <div className={styles.deleteActions}>
          <RevampButton variant="secondary" onClick={()=>setDeleteReview(null)}>Cancel</RevampButton>
          <RevampButton intent="danger" onClick={confirmDelete}>Continue to wallet</RevampButton>
        </div>
      </CreationModal>}
    </div>}
  </article>;
}
