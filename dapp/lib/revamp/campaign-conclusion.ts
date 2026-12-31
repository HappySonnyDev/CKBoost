import type { ccc } from "@ckb-ccc/connector-react";
import { WORKFLOW_LIMITS } from "./reward-workflow-codec";

export type CampaignPrize = {
  points: string;
  asset: "native" | "mainnet" | "token" | "none";
  amount: string;
  extra?: { asset: "native" | "mainnet" | "token"; amount: string };
  /** Separate organizer declaration when both token slots are in use. */
  mainnetAmount?: string;
};
export type CampaignCandidate = { user: ccc.Hex; name: string; address: string };
export type CampaignQuest = {
  id: number;
  title: string;
  candidates: CampaignCandidate[];
  funded: bigint;
  /** Exact quest balances in shannons and whole units. Absent assets have a zero balance. */
  fundedByAsset?: Readonly<Record<CampaignAsset, bigint>>;
  allowMainnetDeclaration?: boolean;
};
export type CampaignWinners = {
  selected: ccc.Hex[];
  ranked: boolean;
  same: CampaignPrize;
  placements: CampaignPrize[];
};
export type CampaignAsset = "native" | "token" | "points";
export function newPrize(asset: CampaignAsset): CampaignPrize {
  return { points: "0", asset: asset === "points" ? "none" : asset, amount: "" };
}
export function newQuestWinners(asset: CampaignAsset): CampaignWinners {
  return { selected: [], ranked: false, same: newPrize(asset), placements: [] };
}

export function assignPlace(winners: CampaignWinners, position: number, user: ccc.Hex): CampaignWinners {
  const selected = winners.selected.slice();
  const previous = selected.indexOf(user);
  if (previous < 0 || !selected[position]) return winners;
  [selected[position], selected[previous]] = [selected[previous], selected[position]];
  return { ...winners, selected };
}

// Never use Number to total amounts entered as a decimal string.
export function prizeAmount(value: string, decimals = 8) {
  const match = /^(0|[1-9]\d{0,38})(?:\.(\d{1,8}))?$/.exec(value);
  if (!match || (!decimals && match[2]))
    throw Error(
      decimals ? "Use a CKB amount with up to 8 decimal places." : "Enter a whole number for Points or QAUDT."
    );
  const amount = BigInt(match[1] + (match[2] ?? "").padEnd(decimals, "0"));
  if (amount >= 1n << (decimals ? 64n : 128n)) throw Error("The amount exceeds the asset limit.");
  return amount;
}
export function displayPrize(amount: bigint, decimals = 8) {
  if (!decimals) return amount.toLocaleString("en-US");
  const unit = 10n ** BigInt(decimals);
  const fraction = (amount % unit).toString().padStart(decimals, "0").replace(/0+$/, "");
  return (amount / unit).toLocaleString("en-US") + (fraction ? "." + fraction : "");
}
export type AwardUnits = { native: bigint; mainnet: bigint; token: bigint; points: bigint };
const zero = (): AwardUnits => ({ native: 0n, mainnet: 0n, token: 0n, points: 0n });
function add(total: AwardUnits, value: AwardUnits) {
  total.native += value.native;
  total.mainnet += value.mainnet;
  total.token += value.token;
  total.points += value.points;
}
const fundedAssets = ["native", "token", "points"] as const;
const labels = { native: "tCKB", token: "QAUDT", points: "Points" };

// A mixed pool needs a complete snapshot. Never fall back to the primary balance for a missing slot.
function checkBudgets(quests: CampaignQuest[]) {
  const funds = zero();
  for (const { fundedByAsset: budget } of quests) {
    if (!budget || Object.keys(budget).length !== fundedAssets.length)
      throw Error("Provide the balance of each funded asset for every quest.");
    for (const key of fundedAssets) {
      const amount = budget[key];
      if (typeof amount !== "bigint" || amount < 0n) throw Error("Invalid " + labels[key] + " balance.");
      funds[key] += amount;
      if (funds[key] >= 1n << (key === "native" ? 64n : 128n))
        throw Error("The combined " + labels[key] + " balance exceeds the asset limit.");
    }
  }
}

