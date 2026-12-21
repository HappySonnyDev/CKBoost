import {
  assignPlace,
  displayPrize,
  newQuestWinners,
  prizeAmount,
  summarizeWinners,
  type CampaignPrize,
  type CampaignQuest,
} from "../campaign-conclusion";

const quest: CampaignQuest = {
  id: 3,
  title: "First",
  funded: 100_000_000n,
  candidates: [
    { user: "0x11", address: "ckt1a", name: "A" },
    { user: "0x22", address: "ckt1b", name: "B" },
  ],
};
const selection = () => ({ ...newQuestWinners("native"), selected: quest.candidates.map((c) => c.user) });

test("points-only rewards use the quest balance, with no implicit token or conversion", () => {
  const choice = { ...newQuestWinners("points"), selected: selection().selected };
  const summarize = (funded: bigint) => summarizeWinners([{ ...quest, funded }], [choice], "points");
  expect(() => summarize(800n)).toThrow("positive bonus");
  choice.same.points = "400";
  expect(summarize(800n).total).toEqual({ points: 800n, native: 0n, mainnet: 0n, token: 0n });
  expect(() => summarize(799n)).toThrow("funded balance");
  choice.same.points = "0.5";
  expect(() => summarize(800n)).toThrow("whole");
  choice.same = { asset: "none", amount: "", points: "1", extra: { asset: "token", amount: "1" } };
  expect(() => summarize(800n)).toThrow("Points only");
  choice.same = { asset: "native", amount: "1", points: "2" };
  expect(() => summarize(800n)).toThrow("Points only");
  choice.ranked = true;
  choice.placements = ["6", "2"].map((points) => ({ asset: "none", points, amount: "" }));
  expect(summarize(8n).rows.map((r) => [r.rank, r.amounts.points])).toEqual([[1, 6n], [2, 2n]]);
  expect(() => summarize(7n)).toThrow("funded balance");
});

test("Points with organizer declarations keep liabilities in Points and declarations in exact shannons", () => {
  const choice = { ...newQuestWinners("points"), selected: selection().selected };
  const summarize = (funded: bigint) => summarizeWinners([{ ...quest, funded }], [choice], "points");
  choice.same = { asset: "mainnet", amount: "1.20000001", points: "2" };
  expect(summarize(4n).total).toEqual({ points: 4n, mainnet: 240000002n, native: 0n, token: 0n });
  expect(() => summarize(3n)).toThrow("funded balance");
  choice.ranked = true;
  choice.placements = [choice.same, { asset: "none", amount: "", points: "3" }];
  const ranked = summarize(5n);
  expect(ranked.rows.map(row => [row.rank, row.amounts.points, row.amounts.mainnet])).toEqual([
    [1, 2n, 120000001n], [2, 3n, 0n],
  ]);
  choice.placements[0].amount = "0.000000001";
  expect(() => summarize(5n)).toThrow("decimal");
  choice.placements[0] = { asset: "token", amount: "1", points: "2" };
  expect(() => summarize(5n)).toThrow("Points only");
});

test("uses exact units for same award, empty quests and external amounts", () => {
  const choice = selection();
  choice.same.amount = "0.49999999";
  const summary = summarizeWinners([quest, { ...quest, id: 5 }], [choice, newQuestWinners("native")], "native");
  expect(summary.total.native).toEqual(99_999_998n);
  expect(summary.groups[1].rows).toEqual([]);
  expect(summary.rows.map((r) => r.rank)).toEqual([0, 0]);
  choice.same.amount = "0.50000001";
  expect(() => summarizeWinners([quest], [choice], "native")).toThrow("funded balance");
  choice.same = { asset: "mainnet", amount: "4.01", points: "15" };
  expect(summarizeWinners([quest], [choice], "native").total).toEqual({
    native: 0n,
    token: 0n,
    mainnet: 802000000n,
    points: 30n,
  });
  expect(displayPrize(802000000n)).toBe("8.02");
});

test("rank reassignment swaps the winners and keeps the amount at its place", () => {
  const choice = selection();
  choice.ranked = true;
  choice.placements = [
    { asset: "token", amount: "99999999", points: "0" },
    { asset: "none", amount: "", points: "0" },
  ];
  const changed = assignPlace(choice, 0, "0x22");
  const result = summarizeWinners([quest], [changed], "token");
  expect(result.rows.map((w) => [w.rank, w.candidate.user, w.amounts.token])).toEqual([
    [1, "0x22", 99999999n],
    [2, "0x11", 0n],
  ]);
  expect(choice.selected).toEqual(["0x11", "0x22"]);
  expect(assignPlace(choice, 1, "0x33")).toBe(choice);
  expect(() => summarizeWinners([quest], [choice], "native")).toThrow("funded asset");
});

