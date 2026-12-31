"use client";
import {useCopyValue} from "./copy-feedback";
import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import {useCampaignMutationBlock} from "@/lib/revamp/use-campaign-mutation";
import {usePublishedCampaign} from "@/lib/revamp/use-campaign-results";
import {isMixedCloseCase, isReviewerCloseCase} from "@/lib/revamp/campaign-mutation";

import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type Ref } from "react";
import Link from "next/link";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { ccc } from "@ckb-ccc/connector-react";
import type { CampaignDataLike, QuestDataLike, UserDataLike } from "ssri-ckboost/types";
import { useNostrFetch } from "@/hooks/use-nostr-fetch";
import { resolveSubmissionContent, type ResolvedSubmissionContent } from "@/lib/utils/submission-export";
import { buildReviewExport, buildReviewQueue, getScopedReviewCounts, normalizeReviewId, reconcileReviewSelection, resolveReviewQuestContent, reviewContributorName, unsupportedReviewRewardReason, type ReviewRow, type ReviewStatus } from "@/lib/revamp/submission-review";
import { buildCampaignRewards, type CampaignRewardDisplay } from "@/lib/revamp/campaign-rewards";
import { cellToCampaignDisplay } from "@/lib/utils/campaign-utils";
import { getLatestProfileAvatar } from "@/lib/profile/profile-data";
import { decodeCreationDescription } from "@/lib/revamp/creation-content";
import { assertCreationEditDeployment } from "@/lib/revamp/creation-deployment";
import { REVIEWER_QA_PROTOCOL } from "@/lib/revamp/reviewer-access";
import { useSubmissionReview, type ReviewApprovalState, type ReviewDataset } from "@/lib/revamp/use-submission-review";
import { readReviewApprovalTime } from "@/lib/revamp/contributor-approval-time";
import { startReviewFunding, takeReviewFundingSelection } from "@/lib/revamp/submission-review-feedback";
import { useRevampSnackbar } from "./snackbar";
import {reviewerPermissionsEnabled} from "@/lib/revamp/reviewer-access-code";
import {formatCreationReward} from "@/lib/revamp/creation-rewards";
import {SigningProgress} from "./signing-progress";
import {ReviewFundingDialog} from "./review-funding-dialog";
import { RevampButton, RevampIcon, RevampSelect, RevampTag } from "./ui";
import { useRevampTheme } from "./theme";
import { RevampSiteShell } from "./site-shell";
import { FigmaIcon } from "./figma-icon";
import { CampaignHero } from "./contributor-header";
import { ProfileAvatar } from "./profile-avatar";
import { SubmissionNostrEvidence, SubmissionResponseFields } from "./submission-evidence";
import { SubmissionReviewLoading } from "./submission-review-loading";
import {ReviewQueueList, nextQueueSort, type QueueSort} from "./review-queue-list";
import styles from "./submission-review.module.css";

const CampaignConclusionActions=lazy(()=>import("./reward-conclusion-actions"));
const CampaignReopen = lazy(() => import("./campaign-reopen"));

function supportsDeadlineChange(data: ReviewDataset) {
  const {capabilities, protocolCell, campaignCell} = data.context;
  if (process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA !== "1" || !reviewerPermissionsEnabled() ||
      data.signer?.client?.addressPrefix !== "ckt" || protocolCell?.cellOutput.type?.hash() !== REVIEWER_QA_PROTOCOL ||
      !capabilities.canEditCampaign || !capabilities.canReviewSubmissions) return false;
  try {
    assertCreationEditDeployment(capabilities.roles.admin, campaignCell.cellOutput.lock.codeHash);
    return true;
  } catch {
    return false;
  }
}

// The header and the footer describe different chain events. Each uses the
// viewer's local time zone at that instant, including any daylight saving.
const reviewTime = (value: unknown) => {
  const ms = new Date(Number(value)).getTime();
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const parts = new Intl.DateTimeFormat("en-US", {
    month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit",
    hourCycle: "h23", timeZoneName: "longOffset",
  }).formatToParts(ms);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(item => item.type === type)?.value;
  const zone = part("timeZoneName")?.replace(/^GMT/, "UTC");
  const offset = zone === "UTC" ? "UTC+00:00" : zone;
  if (!offset || !/^UTC[+-]\d{2}:\d{2}$/.test(offset)) return null;
  return {date: `${part("month")} ${part("day")}, ${part("year")}`, clock: `${part("hour")}:${part("minute")}`, offset};
};
const shorten = (id: string) => id.length > 24 ? `${id.slice(0, 10)}…${id.slice(-8)}` : id;
const countLabel = (amount: number | string, unit: "participant" | "submission" | "point") =>
  `${amount} ${unit}${String(amount) === "1" ? "" : "s"}`;

