"use client";
import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import {ProfileAvatar} from "./profile-avatar";
import {useMemo} from "react";
import Link from "next/link";
import {badgeArtwork} from "@/lib/revamp/badge-presentation";
import {useQuery} from "@tanstack/react-query";
import {ccc} from "@ckb-ccc/connector-react";
import {usePublicLeaderboard} from "@/lib/revamp/use-public-leaderboard";
import {makeProfileReadScope,readProfileIdentity,readProfileCampaigns,profileRoleLabel,withProfileDeadline} from "@/lib/revamp/profile-model";
import {readProfileBadges} from "@/lib/revamp/profile-badges";
import type {LeaderboardRow,PublicContributor} from "@/lib/revamp/public-leaderboard-model";
import {CopyWallet,shortWallet} from "./community-shared";
import {RevampButton} from "./ui";
import styles from "./public-community.module.css";

/** Mounted by the hover portal only when opened. Public reads never grant
 * signing authority and current User claims are the badge source of truth. */
export function ContributorPopover({person,name,letters,metrics,onTip,own}:{
 person:PublicContributor; name:string; letters:string; metrics?:LeaderboardRow; onTip?:(p:PublicContributor)=>void; own:boolean;
}){
 const board=usePublicLeaderboard("all"),scope=useMemo(()=>board.scope?makeProfileReadScope(board.scope.client,board.scope.protocolCell,ccc.Address.fromScript(person.lock,board.scope.client),board.scope.network):null,[board.scope,person.lock]);
 const facts=useQuery({
  queryKey:["contributor-popover",scope?.protocolHash,scope?.network,person.lockHash,
    scope?.protocolCell.outPoint.txHash,scope?.protocolCell.outPoint.index?.toString()],
  enabled:Boolean(scope),retry:false,staleTime:60_000,refetchOnWindowFocus:false,
  queryFn:({signal,client:queryClient})=>withProfileDeadline(async active=>{
   const identity=await readProfileIdentity(scope!,active);
   const [campaigns,badges]=await Promise.all([
    readProfileCampaigns({...scope!,campaignCache:queryClient},identity,active,"public"),
    readProfileBadges({client:scope!.client,protocolCell:scope!.protocolCell,identity,isCurrent:()=>!active.aborted}),
   ]);
   return {role:profileRoleLabel(scope!,campaigns.reviewerAssigned),badges:badges.badges.filter(b=>b.claimed)};
  },signal,60_000),
 });
 const score=metrics??board.allRows?.find(r=>r.lockHash===person.lockHash);
 return <>
  <div className={styles.popoverHeader}>
   <div className={styles.person}>
    <span className={styles.avatar}><ProfileAvatar value={person.avatar} fallback={letters}/></span>
    <div className={styles.personCopy}>
     <strong className={styles.personName} title={person.name || "Anonymous"}>{name}</strong>
     <span className={styles.address}>{shortWallet(person.address)}<CopyWallet value={person.address}/></span>
    </div>
   </div>
   <div className={styles.popoverRole}>{facts.data?.role??(scope?profileRoleLabel(scope):"—")}<br/><small>Role</small></div>
  </div>
  <hr className={styles.divider}/>
  <div className={styles.popoverStats}>
   <span><strong>{score?.points.toLocaleString("en-US")??"—"}</strong><small>Points</small></span>
   <span><strong>{score?.campaignsJoined??"—"}</strong><small>Campaigns joined</small></span>
   <span><strong>{score?.questEvidenceIncomplete?"—":score?.questWins??"—"}</strong><small>Quest wins</small></span>
  </div>
  {facts.data?.badges.length?<div className={styles.popoverBadges} aria-label="Claimed badges">
   {facts.data.badges.map(b=>b.classification==="other"?<span key={b.id}>{b.title}</span>:
    <img key={b.id} src={badgeArtwork[b.classification].profile} width="32" height="32" alt={b.title} title={b.title}/>)}
  </div>:facts.isPending&&scope?<small className={styles.note}><LoadingSkeleton label="Loading claimed badges…"/></small>:
   facts.error?<small className={styles.note}>Claimed badges unavailable.</small>:null}
  <div className={styles.popoverActions}>
   <Link prefetch={false} href={`/revamp/contributors/${person.lockHash}`}>View details</Link>
   {!own&&onTip&&<RevampButton size="small" onClick={()=>onTip(person)}>Send tip</RevampButton>}
  </div>
 </>;
}
