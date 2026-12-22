import {ccc} from "@ckb-ccc/connector-react";
import {encodeClaimablePoolData} from "ckb-claimable-pool-lock";
import {CampaignData, UserData} from "ssri-ckboost/types";
import {approvedBy} from "./contributor-approval-time";
import {profileTimestamp} from "./profile-model";
import {QA_ACHIEVEMENTS_PROTOCOL, QA_D05_WIN_LOCK, QA_D08_WIN_LOCK, QA_FIRST_WIN_LOCK, QA_WIN_TARGETS} from "./qa-achievements-pins";
import {assertRewardQaRuntime} from "./reward-qa-scope";
import {workflowCampaignFacts} from "./reward-workflow-initialization";

// R54 published two fixed completion awards. Only the second contributor is
// added here. The first one's earlier, unranked publication remains authoritative.
export const D05_WIN = Object.freeze({
  eligible: true,
  earnedAt: 1_797_569_336_669,
  campaignTypeId: "0x168986c48725dedba0318f36b507369cabd99b366c55c1d41d48e57ef1e1ec3e",
  // The approval state is Campaign output 0. ClaimablePool output 1 has no type.
  stateTypeHash: "0x69a6874fca96519168ec80be9a80105f5aa8a7434c76dea1669d300feeac7109",
  publicationTxHash: "0x8a4dae59d903504e4fd3cb85bdcda9f93d778fb54d3f458c72834573e4b3eee3",
  userTypeId: "0x1ebb0f39fe72115ae97077300f5d03d71b11661fcd11cf62cfc0189df0ebb3d6",
  lockHash: QA_D05_WIN_LOCK,
} as const);
// R185 approved one contributor. The other submission was still pending.
// Both the Points and CKB pools can already be spent at badge claim time.
export const D08_WIN = Object.freeze({
  eligible: true,
  earnedAt: 1_797_911_044_910,
  campaignTypeId: "0x6cd8be1821a7d2467aa40b682ca7893dd141eb3bac4d79040e70a0c1f74f770b",
  stateTypeHash: "0x077bc2a6a629f1645d4e070b5d0da2d0eee1b81c97e0fb3094f6346526dfa1e4",
  publicationTxHash: "0xec20611e3a3a9ac21170deb00f185d2368033aafe8d0708a312511c936a90d86",
  userTypeId: "0x62c395577a698f3a324a8d9fe45c94874dec65acf0f00b909bc7dada951550ed",
  lockHash: QA_D08_WIN_LOCK,
} as const);
// This later Q1 approval replaced the campaign output, not the original
// contributor's award. It can corroborate an already claimed badge only.
export const D08_SUCCESSOR = Object.freeze({
  txHash: "0xaffb6b20841f1e803720ac97d05a3a453fa0f7582823f5ec7651be50f48a5a15",
  height: 23_468_614n,
  block: "0x93abedfee523a385c0b632315e68b14c4d65b19e5771392cb98b64dee5afe56f",
  recipeHash: "0xbbc7112dc3abc87975cecc8e5c3acb2286048bde6449a97a5f4c1a3e9ea51d76",
} as const);
const OWNER = "0xfe1b4fb7a8166ec88a374f8ce32ee841251d993e294c1769b8742f2916292335";
const awards = [
  {
    label: "D05", proof: D05_WIN, address: QA_WIN_TARGETS.d05.address, height: 23_424_130n,
    block: "0xc1280ac93272acfc6296fa695561b92db14a8cf16e0408e770b63a7ef3cbb9c4",
    recipeHash: "0x49d3e85cf913b56c569f1235c594cb142dc02632a2031f38be6b5703faa638ea",
    ckb: 20_000_000_000n, points: 0n,
  },
  {
    label: "D08", proof: D08_WIN, address: QA_WIN_TARGETS.d08.address, height: 23_466_875n,
    block: "0x27988db640317d21510790b676a8d2de99995f3147e368d97dbed4f9381d0771",
    recipeHash: "0x859bd86482d2713848c59ea6d1acb2e6eefbd41d43225a3cac0706a970149aa8",
    ckb: 10_000_000_000n, points: 1n,
  },
] as const;
type Award = typeof awards[number];

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

