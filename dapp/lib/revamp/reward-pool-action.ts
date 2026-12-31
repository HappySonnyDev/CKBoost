import { ccc } from "@ckb-ccc/connector-react";
import { verifyOriginalClaimPins } from "./completion-claim-code";
import { readCreationAuthorization } from "./creation-authorization";
import { assertJoyIdOwner, isJoyId } from "./qa-joyid";
import type { ManagedPool, PoolGuard, PoolReceipt, PoolScope, PoolStage, RecoveryMode, RecoveryPreview } from "./reward-pool-model";
import { readManagedCampaign, readManagedPools, readPoolSelection } from "./reward-pool-reader";
import { matchRecoveryBody, recoveryBody } from "./reward-pool-tx";
import { assertRewardQaRuntime, assertRewardQaScope, REWARD_QA_PROFILE, REWARD_QA_PROTOCOL } from "./reward-qa-scope";
import { sameWorkflowCell, workflowCellJson, workflowCheck as check, workflowCurrent as current } from "./reward-workflow-code";
import type { WorkflowDeploymentCell } from "./reward-workflow-deployment";
import { createWorkflowSignedAction } from "./reward-workflow-signed-action";

type Item = Pick<ManagedPool, "id" | "campaignId" | "campaignTitle" | "questId" | "questTitle" | "asset" | "claimed" | "total"> & {
  cell: WorkflowDeploymentCell;
};
type Draft = {
  // A single recovery may cover several campaigns in this QA Protocol.
  campaignTypeId: typeof REWARD_QA_PROTOCOL;
  actorLockHash: ccc.Hex;
  mode: RecoveryMode;
  items: Item[];
  funds: WorkflowDeploymentCell;
  protocol: WorkflowDeploymentCell;
  transactionHash: ccc.Hex;
  transactionHex: ccc.Hex;
};
type Signed = Draft & {
  schema: "ckboost-pool-recovery/v1";
  phase: "signed" | "broadcast-attempted";
  createdAt: number;
};
type Stage = (stage: PoolStage) => void;

const reviews = new WeakMap<RecoveryPreview, Draft>();
const hash = (value: string): value is ccc.Hex => /^0x[0-9a-f]{64}$/.test(value);
const key = (id: string, actor: ccc.Hex) => ["ckboost", "pool-recovery", "v1", REWARD_QA_PROFILE, id, actor].join(":");
const address = (actor: ccc.Script) => ccc.Address.from({ script: actor, prefix: "ckt" }).toString();

function assertClient(client: ccc.Client) {
  const runtime = assertRewardQaRuntime();
  check(client.addressPrefix === "ckt" && client.url.replace(/\/$/, "") === runtime.rpcUrl.replace(/\/$/, ""),
    "Use the configured independent QA Testnet client.");
}

function scopeKey(scope: PoolScope) {
  assertClient(scope.signer.client);
  check(hash(scope.actor) && (!scope.campaignId || hash(scope.campaignId)), "Invalid QA recycler or campaign.");
  return scope.actor;
}

function item(pool: ManagedPool): Item {
  const { id, campaignId, campaignTitle, questId, questTitle, claimed, total, asset } = pool;
  return { id, campaignId, campaignTitle, questId, questTitle, claimed, total, asset, cell: workflowCellJson(pool.cell) };
}

function selection(items: Item[], mode: RecoveryMode) {
  check(Array.isArray(items) && items.length > 0 && items.length <= 16 &&
    (mode === "all" || ((mode === "force" || mode === "recover") && items.length === 1)) &&
    new Set(items.map(i => i.id)).size === items.length, "Select up to 16 different claimed pools or one pool to recycle.");
  for (const i of items) {
    check(hash(i.campaignId) && Number.isSafeInteger(i.questId) && typeof i.campaignTitle === "string" &&
      typeof i.questTitle === "string" && Number.isSafeInteger(i.total) && i.total > 0 &&
      Number.isSafeInteger(i.claimed) && i.claimed >= 0 && i.claimed <= i.total &&
      (i.claimed < i.total) === (mode === "force"), "Unclaimed rewards require a separate force recycle confirmation.");
  }
}

