import type { ComponentProps, ReactNode, Ref } from "react";
import {periodAssetLabel,rewardPeriodPools} from "@/lib/revamp/reward-period-pools";
import { formatRewardAmount, type AdminRewardPeriod } from "@/lib/revamp/admin-rewards-model";
import { leaderboardEligibility, type LeaderboardRow } from "@/lib/revamp/public-leaderboard-model";
import { LeaderboardWalletHint } from "./leaderboard-wallet-hint";
import { FigmaIcon } from "./figma-icon";
import { RevampButton } from "./ui";
import styles from "./public-community.module.css";

const verificationLabel = { telegram: "Telegram verification", manual: "Manual verification", any: "Verified account" };

export function periodRange(period: AdminRewardPeriod) {
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone: period.timeZone, month: "short", day: "numeric", hour: "2-digit",
    minute: "2-digit", hourCycle: "h23", timeZoneName: "longOffset",
  });
  function date(ms: number) {
    const parts = format.formatToParts(ms);
    const get = (kind: Intl.DateTimeFormatPartTypes) => parts.find(part => part.type === kind)?.value;
    const zone = get("timeZoneName")?.replace(/^GMT/, "UTC");
    return { stamp: `${get("month")} ${get("day")}, ${get("hour")}:${get("minute")}`, offset: zone === "UTC" ? "UTC+00:00" : zone };
  }
  const start = date(period.startAtMs), end = date(period.endAtMs);
  // A period can cross a daylight-saving boundary.
  return `${start.stamp}${start.offset === end.offset ? "" : ` (${start.offset})`} – ${end.stamp} (${end.offset})`;
}

function minimumPoints(period: AdminRewardPeriod) {
  // A positive mint is required even if the configured floor is zero.
  return (BigInt(period.eligibility.minimumPoints) || 1n).toLocaleString("en-US");
}

function Requirement({ met, children, progress }: { met: boolean | null; children: ReactNode; progress?: string }) {
  return <li className={styles.requirement}>
    <span role="img" aria-label={met === null ? "Unknown" : met ? "Met" : "Not met"}
      className={styles.requirementIcon} data-state={met === null ? "unknown" : met ? "met" : "incomplete"} />
    <span>{children}</span>
    {progress && <span className={styles.progress}>{progress}</span>}
  </li>;
}

type StandingProps = {
  headingRef?: Ref<HTMLHeadingElement>;
  // A closing dialog may restore focus only to the same wallet and period.
  claimKey?: string | null;
  row: LeaderboardRow | null;
  count: number;
  connected: boolean;
  ready: boolean;
  manual: boolean;
  period: AdminRewardPeriod | null;
  concluded: boolean;
  now: number;
  claim: "checking" | "ready" | "saved" | "claimed" | "paid" | "unallocated" | "publishing" | null;
  rankingUnavailable?: boolean;
  walletLabel?: string;
  accountProvider?: ComponentProps<typeof LeaderboardWalletHint>["provider"];
  onClaim: (trigger: HTMLButtonElement) => void;
  onRefreshRewards?: () => void;
  onConnect: () => void;
};

