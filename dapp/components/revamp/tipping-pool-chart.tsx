"use client";
import {useId} from "react";
import {useQuery} from "@tanstack/react-query";
import type {ProfileReadScope} from "@/lib/revamp/profile-model";
import {withProfileDeadline} from "@/lib/revamp/profile-model";
import {readTipPoolHistory} from "@/lib/revamp/tipping-pool-history";
import type {AdminRewardsAsset} from "@/lib/revamp/admin-rewards-model";
import styles from "./public-tipping.module.css";
export function TippingPoolChart({scope,asset}:{scope:ProfileReadScope;asset:AdminRewardsAsset}){
 const id=useId().replaceAll(":",""),query=useQuery({queryKey:["public-tip-pool-history",scope.network,scope.protocolHash,scope.protocolCell.outPoint.txHash],retry:false,staleTime:60_000,refetchOnWindowFocus:false,queryFn:({signal})=>withProfileDeadline(active=>readTipPoolHistory(scope,active),signal,120_000)});
 if(query.isPending)return <div className={styles.poolHistory} role="status">Loading history…</div>;
 if(query.error)return <div className={styles.poolHistory}><button type="button" title={query.error.message} onClick={()=>void query.refetch()}>History unavailable · Retry</button></div>;
 if(!query.data.length)return <div className={styles.poolHistory}>No funding history yet</div>;
 const rows=query.data,values=rows.map(r=>r.balances[asset.id]??0n),high=values.reduce((n,v)=>n>v?n:v,1n),start=rows[0].at,end=rows.at(-1)!.at;
 const points=rows.map((r,i)=>`${end===start?160:(r.at-start)/(end-start)*320},${80-Number(values[i]*1_000_000n/high)/1_000_000*64}`).join(" "),label=`${asset.symbol} funding balance history, ${rows.length} confirmed observations`;
 return <svg width="100%" height="88" viewBox="0 0 320 88" preserveAspectRatio="none" role="img" aria-label={label}><defs><linearGradient id={`pool-${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#35E887" stopOpacity=".24"/><stop offset="1" stopColor="#35E887" stopOpacity="0"/></linearGradient></defs><polygon points={`0,88 ${points} 320,88`} fill={`url(#pool-${id})`}/><polyline points={points} fill="none" stroke="#35E887" strokeWidth="2" vectorEffect="non-scaling-stroke"/></svg>;
}