function SubmissionQueue({rows, users, selectedKey, sort, onSort, onSelect}: {
  rows: ReviewRow[]; users: ReadonlyMap<string, UserDataLike>; selectedKey: string;
  sort?: QueueSort; onSort: (field: QueueSort["field"]) => void; onSelect: (key: string) => void;
}) {
  const entries = rows.map(row => ({row, name: reviewContributorName(row.userTypeId, users.get(row.userTypeId), row.walletAddress, "queue"), time: reviewTime(row.submission_timestamp)}));
  const sharedOffset = entries.every(item => item.time?.offset === entries[0].time?.offset) ? entries[0]?.time?.offset : null;
  return <ReviewQueueList selectedKey={selectedKey} sort={sort} sharedOffset={sharedOffset}
    onSort={onSort} onSelect={onSelect} entries={entries.map(({row, name, time}) => ({
      name, key:row.key, title:row.walletAddress ?? row.userTypeId, timestamp:Number(row.submission_timestamp),
      submitted:time ? `${time.date}, ${time.clock}${sharedOffset ? "" : " " + time.offset}` : "-",
    }))}/>;
}

function ApprovalTime({dataset, questId, userTypeId, approvedAt}: {
  dataset?: ReviewDataset; questId: number; userTypeId: string; approvedAt?: number;
}) {
  const confirmed = reviewTime(approvedAt);
  const needsHistory = !confirmed && dataset?.context.capabilities.canViewSubmissions && reviewerPermissionsEnabled();
  const request = useMemo(() => needsHistory && dataset ? {dataset, questId, userTypeId} : null,
    [needsHistory, dataset, questId, userTypeId]);
  const [history, setHistory] = useState<{request: typeof request; time?: number} | null>(null);
  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    // Avoid starting an RPC chain for rows passed over while navigating.
    const timer = setTimeout(() => {
      void readReviewApprovalTime(request.dataset, request.questId, request.userTypeId, controller.signal)
        .then(time => { if (!controller.signal.aborted) setHistory({request, time}); });
    }, 150);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [request]);
  if (request && history?.request !== request) return <>Checking approval time…</>;
  const approved = confirmed ?? (request ? reviewTime(history?.time) : null);
  return <>{approved ? `${approved.date} at ${approved.clock} ${approved.offset}` : "Approval time unavailable"}</>;
}

function SubmissionWalletAddress({address}: {address: string}) {
  const {copied,copy}=useCopyValue(address);
  return <div className={styles.wallet}>
    <button type="button" onClick={copy} title={address} aria-label="Copy contributor wallet address">
      {address.length > 12 ? `${address.slice(0, 4)}…${address.slice(-4)}` : address}
      <span aria-hidden="true" className={styles.copyIcon}/>
    </button>
    {copied && <span role="status">Copied</span>}
    {copied === false && <span role="alert">Copy unavailable. Select the full address. <code>{address}</code></span>}
  </div>;
}

