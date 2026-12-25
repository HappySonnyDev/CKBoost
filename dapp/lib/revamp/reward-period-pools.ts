import type {AdminRewardPeriod, AdminRewardsAsset} from "./admin-rewards-model";

/** One Registry entry, one schedule and one ranking. Ledger v1 uses a unique
 * settlement key per asset. The first retains the original id and commits to
 * the entire configuration. Additional ids are reserved when registering it.
 * Never infer a relationship from the title, dates, ticker or id suffix. */
export function rewardPeriodPools(root: AdminRewardPeriod): AdminRewardPeriod[] {
  const {additionalPools, ...schedule} = root;
  if (additionalPools === undefined) return [root];
  if (!Array.isArray(additionalPools) || !additionalPools.length) throw new Error("Missing additional reward assets.");
  return [root, ...additionalPools.map(({asset, totalAmount, tiers}, i) => ({
    ...schedule, asset, totalAmount, tiers, id: root.id + "_asset" + (i + 2),
  }))];
}

export function findRewardPool(periods: readonly AdminRewardPeriod[], id: string) {
  for (const root of periods) {
    const period = rewardPeriodPools(root).find(pool => pool.id === id);
    if (period) return {root, period};
  }
}

export function periodAssetLabel(asset: AdminRewardsAsset, pools: readonly AdminRewardPeriod[]) {
  const repeated = pools.some(p => p.asset.id !== asset.id && p.asset.symbol === asset.symbol);
  if (!repeated) return asset.symbol;
  const code = asset.kind === "ckb" ? "native" : asset.id.slice(0,8) + "…" + asset.id.slice(-6);
  return asset.symbol + " · " + code;
}
