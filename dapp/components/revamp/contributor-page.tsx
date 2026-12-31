"use client";
import { ThemeIcon } from "./theme-icon";
import { hasFixedCampaignSettings, isMixedCloseCase } from "@/lib/revamp/campaign-mutation";
import { CampaignPointsSummary } from "./campaign-points-summary";
import { UnusedQuestFunding } from "./unused-quest-funding";
import { RewardPoolManagement } from "./reward-pool-management";
import { CampaignResultsPanel } from "./campaign-results";
import { useCampaignResults } from "@/lib/revamp/use-campaign-results";
import { useCampaignReview } from "@/lib/revamp/use-campaign-review";

import Link from "next/link";
import { CheckCircle } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {reviewerPermissionsEnabled} from "@/lib/revamp/reviewer-access-code";
import {REWARD_QA_PROTOCOL} from "@/lib/revamp/reward-qa-scope";
import { contributorCapabilities, contributorQuestState } from "@/lib/revamp/contributor-data";
import { useContributorCampaign, useContributorSubmit } from "@/lib/revamp/contributor-hooks";
import { campaignOrganizerName } from "@/lib/revamp/campaign-labels";
import { buildCampaignRewards } from "@/lib/revamp/campaign-rewards";
import { formatCampaignDeadline, formatCampaignSchedule, getCampaignProgress } from "@/lib/revamp/campaign-discovery";
import { RevampSiteShell } from "./site-shell";
import { RevampButton, RevampSkeleton } from "./ui";
import { CampaignHero } from "./contributor-header";
import { ContributorQuest } from "./contributor-quest";
import { CampaignDescriptionError } from "./campaign-description-error";
import { ContributorRichText } from "./contributor-rich-text";
import { ContributorTransactionDock } from "./contributor-transaction";
import { SubmissionReviewLoading } from "./submission-review-loading";
import styles from "./contributor.module.css";

const CampaignReopen = lazy(() => import("./campaign-reopen"));
const SubmissionReviewPanel = lazy(() => import("./submission-review").then(module => ({default: module.SubmissionReviewPanel})));

import {useIsMobile} from "@/hooks/use-mobile";
import {CampaignCreator} from "./campaign-creator";
import shared from "./revamp.module.css";

function Placeholder({ width = "100%", height = 20 }: { width?: string; height?: number }) {
  return <span className={shared.skeletonLine} style={{ width, height }} />;
}

export function CampaignDetailLoading() {
  return <RevampSiteShell>
    <main id="revamp-main" aria-busy="true">
      <span role="status" className={shared.srOnly}>Loading campaign…</span>
      <div className={styles.heroInner} aria-hidden="true">
        <div className={styles.breadcrumbSkeleton}><Placeholder width="min(65%, 280px)" /></div>
        <div className={styles.intro}>
          <Placeholder width="76%" height={40} />
          <Placeholder width="92%" />
          <div className={styles.tags}>
            <Placeholder width="64px" height={24} />
            <Placeholder width="96px" height={24} />
          </div>
        </div>
        <div className={styles.loadingBanner}><Placeholder height={48} /></div>
      </div>
      <div className={styles.layout} aria-hidden="true">
        <div className={styles.main}>
          <div className={styles.loadingTabs}>
            <Placeholder width="80px" />
            <Placeholder width="64px" />
          </div>
          <div className={styles.overview}>
            {[0, 1].map(section => <div key={section} className={shared.skeletonLines}>
              <Placeholder width={section === 0 ? "128px" : "72px"} height={28} />
              <Placeholder />
              <Placeholder width="70%" />
            </div>)}
          </div>
        </div>
        <div className={styles.sidebar}>
          <Placeholder height={88} />
          <div className={styles.stats}>
            {[0, 1, 2].map(index => <Placeholder key={index} height={52} />)}
          </div>
          <Placeholder height={28} />
          <div className={styles.campaignMetadata}>
            <div className={styles.dates}>
              <Placeholder height={60} />
              <Placeholder height={60} />
            </div>
            <Placeholder width="45%" height={60} />
          </div>
        </div>
      </div>
    </main>
  </RevampSiteShell>;
}

