"use client";
import {ccc} from "@ckb-ccc/connector-react";
import {useQuery} from "@tanstack/react-query";
import {usePublicProtocol} from "./use-public-protocol";
import {withProfileDeadline} from "./profile-model";
import {readProtocolAdminRegistry} from "./admin-registry-service";
import {readPublicLeaderboardSettlement} from "./leaderboard-claims";
import {buildLeaderboardRows,readLeaderboardEvidence} from "./public-leaderboard-model";

export function usePublicLeaderboard(periodId:string){
  const protocol=usePublicProtocol(),scope=protocol.scope;
  const key=["revamp-public-leaderboard",scope?.network,scope?.protocolHash,scope?.protocolCell.outPoint.txHash,scope?.protocolCell.outPoint.index.toString()];
  const registry=useQuery({queryKey:[...key,"periods"],enabled:Boolean(scope),retry:false,staleTime:30_000,refetchOnWindowFocus:false,queryFn:({signal})=>readProtocolAdminRegistry(scope!,signal)});
  const evidence=useQuery({queryKey:[...key,"history"],enabled:Boolean(scope),retry:false,staleTime:60_000,refetchOnWindowFocus:false,queryFn:({signal})=>withProfileDeadline(active=>readLeaderboardEvidence(scope!,active),signal,120_000)});
  const periods=registry.data?.data?.periods??[],period=periods.find(p=>p.id===periodId)??null;
  const rows=useQuery({queryKey:[...key,"ranking",evidence.dataUpdatedAt,period??"all"],enabled:Boolean(scope&&evidence.data&&(periodId==="all"||period)),retry:false,staleTime:60_000,queryFn:()=>buildLeaderboardRows(evidence.data!,scope!.client,period)});
  const allRows=useQuery({queryKey:[...key,"ranking",evidence.dataUpdatedAt,"all"],enabled:Boolean(scope&&evidence.data),retry:false,staleTime:60_000,queryFn:()=>buildLeaderboardRows(evidence.data!,scope!.client,null)});
  const ledger=useQuery({queryKey:[...key,"settlements",periodId],enabled:Boolean(scope&&period),retry:false,staleTime:30_000,refetchOnWindowFocus:false,queryFn:({signal})=>{return readPublicLeaderboardSettlement(scope!,periodId,signal);}});
  return {scope,period:ledger.data?.finalPreview?.period??period,periods,registry:registry.data??null,rows:ledger.data?.finalPreview?ledger.data.finalPreview.ranking.map(r=>{const lock=ccc.Script.from(r.lockScript),person=evidence.data?.people.get(r.lockHash);return {...(person??{lockHash:r.lockHash,lock,address:ccc.Address.fromScript(lock,scope!.client).toString(),name:null,userTypeId:r.userTypeId,telegram:r.telegram,submissions:[]}),rank:r.rank,eligible:r.eligible,points:BigInt(r.points),campaignsJoined:r.campaignsJoined??0,questWins:r.approvedQuests};}):rows.data??null,allRows:allRows.data??null,evidence:evidence.data??null,settlement:ledger.data?.record??null,claimAllocations:ledger.data?.claims??[],
    loading:protocol.loading||Boolean(!ledger.data?.finalPreview&&scope&&(evidence.isPending||rows.isPending)),periodsLoading:Boolean(scope&&registry.isPending),
    error:protocol.error??(ledger.data?.finalPreview?null:evidence.error??rows.error),periodError:registry.error??ledger.error,
    refresh:async()=>{await protocol.refresh();await Promise.all([evidence.refetch(),registry.refetch(),ledger.refetch()]);}};
}
