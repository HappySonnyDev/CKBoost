import { ccc } from "@ckb-ccc/connector-react";
import { isMixedV2Campaign, sameWorkflowCell } from "./reward-workflow-code";
import { workflowTokenSlot } from "./reward-workflow-token";
import { workflowReserved } from "./reward-workflow-codec";
import {
  readWorkflowRefunds,
  readLatestWorkflowRefundReceipt,
  prepareWorkflowRefund,
  signWorkflowRefund,
  broadcastWorkflowRefund,
  checkWorkflowRefund,
} from "./reward-workflow-refunds";
import { readPoolAsset, tokenPage } from "./campaign-pool-asset";
import { readWorkflowQaudt, readWorkflowQaudtEscrow, prepareWorkflowQaudt, workflowQaudtAction } from "./reward-workflow-qaudt";

export type RefundRequest = { id: string; actor: string; signer: ccc.Signer; cell: ccc.Cell };
type Guard = () => boolean;

function saved({ id, actor }: RefundRequest) {
  return readLatestWorkflowRefundReceipt(id, actor as ccc.Hex) ?? workflowQaudtAction.read(id, actor as ccc.Hex);
}

export async function readBonusRefund(request: RefundRequest, current: Guard) {
  const { id, actor, signer, cell } = request;
  if (!current() || signer.client.addressPrefix !== "ckt") throw Error("Check your Testnet wallet.");
  const loaded = await readWorkflowRefunds(signer, id, current);
  const { snapshot, state, pool, isOwner, address } = loaded;
  const access = snapshot.capabilities;
  if (
    !current() ||
    snapshot.lockHash !== actor ||
    snapshot.campaignTypeId !== id ||
    !sameWorkflowCell(snapshot.campaignCell, cell) ||
    !access.isApproved ||
    !access.roles.owner ||
    !access.canEditCampaign ||
    access.status !== "completed" ||
    !isOwner
  )
    throw Error("Refresh campaign access.");
  // The deadline closes submissions. The organizer can still allocate the
  // funded pool until conclusion, so none of this balance is refundable yet.
  const locked = !state.concluded;
  if (locked && !state.quotas.some((q) => q.balances.some((n) => n > 0n))) return null;

  // readWorkflowRefunds verifies the pinned R142 pool and both awards. Every
  // remaining unit belongs to a winner, even after the Points escrow reaches zero.
  if (cell.cellOutput.type && isMixedV2Campaign(cell.cellOutput.type)) {
    if (locked) return null;
    const { index, token } = workflowTokenSlot(state, snapshot.protocolCell, "points", cell);
    const points = state.quotas[0].balances[index];
    const escrow = await readWorkflowQaudtEscrow(signer.client, pool, points, current, "points");
    if (
      !current() || loaded.unused !== 0n || points !== workflowReserved(state)[0][index] ||
      !escrow?.outPoint.eq({ txHash: pool.outPoint.txHash, index: 1 }) ||
      escrow.cellOutput.capacity !== ccc.CellOutput.from({ lock: pool.cellOutput.lock, type: token }, escrow.outputData).capacity
    )
      throw Error("The mixed winner pool or Points escrow changed. Refresh balances.");
    return null;
  }

  // Never combine the original campaign's funding cell and the winner pool.
  // The token reader additionally requires a verified escrow and no other asset.
  const { asset } = await readPoolAsset(state, signer.client, pool, current);
  const tokenKind = asset === "native" ? undefined : asset === "points" ? "points" as const : "qaudt" as const;
  const token = tokenKind && state.quotas.some((q) => q.balances.slice(1).some((n) => n > 0n))
    ? await readWorkflowQaudt(signer, id, current, tokenKind)
    : null;
  if (
    !current() ||
    (token &&
      (!sameWorkflowCell(token.pool, pool) ||
        token.snapshot.lockHash !== actor ||
        !sameWorkflowCell(token.snapshot.protocolCell, snapshot.protocolCell) ||
        !sameWorkflowCell(token.snapshot.campaignCell, cell)))
  )
    throw Error("The reward pool changed. Refresh balances.");
  const receipt = locked ? null : saved(request);
  const recovery = receipt
    ? "operation" in receipt ? tokenPage("tokens", receipt.tokenKind) : "/refunds"
    : tokenKind ? tokenPage("tokens", tokenKind) : "/refunds";
  return {
    pool,
    protocol: snapshot.protocolCell,
    address,
    token: !!tokenKind,
    tokenKind,
    unused: token?.unused ?? loaded.unused,
    reserved: token?.reserved ?? loaded.liability,
    locked,
    canReturn: !locked && (token?.canReclaim ?? loaded.canRefund),
    recovery: "/revamp/rewards/qa/" + id + recovery,
    receipt,
  };
}
export type BonusRefund = NonNullable<Awaited<ReturnType<typeof readBonusRefund>>>;

