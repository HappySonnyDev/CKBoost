import {ccc} from "@ckb-ccc/connector-react";
import {encodeClaimablePoolData} from "ckb-claimable-pool-lock";
import {UserData} from "ssri-ckboost/types";
import {approvedBy} from "./contributor-approval-time";
import {profileTimestamp} from "./profile-model";
import {QA_D05_WIN_LOCK, QA_FIRST_WIN_LOCK} from "./qa-achievements-pins";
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
export const D05_HEIGHT = 23_424_130n;
export const D05_BLOCK = "0xc1280ac93272acfc6296fa695561b92db14a8cf16e0408e770b63a7ef3cbb9c4";
const OWNER = "0xfe1b4fb7a8166ec88a374f8ce32ee841251d993e294c1769b8742f2916292335";
const RECIPE = "0x49d3e85cf913b56c569f1235c594cb142dc02632a2031f38be6b5703faa638ea";
const AWARD = 20_000_000_000n;

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

export function assertD05Submission(user: ccc.Cell) {
  const records = UserData.decode(user.outputData).submission_records.filter(record =>
    ccc.hexFrom(record.campaign_type_id) === D05_WIN.campaignTypeId && Number(record.quest_id) === 1);
  const submitted = records.length === 1 ? profileTimestamp(records[0].submission_timestamp) : null;
  check(submitted && submitted <= D05_WIN.earnedAt, "The D05 winner's original submission is missing or ambiguous.");
}

/** Check the reviewed approval itself. Subsequent withdrawals can spend the
 * pool, so neither the current balance nor the payout proves this quest win. */
export function assertD05Completion(
  protocol: ccc.Cell, campaign: ccc.Cell, tx: ccc.Transaction, firstUser: ccc.Hex,
) {
  check(tx.hash() === D05_WIN.publicationTxHash && tx.outputs.length === 3 &&
    campaign.outPoint.txHash === D05_WIN.publicationTxHash && campaign.outPoint.index === 0n &&
    campaign.cellOutput.type?.hash() === D05_WIN.stateTypeHash &&
    campaign.cellOutput.eq(tx.outputs[0]) && campaign.outputData === tx.outputsData[0],
  "The D05 campaign is no longer the reviewed approval output.");

  // The raw transaction hash does not commit to witnesses. Bind the exact
  // approve_completion recipe, including both User IDs and the output index.
  check(tx.witnesses.length === tx.inputs.length + 1 && tx.witnesses.slice(0, tx.inputs.length).every(
    raw => raw === "0x" || !ccc.WitnessArgs.fromBytes(raw).outputType),
  "The D05 quest approval recipe is missing or ambiguous.");
  const recipe = ccc.WitnessArgs.fromBytes(tx.witnesses[tx.inputs.length]);
  check(!recipe.inputType && !recipe.lock &&
    recipe.outputType && ccc.hexFrom(recipe.toBytes()) === tx.witnesses[tx.inputs.length] &&
    ccc.hashCkb(recipe.outputType) === RECIPE && approvedBy(tx, 0, 1, D05_WIN.userTypeId),
  "The D05 quest approval recipe is missing or inconsistent.");

  const {campaignData, data, ownership} = workflowCampaignFacts(protocol, campaign, D05_WIN.campaignTypeId);
  const [quest] = campaignData.quests;
  const winners = [firstUser, D05_WIN.userTypeId];
  check(ownership.ownerLockHash === OWNER &&
    data.campaigns_approved.filter(id => ccc.hexFrom(id) === D05_WIN.campaignTypeId).length === 1 &&
    campaignData.quests.length === 1 && Number(quest.quest_id) === 1 &&
    Number(campaignData.participants_count) === 2 && Number(campaignData.total_completions) === 2 &&
    Number(quest.completion_count) === 2 && quest.accepted_submission_user_type_ids.length === 2 &&
    winners.every((id, i) => ccc.hexFrom(quest.accepted_submission_user_type_ids[i]) === id),
  "The reviewed D05 campaign, quest or accepted contributors changed.");
  const [reward] = quest.rewards_on_completion;
  const pool = tx.outputs[1], bytes = tx.outputsData[1];
  const entries = [QA_FIRST_WIN_LOCK, QA_D05_WIN_LOCK].map(claimantLockHash => ({claimantLockHash, amount: AWARD}));
  check(quest.rewards_on_completion.length === 1 && ccc.numFrom(reward.ckb_amount) === AWARD &&
    !ccc.numFrom(quest.points) && !ccc.numFrom(reward.points_amount) && !reward.udt_assets.length && !reward.nft_assets.length &&
    !pool.type && pool.lock.eq({codeHash:assertRewardQaRuntime().claimablePool.typeHash, hashType:"type", args:OWNER}) &&
    bytes === encodeClaimablePoolData(entries) &&
    pool.capacity === ccc.CellOutput.from({lock:pool.lock}, bytes).capacity + 2n * AWARD,
  "The D05 completion rewards do not match both original allocations.");
}
