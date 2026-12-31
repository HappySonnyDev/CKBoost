import {registryCanonical} from "./admin-registry-model";
import type {AdminRewardPeriod} from "./admin-rewards-model";
import type {ProfileReadScope} from "./profile-model";
import {readPublicLeaderboardSettlement, type PublicLeaderboardSettlement} from "./leaderboard-claims";
import {rewardPeriodPools} from "./reward-period-pools";
import {rewardSettlementConfigDigest, type RewardSettlementPreview} from "./reward-settlement-model";

/** Ledger v1 commits one asset per append. Its first verified public witness
 * freezes the complete ranking for all other assets in this Registry entry. */
export function verifiedPoolPreview(pool: AdminRewardPeriod, settlement: PublicLeaderboardSettlement | null) {
  const preview=settlement?.finalPreview, record=settlement?.record;
  if (!preview || !record || !preview.coverage.rankAllWallets || record.periodId!==pool.id ||
      settlement.claims.length!==record.payouts.length ||
      record.configHash!==rewardSettlementConfigDigest(pool) || preview.configDigest!==record.configHash ||
      registryCanonical(preview.period)!==registryCanonical(pool) ||
      record.anchorHash!==preview.anchor.hash || record.anchorHeight!==BigInt(preview.anchor.number) ||
      record.anchorTimeMs!==BigInt(preview.anchor.timestampMs)) {
    throw new Error("The published standings do not match the configured reward asset and period.");
  }
  return preview;
}

export function assertSameStandings(first: RewardSettlementPreview, next: RewardSettlementPreview) {
  if (first.protocolHash!==next.protocolHash || first.registryTypeHash!==next.registryTypeHash ||
      registryCanonical(first.anchor)!==registryCanonical(next.anchor) ||
      registryCanonical(first.ranking)!==registryCanonical(next.ranking)) {
    throw new Error("Each asset must use the same frozen leaderboard and eligibility.");
  }
}

export async function publishedPeriodRanking(scope: ProfileReadScope, root: AdminRewardPeriod, signal?: AbortSignal) {
  const first=await readPublicLeaderboardSettlement(scope,root.id,signal);
  if (!first) throw new Error("Publish " + root.asset.symbol + " first to freeze the leaderboard for this period.");
  return verifiedPoolPreview(root,first);
}

export interface PeriodPoolResult {
  period: AdminRewardPeriod;
  settlement: PublicLeaderboardSettlement | null;
}

export async function readPeriodPoolResults(scope: ProfileReadScope, period: AdminRewardPeriod, signal?: AbortSignal) {
  const first=await readPublicLeaderboardSettlement(scope,period.id,signal);
  if (!first) return null;
  const results: PeriodPoolResult[]=[{period,settlement:first}];
  if (period.additionalPools || first.finalPreview?.period?.additionalPools) {
    const ranking=verifiedPoolPreview(period,first);
    for (const pool of rewardPeriodPools(period).slice(1)) {
      const settlement=await readPublicLeaderboardSettlement(scope,pool.id,signal);
      if (settlement) assertSameStandings(ranking,verifiedPoolPreview(pool,settlement));
      results.push({period:pool,settlement});
    }
  }
  return {first,results};
}
