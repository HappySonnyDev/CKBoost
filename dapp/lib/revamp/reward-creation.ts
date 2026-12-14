/** UI draft only. These asset IDs are never converted into scripts or sent to a wallet. */
export const rewardPreviewAssets = [
  {id: "ckb", symbol: "CKB", decimals: 8, max: (1n << 64n) - 1n},
  {id: "rusd", symbol: "RUSD", decimals: 8, max: (1n << 128n) - 1n},
] as const;
export type RewardPreviewAsset = typeof rewardPreviewAssets[number]["id"];
export interface RewardCreationRow {id: number; asset: RewardPreviewAsset; amount: string; count: string}
export interface RewardCreationQuest {
  id: number; title: string; description: string; points: string; difficulty: string; minutes: string;
  subtasks: {id: number; instructions: string}[]; rewards: RewardCreationRow[];
}
export interface RewardPreviewReviewer {
  id:number; name:string; identifier:string; method:"address"|"hash"; permission:"view"|"edit";
}
export interface RewardCreationDraft {
  version: 1; title: string; summary: string; difficulty: string; categories: string;
  quests: RewardCreationQuest[]; reviewers?: RewardPreviewReviewer[];
  description?:string; cover?:string; start?:string; end?:string; rules?:string; timeZone?:string;
}
export const rewardCreationStorageKey = "ckboost:reward-creation-ui-preview:v1";

export function newRewardCreationQuest(id: number): RewardCreationQuest {
  return {id, title: "", description: "", points: "0", difficulty: "1", minutes: "30", subtasks: [], rewards: []};
}
export function rewardCreationExample(): RewardCreationDraft {
  return {version: 1, title: "Build on CKB: Fiber Basics", summary: "Learn to send a multi-hop payment on Fiber and share what you discover.", difficulty: "2", categories: "Fiber, Education", reviewers:[
    {id:1,name:"Maya Chen",identifier:"ckt1…p8d3",method:"address",permission:"view"},
    {id:2,name:"Alex Wu",identifier:"ckt1…r6g1",method:"address",permission:"view"},
  ], quests: [{
    ...newRewardCreationQuest(1), title: "Complete the Fiber multi-hop tutorial", description: "Run a multi-hop payment and share your results.", points: "100",
    subtasks: [{id: 1, instructions: "Share a link to your transaction and a short write-up."}],
    rewards: [{id: 1, asset: "ckb", amount: "100", count: "20"}],
  }]};
}

export function parseRewardPreviewAmount(raw: string, asset: RewardPreviewAsset): bigint {
  const spec = rewardPreviewAssets.find(value => value.id === asset);
  if (!spec || !/^\d+(\.\d+)?$/.test(raw) || raw.length > 100) throw new Error("Enter a positive amount.");
  const [whole, fraction = ""] = raw.split(".");
  if (fraction.length > spec.decimals) throw new Error(`Use at most ${spec.decimals} decimal places.`);
  const value = BigInt(whole) * 10n ** BigInt(spec.decimals) + BigInt(fraction.padEnd(spec.decimals, "0"));
  if (value <= 0n) throw new Error("Enter an amount greater than zero.");
  if (value > spec.max) throw new Error("This amount exceeds the asset limit.");
  return value;
}
export function formatRewardPreviewAmount(value: bigint, decimals = 8): string {
  const digits = value.toString().padStart(decimals + 1, "0");
  const integer = decimals ? digits.slice(0, -decimals) : digits;
  const fraction = decimals ? digits.slice(-decimals).replace(/0+$/, "") : "";
  return integer.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (fraction ? `.${fraction}` : "");
}

