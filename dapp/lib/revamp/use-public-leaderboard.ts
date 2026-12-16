"use client";
import {ccc} from "@ckb-ccc/connector-react";
import {useQuery} from "@tanstack/react-query";
import {usePublicProtocol} from "./use-public-protocol";
import {withProfileDeadline} from "./profile-model";
import {readProtocolAdminRegistry} from "./admin-registry-service";
import {readPublicLeaderboardSettlement} from "./leaderboard-claims";
import {buildLeaderboardRows,readLeaderboardEvidence,readPublicContributors} from "./public-leaderboard-model";

export function usePublicLeaderboard(periodId:string){
  const protocol=usePublicProtocol(),scope=protocol.scope;
  const key=["revamp-public-leaderboard",scope?.network,scope?.protocolHash,scope?.protocolCell.outPoint.txHash,scope?.protocolCell.outPoint.index.toString()];
  const registry=useQuery({queryKey:[...key,"periods"],enabled:Boolean(scope),retry:false,staleTime:30_000,refetchOnWindowFocus:false,queryFn:({signal})=>readProtocolAdminRegistry(scope!,signal)});
  const evidence=useQuery({queryKey:[...key,"history"],enabled:Boolean(scope),retry:false,staleTime:60_000,refetchOnWindowFocus:false,queryFn:({signal})=>withProfileDeadline(active=>readLeaderboardEvidence(scope!,active),signal,120_000)});
  const periods=registry.data?.data?.periods??[],period=periods.find(p=>p.id===periodId)??null;
  const rows=useQuery({queryKey:[...key,"ranking",evidence.dataUpdatedAt,period??"all"],enabled:Boolean(scope&&evidence.data&&(periodId==="all"||period)),retry:false,staleTime:60_000,queryFn:()=>buildLeaderboardRows(evidence.data!,scope!.client,period)});
  const allRows=useQuery({queryKey:[...key,"ranking",evidence.dataUpdatedAt,"all"],enabled:Boolean(scope&&evidence.data),retry:false,staleTime:60_000,queryFn:()=>buildLeaderboardRows(evidence.data!,scope!.client,null)});
  const ledger=useQuery({queryKey:[...key,"settlements",periodId],enabled:Boolean(scope&&period),retry:false,staleTime:30_000,refetchOnWindowFocus:false,queryFn:({signal})=>{return readPublicLeaderboardSettlement(scope!,periodId,signal);}});
  // A published ranking has its own verified snapshot. Resolving names must
  // not depend on scanning the entire mint history for all-time metrics.
  const finalPreview = ledger.data?.finalPreview;
  const checkingSettlement = Boolean(period && scope && ledger.isPending);
  const people = useQuery({
    queryKey: ["revamp-public-tipping", scope?.network, scope?.protocolHash, scope?.protocolCell.outPoint.txHash, "people"],
    enabled: Boolean(scope && period && !evidence.data && (checkingSettlement || finalPreview)),
    retry: false, staleTime: 60_000, refetchOnWindowFocus: false,
    queryFn: ({signal}) => readPublicContributors(scope!, signal),
  });
  const finalRows = finalPreview?.ranking.map(r => {
    const lock = ccc.Script.from(r.lockScript);
    const person = (evidence.data?.people ?? people.data)?.get(r.lockHash);
    return {
      ...(person ?? {lockHash:r.lockHash, lock, address:ccc.Address.fromScript(lock,scope!.client).toString(),
        name:null, userTypeId:r.userTypeId, telegram:r.telegram, submissions:[]}),
      rank:r.rank, eligible:r.eligible, points:BigInt(r.points),
      campaignsJoined:r.campaignsJoined??0, questWins:r.approvedQuests,
    };
  });
  return {
    scope, period:finalPreview?.period??period, periods, registry:registry.data??null,
    rows:checkingSettlement ? null : finalRows??rows.data??null, allRows:allRows.data??null,
    evidence:evidence.data??null, settlement:ledger.data?.record??null, claimAllocations:ledger.data?.claims??[],
    loading:protocol.loading||checkingSettlement||Boolean(!finalPreview&&scope&&(evidence.isPending||rows.isPending)),
    periodsLoading:Boolean(scope&&registry.isPending),
    error:protocol.error??(checkingSettlement||finalPreview ? null : evidence.error??rows.error),
    periodError:registry.error??ledger.error,
    // A claim spends a single allocation. Recheck it without waiting for a
    // new all-time history scan or a protocol refresh.
    checkingClaim: ledger.isFetching,
    refreshClaim: ledger.refetch,
    refresh:async()=>{
      await protocol.refresh();
      await Promise.all([evidence.refetch(),registry.refetch(),...(period ? [ledger.refetch()] : [])]);
    },
  };
}
