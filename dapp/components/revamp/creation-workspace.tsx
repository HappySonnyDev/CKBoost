"use client";
import {useContext} from "react";
import {QueryClientContext} from "@tanstack/react-query";
import {invalidateCampaignReads} from "@/lib/revamp/campaign-read-cache";
import { moveItem } from "./reorder-handle";
import { ThemeIcon } from "./theme-icon";
import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import {RichTextEditor} from "./rich-text-editor";
import {useCampaignMutationState} from "@/lib/revamp/use-campaign-mutation";

import { memo, type ComponentProps, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import Link from "next/link";
import {Breadcrumb} from "./breadcrumb";
import {useIsMobile} from "@/hooks/use-mobile";
import { useRouter } from "next/navigation";
import { CreationModal, QuestDeleteDialog } from "./creation-modal";
import {CreationDeadlineReview, type DeadlineAction} from "./creation-deadline-review";
import {readRewardQaDeadlineReceipt} from "@/lib/revamp/reward-qa-receipt";
import {reviewRewardQaDeadline} from "@/lib/revamp/reward-qa-deadline";
import {REWARD_QA_PROTOCOL} from "@/lib/revamp/reward-qa-scope";
import { CreationDraftDialog, CreationTemplatesMenu, SaveTemplateDialog, LeaveCampaignDialog } from "./creation-draft-controls";
import { creationBlocker } from "./creation-blocker";
import { ccc } from "@ckb-ccc/connector-react";
import { CampaignData, ConnectedTypeID } from "ssri-ckboost/types";
import { usePendingTransactions } from "@/lib/providers/pending-transaction-provider";
import { useNostrFetch } from "@/hooks/use-nostr-fetch";
import { useNostrStorage } from "@/hooks/use-nostr-storage";
import { deploymentManager } from "@/lib/ckb/deployment-manager";
import { getQuestContentNeventId, mergeQuestContentPayload, unwrapStorageReference } from "@/lib/utils/campaign-nostr-content";
import { getCampaignCapabilities } from "@/lib/revamp/campaign-permissions";
import { useCreationAuthorization } from "@/lib/revamp/creation-access";
import { useCreationSubmissionCheck } from "@/lib/revamp/creation-submission-check";
import { creationDateInput } from "@/lib/revamp/creation-content";
import { applyCreationTemplate, cloneCreation, creationFromCampaign, creationScheduleUnix, getCreationQuestDeletionReason, newCreationModel, newCreationQuest, validateCreation, type CreationErrors, type CreationModel, type CreationQuest } from "@/lib/revamp/creation-model";
import { creationStorageKey, discardCreationChanges, readCreationStore, removeCreationDraft, saveCreationDraft, saveCreationTemplate, type CreationDraftRecord, type CreationTemplateRecord } from "@/lib/revamp/creation-store";
import { LaunchDock, type Launch } from "./creation-launch-dock";
import { publishCreation } from "@/lib/revamp/creation-publish";
import { RevampSiteShell } from "./site-shell";
import { useRevampSnackbar } from "./snackbar";
import { RevampAlert, RevampButton, RevampInput, RevampSelect } from "./ui";

import { CreationAsset, CreationField, CreationQuestEditor, creationDifficulties } from "./creation-quest-editor";
import { CreationCategories } from "./creation-categories";
import { CreationPreview } from "./creation-preview";
import type { CampaignRewardDisplay } from "@/lib/revamp/campaign-rewards";
import { CreationDateTimeField, CreationTimeZoneSelect } from "./creation-schedule";
import {CreationFundingSummary} from "./creation-rewards";
import {creationRewardCatalog,creationRewardsEnabled} from "@/lib/revamp/creation-reward-funding";
import {CREATION_CKB,type CreationRewardAsset} from "@/lib/revamp/creation-rewards";
import {CampaignReviewersEditor} from "./campaign-reviewers-editor";
import {reviewerPermissionsEnabled} from "@/lib/revamp/reviewer-access-code";
import {sectionOneRewardDraft,sectionThreeDeadlineDraft,sectionFourFundingDraft} from "@/lib/revamp/creation-reward-acceptance";
import styles from "./creation-workspace.module.css";

type Tab="overview"|"quests"|"permission";
type Modal="save-draft"|"drafts"|"templates"|"save-template"|"leave"|"delete"|"replace"|"review-launch"|null;
const launchNotice="Launching requires a wallet signature. Public listing depends on platform approval.";
function CampaignRules({rules, onChange}: {rules: string[]; onChange: (rules: string[]) => void}) {
  // The initial empty input is already a row, even before the user types.
  const rows = rules.length ? rules : [""];
  const list = useRef<HTMLDivElement>(null);
  const focusRow = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (focusRow.current === null) return;
    list.current?.querySelectorAll("input")[focusRow.current]?.focus();
    focusRow.current = null;
  }, [rules]);

  function remove(index: number) {
    focusRow.current = Math.max(0, Math.min(index, rows.length - 2));
    onChange(rows.filter((_, i) => i !== index));
  }

  return <div className={styles.rules} ref={list}>
    {rows.map((rule, index) => <div className={styles.rule} key={index}>
      <RevampInput aria-label={`Campaign rule ${index + 1}`} value={rule}
        onChange={event => onChange(rows.map((value, i) => i === index ? event.target.value : value))}
        placeholder="e.g. Must have participated in other Fiber campaigns."/>
      {(rows.length > 1 || rule) && <button type="button" className={styles.iconButton}
        aria-label={`Remove rule ${index + 1}`} onClick={() => remove(index)}>
        <CreationAsset name="close"/>
      </button>}
    </div>)}
    <button type="button" className={styles.textButton} onClick={() => {
      focusRow.current = rows.length;
      onChange([...rows, ""]);
    }}><CreationAsset name="plus"/>Add rule</button>
  </div>;
}

const signature=(value:unknown)=>JSON.stringify(value,(_key,item)=>typeof item==="bigint"?item.toString():item);
// Submission scans change editor constraints, not the campaign to publish.
function editSignature(model: CreationModel) {
  return signature({...model, quests: model.quests.map(quest => ({
    ...quest, requiredLocked: undefined, deletionBlockedReason: undefined,
  }))});
}

const message=(error:unknown)=>error instanceof Error?error.message:"This action could not be completed. Please try again.";



// Only display event identifiers returned by the storage layer. A recovered
// receipt may predate the references field or contain unrelated local data.
function eventReferences(value: unknown): NonNullable<Launch["references"]> {
  if (!Array.isArray(value)) return [];
  return value.filter(row=>row && typeof row.label==="string" && /^(Campaign (cover|description)|Quest [1-9]\d*)$/.test(row.label)
    && typeof row.id==="string" && /^nevent1[a-z0-9]+$/i.test(row.id));
}

type WorkspaceProps = {campaignTypeId?: string; manage?: boolean};

export function CreationWorkspace(props: WorkspaceProps) {
  // QA feature checks validate the deployment manifest. Keep them and the
  // navigation outside the component that updates on each field change.
  return <RevampSiteShell>
    <CampaignEditor key={props.campaignTypeId} {...props} rewardCreation={!props.campaignTypeId && creationRewardsEnabled()}
      granularReviewers={reviewerPermissionsEnabled()} />
  </RevampSiteShell>;
}

const noErrors: CreationErrors = {};
const CampaignDescription = memo(RichTextEditor);

type QuestRowProps = Omit<ComponentProps<typeof CreationQuestEditor>, "onMove" | "onDelete"> & {
  move: (index: number, to: number) => void;
  remove: (id: number, confirm: boolean) => void;
};

const QuestRow = memo(function QuestRow({move, remove, savedQuest, ...props}: QuestRowProps) {
  return <CreationQuestEditor {...props}
    savedQuest={savedQuest?.title.trim() ? savedQuest : undefined}
    onMove={to=>move(props.index,to)} onDelete={confirm=>remove(props.quest.id,confirm)} />;
});

function nextScheduleMinute() {
  return (Math.floor(Date.now()/60000)+1)*60;
}

