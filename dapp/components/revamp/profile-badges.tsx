"use client";

import { useCallback, useId, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import type { ProfileBadge } from "@/lib/revamp/profile-badges";
import { badgeArtwork, claimedMilestones } from "@/lib/revamp/badge-presentation";
import { RevampButton } from "./ui";
import styles from "./profile-badges.module.css";

export interface ProfileBadgesProps {
  connected: boolean;
  scopeKey: string;
  loading: boolean;
  error: string | null;
  eligibilityUnavailableReason: string | null;
  telegramPending?: boolean;
  restrictedTelegramBadgeId?: string;
  firstSubmissionPending?: boolean;
  firstWinPending?: boolean;
  definitionsStatus: "not-configured" | "ready" | null;
  badges: ProfileBadge[];
  onConnect: () => void;
  onRetry: () => void;
  firstSubmissionReviewHref?: string;
  onClaimed?: () => void;
  claimActions?: {
    badgeId: string; classification: "first-quest-win" | "telegram-verification" | "first-submission";
    render: (onConfirmed: () => void, renderInfo: (description?: string) => ReactNode) => ReactNode;
  }[];
}

export function ClaimedIcon() {
  const id = `badge-check-${useId().replaceAll(":", "")}`;
  const background = [25, 25, 39], foreground = [74, 222, 128];
  const transfer = (channel: number) => ({ type: "linear" as const, slope: 255 / (foreground[channel] - background[channel]), intercept: -background[channel] / (foreground[channel] - background[channel]) });
  return <svg className={styles.check} aria-hidden="true" width="16" height="16" viewBox="0 0 16 16"><defs>
    <filter id={`${id}-filter`} colorInterpolationFilters="sRGB"><feComponentTransfer><feFuncR {...transfer(0)} /><feFuncG {...transfer(1)} /><feFuncB {...transfer(2)} /></feComponentTransfer></filter>
    <mask id={`${id}-mask`} x="0" y="0" width="16" height="16" maskUnits="userSpaceOnUse" style={{ maskType: "luminance" }}><image href="/assets/revamp/profile-check-circle.png" width="16" height="16" filter={`url(#${id}-filter)`} /></mask>
  </defs><rect width="16" height="16" fill="currentColor" mask={`url(#${id}-mask)`} /></svg>;
}

export function claimedDate(timestamp: number | null) {
  if (!timestamp || timestamp < 0 || !Number.isFinite(new Date(timestamp).getTime())) return null;
  const date = new Date(timestamp), offset = -date.getTimezoneOffset();
  const timezone = `UTC${offset < 0 ? "-" : "+"}${String(Math.floor(Math.abs(offset) / 60)).padStart(2, "0")}:${String(Math.abs(offset) % 60).padStart(2, "0")}`;
  return `${new Intl.DateTimeFormat("en-US", {year:"numeric", month:"short", day:"numeric", hour:"2-digit", minute:"2-digit", hour12:false}).format(date)} (${timezone})`;
}

/** The view distinguishes unknown eligibility from an eligible list of zero. */
export function ProfileBadges(props: ProfileBadgesProps) {
  // Reset the selected tab before rendering another wallet's data.
  return <ScopedBadges key={props.scopeKey} {...props} />;
}

const subscribeToClient = () => () => {};

function ScopedBadges(props: ProfileBadgesProps) {
  const [tab, setTab] = useState<"claimable" | "claimed">("claimable");
  // Format a claim with the viewer's time zone only after hydration.
  const mounted = useSyncExternalStore(subscribeToClient, () => true, () => false);
  const uid = useId();
  // Preserve the wallet scope and active tab while only the badge data reloads.
  const refresh = props.onClaimed;
  const showConfirmed = useCallback(() => {
    setTab("claimed");
    refresh?.();
    document.getElementById(`${uid}-claimed`)?.focus();
  }, [refresh, uid]);
  const claimed = claimedMilestones(props.badges);
  const claimable = props.badges.filter(badge => !badge.claimed && badge.claimable === true);
  const unresolved = props.badges.filter(badge => !badge.claimed && badge.claimable === null);
  // Keep the count unknown when no claims are verified, but never offer
  // a retry for an eligibility check that is unavailable to this QA wallet.
  const pending = unresolved.filter(badge =>
    badge.id !== props.restrictedTelegramBadgeId || badge.classification !== "telegram-verification");
  const onlyRestricted = unresolved.length > 0 && !pending.length;
  const rows = tab === "claimed" ? claimed : claimable;
  const ready = props.connected && !props.loading && !props.error && props.definitionsStatus === "ready";
  const unknown = Boolean(props.eligibilityUnavailableReason || unresolved.length);
  const claimableCount = unknown && !claimable.length ? "—" : claimable.length;
  return <main id="revamp-main" className={styles.main}>
    <div className={styles.container}>
      <nav className={styles.breadcrumb} aria-label="Breadcrumb"><Link prefetch={false} href="/revamp/profile">My profile</Link><span className={styles.chevron} aria-hidden="true" /><span aria-current="page">Badges</span></nav>
      <div className={styles.heading}><h1>Platform badges</h1><p>Claim badges for your platform milestones. Claimed badges appear on your profile.</p></div>
      {!props.connected ? <section className={styles.empty}><h2>Connect your wallet</h2><p>View badges for your current account.</p><RevampButton onClick={props.onConnect}>Connect wallet</RevampButton></section> : <>
        <div role="tablist" aria-label="Badge status" className={styles.segmented}>
          {(["claimable", "claimed"] as const).map((value, index) => <button type="button" key={value} role="tab" id={`${uid}-${value}`} aria-controls={`${uid}-list`} aria-selected={tab === value} tabIndex={tab === value ? 0 : -1} onClick={() => setTab(value)} onKeyDown={event => {
            if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
            event.preventDefault();
            const next = event.key === "Home" ? "claimable" : event.key === "End" ? "claimed" : index === 0 ? "claimed" : "claimable";
            setTab(next); document.getElementById(`${uid}-${next}`)?.focus();
          }}>{value === "claimable" ? "Claimable" : "Claimed"} <span>({!ready ? "—" : value === "claimable" ? claimableCount : claimed.length})</span></button>)}
        </div>
        <div role="tabpanel" id={`${uid}-list`} aria-labelledby={`${uid}-${tab}`} aria-busy={props.loading} tabIndex={0} className={styles.list}>
          {props.loading ? <p role="status" className={styles.notice}>Loading badges…</p> : props.error ? <div role="alert" className={styles.error}><p>{props.error}</p><RevampButton variant="secondary" onClick={props.onRetry}>Retry badges</RevampButton></div> : props.definitionsStatus === "not-configured" ? <section className={styles.empty}><h2>No badges are configured for this protocol yet.</h2><p>Published badge definitions will appear here.</p></section> : props.definitionsStatus !== "ready" ? <section className={styles.empty}><h2>Badge definitions unavailable</h2><p>Load this protocol’s badge definitions before viewing claims.</p><RevampButton variant="secondary" onClick={props.onRetry}>Retry badges</RevampButton></section> : !props.badges.length ? <section className={styles.empty}><h2>No badges published</h2><p>No published badge definitions are available for this protocol.</p></section> : <>
            {rows.map(badge => {
              const date = badge.claimed && mounted ? claimedDate(badge.claimedAt) : null;
              const { classification } = badge;
              const verified = classification === "first-quest-win" || classification === "telegram-verification";
              const action = !badge.claimed && badge.claimable === true
                ? props.claimActions?.find(item => item.badgeId === badge.id && item.classification === classification)
                : undefined;
              const detail = badge.claimed
                ? date ? `Claimed · ${date}` : "This badge has been claimed."
                : badge.description || (classification !== "other" ? badgeArtwork[classification].description : "Claim availability is being verified.");
              const renderInfo = (description = detail) =>
                <div className={styles.information}><h2>{badge.title}</h2><p>{description}</p></div>;
              return <article key={badge.id} className={styles.card}>
                {classification !== "other" && <img src={badgeArtwork[classification].card} width="80" height="80" alt="" />}
                {action ? action.render(showConfirmed, renderInfo) : <>
                  {renderInfo()}
                  {badge.claimed ? <span className={styles.claimed}><ClaimedIcon />Claimed</span> :
                    verified ? <span>Eligible</span> : <RevampButton disabled title="Badge claiming is unavailable in this environment.">Claim badge</RevampButton>}
                </>}
              </article>;
            })}
            {tab === "claimable" && unknown && (props.telegramPending ?
              <p className={styles.notice} role="status">Checking Telegram badge eligibility…</p> :
              props.firstSubmissionPending ? <p className={styles.notice} role="status">Checking First Submission eligibility…</p> :
              props.firstWinPending ? <p className={styles.notice} role="status">Checking First Quest Win eligibility…</p> :
              onlyRestricted ? (!claimable.length && <p className={styles.notice} role="status">Telegram Verification is available only to the designated QA wallet.</p>) :
              <div className={styles.notice} role="status">
              {props.firstSubmissionReviewHref && pending.some(badge => badge.classification === "first-submission") ?
                <><p>First Submission eligibility is checked during claim review. This QA claim requires administrator approval and your wallet signature.</p><Link prefetch={false} href={props.firstSubmissionReviewHref} className={styles.textLink}>Review First Submission</Link></> :
                pending.length === 1 ? <p>Eligibility for {pending[0].title} could not be verified.</p> :
                claimable.length ? <p>Eligibility for other badges could not be verified.</p> :
                <p>Badge eligibility is unavailable for this environment.</p>}
              {!claimable.length && <p>Claimed records are available in the Claimed tab.</p>}
              <RevampButton variant="secondary" size="small" onClick={props.onRetry}>Retry badges</RevampButton>
            </div>)}
            {!rows.length && !(tab === "claimable" && unknown) && <section className={styles.empty}><h2>{tab === "claimable" ? "You’re all caught up" : "No claimed badges yet"}</h2><p>{tab === "claimable" ? "You’ve claimed every badge you’re currently eligible for." : "Your claimed platform badges will appear here."}</p>{tab === "claimable" && <button type="button" className={styles.textLink} onClick={() => {setTab("claimed"); document.getElementById(`${uid}-claimed`)?.focus();}}>View claimed badges</button>}</section>}
          </>}
        </div>
      </>}
    </div>
  </main>;
}
