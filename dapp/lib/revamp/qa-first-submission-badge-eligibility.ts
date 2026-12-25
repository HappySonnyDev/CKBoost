import { ccc } from "@ckb-ccc/connector-react";
import { QA_ACHIEVEMENTS_OWNER, QA_ACHIEVEMENTS_PROTOCOL, QA_FIRST_WIN_REGISTRY } from "./qa-achievements-pins";
import { qaFirstSubmissionEligibility, validateQaFirstWinDefinition } from "./qa-achievements-model";
import { readQaFirstSubmissionEligibility } from "./qa-achievements-reader";
import type { ProfileBadgeIdentity, ProfileBadgeResult } from "./profile-badges";
import { profileTimestamp } from "./profile-model";
import { sameWorkflowCell } from "./reward-workflow-code";

const classes = ["first-submission", "first-quest-win", "telegram-verification"] as const;

/** Only a positive proof may change the profile. A negative or incomplete
 * read leaves the current claim status and the manual review path intact. */
export async function isQaFirstSubmissionVerified(
  result: ProfileBadgeResult, client: ccc.Client, protocolCell: ccc.Cell,
  target: ProfileBadgeIdentity, signal: AbortSignal,
): Promise<boolean> {
  try {
    const { address, lockHash } = target;
    const endpoint = client.url;
    const current = () => !signal.aborted && process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA === "1" &&
      client.addressPrefix === "ckt" && client.url === endpoint && address === target.address && lockHash === target.lockHash;
    const [first] = result.badges;
    if (!current() || lockHash.toLowerCase() === QA_ACHIEVEMENTS_OWNER ||
        protocolCell.cellOutput.type?.hash() !== QA_ACHIEVEMENTS_PROTOCOL || result.definitionsStatus !== "ready" ||
        (result.badges.length !== 2 && result.badges.length !== 3) ||
        result.badges.some((badge, i) => badge.id !== `${QA_FIRST_WIN_REGISTRY}:${i}` || badge.classification !== classes[i]) ||
        first.claimed || first.claimedAt !== null || first.claimable !== null) return false;

    const { scope, definitionCell, userCell, eligibility } = await readQaFirstSubmissionEligibility({
      client, targetAddress: address, requireFirstWin: true, signal, assertCurrent: current,
    });
    if (!current() || scope.client !== client || scope.address !== address || scope.lockHash !== lockHash ||
        !sameWorkflowCell(scope.protocolCell, protocolCell)) return false;

    // The reader has rechecked all live cells. Bind its exact User and
    // registry to the displayed snapshot before publishing the action.
    const expected = qaFirstSubmissionEligibility(scope, definitionCell, userCell);
    if (!expected.eligible || (Object.keys(expected) as Array<keyof typeof expected>)
      .some(key => eligibility[key] !== expected[key])) return false;
    const { definitions } = validateQaFirstWinDefinition(scope, definitionCell);
    return definitions.length === result.badges.length && definitions.every((entry, i) => {
      const row = result.badges[i];
      const receiver = entry.receiver_user_record_vec.find(record =>
        ccc.hexFrom(record.receiver_user_type_hash) === expected.userTypeHash);
      return row.title === entry.achievement_title && row.metadataNeventId === entry.achievement_metadata &&
        row.claimed === Boolean(receiver) && row.claimedAt === (receiver ? profileTimestamp(receiver.granted_at) : null);
    });
  } catch {
    return false;
  }
}