function CampaignEditor({campaignTypeId, manage=false, rewardCreation, granularReviewers}: WorkspaceProps & {
  rewardCreation: boolean;
  granularReviewers: boolean;
}) {
  const campaignCache = useContext(QueryClientContext);
  const {client,open}=ccc.useCcc();
  const signer=ccc.useSigner();
  const {fetchSubmission}=useNostrFetch();
  const {storeCampaignContent}=useNostrStorage();
  const pending=usePendingTransactions();
  const router=useRouter();
  const [editScope, setEditScope] = useState<string | null>(null);
  const [focusError, setFocusError] = useState<{key:string; label?:string}>();
  const [formVersion, setFormVersion] = useState(0);
  const [model,setModel]=useState<CreationModel>(()=>newCreationModel());
  const [base,setBase]=useState<CreationModel>(()=>newCreationModel());
  const [draftId,setDraftId]=useState("");
  const [loadedScope,setLoadedScope]=useState<string|null>(null);
  const [loading,setLoading]=useState(Boolean(campaignTypeId));
  const [loadError,setLoadError]=useState<string|null>(null);
  const [loadAttempt,setLoadAttempt]=useState(0);
  const authorization=useCreationAuthorization(campaignTypeId,loadAttempt);
  const protocol={protocolCell:authorization.snapshot?.protocolCell??null,protocolData:authorization.snapshot?.protocolData??null,error:authorization.error??null};
  const [publishedEdit,setPublishedEdit]=useState<string|null>(null);
  const unchangedEdit=useMemo(()=>Boolean(campaignTypeId && granularReviewers &&
    publishedEdit !== null && editSignature(model) === publishedEdit),
    [campaignTypeId,granularReviewers,model,publishedEdit]);
  const [rewardAssets,setRewardAssets]=useState<CreationRewardAsset[]>([CREATION_CKB]);
  useEffect(()=>{let cancelled=false;setRewardAssets([CREATION_CKB]);if(rewardCreation&&protocol.protocolData)void creationRewardCatalog(protocol.protocolData).then(assets=>{if(!cancelled)setRewardAssets(assets);}).catch(failure=>{if(!cancelled)setError(message(failure));});return()=>{cancelled=true;};},[rewardCreation,protocol.protocolData]);
  const [submissionAttempt,setSubmissionAttempt]=useState(0);
  const [tab,setTab]=useState<Tab>("overview");
  const [dirty,setDirty]=useState(false);
  // A local draft can differ from the live version even after it was saved.
  const promptOnLeave=dirty && (!campaignTypeId || !granularReviewers || signature(model)!==signature(base));
  const [autosaved,setAutosaved]=useState(false);
  const [notice,setNotice]=useState<string|null>(null);
  const {show,clear,snackbar}=useRevampSnackbar();
  const [error,setError]=useState<string|null>(null);
  const [inspected,setInspected]=useState<string[]>([]);
  const [modal,setModal]=useState<Modal>(null);
  const [drafts,setDrafts]=useState<CreationDraftRecord[]>([]);
  const [templates,setTemplates]=useState<CreationTemplateRecord[]>([]);
  const categorySuggestions=useMemo(()=>[
    ...base.categories,
    ...drafts.flatMap(record=>record.autosaved?.categories??record.saved?.categories??[]),
    ...templates.flatMap(record=>record.model?.categories??[]),
  ],[base.categories,drafts,templates]);
  const [selection,setSelection]=useState("");

  const [replacement,setReplacement]=useState<CreationTemplateRecord|null>(null);
  const [deleting,setDeleting]=useState<number|null>(null);
  const [leaveHref,setLeaveHref]=useState<string | null>("/revamp");
  const [staffMethod,setStaffMethod]=useState("address");
  const [staffInput,setStaffInput]=useState("");
  const [staffAdding,setStaffAdding]=useState(false);
  const [launch,setLaunch]=useState<Launch|null>(null);
  const [deadline,setDeadline]=useState<DeadlineAction|null>(null);
  const [deadlineOpen,setDeadlineOpen]=useState(false);
  const autosaveEnabled=useRef(true);
  // Don't create an empty draft just because a reviewer change was undone.
  const wroteAutosave=useRef(false);
  const accountRef=useRef({signer,hash:""});
  const scopeRef=useRef<string|null>(null);
  const operationRef=useRef(0);
  const cancellableUpload=useRef<number|null>(null);
  const editorRef=useRef(0);
  const editableRef=useRef(false);
  const draftSnapshotRef=useRef<{scope:string;draftId:string;model:CreationModel;dirty:boolean}|null>(null);
  const modelRef=useRef(model);modelRef.current=model;
  const identityHash=authorization.snapshot?.lockHash??null;
  accountRef.current={signer,hash:identityHash??""};
  const protocolType=protocol.protocolCell?.cellOutput.type;
  const protocolHash=useMemo(()=>protocolType?.hash(),[protocolType]);
  const scope=useMemo(()=>identityHash&&protocolHash?creationStorageKey({network:deploymentManager.getCurrentNetwork(),protocol:protocolHash,wallet:identityHash}):null,[identityHash,protocolHash]);
  scopeRef.current=scope;
  const capabilities=authorization.snapshot?.capabilities??getCampaignCapabilities({signerLockHash:null,protocol:null});
  const allowed=campaignTypeId?capabilities.canEditCampaign:capabilities.canCreateCampaign;
  const {checking:checkingResults,message:mutationBlock}=useCampaignMutationState(campaignTypeId&&allowed?authorization.snapshot:null);
  const busy=Boolean(launch&&launch.stage!=="confirmed"&&
    (!launch.error||launch.txHash||launch.stage==="broadcast"||launch.stage==="confirming"));
  const readOnly=Boolean(campaignTypeId && (manage && (!scope || scope!==editScope) || !allowed || mutationBlock));
  const editRoute=Boolean(campaignTypeId && !manage);
  // The new wallet can be authorized one render before the content effect starts.
  // Never mount a blank model, the previous wallet's model or a temporary read-only editor.
  const loadingPanel=loading || Boolean(campaignTypeId && (authorization.loading ||
    (scope && loadedScope!==scope && !loadError) || (editRoute && checkingResults)));
  const waitingForEdit=editRoute && (loadingPanel || !scope || !!loadError);
  const canResumeDraft=allowed&&!mutationBlock&&!loading&&!loadError&&!busy&&launch?.stage!=="confirmed"&&Boolean(scope&&loadedScope===scope);
  const editable=canResumeDraft&&!readOnly;
  const canEditStaff=editable&&(!campaignTypeId||capabilities.canManageStaff);
  editableRef.current=editable;
  if(scope&&loadedScope===scope&&allowed)draftSnapshotRef.current={scope,draftId,model,dirty:promptOnLeave||(dirty&&wroteAutosave.current)};
  const [nextMinute,setNextMinute]=useState(nextScheduleMinute);
  useEffect(()=>{
    const refresh=()=>setNextMinute(nextScheduleMinute());
    const timer=setTimeout(refresh,Math.max(1,nextMinute*1000-Date.now()));
    window.addEventListener("focus",refresh);
    return ()=>{clearTimeout(timer);window.removeEventListener("focus",refresh);};
  },[nextMinute]);
  const startUnix=useMemo(()=>{
    try { return creationScheduleUnix(model,"start"); } catch { return undefined; }
  },[model.start,model.timeZone,model.scheduleInstants]);
  const earliestEnd=Math.max(nextMinute, startUnix===undefined ? 0 : (Math.floor(startUnix/60)+1)*60);
  // Preserve published start times and the intentionally expired QA deadline fixture.
  const retainedStart = startUnix === Number(model.original?.starting_time) ||
    (rewardCreation && draftId==="acceptance:reward-section3" && model.start===base.start && model.timeZone===base.timeZone);
  const validation=useMemo(()=>{
    const result=validateCreation(model,rewardCreation?rewardAssets:[]);
    if(startUnix!==undefined && startUnix<nextMinute && !retainedStart)
      result.start="Choose a start time in the future.";
    return result;
  },[model,rewardCreation,rewardAssets,nextMinute,startUnix,retainedStart]);
  const blocker=creationBlocker(model,validation,Boolean(campaignTypeId));
  const blocked=Boolean(blocker);
  const errors=useMemo(()=>inspected.length
    ? Object.fromEntries(inspected.filter(key=>validation[key]).map(key=>[key,validation[key]]))
    : noErrors,[inspected,validation]);
  // Once fixed, a field stays unhighlighted until the next inspection.
  useEffect(()=>{
    if(inspected.some(key=>!validation[key]))setInspected(inspected.filter(key=>validation[key]));
  },[inspected,validation]);
  const [localEdit, setLocalEdit] = useState(false);
  const [display, setDisplay] = useState<CampaignRewardDisplay>();
  const localContent=campaignTypeId ? localEdit : rewardCreation&&draftId.startsWith("acceptance:reward-section");
  const needsFunding=rewardCreation&&model.quests.some(quest=>quest.rewards?.length);
  const mobile = useIsMobile(800);
  const compactActions=!campaignTypeId && !launch;
  const qaEdit=Boolean(campaignTypeId && granularReviewers && !readOnly);
  const qaCampaign=granularReviewers && protocolHash===REWARD_QA_PROTOCOL ? campaignTypeId : undefined;
  const extension=useMemo(()=>{
    // Compare with the published content, never the last local autosave.
    const prior=model.scheduleInstants?.end;
    if(!qaCampaign||!qaEdit||!prior||validation.end||prior.value===model.end||
      editSignature({...model,end:prior.value})!==publishedEdit)return null;
    const next=creationScheduleUnix(model,"end");
    return next>prior.unix ? {prior:prior.unix,next} : null;
  },[qaCampaign,qaEdit,model,validation.end,publishedEdit]);
  const [confirmedDeadline,setConfirmedDeadline]=useState<string>();
  useEffect(()=>{
    setDeadline(null);
    setDeadlineOpen(false);
    if(!qaCampaign||!identityHash)return;
    try {
      setDeadline(readRewardQaDeadlineReceipt(identityHash,qaCampaign,localStorage));
    } catch (failure) {setError(message(failure));}
  },[qaCampaign,identityHash]);
  const started=capabilities.isApproved && capabilities.status!==null && capabilities.status!=="upcoming";
  const questErrors=useMemo(()=>{
    if(!rewardCreation)return errors;
    const fundingErrors=Object.entries(validation).filter(([key])=>/^quest\.\d+\.reward(s$|\.)/.test(key));
    return fundingErrors.length ? {...errors,...Object.fromEntries(fundingErrors)} : errors;
  },[rewardCreation,validation,errors]);
  const title=readOnly&&!waitingForEdit?"Manage campaign":campaignTypeId?"Edit campaign":"Create campaign";

  useEffect(()=>{
    wroteAutosave.current=false;
    setLocalEdit(false);
    setDisplay(undefined);
    let cancelled=false;operationRef.current++;editorRef.current++;autosaveEnabled.current=false;setDirty(false);setAutosaved(false);setLoadedScope(null);setLaunch(null);setModal(null);setLoadError(null);setInspected([]);setStaffAdding(false);setStaffInput("");
    clear();setNotice(null);setError(null);setReplacement(null);setEditScope(null);setFocusError(undefined);setSelection("");
    // Both existing campaign routes are keyed by campaign. Resolving the wallet must not
    // undo a tab selection made while its permissions were loading.
    if(!campaignTypeId)setTab("overview");
    const zone=Intl.DateTimeFormat().resolvedOptions().timeZone||"UTC";
    const requestedAcceptance=scope&&allowed&&rewardCreation?new URLSearchParams(window.location.search).get("acceptance"):null;
    const acceptance=requestedAcceptance==="section1"||requestedAcceptance==="section3"||requestedAcceptance==="section4",acceptanceDraftId=requestedAcceptance==="section4"?"acceptance:reward-section4":requestedAcceptance==="section3"?"acceptance:reward-section3":"acceptance:reward-section1";
    const blank=requestedAcceptance==="section1"?sectionOneRewardDraft(zone):requestedAcceptance==="section3"?sectionThreeDeadlineDraft(zone):newCreationModel(zone);
    setModel(blank);setBase(cloneCreation(blank));setDraftId(campaignTypeId?`edit:${campaignTypeId}`:acceptance?acceptanceDraftId:crypto.randomUUID());
    if(!scope){setLoading(false);return()=>{cancelled=true;};}
    const store=readCreationStore(scope);setTemplates(store.templates);setDrafts(store.drafts.filter(record=>campaignTypeId?record.id===`edit:${campaignTypeId}`:!record.id.startsWith("edit:")));
    const initialize=async()=>{
      let initial=blank;
      // Home starts a new editor. Resolve only in this authorized wallet's
      // store, never resume/overwrite an existing draft or an edit operation.
      const entry = allowed && !campaignTypeId && !acceptance ? window.location.hash : "";
      const fromTemplate = entry.startsWith("#template=");
      const fresh = entry === "#blank" || fromTemplate;
      if (fromTemplate) {
        const requested = new URLSearchParams(entry.slice(1)).get("template");
        const template = store.templates.find(item => item?.id === requested);
        if (template) {
          initial = applyCreationTemplate(blank, template.model);
          show("success","Template applied");
        } else {
          setNotice("This template is unavailable for this account. A blank campaign was opened.");
        }
      }
      if(requestedAcceptance==="section4"){
        setLoading(true);
        if(!protocol.protocolData)throw Error("The QA Protocol is not ready. Retry after it loads.");
        const assets=await creationRewardCatalog(protocol.protocolData),asset=assets.find(value=>value.symbol==="QAUDT");
        if(!asset)throw Error("Register QAUDT before testing insufficient reward funding.");
        initial=sectionFourFundingDraft(zone,asset.id);
      }
      if(campaignTypeId){
        if(!/^0x[0-9a-f]{64}$/i.test(campaignTypeId))throw new Error("Invalid campaign ID.");
        if(!client||!protocol.protocolCell||!protocol.protocolData)throw new Error("The current protocol is not ready. Try again when it has loaded.");
        setLoading(true);
        const cell=authorization.snapshot?.campaignCell;
        if(!cell)throw new Error("Campaign not found.");
        const data=CampaignData.decode(cell.outputData);
        if (protocolHash && creationRewardsEnabled()) {
          const [{isQaCampaignContent}, {contributorRewardDisplay}] = await Promise.all([
            import("@/lib/revamp/qa-creation-content"), import("@/lib/revamp/contributor-rewards"),
          ]);
          const assets = await contributorRewardDisplay(protocol.protocolCell, cell,
            protocol.protocolData.protocol_config.script_code_hashes.accepted_udt_type_scripts);
          if (cancelled) return;
          setDisplay(assets);
          setLocalEdit(isQaCampaignContent(campaignTypeId, data, protocolHash));
        }
        const descriptionRef=unwrapStorageReference(data.metadata.long_description);
        const [description,quests]=await Promise.all([
          descriptionRef.startsWith("nevent1")?fetchSubmission(descriptionRef).then(result=>{if(!result?.content)throw new Error("The campaign description could not be loaded from Nostr. Retry before editing.");return result.content;}):Promise.resolve(descriptionRef),
          Promise.all(data.quests.map(async quest=>{const ref=getQuestContentNeventId(quest);if(!ref)return quest;const result=await fetchSubmission(ref);if(!result?.content)throw new Error(`Quest #${Number(quest.quest_id)} content could not be loaded. Retry before editing.`);const resolved=mergeQuestContentPayload(quest,result.content);if(!resolved||getQuestContentNeventId(resolved))throw new Error(`Quest #${Number(quest.quest_id)} content is invalid.`);return resolved;})),
        ]);
        initial=creationFromCampaign(data,description,quests,zone);
        initial.sourceOutPoint=`${cell.outPoint.txHash}:${String(cell.outPoint.index)}`;
        initial.staff=data.staff_lock_hash_vec.map(value=>ccc.hexFrom(value));
      }
      if(cancelled)return;
      setPublishedEdit(campaignTypeId ? editSignature(initial) : null);
      setModel(initial);setBase(cloneCreation(initial));setLoadedScope(scope);setLoading(false);autosaveEnabled.current=true;
      const candidates=readCreationStore(scope).drafts.filter(record=>campaignTypeId?record.id===`edit:${campaignTypeId}`:acceptance?record.id===acceptanceDraftId:!record.id.startsWith("edit:"));setDrafts(candidates);
      if (fresh) {
        // Consume once so reloading does not reapply the template.
        window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
      }
    };
    initialize().catch(failure=>{if(!cancelled){setLoading(false);setLoadError(message(failure));}});
    return()=>{cancelled=true;operationRef.current++;editorRef.current++;};
  // The scope identifies the account/protocol. Public provider refreshes must
  // not reset an in-progress editor; explicit retry reloads failed content.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[scope,campaignTypeId,loadAttempt,manage,clear,show]);

  // The scan uses the successful fresh authority snapshot directly. A separate
  // ProtocolProvider read must not leave these controls permanently checking.
  const submissionCheck=useCreationSubmissionCheck(authorization.snapshot,campaignTypeId,Boolean(campaignTypeId&&allowed&&!readOnly&&loadedScope===scope&&model.original),submissionAttempt);
  useEffect(()=>{
    if(!campaignTypeId||!model.original)return;
    const result=submissionCheck.result;
    const update=(value:CreationModel)=>({...value,quests:value.quests.map(quest=>{
      if(!quest.original)return {...quest,deletionBlockedReason:undefined};
      const current=result?.campaignData?.quests.find(item=>Number(item.quest_id)===quest.id)??quest.original;
      const count=result?result.submissions.get(quest.id)?.length??0:undefined;
      return {...quest,requiredLocked:count===undefined||Boolean(current.accepted_submission_user_type_ids.length||Number(current.completion_count)>0||count>0),deletionBlockedReason:getCreationQuestDeletionReason(current,count,Boolean(submissionCheck.error))};
    })});
    setModel(update);setBase(update);
  // Only the completed scan/state changes the locks; editing other fields does
  // not launch a new all-user scan.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[campaignTypeId,loadedScope,Boolean(model.original),submissionCheck.result,submissionCheck.loading,submissionCheck.error]);

  useEffect(()=>{
    if(!scope||loadedScope!==scope||!dirty||!editable||!draftId||!autosaveEnabled.current||(!promptOnLeave&&!wroteAutosave.current))return;
    const timer=setTimeout(()=>{if(!autosaveEnabled.current||scopeRef.current!==scope)return;try{saveCreationDraft(scope,draftId,model);wroteAutosave.current=promptOnLeave;setAutosaved(true);}catch(failure){setError(`Autosave failed: ${message(failure)}`);}},700);
    return()=>clearTimeout(timer);
  },[scope,loadedScope,dirty,editable,draftId,model,promptOnLeave]);

  // Flush the latest authorized local draft when App Router navigation or a
  // wallet change unmounts this editor before the debounce interval finishes.
  // Explicit discard disables this synchronously, so discarded edits cannot return.
  useEffect(()=>{
    const flush=()=>{const snapshot=draftSnapshotRef.current;if(autosaveEnabled.current&&snapshot?.scope===scope&&snapshot.dirty){try{saveCreationDraft(snapshot.scope,snapshot.draftId,snapshot.model);}catch{/* A normal form action reports storage errors; traversal must not be interrupted. */}}};
    // popstate occurs after browser traversal and is not cancelable. Flush only;
    // do not rewind history or interfere with Next's ACTION_RESTORE handler.
    window.addEventListener("popstate",flush);
    return()=>{window.removeEventListener("popstate",flush);flush();};
  },[scope]);

  useEffect(()=>{
    if(!promptOnLeave||busy)return;
    const unload=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue="";};
    const click=(event:MouseEvent)=>{const target=(event.target as Element|null)?.closest("a[href]") as HTMLAnchorElement|null;if(!target||target.target==="_blank"||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;const url=new URL(target.href,location.href);if(url.origin!==location.origin||url.pathname===location.pathname&&url.search===location.search)return;event.preventDefault();event.stopPropagation();setLeaveHref(url.pathname+url.search+url.hash);setError(null);setModal("leave");};
    window.addEventListener("beforeunload",unload);document.addEventListener("click",click,true);
    return()=>{window.removeEventListener("beforeunload",unload);document.removeEventListener("click",click,true);};
  },[promptOnLeave,busy]);

  useEffect(()=>{
    if(!launch?.txHash||launch.stage==="confirmed"||(launch.scope&&launch.scope!==scope))return;
    const record=pending.pendingTransactions.find(item=>item.txHash===launch.txHash);
    if(record?.status==="finalized"){
      invalidateCampaignReads(campaignCache, protocolHash, {id: campaignTypeId});
      setLaunch(value=>value?{...value,error:undefined,stage:"confirmed",detail:"The transaction reached the configured on-chain confirmation target."}:null);
      setDirty(false);setError(null);autosaveEnabled.current=false;
      const publishedScope=launch.scope??scope,publishedDraft=launch.draftId??draftId;
      if(publishedScope&&publishedDraft){try{removeCreationDraft(publishedScope,publishedDraft);}catch{/* Confirmation remains authoritative when optional local cleanup fails. */}}
      setDrafts(previous=>previous.filter(record=>record.id!==publishedDraft));setModal(previous=>previous==="drafts"?null:previous);
      setBase(cloneCreation(modelRef.current));
    }
  },[pending.pendingTransactions,launch?.txHash,launch?.stage,launch?.scope,launch?.draftId,scope,draftId,campaignCache,protocolHash,campaignTypeId]);

  useEffect(()=>{
    if(!client||launch?.stage!=="confirmed"||!launch.txHash||launch.campaignId||!protocol.protocolData||!protocolHash)return;
    if(campaignTypeId){setLaunch(value=>value?{...value,campaignId:campaignTypeId}:null);return;}
    let cancelled=false;
    const codeHash=ccc.hexFrom(protocol.protocolData.protocol_config.script_code_hashes.ckb_boost_campaign_type_code_hash);
    client.getTransaction(launch.txHash as ccc.Hex).then(response=>{
      const ids:string[]=[];
      for(const output of response?.transaction.outputs??[]){
        const script=output.type;if(!script||script.codeHash!==codeHash)continue;
        try{const args=ConnectedTypeID.decode(script.args);if(ccc.hexFrom(args.connected_key).toLowerCase()===protocolHash.toLowerCase())ids.push(ccc.hexFrom(args.type_id));}catch{/* Other output types do not identify this campaign. */}
      }
      if(!cancelled&&ids.length===1)setLaunch(value=>value?{...value,campaignId:ids[0]}:null);
    }).catch(()=>{/* The transaction link remains available when RPC details lag. */});
    return()=>{cancelled=true;};
  },[client,launch?.stage,launch?.txHash,launch?.campaignId,campaignTypeId,protocol.protocolData,protocolHash]);

  const change=useCallback((update:Partial<CreationModel>|((current:CreationModel)=>CreationModel))=>{
    if(!editable)return;setModel(current=>typeof update==="function"?update(current):{...current,...update});setDirty(true);setAutosaved(false);setError(null);setNotice(null);autosaveEnabled.current=true;
  },[editable]);
  const refreshLocal=()=>{if(scope){const store=readCreationStore(scope);setDrafts(store.drafts.filter(record=>campaignTypeId?record.id===`edit:${campaignTypeId}`:!record.id.startsWith("edit:")));setTemplates(store.templates);}};
  const [draftName,setDraftName]=useState("");
  const save=(silent=false,name="")=>{if(!scope||!editable||scopeRef.current!==scope||accountRef.current.hash!==identityHash)return false;try{
    const snapshot=name.trim()&&!model.title.trim()?{...model,title:name.trim()}:model;
    saveCreationDraft(scope,draftId,snapshot,true);
    if(snapshot!==model)setModel(snapshot);
    wroteAutosave.current=false;setBase(cloneCreation(snapshot));setDirty(false);setAutosaved(true);if(!silent)show("success","Draft saved on this device.");refreshLocal();return true;}catch(failure){setError(message(failure));return false;}};
  const requestSave=()=>{
    if(model.title.trim())save();
    else {setDraftName("");setModal("save-draft");}
  };
  const resetEditor=()=>{
    setFormVersion(version=>version+1);
    setFocusError(undefined);
    editorRef.current++;
  };
  const replace=()=>{
    if(!replacement||!editable||campaignTypeId||scopeRef.current!==scope)return;
    resetEditor();
    change(applyCreationTemplate(model,replacement.model));
    show("success","Template applied");
    setReplacement(null);setModal(null);
  };
  const resumeDraft=(record:CreationDraftRecord)=>{
    if(!scope||!canResumeDraft||scopeRef.current!==scope||accountRef.current.hash!==identityHash)return;
    if(campaignTypeId&&record.id!==`edit:${campaignTypeId}`)return;
    // The picker may predate an autosave. Never replace live edits with its snapshot.
    if(record.id===draftId && dirty){setModal(null);return;}
    const latest=readCreationStore(scope).drafts.find(item=>item.id===record.id);
    if(!latest){setModal(null);setError("This draft is no longer available.");return;}
    const restored=latest.autosaved??latest.saved;
    if(!restored)return;
    if(editable && draftId && (promptOnLeave || (dirty && wroteAutosave.current))){
      try{saveCreationDraft(scope,draftId,model);}
      catch(failure){setModal(null);setError(`Autosave failed: ${message(failure)}`);return;}
    }
    resetEditor();
    if(campaignTypeId)setEditScope(scope);
    const resumed=cloneCreation(restored);resumed.quests=resumed.quests.map(quest=>quest.original?{...quest,requiredLocked:true,deletionBlockedReason:getCreationQuestDeletionReason(quest.original,undefined)}:quest);
    autosaveEnabled.current=false;wroteAutosave.current=false;setModel(resumed);setBase(cloneCreation(latest.saved??resumed));setDraftId(latest.id);setSubmissionAttempt(value=>value+1);setDirty(Boolean(latest.saved&&signature(latest.saved)!==signature(restored)));setAutosaved(true);setInspected([]);show("success","Draft resumed.");queueMicrotask(()=>{autosaveEnabled.current=true;});
    setModal(null);
  };
  const upload=useCallback((event:ChangeEvent<HTMLInputElement>)=>{
    const file=event.target.files?.[0];event.target.value="";if(!file)return;
    if(!["image/png","image/jpeg","image/webp","image/gif"].includes(file.type)||file.size>2*1024*1024){setError("Choose a PNG, JPEG, WebP or GIF image up to 2 MB.");return;}
    const originalScope=scope,generation=editorRef.current;const reader=new FileReader();reader.onload=()=>{if(originalScope===scopeRef.current&&generation===editorRef.current&&editableRef.current&&typeof reader.result==="string")change({cover:reader.result,coverDirty:true});};reader.readAsDataURL(file);
  },[scope,change]);
  const changeZone=useCallback((timeZone:string)=>{
    const model=modelRef.current;
    try{const start=model.start?creationScheduleUnix(model,"start"):undefined,end=model.end?creationScheduleUnix(model,"end"):undefined;const startValue=start===undefined?"":creationDateInput(start,timeZone),endValue=end===undefined?"":creationDateInput(end,timeZone);change({timeZone,start:startValue,end:endValue,scheduleInstants:{start:start===undefined?undefined:{value:startValue,timeZone,unix:start},end:end===undefined?undefined:{value:endValue,timeZone,unix:end}}});}catch(failure){setError(message(failure));}
  },[change]);
  const addStaff=async()=>{
    if(!client||!canEditStaff)return;setStaffAdding(true);setError(null);const originalHash=identityHash,originalScope=scope,generation=editorRef.current;
    try{const hash=staffMethod==="hash"?staffInput.trim():(await ccc.Address.fromString(staffInput.trim(),client)).script.hash();if(!/^0x[0-9a-f]{64}$/i.test(hash))throw new Error("Enter a complete CKB address or 32-byte lock hash.");if(model.staff.some(value=>value.toLowerCase()===hash.toLowerCase()))throw new Error("This reviewer is already assigned.");if(accountRef.current.hash!==originalHash||scopeRef.current!==originalScope||editorRef.current!==generation||!editableRef.current)throw new Error("The account or campaign draft changed.");change(current=>({...current,staff:[...current.staff,hash.toLowerCase()]}));setStaffInput("");}catch(failure){if(scopeRef.current===originalScope&&editorRef.current===generation)setError(message(failure));}finally{if(scopeRef.current===originalScope&&editorRef.current===generation)setStaffAdding(false);}
  };
  const startLaunch=async(reviewed=false)=>{
    if(unchangedEdit)return;
    if(startUnix!==undefined && startUnix*1000<=Date.now() && !retainedStart){
      setNextMinute(nextScheduleMinute());
      setInspected(["start"]);setTab("overview");setModal(null);return;
    }
    const nextErrors=validation;setInspected(Object.keys(nextErrors));if(Object.keys(nextErrors).length){setTab(Object.keys(nextErrors).some(key=>key.startsWith("quest"))?"quests":"overview");setError("Complete the highlighted fields before publishing.");return;}
    if(!editable||!signer||!identityHash||!protocolHash||!scope||cancellableUpload.current===operationRef.current)return;
    if(qaCampaign){
      setConfirmedDeadline(undefined);
      try {
        const saved=readRewardQaDeadlineReceipt(identityHash,qaCampaign,localStorage);
        if(saved){setDeadline(saved);setDeadlineOpen(true);return;}
        if(extension){
          const snapshot=authorization.snapshot;
          if(!snapshot||snapshot.campaignTypeId!==qaCampaign||snapshot.signer!==signer)
            throw Error("The campaign or account changed. Reload before editing.");
          const review=reviewRewardQaDeadline(snapshot,String(extension.next));
          if(review.campaignOutPoint!==model.sourceOutPoint||review.oldEndSeconds!==String(extension.prior))
            throw Error("This campaign changed on-chain. Reload before extending the deadline.");
          if(!save(true))return;
          setDeadline(review);setDeadlineOpen(true);
          return;
        }
      }catch(failure){setError(message(failure));return;}
    }
    if(needsFunding&&!reviewed){setModal("review-launch");return;}
    setModal(null);
    // An explicit snapshot survives a rejected signature, reload or minimized dock.
    if(!save(true))return;
    clear();
    setNotice(null);
    setAutosaved(false);
    const originalSigner=signer,originalHash=identityHash,operation=++operationRef.current;editorRef.current++;
    const currentOperation=()=>operationRef.current===operation&&scopeRef.current===scope;
    cancellableUpload.current=operation;
    const references:NonNullable<Launch["references"]>=[];
    const isCurrentAccount=()=>currentOperation()&&accountRef.current.signer===originalSigner&&accountRef.current.hash===originalHash;
    const saveReceipt=(txHash:string)=>localStorage.setItem(`${scope}:receipt`,JSON.stringify({txHash,campaignTypeId,draftId,title:model.title,references,localContent}));
    setLaunch({stage:"storage",detail:"Checking current Organizer access…",localContent,draftId,scope,minimized:false});setError(null);
    try {
      const txHash=await publishCreation({
        model:cloneCreation(model),signer,expectedSignerLockHash:identityHash,expectedProtocolHash:protocolHash,campaignTypeId,isCurrentAccount,
        storeContent:async input=>{
          if (!isCurrentAccount()) throw new Error("Campaign preparation stopped.");
          const id=localContent
            ? (await import("@/lib/revamp/qa-creation-content")).saveQaCampaignEvent(input,protocolHash,campaignTypeId ? authorization.snapshot?.campaignData : undefined)
            : await storeCampaignContent.mutateAsync(input);
          if (!isCurrentAccount()) throw new Error("Campaign preparation stopped.");
          const number=model.quests.findIndex(q=>String(q.id)===input.metadata?.quest_id)+1;
          const label=input.contentType==="cover_image"?"Campaign cover":input.contentType==="long_description"?"Campaign description":`Quest ${number}`;
          const ref=eventReferences([{id,label}])[0];
          if (ref) {
            if (input.contentType==="quest_content") references.push(ref);
            else references.unshift(ref);
          }
          return id;
        },
        fetchContent:async reference=>(await fetchSubmission(reference))?.content??null,
        onStage:(stage,detail)=>{
          if(!currentOperation())return;
          if(stage!=="storage")cancellableUpload.current=null;
          setLaunch(value=>value?{...value,stage,detail:localContent&&stage==="storage"?"Verifying content in this QA browser…":detail}:value);
        },
        onSubmissionAttempt:txHash=>{
          saveReceipt(txHash);
          if(currentOperation())setLaunch(value=>value?{...value,txHash,references,stage:"broadcast",detail:"Sending transaction to CKB…"}:value);
          pending.register(txHash,{label:campaignTypeId?"Update campaign":needsFunding?"Fund & Launch campaign":"Launch campaign",context:"revamp-creation"});
        },
        onSubmissionRejected:txHash=>{
          const key=`${scope}:receipt`;
          if(JSON.parse(localStorage.getItem(key)??"null")?.txHash===txHash)localStorage.removeItem(key);
          pending.remove(txHash);
          if(currentOperation())setLaunch(value=>value?.txHash===txHash?{...value,txHash:undefined,stage:"wallet",detail:"Transaction rejected."}:value);
        },
      });
      if(currentOperation())setLaunch(value=>value?{...value,txHash,references,stage:"confirming",detail:"Waiting for CKB confirmation"}:value);
      try{saveReceipt(txHash);}catch{/* Global pending tracker also persists the transaction. */}
    }catch(failure){
      if(currentOperation())setLaunch(value=>value?{...value,error:message(failure),minimized:false}:value);
    }finally{
      if(cancellableUpload.current===operation)cancellableUpload.current=null;
    }
  };
  function cancelUpload(){
    // The ref changes synchronously at the wallet boundary, even before React
    // has removed Cancel. Uploaded public data cannot be recalled.
    if(cancellableUpload.current!==operationRef.current||launch?.stage!=="storage"||launch.txHash)return;
    operationRef.current++;
    cancellableUpload.current=null;
    setLaunch(null);
    setNotice(localContent?"Publishing stopped before signing. Your QA draft is saved in this browser.":"Publishing stopped before signing. Your draft is saved. Content already uploaded may remain on Nostr.");
  }
  useEffect(()=>{if(!scope)return;try{const raw=localStorage.getItem(`${scope}:receipt`);if(!raw)return;const receipt=JSON.parse(raw);if(receipt.campaignTypeId!==campaignTypeId||!/^0x[0-9a-f]{64}$/i.test(receipt.txHash))return;
    // Independent QA acceptance drafts must not inherit another section's
    // publishing lock. Keep its receipt and global transaction tracking intact.
    const acceptance=rewardCreation&&allowed?new URLSearchParams(window.location.search).get("acceptance"):null;
    const acceptanceDraftId=acceptance==="section1"?"acceptance:reward-section1":acceptance==="section3"?"acceptance:reward-section3":acceptance==="section4"?"acceptance:reward-section4":null;
    if(acceptanceDraftId&&receipt.draftId!==acceptanceDraftId)return;
    const record=pending.pendingTransactions.find(item=>item.txHash===receipt.txHash);if(record?.status==="finalized"){if(typeof receipt.draftId==="string"){removeCreationDraft(scope,receipt.draftId);setDrafts(previous=>previous.filter(record=>record.id!==receipt.draftId));setSelection(previous=>previous===receipt.draftId?"":previous);setModal(previous=>previous==="drafts"?null:previous);}localStorage.removeItem(`${scope}:receipt`);return;}if(!record)pending.register(receipt.txHash,{label:"Campaign publishing",context:"revamp-creation"});setLaunch({stage:"confirming",detail:"Resumed tracking the published campaign transaction.",txHash:receipt.txHash,references:eventReferences(receipt.references),localContent:receipt.localContent===true,draftId:typeof receipt.draftId==="string"?receipt.draftId:undefined,scope,minimized:true});}catch{/* Optional receipt recovery. */}
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[scope,campaignTypeId,allowed,rewardCreation]);

  const questUpdate=useCallback((quest:CreationQuest)=>change(current=>({...current,quests:current.quests.map(item=>item.id===quest.id?quest:item)})),[change]);
  const moveQuest=useCallback((from:number,to:number)=>change(current=>({
    ...current, quests:moveItem(current.quests,from,to)
  })),[change]);
  const removeQuest=useCallback((id:number,confirm:boolean)=>{
    if (!confirm) {
      change(current=>({...current,quests:current.quests.filter(q=>q.id!==id || q.original || q.deletionBlockedReason)}));
      return;
    }
    setDeleting(id);setModal("delete");
  },[change]);
  const savedQuests=useMemo(()=>new Map(base.quests.map(quest=>[quest.id,quest])),[base.quests]);
  const changeDescription=useCallback((description:string)=>change({description}),[change]);
  const template=templates.find(item=>item.id===selection);
  const deleteIndex = model.quests.findIndex(quest => quest.id === deleting);
  const targetQuest = model.quests[deleteIndex];
  const closeDelete = () => { setModal(null); setDeleting(null); };

  const reviewerAccess=Boolean(signer && identityHash && campaignTypeId && granularReviewers &&
    authorization.snapshot?.campaignTypeId===campaignTypeId && !allowed);
  const pendingReviewerInvitation=reviewerAccess && capabilities.roles.reviewerPending;
  const accessMessage=!signer?(campaignTypeId?"Connect your wallet to manage this campaign.":"Connect your wallet to create campaigns."):
    !identityHash?authorization.error??"Checking current Organizer access…":
    !allowed&&!pendingReviewerInvitation?(campaignTypeId?"This wallet has read-only access to the campaign.":"Only a currently authorized Organizer or platform admin can create campaigns."):null;

  function visitBlocker() {
    if (!editable || !blocker) return;
    setInspected(Object.keys(validation));
    setTab(blocker.tab);
    setFocusError({key:blocker.key, label:blocker.label});
  }
  useEffect(()=>{
    if (!focusError || focusError.key.startsWith("quest.")) return;
    const panel=document.getElementById("creation-panel-"+tab);
    const target=focusError.key==="quests" ? panel?.querySelector<HTMLElement>("[data-add-quest]") :
      tab==="permission" ? panel?.querySelector<HTMLElement>("input:enabled") :
      Array.from(panel?.querySelectorAll<HTMLElement>("[aria-label]")??[]).find(node=>node.getAttribute("aria-label")===focusError.label);
    target?.focus();
  },[focusError,tab]);

  function finishLeaving(href:string|null) {
    if (href) {router.push(href);return;}
    // Re-read the live campaign, never substitute a saved edit for published content.
    setEditScope(null);
    setTab("overview");
    setLoadAttempt(value=>value+1);
  }
  function cancelEdit() {
    const href=manage?null:`/revamp/campaign/${campaignTypeId}/manage`;
    if(!promptOnLeave){
      // A temporary permission change might already have been autosaved.
      // Flush the reverted model before reloading the same campaign.
      if(dirty&&wroteAutosave.current&&scope&&editable&&scopeRef.current===scope){
        try{saveCreationDraft(scope,draftId,model);}
        catch(failure){setError(message(failure));return;}
      }
      finishLeaving(href);return;
    }
    setError(null);setLeaveHref(href);setModal("leave");
  }
  const creatingOverview=compactActions&&tab==="overview";
  const count=Object.keys(validation).length;
  const issue=busy?null:accessMessage?<p className={styles.warning}>{accessMessage}</p>:
    editable&&blocker?<button type="button" className={styles.warning} onClick={visitBlocker} title={blocker.message}>
      {!campaignTypeId && blocker.key==="quests"
        ? <><u>Add at least 1 quest</u> to launch</>
        : campaignTypeId ? <u>{blocker.message}</u>
        : <><u>{count} required field{count===1?"":"s"}</u> to complete before launch.</>}
    </button>:null;
  const storageNotice=localEdit && editable && <p className={styles.caption}>Independent QA. The full description and quest content stay in this browser. Metadata and rewards remain public on Testnet.</p>;
  const showDrafts=()=>{refreshLocal();setModal("drafts");};
  const draftTools=<>
        {!mobile&&<RevampButton variant="secondary" disabled={!canResumeDraft}
          aria-label={compactActions?"Draft history":"Drafts"} title={compactActions?"Draft history":undefined}
          onClick={showDrafts}>
          {compactActions?<ThemeIcon name="creation-history" size={16}/>:"Drafts"}
        </RevampButton>}
        <CreationTemplatesMenu compact={mobile||compactActions}
          onDrafts={mobile?showDrafts:undefined}
          onSaveDraft={mobile&&!campaignTypeId&&editable?requestSave:undefined}
          onCancel={mobile&&campaignTypeId&&!readOnly&&!busy?cancelEdit:undefined} disabled={!canResumeDraft} canApply={!campaignTypeId}
          onUse={()=>{refreshLocal();setSelection(templates[0]?.id??"");setModal("templates");}}
          onSave={()=>setModal("save-template")}/>
  </>;
  const configuration=useMemo(()=>(
    <section key="configuration" className={`${styles.panel} ${styles.configPanel}`}><h2>Campaign Configurations</h2><fieldset className={styles.fields} disabled={!editable}>
          <div className={styles.upload}><div><strong>Campaign cover</strong><p>{model.cover?"Custom campaign cover":"Orbit · Default cover"}</p></div>{!readOnly&&<div className={styles.uploadActions}>{model.cover&&<button type="button" className={styles.textButton} onClick={()=>change({cover:"",coverDirty:true})}>Remove</button>}<label className={styles.uploadButton} aria-disabled={!editable}>Upload image<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" aria-label="Upload campaign cover" onChange={upload} disabled={!editable}/></label></div>}</div>
          <div className={styles.threeColumns}>
            <CreationField label={readOnly&&model.timeZone===Intl.DateTimeFormat().resolvedOptions().timeZone?"Device time zone":"Campaign time zone *"}><CreationTimeZoneSelect compact={qaEdit||creatingOverview} value={model.timeZone} onChange={changeZone} disabled={!editable} dateValue={model.start} instant={model.scheduleInstants?.start?.value===model.start&&model.scheduleInstants.start.timeZone===model.timeZone?model.scheduleInstants.start.unix:undefined}/></CreationField>
            <CreationField label="Start time *" error={errors.start}><CreationDateTimeField compact={qaEdit} minimum={nextMinute} label="Start time" value={model.start} timeZone={model.timeZone} onChange={value=>change(model.end && model.end<=value ? {start:value,end:""} : {start:value})} disabled={!editable||(qaEdit&&started)} instant={model.scheduleInstants?.start?.value===model.start&&model.scheduleInstants.start.timeZone===model.timeZone?model.scheduleInstants.start.unix:undefined}/></CreationField>
            <CreationField label="End time *" error={errors.end}><CreationDateTimeField compact={qaEdit} minimum={earliestEnd} label="End time" value={model.end} timeZone={model.timeZone} onChange={value=>change({end:value})} disabled={!editable} instant={model.scheduleInstants?.end?.value===model.end&&model.scheduleInstants.end.timeZone===model.timeZone?model.scheduleInstants.end.unix:undefined}/></CreationField>
          </div>
          <div className={styles.metadataColumns}><CreationField label="Difficulty level *" error={errors.difficulty}><RevampSelect label="Campaign difficulty" placeholder="Select difficulty" value={model.difficulty?String(model.difficulty):""} options={creationDifficulties} onValueChange={value=>change({difficulty:Number(value)})} disabled={!editable}/></CreationField><CreationField label="Categories"><CreationCategories key={`${scope}:${draftId}`} values={model.categories} suggestions={categorySuggestions} disabled={!editable} onChange={categories=>change({categories})}/></CreationField></div>
        </fieldset></section>
  ),[editable,readOnly,upload,change,changeZone,qaEdit,creatingOverview,started,scope,draftId,categorySuggestions,
    model.cover,model.timeZone,model.start,model.end,model.scheduleInstants,model.difficulty,model.categories,
    errors.start,errors.end,errors.difficulty,nextMinute,earliestEnd]);
  const detailsPanel=<section key="details" className={styles.panel}><h2>Campaign details</h2><fieldset className={styles.fields} disabled={!editable}>
          <CreationField label="Campaign title *" error={errors.title}><RevampInput aria-label="Campaign title" value={model.title} onChange={event=>change({title:event.target.value})} placeholder={campaignTypeId?"Enter campaign title":undefined}/></CreationField>
          <CreationField label="One-sentence summary *" error={errors.summary}><RevampInput aria-label="Campaign summary" value={model.summary} onChange={event=>change({summary:event.target.value})} placeholder={campaignTypeId?"A short introduction to your campaign":undefined}/></CreationField>
          <CreationField label="Full description *" error={errors.description}>
            <CampaignDescription key={`${scope}:${draftId}:${formVersion}`} aria-label="Full description" rows={6}
              value={model.description} onValueChange={changeDescription} disabled={!editable}
              placeholder="Tell contributors about this campaign"/>
          </CreationField>
        </fieldset></section>;
  const cancelButton=<RevampButton variant="secondary" disabled={busy} onClick={cancelEdit}>Cancel</RevampButton>;
  const actions=readOnly ? <>
    {!signer?<RevampButton onClick={()=>open()}>Connect wallet</RevampButton>:
      allowed&&!mutationBlock&&<RevampButton variant="secondary" disabled={!canResumeDraft} onClick={()=>setEditScope(scope)}>
        <ThemeIcon name="icon-edit" size={16}/>Edit campaign
      </RevampButton>}
  </> : campaignTypeId ? <>
    {!mobile&&qaEdit&&cancelButton}
    <RevampButton disabled={!editable||blocked||unchangedEdit} loading={busy} onClick={()=>void startLaunch()}
      aria-haspopup={extension?"dialog":undefined} title={extension?"Review the new campaign deadline":undefined}>Save changes</RevampButton>
    {!mobile&&!qaEdit&&cancelButton}
  </> : <>
    {!mobile&&<RevampButton variant="secondary" aria-label="Save draft" disabled={!editable} onClick={requestSave}><CreationAsset name="save"/>Save as draft</RevampButton>}
    {!signer?<RevampButton onClick={()=>open()}>Connect wallet</RevampButton>:<RevampButton disabled={!editable||blocked} loading={busy} title={launchNotice} onClick={()=>void startLaunch()}>{needsFunding?"Fund & Launch":"Launch campaign"}</RevampButton>}
  </>;

  const retryLoad=(label:string)=><RevampButton variant="secondary" size={editRoute?"default":"small"}
    onClick={()=>setLoadAttempt(value=>value+1)}>{label}</RevampButton>;
  const campaignNotices=<>
    {(compactActions||qaEdit)&&issue}
    {mutationBlock&&(!editRoute||!checkingResults)&&<RevampAlert tone="info">{mutationBlock}</RevampAlert>}
    {pendingReviewerInvitation&&<RevampAlert tone="info">
      This campaign is read-only. Accept your reviewer invitation with this wallet to view or export submissions.{" "}
      <Link className={styles.textButton} href={`/revamp/campaign/${campaignTypeId}/reviewers`}>View invitation</Link>
    </RevampAlert>}
    {submissionCheck.error&&<RevampAlert tone="error">{submissionCheck.error}<RevampButton variant="secondary" size="small" onClick={()=>setSubmissionAttempt(value=>value+1)}>Retry submission check</RevampButton></RevampAlert>}
    {authorization.error&&<RevampAlert tone="error">{authorization.error}{!editRoute&&retryLoad("Retry access check")}</RevampAlert>}
    {loadError&&<RevampAlert tone="error">{loadError}{!editRoute&&retryLoad("Retry loading")}</RevampAlert>}
  </>;
  const editFallback=loadingPanel ? <span className={styles.pendingActions} aria-hidden="true">
    <LoadingSkeleton/><LoadingSkeleton/>
  </span> : !signer ? actions : <>
    {!readOnly&&cancelButton}
    {retryLoad(authorization.error?"Retry access check":"Retry loading")}
  </>;

  return <main id="revamp-main" className={styles.main} data-qa-edit={qaEdit} data-new-overview={creatingOverview} data-quest-setup={compactActions&&tab!=="overview"}>
    <Breadcrumb className={styles.breadcrumb} parents={[campaignTypeId
      ? {label:"Campaign",href:`/revamp/campaign/${campaignTypeId}`}
      : {label:"Campaigns",href:"/revamp"}]} current={title}/>
    <div className={styles.heading}>
      <div>
        <div className={styles.titleRow}><h1>{title}</h1>{autosaved&&<span role="status">Autosaved</span>}</div>
      </div>
      <div className={styles.headingActions} data-compact={compactActions}>
        {waitingForEdit ? editFallback : mobile ? <>{actions}{draftTools}</> : <>{qaEdit?actions:draftTools}{compactActions&&actions}</>}
      </div>
    </div>
    {!editRoute&&campaignNotices}
    {launch&&<LaunchDock key={launch.scope ?? 'publish'} launch={launch} onCancel={cancelUpload} onMinimize={()=>setLaunch(value=>value?{...value,minimized:!value.minimized}:null)} onRetry={editable&&!blocked?()=>void startLaunch():undefined} onCheck={()=>void pending.refresh()} explorer={pending.explorerBaseUrl} editing={Boolean(campaignTypeId)} onContinue={()=>{if(scope){try{localStorage.removeItem(`${scope}:receipt`);}catch{}}setLaunch(null);setLoadAttempt(value=>value+1);}}/>}
    {error&&<RevampAlert tone="error">{error}</RevampAlert>}
    {scope && qaCampaign && confirmedDeadline===`${scope}:${qaCampaign}` &&
      <RevampAlert tone="info">Deadline update confirmed on Testnet.</RevampAlert>}
    {deadline && !deadlineOpen && "transactionHash" in deadline && <RevampAlert tone="info">
      A deadline update is saved. Check it before making other changes.{" "}
      <button type="button" className={styles.textButton} onClick={()=>setDeadlineOpen(true)}>Check confirmation</button>
    </RevampAlert>}
    {snackbar}
    {notice&&<RevampAlert tone="info">{notice}</RevampAlert>}
    {!qaEdit&&storageNotice}
    <div className={styles.columns}><div className={styles.editor} data-tab={tab}>
      <div className={styles.tabs} data-edit-route={editRoute} role="tablist" aria-label="Campaign setup">{(["overview","quests","permission"] as const).map(value=><button type="button" key={value} role="tab" id={`creation-tab-${value}`} aria-controls={`creation-panel-${value}`} aria-selected={tab===value} onClick={()=>{setFocusError(undefined);setTab(value);}}
        onKeyDown={event=>{
          const options:Tab[]=["overview","quests","permission"];
          const index=options.indexOf(value);
          const next=event.key==="ArrowRight"?options[(index+1)%3]:event.key==="ArrowLeft"?options[(index+2)%3]:event.key==="Home"?options[0]:event.key==="End"?options[2]:null;
          if(next){event.preventDefault();setFocusError(undefined);setTab(next);document.getElementById("creation-tab-"+next)?.focus();}
        }} tabIndex={tab===value?0:-1}>{value[0].toUpperCase()+value.slice(1)}</button>)}</div>
      {editRoute&&campaignNotices}
      {loadingPanel?<div className={styles.panel}><LoadingSkeleton label="Loading campaign content…" lines={editRoute?10:1}/></div>:
      waitingForEdit ? !signer&&<RevampAlert tone="info">{accessMessage}</RevampAlert> :
      <div role="tabpanel" id={`creation-panel-${tab}`} aria-labelledby={`creation-tab-${tab}`} className={styles.form}>
      {tab==="overview"&&<>
        {!qaEdit&&detailsPanel}
        {configuration}
        {qaEdit&&detailsPanel}
        <section className={styles.panel}><h2>Rules and eligibility</h2><fieldset className={styles.fields} disabled={!editable}>
          <div className={styles.half}><CreationField label="Verification requirement"><RevampSelect label="Verification requirement" value={String(model.verification)} options={[{value:"0",label:"No verification needed"},{value:"1",label:"Telegram verified"},{value:"2",label:"KYC verified"},{value:"4",label:"DID verified"},{value:"8",label:"Manual verification"},{value:"16",label:"Twitter verified"},{value:"32",label:"Discord verified"},{value:"64",label:"Reddit verified"},...(![0,1,2,4,8,16,32,64].includes(model.verification)?[{value:String(model.verification),label:`Existing combined requirements (${model.verification})`}]:[])]} onValueChange={value=>change({verification:Number(value)})} disabled={!editable}/></CreationField></div>
          <CreationField label="Campaign rules">{readOnly?
            <div className={styles.readRules}>{model.rules.length?model.rules.map((rule,i)=><p key={i}>{rule}</p>):"No rules."}</div>:
            <CampaignRules rules={model.rules} onChange={rules=>change({rules})}/>}</CreationField>
        </fieldset></section>
      </>}
      {tab==="quests"&&<>{model.quests.map((quest,index)=><QuestRow display={display} key={`${scope}:${draftId}:${formVersion}:${quest.id}`} quest={quest}
        readOnly={readOnly} focusError={focusError}
        savedQuest={savedQuests.get(quest.id)} index={index} total={model.quests.length} errors={questErrors}
        rewardAssets={rewardCreation?rewardAssets:undefined} disabled={!editable} onChange={questUpdate}
        move={moveQuest} remove={removeQuest}/>)}{errors.quests&&<p role="alert" className={styles.fieldError}>{errors.quests}</p>}{!readOnly&&<button type="button" data-add-quest className={styles.addQuest} disabled={!editable} onClick={()=>change(current=>({...current,quests:[...current.quests,newCreationQuest(current.nextQuestId)],nextQuestId:current.nextQuestId+1}))}>Add quest</button>}</>}
      {tab==="permission"&&granularReviewers&&client&&<CampaignReviewersEditor snapshot={authorization.snapshot} client={client} words={model.staff} original={protocol.protocolData&&campaignTypeId?authorization.snapshot?.campaignData?.staff_lock_hash_vec.map(v=>ccc.hexFrom(v))??[]:[]} disabled={!canEditStaff} onChange={staff=>change({staff})}/>}
      {tab==="permission"&&manage&&reviewerAccess&&capabilities.roles.reviewerView&&
        <Link className={styles.textButton} href={`/revamp/campaign/${campaignTypeId}/reviewers`}>View my permissions</Link>}
      {tab==="permission"&&!granularReviewers&&<section className={styles.panel}><h2>Campaign permission</h2>{model.staff.length>0&&<><h3>Current reviewers</h3><div className={styles.reviewers}>{model.staff.map(hash=><div className={styles.reviewer} key={hash}><div className={styles.reviewerIdentity}><code title={hash}>{hash.slice(0,14)}…{hash.slice(-8)}</code><button type="button" className={styles.iconButton} aria-label={`Copy reviewer ${hash}`} onClick={()=>{void (async()=>{try{if(!navigator.clipboard)throw new Error("Clipboard unavailable");await navigator.clipboard.writeText(hash);show("success","Reviewer lock hash copied.");}catch{setError("Unable to copy the reviewer lock hash.");}})();}}><CreationAsset name="copy"/></button></div><button type="button" className={styles.iconButton} disabled={!canEditStaff} aria-label={`Remove reviewer ${hash}`} onClick={()=>change({staff:model.staff.filter(value=>value!==hash)})}><CreationAsset name="remove"/></button></div>)}</div></>}<fieldset className={styles.staffEntry} disabled={!canEditStaff}><CreationField label="Input method"><RevampSelect label="Reviewer input method" value={staffMethod} options={[{value:"address",label:"CKB address"},{value:"hash",label:"Lock hash"}]} onValueChange={setStaffMethod} disabled={!canEditStaff}/></CreationField><CreationField label={staffMethod==="address"?"CKB address":"Lock hash"} error={errors.staff}><RevampInput aria-label="Reviewer address or lock hash" value={staffInput} onChange={event=>setStaffInput(event.target.value)} placeholder={staffMethod==="address"?"Enter CKB address":"0x…"}/></CreationField><RevampButton variant="secondary" onClick={()=>void addStaff()} loading={staffAdding} disabled={!staffInput.trim()||!canEditStaff}>Invite as reviewer</RevampButton></fieldset></section>}
      </div>}
    </div>{(!waitingForEdit||loadingPanel)&&<aside className={styles.preview}><h2>Campaign preview</h2>
      {waitingForEdit ? <div className={styles.panel}><LoadingSkeleton lines={13}/></div> : <>
      <CreationPreview display={display} model={model} fundingAssets={rewardCreation?rewardAssets:undefined} underReview={Boolean((campaignTypeId||launch?.campaignId)&&!protocol.protocolData?.campaigns_approved.some(value=>ccc.hexFrom(value).toLowerCase()===(campaignTypeId||launch?.campaignId)?.toLowerCase()))}/>{needsFunding&&<><div className={styles.previewDivider}/><CreationFundingSummary model={model} assets={rewardAssets}/></>}{qaEdit&&<>
      {storageNotice}
      {!mobile&&<div className={styles.draftTools}>{draftTools}</div>}
    </>}
    {creatingOverview&&editable&&model.start&&model.end&&!validation.start&&!validation.end&&<>
      <div className={styles.previewDivider}/>
      <div className={styles.launchActions}><p className={styles.caption}>{launchNotice}</p></div>
    </>}
    {!compactActions&&!qaEdit&&<><div className={styles.previewDivider}/><div className={styles.launchActions}>
      {issue}
      {!mobile&&<div className={styles.draftLaunchButtons}>{actions}</div>}
      {!campaignTypeId&&<p className={styles.caption}>{launchNotice}</p>}
    </div></>}
    </>}</aside>}</div>
    {modal==="save-draft"&&<CreationModal open kind="save-template" title="Name this draft?" description="A draft name becomes the campaign title." onClose={()=>setModal(null)}>
      <CreationField label="Draft name"><RevampInput aria-label="Draft name" value={draftName} onChange={event=>setDraftName(event.target.value)}/></CreationField>
      {error&&<RevampAlert tone="error">{error}</RevampAlert>}
      <div className={styles.modalActions}>
        <RevampButton variant="secondary" disabled={!editable} onClick={()=>{if(save())setModal(null);}}>Save as untitled</RevampButton>
        <RevampButton disabled={!editable||!draftName.trim()} onClick={()=>{if(save(false,draftName))setModal(null);}}>Save draft</RevampButton>
      </div>
    </CreationModal>}
    {modal==="drafts"&&<CreationDraftDialog drafts={drafts} disabled={!canResumeDraft}
      onClose={()=>setModal(null)} onResume={resumeDraft}/>}
    <CreationModal open={modal==="templates"} title="Use campaign templates" description="Set dates and reviewers separately." onClose={()=>setModal(null)}><div className={styles.savedTemplates}><h3>Saved templates</h3><div className={styles.choiceList} data-scroll-inset>{templates.length?templates.map(item=><label key={item.id}><input type="radio" name="template" checked={selection===item.id} onChange={()=>setSelection(item.id)}/><span><strong>{item.name}</strong><small>{item.model.quests.length} quest{item.model.quests.length===1?"":"s"} · {item.model.rules.length} rule{item.model.rules.length===1?"":"s"}</small></span></label>):<p className={styles.caption}>0 saved templates found. Use “Save as template” to reuse this campaign setup later.</p>}</div></div>{template&&<details className={styles.templateSummary}><summary>Preview preset values</summary><strong>{template.model.title||template.name}</strong><p>{template.model.summary}</p><small>{template.model.verification?`Verification requirements: ${template.model.verification}`:"No verification needed"}</small><strong className={styles.templateRulesHeading}>Campaign rules</strong>{template.model.rules.length?<ol>{template.model.rules.map((rule,index)=><li key={index}>{rule}</li>)}</ol>:<p>No campaign rules</p>}<strong className={styles.templateRulesHeading}>Quests</strong><ol>{template.model.quests.map(quest=><li key={quest.id}>{quest.title||"Untitled quest"}</li>)}</ol></details>}<div className={styles.modalActions}>{!templates.length?<RevampButton disabled={!editable} onClick={()=>setModal("save-template")}>Save as template</RevampButton>:<RevampButton disabled={!template||!editable||Boolean(campaignTypeId)} onClick={()=>{if(template){setReplacement(template);setModal("replace");}}}>Apply template</RevampButton>}</div></CreationModal>
    {modal==="save-template"&&<SaveTemplateDialog initialName={model.title} disabled={!canResumeDraft}
      onClose={()=>setModal(null)} onSave={name=>{
        if(!scope||!canResumeDraft||scopeRef.current!==scope||accountRef.current.hash!==identityHash)return;
        saveCreationTemplate(scope,name,model);
        refreshLocal();setModal(null);show("success","Template saved on this device.");
      }}/>}
    <CreationModal open={modal==="replace"} kind="compact" title="Replace campaign with template?" description="Unsaved changes will be lost. Saved drafts are kept." onClose={()=>{setModal(null);setReplacement(null);}}><div className={styles.modalActions}><RevampButton variant="secondary" onClick={()=>{setModal(null);setReplacement(null);}}>Cancel</RevampButton><RevampButton onClick={replace}>Confirm replacement</RevampButton></div></CreationModal>
    {modal === "delete" && targetQuest && <QuestDeleteDialog quest={targetQuest} number={deleteIndex + 1}
      disabled={!editable} onClose={closeDelete} onDelete={() => {
        if (!editable || targetQuest.deletionBlockedReason) return;
        change({quests:model.quests.filter(quest => quest.id !== deleting)});
        closeDelete();
      }}/>}
    {modal==="leave"&&<LeaveCampaignDialog editing={Boolean(campaignTypeId)} disabled={!editable} error={error} onClose={()=>setModal(null)}
      onDiscard={()=>{
        if(!scope||!editable||scopeRef.current!==scope||accountRef.current.hash!==identityHash)return;
        autosaveEnabled.current=false;
        try{discardCreationChanges(scope,draftId);setDirty(false);setModal(null);finishLeaving(leaveHref);}
        catch(failure){autosaveEnabled.current=true;setError(message(failure));}
      }}
      onSave={()=>{if(save(true)){autosaveEnabled.current=false;setModal(null);finishLeaving(leaveHref);}}}/>}
    {deadline && deadlineOpen && authorization.snapshot && qaCampaign===deadline.campaignTypeId &&
      identityHash===("actor" in deadline ? deadline.actor : deadline.signerLockHash) &&
      <CreationDeadlineReview snapshot={authorization.snapshot} action={deadline} zone={model.timeZone}
        onClose={()=>{
          setDeadlineOpen(false);
          try{setDeadline(readRewardQaDeadlineReceipt(identityHash,deadline.campaignTypeId,localStorage));}
          catch(failure){setError(message(failure));}
        }}
        onResolved={confirmed=>{
          setDeadline(null);setDeadlineOpen(false);
          if(!confirmed){setError("The deadline update was rejected. Check your changes before trying again.");return;}
          if(scope && "signerLockHash" in deadline){
            autosaveEnabled.current=false;
            const draft=readCreationStore(scope).drafts.find(item=>item.id===draftId);
            if(draft?.autosaved && editSignature(draft.autosaved)===editSignature(model)){
              try{removeCreationDraft(scope,draftId);}catch{/* The confirmed update remains authoritative. */}
            }
          }
          setConfirmedDeadline(`${scope}:${qaCampaign}`);
          setLoadAttempt(value=>value+1);
        }}/>}
    <CreationModal open={modal==="review-launch"} kind="funding" title="Review campaign funding" description="Testnet · Storage and network fees are extra." onClose={()=>setModal(null)}>
      {localContent&&<p className={styles.caption}>Independent QA. The full description and quest content are saved in this browser without publishing to public relays. Campaign metadata, event IDs and rewards are public on Testnet.</p>}
      <CreationFundingSummary review model={model} assets={rewardAssets}/><div className={styles.modalActions}><RevampButton variant="secondary" onClick={()=>setModal(null)}>Back to editing</RevampButton><RevampButton disabled={!editable||blocked} onClick={()=>void startLaunch(true)}>Continue to wallet</RevampButton></div></CreationModal>
  </main>;
}