function validate(value: Draft | Signed) {
  check(value.campaignTypeId === REWARD_QA_PROTOCOL && hash(value.actorLockHash) && hash(value.transactionHash) &&
    JSON.stringify(value).length < 390_000, "Invalid QA pool recovery receipt or size.");
  selection(value.items, value.mode);
  const pools = value.items.map(i => ccc.Cell.from(i.cell));
  const protocol = ccc.Cell.from(value.protocol);
  const body = recoveryBody(protocol, pools, ccc.Cell.from(value.funds), value.mode === "force");
  check(body.actor.hash() === value.actorLockHash && value.items.every((i, n) =>
    i.asset === body.amounts[n].asset && i.id === pools[n].outPoint.txHash + ":" + pools[n].outPoint.index),
    "The reviewed reward pool or recycler changed.");
  if ("phase" in value) check(Number.isSafeInteger(value.createdAt) && value.createdAt > 0, "Invalid recovery date.");
  const tx = matchRecoveryBody(body, value.transactionHex, value.transactionHash, "phase" in value);
  return { ...body, tx, protocol, returnedCkb: body.released - body.tokenStorage - body.fee };
}

function reviewRows(items: Item[], rows: ManagedPool[], mode: RecoveryMode) {
  selection(items, mode);
  return items.map(i => {
    const row = rows.find(pool => pool.id === i.id);
    check(row && row.concluded && JSON.stringify(item(row)) === JSON.stringify(i),
      "The selected pool changed, is outside this QA campaign, or the campaign has not concluded. Refresh to review it again.");
    return row;
  });
}

function matchPreview(value: Draft, preview: RecoveryPreview) {
  const body = validate(value);
  check(preview.mode === value.mode && preview.pools.length === value.items.length && preview.address === address(body.actor) &&
    preview.returnedCkb === body.returnedCkb && preview.fee === body.fee && preview.tokenStorage === body.tokenStorage,
    "The recovery review changed. Refresh before signing.");
  reviewRows(value.items, preview.pools, value.mode).forEach((row, i) => {
    check(row.remaining === body.amounts[i].remaining && row.storage === body.amounts[i].storage,
      "The recovery amounts changed. Refresh before signing.");
  });
}

async function checkBatches<T>(items: readonly T[], size: number, guard: PoolGuard, verify: (item: T) => Promise<void>) {
  for (let i = 0; i < items.length; i += size) {
    current(guard);
    await Promise.all(items.slice(i, i + size).map(verify));
  }
}

/** Only the initial preview has just read and verified each published result
 * in readPoolSelection. No lookup is shared with any signing or send guard. */
async function fresh(signer: ccc.Signer, value: Draft | Signed, guard: PoolGuard, reviewed?: ManagedPool[]) {
  current(guard);
  const client = signer.client;
  assertClient(client);
  const { tx, actor, inputs, pins, protocol, wallet, walletIndex } = validate(value);
  if ("phase" in value) await wallet.verify(tx, inputs, actor, walletIndex);
  if (isJoyId(actor)) await assertJoyIdOwner(signer);
  current(guard);
  if (reviewed) {
    reviewRows(value.items, reviewed, value.mode);
  } else {
    const ids = [...new Set(value.items.map(i => i.campaignId))];
    await checkBatches(ids, 2, guard, async id => {
      const state = await readManagedCampaign(client, protocol, id, guard);
      check(state.concluded, "Wait for the campaign to conclude before recovery.");
    });
  }
  // Each code proof already starts three RPCs. Run one proof alongside at
  // most two live inputs, including for large mixed-asset batches.
  const cells = [protocol, ...inputs];
  await Promise.all([
    checkBatches(pins, 1, guard, pin => verifyOriginalClaimPins(client, [pin], guard)),
    checkBatches(cells, 2, guard, async cell => {
      const live = await client.getCellLiveNoCache(cell.outPoint, true, true);
      check(sameWorkflowCell(live, cell), "The protocol, pool or wallet input changed or was spent. Refresh before recovery.");
    }),
  ]);
  current(guard);
  const [snapshot, known] = await Promise.all([
    readCreationAuthorization(signer, undefined, guard),
    client.getTransactionNoCache(value.transactionHash),
  ]);
  current(guard);
  assertRewardQaScope(snapshot);
  check(!known, "This recovery is already known to the node. Check status instead.");
  check(sameWorkflowCell(snapshot.protocolCell, protocol),
    "The protocol, pool or wallet input changed or was spent. Refresh before recovery.");
  check(snapshot.signer === signer && snapshot.client === client && snapshot.lockHash === value.actorLockHash &&
    (await signer.getRecommendedAddressObj()).script.eq(actor) && signer.client === client,
    "The recycler wallet changed. Nothing was submitted.");
  current(guard);
  return tx;
}

// A claimant can consume the pool while the wallet is open. An unknown
// transaction or missing cell alone must never release the duplicate guard.
// Only an exact rejection or a different canonical spend invalidates it.
class KeepReceipt extends Error {}

