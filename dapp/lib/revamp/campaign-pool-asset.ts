import { ccc } from "@ckb-ccc/connector-react";
import type { CampaignAsset } from "./campaign-conclusion";
import { workflowTotals, type WorkflowState } from "./reward-workflow-codec";
import { readEmptyWorkflowTokenKind } from "./reward-workflow-qaudt";
import { workflowTokenScript, type WorkflowTokenKind } from "./reward-workflow-token";

type PoolAsset = { asset: CampaignAsset; index: number };

// A configured asset slot alone does not mean that asset has been funded.
// Retain the unit after the last claim, even when the remaining balance is zero.
export function getPoolAsset(state: WorkflowState): PoolAsset {
  const used = workflowTotals(state).flatMap((balance, i) =>
    balance > 0n || state.awards.some((award) => award.amounts[i] > 0n) ? [i] : []
  );
  if (used.length > 1) throw Error("This reward pool uses a combination of assets that cannot be published together.");
  const index = used[0] ?? 0;
  if (index === 0) return { asset: "native", index };
  for (const kind of ["qaudt", "points"] as const) {
    if (state.assets[index] === ccc.hexFrom(workflowTokenScript(kind).toBytes()))
      return { asset: kind === "points" ? "points" : "token", index };
  }
  throw Error("The funded asset is not supported by this QA reward pool.");
}

export async function readPoolAsset(
  state: WorkflowState,
  client: ccc.Client,
  pool: ccc.Cell,
  current: () => boolean
): Promise<PoolAsset> {
  const result = getPoolAsset(state);
  if (!state.concluded || workflowTotals(state).some((amount) => amount > 0n)) return result;
  // With no winners, the zero-balance escrow is the only evidence of a past deposit.
  const kind = await readEmptyWorkflowTokenKind(client, pool, current);
  if (!current()) throw Error("Refresh campaign access.");
  if (!kind) return result;
  const index = state.assets.indexOf(ccc.hexFrom(workflowTokenScript(kind).toBytes()));
  if (index < 1 || (index !== result.index && state.awards.some((a) => a.amounts.some((amount) => amount > 0n))))
    throw Error("The remaining escrow does not match the published rewards.");
  return { asset: kind === "points" ? "points" : "token", index };
}

export function tokenPage(page: "tokens" | "token-results" | "token-claims", kind: WorkflowTokenKind = "qaudt") {
  return "/" + page + (kind === "points" ? "?asset=points" : "");
}
