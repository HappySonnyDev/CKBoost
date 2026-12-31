"use client";
import {publicTippingKey} from "@/lib/revamp/public-read-keys";
import {Breadcrumb} from "./breadcrumb";
import {useMemo, useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {ccc} from "@ckb-ccc/connector-react";
import {usePublicProtocol} from "@/lib/revamp/use-public-protocol";
import {readPublicContributors, type PublicContributor} from "@/lib/revamp/public-leaderboard-model";
import {useProfileMintHistory} from "@/lib/revamp/use-profile-mint-history";
import {resolvePublicWallet} from "@/lib/revamp/public-wallet";
import {useHeaderAccount} from "@/lib/revamp/use-header-account";
import {makeProfileReadScope,readProfileIdentity,readProfileCampaigns,readProfilePoints,readProfileRewards,profileRoleLabel,withProfileDeadline} from "@/lib/revamp/profile-model";
import {readProfileBadges} from "@/lib/revamp/profile-badges";
import {useVerifiedWinBadges} from "@/lib/revamp/use-verified-win-badges";
import {RevampSiteShell} from "./site-shell";
import {ProfileWorkspace,profileClaimedBadges,type ProfileResource} from "./profile-workspace";
import {useProfileTipGrants} from "@/lib/revamp/use-profile-tip-grants";
import {ProfileActivity} from "./profile-activity";
import {ProfileTipButton} from "./personal-tip";
import tipping from "./public-tipping.module.css";

export function PublicContributorPage({lockHash}:{lockHash:string}){
 const protocol = usePublicProtocol(), base = protocol.scope;
 // A registered contributor's User cell already proves the wallet. Don't
 // make their entire profile wait for every Points transaction on the network.
 const people = useQuery({
  queryKey: [...publicTippingKey(base), "people"],
  enabled: Boolean(base), retry: false, staleTime: 60_000, refetchOnWindowFocus: false,
  queryFn: ({signal}) => readPublicContributors(base!, signal),
 });
 const registered = people.data?.get(lockHash);
 // An unregistered recipient may only have a known Script in the mint history.
 const history = useProfileMintHistory(base, Boolean(people.data && !registered));
 const known = useMemo((): PublicContributor | undefined => {
  if (registered || !base) return registered;
  const lock = history.data?.mints.find(m => m.lockHash === lockHash && m.lock)?.lock;
  if (!lock || lock.hash() !== lockHash) return undefined;
  return {lockHash: lock.hash(), lock, address: ccc.Address.fromScript(lock, base.client).toString(),
   name: null, userTypeId: null, telegram: false, submissions: []};
 }, [registered, base, history.data, lockHash]);
 const resolved = useQuery({
  queryKey: ["public-wallet", base?.network, base?.protocolHash, lockHash],
  enabled: Boolean(base && people.data && !known && (history.data || history.error)), retry: false, staleTime: 300_000,
  queryFn: ({signal}) => resolvePublicWallet(base!, lockHash as ccc.Hex, signal),
 });
 const person = known ?? resolved.data ?? null;
 const viewer = useHeaderAccount({protocolCell: base?.protocolCell ?? null}), {open} = ccc.useCcc();
 const scope = useMemo(() => base && person
  ? makeProfileReadScope(base.client, base.protocolCell, ccc.Address.fromScript(person.lock, base.client), base.network)
  : null, [base, person]);
 const tips=useProfileTipGrants(scope);
 // As on My profile, the balance is needed immediately, but the wallet's
 // reward receipts are only displayed in Rewards. Leave an opened read alive.
 const [rewardsFor,setRewardsFor]=useState<string | null>(null);
 const key=["public-contributor",scope?.network,scope?.protocolHash,scope?.lockHash,scope?.protocolCell.outPoint.txHash];
 const identity=useQuery({queryKey:[...key,"identity"],enabled:Boolean(scope),retry:false,staleTime:30_000,queryFn:({signal})=>readProfileIdentity(scope!,signal)});
 const points=useQuery({queryKey:[...key,"points"],enabled:Boolean(scope),retry:false,staleTime:30_000,queryFn:({signal})=>readProfilePoints(scope!,signal)});
 const campaigns=useQuery({queryKey:[...key,"approved-campaigns",identity.dataUpdatedAt],enabled:Boolean(scope&&identity.data),retry:false,staleTime:30_000,queryFn:({signal,client:queryClient})=>readProfileCampaigns({...scope!, campaignCache: queryClient},identity.data!,signal,"public")});
 const rewards=useQuery({queryKey:[...key,"rewards"],enabled:Boolean(scope && rewardsFor===lockHash),retry:false,staleTime:30_000,queryFn:({signal})=>readProfileRewards(scope!,signal)});
 const badges=useQuery({queryKey:[...key,"badges"],enabled:Boolean(scope&&identity.data),retry:false,staleTime:30_000,queryFn:({signal})=>withProfileDeadline(()=>readProfileBadges({client:scope!.client,protocolCell:scope!.protocolCell,identity:identity.data!,isCurrent:()=>!signal.aborted}),signal,30_000)});
 const verifiedBadges=useVerifiedWinBadges(badges.data,scope?.client,scope?.protocolCell,identity.data);
 const resource=<T,>(data:T|undefined,loading:boolean,error:Error|null):ProfileResource<T>=>({data:data??null,loading,error:error?.message??null});
 const error = protocol.error ?? people.error ?? (!known ? resolved.error : null) ?? identity.error;
 const loading = protocol.loading || Boolean(base && (people.isPending || (!person && resolved.isPending) || (scope && identity.isPending)));
 const retry = () => {
  if (protocol.error) void protocol.refresh();
  else if (people.error) void people.refetch();
  else if (!known && resolved.error) void resolved.refetch();
  else if (scope) void identity.refetch();
 };
 const profileIdentity=(identity.data?{...identity.data,displayName:identity.data.displayName||"Anonymous"}:null)??(person?{address:person.address,lockHash:person.lockHash,displayName:person.name||"Anonymous",userTypeId:person.userTypeId,lastActiveAt:null,verifiedTelegram:person.telegram}:null);
 return <RevampSiteShell><ProfileWorkspace publicView breadcrumb={<Breadcrumb parents={[{label:"Leaderboard", href:"/revamp/leaderboard"}]} current={person?.name??"Contributor"} />}
 status={error?"error":loading?"loading":person?"ready":"error"} identity={profileIdentity} error={error?.message??(!loading&&!person?"No public contributor profile was found for this wallet.":null)} roleLabel={scope?profileRoleLabel(scope,campaigns.data?.reviewerAssigned):null}
 points={resource(points.data,Boolean(scope&&points.isPending),points.error)} campaigns={resource(campaigns.data,Boolean(scope&&campaigns.isPending),campaigns.error)} activities={resource(campaigns.data?.activities,Boolean(scope&&campaigns.isPending),campaigns.error)} rewards={resource(rewards.data,Boolean(scope&&rewards.isPending),rewards.error)} achievements={resource(verifiedBadges ? profileClaimedBadges(verifiedBadges.badges) : undefined,Boolean(scope&&badges.isPending),badges.error)} achievementDefinitionsStatus={badges.data?.definitionsStatus}
 sidebarAction={person&&scope&&viewer.lockHash!==person.lockHash?<ProfileTipButton
  key={[scope.network,scope.protocolHash,person.lockHash,viewer.lockHash].join(":")}
  scope={scope} recipient={person} onConnect={viewer.isConnected?undefined:open}/>:null}
 tipHistory={tips.history} onTabChange={tab=>{
  tips.onTabChange(tab);
  if(tab==="rewards")setRewardsFor(lockHash);
 }}
 activitiesContent={scope?<ProfileActivity key={scope.lockHash} scope={scope} tipHistory={tips.history} submissions={campaigns.data?.activities??[]} badges={badges.data?.badges??[]} people={people.data}/>:undefined}
 onRetry={retry} onRetryPoints={()=>void points.refetch()} onRetryCampaigns={()=>void campaigns.refetch()} onRetryRewards={()=>void rewards.refetch()} onRetryAchievements={()=>void badges.refetch()}/></RevampSiteShell>;
}
