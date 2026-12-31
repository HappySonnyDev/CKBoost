import {ccc} from "@ckb-ccc/connector-react";
import mixedTest from "@/config/reward-workflow-mixed-test.json";
import {taskPoolSources} from "./profile-task-history";
import {readCompletionClaims, type CompletionClaimAsset} from "./completion-claims";
import {assertRewardQaRuntime, REWARD_QA_PROTOCOL} from "./reward-qa-scope";
import {withProfileDeadline, type ProfileReadScope} from "./profile-model";

export type RewardPool = {
  asset: CompletionClaimAsset;
  amount: bigint;
  outPoint: ccc.OutPoint;
  recycler: ccc.Hex;
  poolCode?: ccc.Hex;
};
export type TaskReward = {
  hash: ccc.Hex;
  campaignId?: string;
  title: string;
  subtitle: string;
  pools: RewardPool[];
};
export type ClaimStep = {
  asset: CompletionClaimAsset;
  amount: bigint;
  pools: RewardPool[];
};

export function rewardLabel(asset: CompletionClaimAsset, amount: bigint) {
  if (asset === "ckb") return ccc.fixedPointToString(amount) + " tCKB";
  return amount.toLocaleString("en-US") + (asset === "points" ? (amount === 1n ? " point" : " points") : " QAUDT");
}

// Winner payouts are separate from task rewards and cannot join Claim all.
export async function readProfileMixedWinner(signer: ccc.Signer, scope: ProfileReadScope, userId: string, current: () => boolean) {
  // Profile discovery uses a separate client. The wallet verifies the QA deployment
  // in readWorkflowQaudt, and the actor must still match the frozen profile lock.
  const id = mixedTest.campaignTypeId;
  const client = signer.client;
  if (process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA !== "1" || scope.network !== "testnet" ||
      scope.protocolHash !== REWARD_QA_PROTOCOL || client.addressPrefix !== "ckt" || scope.client.addressPrefix !== "ckt" ||
      !scope.protocol.campaigns_approved.some(c => ccc.hexFrom(c) === id)) return null;
  return withProfileDeadline(async signal => {
    const active = () => !signal.aborted && current();
    const {readWorkflowQaudt, workflowQaudtAction} = await import("./reward-workflow-qaudt");
    if (!active()) return null;
    const data = await readWorkflowQaudt(signer, id, active, "points");
    if (!active() || signer.client !== client || !data.mixed || data.tokenKind !== "points" || !data.state.concluded ||
        !data.actor.eq(scope.walletLock) || data.actor.hash() !== scope.lockHash ||
        data.snapshot.campaignCell?.cellOutput.type?.hash() !== mixedTest.campaignTypeHash) return null;
    const winner = data.state.awards.find(a => a.user === userId && a.lock === ccc.hexFrom(scope.walletLock.toBytes()));
    if (!winner) return null;
    const receipt = workflowQaudtAction.read(id, scope.lockHash);
    const pending = receipt?.operation === "claim" && receipt.tokenKind === "points" &&
      receipt.actorLockHash === scope.lockHash && receipt.campaignTypeId === id;
    if (!pending && (!data.canClaim || winner.claimed || !data.escrow ||
        data.nativeClaimable !== winner.amounts[0] || data.claimable !== winner.amounts[1])) return null;
    return {id, title:data.snapshot.campaignData!.metadata.title, rank:winner.rank, pending,
      native:winner.amounts[0], points:winner.amounts[1]};
  }, undefined, 45_000);
}

// The pool contract accounts for one asset per lock group. Never mix groups
// or pick up rewards that appeared after the user chose which rows to claim.
export function claimSteps(rows: Pick<TaskReward, "pools">[]): ClaimStep[] {
  const groups = new Map<string, ClaimStep>();
  const steps: ClaimStep[] = [];
  const seen = new Set<string>();
  for (const {pools} of rows) for (const pool of pools) {
    const {asset, recycler, amount, outPoint} = pool;
    const id = outPoint.txHash + ":" + outPoint.index;
    if (seen.has(id) || amount <= 0n) throw Error("The available rewards changed. Refresh your rewards.");
    seen.add(id);
    const key = asset + ":" + recycler + ":" + (pool.poolCode ?? "");
    let step = groups.get(key);
    if (!step || step.pools.length === 16) {
      step = {asset, amount: 0n, pools: []};
      groups.set(key, step);
      steps.push(step);
    }
    step.amount += amount;
    step.pools.push(pool);
  }
  return steps;
}

async function identifySource(resolve: ReturnType<typeof taskPoolSources>, row: TaskReward, user: ccc.Hex) {
  const source = await resolve(row.pools,user);
  if (source) Object.assign(row, {campaignId:source.campaignId,title:source.campaignTitle,subtitle:source.questTitle});
}

export async function readTaskRewards(signer: ccc.Signer, scope: ProfileReadScope, userId: string | null, current: () => boolean) {
  assertRewardQaRuntime();
  if (scope.network !== "testnet" || scope.protocolHash !== REWARD_QA_PROTOCOL || signer.client.addressPrefix !== "ckt" ||
      scope.client.addressPrefix !== "ckt") throw Error("Connect to the independent QA Testnet to check your rewards.");
  return withProfileDeadline(async signal => {
    const active = () => !signal.aborted && current();
    const data = await readCompletionClaims(signer, active);
    if (!active() || data.actor.hash() !== scope.lockHash || !data.actor.eq(scope.walletLock) ||
        data.snapshot.signer !== signer || data.snapshot.client !== signer.client) {
      throw Error("The connected wallet changed. Refresh your profile.");
    }
    const rows = new Map<ccc.Hex, TaskReward>();
    for (const asset of ["ckb", "points", "qaudt"] as const) {
      const group = data[asset];
      if (group.claimantLockHash !== scope.lockHash) throw Error("The reward recipient changed.");
      for (const {cell, amount} of group.cells) {
        const {txHash: hash} = cell.outPoint;
        const row = rows.get(hash) ?? {hash, title: "Reward pool", subtitle: hash.slice(0, 10) + "…" + hash.slice(-8), pools: [] as RewardPool[]};
        row.pools.push({asset, amount, outPoint: cell.outPoint, recycler: cell.cellOutput.lock.args, poolCode: cell.cellOutput.lock.codeHash});
        rows.set(hash, row);
      }
    }
    const results = [...rows.values()];
    if (userId && /^0x[0-9a-f]{64}$/i.test(userId)) {
      const resolve = taskPoolSources(scope,hash => scope.client.getTransactionNoCache(hash),active);
      for (let i = 0; i < results.length && active(); i += 4) {
        await Promise.all(results.slice(i, i + 4).map(row => identifySource(resolve, row, ccc.hexFrom(userId))));
      }
    }
    return results;
  }, undefined, 45_000);
}
