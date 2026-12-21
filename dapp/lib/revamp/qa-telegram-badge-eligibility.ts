import { ccc } from "@ckb-ccc/connector-react";
import { ConnectedTypeID, UserData } from "ssri-ckboost/types";
import { assertQaAchievementsScope, validateQaTelegramDefinition } from "./qa-achievements-model";
import { QA_ACHIEVEMENTS_PROTOCOL, QA_FIRST_WIN_REGISTRY, QA_TELEGRAM_BADGE_ADDRESS } from "./qa-achievements-pins";
import { MEMBER_LOCK, qaTelegramEnabled } from "./qa-telegram";
import { profileTimestamp, withProfileDeadline, type ProfileReadScope } from "./profile-model";
import type { ProfileBadgeIdentity, ProfileBadgeResult } from "./profile-badges";
import { sameWorkflowCell } from "./reward-workflow-code";

// The independently checked, dual-signed QA challenge result. Never infer
// eligibility from a display name, a local receipt or just a nonzero marker.
// This proof is deliberately invalidated by a later profile update.
const VERIFICATION = "0xd902b389f89b6c7abe5e8eb36a900f799ed5d3f7422df3c332c917027f68b84f";
const BLOCK = "0x21693f7814b6ee38df9b251f143b7db1eb812d43c76dd7e661fa659f567850f3";
const HEIGHT = 23_395_650n;
const VERIFIED_AT = 1797341317193;
const USER_TYPE = "0x71da849b8da51bd2bf556d8c07813b9232269055097188e6c596db1475ed2556";
const USER_DATA_HASH = "0xa7e64caa1c969dd31744bcdf059b773105a2ba900e5334b97829f31cffa940b8";

export interface QaTelegramBadgeProof {
  eligible: boolean;
  earnedAt: number;
  verificationTxHash: ccc.Hex;
  userTypeId: ccc.Hex;
  lockHash: ccc.Hex;
}

/** Display only. A later profile edit can spend the verified output without
 * changing the historic event. Never use this date to authorize a claim. */
export function reviewedTelegramDate(user: ccc.Cell, block: Pick<ccc.ClientBlockHeader, "number" | "hash" | "timestamp">) {
  if (!qaTelegramEnabled() || block.number !== HEIGHT || block.hash !== BLOCK || block.timestamp !== BigInt(VERIFIED_AT)) return null;
  try { return reviewedProfile(user).earnedAt; } catch { return null; }
}

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

function reviewedProfile(user: ccc.Cell): QaTelegramBadgeProof {
  const {type, lock} = user.cellOutput;
  check(type?.hash() === USER_TYPE && lock.hash() === MEMBER_LOCK &&
    user.outPoint.txHash === VERIFICATION && user.outPoint.index === 0n &&
    ccc.hashCkb(user.outputData) === USER_DATA_HASH, "The reviewed Telegram profile has changed.");
  const connected = ConnectedTypeID.decode(type.args);
  const data = UserData.decode(user.outputData);
  check(ccc.hexFrom(connected.connected_key) === QA_ACHIEVEMENTS_PROTOCOL &&
    ccc.hexFrom(UserData.encode(data)) === user.outputData && data.verification_data.telegram_personal_chat_id > 0n,
    "The QA Telegram verification is unavailable.");
  return {eligible: true, earnedAt: VERIFIED_AT, verificationTxHash: VERIFICATION,
    userTypeId: ccc.hexFrom(connected.type_id), lockHash: MEMBER_LOCK};
}

export function assertQaTelegramBadgeProof(proof: QaTelegramBadgeProof, user: ccc.Cell): void {
  const expected = reviewedProfile(user);
  check(proof && Object.keys(expected).length === Object.keys(proof).length &&
    (Object.keys(expected) as (keyof QaTelegramBadgeProof)[]).every(key => expected[key] === proof[key]),
    "The Telegram badge proof does not match the reviewed QA account.");
}