test("rejects fractional tokens, overflows, and unapproved or duplicate recipients", () => {
  expect(() => prizeAmount("1.2", 0)).toThrow("whole");
  expect(() => prizeAmount("0.000000001")).toThrow("decimal");
  expect(() => prizeAmount("184467440737.09551616")).toThrow("limit");
  expect(prizeAmount("184467440737.09551615")).toBe((1n << 64n) - 1n);
  const choice = selection();
  choice.same.amount = "0.2";
  expect(() => summarizeWinners([quest], [{ ...choice, selected: ["0x11", "0x11"] }], "native")).toThrow("once");
  expect(() => summarizeWinners([quest], [{ ...choice, selected: ["0x33"] }], "native")).toThrow("approved");
  expect(() =>
    summarizeWinners([quest], [{ ...choice, ranked: true, selected: ["0x11", "0x22", "0x33", "0x44"] }], "native")
  ).toThrow("three");
});

test("requires exactly one selection per quest in a single-asset pool too", () => {
  const blank = newQuestWinners("points");
  expect(() => summarizeWinners([quest], [], "points")).toThrow("selection");
  expect(() => summarizeWinners([quest], [blank, blank], "points")).toThrow("selection");
  expect(() => summarizeWinners([quest, quest], [blank, blank], "points")).toThrow("once");
});

test("counts each eligible user per quest and rejects the 65th award before editing prizes", () => {
  const candidates = Array.from({ length: 33 }, (_, i) => ({
    user: `0x${(i + 1).toString(16).padStart(2, "0")}` as const,
    name: String(i),
    address: "ckt1wallet" + i,
  }));
  const quests = [1, 2].map((id) => ({ id, title: "Task", funded: 33n, candidates }));
  const choices = quests.map(() => ({
    ...newQuestWinners("points"),
    same: { asset: "none" as const, amount: "", points: "1" },
    selected: candidates.slice(0, 32).map((c) => c.user),
  }));
  expect(summarizeWinners(quests, choices, "points").total.points).toBe(64n);
  choices[1].selected.push(candidates[32].user);
  choices[0].same.points = "";
  expect(() => summarizeWinners(quests, choices, "points")).toThrow("up to 64 awards");
});