export function summarizeWinners(quests: CampaignQuest[], selection: CampaignWinners[], asset: CampaignAsset) {
  if (selection.length !== quests.length) throw Error("Provide a winner selection for each quest.");
  if (new Set(quests.map((q) => q.id)).size !== quests.length) throw Error("Include each quest only once.");
  if (selection.reduce((count, item) => count + item.selected.length, 0) > WORKFLOW_LIMITS.awards)
    throw Error(`This pool supports up to ${WORKFLOW_LIMITS.awards} awards.`);
  const mixed = quests.some((q) => q.fundedByAsset !== undefined);
  if (mixed) checkBudgets(quests);
  const total = zero();
  const groups = quests.map((quest, i) => {
    const choice = selection[i],
      subtotal = zero();
    if (new Set(choice.selected).size !== choice.selected.length) throw Error("Choose each winner once per quest.");
    if (choice.ranked && choice.selected.length > 3)
      throw Error("Choose up to three placements, or use the same award for all winners.");
    const rows = choice.selected.map((user, index) => {
      const candidate = quest.candidates.find((c) => c.user === user);
      if (!candidate) throw Error("Choose an approved contributor for this quest.");
      const award = choice.ranked ? choice.placements[index] : choice.same;
      if (!award) throw Error("Choose an award for each placement.");
      const amounts = zero();
      amounts.points = prizeAmount(award.points || "0", 0);
      if (!mixed && asset === "points" && ((award.asset !== "none" && award.asset !== "mainnet") || award.extra))
        throw Error("This pool funds Points only. Organizer-paid CKB is a separate declaration.");
      if (award.extra && ((!mixed && choice.ranked) || award.asset === "none" || award.extra.asset === award.asset))
        throw Error("Select different assets for the two awards.");
      if (quest.allowMainnetDeclaration === false &&
          (award.asset === "mainnet" || award.extra?.asset === "mainnet" || award.mainnetAmount !== undefined))
        throw Error("This Testnet campaign only accepts funded awards.");
      for (const token of award.extra ? [award, award.extra] : [award]) {
        if (token.asset === "none") continue;
        if (token.asset !== "mainnet" && token.asset !== "native" && token.asset !== "token")
          throw Error("Unknown award asset.");
        if (!mixed && token.asset !== "mainnet" && token.asset !== asset)
          throw Error("Choose the funded asset for this pool.");
        amounts[token.asset] = prizeAmount(token.amount, token.asset === "token" ? 0 : 8);
      }
      if (award.mainnetAmount !== undefined) {
        if (!mixed) throw Error("The extra declaration field requires explicit asset balances.");
        if (award.asset === "mainnet" || award.extra?.asset === "mainnet") throw Error("Select different assets for the awards.");
        amounts.mainnet = prizeAmount(award.mainnetAmount);
      }
      if (!choice.ranked && !amounts.points && !amounts.native && !amounts.token && !amounts.mainnet)
        throw Error("Choose a positive bonus for unranked winners.");
      add(subtotal, amounts);
      return { quest: quest.id, candidate, rank: choice.ranked ? index + 1 : 0, amounts };
    });
    const budget = quest.fundedByAsset;
    if (budget) {
      for (const key of fundedAssets) {
        if (subtotal[key] > budget[key])
          throw Error("Quest " + (i + 1) + " exceeds its funded balance for " + labels[key] + ".");
      }
    } else if (subtotal[asset] > quest.funded) {
      throw Error("Quest " + (i + 1) + " exceeds its funded balance. Adjust the awards or fund this quest first.");
    }
    add(total, subtotal);
    if (mixed && total.mainnet >= 1n << 64n) throw Error("The organizer CKB declarations exceed the asset limit.");
    return { quest, rows, subtotal };
  });
  const rows = groups.flatMap((group) => group.rows);
  return { total, groups, rows };
}
export type CampaignSummary = ReturnType<typeof summarizeWinners>;