export async function readQaTelegramBadgeProof(
  scope: ProfileReadScope, user: ccc.Cell, signal?: AbortSignal,
): Promise<QaTelegramBadgeProof> {
  const {client, protocolCell} = scope;
  const endpoint = client.url;
  check(qaTelegramEnabled() && scope.address === QA_TELEGRAM_BADGE_ADDRESS && scope.lockHash === MEMBER_LOCK &&
    ["https://testnet.ckbapp.dev/", "https://testnet.ckb.dev/", "wss://testnet.ckb.dev/ws", "wss://testnet.ckbapp.dev/ws"]
      .includes(new URL(endpoint).href), "Telegram badges require the reviewed QA Testnet account.");
  assertQaAchievementsScope(scope);
  const proof = reviewedProfile(user);
  return withProfileDeadline(async active => {
    const [record, block, tip, live] = await Promise.all([
      client.getTransactionNoCache(VERIFICATION), client.getHeaderByNumberNoCache(HEIGHT),
      client.getTipHeader(), client.getCellLiveNoCache(user.outPoint, true, true),
    ]);
    check(!active.aborted && client === scope.client && endpoint === client.url && protocolCell === scope.protocolCell &&
      qaTelegramEnabled() && record?.status === "committed" && record.blockNumber === HEIGHT && record.blockHash === BLOCK &&
      block?.number === HEIGHT && block.hash === BLOCK && block.timestamp === BigInt(VERIFIED_AT) &&
      tip.number >= HEIGHT + 5n && record.transaction.hash() === VERIFICATION &&
      record.transaction.outputs[0]?.eq(user.cellOutput) && record.transaction.outputsData[0] === user.outputData &&
      sameWorkflowCell(live, user), "The current QA Telegram profile could not be verified against its confirmed transaction.");
    assertQaAchievementsScope(scope);
    assertQaTelegramBadgeProof(proof, user);
    return proof;
  }, signal);
}

/** An unverified or stale read must never create a Claim badge button. */
export async function verifyQaTelegramBadge(
  result: ProfileBadgeResult, client: ccc.Client, protocolCell: ccc.Cell,
  target: ProfileBadgeIdentity, signal: AbortSignal,
): Promise<ProfileBadgeResult> {
  const [first, win, badge] = result.badges;
  if (signal.aborted || client.addressPrefix !== "ckt" || target.address !== QA_TELEGRAM_BADGE_ADDRESS || target.lockHash !== MEMBER_LOCK ||
    protocolCell.cellOutput.type?.hash() !== QA_ACHIEVEMENTS_PROTOCOL || !qaTelegramEnabled() ||
    result.definitionsStatus !== "ready" || result.badges.length !== 3 ||
    first?.id !== QA_FIRST_WIN_REGISTRY + ":0" || first.classification !== "first-submission" ||
    win?.id !== QA_FIRST_WIN_REGISTRY + ":1" || win.classification !== "first-quest-win" ||
    badge?.id !== QA_FIRST_WIN_REGISTRY + ":2" || badge.classification !== "telegram-verification") return result;
  try {
    const {readQaFirstSubmissionEligibility} = await import("./qa-achievements-reader");
    const {scope, userCell, definitionCell} = await readQaFirstSubmissionEligibility({
      client, targetAddress: target.address, requireFirstWin: true, signal,
    });
    if (signal.aborted || scope.client !== client || scope.address !== target.address || scope.lockHash !== target.lockHash ||
      userCell.cellOutput.type?.hash() !== USER_TYPE || !sameWorkflowCell(scope.protocolCell, protocolCell)) return result;
    const {definitions, typeHash} = validateQaTelegramDefinition(scope, definitionCell);
    if (typeHash !== QA_FIRST_WIN_REGISTRY || definitions.length !== result.badges.length ||
      definitions.some((entry, i) => entry.achievement_title !== result.badges[i].title)) return result;
    const grant = definitions[2].receiver_user_record_vec.find(row => ccc.hexFrom(row.receiver_user_type_hash) === USER_TYPE);
    const claimedAt = grant ? profileTimestamp(grant.granted_at) : null;
    if (badge.claimed !== Boolean(grant) || (grant && claimedAt === null) || badge.claimedAt !== claimedAt) return result;

    // The grant is recorded in whole seconds. Only the original verified block supplies Earned.
    const proof = await readQaTelegramBadgeProof(scope, userCell, signal);
    if (signal.aborted || !proof.eligible || (claimedAt !== null && claimedAt < Math.floor(proof.earnedAt / 1000) * 1000))
      return result;
    const live = await withProfileDeadline(() => client.getCellLiveNoCache(definitionCell.outPoint, true, true), signal);
    if (signal.aborted || !sameWorkflowCell(live, definitionCell) || badge.claimed !== Boolean(grant) ||
      badge.claimedAt !== claimedAt || scope.address !== target.address || scope.lockHash !== target.lockHash) return result;
    if (grant) {
      return {...result, badges: result.badges.map(row => row === badge
        ? {...row, earnedAt: proof.earnedAt, claimable: false} : row)};
    }
    const badges = result.badges.map(row => row === badge ? {...row, claimable: true,
      description: "Your Telegram identity is verified. This badge is ready to claim."} : row);
    return {...result, badges, eligibilityUnavailableReason: badges.some(b => b.claimable === null)
      ? result.eligibilityUnavailableReason : null};
  } catch {
    // Optional history must leave the registry's claimed rows intact when verification fails.
    return result;
  }
}