// Resolve from chain identity only. A matching address alone cannot select a proof.
export function completionAward(userTypeId: ccc.Hex, lockHash: ccc.Hex) {
  for (const {proof, label} of awards) {
    check((userTypeId === proof.userTypeId) === (lockHash === proof.lockHash),
      `The ${label} winner's User and wallet no longer match.`);
  }
  return awards.find(({proof}) => proof.userTypeId === userTypeId);
}

export function assertCompletionSubmission(user: ccc.Cell, {proof, label}: Award) {
  const records = UserData.decode(user.outputData).submission_records.filter(record =>
    ccc.hexFrom(record.campaign_type_id) === proof.campaignTypeId && Number(record.quest_id) === 1);
  const submitted = records.length === 1 ? profileTimestamp(records[0].submission_timestamp) : null;
  check(submitted && submitted <= proof.earnedAt, `The ${label} winner's original submission is missing or ambiguous.`);
}

/** Check the reviewed approval itself. Subsequent withdrawals can spend the
 * pool, so neither the current balance nor the payout proves this quest win. */
export function assertCompletionAward(
  protocol: ccc.Cell, campaign: ccc.Cell, tx: ccc.Transaction, award: Award, firstUser: ccc.Hex,
) {
  const {proof, label, points, ckb, recipeHash} = award;
  const ckbIndex = points ? 2 : 1;
  check(tx.hash() === proof.publicationTxHash && tx.outputs.length === ckbIndex + 2 &&
    campaign.outPoint.txHash === proof.publicationTxHash && campaign.outPoint.index === 0n &&
    campaign.cellOutput.type?.hash() === proof.stateTypeHash &&
    campaign.cellOutput.eq(tx.outputs[0]) && campaign.outputData === tx.outputsData[0],
  `The ${label} campaign is no longer the reviewed approval output.`);

  assertApprovalRecipe(tx, label, recipeHash, proof.userTypeId);

  const {campaignData, data, ownership} = workflowCampaignFacts(protocol, campaign, proof.campaignTypeId);
  const [quest] = campaignData.quests;
  const winners = label === "D05" ? [firstUser, proof.userTypeId] : [proof.userTypeId];
  check(ownership.ownerLockHash === OWNER &&
    data.campaigns_approved.filter(id => ccc.hexFrom(id) === proof.campaignTypeId).length === 1 &&
    campaignData.quests.length === 1 && Number(quest.quest_id) === 1 &&
    Number(campaignData.participants_count) === winners.length && Number(campaignData.total_completions) === winners.length &&
    Number(quest.completion_count) === winners.length && quest.accepted_submission_user_type_ids.length === winners.length &&
    winners.every((id, i) => ccc.hexFrom(quest.accepted_submission_user_type_ids[i]) === id),
  `The reviewed ${label} campaign, quest or accepted contributors changed.`);
  const [reward] = quest.rewards_on_completion;
  const runtime = assertRewardQaRuntime();
  const poolLock = ccc.Script.from({codeHash:runtime.claimablePool.typeHash, hashType:"type", args:OWNER});
  const pool = tx.outputs[ckbIndex], bytes = tx.outputsData[ckbIndex];
  const recipients = label === "D05" ? [QA_FIRST_WIN_LOCK, proof.lockHash] : [proof.lockHash];
  const entries = recipients.map(claimantLockHash => ({claimantLockHash, amount:ckb}));
  check(quest.rewards_on_completion.length === 1 && ccc.numFrom(reward.ckb_amount) === ckb &&
    ccc.numFrom(quest.points) === points && !ccc.numFrom(reward.points_amount) && !reward.udt_assets.length && !reward.nft_assets.length &&
    !pool.type && pool.lock.eq(poolLock) && bytes === encodeClaimablePoolData(entries) &&
    pool.capacity === ccc.CellOutput.from({lock:poolLock}, bytes).capacity + BigInt(entries.length) * ckb,
  label === "D05" ? "The D05 completion rewards do not match both original allocations." : "The D08 CKB award changed.");
  if (points) {
    const issued = tx.outputs[1], data = tx.outputsData[1];
    const code = runtime.current.testnet.ckboostPointsUdt;
    check(code && issued.type?.eq({codeHash:code.typeHash, hashType:"type", args:QA_ACHIEVEMENTS_PROTOCOL}) &&
      issued.type.hash() === "0x53ecc0689ae99e2034e04d26c05115702ca48a16f8c9a062b8f34520e9eadae5" &&
      issued.lock.eq(poolLock) && data === encodeClaimablePoolData([{claimantLockHash:proof.lockHash, amount:points}]) &&
      issued.capacity === ccc.CellOutput.from({lock:poolLock,type:issued.type}, data).capacity,
    "The D08 Points award changed.");
  }
}