function ReviewEvidence({row, quest, index, user, busy, signing, retryApproval, retryRef, approvedAt, historyDataset, onApprove, canApprove=true, rewardDisplay}: {
  row: ReviewRow; quest: QuestDataLike; index: number; user?: UserDataLike;
  historyDataset?: ReviewDataset;
  signing: boolean;
  retryApproval?: boolean;
  retryRef?: Ref<HTMLButtonElement>;
  rewardDisplay?: CampaignRewardDisplay;
  busy: boolean; approvedAt?: number; onApprove: () => void;canApprove?:boolean;
}) {
  const {fetchSubmission} = useNostrFetch();
  const submitted = reviewTime(row.submission_timestamp);
  const name = reviewContributorName(row.userTypeId, user, row.walletAddress, "detail");
  const initials = name.trim().split(/\s+/).slice(0, 2).map(part => Array.from(part)[0]).join("").toUpperCase();
  // Use the on-chain quest for amounts. Resolved content supplies only the prompts and title.
  const assets = useMemo(() => buildCampaignRewards({quests:[quest]}, rewardDisplay)
    .filter(reward => reward.kind !== "points"), [quest, rewardDisplay]);
  const [retry, setRetry] = useState(0);
  const request = useMemo(() => ({content: row.submission_content, quest, fetchSubmission, retry}),
    [row.submission_content, quest, fetchSubmission, retry]);
  const [evidence, setEvidence] = useState<{
    request: typeof request; resolved?: ResolvedSubmissionContent; resolvedQuest?: QuestDataLike; error: string | null;
  } | null>(null);
  // A refresh can change the proof without changing the contributor or timestamp.
  const current = evidence?.request === request ? evidence : null;
  const {resolved, resolvedQuest, error = null} = current ?? {};
  const loading = !current;
  useEffect(() => {
    let cancelled = false;
    Promise.all([resolveSubmissionContent(request.content, request.fetchSubmission),
      resolveReviewQuestContent(request.quest, request.fetchSubmission)]).then(([result, requirements]) => {
      if (cancelled) return;
      setEvidence({request, resolved:result, resolvedQuest:requirements,
        error:result.events.some(event => event.error) ? "Some Nostr evidence could not be loaded. Retry before approving." : null});
    }).catch(failure => {
      if (!cancelled) setEvidence({request, error:failure instanceof Error ? failure.message : "Unable to load evidence."});
    });
    return () => {cancelled = true;};
  }, [request]);

  return <div className={styles.evidence} aria-label="Selected submission details">
    <div className={styles.detailHeading}>
      <div className={styles.detailTitle}>
        <span className={styles.avatar} aria-hidden="true"><ProfileAvatar value={getLatestProfileAvatar(user?.profile_data)} fallback={initials}/></span>
        <div>
          <h3 data-person-name title={row.walletAddress ?? row.userTypeId}>{name}</h3>
          {row.walletAddress && <SubmissionWalletAddress key={row.walletAddress} address={row.walletAddress}/>}
        </div>
      </div>
      <div className={styles.detailMeta}>
        {row.status === "pending" ? <RevampTag className={styles.pendingTag} pill tone="amber">Pending review</RevampTag>
          : <RevampTag pill tone="green">Approved</RevampTag>}
        <p>Quest {index + 1} · {submitted ? `Submitted ${submitted.date} · ${submitted.clock} ${submitted.offset}` : "Submission time unavailable"}</p>
      </div>
    </div>
    {loading ? <div className={styles.evidenceLoading}><LoadingSkeleton label="Loading submitted evidence…"/></div> : <>
      {resolvedQuest && <SubmissionResponseFields quest={resolvedQuest} content={resolved?.resolvedContent ?? ""} heading={
        <div className={styles.responseHeading}>
          <span>Quest {index + 1}</span>
          <strong>{resolvedQuest.metadata.title}</strong>
          <span className={styles.rewards} role="group" aria-label="Quest rewards">
            <span><FigmaIcon name="trophy" size={18}/>{countLabel(String(quest.points), "point")}</span>
            {assets.map(asset => <span key={asset.key}>
              <FigmaIcon name={asset.kind === "ckb" ? "ckb" : "udt"} size={16}/>{asset.amount} {asset.label}
            </span>)}
          </span>
        </div>
      } />}
      <SubmissionNostrEvidence events={resolved?.events ?? []} loading={loading} error={error} onRetry={() => setRetry(value => value + 1)} />
    </>}
    <div className={styles.detailActions}>{row.status === "pending" && canApprove
      ? <RevampButton ref={retryApproval ? retryRef : undefined} variant={signing ? "primary" : "secondary"} loading={signing}
          disabled={busy || loading || Boolean(error) || Boolean(unsupportedReviewRewardReason(quest))}
          aria-describedby={unsupportedReviewRewardReason(quest) ? `review-quest-${Number(quest.quest_id)}-unsupported` : undefined}
          onClick={onApprove}>{signing ? "Awaiting signature…" : retryApproval ? "Retry approval" : "Approve"}</RevampButton>
      : row.status === "approved" ? <p className={styles.approvedNote}>Quest {index + 1} approved · <ApprovalTime
          dataset={historyDataset} questId={Number(quest.quest_id)} userTypeId={row.userTypeId} approvedAt={approvedAt} />
        </p>:<p className={styles.approvedNote}>View access · Approval requires Edit permission.</p>}
    </div>
  </div>;
}

function ApprovalProgress({approval, explorerBaseUrl, onCheck, data, onTopUp}: {
  approval: ReviewApprovalState; explorerBaseUrl: string; onCheck: () => void;
  data: ReviewDataset; onTopUp: () => void;
}) {
  const funding = approval.phase === "error" && approval.funding?.needsFunding &&
    data.context.capabilities.canEditCampaign ? approval.funding : null;
  const title = {
    checking: "Checking current review access and responses…", signing: "Confirm approval in your wallet",
    submitting: "Submitting the signed approval…", confirming: "Approval broadcast · Waiting for confirmation", pending: "Approval is still awaiting confirmation",
    confirmed: "Approval confirmed", error: "Approval was not completed",
  }[approval.phase];
  if (approval.phase !== "error" && approval.phase !== "confirmed") {
    return <SigningProgress title={approval.userTypeIds.length > 1 ? "Approve submissions" : "Approve submission"}
      stage={approval.phase === "checking" ? "preparing" : approval.phase === "signing" ? "wallet" :
        approval.phase === "submitting" ? "submitting" : "confirming"}
      detail={title} paused={approval.phase === "pending"} txHash={approval.txHash}>
      {approval.message && <p>{approval.message}</p>}
      {approval.txHash && <a href={explorerBaseUrl + approval.txHash} target="_blank" rel="noopener noreferrer">View transaction</a>}
      {approval.phase === "pending" && <RevampButton size="small" variant="secondary" onClick={onCheck}>Check confirmation</RevampButton>}
    </SigningProgress>;
  }
  return <section className={styles.transaction} role={approval.phase === "error" ? "alert" : "status"}>
    <div><strong>{title}</strong>{approval.message && <p>{approval.message}</p>}</div>
    {funding && (funding.plan
      ? <ReviewFundingDialog key={data.context.lockHash + funding.campaignTypeId + approval.questId}
          plan={funding.plan} actor={data.context.lockHash} signer={data.signer}
          campaignTypeId={funding.campaignTypeId} onTopUp={onTopUp}/>
      : <div>
          <ul>{funding.assets.filter(asset => BigInt(asset.shortfall) > 0n).map(asset => <li key={asset.symbol}>
            {asset.symbol}: required {formatCreationReward(BigInt(asset.required), asset.decimals)}, available {formatCreationReward(BigInt(asset.available), asset.decimals)}.
            Suggested deposit: {formatCreationReward(BigInt(asset.suggested), asset.decimals)} {asset.symbol}.
          </li>)}</ul>
          <RevampButton asChild variant="secondary"><Link href={funding.topupHref} onNavigate={onTopUp}>Top up missing rewards</Link></RevampButton>
        </div>)}
    {approval.txHash && <a href={`${explorerBaseUrl}${approval.txHash}`} target="_blank" rel="noopener noreferrer">{shorten(approval.txHash)} ↗</a>}
  </section>;
}

