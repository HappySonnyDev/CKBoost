"use client";
import { ThemeIcon } from "./theme-icon";
import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import {useEffect,useMemo,useRef,useState,useSyncExternalStore} from "react";
import {ccc} from "@ckb-ccc/connector-react";
import {usePublicLeaderboard} from "@/lib/revamp/use-public-leaderboard";
import type {AdminRewardPeriod} from "@/lib/revamp/admin-rewards-model";
import {leaderboardClaimReceiptKey} from "@/lib/revamp/leaderboard-claim-key";
import {orderedRewardPeriods,type LeaderboardRow,type PublicContributor} from "@/lib/revamp/public-leaderboard-model";
import {useHeaderAccount} from "@/lib/revamp/use-header-account";
import {LeaderboardPrizePool, LeaderboardStanding, periodRange} from "./leaderboard-standing";
import {RevampSiteShell} from "./site-shell";
import {RevampButton,RevampSelect} from "./ui";
import {CommunityHero,CommunityModal,ContributorIdentity,shortWallet} from "./community-shared";
import {metaMaskProvider} from "./leaderboard-wallet-hint";
import {LeaderboardClaimModal} from "./leaderboard-claim";
import {LeaderboardPoolClaims} from "./leaderboard-pool-claims";
import {DirectTipModal} from "./personal-tip";
import styles from "./public-community.module.css";

function watchReceipts(notify: () => void) {
  window.addEventListener("storage", notify);
  return () => window.removeEventListener("storage", notify);
}

// Spent allocations can still have receipts awaiting six confirmations.
// Snapshot presence per pool, leaving validation to the recipient dialog.
function useSavedClaims(keys: (string | null)[]) {
  const snapshot = useSyncExternalStore(watchReceipts, () => keys.map(key => {
    if (!key) return "0";
    try { return window.localStorage.getItem(key) === null ? "0" : "1"; }
    catch { return "1"; }
  }).join(""), () => "");
  return keys.map((_, i) => snapshot[i] === "1");
}