// The raw transaction hash does not commit to witnesses. Bind the exact
// approve_completion recipe, including all User IDs and the output index.
function assertApprovalRecipe(tx: ccc.Transaction, label: string, recipeHash: ccc.Hex, userTypeId: ccc.Hex) {
  check(tx.witnesses.length === tx.inputs.length + 1 && tx.witnesses.slice(0, tx.inputs.length).every(
    raw => raw === "0x" || !ccc.WitnessArgs.fromBytes(raw).outputType),
  `The ${label} quest approval recipe is missing or ambiguous.`);
  const recipe = ccc.WitnessArgs.fromBytes(tx.witnesses[tx.inputs.length]);
  check(!recipe.inputType && !recipe.lock &&
    recipe.outputType && ccc.hexFrom(recipe.toBytes()) === tx.witnesses[tx.inputs.length] &&
    ccc.hashCkb(recipe.outputType) === recipeHash && approvedBy(tx, 0, 1, userTypeId),
  `The ${label} quest approval recipe is missing or inconsistent.`);
}

/** Call only after authenticating the original D08 publication and both pools. */
export function assertD08Successor(
  original: ccc.Transaction, current: ccc.Cell, next: ccc.Transaction, secondUser: ccc.Hex,
) {
  const parent = original.outputs[0];
  const {cellOutput, outputData, outPoint} = current;
  check(original.hash() === D08_WIN.publicationTxHash && next.hash() === D08_SUCCESSOR.txHash &&
    next.inputs.length === 3 && next.inputs[0].previousOutput.txHash === D08_WIN.publicationTxHash &&
    next.inputs[0].previousOutput.index === 0n && outPoint.txHash === D08_SUCCESSOR.txHash && outPoint.index === 0n &&
    next.outputs.length === 4 && cellOutput.eq(next.outputs[0]) && outputData === next.outputsData[0] &&
    cellOutput.lock.eq(parent.lock) && cellOutput.type?.eq(parent.type!) &&
    cellOutput.capacity === parent.capacity + 32n * 100_000_000n,
  "The D08 successor is not the reviewed direct replacement.");
  assertApprovalRecipe(next, "D08 successor", D08_SUCCESSOR.recipeHash, secondUser);

  const data = CampaignData.decode(original.outputsData[0]);
  const expected = CampaignData.encode({
    ...data, participants_count:2, total_completions:2, quests:[{
      ...data.quests[0], completion_count:2, accepted_submission_user_type_ids:[D08_WIN.userTypeId, secondUser],
    }],
  });
  check(outputData === ccc.hexFrom(expected) &&
    next.outputs[1].eq(original.outputs[1]) && next.outputs[2].eq(original.outputs[2]) &&
    next.outputsData[1] === encodeClaimablePoolData([{claimantLockHash:QA_FIRST_WIN_LOCK, amount:1n}]) &&
    next.outputsData[2] === encodeClaimablePoolData([{claimantLockHash:QA_FIRST_WIN_LOCK, amount:10_000_000_000n}]),
  "The D08 successor changed the campaign, approved contributors or rewards.");
}
