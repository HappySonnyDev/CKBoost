"use client";
import {useEffect,useMemo,useRef,useState,useSyncExternalStore} from "react";
import {ccc} from "@ckb-ccc/connector-react";
import {usePublicLeaderboard} from "@/lib/revamp/use-public-leaderboard";
import {leaderboardClaimReceiptKey} from "@/lib/revamp/leaderboard-claim-key";
import {orderedRewardPeriods,type LeaderboardRow,type PublicContributor} from "@/lib/revamp/public-leaderboard-model";
import {useHeaderAccount} from "@/lib/revamp/use-header-account";
import {LeaderboardPrizePool, LeaderboardStanding, periodRange} from "./leaderboard-standing";
import {RevampSiteShell} from "./site-shell";
import {RevampButton,RevampSelect} from "./ui";
import {CommunityHero,CommunityModal,ContributorIdentity,shortWallet} from "./community-shared";
import {metaMaskProvider} from "./leaderboard-wallet-hint";
import {LeaderboardClaimModal} from "./leaderboard-claim";
import {DirectTipModal} from "./personal-tip";
import styles from "./public-community.module.css";

function watchReceipts(notify: () => void) {
  window.addEventListener("storage", notify);
  return () => window.removeEventListener("storage", notify);
}

// Presence only changes the entry label. The dialog validates the saved
// transaction before offering confirmation or submission.
function useSavedClaim(key: string | null) {
  return useSyncExternalStore(watchReceipts, () => {
    if (!key) return false;
    try { return window.localStorage.getItem(key) !== null; }
    catch { return true; }
  }, () => false);
}