export function LeaderboardStanding({ headingRef, row, count, connected, ready, manual, period, concluded, now, claim, claimKey, rankingUnavailable, walletLabel, accountProvider, onClaim, onConnect, onRefreshRewards }: StandingProps) {
  const showResult = period && ready && connected && concluded;
  const checks = period && ready && connected && !rankingUnavailable ? leaderboardEligibility({ row, period, manual, concluded }) : null;
  const showProgress = period && checks && !concluded && now >= period.startAtMs && now < period.endAtMs;
  const label = claim === "publishing" ? "Publishing rewards" : claim === "checking" ? "Checking claim…" : claim === "claimed" || claim === "paid" ? "Claimed" :
    checks?.eligible === false ? "Not eligible" : checks?.eligible || claim === "unallocated" ? "No allocation" : null;
  return <section className={`${styles.card} ${styles.standing}`}
    data-view={!connected ? "disconnected" : showProgress ? "active" : concluded ? "final" : "default"}>
    <div className={styles.standingHeader}>
      <h2 ref={headingRef} tabIndex={-1}>Your standing</h2>
      {showResult && (claim === "ready" || claim === "saved" ?
        <RevampButton key={claimKey} size="small" onClick={event=>onClaim(event.currentTarget)}>{claim === "saved" ? "Check claim" : "Claim reward"}</RevampButton>
        : label && <span role="status" className={styles.concluded}>{label}</span>)}
    </div>
    {!connected ? <>
      <p className={styles.note}>Connect your wallet to see your rank and reward eligibility.</p>
      <RevampButton variant="secondary" onClick={onConnect}>Connect wallet</RevampButton>
    </> : <>
      <div className={styles.standingNumbers}>
        <div><small>Rank</small><strong>{ready && row ? `#${row.rank}` : "—"}</strong>
          {ready && row && <em>of {count.toLocaleString("en-US")}</em>}</div>
        <div><small>{period ? "Period Points" : "Total Points"}</small>
          <strong>{ready && !rankingUnavailable ? row?.points.toLocaleString("en-US") ?? "0" : "—"}</strong></div>
      </div>
      {ready && !row && !concluded && <p className={styles.note}>Earn Points to appear in the rankings.</p>}
      {showProgress && <>
        <hr className={styles.divider} />
        <div className={styles.checklist}>
          <h3>Reward eligibility</h3>
          <ul>
            <Requirement met={checks.points} progress={`${row?.points.toLocaleString("en-US") ?? "—"} / ${minimumPoints(period)}`}>Points</Requirement>
            <Requirement met={checks.quests} progress={`${checks.quests === null ? "—" : row?.questWins} / ${period.eligibility.minimumApprovedQuests}`}>Approved quests</Requirement>
            {period.eligibility.verification !== "none" &&
              <Requirement met={checks.verified}>{verificationLabel[period.eligibility.verification]}</Requirement>}
          </ul>
          {row && (!row.userTypeId || !row.userTypeHash) && <p className={styles.note}>A registered profile is required for rewards.</p>}
          {row && checks.quests === null && <p className={styles.note}>Approved quests could not be verified.</p>}
        </div>
      </>}
      {period && ready && !concluded && now > 0 && !showProgress &&
        <p className={styles.note}>{now < period.startAtMs ? "This reward period has not started." : "This period has ended. Final rewards await publication."}</p>}
      {checks && concluded && claim === "unallocated" && walletLabel &&
        <LeaderboardWalletHint key={walletLabel} walletLabel={walletLabel} provider={accountProvider} />}
      {showResult && claim === "paid" && <p className={styles.note}>Your reward was paid directly to your wallet.</p>}
      {showResult && onRefreshRewards && <div className={styles.poolAction}>
        <p className={styles.note}>Some reward assets are still being published.</p>
        <RevampButton size="small" variant="secondary" onClick={onRefreshRewards}>Check rewards</RevampButton>
      </div>}
    </>}
  </section>;
}

function ordinal(n: number) {
  const ending = n % 100;
  const suffix = ending >= 11 && ending <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th";
  return `${n}${suffix}`;
}

export function LeaderboardPrizePool({ period, showRules }: { period: AdminRewardPeriod; showRules: boolean }) {
  const {eligibility}=period;
  const floor = minimumPoints(period);
  const order={points:0,ckb:1,udt:2};
  const pools=rewardPeriodPools(period).sort((a,b)=>order[a.asset.kind]-order[b.asset.kind]);
  const amount=(value:string|bigint,decimals:number)=>formatRewardAmount(value,decimals).replace(/^\d+/,part=>BigInt(part).toLocaleString("en-US"));
  const label=(pool:AdminRewardPeriod)=>pool.asset.kind==="points"?"Bonus Points":periodAssetLabel(pool.asset,pools);
  // Three assets per table at most. Larger catalogues wrap into another
  // labelled table rather than introducing a horizontal scrollbar.
  const groups=Array.from({length:Math.ceil(pools.length/3)},(_,i)=>pools.slice(i*3,i*3+3));
  return <section className={`${styles.card} ${styles.prizes}`}>
    <div><h2>Prize pool</h2><p className={styles.note}>{period.name}</p></div>
    {groups.map(group=><div className={styles.prizeGroup} key={group[0].id} data-count={group.length}>
      <div className={styles.prizeTotal}>
        {group.map(pool=><div key={pool.id} title={pool.asset.id}>
          <strong>
            {pool.asset.kind==="ckb"?<span aria-hidden="true" className={styles.prizeIcon}/>:
              <FigmaIcon name={pool.asset.kind==="points"?"trophy":"udt"} size={14}/>}
            <span>{amount(pool.totalAmount,pool.asset.decimals)}</span>
          </strong>
          <small>{label(pool)}</small>
        </div>)}
      </div>
      <div className={styles.tierHead}>
        <span>Place</span>{group.map(pool=><span key={pool.id} title={pool.asset.id}>{label(pool)}</span>)}
      </div>
      {period.tiers.map((t,i)=><div key={t.fromRank} className={styles.tier}>
        <span>{t.fromRank===t.toRank ? ordinal(t.fromRank)+" place" : ordinal(t.fromRank)+"–"+ordinal(t.toRank)+", combined"}</span>
        {group.map(pool=><strong key={pool.id}>{amount(BigInt(pool.totalAmount)*BigInt(pool.tiers[i].shareBps)/10000n,pool.asset.decimals)}</strong>)}
      </div>)}
    </div>)}
    {showRules && <>
      <hr className={styles.divider} /><h3>Eligibility</h3>
      <p className={styles.note}>{floor} {floor === "1" ? "Point" : "Points"} · {eligibility.minimumApprovedQuests} approved {eligibility.minimumApprovedQuests === 1 ? "quest" : "quests"}
        {eligibility.verification !== "none" && ` · ${verificationLabel[eligibility.verification]}`}</p>
    </>}
  </section>;
}
