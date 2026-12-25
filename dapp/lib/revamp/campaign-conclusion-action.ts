import { ccc } from "@ckb-ccc/connector-react";
import { assertReviewComplete, type ReviewDataset } from "./use-submission-review";
import { readWorkflowFunding } from "./reward-workflow-funding";
import { sameWorkflowCell } from "./reward-workflow-code";
import mixedTest from "@/config/reward-workflow-mixed-test.json";
import { readWorkflowQaudtEscrow } from "./reward-workflow-qaudt";
import { readPoolAsset, tokenPage } from "./campaign-pool-asset";
import {
  readWorkflowConclusion,
  prepareWorkflowConclusion,
  signWorkflowConclusion,
  describeWorkflowConclusion,
  broadcastWorkflowConclusion,
  readWorkflowConclusionReceipt,
  checkWorkflowConclusion,
} from "./reward-workflow-conclusion";
import {
  prepareWorkflowQaudtResults,
  signWorkflowQaudtResults,
  broadcastWorkflowQaudtResults,
  readWorkflowQaudtResultsReceipt,
  checkWorkflowQaudtResults,
  describeWorkflowQaudtResults,
} from "./reward-workflow-qaudt-results";
import type { CampaignQuest, CampaignSummary } from "./campaign-conclusion";
export { getPoolAsset } from "./campaign-pool-asset";

type Guard = () => boolean;

function receiptFor(id: string, actor: ccc.Hex) {
  return readWorkflowConclusionReceipt(id, actor) ?? readWorkflowQaudtResultsReceipt(id, actor);
}
export async function readConclusionScope(data: ReviewDataset, current: Guard) {
  const { signer, campaignTypeId, context } = data;
  const { snapshot, state, pool, canPublish } = await readWorkflowFunding(signer, campaignTypeId, current);
  const permissions = snapshot.capabilities;
  if (
    !current() ||
    !permissions.isApproved ||
    !permissions.canEditCampaign ||
    permissions.status !== "completed" ||
    snapshot.lockHash !== context.lockHash ||
    !sameWorkflowCell(snapshot.campaignCell, context.campaignCell) ||
    !sameWorkflowCell(snapshot.protocolCell, context.protocolCell)
  )
    throw Error("Refresh submissions to check your access.");
  const saved = receiptFor(campaignTypeId, snapshot.lockHash as ccc.Hex);
  // Only this QA pool has a validated two-asset workflow. Keep the single-asset
  // guard for all other publishers and the separate reclaim path.
  const mixed = campaignTypeId === mixedTest.campaignTypeId;
  const { asset, index } = mixed
    ? { asset: "native" as const, index: 0 }
    : await readPoolAsset(state, signer.client, pool, current);
  if (mixed) {
    const escrow = await readWorkflowQaudtEscrow(signer.client, pool, state.quotas[0].balances[1], current, "points");
    if (!current() || !!escrow !== (state.revision >= 2n)) throw Error("Refresh the CKB and Points balances.");
  }
  const page = saved
    ? saved.schema === "ckboost-workflow-conclude-native-receipt/v1" ? "/results" : tokenPage("token-results", saved.tokenKind)
    : mixed ? tokenPage("token-results", "points")
    : asset === "native" ? "/results" : tokenPage("token-results", asset === "points" ? "points" : "qaudt");
  return {
    asset,
    index,
    ...(mixed ? {mixed: true} : {}),
    pool,
    canPublish: canPublish && !saved,
    concluded: state.concluded,
    href: "/revamp/rewards/qa/" + campaignTypeId + page,
    saved: saved?.transactionHash,
  };
}
export type ConclusionScope = Awaited<ReturnType<typeof readConclusionScope>>;

export async function readCampaignWinners(
  data: ReviewDataset,
  scope: ConclusionScope,
  current: Guard
): Promise<CampaignQuest[]> {
  const { candidates, state, snapshot, pool, canPublish } = await readWorkflowConclusion(
    data.signer,
    data.campaignTypeId,
    current
  );
  if (
    !current() ||
    !canPublish ||
    !sameWorkflowCell(pool, scope.pool) ||
    snapshot.lockHash !== data.context.lockHash ||
    !sameWorkflowCell(snapshot.campaignCell, data.context.campaignCell)
  )
    throw Error("The campaign or pool changed. Refresh submissions.");
  return snapshot.campaignData!.quests.flatMap((q) => {
    const id = Number(q.quest_id),
      quota = state.quotas.find((value) => value.quest === id);
    return quota
      ? [
          {
            id,
            title: q.metadata.title,
            funded: quota.balances[scope.index],
            ...(scope.mixed ? {
              fundedByAsset: { native: quota.balances[0], points: quota.balances[1], token: 0n },
              allowMainnetDeclaration: false,
            } : {}),
            candidates: candidates.filter((candidate) => candidate.quests.includes(id)),
          },
        ]
      : [];
  });
}

