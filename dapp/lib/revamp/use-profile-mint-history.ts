"use client";

import {publicLeaderboardKey, publicTippingKey} from "./public-read-keys";
import {useQuery} from "@tanstack/react-query";
import {withProfileDeadline, type ProfileReadScope} from "./profile-model";
import {readProfileMintEvidence, type LeaderboardEvidence, type PublicContributor} from "./public-leaderboard-model";

const freshness = 60_000;

// A ranking contains everything Activities needs. The reverse is not true:
// don't cache a partial result under the ranking key or scan every quest here.
export function useProfileMintHistory(scope: ProfileReadScope | null, enabled: boolean) {
  const root = publicLeaderboardKey(scope);
  return useQuery({
    queryKey: [...root, "mints"],
    enabled: Boolean(scope && enabled), retry: false, staleTime: freshness, refetchOnWindowFocus: false,
    queryFn: async ({client}) => {
      const ranking = client.getQueryCache().find<LeaderboardEvidence>({queryKey: [...root, "history"], exact: true});
      if (ranking && !ranking.state.isInvalidated) {
        if (ranking.state.status === "success" && ranking.state.dataUpdatedAt > Date.now() - freshness) {
          return {mints: ranking.state.data!.mints, people: ranking.state.data!.people};
        }
        if (ranking.state.fetchStatus === "fetching" && ranking.promise) {
          // A ranking may fail due to unavailable campaigns alone.
          const evidence = await ranking.promise.catch(() => null);
          if (evidence) return {mints: evidence.mints, people: evidence.people};
        }
      }
      const people = client.getQueryState<Map<string, PublicContributor>>([...publicTippingKey(scope), "people"]);
      const known = people?.status === "success" && !people.isInvalidated &&
        people.dataUpdatedAt > Date.now() - freshness ? people.data : undefined;
      return withProfileDeadline(active => readProfileMintEvidence(scope!, active, known), undefined, 120_000);
    },
  });
}
