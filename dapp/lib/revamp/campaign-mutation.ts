import type { CreationAuthorizationSnapshot } from "./creation-authorization";
import { REVIEWER_QA_PROTOCOL } from "./reviewer-access";
import reviewerTest from "@/config/reward-workflow-reviewer-test.json";
import mixedTest from "@/config/reward-workflow-mixed-test.json";
import pools from "@/config/reward-workflow-pools.json";
import refundTest from "@/config/reward-workflow-refund-test.json";
import qaudtTest from "@/config/reward-workflow-qaudt-test.json";
import winnerTest from "@/config/reward-workflow-winner-test.json";
import unrankedTest from "@/config/reward-workflow-unranked-test.json";
import pointsTest from "@/config/reward-workflow-points-test.json";
import recoveryTest from "@/config/reward-workflow-recovery-test.json";

// The registered V1 pools and dedicated seeds in workflowInitializationSeed
// can publish results before the campaign deadline. V2 campaign settings
// already have separate restrictions and a specific initialization sequence.
const earlyResultIds = new Set([
  ...pools.pools, refundTest, qaudtTest, winnerTest, unrankedTest, pointsTest, recoveryTest,
].map(binding => binding.campaignTypeId));
export function hasEarlyResultPool(id?: string) {
  return !!id && earlyResultIds.has(id.toLowerCase());
}

export function isReviewerCloseCase(id?: string, protocolHash?: string) {
  return id?.toLowerCase() === reviewerTest.campaignTypeId && protocolHash === REVIEWER_QA_PROTOCOL;
}

export function isMixedCloseCase(id?: string, protocolHash?: string) {
  return id?.toLowerCase() === mixedTest.campaignTypeId && protocolHash === mixedTest.protocolTypeHash;
}

// Both V2 pools bind the campaign settings, but only R134 is reviewer-only.
export function hasFixedCampaignSettings(id?: string, protocolHash?: string) {
  return isReviewerCloseCase(id, protocolHash) || isMixedCloseCase(id, protocolHash);
}

export const REVIEWER_CLOSE_READ_ONLY = "Campaign settings, reviewer roles and funding are fixed for this QA campaign.";

export class ReviewerPoolPendingError extends Error {
  constructor() {
    super("The QA reward pool is not ready yet. Both reviewers must accept before the organizer can initialize it.");
  }
}

// A result can be published independently of the campaign cell. Recheck
// bound pools before expiry and all approved QA campaigns after expiry.
export function needsConclusionCheck(
  snapshot?: CreationAuthorizationSnapshot | null
): snapshot is CreationAuthorizationSnapshot {
  return (
    !!snapshot?.campaignData &&
    snapshot.client?.addressPrefix === "ckt" &&
    snapshot.protocolCell?.cellOutput.type?.hash() === REVIEWER_QA_PROTOCOL &&
    (hasEarlyResultPool(snapshot.campaignTypeId) || snapshot.campaignTypeId?.toLowerCase() === reviewerTest.campaignTypeId ||
      snapshot.capabilities.isApproved &&
      (Number(snapshot.campaignData.status) >= 5 || Number(snapshot.campaignData.ending_time) * 1000 <= Date.now()))
  );
}

export async function assertCampaignMutable(snapshot: CreationAuthorizationSnapshot, current: () => boolean, approvals?: readonly string[]) {
  const {campaignTypeId: id} = snapshot;
  const protocol = snapshot.protocolCell?.cellOutput?.type?.hash();
  // The pinned mixed campaign needs its initial pair of approvals before
  // funding. Additional approvals would invalidate its protected pool.
  const initialApproval = approvals && isMixedCloseCase(id, protocol) &&
    snapshot.campaignData?.quests[0]?.accepted_submission_user_type_ids.length === 0 &&
    (await import("./reward-workflow-code")).isMixedApprovalPair(approvals);
  if (!initialApproval && hasFixedCampaignSettings(id, protocol))
    throw Error(REVIEWER_CLOSE_READ_ONLY);
  return assertCampaignResultsOpen(snapshot, current);
}

/** Result publication has separate signer and reward checks. It is the only
 * write allowed after the dedicated reviewer campaign has been initialized. */
export async function assertCampaignResultsOpen(snapshot: CreationAuthorizationSnapshot, current: () => boolean) {
  if (!needsConclusionCheck(snapshot)) return;
  const { assertCampaignNotConcluded, CampaignConcludedError } = await import("./campaign-reopen-check");
  try {
    await assertCampaignNotConcluded(snapshot, current);
  } catch (error) {
    if (error instanceof CampaignConcludedError)
      throw new CampaignConcludedError("Campaign concluded. Results have been published and changes are locked.");
    throw Error("Couldn’t verify campaign results. Refresh before making changes.");
  }
}

/** Separate entry point for the invited wallet only. Managers and other
 * campaign mutations keep the normal conclusion gate. */
export async function assertReviewerInvitationAcceptable(snapshot: CreationAuthorizationSnapshot, current: () => boolean) {
  if (!isReviewerCloseCase(snapshot.campaignTypeId, snapshot.protocolCell?.cellOutput?.type?.hash()))
    return assertCampaignMutable(snapshot, current);
  const { assertReviewerCanAcceptBeforePool } = await import("./campaign-reopen-check");
  return assertReviewerCanAcceptBeforePool(snapshot, current);
}
