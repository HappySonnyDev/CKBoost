import { CREATION_CKB, CREATION_TOKEN_MAX, creationRewardUnits, formatCreationReward } from "./creation-rewards";

export type DepositAmounts = {native: bigint; token: bigint};
export type ApprovalFundingPlan = {
  pendingCount: number;
  selectedCount: number;
  available: DepositAmounts;
  required: DepositAmounts;
  pending: DepositAmounts;
  minimum: DepositAmounts;
  suggested: DepositAmounts;
  cellMinimum: bigint;
};

export function plainCkb(value: bigint) {
  return formatCreationReward(value, 8).replaceAll(",", "");
}

export function rewardDepositHref(id: string, amounts: DepositAmounts) {
  const params = new URLSearchParams();
  if (amounts.native) params.set("native", plainCkb(amounts.native));
  if (amounts.token) params.set("token", amounts.token.toString());
  const query = params.toString();
  return `/revamp/campaign/${id}/funding${query ? "?" + query : ""}`;
}

export function planApprovalFunding(
  unit: DepositAmounts, available: DepositAmounts, cellMinimum: bigint, selectedCount: number, pendingCount: number,
): ApprovalFundingPlan {
  if (!Number.isSafeInteger(selectedCount) || !Number.isSafeInteger(pendingCount) || selectedCount < 1 ||
      pendingCount < selectedCount || pendingCount > 0xffffffff || cellMinimum <= 0n ||
      [unit.native, unit.token, available.native, available.token].some(n => n < 0n)) {
    throw Error("Invalid campaign approval funding request.");
  }
  function cost(count: number) {
    const native = unit.native * BigInt(count), token = unit.token * BigInt(count);
    if (native > CREATION_CKB.max || token > CREATION_TOKEN_MAX) throw Error("The rewards exceed their asset limits.");
    return {native, token};
  }
  const required = cost(selectedCount), pending = cost(pendingCount);
  // A new deposit and each non-empty change cell must cover its occupied capacity.
  // Check full-queue change first, then the (larger) change after this selection.
  function depositFor(target: DepositAmounts) {
    let native = target.native > available.native ? target.native - available.native : 0n;
    if (native && native < cellMinimum) native = cellMinimum;
    const change = available.native + native - target.native;
    if (target.native && change > 0n && change < cellMinimum) {
      native = native ? native + cellMinimum - change : cellMinimum;
    }
    const selectedChange = available.native + native - required.native;
    if (required.native && selectedChange > 0n && selectedChange < cellMinimum) {
      // The full queue would spend the deposit exactly. Adding only the difference
      // here would leave a change cell below capacity after the rest are approved.
      native += cellMinimum;
    }
    const token = target.token > available.token ? target.token - available.token : 0n;
    return {native, token};
  }
  const minimum = depositFor(required);
  const suggested = depositFor(pending);
  return {pendingCount, selectedCount, available, required, pending, minimum, suggested, cellMinimum};
}

export function reviewDepositAmounts(plan: ApprovalFundingPlan, nativeText: string, tokenText: string) {
  const native = !nativeText || nativeText === "0" ? 0n : creationRewardUnits(nativeText, CREATION_CKB);
  const token = !tokenText || tokenText === "0" ? 0n :
    creationRewardUnits(tokenText, {id:"QAUDT", symbol:"QAUDT", decimals:0, max:CREATION_TOKEN_MAX});
  if (native < plan.minimum.native || token < plan.minimum.token) {
    throw Error("Top-up must cover the selected submissions.");
  }
  const remaining = {
    native: plan.available.native + native - plan.required.native,
    token: plan.available.token + token - plan.required.token,
  };
  if ((native > 0n && native < plan.cellMinimum) ||
      (plan.required.native > 0n && remaining.native > 0n && remaining.native < plan.cellMinimum)) {
    throw Error(`The tCKB deposit and any change must each be zero or at least ${plainCkb(plan.cellMinimum)} tCKB.`);
  }
  return {deposit: {native, token}, remaining};
}