export function LeaderboardPage({selectedPeriod, onSelectPeriod}: {
  selectedPeriod?: string;
  onSelectPeriod?: (period: string) => void;
} = {}){
  const [claimFor,setClaimFor]=useState<string | null>(null),[localPeriod,setPeriodId]=useState("all"),[info,setInfo]=useState(false),[tip,setTip]=useState<PublicContributor|null>(null),[now,setNow]=useState(Date.now);
  const [pinnedRow,setPinnedRow]=useState<string|null>(null);
  const periodId = selectedPeriod ?? localPeriod;
  const state=usePublicLeaderboard(periodId),account=useHeaderAccount({protocolCell:state.scope?.protocolCell??null}),{open,wallet,signerInfo}=ccc.useCcc();
  const viewport=useRef<HTMLDivElement>(null),ownElement=useRef<HTMLDivElement>(null);
  useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),30_000);return()=>clearInterval(timer);},[]);
  const own=account.isConnected ? state.rows?.find(r=>r.lockHash===account.lockHash)??null : null,period=state.period,concluded=Boolean(period&&state.settlement),alltime=periodId==="all";
  const missingPeriod = state.missingPeriod;
  const standingReady = !missingPeriod && !state.loading && !state.error && (alltime || !state.periodError) && (!account.isConnected || Boolean(account.lockHash));
  // Published rows are rebuilt from the snapshot on every render. Observe the
  // same keyed DOM row even when a refresh changes its data or display name.
  const ownKey = standingReady && own && !state.finalRankingUnavailable ? periodId + ":" + own.lockHash : null;
  const pinned = ownKey !== null && ownKey === pinnedRow;
  useEffect(()=>{
    if(!ownKey||!viewport.current||!ownElement.current)return;
    let active = true;
    const observer=new IntersectionObserver(entries=>{
      // A resize can cross the threshold twice before one callback runs.
      const latest=entries.at(-1);
      if(active && latest)setPinnedRow(latest.intersectionRatio < .99 ? ownKey : null);
    },{root:viewport.current,threshold:.99});
    observer.observe(ownElement.current);
    return()=>{active=false;observer.disconnect();};
  },[ownKey]);
  const allMetrics=useMemo(()=>new Map(state.allRows?.map(r=>[r.lockHash,r])??[]),[state.allRows]);
  function sendTip(person:PublicContributor){if(!account.isConnected){open();return;}setTip(person);}
  const manual = Boolean(own && state.registry?.data?.attestations.some(a =>
    a.verified && a.walletLockHash === own.lockHash && a.userTypeId === own.userTypeId &&
    a.userTypeHash === own.userTypeHash && a.verifiedAt <= (state.evidence?.at ?? now)));
  const ongoing = Boolean(period && !concluded && now >= period.startAtMs && now < period.endAtMs);
  const pools=state.poolResults??[];
  const multiple=pools.length>1;
  const publishing=multiple && pools.some(p=>!p.settlement);
  const allocations=pools.flatMap(({period,settlement})=>{
    const allocation=settlement?.claims.find(c=>c.recipient.hash()===account.lockHash);
    return allocation?[{period,allocation}]:[];
  });
  const allocation = multiple
    ? (allocations.find(p=>!p.allocation.claimed)??allocations[0])?.allocation
    : state.claimAllocations.find(c => c.recipient.hash() === account.lockHash);
  const paid = state.settlement?.payouts.some(p => p.fullLock.hash() === account.lockHash);
  const claim = !standingReady || !account.isConnected || !concluded ? null :
    publishing && (!allocation || allocation.claimed) ? (state.checkingClaim ? "checking" : "publishing") :
    allocation?.claimed ? "claimed" : allocation ? (state.checkingClaim ? "checking" : "ready") : paid ? "paid" :
    (multiple || !own) && !state.checkingClaim && !state.finalRankingUnavailable ? "unallocated" : null;
  const receiptKey = (id: string) => account.isConnected && account.lockHash && state.scope
    ? leaderboardClaimReceiptKey(state.scope, id, account.lockHash) : null;
  const claimKey = period && allocation ? receiptKey(period.id) : null;
  // The list and each review mount separate dialogs. The intermediate
  // dialog's trigger is gone by the time the final dialog closes.
  const standingHeading=useRef<HTMLHeadingElement>(null);
  const claimTrigger=useRef<{key:string;button:HTMLButtonElement;period:typeof period;confirmed:boolean}|null>(null);
  const {refreshClaim}=state;
  function claimConfirmed(kind:AdminRewardPeriod["asset"]["kind"]) {
    const trigger=claimTrigger.current;
    if(!trigger || trigger.key!==claimKey)return;
    trigger.confirmed=true;
    void state.markClaimStale();
    if(kind==="points")account.refreshPoints();
  }
  useEffect(()=>{
    if(claimFor!==null)return;
    const trigger=claimTrigger.current;
    claimTrigger.current=null;
    if(!trigger)return;
    if(trigger.confirmed && trigger.period===period)void refreshClaim();
    if(trigger.key!==claimKey || (document.activeElement!==document.body && document.activeElement!==trigger.button))return;
    // A confirmed claim replaces its button with a status during the refresh.
    const target=trigger.confirmed ? standingHeading.current : trigger.button;
    if(target?.isConnected)target.focus({preventScroll:true});
  },[claimFor,claimKey,period,refreshClaim]);
  const saved = useSavedClaims(multiple ? allocations.map(a => receiptKey(a.period.id)) : [claimKey]);
  const savedClaim = claim && !state.checkingClaim && saved.some(Boolean);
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
          <RevampSelect triggerClassName={styles.timeSelect} contentClassName={styles.timeOptions} label="Leaderboard timeframe" value={periodId} onValueChange={selectTimeframe}
            options={[{value:"all",label:"All time"},
              ...(state.periods.length ? [{value:"#period-group",label:"Reward period",disabled:true}] : []),
              ...orderedRewardPeriods(state.periods,now).map(p=>({value:p.id,label:p.name}))]} />
          {period && <span className={styles.periodDates} title={periodTitle ?? undefined} aria-label={periodTitle ?? undefined}>{periodRange(period)}</span>}
        </div>
        {state.periodError && <p role="alert" className={styles.error}>{state.periodError.message} <button type="button" onClick={()=>void state.refresh()}>Retry</button></p>}
        {!alltime && state.periodError ? null : missingPeriod ? <p role="alert" className={styles.notice}>
          This reward period is unavailable. <button type="button" onClick={()=>selectTimeframe("all")}>View all time</button>
        </p> : !alltime && !period && state.loading && !state.error ?
          <p className={styles.notice}><LoadingSkeleton label="Loading reward period…"/></p> :
        <div className={styles.columns}>
          <section className={styles.card} aria-label="Leaderboard rankings">
            <div className={styles.cardHeader}>
              <h2>{concluded ? "Final results" : "Rankings"}</h2>
              {concluded ? <span className={styles.concluded}>Concluded</span> : ongoing && <span className={styles.ongoing}>Ongoing</span>}
              <button className={styles.iconButton} type="button" aria-label="How rankings work" onClick={()=>setInfo(true)} style={{marginLeft:"auto"}}>
                <ThemeIcon name="leaderboard-info" size={18}/>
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
                state.loading ? <p className={styles.notice}>{period && state.checkingClaim
                  ? <span role="status">Checking published results…</span>
                  : <LoadingSkeleton label="Loading verified Points history…" lines={5}/>}</p> :
                state.finalRankingUnavailable ? <p role="status" className={styles.notice}>Final standings are unavailable for this period.</p> :
                state.rows?.length ? <>
                  <div key={periodId} className={styles.rankViewport} data-guest={!account.isConnected} ref={viewport}>
                    {state.rows.map(r => row(r))}
                  </div>
                  {pinned && own && row(own, true)}
                </> : <p className={styles.notice}>No Points have been earned {alltime ? "yet" : "in this reward period"}.</p>}
            </div>
          </section>
          <aside className={styles.aside}>
            <LeaderboardStanding headingRef={standingHeading} row={own} count={state.rows?.length ?? 0} connected={account.isConnected}
              ready={standingReady} manual={manual} period={period} concluded={concluded} now={now}
              accountProvider={metaMaskProvider(wallet?.name, signerInfo?.signer)}
              walletLabel={claim === "unallocated" && account.address ? shortWallet(account.address) : undefined}
              claim={savedClaim ? "saved" : claim} claimKey={claimKey} rankingUnavailable={state.finalRankingUnavailable}
              onRefreshRewards={publishing&&!state.checkingClaim ? ()=>void state.refreshClaim() : undefined}
              onClaim={button=>{
                if(!claimKey)return;
                claimTrigger.current={key:claimKey,button,period,confirmed:false};
                setClaimFor(claimKey);
              }} onConnect={open}/>
            {period && <LeaderboardPrizePool period={period} showRules={!ongoing || !standingReady || !account.isConnected} />}
          </aside>
        </div>}
      </div>
    </main>
    {info&&<CommunityModal title="How rankings work" onClose={()=>setInfo(false)}><div className={styles.modalText}><h3>All-time</h3><p>All CKBoost Points minted to your wallet count. Wallets rank from highest to lowest Points. Ties are ordered by wallet lock hash.</p></div><div className={styles.modalText}><h3>Reward period</h3><p>Only Points earned during the selected period count. Rankings use the same tie-breaker and can change while the period is ongoing. Once results are final, the period is marked Concluded.</p></div></CommunityModal>}
    {claimFor && claimFor === claimKey && period && state.scope && allocation && (multiple ?
      <LeaderboardPoolClaims key={claimKey} scope={state.scope} publishing={publishing}
        allocations={allocations.map((a,i)=>({...a,saved:saved[i]}))}
        address={account.address} onClose={() => setClaimFor(null)} onConfirmed={claimConfirmed} /> :
      <LeaderboardClaimModal key={claimKey} scope={state.scope} period={period} allocation={allocation}
        address={account.address} onClose={() => setClaimFor(null)} onConfirmed={claimConfirmed} />
    )}
    {tip&&state.scope&&<DirectTipModal scope={state.scope} recipient={tip} onClose={()=>setTip(null)}/>}</RevampSiteShell>;
}
