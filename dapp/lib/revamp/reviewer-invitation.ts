import {ccc} from "@ckb-ccc/connector-react";
import {getCreationCapabilities, type CreationAuthorizationSnapshot} from "./creation-authorization";
import {decodeCampaignReviewers, REVIEWER_ACCESS_MARKER, REVIEWER_QA_PROTOCOL} from "./reviewer-access";

type ReviewerSource = Pick<CreationAuthorizationSnapshot,
  "lockHash" | "protocolCell" | "protocolData" | "campaignTypeId" | "campaignCell" | "campaignData">;

/** A manager cannot accept their own invitation. Compare against the live
 * campaign so a reviewer who later became an admin can be kept or removed. */
export function campaignReviewerInvitationError(
  source: ReviewerSource | null | undefined, nextWords: readonly string[],
): string | null {
  if (nextWords[0]?.toLowerCase() !== REVIEWER_ACCESS_MARKER ||
      source?.protocolCell?.cellOutput.type?.hash() !== REVIEWER_QA_PROTOCOL) return null;
  const {campaignTypeId, campaignCell, campaignData, protocolCell, protocolData} = source;
  if (campaignTypeId && (!campaignCell || !campaignData)) return "Reload the campaign before inviting reviewers.";
  const campaign = campaignTypeId && campaignCell && campaignData
    ? {id: campaignTypeId, cell: campaignCell, data: campaignData} : undefined;
  const before = decodeCampaignReviewers(campaignData?.staff_lock_hash_vec.map(word => ccc.hexFrom(word)) ?? [], REVIEWER_QA_PROTOCOL);
  const after = decodeCampaignReviewers(nextWords, REVIEWER_QA_PROTOCOL);
  if (after.version !== 2) return null;
  for (const {lock, permission} of after.reviewers) {
    if (before.version === 2 && before.reviewers.some(row => row.lock === lock && row.permission === permission)) continue;
    // Keep ownership tied to the verified campaign lock and active Organizer
    // grant. On creation the connected wallet will own the new campaign.
    const caps = getCreationCapabilities(lock, protocolCell, protocolData, campaign);
    if (campaign ? caps.canManageStaff : caps.roles.admin || source.lockHash.toLowerCase() === lock) {
      return "This wallet already manages this campaign and cannot accept a reviewer invitation. Choose a different wallet.";
    }
  }
  return null;
}

export function assertCampaignReviewerInvitations(source: ReviewerSource, nextWords: readonly string[]) {
  const issue = campaignReviewerInvitationError(source, nextWords);
  if (issue) throw new Error(issue);
}
