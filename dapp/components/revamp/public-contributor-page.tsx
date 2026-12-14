"use client";
import {useMemo,useState} from "react";
import {useQuery} from "@tanstack/react-query";
import Link from "next/link";
import {ccc} from "@ckb-ccc/connector-react";
import {usePublicLeaderboard} from "@/lib/revamp/use-public-leaderboard";
import {resolvePublicWallet} from "@/lib/revamp/public-wallet";
import {useHeaderAccount} from "@/lib/revamp/use-header-account";
import {makeProfileReadScope,readProfileIdentity,readProfileCampaigns,readProfilePoints,readProfileRewards,profileRoleLabel,withProfileDeadline} from "@/lib/revamp/profile-model";
import {readProfileBadges} from "@/lib/revamp/profile-badges";
import {RevampSiteShell} from "./site-shell";
import {ProfileWorkspace,type ProfileResource} from "./profile-workspace";
import {ProfileActivity} from "./profile-activity";
import {RevampButton} from "./ui";
import {DirectTipModal} from "./personal-tip";
import tipping from "./public-tipping.module.css";

export function PublicContributorPage({lockHash}:{lockHash:string}){
 const board=usePublicLeaderboard("all"),known=board.allRows?.find(r=>r.lockHash===lockHash)??board.evidence?.people.get(lockHash)??null;
 const resolved=useQuery({queryKey:["public-wallet",board.scope?.protocolHash,lockHash],enabled:Boolean(board.scope&&board.evidence&&!known),retry:false,staleTime:300_000,queryFn:({signal})=>resolvePublicWallet(board.scope!,lockHash as ccc.Hex,signal)});
 const person=known??resolved.data??null,viewer=useHeaderAccount({protocolCell:board.scope?.protocolCell??null}),{open}=ccc.useCcc(),[tip,setTip]=useState(false);
 const scope=useMemo(()=>board.scope&&person?makeProfileReadScope(board.scope.client,board.scope.protocolCell,ccc.Address.fromScript(person.lock,board.scope.client),board.scope.network):null,[board.scope,person]);
 const key=["public-contributor",scope?.network,scope?.protocolHash,scope?.lockHash,scope?.protocolCell.outPoint.txHash];
 const identity=useQuery({queryKey:[...key,"identity"],enabled:Boolean(scope),retry:false,staleTime:30_000,queryFn:({signal})=>readProfileIdentity(scope!,signal)});
 const points=useQuery({queryKey:[...key,"points"],enabled:Boolean(scope),retry:false,staleTime:30_000,queryFn:({signal})=>readProfilePoints(scope!,signal)});
 const campaigns=useQuery({queryKey:[...key,"campaigns",identity.dataUpdatedAt],enabled:Boolean(scope&&identity.data),retry:false,staleTime:30_000,queryFn:({signal})=>readProfileCampaigns(scope!,identity.data!,signal)});
 const rewards=useQuery({queryKey:[...key,"rewards"],enabled:Boolean(scope),retry:false,staleTime:30_000,queryFn:({signal})=>readProfileRewards(scope!,signal)});
 const badges=useQuery({queryKey:[...key,"badges"],enabled:Boolean(scope&&identity.data),retry:false,staleTime:30_000,queryFn:({signal})=>withProfileDeadline(()=>readProfileBadges({client:scope!.client,protocolCell:scope!.protocolCell,identity:identity.data!,isCurrent:()=>!signal.aborted}),signal,30_000)});
 const resource=<T,>(data:T|undefined,loading:boolean,error:Error|null):ProfileResource<T>=>({data:data??null,loading,error:error?.message??null});
 const profileIdentity=(identity.data?{...identity.data,displayName:identity.data.displayName||"Anonymous"}:null)??(person?{address:person.address,lockHash:person.lockHash,displayName:person.name||"Anonymous",userTypeId:person.userTypeId,lastActiveAt:null,verifiedTelegram:person.telegram}:null);
 return <RevampSiteShell><ProfileWorkspace publicView breadcrumb={<nav className={tipping.breadcrumb} style={{padding:0,marginBottom:24}} aria-label="Breadcrumb"><Link href="/revamp/leaderboard" prefetch={false}>Leaderboard</Link><span>›</span><span>{person?.name??"Contributor"}</span></nav>}
 status={board.error||identity.error?"error":board.loading||Boolean(!known&&board.scope&&resolved.isPending)||scope&&identity.isPending?"loading":person?"ready":"error"} identity={profileIdentity} error={board.error?.message??identity.error?.message??(!board.loading&&!person?"No public contributor profile was found for this wallet.":null)} roleLabel={scope?profileRoleLabel(scope,campaigns.data?.reviewerAssigned):null}
 points={resource(points.data,Boolean(scope&&points.isPending),points.error)} campaigns={resource(campaigns.data,Boolean(scope&&campaigns.isPending),campaigns.error)} activities={resource(campaigns.data?.activities,Boolean(scope&&campaigns.isPending),campaigns.error)} rewards={resource(rewards.data,Boolean(scope&&rewards.isPending),rewards.error)} achievements={resource(badges.data?.badges.filter(b=>b.claimed).map(b=>({id:b.id,name:b.title,kind:b.classification==="telegram-verification"?"telegram" as const:b.classification==="first-submission"?"first-submission" as const:undefined})),Boolean(scope&&badges.isPending),badges.error)} achievementDefinitionsStatus={badges.data?.definitionsStatus}
 sidebarAction={person&&viewer.lockHash!==person.lockHash?<RevampButton onClick={()=>viewer.isConnected?setTip(true):open()}>Send tip</RevampButton>:null}
 activitiesContent={scope?<ProfileActivity scope={scope} submissions={campaigns.data?.activities??[]} badges={badges.data?.badges??[]} mints={board.evidence?.mints??[]} people={board.evidence?.people}/>:undefined}
 onRetry={()=>void board.refresh()} onRetryPoints={()=>void points.refetch()} onRetryCampaigns={()=>void campaigns.refetch()} onRetryRewards={()=>void rewards.refetch()} onRetryAchievements={()=>void badges.refetch()}/>{tip&&person&&scope&&<DirectTipModal scope={scope} recipient={person} onClose={()=>setTip(false)}/>}</RevampSiteShell>;
}