async function proveInvalidated(signer: ccc.Signer, signed: Signed, guard: PoolGuard) {
  const client = signer.client;
  assertClient(client);
  const result = await action.confirmation(client, signed, guard);
  if (result.status === "rejected") return;
  if (result.status !== "unknown") throw new KeepReceipt();
  const { inputs, protocol } = validate(signed);
  const cells = [...inputs, protocol];
  const live = await Promise.all(cells.map(cell => client.getCellLiveNoCache(cell.outPoint, false, false)));
  current(guard);
  const missing = cells.find((_, index) => !live[index]);
  if (!missing) throw new KeepReceipt();
  const history = await client.findTransactionsPaged({
    script: missing.cellOutput.lock, scriptType: "lock", scriptSearchMode: "exact", groupByTransaction: true,
  }, "desc", 64);
  const candidates = history.transactions.filter(record => record.txHash !== signed.transactionHash && record.cells.some(c => c.isInput));
  for (let offset = 0; offset < candidates.length; offset += 4) {
    current(guard);
    const batch = candidates.slice(offset, offset + 4);
    const spends = await Promise.all(batch.map(row => client.getTransactionNoCache(row.txHash)));
    const spend = spends.find((tx, i) => tx?.status === "committed" && tx.transaction.hash() === batch[i].txHash &&
      tx.transaction.inputs.some(input => input.previousOutput.eq(missing.outPoint)));
    if (!spend?.blockHash || spend.blockNumber == null) continue;
    const [header, tip, known] = await Promise.all([client.getHeaderByNumberNoCache(spend.blockNumber),
      client.getTipHeader(), client.getTransactionNoCache(signed.transactionHash)]);
    current(guard);
    if (header?.hash === spend.blockHash && tip.number >= spend.blockNumber + 5n && !known) return;
    break;
  }
  throw new KeepReceipt();
}

const action = createWorkflowSignedAction<Draft, Signed>({
  label: value => value.mode === "force" ? "Force recycle reward pool" : "Recover reward pool CKB",
  receiptSchema: "ckboost-pool-recovery/v1",
  key, validate, fresh,
  receipt: (draft, transactionHex) => ({
    ...draft, transactionHex, createdAt: Date.now(), schema: "ckboost-pool-recovery/v1", phase: "signed",
  }),
  proveInvalidated,
});

function summary(value: Signed, status?: PoolReceipt["status"]): PoolReceipt {
  const { fee, returnedCkb, tokenStorage, amounts } = validate(value);
  return {
    actor: value.actorLockHash, txHash: value.transactionHash, mode: value.mode,
    status: status ?? (value.phase === "signed" ? "signed" : "pending"),
    createdAt: value.createdAt, fee, returnedCkb, tokenStorage,
    pools: value.items.map(({ id, campaignId, campaignTitle, asset }, i) => ({
      id, campaignId, campaignTitle, asset, remaining: amounts[i].remaining, storage: amounts[i].storage,
    })),
  };
}

function inScope(scope: PoolScope, value: Signed) {
  return scope.actor === value.actorLockHash && (!scope.campaignId || value.items.some(item => item.campaignId === scope.campaignId));
}

function active(scope: PoolScope) {
  return action.read(REWARD_QA_PROTOCOL, scopeKey(scope));
}

/** Local, wallet-scoped history only. It never authorizes a new recovery. */
export function listRecoveries(scope: PoolScope): PoolReceipt[] {
  const actor = scopeKey(scope);
  const prefix = key(REWARD_QA_PROTOCOL, actor) + ":";
  const history: PoolReceipt[] = [];
  const saved = active(scope);
  if (saved && inScope(scope, saved)) history.push(summary(saved));
  for (let i = 0; i < localStorage.length; i++) {
    const name = localStorage.key(i);
    if (!name?.startsWith(prefix)) continue;
    const [kind, txHash] = name.slice(prefix.length).split(":");
    if (!["confirmed", "invalidated"].includes(kind) || !hash(txHash) || txHash === saved?.transactionHash) continue;
    const value = action.read(REWARD_QA_PROTOCOL, actor, { getItem: () => localStorage.getItem(name) });
    if (value && value.transactionHash === txHash && inScope(scope, value))
      history.push(summary(value, kind === "confirmed" ? "confirmed" : "rejected"));
  }
  return history.sort((a, b) => b.createdAt - a.createdAt);
}

