"use client";

import {useQuery} from "@tanstack/react-query";
import {withProfileDeadline, type ProfileReadScope} from "./profile-model";
import {readLeaderboardEvidence} from "./public-leaderboard-model";

// Share the leaderboard's verified evidence. A failed ranking scan must not
// block independently verified community payouts or personal transfers.
export function useProfileMintHistory(scope: ProfileReadScope | null, enabled: boolean) {
  return useQuery({
    queryKey: ["revamp-public-leaderboard", scope?.network, scope?.protocolHash,
      scope?.protocolCell.outPoint.txHash, scope?.protocolCell.outPoint.index.toString(), "history"],
    enabled: Boolean(scope && enabled), retry: false, staleTime: 60_000, refetchOnWindowFocus: false,
    queryFn: ({signal}) => withProfileDeadline(active => readLeaderboardEvidence(scope!, active), signal, 120_000),
  });
}