export function ContributorCampaignPage({campaignTypeId}:{campaignTypeId:string}) {
  const mobile=useIsMobile();
  const data=useContributorCampaign(campaignTypeId);
  const submission=useContributorSubmit(data.reload, {campaign:data.campaign, identity:data.identity});
  const params=useSearchParams(), pathname=usePathname(), router=useRouter();
  const {results,failed,loading:checking}=useCampaignResults(data.client,data.protocolCell,data.campaign,data.identity?.lockHash);
  // Keep the requested view while its publication proof is being checked.
  // Only an absent or unsupported result should fall back to Overview.
  const requestedTab=params.get("tab");
  const tab=requestedTab==="quests" || requestedTab==="submissions" ? requestedTab
    : requestedTab==="results" && (results || checking || failed) ? "results" : "overview";
  // Only a confirmed review mutation invalidates the contributor snapshot.
  // Keep the reviewer and their transaction receipt mounted until they leave.
  const {campaign, identity, reload}=data;
  // The review scan can see a revocation newer than the campaign snapshot.
  // Only invalidate the matching account; a fresh snapshot re-evaluates it.
  const [deniedViewer,setDeniedViewer]=useState<typeof identity>(null);
  const onViewDenied=useCallback((lockHash:string)=>{
    if(identity?.lockHash===lockHash) setDeniedViewer(identity);
  },[identity]);
  const [reviewedSnapshot,setReviewedSnapshot]=useState<typeof campaign>(null);
  const onCampaignChanged=useCallback(()=>setReviewedSnapshot(campaign),[campaign]);
  const refreshingReview=!!campaign && campaign===reviewedSnapshot && tab!=="submissions";
  useEffect(()=>{
    if(refreshingReview) reload();
  },[refreshingReview,reload]);
  const [expanded,setExpanded]=useState<number|null>(null),[now,setNow]=useState(Date.now);
  useEffect(()=>{const interval=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(interval);},[]);
  const capabilities=campaign && data.protocol ? contributorCapabilities(campaign,data.protocol,identity,data.eligible,undefined,data.protocolCell) : null;
  const review=useCampaignReview(data.client,data.protocolCell,capabilities && !capabilities.isApproved ? campaign : null);
  const [confirmation,setConfirmation]=useState<{scope:string;end:number;until:number}|null>(null);
  const rewards=useMemo(()=>campaign ? buildCampaignRewards(campaign,data.rewardDisplay) : [],[campaign,data.rewardDisplay]);
  const firstQuest=campaign?.quests[0] ? Number(campaign.quests[0].quest_id) : null;
  // The selected quest belongs to the campaign. Each wallet's answers still
  // live in a separate keyed editor, even when connecting from a later quest.
  useEffect(()=>{setExpanded(firstQuest);},[campaignTypeId,firstQuest]);
  const questList=useRef<HTMLDivElement>(null);
  const focusQuest=useRef(false);
  useEffect(()=>{
    if(!focusQuest.current || tab!=="quests" || data.contentLoading || !questList.current)return;
    focusQuest.current=false;
    const header=questList.current.querySelector<HTMLButtonElement>('button[aria-expanded="true"]');
    header?.focus();
    header?.scrollIntoView?.({block:"nearest"});
  },[expanded,tab,data.contentLoading]);
  // Count each current quest once, even if the user's response was revised
  // or only the campaign's acceptance record is still available.
  const {firstSubmitted,firstRemaining}=useMemo(()=>{
    let firstSubmitted:number|null=null, firstRemaining:number|null=null;
    if(campaign && identity) {
      for(const quest of campaign.quests){
        const id=Number(quest.quest_id);
        const state=contributorQuestState(campaign,identity,id);
        if(state.accepted || state.submission) firstSubmitted ??= id;
        else firstRemaining ??= id;
        if(firstSubmitted!==null && firstRemaining!==null) break;
      }
    }
    return {firstSubmitted,firstRemaining};
  },[campaign,identity]);
  function changeTab(next:string){const query=new URLSearchParams(params.toString());if(next==="overview")query.delete("tab");else query.set("tab",next);const suffix=query.toString();router.push(`${pathname}${suffix?`?${suffix}`:""}`,{scroll:false});}
  // Keep the standalone /review URL for bookmarks and new windows. Only a
  // regular click in this detail view should switch the local tab.
  function openReview(event:MouseEvent<HTMLAnchorElement>){
    if(event.defaultPrevented || event.button!==0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if(tab!=="submissions") changeTab("submissions");
  }
  if(!/^0x[0-9a-f]{64}$/i.test(campaignTypeId)) return <RevampSiteShell><main id="revamp-main" className={styles.empty}><h1>Invalid campaign link</h1><Link href="/revamp">Return to campaigns</Link></main></RevampSiteShell>;
  const loadingPage=data.loading && !refreshingReview;
  if(!data.error && (loadingPage || !campaign || !data.protocol)) return <CampaignDetailLoading/>;
  if(loadingPage || !campaign || !data.protocol || !capabilities) return <RevampSiteShell><main id="revamp-main" className={styles.empty}>{data.error?<><h1>Campaign unavailable</h1><p role="alert">{data.error}</p><RevampButton onClick={data.reload}>Retry</RevampButton><Link href="/revamp">Return to campaigns</Link></>:<p role="status">Loading campaign…</p>}</main></RevampSiteShell>;
  const accountReady=!data.accountLoading && !data.accountError && (!data.signer || identity!==null);
  const canViewSubmissions=accountReady && capabilities.canViewSubmissions && identity!==deniedViewer;
  const canShowProgress=accountReady && capabilities.isApproved && capabilities.status!=="upcoming";
  // Only the isolated QA results hook can return these states. Its pool can
  // conclude before the scheduled end, independently of the campaign cell.
  const resultGuard = !capabilities.isApproved ? undefined
    : results ? "published" : failed ? "failed" : checking ? "checking" : undefined;
  const showOwn=canShowProgress && firstSubmitted!==null && (!!resultGuard || capabilities.status==="completed" || firstRemaining===null);
  const canStart=!resultGuard && canShowProgress && capabilities.submissionsOpen && firstQuest!==null && !showOwn;
  const action=showOwn ? "View my submissions" : !canStart ? "View quests" : firstSubmitted===null ? "Start quest" : "Continue on quest";
  function openQuests(){
    focusQuest.current=true;
    setExpanded(showOwn ? firstSubmitted : canStart ? firstRemaining ?? firstQuest : firstQuest);
    changeTab("quests");
  }
  function toggleQuest(id:number){
    focusQuest.current=expanded!==id;
    setExpanded(expanded===id?null:id);
  }
  const points=rewards.find(reward=>reward.kind==="points");
  const progress=getCampaignProgress(campaign,now);
  const scope=campaignTypeId+":"+identity?.lockHash;
  const fixedSettings=hasFixedCampaignSettings(campaignTypeId,data.protocolCell?.cellOutput.type?.hash());
  const mixedCase=isMixedCloseCase(campaignTypeId,data.protocolCell?.cellOutput.type?.hash());
  const qaCampaign=data.protocolCell?.cellOutput.type?.hash()===REWARD_QA_PROTOCOL;
  const qaEditor=qaCampaign && accountReady && capabilities.isApproved && capabilities.canEditCampaign &&
    reviewerPermissionsEnabled();
  const expired=qaEditor && !results && capabilities.status==="completed";
  // An expired deadline alone cannot distinguish a closed campaign from a concluded one.
  const canEditExpired=!fixedSettings && expired && !checking && !failed;
  const assets=rewards.filter(reward=>reward.kind!=="points");
  const showFunding=!fixedSettings && process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA==="1" && qaEditor &&
    ((capabilities.status==="completed" && tab==="overview") || (tab==="results" && !!results)) &&
    capabilities.roles.owner && !!identity && data.signer?.client.addressPrefix==="ckt";
  const reopened=qaEditor && !resultGuard && capabilities.submissionsOpen && confirmation?.scope===scope &&
    confirmation.end===Date.parse(campaign.endDate) && now<confirmation.until;
  const canEditOpen=qaEditor && !fixedSettings && capabilities.submissionsOpen && !checking && !failed && !results && !reopened;
  const editorOverview=expired || reopened || !!results || canEditOpen || tab==="results";
  // An accepted View assignment shares the navigation, never the editor's actions.
  // reviewerView also includes Edit reviewers and can overlap with an owner/admin.
  const viewOnlyReviewer=qaCampaign && accountReady && capabilities.roles.reviewerView && !capabilities.canEditCampaign;
  const reviewTabs=editorOverview || viewOnlyReviewer;
  // Keep the public tabs mounted through both the account and publication reads.
  const checkingAccess=refreshingReview || (qaCampaign && (data.accountLoading || checking));
  const fullWidthTabs=qaCampaign || editorOverview;
  const resultBanner=tab==="results" && capabilities.isApproved;
  const canShowPermissions=!mixedCase && reviewerPermissionsEnabled() &&
    (capabilities.canManageStaff || capabilities.roles.reviewerView || capabilities.roles.reviewerPending);
  const schedule=(value:string)=>editorOverview ? formatCampaignSchedule(value,data.timeZone).replace(/, (\d):/,", 0$1:") : formatCampaignSchedule(value);
  const deadline=!fixedSettings && qaEditor && !results && !checking && !failed && identity && data.signer && !data.contentLoading && !data.descriptionError && <Suspense fallback={null}>
    <CampaignReopen key={scope+":"+campaign.cell.outPoint.txHash+":"+campaign.cell.outPoint.index}
      id={campaignTypeId} signer={data.signer} actor={identity.lockHash} cell={campaign.cell} expired={expired} timeZone={data.timeZone}
      onRefresh={data.reload} onResolved={(confirmed,seconds)=>{
        if(confirmed && expired) setConfirmation({scope,end:Number(seconds)*1000,until:Date.now()+15000});
        data.reload();
      }}/>
  </Suspense>;
  const collapseInfo=mobile && tab!=="results" && !results && !(expired && checking);
  const funding=showFunding && data.signer && identity && <UnusedQuestFunding
    original={assets.length>0} id={campaignTypeId} signer={data.signer} actor={identity.lockHash} cell={campaign.cell}/>;
  // The recycler is recorded per pool. Never grant the owner's funding controls
  // to a reviewer who funded an award, or hide that reviewer's own pools.
  const management=accountReady && capabilities.isApproved && identity && data.signer &&
    ((tab==="overview" && (capabilities.status==="completed" || results)) || (tab==="results" && results))
    ? <RewardPoolManagement key={scope} signer={data.signer} actor={identity.lockHash}
        protocolHash={data.protocolCell?.cellOutput.type?.hash()} campaignId={campaignTypeId}
        standalone={tab==="results" && !showFunding}>{funding}</RewardPoolManagement> : funding;
  const summary=tab==="results" && !showFunding ? management : <aside className={styles.summaryColumn} aria-label="Campaign details">{tab!=="results" && <div className={styles.sidebar}>
        <CampaignPointsSummary amount={points?.amount} assets={assets}
          pool={campaign.metadata?.total_rewards} display={data.rewardDisplay}/>
        <div className={styles.stats}><div><strong>{campaign.quests.length}</strong><span className={styles.label}>Total Quests</span></div><div><strong>{data.stats && !data.stats.error ? data.stats.submissions : "—"}</strong><span className={styles.label}>Submissions</span></div><div><strong>{data.stats && !data.stats.error ? data.stats.participants : "—"}</strong><span className={styles.label}>Participants</span></div></div>
        {data.stats?.error && <p className={styles.muted}>Statistics unavailable. <button onClick={data.reload}>Retry</button></p>}
        <div><div className={`${styles.label} ${styles.progressLabels}`}><span>{results && progress < 100 ? "Time elapsed" : "Campaign progress"}</span><span>{progress}%</span></div><div className={styles.track} role="progressbar" aria-label="Elapsed campaign time" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><span className={styles.fill} style={{width:`${progress}%`}}/></div></div>
        <div className={styles.campaignMetadata}><div className={styles.dates}><div><span className={styles.label}>Start time</span><strong>{schedule(campaign.startDate)}</strong></div><div><span className={styles.label}>{results && progress < 100 ? "Scheduled end" : "End time"}</span><strong>{schedule(campaign.endDate)}</strong></div></div>
        <CampaignCreator name={campaignOrganizerName(data.protocol,capabilities.ownerLockHash)} lockHash={capabilities.ownerLockHash ?? null} transactionHash={campaign.cell?.outPoint?.txHash} client={data.client} protocolCell={data.protocolCell}/>
        </div></div>}
        {management}
        {tab==="overview" && (checkingAccess ? <Placeholder height={48}/> : <RevampButton className={styles.continueButton} variant={canStart ? "primary" : "secondary"} onClick={openQuests}>{action}</RevampButton>)}
      </aside>;
  return <RevampSiteShell><main id="revamp-main">
    <CampaignHero key={campaignTypeId} reserveActions={qaCampaign} pendingActions={checkingAccess && tab!=="results"} mobileDetails={collapseInfo ? summary : undefined} campaign={campaign} now={now} platformApproved={capabilities.isApproved} review={review} concluded={!!results}
      banner={results ? <><strong>Campaign results</strong><span>{capabilities.status==="completed"
        ? `Submissions closed on ${formatCampaignDeadline(campaign.endDate,data.timeZone)}.`
        : "Results are now available."}</span></>
        : checking && (expired || resultBanner) ? <strong>Checking campaign results…</strong>
        : failed && resultBanner ? <strong>Campaign results unavailable</strong> : undefined}
      editHref={canEditExpired || canEditOpen ? `/revamp/campaign/${campaignTypeId}/edit` : undefined} deadline={deadline} reopened={reopened} timeZone={data.timeZone}
      actions={reviewTabs || !accountReady ? undefined : capabilities.canEditCampaign || canViewSubmissions || reviewerPermissionsEnabled()&&(capabilities.canManageStaff||capabilities.roles.reviewerPending) ? <>
      {!fixedSettings && (capabilities.canEditCampaign || capabilities.roles.reviewerView) && <RevampButton asChild variant="secondary" size="small"><Link href={`/revamp/campaign/${campaignTypeId}/manage`}>Manage campaign</Link></RevampButton>}
      {canViewSubmissions && <RevampButton asChild variant="secondary" size="small"><Link href={`/revamp/campaign/${campaignTypeId}/review`} onClick={openReview} aria-current={tab==="submissions"?"page":undefined}>{capabilities.canReviewSubmissions?"Review submissions":"View submissions"}</Link></RevampButton>}
      {canShowPermissions && <RevampButton asChild variant="secondary" size="small"><Link href={`/revamp/campaign/${campaignTypeId}/reviewers`}>Campaign permissions</Link></RevampButton>}
    </> : undefined}/>
    <div className={[styles.layout,fullWidthTabs && styles.editorLayout,tab==="results" && styles.resultsLayout,tab==="submissions" && styles.reviewLayout].filter(Boolean).join(" ")}
      data-funding={tab==="results" ? showFunding : undefined}>
      <div className={styles.main}>
        <nav className={fullWidthTabs ? `${styles.tabs} ${styles.editorTabs}` : styles.tabs} aria-label="Campaign sections">
          <button className={`${styles.tab} ${tab==="overview"?styles.tabActive:""}`} aria-current={tab==="overview"?"page":undefined} onClick={()=>changeTab("overview")}>Overview</button>
          <button className={`${styles.tab} ${tab==="quests"?styles.tabActive:""}`} aria-current={tab==="quests"?"page":undefined} onClick={()=>changeTab("quests")}>
            Quests{!reviewTabs && !checkingAccess && <span className={styles.tabCount}> ({campaign.quests.length})</span>}
          </button>
          {checkingAccess && tab!=="results" && <span className={styles.pendingTab} role="status">
            <span className={shared.srOnly}>Checking campaign access…</span>
            <Placeholder width="72px" height={16}/>
          </span>}
          {!checkingAccess && reviewTabs && canViewSubmissions && <Link className={`${styles.tab} ${tab==="submissions"?styles.tabActive:""}`}
            aria-current={tab==="submissions"?"page":undefined} href={`/revamp/campaign/${campaignTypeId}/review`} onClick={openReview}>Submissions</Link>}
          {!checkingAccess && results && <button className={`${styles.tab} ${tab==="results"?styles.tabActive:""}`} aria-current={tab==="results"?"page":undefined} onClick={()=>changeTab("results")}>Results</button>}
        </nav>
        {checking && tab==="results" && !resultBanner && <p role="status">Checking campaign results…</p>}
        {failed && <p role="alert" className={styles.resultsNotice}>Couldn’t confirm the latest campaign results. <button onClick={data.reload}>Retry</button></p>}
        {refreshingReview ? <RevampSkeleton label="Refreshing campaign…" lines={4}/> :
        tab==="submissions" ? <Suspense fallback={<SubmissionReviewLoading/>}>
          <SubmissionReviewPanel key={campaignTypeId} campaignTypeId={campaignTypeId} navigationPending={checkingAccess}
            onViewDenied={onViewDenied} onCampaignChanged={onCampaignChanged}/>
        </Suspense> : tab==="results" ? results && <>
          <div className={styles.resultMetrics}>
            <div><span>Total quests</span><strong>{campaign.quests.length}</strong></div>
            <div><span>Submissions</span><strong>{data.stats && !data.stats.error ? data.stats.submissions : "—"}</strong></div>
            <div><span>Participants</span><strong>{data.stats && !data.stats.error ? data.stats.participants : "—"}</strong></div>
          </div>
          <CampaignResultsPanel results={results} timeZone={data.timeZone} onRefresh={data.reload} me={accountReady ? identity?.userTypeId : undefined}
            meLock={accountReady ? identity?.lockHash : undefined}
            reviewPath={canViewSubmissions ? `/revamp/campaign/${campaignTypeId}/review` : undefined}/>
        </> : tab==="overview" ? <section className={styles.overview} aria-label="Campaign overview">
          <details className={styles.overviewSection} open><summary><ThemeIcon name="contributor-overview-caret" size={24}/>Description</summary><div className={styles.overviewBody}>
            {data.contentLoading?<RevampSkeleton label="Loading campaign details…" lines={4}/>:data.descriptionError?<CampaignDescriptionError error={data.descriptionError} summary={campaign.shortDescription} onRetry={data.reload} retryLabel="Retry content"/>:<ContributorRichText content={data.description || campaign.shortDescription}/>}
          </div></details>
          <details className={styles.overviewSection} open><summary><ThemeIcon name="contributor-overview-caret" size={24}/>Rules</summary><div className={styles.overviewBody}>
            {campaign.rules.length ? <ul className={styles.rules}>{campaign.rules.map((rule,index)=><li key={index}><CheckCircle size={24} aria-hidden="true"/><ContributorRichText content={rule}/></li>)}</ul> : <p className={styles.muted}>No additional rules.</p>}
          </div></details>
          {qaCampaign && <div className={styles.reviewerSettings}>
            {!checkingAccess && viewOnlyReviewer && (!fixedSettings
              ? <Link href={`/revamp/campaign/${campaignTypeId}/manage`}>View campaign settings</Link>
              : canShowPermissions && <Link href={`/revamp/campaign/${campaignTypeId}/reviewers`}>View my permissions</Link>)}
          </div>}
        </section> : data.contentLoading ? <RevampSkeleton label="Loading quest requirements…" lines={5}/> : <div className={styles.quests} ref={questList}>
          {data.quests.length ? data.quests.map((quest,index)=><ContributorQuest key={`${data.identity?.lockHash ?? "visitor"}:${Number(quest.quest_id)}`} quest={quest} index={index} expanded={expanded===Number(quest.quest_id)} onToggle={()=>toggleQuest(Number(quest.quest_id))} data={data} submission={submission} resultGuard={resultGuard}/>) : <p className={styles.muted}>No quests are available in this campaign.</p>}
          {Object.keys(data.contentErrors).length>0 && <div className={styles.prerequisite} role="alert">Some quest requirements are unavailable. Those quests cannot be submitted until their content loads.<RevampButton variant="secondary" size="small" onClick={data.reload}>Retry requirements</RevampButton></div>}
        </div>}
      </div>
      {!refreshingReview && !collapseInfo && tab!=="submissions" && summary}
    </div>
    {reopened && <div role="status" className={styles.reopened}><i aria-hidden className={styles.reopenedIcon}/>Deadline extended. Submissions are open again.</div>}
    <ContributorTransactionDock submission={submission}/>
  </main></RevampSiteShell>;
}
