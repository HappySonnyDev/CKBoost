import type { ccc } from "@ckb-ccc/connector-react";
import type { ProfileReadScope } from "./profile-model";
import { walletRequestCanceled } from "./submission-review-feedback";

// Only an explicit refusal of the signing request permits an immediate retry.
export function claimWalletDeclined(error: unknown) {
  return walletRequestCanceled(error) ||
    (error instanceof Error && /^(?:User rejected the signature|Wallet declined this request)\.?$/i.test(error.message));
}

export function leaderboardClaimReceiptKey(
  scope: Pick<ProfileReadScope, "network" | "protocolHash">, periodId: string, actor: ccc.Hex,
) {
  return `ckboost:leaderboard-claim:${scope.network}:${scope.protocolHash}:${periodId}:${actor}`;
}
