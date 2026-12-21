"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import type { CampaignDisplay } from "@/lib/utils/campaign-utils";
import { formatCampaignDeadline, formatCampaignSchedule, getDiscoveryStatus } from "@/lib/revamp/campaign-discovery";
import { RevampButton, RevampTag } from "./ui";
import type { TagTone } from "./tokens";
import styles from "./contributor.module.css";

const topicTones:Record<string,TagTone>={development:"blue",education:"teal",fiber:"cyan",ai:"violet",agents:"magenta",hackathon:"amber"};

export function CampaignHero({ campaign, now, platformApproved, actions, banner, deadline, editHref, reopened, timeZone, concluded, showSubmissionDeadline }: {
  concluded?: boolean;
  showSubmissionDeadline?: boolean;
  campaign: Pick<CampaignDisplay, "title" | "shortDescription" | "categories" | "difficulty" | "startDate" | "endDate" | "endorserName">;
  now: number;
  platformApproved: boolean;
  actions?: ReactNode;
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
  const label = concluded ? "Concluded" : !platformApproved ? "Under review" : closed ? "Submissions closed" : {active:"Active", "ending-soon":"Ending soon", upcoming:"Upcoming", completed:"Completed"}[status];
  const upcoming = platformApproved && status === "upcoming";
  const bannerTone = banner ? styles.bannerCustom : open ? styles.bannerOpen : upcoming ? styles.bannerUpcoming : styles.bannerClosed;
  return <header className={styles.hero}>
    <div className={styles.stars} aria-hidden="true"><img src="/assets/revamp/starlight.svg" alt="" /></div>
    <div className={styles.heroInner}>
      <nav aria-label="Breadcrumb" className={styles.breadcrumb}>
        <Link href="/revamp">Campaigns</Link>
        <i aria-hidden className={styles.separator} />
        <span>{campaign.title}</span>
      </nav>
      <img className={styles.rabbit} src="/assets/revamp/contributor-logo.svg" alt="" />
      <div className={styles.intro}>
        <RevampTag pill tone={!platformApproved ? "amber" : closed ? "neutral" : status === "ending-soon" ? "rose" : status === "upcoming" ? "cyan" : open ? "green" : "violet"}>{label}</RevampTag>
        <div className={styles.introCopy}><h1>{campaign.title}</h1><p className={styles.shortDescription}>{campaign.shortDescription}</p></div>
        <div className={styles.tags}>{campaign.difficulty && <RevampTag tone={difficultyTone} className={styles.topicTag}>{difficultyLabel}</RevampTag>}{campaign.categories.map((category,index) => <RevampTag key={`${category}:${index}`} tone={topicTones[category.toLowerCase()] ?? "blue"} className={styles.topicTag}>{category}</RevampTag>)}</div>
      </div>
      <div className={closed || (open && editHref) ? styles.deadlineRow : undefined}>
      <div className={`${styles.banner} ${bannerTone}`} role="status">
        {banner ?? <>
        <strong>{open ? "Quest submissions are open" : !platformApproved ? "This campaign is under review" : upcoming ? "Quest submissions open soon" : "Quest submissions are closed"}</strong>
        <span>{closed ? `The deadline was ${formatCampaignDeadline(campaign.endDate,timeZone)}.`
          : (reopened || editHref) && open ? `Submit each quest by ${formatCampaignDeadline(campaign.endDate,timeZone)}.`
          : open ? `Submit each quest separately by ${formatCampaignSchedule(campaign.endDate)}.`
          : !platformApproved ? "Contributions open after platform approval and the campaign start time."
          : upcoming ? `You can start submitting quests on ${formatCampaignDeadline(campaign.startDate)}.`
          : `The submission window ended on ${formatCampaignSchedule(campaign.endDate)}.`}</span>
        {deadline}
        </>}
      </div>
      {(closed || open) && editHref && <RevampButton asChild size="large" variant="secondary">
        <Link href={editHref}><i aria-hidden className={styles.editIcon}/>Edit campaign</Link>
      </RevampButton>}
      </div>
      {actions && <div className={styles.management}>{actions}</div>}
    </div>
  </header>;
}