function checkNew(request: RefundRequest, current: Guard) {
  if (!current() || request.signer.client.addressPrefix !== "ckt" || saved(request))
    throw Error("Check your current wallet and saved transactions first.");
}
export async function prepareBonusRefund(request: RefundRequest, info: BonusRefund, current: Guard) {
  checkNew(request, current);
  if (info.locked || !info.canReturn || info.unused <= 0n) throw Error("No funds available.");
  const { id, actor, signer, cell } = request;
  const preview = info.token
    ? await prepareWorkflowQaudt(signer, id, "reclaim", 0, "0", current, info.tokenKind)
    : await prepareWorkflowRefund(signer, id, current);
  checkNew(request, current);
  if (
    preview.campaignTypeId !== id ||
    preview.actorLockHash !== actor ||
    !sameWorkflowCell(ccc.Cell.from(preview.campaign), cell) ||
    !sameWorkflowCell(ccc.Cell.from(preview.protocol), info.protocol) ||
    !sameWorkflowCell(ccc.Cell.from(preview.pool), info.pool) ||
    ("amountUnits" in preview
      ? preview.operation !== "reclaim" || preview.amountUnits !== info.unused.toString() ||
        (preview.tokenKind ?? "qaudt") !== info.tokenKind
      : preview.amountShannons !== info.unused.toString() || preview.address !== info.address)
  )
    throw Error("The campaign or refund changed. Refresh balances.");
  return preview;
}
export type BonusPreview = Awaited<ReturnType<typeof prepareBonusRefund>>;

export async function submitBonusRefund(request: RefundRequest, preview: BonusPreview, current: Guard,
  onStage?: (stage: "wallet" | "submitting") => void) {
  checkNew(request, current);
  const { id, signer, actor } = request;
  if (preview.actorLockHash !== actor || preview.campaignTypeId !== id) throw Error("Review this wallet again.");
  if ("operation" in preview) {
    if (preview.operation !== "reclaim") throw Error("This is not a refund.");
    const receipt = await workflowQaudtAction.sign(signer, preview, current, undefined, () => onStage?.("wallet"));
    onStage?.("submitting");
    return workflowQaudtAction.broadcast(signer, id, receipt.actorLockHash, current);
  }
  const receipt = await signWorkflowRefund(signer, preview, current, undefined, () => onStage?.("wallet"));
  onStage?.("submitting");
  return broadcastWorkflowRefund(signer, id, receipt.actorLockHash, receipt.sourceOutPoint, current);
}

export async function checkBonusRefund(request: RefundRequest, preview: BonusPreview, current: Guard) {
  const receipt = saved(request);
  if (!current() || !receipt || receipt.transactionHash !== preview.transactionHash)
    throw Error("Check the saved receipt for this wallet before continuing.");
  const { client } = request.signer;
  if (!("operation" in receipt)) return checkWorkflowRefund(client, receipt, current, localStorage);
  if (receipt.operation !== "reclaim") throw Error("Check the previous action.");
  const result = await workflowQaudtAction.confirmation(client, receipt, current);
  if (current() && result.status === "confirmed") await workflowQaudtAction.archiveConfirmed(client, receipt, current);
  return result;
}