export async function prepareRecovery(scope: PoolScope, selected: ManagedPool[], mode: RecoveryMode, guard: PoolGuard): Promise<RecoveryPreview> {
  current(guard);
  const { signer } = scope;
  const client = signer.client;
  const actorLockHash = scopeKey(scope);
  const items = selected.map(item);
  selection(items, mode);
  check(!active(scope), "Check the saved recovery in My profile before starting another.");
  const actor = (await signer.getRecommendedAddressObj()).script;
  check(actor.hash() === actorLockHash, "Reconnect the wallet recorded in this reward pool.");
  current(guard);
  const [{snapshot, pools: rows}, wallet] = await Promise.all([
    readPoolSelection(scope, guard, new Set(items.map(i => i.id))),
    client.findCellsPaged({ script: actor, scriptType: "lock", scriptSearchMode: "exact", withData: true,
      filter: { scriptLenRange: [0, 1], outputDataLenRange: [0, 1] } }, "desc", 32),
  ]);
  current(guard);
  assertRewardQaScope(snapshot);
  check(snapshot.signer === signer && snapshot.client === client && snapshot.lockHash === actorLockHash &&
    items.every(i => !scope.campaignId || scope.campaignId === i.campaignId), "Wallet or campaign changed.");
  const pools = reviewRows(items, rows, mode);
  const funds = wallet.cells.find(c => c.cellOutput.lock.eq(actor) && !c.cellOutput.type && c.outputData === "0x");
  check(funds, "This wallet needs one plain tCKB cell to prove control of the recycler lock.");
  const body = recoveryBody(snapshot.protocolCell, pools.map(p => p.cell), funds, mode === "force");
  const draft: Draft = {
    campaignTypeId: REWARD_QA_PROTOCOL, actorLockHash, mode, items, funds: workflowCellJson(funds),
    protocol: workflowCellJson(snapshot.protocolCell), transactionHash: body.tx.hash(), transactionHex: ccc.hexFrom(body.tx.toBytes()),
  };
  const preview = { mode, pools, address: address(actor), fee: body.fee, tokenStorage: body.tokenStorage,
    returnedCkb: body.released - body.tokenStorage - body.fee };
  matchPreview(draft, preview);
  await fresh(signer, draft, guard, pools);
  reviews.set(preview, draft);
  return preview;
}

async function broadcast(scope: PoolScope, saved: Signed, guard: PoolGuard, onStage: Stage) {
  current(guard);
  onStage("submitting");
  const result = await action.broadcast(scope.signer, REWARD_QA_PROTOCOL, saved.actorLockHash, guard);
  current(guard);
  onStage("confirming");
  return summary(result);
}

export async function submitRecovery(scope: PoolScope, preview: RecoveryPreview, guard: PoolGuard, onStage: Stage): Promise<PoolReceipt> {
  current(guard);
  const draft = reviews.get(preview);
  check(draft && scopeKey(scope) === draft.actorLockHash &&
    draft.items.every(i => !scope.campaignId || scope.campaignId === i.campaignId), "Review this recovery with the original wallet first.");
  matchPreview(draft, preview);
  reviews.delete(preview);
  const signed = await action.sign(scope.signer, draft, guard, undefined, () => {
    matchPreview(draft, preview);
    onStage("wallet");
  });
  return broadcast(scope, signed, guard, onStage);
}

function matchSaved(scope: PoolScope, receipt: PoolReceipt) {
  const saved = active(scope);
  check(saved && inScope(scope, saved) && saved.actorLockHash === receipt.actor &&
    saved.transactionHash === receipt.txHash, "This recovery receipt changed. Refresh the history.");
  return saved;
}

/** Explicit retry of an interrupted submission only. Never sign again or
 * attempt a second broadcast after an ambiguous RPC response. */
export async function resumeRecovery(scope: PoolScope, receipt: PoolReceipt, guard: PoolGuard, onStage: Stage): Promise<PoolReceipt> {
  current(guard);
  const saved = matchSaved(scope, receipt);
  check(saved.phase === "signed" && receipt.status === "signed", "Submission was already attempted. Check confirmation.");
  const rows = await readManagedPools({ actor: scope.actor, signer: scope.signer }, guard, false);
  reviewRows(saved.items, rows, saved.mode);
  return broadcast(scope, saved, guard, onStage);
}

export async function checkRecovery(scope: PoolScope, receipt: PoolReceipt, guard: PoolGuard): Promise<PoolReceipt> {
  current(guard);
  const saved = matchSaved(scope, receipt);
  const { tx, inputs, actor, wallet, walletIndex } = validate(saved);
  await wallet.verify(tx, inputs, actor, walletIndex);
  const client = scope.signer.client;
  const result = await action.confirmation(client, saved, guard);
  current(guard);
  if (result.status === "confirmed") {
    await action.archiveConfirmed(client, saved, guard);
    return summary(saved, "confirmed");
  }
  if (result.status === "rejected" || result.status === "unknown") {
    try {
      await action.archiveInvalidated(scope.signer, saved, guard);
      return summary(saved, "rejected");
    } catch (error) {
      if (!(error instanceof KeepReceipt)) throw error;
    }
  }
  return summary(saved, result.status === "pending" ? "pending" : undefined);
}
