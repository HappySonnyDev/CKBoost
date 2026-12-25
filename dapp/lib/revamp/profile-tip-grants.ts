import {ccc} from "@ckb-ccc/connector-react";
import {TippingData} from "ssri-ckboost/types";
import type {AdminTippingRecord} from "./admin-overview-model";
import {
  adminTipId, assertTippingProtocolScope, readProtocolTipTransactionInputs, tipRewards,
  type AdminTipReward,
} from "./admin-tipping-model";
import {coalesceDiscoveryRead, DISCOVERY_CONCURRENCY, discoveryAbortError, runDiscoveryRequest} from "./discovery-loader";
import {withProfileDeadline, type ProfileReadScope} from "./profile-model";

export type ProfileTipGrant = {
  transactionHash: string;
  at: number;
  title: string;
  rewards: readonly AdminTipReward[];
};

// Only the last approval pays the recipient. Prove that transition without
// replaying the proposal's history or applying today's approval thresholds.
function provesGrant(record: AdminTippingRecord, inputs: readonly ccc.Cell[]) {
  const {cell, data} = record;
  const previous = inputs.filter(input => input.cellOutput.type?.eq(cell.cellOutput.type!));
  const supporters = data.supporter_lock_hashes;
  if (previous.length !== 1 || !previous[0].cellOutput.lock.eq(cell.cellOutput.lock) ||
      !supporters.length || !data.granted_at) return false;
  return previous[0].outputData === ccc.hexFrom(TippingData.encode({
    ...data, status: supporters.length === 1 ? "created" : "approved",
    supporter_lock_hashes: supporters.slice(0, -1), granted_at: 0n,
  }));
}

function provesPayment(scope: ProfileReadScope, tx: ccc.Transaction, inputs: readonly ccc.Cell[], rewards: readonly AdminTipReward[]) {
  const pool = ccc.Script.from({
    codeHash: ccc.hexFrom(scope.protocol.protocol_config.script_code_hashes.ckb_boost_funding_lock_code_hash),
    hashType: "type", args: scope.protocolHash,
  });
  const cells = [
    ...inputs.map(({cellOutput, outputData}) => ({output: cellOutput, data: outputData, sign: -1n})),
    ...tx.outputs.map((output, i) => ({output, data: tx.outputsData[i], sign: 1n})),
  ];
  // Emptying a UDT cell can return its storage to the pool as plain CKB.
  // Count all pool capacity together, but only plain CKB at the recipient.
  const native = rewards.find(reward => reward.asset.kind === "ckb")?.amount ?? 0n;
  let poolSpent = 0n, received = 0n;
  for (const {output, data, sign} of cells) {
    if (output.lock.eq(pool)) poolSpent -= sign * output.capacity;
    if (output.lock.eq(scope.walletLock) && !output.type && data === "0x") received += sign * output.capacity;
  }
  if (poolSpent !== native || (native > 0n && received < native)) return false;
  return rewards.every(({asset, amount}) => {
    if (asset.kind === "ckb") return true;
    let paid = 0n, spent = 0n, minted = 0n;
    for (const {output, data, sign} of cells) {
      if (!output.type?.eq(asset.typeScript!)) continue;
      const bytes = ccc.bytesFrom(data);
      if (bytes.length !== 16) return false;
      const delta = sign * ccc.numLeFromBytes(bytes);
      if (output.lock.eq(scope.walletLock)) paid += delta;
      if (output.lock.eq(pool)) spent -= delta;
      minted += delta;
    }
    return paid === amount && (asset.kind === "points"
      ? minted === amount && spent === 0n
      : minted === 0n && spent === amount);
  });
}

async function readGrant(scope: ProfileReadScope, record: AdminTippingRecord, signal?: AbortSignal): Promise<ProfileTipGrant> {
  const {cell, data} = record, {client} = scope;
  const {txHash, index} = cell.outPoint;
  const rewards = tipRewards(scope, data.rewards);
  if (ccc.hexFrom(TippingData.encode(data)) !== cell.outputData || rewards.some(r => r.amount <= 0n) ||
      new Set(rewards.map(r => r.asset.id)).size !== rewards.length) throw new Error("Invalid tip reward record.");
  const read = <T>(key: string, fetch: () => Promise<T>) =>
    withProfileDeadline(() => coalesceDiscoveryRead(client, key, () => runDiscoveryRequest(client, fetch)), signal);
  const result = await read(`admin-tip-parent:${txHash}`, () => client.getTransaction(txHash));
  if (!result || result.status !== "committed" || result.blockNumber == null || !result.blockHash ||
      result.transaction.hash() !== txHash || !result.transaction.outputs[Number(index)]?.eq(cell.cellOutput) ||
      result.transaction.outputsData[Number(index)] !== cell.outputData) throw new Error("Unconfirmed tip grant.");
  const {transaction, blockNumber, blockHash} = result;
  const [header, inputs] = await Promise.all([
    read(`profile-header:${blockNumber}`, () => client.getHeaderByNumber(blockNumber)),
    readProtocolTipTransactionInputs(scope, transaction, signal),
  ]);
  const at = Number(header?.timestamp);
  if (!header || header.number !== blockNumber || header.hash !== blockHash ||
      !Number.isSafeInteger(at) || at <= 0 || at > 8_640_000_000_000_000 ||
      !provesGrant(record, inputs) || !provesPayment(scope, transaction, inputs, rewards))
    throw new Error("The recorded tip payment could not be verified.");
  return {transactionHash: txHash, at, title: data.metadata.contribution_title, rewards};
}

export async function readProfileTipGrants(
  scope: ProfileReadScope, records: readonly AdminTippingRecord[], signal?: AbortSignal,
  {includePointsOnly = false}: {includePointsOnly?: boolean} = {},
): Promise<{grants: ProfileTipGrant[]; incomplete: boolean}> {
  assertTippingProtocolScope(scope);
  if (signal?.aborted) throw discoveryAbortError();
  const candidates = new Map<string, AdminTippingRecord>();
  for (const record of records) {
    const {data, cell} = record;
    if (data.status !== "granted" || ccc.hexFrom(data.target_lock_hash) !== scope.lockHash ||
        (!data.rewards.ckb_amount && !data.rewards.udt_assets.length && !(includePointsOnly && data.rewards.points_amount)) ||
        adminTipId(scope, cell) !== record.id) continue;
    candidates.set(cell.outPoint.txHash, record);
  }
  const pending = candidates.values(), grants: ProfileTipGrant[] = [];
  let failure: Error | undefined;
  async function worker() {
    for (const record of pending) {
      if (signal?.aborted) throw discoveryAbortError();
      try { grants.push(await readGrant(scope, record, signal)); }
      catch (error) {
        if (signal?.aborted) throw discoveryAbortError();
        // A missing historical parent must not discard other verified payouts.
        failure = error instanceof Error ? error : new Error("Tip payment history is unavailable.");
      }
    }
  }
  await Promise.all(Array.from({length: Math.min(DISCOVERY_CONCURRENCY, candidates.size)}, worker));
  if (signal?.aborted) throw discoveryAbortError();
  if (!grants.length && failure) throw failure;
  grants.sort((a, b) => b.at - a.at || a.transactionHash.localeCompare(b.transactionHash));
  return {grants, incomplete: Boolean(failure)};
}