export function SubmissionReviewPage({campaignTypeId}: {campaignTypeId: string}) {
  return <RevampSiteShell><main id="revamp-main" className={styles.main}>
    <ReviewContent campaignTypeId={campaignTypeId} embedded={false}/>
  </main></RevampSiteShell>;
}

type ReviewPanelProps = {campaignTypeId: string; onCampaignChanged?: () => void};
type ReviewEntryProps = ReviewPanelProps & {
  navigationPending?: boolean;
  onViewDenied?: (lockHash: string) => void;
};

export function SubmissionReviewPanel(props: ReviewEntryProps) {
  return <div className={styles.panel}>
    <ReviewContent {...props} embedded/>
  </div>;
}

// Both entry points recheck access for the current wallet independently of tab visibility.
function ReviewContent({campaignTypeId, embedded, onCampaignChanged, navigationPending, onViewDenied}: ReviewEntryProps & {embedded: boolean}) {
  const {open} = ccc.useCcc();
  const review = useSubmissionReview(campaignTypeId);
  const data = review.dataset;
  useEffect(() => {
    if (review.deniedViewer) onViewDenied?.(review.deniedViewer);
  }, [review.deniedViewer, onViewDenied]);
  // The detail page already has navigation and an access placeholder. Don't
  // flash a second access screen or reveal a queue under an unresolved tab.
  const pending = review.access === "loading" || review.access === "scanning" ||
    (review.access === "allowed" && (!data || navigationPending));
  if (embedded && pending) return <SubmissionReviewLoading/>;
  if (data && review.access === "allowed") {
    return <SubmissionReviewWorkspace key={`${campaignTypeId}:${data.context.lockHash}`}
      campaignTypeId={campaignTypeId} review={review} campaign={data.campaignData} embedded={embedded} onCampaignChanged={onCampaignChanged}/>;
  }
  const Heading = embedded ? "h2" : "h1";
  return <div className={styles.accessState} aria-live="polite">
    {!embedded && <Link href={`/revamp/campaign/${campaignTypeId}`}>← Back to campaign</Link>}
    {pending ? <>
      <Heading>{review.access === "scanning" ? "Submissions" : "Checking review access…"}</Heading>
      <SubmissionReviewLoading checking={review.access !== "scanning"}/>
    </> : review.access === "invited" ? <>
      <Heading>Reviewer invitation pending</Heading>
      <p>Accept your invitation with this wallet before you can view or export submissions.</p>
      <RevampButton asChild><Link href={`/revamp/campaign/${campaignTypeId}/reviewers`}>View invitation</Link></RevampButton>
    </> : <>
      <Heading>{review.access === "disconnected" ? "Connect your wallet to review submissions" : review.access === "denied" ? "Review access required" : "Unable to load submissions"}</Heading>
      <p>{review.access === "denied" ? "This wallet doesn’t have access to these submissions. Check your account or contact the campaign organizer." : review.error ?? "Review access is checked for the currently connected wallet."}</p>
    </>}
    {review.access === "disconnected" ? <RevampButton onClick={() => open()}>Connect wallet</RevampButton> : review.access === "error" ? <RevampButton onClick={() => void review.refresh(true)}>Try again</RevampButton> : null}
  </div>;
}

// A refetch may temporarily unmount the workspace while preserving its receipt.
// Announce each outcome once, even if the same receipt reappears after loading.
const announced = new WeakSet<NonNullable<ReviewApprovalState["feedback"]>>();

