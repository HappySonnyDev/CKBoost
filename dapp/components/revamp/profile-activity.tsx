"use client";
import { ThemeIcon } from "./theme-icon";
import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import {useMemo,useState} from "react";
import {useQuery} from "@tanstack/react-query";
import type {ProfileReadScope,ProfileActivityRow} from "@/lib/revamp/profile-model";
import {withProfileDeadline} from "@/lib/revamp/profile-model";
import type {ProfileTipHistory} from "@/lib/revamp/use-profile-tip-grants";
import type {ProfileBadge} from "@/lib/revamp/profile-badges";
import {useProfileMintHistory} from "@/lib/revamp/use-profile-mint-history";
import type {LeaderboardMint,PublicContributor} from "@/lib/revamp/public-leaderboard-model";
import {readPersonalTipHistory,personalTipAssets,type PersonalTipEvent} from "@/lib/revamp/personal-tip-transactions";
import {formatRewardAmount} from "@/lib/revamp/admin-rewards-model";
import {CommunityModal,shortWallet} from "./community-shared";
import {PersonalTipReceiptView} from "./personal-tip-receipt";
import {FigmaIcon} from "./figma-icon";
import common from "./public-community.module.css";
import styles from "./public-tipping.module.css";
import profile from "./profile-workspace.module.css";

