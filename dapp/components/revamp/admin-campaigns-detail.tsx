"use client";
import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import {Breadcrumb} from "./breadcrumb";
import { CampaignPointsSummary } from "./campaign-points-summary";
import {buildCampaignRewards, type CampaignRewardDisplay, type CampaignRewardSource} from "@/lib/revamp/campaign-rewards";
import {FigmaIcon} from "./figma-icon";
import {contributorTasks} from "@/lib/revamp/contributor-model";
import {CheckCircle} from "lucide-react";
import {useEffect,useRef,useState,type ReactNode} from "react";
import {ccc} from "@ckb-ccc/connector-react";
import Link from "next/link";
import type {AdminCampaignRow} from "@/lib/revamp/admin-campaigns-model";
import type {AdminCampaignContent} from "@/lib/revamp/admin-campaigns-content";
import {formatQuestPoints} from "@/lib/revamp/campaign-labels";
import {formatCampaignSchedule,getCampaignProgress} from "@/lib/revamp/campaign-discovery";
import {getDifficultyString} from "@/lib/types";
import type {AdminResource} from "./admin-overview";
import {RevampButton,RevampTag} from "./ui";
import type {TagTone} from "./tokens";
import {approvalTriggerId} from "./admin-campaigns-approval-status";
import {AdminCampaignStatusTag} from "./admin-campaigns";
import { CampaignDescriptionError } from "./campaign-description-error";
import {ContributorRichText} from "./contributor-rich-text";
import styles from "./admin-campaigns-detail.module.css";