export async function prepareCampaignResults(
  data: ReviewDataset,
  scope: ConclusionScope,
  selection: CampaignSummary | null,
  current: Guard
) {
  if (!scope.canPublish || (selection && !selection.rows.length))
    throw Error("Select winners or explicitly conclude without winners.");
  const mixed = data.campaignTypeId === mixedTest.campaignTypeId;
  if (mixed !== !!scope.mixed || (mixed && (!selection || scope.asset !== "native" || scope.index !== 0)))
    throw Error("Review both CKB and Points in the current winner list.");
  if (selection) {
    for (const key of ["points", "native", "token", "mainnet"] as const) {
      if (selection.rows.some((row) => row.amounts[key] < 0n)) throw Error("Award amounts cannot be negative.");
      const total = selection.rows.reduce((sum, row) => sum + row.amounts[key], 0n);
      if (
        total !== selection.total[key] ||
        selection.groups.some(group => group.subtotal[key] !== group.rows.reduce((sum, row) => sum + row.amounts[key], 0n)) ||
        selection.groups.reduce((sum, group) => sum + group.subtotal[key], 0n) !== total
      ) throw Error("The award totals changed. Review the rewards again.");
      // The Mainnet amount is recorded on the winner, never funded by this pool.
      if (total > 0n && key !== scope.asset && key !== "mainnet" && !(mixed && key === "points"))
        throw Error("This pool cannot publish the selected bonus asset.");
    }
  }
  await assertReviewComplete(data, current);
  const { signer, campaignTypeId: id } = data;
  const mode = selection ? "winners" : "no-winners";
  const winners = selection?.rows ?? [];
  const points = mixed || scope.asset === "points";
  const result =
    scope.asset === "native" && !mixed
      ? await prepareWorkflowConclusion(
          signer,
          id,
          mode,
          winners.map((w) => ({
            quest: w.quest,
            rank: w.rank,
            user: w.candidate.user,
            amountShannons: w.amounts.native.toString(),
            mainnetCkbShannons: w.amounts.mainnet.toString(),
          })),
          current
        )
      : await prepareWorkflowQaudtResults(
          signer,
          id,
          mode,
          winners.map((w) => ({
            quest: w.quest,
            rank: w.rank,
            user: w.candidate.user,
            amountUnits: (points ? w.amounts.points : w.amounts.token).toString(),
            ...(mixed ? {nativeShannons: w.amounts.native.toString()} : {}),
            mainnetCkbShannons: w.amounts.mainnet.toString(),
          })),
          current,
          points ? "points" : "qaudt"
        );
  if (
    !current() ||
    result.actorLockHash !== data.context.lockHash ||
    (result.schema !== "ckboost-workflow-conclude-native-prepared/v1" &&
      ((result.tokenKind ?? "qaudt") !== (points ? "points" : "qaudt") ||
       result.reservedUnits !== (selection?.total[points ? "points" : "token"] ?? 0n).toString())) ||
    (mixed && result.schema === "ckboost-workflow-conclude-native-prepared/v1") ||
    !sameWorkflowCell(ccc.Cell.from(result.pool), scope.pool) ||
    !sameWorkflowCell(ccc.Cell.from(result.campaign), data.context.campaignCell) ||
    !sameWorkflowCell(ccc.Cell.from(result.protocol), data.context.protocolCell) ||
    receiptFor(id, result.actorLockHash)
  )
    throw Error("The results or transaction status changed. Refresh submissions.");
  // A fresh user cell must still point at the address reviewed in the picker.
  const recipients =
    result.schema === "ckboost-workflow-conclude-native-prepared/v1"
      ? describeWorkflowConclusion(result)
      : describeWorkflowQaudtResults(result);
  if (recipients.length !== winners.length) throw Error("The number of winners changed.");
  for (const w of winners) {
    const recipient = recipients.find(r => r.quest === w.quest && r.user === w.candidate.user);
    if (!recipient || recipient.address !== w.candidate.address)
      throw Error("A recipient changed wallets. Refresh submissions before concluding.");
    if (
      recipient.rank !== w.rank ||
      recipient.mainnetCkbShannons !== w.amounts.mainnet.toString() ||
      (mixed && (!("nativeShannons" in recipient) || recipient.nativeShannons !== w.amounts.native.toString())) ||
      ("amountUnits" in recipient ? recipient.amountUnits : recipient.amountShannons) !== w.amounts[points ? "points" : scope.asset].toString()
    )
      throw Error("The winner awards changed. Review the rewards again.");
  }
  return result;
}
export type CampaignPublication = Awaited<ReturnType<typeof prepareCampaignResults>>;

export async function publishCampaignResults(data: ReviewDataset, result: CampaignPublication, current: Guard,
  onStage?: (stage: "wallet" | "submitting") => void) {
  const { signer, campaignTypeId: id } = data;
  await assertReviewComplete(data, current);
  if (
    !current() ||
    id !== result.campaignTypeId ||
    result.actorLockHash !== data.context.lockHash ||
    receiptFor(id, result.actorLockHash)
  )
    throw Error("Refresh submissions and check existing results before signing.");
  if (result.schema === "ckboost-workflow-conclude-native-prepared/v1") {
    const signed = await signWorkflowConclusion(signer, result, current, undefined, () => onStage?.("wallet"));
    onStage?.("submitting");
    return broadcastWorkflowConclusion(signer, id, signed.actorLockHash, current);
  }
  const signed = await signWorkflowQaudtResults(signer, result, current, undefined, () => onStage?.("wallet"));
  onStage?.("submitting");
  return broadcastWorkflowQaudtResults(signer, id, signed.actorLockHash, current);
}
export async function confirmCampaignResults(data: ReviewDataset, result: CampaignPublication, current: Guard) {
  const receipt = receiptFor(data.campaignTypeId, result.actorLockHash);
  if (!current() || !receipt || receipt.transactionHash !== result.transactionHash)
    throw Error("The saved results differ from the review.");
  return receipt.schema === "ckboost-workflow-conclude-native-receipt/v1"
    ? checkWorkflowConclusion(data.signer.client, receipt, current)
    : checkWorkflowQaudtResults(data.signer.client, receipt, current);
}