export function LeaderboardPage({selectedPeriod, onSelectPeriod}: {
  selectedPeriod?: string;
  onSelectPeriod?: (period: string) => void;
} = {}){
  const [claimFor,setClaimFor]=useState<string | null>(null),[localPeriod,setPeriodId]=useState("all"),[info,setInfo]=useState(false),[tip,setTip]=useState<PublicContributor|null>(null),[pinnedRow,setPinnedRow]=useState<LeaderboardRow|null>(null),[now,setNow]=useState(Date.now);
  const periodId = selectedPeriod ?? localPeriod;
  const state=usePublicLeaderboard(periodId),account=useHeaderAccount({protocolCell:state.scope?.protocolCell??null}),{open,wallet,signerInfo}=ccc.useCcc();
  const viewport=useRef<HTMLDivElement>(null),ownElement=useRef<HTMLDivElement>(null);
  useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),30_000);return()=>clearInterval(timer);},[]);
  const own=account.isConnected ? state.rows?.find(r=>r.lockHash===account.lockHash)??null : null,period=state.period,concluded=Boolean(period&&state.settlement),alltime=periodId==="all";
  const pinned=own!==null && own===pinnedRow;
  useEffect(()=>{
    if(!own||!viewport.current||!ownElement.current)return;
    const observer=new IntersectionObserver(entries=>{
      // A resize can cross the threshold twice before one callback runs.
      const latest=entries.at(-1);
      if(latest)setPinnedRow(latest.intersectionRatio < .99 ? own : null);
    },{root:viewport.current,threshold:.99});
    observer.observe(ownElement.current);
    return()=>observer.disconnect();
  },[own,periodId,state.rows]);
  const allMetrics=useMemo(()=>new Map(state.allRows?.map(r=>[r.lockHash,r])??[]),[state.allRows]);
  function sendTip(person:PublicContributor){if(!account.isConnected){open();return;}setTip(person);}
  const manual = Boolean(own && state.registry?.data?.attestations.some(a =>
    a.verified && a.walletLockHash === own.lockHash && a.userTypeId === own.userTypeId &&
    a.userTypeHash === own.userTypeHash && a.verifiedAt <= (state.evidence?.at ?? now)));
  const missingPeriod = state.missingPeriod;
  const standingReady = !missingPeriod && !state.loading && !state.error && (alltime || !state.periodError) && (!account.isConnected || Boolean(account.lockHash));
  const ongoing = Boolean(period && !concluded && now >= period.startAtMs && now < period.endAtMs);
  const allocation = state.claimAllocations.find(c => c.recipient.hash() === account.lockHash);
  const paid = state.settlement?.payouts.some(p => p.fullLock.hash() === account.lockHash);
  const claim = !standingReady || !account.isConnected || !concluded ? null :
    allocation?.claimed ? "claimed" : allocation ? (state.checkingClaim ? "checking" : "ready") : paid ? "paid" :
    !own && !state.checkingClaim && !state.finalRankingUnavailable ? "unallocated" : null;
  const claimKey = period && account.isConnected && account.lockHash && state.scope && allocation
    ? leaderboardClaimReceiptKey(state.scope, period.id, account.lockHash) : null;
  const savedClaim = useSavedClaim(claim === "ready" ? claimKey : null);
  // Forget the open dialog as soon as its account or period changes.
  if (claimFor !== null && claimFor !== claimKey) setClaimFor(null);
  function selectTimeframe(value: string) {
    setClaimFor(null);
    setPinnedRow(null);
    (onSelectPeriod ?? setPeriodId)(value);
  }
  function row(r: LeaderboardRow, copy = false) {
    const mine = r === own;
    return <div key={r.lockHash} ref={!copy && mine ? ownElement : undefined}
      className={copy ? styles.rankRow + " " + styles.pinned : styles.rankRow}
      data-own={mine} data-placeholder={mine && pinned && !copy} role="row">
      <span role="cell">{r.rank <= 3 ?
        <img className={styles.crown} src={`/assets/revamp/reward-crown-${["gold", "silver", "bronze"][r.rank-1]}.svg`} alt={`Rank ${r.rank}`} />
        : <>#{r.rank}</>}</span>
      <span role="cell"><ContributorIdentity person={r} metrics={allMetrics.get(r.lockHash)} onTip={sendTip} own={mine} /></span>
      <span role="cell"><span aria-hidden="true" className={styles.metricLabel}>Campaigns joined</span>{r.campaignsJoined}</span>
      <span role="cell"><span aria-hidden="true" className={styles.metricLabel}>Quest wins</span>{r.questEvidenceIncomplete ? "—" : r.questWins}</span>
      <span role="cell"><span aria-hidden="true" className={styles.metricLabel}>{alltime ? "Total Points" : "Period Points"}</span>{r.points.toLocaleString("en-US")}</span>
    </div>;
  }
  const periodTitle = period && [period.startAtMs, period.endAtMs].map(time =>
    new Intl.DateTimeFormat("en-US", {dateStyle: "medium", timeStyle: "short", timeZone: period.timeZone}).format(time)
  ).join(" – ") + " (" + period.timeZone + ")";
  return <RevampSiteShell>
    <main id="revamp-main" className={styles.main}>
      <CommunityHero kind="leaderboard"/>
      <div className={styles.body}>
        <div className={`${styles.filters} ${styles.leaderboardFilters}`}>
          <RevampSelect triggerClassName={styles.timeSelect} label="Leaderboard timeframe" value={periodId} onValueChange={selectTimeframe}
            options={[{value:"all",label:"All time"},{value:"period-group",label:"Reward periods",disabled:true},
              ...orderedRewardPeriods(state.periods,now).map(p=>({value:p.id,label:p.name}))]} />
          {period && <span className={styles.periodDates} title={periodTitle ?? undefined} aria-label={periodTitle ?? undefined}>{periodRange(period)}</span>}
        </div>
        {state.periodError && <p role="alert" className={styles.error}>{state.periodError.message} <button type="button" onClick={()=>void state.refresh()}>Retry</button></p>}
        {!alltime && state.periodError ? null : missingPeriod ? <p role="alert" className={styles.notice}>
          This reward period is unavailable. <button type="button" onClick={()=>selectTimeframe("all")}>View all time</button>
        </p> : !alltime && !period && state.loading && !state.error ?
          <p role="status" className={styles.notice}>Loading reward period…</p> :
        <div className={styles.columns}>
          <section className={styles.card} aria-label="Leaderboard rankings">
            <div className={styles.cardHeader}>
              <h2>{concluded ? "Final results" : "Rankings"}</h2>
              {concluded ? <span className={styles.concluded}>Concluded</span> : ongoing && <span className={styles.ongoing}>Ongoing</span>}
              <button className={styles.iconButton} type="button" aria-label="How rankings work" onClick={()=>setInfo(true)} style={{marginLeft:"auto"}}>
                <img src="/assets/revamp/leaderboard-info.svg" width="18" height="18" alt=""/>
              </button>
            </div>
            <div role="table" aria-label={alltime ? "All-time rankings" : "Reward period rankings"}>
              <div className={styles.rankHead} role="row">
                <span role="columnheader">Rank</span><span role="columnheader">User</span>
                <span role="columnheader">Campaigns joined</span><span role="columnheader">Quest wins</span>
                <span role="columnheader">{alltime ? "Total Points" : "Period Points"}</span>
              </div>
              {state.error ? <div className={styles.notice} role="alert">{state.error.message}
                <RevampButton size="small" variant="secondary" onClick={()=>void state.refresh()}>Retry rankings</RevampButton></div> :
                state.loading ? <p role="status" className={styles.notice}>{period && state.checkingClaim ? "Checking published results…" : "Loading verified Points history…"}</p> :
                state.finalRankingUnavailable ? <p role="status" className={styles.notice}>Final standings are unavailable for this period.</p> :
                state.rows?.length ? <>
                  <div key={periodId} className={styles.rankViewport} ref={viewport}>
                    {state.rows.map(r => row(r))}
                  </div>
                  {pinned && own && row(own, true)}
                </> : <p className={styles.notice}>No Points have been earned {alltime ? "yet" : "in this reward period"}.</p>}
            </div>
          </section>
          <aside className={styles.aside}>
            <LeaderboardStanding row={own} count={state.rows?.length ?? 0} connected={account.isConnected}
              ready={standingReady} manual={manual} period={period} concluded={concluded} now={now}
              accountProvider={metaMaskProvider(wallet?.name, signerInfo?.signer)}
              walletLabel={claim === "unallocated" && account.address ? shortWallet(account.address) : undefined}
              claim={savedClaim ? "saved" : claim} rankingUnavailable={state.finalRankingUnavailable}
              onClaim={()=>setClaimFor(claimKey)} onConnect={open}/>
            {period && <LeaderboardPrizePool period={period} showRules={!ongoing || !standingReady || !account.isConnected} />}
          </aside>
        </div>}
      </div>
    </main>
    {info&&<CommunityModal title="How rankings work" onClose={()=>setInfo(false)}><div className={styles.modalText}><h3>All-time</h3><p>All CKBoost Points minted to your wallet count. Wallets rank from highest to lowest Points. Ties are ordered by wallet lock hash.</p></div><div className={styles.modalText}><h3>Reward period</h3><p>Only Points earned during the selected period count. Rankings use the same tie-breaker and can change while the period is ongoing. Once results are final, the period is marked Concluded.</p></div></CommunityModal>}
    {claimFor && claimFor === claimKey && period && state.scope && allocation && (
      <LeaderboardClaimModal key={claimKey} scope={state.scope} period={period} allocation={allocation}
        address={account.address} onClose={() => setClaimFor(null)} onConfirmed={() => void state.refreshClaim()} />
    )}
    {tip&&state.scope&&<DirectTipModal scope={state.scope} recipient={tip} onClose={()=>setTip(null)}/>}</RevampSiteShell>;
}
