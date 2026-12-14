"use client";
import {useMemo,useState} from "react";
import {useQuery} from "@tanstack/react-query";
import type {ProfileReadScope,ProfileActivityRow} from "@/lib/revamp/profile-model";
import {withProfileDeadline} from "@/lib/revamp/profile-model";
import type {ProfileBadge} from "@/lib/revamp/profile-badges";
import {readLeaderboardEvidence,type LeaderboardMint,type PublicContributor} from "@/lib/revamp/public-leaderboard-model";
import {readPersonalTipHistory,personalTipAssets,type PersonalTipEvent} from "@/lib/revamp/personal-tip-transactions";
import {formatRewardAmount} from "@/lib/revamp/admin-rewards-model";
import {CommunityModal,CopyWallet,shortWallet} from "./community-shared";
import {FigmaIcon} from "./figma-icon";
import common from "./public-community.module.css";
import styles from "./public-tipping.module.css";
import profile from "./profile-workspace.module.css";

type Activity={id:string;at:number;title:string;detail:string;kind:"personal"|"quest"|"points"|"badge";tip?:PersonalTipEvent;transactionHash?:string};
export function ProfileActivity({scope,submissions,badges=[],mints,people}:{scope:ProfileReadScope;submissions:readonly ProfileActivityRow[];badges?:readonly ProfileBadge[];mints?:readonly LeaderboardMint[];people?:ReadonlyMap<string,PublicContributor>}){
 const evidence=useQuery({queryKey:["revamp-public-leaderboard",scope.network,scope.protocolHash,scope.protocolCell.outPoint.txHash,scope.protocolCell.outPoint.index.toString(),"history"],enabled:mints===undefined,retry:false,staleTime:60_000,refetchOnWindowFocus:false,queryFn:({signal})=>withProfileDeadline(active=>readLeaderboardEvidence(scope,active),signal,120_000)});
 const minted=mints??evidence.data?.mints??[],contributors=people??evidence.data?.people??new Map<string,PublicContributor>();
 const [selected,setSelected]=useState<Activity|null>(null),assets=personalTipAssets(scope);
 const personal=useQuery({queryKey:["profile-personal-tips",scope.network,scope.protocolHash,scope.lockHash],retry:false,staleTime:30_000,refetchOnWindowFocus:false,queryFn:({signal})=>withProfileDeadline(active=>readPersonalTipHistory(scope,scope.walletLock,active),signal,120_000)});
 const events=useMemo(()=>{
  const rows:Activity[]=submissions.filter(s=>s.submittedAt!==null).map(s=>({id:`quest:${s.id}`,at:s.submittedAt!,title:"Quest submitted",detail:`${s.campaignTitle} · ${s.questTitle??`Quest ${s.questId}`}`,kind:"quest"}));
  for(const b of badges)if(b.claimed&&b.claimedAt!==null)rows.push({id:`badge:${b.id}`,at:b.claimedAt,title:"Badge claimed",detail:b.title,kind:"badge"});
  for(const m of minted)if(m.lockHash===scope.lockHash)rows.push({id:`mint:${m.transactionHash}:${m.lockHash}`,at:m.at,title:"Points earned",detail:`+${m.amount.toLocaleString("en-US")} points`,kind:"points",transactionHash:m.transactionHash});
  for(const e of personal.data??[]){const received=e.memo.recipient===scope.lockHash,actor=received?e.memo.sender:e.memo.recipient,asset=assets.find(a=>a.id===e.memo.assetId),amount=asset?`${formatRewardAmount(e.memo.amount,asset.decimals)} ${asset.symbol}`:`${e.memo.amount} base units`;rows.push({id:e.id,at:e.at,title:`Personal tip ${received?"received":"sent"}`,detail:`${received?"From":"To"} ${contributors.get(actor)?.name??shortWallet(actor)} · ${amount}${e.memo.message?` · “${e.memo.message}”`:""}`,kind:"personal",tip:e,transactionHash:e.transactionHash});}
  return rows.sort((a,b)=>b.at-a.at||a.id.localeCompare(b.id));
 },[submissions,badges,minted,scope.lockHash,personal.data,contributors,assets]);
 const time=(at:number)=>new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",hour:"2-digit",minute:"2-digit",hour12:false}).format(at);
 return <section className={profile.panel} style={{padding:24}}><h2>Activity history</h2>{evidence.error&&<p className={common.note}>Points activity unavailable. <button type="button" onClick={()=>void evidence.refetch()}>Retry</button></p>}{personal.isPending&&<p className={common.note} role="status">Loading personal tips…</p>}{personal.error&&<p className={common.error} role="alert">Personal tip history could not be loaded. {personal.error.message.slice(0,180)} <button type="button" onClick={()=>void personal.refetch()}>Retry</button></p>}<div style={{display:"flex",flexDirection:"column",gap:0}}>{events.map(e=><div className={`${styles.event} ${profile.activityEvent}`} key={e.id}><button type="button" onClick={()=>setSelected(e)}><span className={styles.eventIcon} data-kind={e.kind}>{e.kind==="personal"?<img src="/assets/revamp/tip-event-personal.svg" width="18" height="18" alt=""/>:e.kind==="points"?<FigmaIcon name="trophy" size={18}/>:e.kind==="badge"?<img src="/assets/revamp/profile-event-badge.svg" width="18" height="18" alt=""/>:<img src="/assets/revamp/profile-event-quest.svg" width="18" height="18" alt=""/>}</span><span><strong>{e.title}</strong><small style={{overflowWrap:"anywhere"}}>{e.detail}</small></span><time>{time(e.at)}</time></button></div>)}</div>{!events.length&&!personal.isPending&&!personal.error&&<p className={common.note}>No activity yet.</p>}
 {selected&&<CommunityModal title={selected.title} onClose={()=>setSelected(null)}><div className={common.modalText}><p>{time(selected.at)}</p><p>{selected.detail}</p></div>{selected.tip&&<><div className={common.modalText}><h3>Sender</h3><p>{contributors.get(selected.tip.memo.sender)?.name??"Anonymous"}</p><span className={common.address}>{contributors.get(selected.tip.memo.sender)?.address??selected.tip.memo.sender}<CopyWallet value={contributors.get(selected.tip.memo.sender)?.address??selected.tip.memo.sender}/></span><h3 style={{marginTop:16}}>Recipient</h3><p>{contributors.get(selected.tip.memo.recipient)?.name??"Anonymous"}</p><span className={common.address}>{contributors.get(selected.tip.memo.recipient)?.address??selected.tip.memo.recipient}<CopyWallet value={contributors.get(selected.tip.memo.recipient)?.address??selected.tip.memo.recipient}/></span></div>{selected.tip.memo.message&&<div className={common.modalText}><h3>Message</h3><p>{selected.tip.memo.message}</p></div>}</>}{selected.transactionHash&&<a className={common.textLink} href={`https://pudge.explorer.nervos.org/transaction/${selected.transactionHash}`} target="_blank" rel="noopener noreferrer">View transaction</a>}</CommunityModal>}
 </section>;
}