export function SubmissionReviewWorkspace({campaignTypeId, review, campaign, embedded = false, onCampaignChanged}: ReviewPanelProps & {
  review: ReturnType<typeof useSubmissionReview>;
  campaign: CampaignDataLike;
  embedded?: boolean;
}) {
  const data = review.dataset!;
  const {show, clear, snackbar} = useRevampSnackbar();
  const feedback = review.approval?.feedback;
  const retryRef = useRef<HTMLButtonElement>(null);
  const count = review.approval?.userTypeIds.length ?? 0;
  const {portalContainer} = useRevampTheme();
  const {fetchSubmission} = useNostrFetch();
  // A results link can only focus an existing approved row in the authorized dataset.
  const [winner] = useState(()=>{
    if (typeof window==="undefined" || review.access!=="allowed" || !data.context.capabilities.canViewSubmissions) return null;
    const params=new URLSearchParams(window.location.search);
    const user=params.get("winner"),quest=params.get("quest");
    if (!user || !/^0x[0-9a-f]{64}$/.test(user) || !quest || !/^\d+$/.test(quest)) return null;
    const queue=buildReviewQueue(campaign.quests,data.submissions);
    const row=queue.byQuest.get(Number(quest))?.find(r=>r.status==="approved" && r.userTypeId===user);
    return row ? {quest:String(Number(quest)),key:row.key} : null;
  });
  const [questFilter, setQuestFilter] = useState(winner?.quest ?? "all");
  const [status, setStatus] = useState<ReviewStatus>(winner?"approved":"pending");
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [selected, setSelected] = useState<Record<number, string | null>>(winner ? {[Number(winner.quest)]:winner.key} : {});
  const [restored, setRestored] = useState<ReturnType<typeof takeReviewFundingSelection> & {dataset:ReviewDataset}>();
  const [sorts, setSorts] = useState<Partial<Record<number, QueueSort>>>({});
  const [exporting, setExporting] = useState<number | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const heroCampaign = useMemo(() => embedded ? null : cellToCampaignDisplay(data.context.campaignCell), [embedded, data.context.campaignCell]);
  const queue = useMemo(() => buildReviewQueue(campaign.quests, data.submissions), [campaign.quests, data.submissions]);
  const visibleQuests = campaign.quests.filter(quest => questFilter === "all" || String(Number(quest.quest_id)) === questFilter);
  const selectedIndex = campaign.quests.findIndex(quest => String(Number(quest.quest_id)) === questFilter);
  const questSignature = visibleQuests.map(quest => String(quest.quest_id)).join(",");
  const counts = getScopedReviewCounts(queue, questFilter);
  const busy = review.busy || (review.approval ? ["checking", "signing", "submitting", "confirming", "pending"].includes(review.approval.phase) : false);
  const signing = review.approval?.phase === "signing" ? review.approval : null;

  const deadlineMs = Number(campaign.ending_time) * 1000;
  useEffect(() => {
    // A final approval in the last partial minute needs the actual cutoff.
    let timer: ReturnType<typeof setTimeout>;
    function tick() {
      const current = Date.now();
      setNow(current);
      if (deadlineMs > current) timer = setTimeout(tick, Math.min(60_000, deadlineMs - current));
    }
    tick();
    return () => clearTimeout(timer);
  }, [deadlineMs]);

  useEffect(() => {
    setExpandedId(visibleQuests.length === 1 ? Number(visibleQuests[0].quest_id) : null);
  // IDs and filter define the expansion default; refreshing response data does not collapse a card.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [questSignature, questFilter]);
  useEffect(() => {
    setSelected(previous => Object.fromEntries(visibleQuests.map(quest => {
      const id = Number(quest.quest_id);
      const rows = (queue.byQuest.get(id) ?? []).filter(row => row.status === status);
      return [id, reconcileReviewSelection(rows, previous[id])];
    })));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queue, questSignature, status]);

  useEffect(() => {
    if (!reviewerPermissionsEnabled() || review.refreshing || review.approval || review.access !== "allowed") return;
    const viewer = {actorLockHash:data.context.lockHash, campaignTypeId:campaignTypeId.toLowerCase()};
    const selection = takeReviewFundingSelection(data.signer, viewer, questId => {
      if (!data.context.capabilities.canReviewSubmissions || !data.context.capabilities.canEditCampaign ||
          data.campaignTypeId.toLowerCase() !== viewer.campaignTypeId) return [];
      return (queue.byQuest.get(questId) ?? []).filter(row => row.status === "pending" &&
        Number(row.quest_id) === questId && normalizeReviewId(row.campaign_type_id) === viewer.campaignTypeId);
    });
    if (!selection) return;
    setStatus("pending");
    setQuestFilter(String(selection.questId));
    setExpandedId(selection.questId);
    setSelected({[selection.questId]:selection.key});
    setRestored({...selection, dataset:data});
  }, [campaignTypeId, data, queue, review.access, review.approval, review.refreshing]);

  const toggleQuest = (id: number) => {
    if (expandedId === id && questFilter !== "all" && campaign.quests.length > 1) {
      setQuestFilter("all");
    }
    setExpandedId(previous => previous === id ? null : id);
  };

  function sortQuest(id: number, field: QueueSort["field"]) {
    setSorts(previous => ({...previous, [id]:nextQueueSort(previous[id], field)}));
  }

  const {authorizeExport} = review;
  const exportQuest = useCallback(async (quest: QuestDataLike, questNumber: number, format: "csv" | "markdown") => {
    const questId = Number(quest.quest_id);
    setExporting(questId); setExportError(null);
    try {
      await authorizeExport();
      const rows = queue.byQuest.get(questId) ?? [];
      // An empty export only needs the on-chain title. No evidence or field labels are involved.
      const requirements = rows.length ? await resolveReviewQuestContent(quest, fetchSubmission) : quest;
      const output = await buildReviewExport({format, campaignTitle: campaign.metadata.title, campaignTypeId, quest: requirements, questNumber, rows, userDetails: data.userDetails, fetchSubmission});
      await authorizeExport();
      const url = URL.createObjectURL(new Blob([output.content], {type: output.mimeType}));
      const link = document.createElement("a"); link.href = url; link.download = output.filename;
      document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (failure) {setExportError(failure instanceof Error ? failure.message : "Export failed.");}
    finally {setExporting(null);}
  }, [campaign.metadata.title, campaignTypeId, queue, data.userDetails, fetchSubmission, authorizeExport]);

  const isApproved = data.context.capabilities.isApproved;
  const deadlinePassed = deadlineMs > 0 && now >= deadlineMs;
  const concluded = usePublishedCampaign(data.signer?.client, data.context.protocolCell,
    isApproved ? data.context.campaignCell : undefined, campaignTypeId, deadlinePassed);
  const snapshot = useMemo(() => data.signer?.client && data.context.capabilities.canReviewSubmissions ?
    {...data.context, campaignTypeId, signer:data.signer, client:data.signer.client} : null, [campaignTypeId,data]);
  const reviewerCase = isReviewerCloseCase(campaignTypeId, data.context.protocolCell?.cellOutput?.type?.hash());
  const mixedCase = isMixedCloseCase(campaignTypeId, data.context.protocolCell?.cellOutput?.type?.hash());
  // The reviewer-only campaign has no approval or funding actions. Publication
  // is independently gated by the confirmed pool and verified Edit permission.
  const mutationBlock = useCampaignMutationBlock(reviewerCase || mixedCase ? null : snapshot);
  const canApprove = !concluded && !reviewerCase && (!mixedCase || campaign.quests[0]?.accepted_submission_user_type_ids.length === 0) &&
    data.context.capabilities.canReviewSubmissions && !mutationBlock;
  const readyToConclude = process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA === "1" &&
    (!reviewerCase || data.context.capabilities.roles.reviewerEdit) &&
    (!mixedCase || data.context.capabilities.roles.owner) &&
    isApproved && data.context.capabilities.canEditCampaign && data.context.capabilities.canReviewSubmissions &&
    deadlinePassed &&
    queue.totals.pending === 0 && !busy && !review.error && !review.refreshing;
  const closed = isApproved && !concluded && deadlinePassed;
  const zone = !embedded && closed ? decodeCreationDescription(campaign.metadata.long_description ?? "").timeZone : undefined;
  useEffect(() => {
    if (!feedback || feedback.actorLockHash !== data.context.lockHash ||
        feedback.campaignTypeId !== campaignTypeId.toLowerCase()) return clear();
    if (announced.has(feedback)) return;
    announced.add(feedback);
    switch (feedback.result) {
      case "approved": {
        const approval = review.approval;
        if (approval?.phase === "confirmed") onCampaignChanged?.();
        // Only a new confirmation may move the reviewer out of Pending.
        // Leave other quests and a manually selected filter alone.
        if (closed && approval?.phase === "confirmed" && status === "pending" &&
            (questFilter === "all" || questFilter === String(approval.questId)) &&
            !queue.totals.pending && count > 0) {
          const ids = new Set(approval.userTypeIds.map(normalizeReviewId));
          const approved = (queue.byQuest.get(approval.questId) ?? [])
            .filter(row => row.status === "approved" && ids.has(row.userTypeId));
          if (approved.length === count) {
            // Keep the response just reviewed, even if an older approval sorts first.
            const focused = approved.find(row => row.key === selected[approval.questId]) ?? approved[0];
            setStatus("approved");
            setExpandedId(approval.questId);
            setSelected({[approval.questId]:focused.key});
          }
        }
        show("success", count === 1 ? "1 submission approved." : `${count} submissions approved.`);
        break;
      }
      case "canceled": show("warning", "Approval canceled in wallet."); break;
      case "funded-canceled": show("warning", "Funds added. Approval canceled."); break;
      case "rejected": show("error", "Approval transaction failed."); break;
    }
  }, [feedback, count, data.context.lockHash, campaignTypeId, show, clear, closed, review.approval, status, questFilter, queue, selected, onCampaignChanged]);
  const rejectedNotice = Boolean(snackbar) && feedback?.result === "rejected";
  useEffect(() => {
    if (!rejectedNotice || window.innerWidth >= 800) return;
    // Wait for the toast to reserve footer space. Check confirmation has gone,
    // so expose the matching retry action unless focus moved elsewhere.
    const frame = requestAnimationFrame(() => {
      if (document.activeElement === document.body) retryRef.current?.scrollIntoView?.({block:"nearest"});
    });
    return () => cancelAnimationFrame(frame);
  }, [rejectedNotice]);
  const canReopen = !embedded && closed && !reviewerCase && !mixedCase && !mutationBlock && !busy && !review.error &&
    !review.refreshing && supportsDeadlineChange(data);
  const refresh = () => void review.refresh();
  return <>
    {snackbar}
    {heroCampaign && <CampaignHero campaign={heroCampaign} now={now} platformApproved={isApproved} concluded={concluded}
      showSubmissionDeadline={closed} timeZone={zone}
      deadline={canReopen && <Suspense fallback={null}>
        <CampaignReopen key={`${data.context.campaignCell.outPoint.txHash}:${data.context.campaignCell.outPoint.index}`}
          id={campaignTypeId} signer={data.signer} actor={data.context.lockHash} cell={data.context.campaignCell}
          expired timeZone={zone} onRefresh={refresh} onResolved={refresh}/>
      </Suspense>}
      banner={closed ? undefined : <><strong>Campaign results</strong><span>{countLabel(queue.totals.participants, "participant")} · {countLabel(queue.totals.submissions, "submission")}</span></>} />}
    <section className={styles.workspace} aria-label="Campaign submission review">
      {!embedded && <nav className={styles.tabs} aria-label="Campaign pages" data-concluded={concluded || undefined}>
        <Link href={`/revamp/campaign/${campaignTypeId}`}>Overview</Link>
        <Link href={`/revamp/campaign/${campaignTypeId}?tab=quests`}>{concluded ? "Quests" : `Quests (${campaign.quests.length})`}</Link>
        <Link href={`/revamp/campaign/${campaignTypeId}/review`} aria-current="page">Submissions</Link>
        {concluded && <Link href={`/revamp/campaign/${campaignTypeId}?tab=results`}>Results</Link>}
      </nav>}
      <div className={styles.toolbar}>
        <div className={styles.questSelect}>
          <RevampSelect label="Quest" value={questFilter} triggerClassName={styles.questTrigger} contentClassName={styles.questOptions}
            displayValue={selectedIndex >= 0 ? `Quest ${selectedIndex + 1}` : undefined}
            onValueChange={value => {setQuestFilter(value); setSelected({});}}
            options={[{value: "all", label: "All quests"}, ...campaign.quests.map((quest, index) => ({value: String(Number(quest.quest_id)), label: `Quest ${index + 1}: ${quest.metadata.title}`}))]} />
        </div>
        <RevampButton variant="secondary" className={status === "pending" ? styles.activeFilter : undefined} aria-pressed={status === "pending"} onClick={() => {setStatus("pending"); setSelected({});}}>Pending review ({counts.pending})</RevampButton>
        <RevampButton variant="secondary" className={status === "approved" ? styles.activeFilter : undefined} aria-pressed={status === "approved"} onClick={() => {setStatus("approved"); setSelected({});}}>Approved ({counts.approved})</RevampButton>
        <div className={styles.tools}>
          {!concluded && !reviewerCase && !mixedCase && !mutationBlock && reviewerPermissionsEnabled() && data.context.capabilities.canEditCampaign &&
            <Link href={`/revamp/campaign/${campaignTypeId}/funding`}>Top up campaign rewards →</Link>}
          {reviewerCase && !readyToConclude &&
            <Link href={`/revamp/rewards/qa/${campaignTypeId}/results`}>Reward results →</Link>}
          <RevampButton variant="secondary" loading={review.refreshing} disabled={busy} onClick={() => void review.refresh()}>Refresh</RevampButton>
          {readyToConclude && <Suspense fallback={<span role="status">Checking reward pool…</span>}>
            <CampaignConclusionActions data={data} publicationBlocked={concluded || !!mutationBlock} onRefresh={()=>void review.refresh()} onConfirmed={onCampaignChanged}/>
          </Suspense>}
        </div>
      </div>
      {review.error && <p role="alert" className={styles.error}>{review.error}</p>}
      {mutationBlock && <p role="status">{mutationBlock}</p>}
      {exportError && <p role="alert" className={styles.error}>{exportError}</p>}
      {restored?.dataset === data && !review.approval && status === "pending" && expandedId === restored.questId &&
        selected[restored.questId] === restored.key && <p role="status">
          {restored.confirmed && "Deposit confirmed. "}
          {restored.count === 1 ? "Review this submission again before approving." : "Review these submissions again before approving."}
        </p>}
      {review.approval && <ApprovalProgress approval={review.approval} explorerBaseUrl={review.explorerBaseUrl}
        onCheck={() => void review.checkConfirmation()} data={data}
        onTopUp={() => {
          if (review.approval) startReviewFunding(data.signer, {
            actorLockHash:data.context.lockHash, campaignTypeId:campaignTypeId.toLowerCase(),
            questId:review.approval.questId, userTypeIds:review.approval.userTypeIds,
          }, selected[review.approval.questId]);
        }} />}
      <div className={styles.questCards}>{visibleQuests.map(quest => {
        const questId = Number(quest.quest_id);
        const index = campaign.quests.indexOf(quest);
        const allRows = queue.byQuest.get(questId) ?? [];
        const pendingRows = allRows.filter(row => row.status === "pending");
        const retryIds = review.approval?.questId === questId && review.approval.phase === "error" &&
          (feedback?.result === "funded-canceled" || feedback?.result === "rejected") &&
          feedback.actorLockHash === data.context.lockHash && feedback.campaignTypeId === campaignTypeId
          ? review.approval.userTypeIds : [];
        const retryBatch = retryIds.length > 1 && retryIds.length === pendingRows.length &&
          pendingRows.every(row => retryIds.includes(row.userTypeId));
        const rows = allRows.filter(row => row.status === status);
        const currentRow = rows.find(row => row.key === selected[questId]) ?? rows[0];
        const isExpanded = expandedId === questId;
        const unsupported = unsupportedReviewRewardReason(quest);
        return <article className={styles.questCard} key={questId}>
          <div className={styles.questHeader}>
            <button className={styles.questSummary} aria-expanded={isExpanded} aria-controls={isExpanded ? `review-quest-${questId}` : undefined} onClick={() => toggleQuest(questId)}>
              <span className={styles.disclosure} aria-hidden="true" style={{"--review-icon": `url('/assets/revamp/review-${isExpanded ? "collapse" : "expand"}.svg')`} as CSSProperties} />
              <span><strong>Quest {index + 1} · {quest.metadata.title}</strong><small>{pendingRows.length} pending · {allRows.length - pendingRows.length} approved</small></span>
            </button>
            {isExpanded && <div className={styles.questActions}>
              <DropdownMenu.Root><DropdownMenu.Trigger asChild><RevampButton variant="secondary" disabled={exporting !== null} className={styles.exportButton}><span aria-hidden className={styles.exportIcon} />{exporting === questId ? "Exporting…" : `Export Quest ${index + 1}`}<RevampIcon name="caret-down" /></RevampButton></DropdownMenu.Trigger>
                <DropdownMenu.Portal container={portalContainer ?? undefined}>
                  <DropdownMenu.Content className={styles.exportMenu} sideOffset={4} align="end">
                    <DropdownMenu.Item onSelect={() => void exportQuest(quest, index + 1, "csv")}>CSV</DropdownMenu.Item>
                    <DropdownMenu.Item onSelect={() => void exportQuest(quest, index + 1, "markdown")}>Markdown</DropdownMenu.Item>
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
              {status === "pending" && canApprove && pendingRows.length > 0 &&
                <RevampButton disabled={busy || Boolean(unsupported)}
                  aria-describedby={unsupported ? `review-quest-${questId}-unsupported` : undefined}
                  ref={retryBatch ? retryRef : undefined}
                  className={styles.batchButton} onClick={() => void review.approve(questId, pendingRows)}>
                  {signing?.questId === questId ? "Awaiting wallet signature…" :
                    retryBatch
                      ? `Retry approval · ${countLabel(pendingRows.length, "submission")}`
                      : questFilter === "all" ? `Approve ${countLabel(pendingRows.length, "submission")}` : `Approve ${pendingRows.length} pending`}
                </RevampButton>}
            </div>}
          </div>
          {isExpanded && unsupported && <p className={styles.error} id={`review-quest-${questId}-unsupported`}>{unsupported}</p>}
          {isExpanded && (currentRow ? <div id={`review-quest-${questId}`} className={styles.split} data-single={campaign.quests.length === 1}>
            <SubmissionQueue rows={rows} users={data.userDetails} selectedKey={currentRow.key} sort={sorts[questId]}
              onSort={field => sortQuest(questId, field)}
              onSelect={key => setSelected(previous => ({...previous, [questId]: key}))}/>
            <ReviewEvidence key={`${currentRow.key}:${String(currentRow.submission_timestamp)}`} row={currentRow} quest={quest} index={index}
              user={data.userDetails.get(currentRow.userTypeId)} rewardDisplay={data.rewardDisplay} busy={busy}
              signing={signing?.questId === questId && signing.userTypeIds.includes(currentRow.userTypeId)}
              retryRef={retryRef} retryApproval={retryIds.length === 1 && retryIds[0] === currentRow.userTypeId}
              canApprove={canApprove} approvedAt={review.approvalTimes[currentRow.key]}
              historyDataset={review.access === "allowed" && !review.refreshing ? data : undefined}
              onApprove={() => void review.approve(questId, [currentRow])} />
          </div> : <div id={`review-quest-${questId}`} className={styles.empty}>
            <strong>{status === "pending" ? "No pending submissions" : "No approved submissions"}</strong>
            <button type="button" onClick={() => {setStatus(status === "pending" ? "approved" : "pending"); setSelected({});}}>
              {status === "pending" ? "View approved submissions" : "View pending submissions"}
            </button>
          </div>)}
        </article>;
      })}</div>
      {!visibleQuests.length && <div className={styles.empty}>This campaign has no quests to review.</div>}
    </section>
  </>;
}