describe("explicit per-asset quest balances", () => {
  const budget = { native: 200_000_000n, points: 1n, token: 0n };
  const mixed = { ...quest, funded: 0n, fundedByAsset: budget };
  const first: CampaignPrize = { asset: "native", amount: "1", points: "1" };
  const second: CampaignPrize = { asset: "native", amount: "1", points: "0" };
  const ranked = { ...selection(), ranked: true, placements: [first, second] };

  test("ranks one winner with 1 Point and 1 tCKB and one with only 1 tCKB", () => {
    const result = summarizeWinners([mixed], [ranked], "points");
    expect(result.rows.map(({ candidate, rank, amounts }) => [candidate.user, rank, amounts.points, amounts.native]))
      .toEqual([["0x11", 1, 1n, 100_000_000n], ["0x22", 2, 0n, 100_000_000n]]);
    expect(result.total).toEqual({ ...budget, mainnet: 0n });
    expect(result.groups[0].subtotal).toEqual(result.total);
    expect(summarizeWinners([mixed], [assignPlace(ranked, 0, "0x22")], "native").rows[0].amounts.points).toBe(1n);
  });

  test.each([true, false])("preserves three funded assets and a separate CKB declaration, ranked=%s", (byRank) => {
    const prize: CampaignPrize = {
      ...first, amount: "0.99999999", extra: { asset: "token", amount: "9007199254740993" }, mainnetAmount: "2.00000001",
    };
    const funds = { native: 199_999_998n, points: 2n, token: 18_014_398_509_481_986n };
    const choice = { ...selection(), ranked: byRank, same: prize, placements: [prize, prize] };
    const result = summarizeWinners([{ ...mixed, fundedByAsset: funds }], [choice], "native");
    expect(result.rows.map((r) => r.rank)).toEqual(byRank ? [1, 2] : [0, 0]);
    expect(result.total).toEqual({ ...funds, mainnet: 400_000_002n });
    expect(result.rows[1].amounts.token).toBe(9_007_199_254_740_993n);
  });

  test.each(["native", "token", "points"] as const)("cannot borrow %s from another quest, asset or declaration", (key) => {
    const funds = { native: 200_000_000n, points: 2n, token: 6n };
    const same: CampaignPrize = { ...first, extra: { asset: "token", amount: "3" }, mainnetAmount: "100" };
    const short = { ...mixed, funded: 1_000_000_000n, fundedByAsset: { ...funds, [key]: funds[key] - 1n } };
    const other = { ...quest, id: 8, fundedByAsset: funds };
    expect(() => summarizeWinners([other, short], [newQuestWinners("points"), { ...selection(), same }], "native"))
      .toThrow("Quest 2 exceeds its funded balance");
  });

  test("a declaration does not use native quota, even with no funded bonuses", () => {
    const same: CampaignPrize = { points: "0", asset: "mainnet", amount: "100" };
    const result = summarizeWinners([mixed], [{ ...selection(), same }], "token");
    expect(result.total).toEqual({ native: 0n, token: 0n, points: 0n, mainnet: 20_000_000_000n });
    expect(() => summarizeWinners([mixed], [{ ...selection(), same: { ...same, amount: "0" } }], "native"))
      .toThrow("positive bonus");
  });

  test("rejects duplicate assets, duplicate declarations and malformed decimal quantities", () => {
    const check = (same: CampaignPrize) => () => summarizeWinners([mixed], [{ ...selection(), same }], "native");
    expect(check({ ...second, extra: { asset: "native", amount: "1" } })).toThrow("different assets");
    expect(check({ ...second, extra: { asset: "mainnet", amount: "1" }, mainnetAmount: "1" })).toThrow("different assets");
    expect(check({ ...second, asset: "mainnet", mainnetAmount: "2" })).toThrow("different assets");
    expect(check({ ...second, mainnetAmount: "0.000000001" })).toThrow("decimal");
    expect(check({ ...second, extra: { asset: "token", amount: "0.1" } })).toThrow("whole");
    expect(check({ ...second, points: "1.1" })).toThrow("whole");
  });

  test("rejects duplicate quests and missing or invalid explicit balances before allocating", () => {
    const blank = newQuestWinners("points");
    expect(() => summarizeWinners([mixed, mixed], [blank, blank], "native")).toThrow("once");
    expect(() => summarizeWinners([mixed, { ...quest, id: 8 }], [blank, blank], "native")).toThrow("balance");
    expect(() => summarizeWinners([{ ...mixed, fundedByAsset: { ...budget, points: -1n } }], [blank], "native"))
      .toThrow("balance");
    expect(() => summarizeWinners([mixed], [], "native")).toThrow("selection");
  });

  test.each(["points", "token", "native"] as const)("rejects per-quest and combined %s balance overflow", (key) => {
    const limit = 1n << (key === "native" ? 64n : 128n);
    const withBalance = (id: number, value: bigint) => ({ ...mixed, id, fundedByAsset: { ...budget, [key]: value } });
    const blank = newQuestWinners("points");
    expect(() => summarizeWinners([withBalance(1, limit - 1n)], [blank], key)).not.toThrow();
    expect(() => summarizeWinners([withBalance(1, limit)], [blank], key)).toThrow("limit");
    expect(() => summarizeWinners([withBalance(1, limit - 1n), withBalance(2, 1n)], [blank, blank], key)).toThrow("limit");
  });

  test("rejects overflow on token inputs and combined external declarations", () => {
    const check = (same: CampaignPrize) => () => summarizeWinners([mixed], [{ ...selection(), same }], "native");
    expect(check({ ...second, extra: { asset: "token", amount: (1n << 128n).toString() } })).toThrow("limit");
    expect(check({ ...second, mainnetAmount: "92233720368.54775808" })).toThrow("limit");
  });

  test("does not enable ranked extra assets or new declaration fields in legacy single-asset mode", () => {
    const withExtra = { ...ranked, placements: [{ ...second, extra: { asset: "mainnet" as const, amount: "1" } }, second] };
    expect(() => summarizeWinners([quest], [withExtra], "native")).toThrow("different assets");
    expect(() => summarizeWinners([quest], [{ ...selection(), same: { ...second, mainnetAmount: "1" } }], "native"))
      .toThrow("balance");
  });
});
