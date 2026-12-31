import type {ProfileReadScope} from "./profile-model";

type PublicScope = ProfileReadScope | null | undefined;

export const publicTippingKey = (scope: PublicScope) =>
  ["revamp-public-tipping", scope?.network, scope?.protocolHash, scope?.protocolCell?.outPoint?.txHash] as const;

export const publicLeaderboardKey = (scope: PublicScope) =>
  ["revamp-public-leaderboard", scope?.network, scope?.protocolHash,
    scope?.protocolCell.outPoint.txHash, scope?.protocolCell.outPoint.index.toString()] as const;

// A receipt, proposal and profile all observe the same wallet history.
// The proposal ID filters verified events, never the wallet scan itself.
export const personalTipHistoryKey = (scope: PublicScope, lockHash?: string) =>
  ["profile-personal-tips", scope?.network, scope?.protocolHash, lockHash,
    scope?.protocolCell?.outPoint?.txHash, scope?.protocolCell?.outPoint?.index?.toString()] as const;
