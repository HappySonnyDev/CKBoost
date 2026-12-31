"use client";

import {Breadcrumb} from "./breadcrumb";
import Link from "next/link";
import type { ReactNode } from "react";
import type { CampaignDisplay } from "@/lib/utils/campaign-utils";
import type { CampaignReview } from "@/lib/revamp/use-campaign-review";
import { formatCampaignDeadline, formatCampaignSchedule, getDiscoveryStatus } from "@/lib/revamp/campaign-discovery";
import { RevampButton, RevampTag } from "./ui";
import shared from "./revamp.module.css";
import type { TagTone } from "./tokens";
import styles from "./contributor.module.css";

const topicTones:Record<string,TagTone>={development:"blue",education:"teal",fiber:"cyan",ai:"violet",agents:"magenta",hackathon:"amber"};

export function CampaignHero({ campaign, now, platformApproved, review, actions, mobileDetails, banner, deadline, editHref, reopened, timeZone, concluded, showSubmissionDeadline, pendingActions, reserveActions }: {
  reserveActions?: boolean;
  pendingActions?: boolean;
  review?: CampaignReview;
  concluded?: boolean;
  showSubmissionDeadline?: boolean;
  campaign: Pick<CampaignDisplay, "title" | "shortDescription" | "categories" | "difficulty" | "startDate" | "endDate" | "endorserName">;
  now: number;
  platformApproved: boolean;
  actions?: ReactNode;
  mobileDetails?: ReactNode;
  banner?: ReactNode;
  deadline?: ReactNode;
  editHref?: string;
  reopened?: boolean;
  timeZone?: string;
}) {
  const status = getDiscoveryStatus(campaign, now);
  const open = !concluded && platformApproved && (status === "active" || status === "ending-soon");
  const difficulty=campaign.difficulty.toLowerCase();
  const difficultyTone:TagTone=difficulty==="hard"?"rose":difficulty==="medium" || difficulty==="intermediate"?"amber":difficulty==="easy"?"green":"neutral";
  const difficultyLabel=difficulty==="medium" || difficulty==="intermediate"?"Intermediate":difficulty==="easy"?"Easy":difficulty==="hard"?"Hard":campaign.difficulty;
  const closed = platformApproved && status === "completed" && Boolean(editHref || showSubmissionDeadline);
  const reviewLabel = review?.status === "rejected" ? "Rejected" : review?.status === "checking" ? "Checking status" : review ? "Status unavailable" : "Under review";
  const label = !platformApproved ? reviewLabel : concluded ? "Concluded" : closed ? "Submissions closed" : {active:"Active", "ending-soon":"Ending soon", upcoming:"Upcoming", completed:"Completed"}[status];
  const upcoming = platformApproved && status === "upcoming";
  const bannerTone = banner ? styles.bannerCustom : open ? styles.bannerOpen : upcoming ? styles.bannerUpcoming : styles.bannerClosed;
  const headline=<strong>{open ? "Quest submissions are open" : !platformApproved ? "This campaign is under review" : upcoming ? "Quest submissions open soon" : "Quest submissions are closed"}</strong>;
  const message=<span className={styles.bannerMessage}>{closed ? `The deadline was ${formatCampaignDeadline(campaign.endDate,timeZone)}.`
          : (reopened || editHref) && open ? `Submit each quest by ${formatCampaignDeadline(campaign.endDate,timeZone)}.`
          : open ? `Submit each quest separately by ${formatCampaignSchedule(campaign.endDate)}.`
          : !platformApproved ? "Contributions open after platform approval and the campaign start time."
          : upcoming ? `You can start submitting quests on ${formatCampaignDeadline(campaign.startDate)}.`
          : `The submission window ended on ${formatCampaignSchedule(campaign.endDate)}.`}</span>;
  return <header className={styles.hero}>
    <div className={styles.stars} aria-hidden="true"><img src="/assets/revamp/starlight.svg" alt="" /></div>
    <div className={styles.heroInner} data-reserve-actions={reserveActions || undefined}>
      <Breadcrumb parents={[{label:"Campaigns", href:"/revamp"}]} current={campaign.title} />
      <img className={styles.rabbit} src="/assets/revamp/contributor-logo.svg" alt="" />
      <div className={styles.intro}>
        <RevampTag pill tone={!platformApproved ? review?.status === "rejected" ? "rose" : "amber" : closed ? "neutral" : status === "ending-soon" ? "rose" : status === "upcoming" ? "cyan" : open ? "green" : "violet"}>{label}</RevampTag>
        <div className={styles.introCopy}><h1>{campaign.title}</h1><p className={styles.shortDescription}>{campaign.shortDescription}</p></div>
        <div className={styles.tags}>{campaign.difficulty && <RevampTag tone={difficultyTone} className={styles.topicTag}>{difficultyLabel}</RevampTag>}{campaign.categories.map((category,index) => <RevampTag key={`${category}:${index}`} tone={topicTones[category.toLowerCase()] ?? "blue"} className={styles.topicTag}>{category}</RevampTag>)}</div>
      </div>
      <div className={reserveActions ? styles.accessSlot : undefined}>
        {pendingActions ? <div className={styles.deadlineRow} aria-hidden="true">
          <span className={shared.skeletonLine} style={{width:"100%",height:48}}/>
        </div> : <>
          <div className={styles.deadlineRow}>
            {mobileDetails && !platformApproved && review && <div className={`${styles.banner} ${bannerTone}`} role="status"><CampaignReviewBanner review={review}/></div>}
            {mobileDetails ? <details className={styles.mobileInfo}>
              <summary className={bannerTone}>{!platformApproved && review ? <strong>Campaign details</strong> : headline}<span className={styles.infoCaret} aria-hidden="true"/>{(!review || platformApproved) && message}</summary>
              {deadline}
              {mobileDetails}
            </details> : <div className={`${styles.banner} ${bannerTone}`} role="status">
              {review && !platformApproved ? <CampaignReviewBanner review={review}/> : banner ?? <>{headline}{message}{deadline}</>}
            </div>}
            {(closed || open) && editHref && <RevampButton asChild size="large" variant="secondary">
              <Link href={editHref}><i aria-hidden className={styles.editIcon}/>Edit campaign</Link>
            </RevampButton>}
          </div>
          {actions && <div className={styles.management}>{actions}</div>}
        </>}
      </div>
    </div>
  </header>;
}

function CampaignReviewBanner({review}:{review:CampaignReview}) {
  if (review.status === "checking") return <strong>Checking campaign review…</strong>;
  if (review.status === "unavailable") return <>
    <strong>Campaign review unavailable</strong>
    <RevampButton variant="secondary" size="small" onClick={review.retry}>Retry</RevampButton>
  </>;
  return <><strong>This campaign was rejected</strong><span>{review.reason}</span></>;
}