export function summarizeRewardCreation(draft: RewardCreationDraft) {
  const errors: Record<string, string> = {};
  const totals = new Map<RewardPreviewAsset, bigint>();
  const perApproval = new Map<RewardPreviewAsset, bigint>();
  const rows: {key: string; questIndex: number; asset: RewardPreviewAsset; amount: bigint; count: bigint; total: bigint}[] = [];
  let points = 0n;
  draft.quests.forEach((quest, questIndex) => {
    if (!/^\d{1,10}$/.test(quest.points) || BigInt(quest.points) > 0xffffffffn) errors[`quest.${quest.id}.points`] = "Enter a whole number from 0 to 4,294,967,295.";
    else points += BigInt(quest.points);
    const seen = new Set<RewardPreviewAsset>();
    for (const row of quest.rewards) {
      const key = `quest.${quest.id}.reward.${row.id}`;
      if (seen.has(row.asset)) errors[`${key}.asset`] = "Choose a different asset for each reward in this quest.";
      seen.add(row.asset);
      let amount: bigint;
      try {amount = parseRewardPreviewAmount(row.amount, row.asset);} catch (error) {errors[`${key}.amount`] = (error as Error).message; continue;}
      if (!/^\d{1,10}$/.test(row.count) || BigInt(row.count) > 0xffffffffn) {errors[`${key}.count`] = "Enter a whole number from 0 to 4,294,967,295."; continue;}
      const count = BigInt(row.count), total = amount * count;
      const spec = rewardPreviewAssets.find(value => value.id === row.asset)!;
      const aggregate = (totals.get(row.asset) ?? 0n) + total;
      const approval = (perApproval.get(row.asset) ?? 0n) + amount;
      if (aggregate > spec.max || approval > spec.max) {errors[`${key}.amount`] = "The combined amount exceeds the asset limit."; continue;}
      totals.set(row.asset, aggregate); perApproval.set(row.asset, approval);
      rows.push({key, questIndex, asset: row.asset, amount, count, total});
    }
  });
  return {errors, valid: Object.keys(errors).length === 0, totals, perApproval, rows, points};
}

/** Strictly read this isolated preview's own data; never import a transaction or chain state. */
export function readRewardCreationDraft(raw: string | null): {draft: RewardCreationDraft; savedAt: string} | null {
  if (!raw || raw.length > 7_000_000) return null;
  try {
    const record = JSON.parse(raw), draft = record.draft;
    const shortText = (value: unknown): value is string => typeof value === "string" && value.length <= 5000;
    const id = (value: unknown) => Number.isSafeInteger(value) && Number(value) > 0;
    if (!draft || draft.version !== 1 || ![draft.title,draft.summary,draft.categories].every(shortText) || !["1","2","3"].includes(draft.difficulty) || !Array.isArray(draft.quests) || draft.quests.length > 100 || typeof record.savedAt !== "string" || !Number.isFinite(Date.parse(record.savedAt))) return null;
    if ([draft.description,draft.start,draft.end,draft.rules,draft.timeZone].some(value=>value!==undefined&&!shortText(value)) || (draft.cover!==undefined&&(typeof draft.cover!=="string"||draft.cover.length>6_800_000))) return null;
    if (draft.reviewers !== undefined) {
      if (!Array.isArray(draft.reviewers) || draft.reviewers.length > 100 || new Set(draft.reviewers.map((reviewer:RewardPreviewReviewer) => reviewer.id)).size !== draft.reviewers.length) return null;
      for (const reviewer of draft.reviewers) if (!id(reviewer.id) || !shortText(reviewer.name) || !shortText(reviewer.identifier) || !["address","hash"].includes(reviewer.method) || !["view","edit"].includes(reviewer.permission)) return null;
    }
    const questIds = new Set<number>();
    for (const quest of draft.quests) {
      if (!id(quest.id) || questIds.has(quest.id) || ![quest.title,quest.description,quest.points,quest.minutes].every(shortText) || !["1","2","3"].includes(quest.difficulty) || !Array.isArray(quest.rewards) || quest.rewards.length > 2 || !Array.isArray(quest.subtasks) || quest.subtasks.length > 100) return null;
      questIds.add(quest.id);
      if (new Set(quest.rewards.map((row: RewardCreationRow) => row.id)).size !== quest.rewards.length || new Set(quest.subtasks.map((task: {id: number}) => task.id)).size !== quest.subtasks.length) return null;
      for (const row of quest.rewards) if (!id(row.id) || !rewardPreviewAssets.some(asset => asset.id === row.asset) || ![row.amount,row.count].every(shortText)) return null;
      for (const task of quest.subtasks) if (!id(task.id) || !shortText(task.instructions)) return null;
    }
    return {draft, savedAt: record.savedAt};
  } catch {return null;}
}
