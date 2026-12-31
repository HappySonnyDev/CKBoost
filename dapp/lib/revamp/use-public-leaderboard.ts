"use client";
import {publicLeaderboardKey, publicTippingKey} from "./public-read-keys";
import {seedApprovedCampaigns} from "./campaign-read-cache";
import {ccc} from "@ckb-ccc/connector-react";
import {useQuery, useQueryClient} from "@tanstack/react-query";
import {usePublicProtocol} from "./use-public-protocol";
import {withProfileDeadline} from "./profile-model";
import {readProtocolAdminRegistry} from "./admin-registry-service";
import {readPeriodPoolResults} from "./reward-period-settlements";
import {buildLeaderboardRows,readLeaderboardEvidence,readPublicContributors,type LeaderboardRow} from "./public-leaderboard-model";

export function usePublicLeaderboard(periodId:string){
  const protocol=usePublicProtocol(),scope=protocol.scope;
  const key=publicLeaderboardKey(scope);
  // The scan belongs to this public protocol snapshot. Keep the bounded read
  // alive across tab changes so a second visit can join the original request.
  const evidence=useQuery({
    queryKey:[...key,"history"],enabled:Boolean(scope),retry:false,staleTime:60_000,refetchOnWindowFocus:false,
    queryFn:({client,queryKey})=>{
      const started = Date.now();
      const query = client.getQueryCache().find({queryKey, exact:true});
      const request = query?.promise;
      return withProfileDeadline(active=>readLeaderboardEvidence(scope!,active,(cells,people)=>{
        // A cancelled or superseded proof must not warm other pages.
        if (query?.state.fetchStatus !== "fetching" || query.promise !== request || query.state.isInvalidated) return;
        seedApprovedCampaigns(client,scope!,cells,started);
        const peopleKey = [...publicTippingKey(scope),"people"];
        const previous = client.getQueryState(peopleKey);
        if (!previous?.isInvalidated && (previous?.dataUpdatedAt ?? 0) < started) {
          client.setQueryData(peopleKey,people,{updatedAt:started});
        }
      }),undefined,120_000);
    },
  });
  const allTime = periodId === "all";
  // The optional period menu should not compete with the initial rankings
  // for the same RPC connection. Direct period links still read immediately.
  const registry=useQuery({
    queryKey:[...publicTippingKey(scope),"registry"],
    enabled:Boolean(scope && (!allTime || !evidence.isPending)),retry:false,staleTime:30_000,refetchOnWindowFocus:false,
    queryFn:()=>withProfileDeadline(active=>readProtocolAdminRegistry(scope!,active),undefined,120_000),
  });
  const periods = registry.data?.data?.periods ?? [];
  const period = allTime ? null : periods.find(p => p.id === periodId) ?? null;
  const periodsLoading = Boolean(scope && registry.isPending);
  const registryError = registry.error ?? (!allTime && registry.data?.available === false
    ? new Error(registry.data.unavailableReason || "The reward period registry is unavailable.") : null);
  const missingPeriod = !allTime && !protocol.error && !registryError && registry.isSuccess && !period;
  const canCheckSettlement = Boolean(scope && period && !protocol.error && !registryError);
  const queryClient = useQueryClient();
  const ledgerKey = [...key, "settlements", periodId, period];
  const ledger = useQuery({
    queryKey: ledgerKey, enabled: canCheckSettlement,
    retry: false, staleTime: 30_000, refetchOnWindowFocus: false,
    queryFn: ({signal}) => withProfileDeadline(active => readPeriodPoolResults(scope!, period!, active), signal, 120_000),
  });
  const checkingSettlement = canCheckSettlement && (ledger.isPending || (!ledger.data && ledger.isFetching));
  const periodError = registryError ?? (canCheckSettlement ? ledger.error : null);
  const verified = canCheckSettlement && ledger.isSuccess ? ledger.data : null;
  const settlement = verified?.first ?? null;
  const finalPreview = settlement?.finalPreview;
  // A disabled query can still return cached rows. Only an explicit "unsettled"
  // response permits computing a period ranking from the live Points history.
  const livePeriod = canCheckSettlement && ledger.isSuccess && ledger.data === null && !ledger.isFetching;
  const allRows = useQuery({
    queryKey: [...key, "ranking", evidence.dataUpdatedAt, "all"], enabled: Boolean(scope && evidence.data),
    retry: false, staleTime: 60_000, queryFn: () => buildLeaderboardRows(evidence.data!, scope!.client, null),
  });
  const periodRows = useQuery({
    queryKey: [...key, "ranking", evidence.dataUpdatedAt, period], enabled: Boolean(livePeriod && evidence.data),
    retry: false, staleTime: 60_000, queryFn: () => buildLeaderboardRows(evidence.data!, scope!.client, period),
  });
  const liveRows = allTime ? allRows : livePeriod ? periodRows : null;
  const error = protocol.error ?? (liveRows ? evidence.error ?? liveRows.error : null);
  // A published ranking has its own verified snapshot. Resolving names must
  // not depend on scanning the entire mint history for all-time metrics.
  const people = useQuery({
    queryKey: [...publicTippingKey(scope), "people"],
    enabled: Boolean(scope && period && !evidence.data && (checkingSettlement || finalPreview)),
    retry: false, staleTime: 60_000, refetchOnWindowFocus: false,
    queryFn: ({signal}) => readPublicContributors(scope!, signal),
  });
  const finalRows = finalPreview?.ranking.map((r):LeaderboardRow => {
    const lock = ccc.Script.from(r.lockScript);
    const person = (evidence.data?.people ?? people.data)?.get(r.lockHash);
    return {
      // Only presentation fields come from the current public profile.
      name:person?.name ?? null, avatar:person?.avatar, lockHash:r.lockHash, lock, address:ccc.Address.fromScript(lock,scope!.client).toString(),
      userTypeId:r.userTypeId, userTypeHash:r.userTypeHash ?? undefined, telegram:r.telegram, submissions:[],
      snapshot:{...r,periodId:finalPreview.period.id},
      rank:r.rank, eligible:r.eligible, points:BigInt(r.points),
      campaignsJoined:r.campaignsJoined??0, questWins:r.approvedQuests,
    };
  });
  return {
    scope, period:finalPreview?.period??period, periods, registry:registry.data??null,
    rows:finalRows??liveRows?.data??null, allRows:allRows.data??null,
    evidence:evidence.data??null, settlement:settlement?.record??null, claimAllocations:settlement?.claims??[],
    poolResults:verified?.results??[],
    loading: !error && (protocol.loading || (!allTime && periodsLoading) || checkingSettlement ||
      Boolean(scope && liveRows && (evidence.isPending || liveRows.isPending))),
    periodsLoading, missingPeriod, finalRankingUnavailable: Boolean(settlement && !finalPreview),
    error, periodError,
    // A claim spends a single allocation. Recheck it without waiting for a
    // new all-time history scan or a protocol refresh.
    checkingClaim: canCheckSettlement && ledger.isFetching,
    // Keep an open receipt or subsequent review mounted. On navigation the
    // next observer must still re-read this period even within staleTime.
    markClaimStale: () => queryClient.invalidateQueries({queryKey: ledgerKey, exact: true, refetchType: "none"}),
    refreshClaim: ledger.refetch,
    refresh:async()=>{
      if (!scope || protocol.error) { await protocol.refresh(); return; }
      if (periodError || error) {
        // Retry failed reads only. A recovered registry enables the correct
        // ledger query even if the previous render had no selected period.
        await Promise.all([
          registryError && registry.refetch(),
          canCheckSettlement && ledger.error && ledger.refetch(),
          liveRows && evidence.error && evidence.refetch(),
          liveRows?.error && liveRows.refetch(),
        ]);
        return;
      }
      await protocol.refresh();
      await Promise.all([evidence.refetch(),registry.refetch(),...(period ? [ledger.refetch()] : [])]);
    },
  };
}
