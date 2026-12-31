"use client";
import {useState, type ComponentProps} from "react";
import {formatRewardAmount} from "@/lib/revamp/admin-rewards-model";
import {periodAssetLabel} from "@/lib/revamp/reward-period-pools";
import {CommunityModal} from "./community-shared";
import {FigmaIcon} from "./figma-icon";
import {LeaderboardClaimModal} from "./leaderboard-claim";
import {RevampButton} from "./ui";
import styles from "./public-community.module.css";

type Claim = ComponentProps<typeof LeaderboardClaimModal>;
type Props = Pick<Claim, "scope"|"address"|"onClose"|"onConfirmed"> & {
  allocations: (Pick<Claim,"period"|"allocation"> & {saved?: boolean})[];
  publishing: boolean;
};

// Each v1 claim cell requires a separate recipient transaction. The queue
// contains ids only. Re-read the current allocation before every review and
// advance solely after explicit confirmation of the previous transaction.
export function LeaderboardPoolClaims({allocations,publishing,...props}:Props){
  const [{queue,position},setQueue]=useState<{queue:string[];position:number}>({queue:[],position:1});
  const periods=allocations.map(a=>a.period);
  const savedClaims=allocations.filter(a=>a.saved);
  const newClaims=allocations.filter(a=>!a.saved && !a.allocation.claimed);
  const pending=[...savedClaims,...newClaims].map(a=>a.period.id);
  const current=allocations.find(a=>a.period.id===queue[0]);
  if(current){
    const next=queue.slice(1).filter(id=>pending.includes(id));
    const total=position+next.length;
    return <LeaderboardClaimModal key={current.period.id} {...props} {...current}
      progress={total>1?{position,total}:undefined}
      onNext={next.length?()=>setQueue({queue:next,position:position+1}):undefined}/>;
  }
  const select=(id:string)=>setQueue({queue:[id],position:1});
  const batch=!savedClaims.length
    ? {title:"Available to claim",note:"Review and sign each reward separately.",action:"Claim all"}
    : newClaims.length
      ? {title:"Review rewards",note:"Check saved claims first. Only new claims need a signature.",action:"Review all"}
      : {title:"Check claims",note:"Check each saved transaction. No new signature is needed.",action:"Check all"};
  return <CommunityModal interactive title={batch.title} onClose={props.onClose}>
    {pending.length>1 && <div className={styles.poolHeading}>
      <span className={styles.note}>{batch.note}</span>
      <RevampButton size="small" onClick={()=>setQueue({queue:pending,position:1})}>{batch.action}</RevampButton>
    </div>}
    <div className={styles.poolList}>{allocations.map(({period,allocation,saved})=>{
      const label=periodAssetLabel(period.asset,periods);
      return <div key={period.id} className={styles.poolAction}>
        <strong className={styles.poolBadge} title={period.asset.id}>
          <FigmaIcon name={period.asset.kind==="points"?"trophy":period.asset.kind} size={16}/>
          {formatRewardAmount(allocation.payout.amount,period.asset.decimals)} {label}
        </strong>
        {saved ? <button type="button" className={styles.textLink} aria-label={"Check "+label+" confirmation"}
            onClick={()=>select(period.id)}>Check confirmation</button> :
          allocation.claimed ? <span className={styles.note}>Claimed</span> :
          <button type="button" className={styles.textLink} aria-label={"Claim "+label}
            onClick={()=>select(period.id)}>Claim</button>}
      </div>;
    })}</div>
    {publishing && <p className={styles.note}>Additional rewards are still being published.</p>}
  </CommunityModal>;
}
