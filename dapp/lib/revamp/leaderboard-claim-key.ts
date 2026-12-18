import type { ccc } from "@ckb-ccc/connector-react";
import type { ProfileReadScope } from "./profile-model";

export function leaderboardClaimReceiptKey(
  scope: Pick<ProfileReadScope, "network" | "protocolHash">, periodId: string, actor: ccc.Hex,
) {
  return `ckboost:leaderboard-claim:${scope.network}:${scope.protocolHash}:${periodId}:${actor}`;
}