type Activity={id:string;at:number;title:string;detail:string;kind:"personal"|"community"|"quest"|"points"|"badge";tip?:{event:PersonalTipEvent;amount:string};transactionHash?:string;explorerUrl?:string};
type ActivityProps = {scope:ProfileReadScope;tipHistory?:ProfileTipHistory;submissions:readonly ProfileActivityRow[];badges?:readonly ProfileBadge[];mints?:readonly LeaderboardMint[];people?:ReadonlyMap<string,PublicContributor>};
export function ProfileActivity(props: ActivityProps) {
 const {network, protocolHash, lockHash} = props.scope;
 return <ActivityHistory key={[network, protocolHash, lockHash].join(":")} {...props} />;
}
function ActivityHistory({scope,submissions,badges=[],mints,people,tipHistory}: ActivityProps){
 const evidence=useProfileMintHistory(scope,mints===undefined);
 const minted=mints??evidence.data?.mints??[],contributors=people??evidence.data?.people??new Map<string,PublicContributor>();
 const [selectedId,setSelectedId]=useState<string|null>(null),assets=personalTipAssets(scope);
 const personal=useQuery({queryKey:["profile-personal-tips",scope.network,scope.protocolHash,scope.lockHash],retry:false,staleTime:30_000,refetchOnWindowFocus:false,queryFn:({signal})=>withProfileDeadline(active=>readPersonalTipHistory(scope,scope.walletLock,active),signal,120_000)});
 const events=useMemo(()=>{
  const rows:Activity[]=submissions.filter(s=>s.submittedAt!==null).map(s=>({id:`quest:${s.id}`,at:s.submittedAt!,title:"Quest submitted",detail:`${s.campaignTitle} · ${s.questTitle??`Quest ${s.questId}`}`,kind:"quest"}));
  for(const b of badges)if(b.claimed&&b.claimedAt!==null)rows.push({id:`badge:${b.id}`,at:b.claimedAt,title:"Badge claimed",detail:b.title,kind:"badge"});
  const paidPoints = new Set<string>();
  for (const payment of tipHistory?.payments ?? []) {
   if (payment.amounts.some(asset => asset.kind === "points")) paidPoints.add(payment.transactionHash);
   rows.push({
    id: `community:${payment.transactionHash}`, at: payment.occurredAt, title: "Tip received",
    detail: [payment.title, ...payment.amounts.map(asset => asset.label)].join(" · "),
    kind: "community", transactionHash: payment.transactionHash, explorerUrl: payment.explorerUrl,
   });
  }
  for(const m of minted)if(m.lockHash===scope.lockHash&&!paidPoints.has(m.transactionHash))rows.push({id:`mint:${m.transactionHash}:${m.lockHash}`,at:m.at,title:"Points earned",detail:`+${m.amount.toLocaleString("en-US")} ${m.amount===1n?"point":"points"}`,kind:"points",transactionHash:m.transactionHash});
  for (const event of personal.data ?? []) {
   const {memo} = event;
   const received = memo.recipient === scope.lockHash;
   const actor = received ? memo.sender : memo.recipient;
   const asset = assets.find(a => a.id === memo.assetId);
   const amount = asset ? `${formatRewardAmount(memo.amount, asset.decimals)} ${asset.symbol}` : `${memo.amount} base units`;
   rows.push({
    id: event.id, at: event.at, title: `Personal tip ${received ? "received" : "sent"}`,
    detail: `${received ? "From" : "To"} ${contributors.get(actor)?.name ?? shortWallet(actor)} · ${amount}${memo.message ? ` · “${memo.message}”` : ""}`,
    kind: "personal", tip: {event, amount},
   });
  }
  return rows.sort((a,b)=>b.at-a.at||a.id.localeCompare(b.id));
 },[submissions,badges,minted,scope.lockHash,personal.data,contributors,assets,tipHistory?.payments]);
 const selected = events.find(e => e.id === selectedId);
 const close = () => setSelectedId(null);
 function party(hash: string) {
  const person = contributors.get(hash);
  return {
   name: person?.name?.trim() || "Anonymous",
   address: person?.address || (hash === scope.lockHash && scope.address) || hash,
  };
 }
 const time=(at:number)=>new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",hour:"2-digit",minute:"2-digit",hour12:false}).format(at);
 return <section className={profile.panel} style={{padding:24}}><h2>Activity history</h2>
 {tipHistory?.loading && <p className={common.note}><LoadingSkeleton label="Loading community tips…"/></p>}
 {tipHistory?.error && <p className={common.error} role="alert">{tipHistory.error} <button type="button" onClick={tipHistory.retry}>Retry community tips</button></p>}
 {mints===undefined && evidence.isPending && <p className={common.note}><LoadingSkeleton label="Loading Points activity…"/></p>}
 {mints===undefined && evidence.error&&<p className={common.note}>Points activity unavailable. <button type="button" onClick={()=>void evidence.refetch()}>Retry</button></p>}{personal.isPending&&<p className={common.note}><LoadingSkeleton label="Loading personal tips…"/></p>}{personal.error&&<p className={common.error} role="alert">Personal tip history could not be loaded. {personal.error.message.slice(0,180)} <button type="button" onClick={()=>void personal.refetch()}>Retry</button></p>}<div style={{display:"flex",flexDirection:"column",gap:0}}>{events.map(e=><div className={`${styles.event} ${profile.activityEvent}`} key={e.id}><button type="button" onClick={()=>setSelectedId(e.id)}><span className={styles.eventIcon} data-kind={e.kind}>{e.kind==="community"?<span className={profile.communityTipIcon} aria-hidden="true"/>:e.kind==="personal"?<img src="/assets/revamp/tip-event-personal.svg" width="18" height="18" alt=""/>:e.kind==="points"?<FigmaIcon name="trophy" size={18}/>:e.kind==="badge"?<ThemeIcon name="profile-event-badge" size={18}/>:<ThemeIcon name="profile-event-quest" size={18}/>}</span><span><strong>{e.title}</strong><small style={{overflowWrap:"anywhere"}}>{e.detail}</small></span><time>{time(e.at)}</time></button></div>)}</div>{!events.length&&(mints!==undefined||evidence.isSuccess)&&!tipHistory?.loading&&!tipHistory?.error&&!personal.isPending&&!personal.error&&<p className={common.note}>No activity yet.</p>}
 {selected && <CommunityModal title={selected.title} hideHeader={!!selected.tip} onClose={close}>
  {selected.tip ? <PersonalTipReceiptView history
    title={selected.title} amount={selected.tip.amount} message={selected.tip.event.memo.message}
    sender={party(selected.tip.event.memo.sender)} recipient={party(selected.tip.event.memo.recipient)}
    transactionHash={selected.tip.event.transactionHash} network={scope.network} at={selected.at} onClose={close}
  /> : <>
   <div className={common.modalText}><p>{time(selected.at)}</p><p>{selected.detail}</p></div>
   {selected.transactionHash&&<a className={common.textLink} href={selected.explorerUrl??`https://pudge.explorer.nervos.org/transaction/${selected.transactionHash}`} target="_blank" rel="noopener noreferrer">View transaction</a>}
  </>}
 </CommunityModal>}
 </section>;
}