// Use the on-chain reward lists only. The optional rich-text payload supplies copy.
function FixedRewards({source, display}: {
  source:CampaignRewardSource;
  display?:CampaignRewardDisplay;
}) {
  if (!display) return null;
  const rewards = buildCampaignRewards(source, display).filter(reward => reward.kind !== "points");
  if (!rewards.length) return null;
  return <span className={styles.fixedRewards}>
    {rewards.map(reward => <strong key={reward.key}>
      <FigmaIcon name={reward.kind === "ckb" ? "ckb" : "udt"} size={16}/>
      {reward.amount} {reward.label}
    </strong>)}
  </span>;
}
const topicTones:Record<string,TagTone>={development:"blue",education:"teal",fiber:"cyan",ai:"violet",hackathon:"amber"};
export function isListedCampaign(row:AdminCampaignRow) {
  return row.status!=="under-review" && row.status!=="rejected";
}
export type AdminCampaignDetailProps={concluded?:boolean;rewardDisplay?:CampaignRewardDisplay;row:AdminCampaignRow;backHref:string;tab:"overview"|"quests";onTabChange:(tab:"overview"|"quests")=>void;content:AdminResource<AdminCampaignContent>;stats:AdminResource<{submissions:number;participants:number}>;onRetryContent:()=>void;onRetryStats:()=>void;onApprove:()=>void;rejectionControl?:ReactNode;rejectionPending?:boolean;approvalStatus?:ReactNode;pendingApproval?:boolean;busy?:boolean;writeUnavailableReason?:string|null;now?:number};
export function AdminCampaignDetail(props:AdminCampaignDetailProps){const[mounted,setMounted]=useState(false);useEffect(()=>setMounted(true),[]);const{row}=props,data=row.record.data;const now=props.now??Date.now(),progress=getCampaignProgress({startDate:row.startAt!,endDate:row.endAt!},now);const points=data.quests.reduce((n,q)=>n+ccc.numFrom(q.points),0n),difficulty=getDifficultyString(data.metadata.difficulty),quests=props.content.data?.quests??data.quests;
 const concluded=props.concluded && isListedCampaign(row) && !props.pendingApproval;
 const decision=useRef<HTMLDivElement>(null);
 const pending=useRef<string|null>(null);
 useEffect(()=>{
   if (row.status==="under-review") {
     pending.current=row.id;
   } else if (!props.pendingApproval) {
     // Confirmation removes the active action (or its dialog). Do not move
     // focus on first load, on another campaign or while navigating elsewhere.
     if (pending.current===row.id && document.activeElement===document.body) decision.current?.focus();
     pending.current=null;
   }
 },[row.id,row.status,props.pendingApproval]);
 return <>
 <header className={styles.hero}><div className={styles.stars} aria-hidden="true"><img src="/assets/revamp/starlight.svg" alt=""/></div><div className={styles.heroInner}><img className={styles.rabbit} src="/assets/revamp/contributor-logo.svg" alt=""/><Breadcrumb parents={[{label:"Platform admin", href:"/revamp/admin"}, {label:"Campaign", href:props.backHref}]} current={row.title} /><div className={styles.intro}>{props.pendingApproval?<RevampTag tone="amber">Approval pending</RevampTag>:concluded ? <RevampTag tone="neutral">Concluded</RevampTag> : <AdminCampaignStatusTag status={row.status}/>}<div className={styles.introCopy}><h1>{row.title}</h1><p>{data.metadata.short_description}</p></div><div className={styles.tags}><RevampTag tone={difficulty==="Hard"?"rose":difficulty==="Medium"?"amber":difficulty==="Easy"?"green":"neutral"}>{difficulty==="Medium"?"Intermediate":difficulty}</RevampTag>{data.metadata.categories.map((category,i)=><RevampTag key={`${category}:${i}`} tone={topicTones[category.toLowerCase()]??"blue"}>{category}</RevampTag>)}</div></div></div></header>
 <div className={styles.layout}><div className={styles.content}><nav className={styles.tabs} aria-label="Campaign sections"><button type="button" aria-current={props.tab==="overview"?"page":undefined} onClick={()=>props.onTabChange("overview")}>Overview</button><button type="button" aria-current={props.tab==="quests"?"page":undefined} onClick={()=>props.onTabChange("quests")}>Quests ({data.quests.length})</button></nav>
 {props.content.loading&&<p className={styles.notice}><LoadingSkeleton label="Loading campaign content…" lines={3}/></p>}{props.content.error&&<div role="alert" className={styles.error}><p>{props.content.error}</p><RevampButton size="small" variant="secondary" onClick={props.onRetryContent}>Retry content</RevampButton></div>}
 {props.tab==="overview"?<div className={styles.overview}><details open className={styles.section}><summary><span aria-hidden="true" className={styles.sectionCaret}/>Description</summary><div className={styles.body}>{props.content.data?.descriptionError?<CampaignDescriptionError error={props.content.data.descriptionError} summary={data.metadata.short_description} onRetry={props.onRetryContent} retryLabel="Retry description"/>:props.content.data&&!props.content.loading?<ContributorRichText content={props.content.data.description||"No full description provided."}/>:!props.content.loading&&!props.content.error&&<p className={styles.notice}>Campaign description unavailable.</p>}</div></details><details open className={styles.section}><summary><span aria-hidden="true" className={styles.sectionCaret}/>Rules</summary><div className={styles.body}>{data.rules.length?<ul className={styles.rules}>{data.rules.map((rule,i)=><li key={i}><CheckCircle className={styles.check} size={24} aria-hidden="true"/><ContributorRichText content={rule}/></li>)}</ul>:<p className={styles.notice}>No additional rules.</p>}</div></details></div>:<div className={styles.quests}>{quests.map(quest=><details key={Number(quest.quest_id)} className={styles.quest} open><summary><span>{quest.metadata.title||`Quest ${quest.quest_id}`}</span><span className={styles.questSummary}>
  <span className={styles.points}>{formatQuestPoints(quest.points,"admin")}</span>
  <FixedRewards display={props.rewardDisplay} source={{quests:data.quests.filter(q=>Number(q.quest_id)===Number(quest.quest_id))}}/>
 </span></summary>{props.content.data?.questErrors[Number(quest.quest_id)]?<div className={styles.error}><p role="alert">{props.content.data.questErrors[Number(quest.quest_id)]}</p><RevampButton size="small" variant="secondary" onClick={props.onRetryContent}>Retry quest requirements</RevampButton></div>:<div className={styles.questBody}><ContributorRichText content={quest.metadata.long_description.startsWith("nevent1")?quest.metadata.short_description:quest.metadata.long_description||quest.metadata.short_description}/>{contributorTasks(quest.sub_tasks).map((task,i)=><section key={i}><h3>{i+1}. {task.title}{task.required_response&&<span className={styles.required}> · Required response</span>}</h3><ContributorRichText content={task.description??""}/><p className={styles.notice}>{task.type} response{task.proof_required?` · Proof: ${task.proof_required}`:""}</p></section>)}</div>}</details>)}{!quests.length&&<p className={styles.notice}>No quests defined.</p>}</div>}
 </div>
 <aside className={styles.sidebar}>
  <section className={row.status === "under-review" ? styles.reviewCard : undefined} aria-label="Campaign summary">
   <div className={styles.summary}>
    <CampaignPointsSummary amount={points.toLocaleString("en-US")} pool={data.metadata.total_rewards}
      display={props.rewardDisplay} assets={props.rewardDisplay ? buildCampaignRewards(data, props.rewardDisplay).filter(reward=>reward.kind!=="points") : undefined}/>
    <dl className={styles.stats}><div><dd>{data.quests.length}</dd><dt>Total Quests</dt></div><div title="Current retained contributor submission records"><dd>{props.stats.data?.submissions??"—"}</dd><dt>Submissions</dt></div><div title="Contributors with current retained submission records"><dd>{props.stats.data?.participants??"—"}</dd><dt>Participants</dt></div></dl>{props.stats.error&&<p className={styles.notice}>Statistics unavailable. <button type="button" onClick={props.onRetryStats}>Retry statistics</button></p>}<div><div className={styles.progressLabels}><span>{concluded && progress < 100 ? "Time elapsed" : "Campaign progress"}</span><span>{progress}%</span></div><div className={styles.track} role="progressbar" aria-label="Elapsed campaign time" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><span style={{width:`${progress}%`}}/></div></div><div className={styles.metadata}><dl className={styles.dates}><div><dt>Start time</dt><dd>{mounted?formatCampaignSchedule(row.startAt!):<LoadingSkeleton label="Loading local time…"/>}</dd></div><div><dt>{concluded && progress < 100 ? "Scheduled end" : "End time"}</dt><dd>{mounted?formatCampaignSchedule(row.endAt!):<LoadingSkeleton label="Loading local time…"/>}</dd></div></dl><dl><dt>Created by</dt><dd title={row.ownerLockHash ? `Organizer lock hash: ${row.ownerLockHash}` : undefined}>{row.organizerName}</dd></dl></div>
   </div>
   {row.status === "under-review" && (
    <div role="group" aria-label="Review actions" className={styles.reviewActions}>
     {props.rejectionControl ?? (
      <RevampButton variant="secondary" disabled className={styles.reject} title="Requires the isolated Testnet QA registry.">
       Reject campaign
      </RevampButton>
     )}
     <RevampButton id={approvalTriggerId(row.id)} onClick={props.onApprove}
      disabled={props.pendingApproval || !!row.pendingRejection || props.rejectionPending || props.busy || !!props.writeUnavailableReason}
      title={props.writeUnavailableReason ?? undefined}>
      Approve campaign
     </RevampButton>
     {props.writeUnavailableReason && <p className={styles.rejectionNote}>{props.writeUnavailableReason}</p>}
     {!props.rejectionControl && !props.writeUnavailableReason &&
      <p className={styles.rejectionNote}>Campaign rejection requires the isolated Testnet QA registry.</p>}
    </div>
   )}
  </section>
  {row.status === "rejected" ? (
   <div ref={decision} className={styles.approved} role="status" tabIndex={-1}>
    <strong>Rejected</strong><p>Reason for rejection</p><p className={styles.reason}>{row.rejection?.reason}</p>
    <p className={styles.rejectionNote}>Administrator lock hash</p><code className={styles.reason}>{row.rejection?.adminLockHash}</code>
   </div>
  ) : row.status !== "under-review" && !props.pendingApproval && (
   <div ref={decision} className={styles.approved} role="status" tabIndex={-1}>
    <p>Platform approval confirmed.</p>
    <Link prefetch={false} href={`/revamp/campaign/${row.id}${concluded ? "?tab=results" : ""}`}>View public campaign</Link>
   </div>
  )}
  {props.approvalStatus}
 </aside></div>
 </>;
}
