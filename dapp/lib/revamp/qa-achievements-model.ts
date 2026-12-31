import { ccc } from "@ckb-ccc/connector-react";
import {
  AchievementDataVec, ConnectedTypeID, ProtocolData, UserData,
  type AchievementDataLike,
} from "ssri-ckboost/types";
import { getIsolatedRuntime } from "@/lib/ckb/isolated-runtime.mjs";
import type { ProfileReadScope } from "./profile-model";
import type { QaFirstWinEligibility } from "./qa-first-win-eligibility";
import type { QaTelegramBadgeProof } from "./qa-telegram-badge-eligibility";

import { QA_ACHIEVEMENTS_PROFILE, QA_ACHIEVEMENTS_PROTOCOL, QA_ACHIEVEMENTS_OWNER, QA_FIRST_WIN_REGISTRY } from "./qa-achievements-pins";
export { QA_ACHIEVEMENTS_PROFILE, QA_ACHIEVEMENTS_PROTOCOL, QA_ACHIEVEMENTS_OWNER };
export const FIRST_SUBMISSION_TITLE = "First Submission";
export const FIRST_QUEST_WIN_TITLE = "First Quest Win";
export const TELEGRAM_VERIFICATION_TITLE = "Telegram Verification";
const ACHIEVEMENT_CODE = "0x7130876c4a85364fc964fd5677632b6c174d10bcd3bc9ab8323d66f709c99f98";
const USER_CODE = "0xecc4b989dc3bfc2f80e22226d14b4b04257e8f4bf3d8298f80619b798e12cb2c";
const PROTOCOL_LOCK_CODE = "0xe91b5a78463c293318331c21d372e031eb9ffad87b379fbe0563222fcdd28815";
const MAX_DATA_BYTES = 1_100_000;
const UINT64_MAX = (1n << 64n) - 1n;
export interface QaAchievementsOptions { assertCurrent?: () => void }
export interface QaAchievementsScope {
  profileHash: ccc.Hex; protocolHash: ccc.Hex; ownerLockHash: ccc.Hex;
  achievementCodeHash: ccc.Hex; userCodeHash: ccc.Hex; protocolLockCodeHash: ccc.Hex;
  protocolOutPoint: string; protocolDataHash: ccc.Hex; walletLockHash: ccc.Hex;
}
export interface QaAchievementDefinition {
  cell: ccc.Cell; definitions: AchievementDataLike[]; typeHash: ccc.Hex; typeId: ccc.Hex; dataHash: ccc.Hex;
}
export interface QaFirstSubmissionEligibility {
  schema: "ckboost-qa-first-submission-eligibility/v1";
  profileHash: ccc.Hex; protocolHash: ccc.Hex; protocolOutPoint: string; protocolDataHash: ccc.Hex;
  walletLockHash: ccc.Hex; userTypeId: ccc.Hex; userTypeHash: ccc.Hex; userOutPoint: string;
  userDataHash: ccc.Hex; userCellOutputHash: ccc.Hex;
  definitionTypeHash: ccc.Hex; definitionOutPoint: string; definitionDataHash: ccc.Hex; definitionCellOutputHash: ccc.Hex;
  submissionCount: number; claimed: boolean; eligible: boolean;
  reason: "eligible" | "not-published" | "already-claimed" | "no-submissions";
}
export interface QaFirstSubmissionClaimOptions extends QaAchievementsOptions {
  expectedEligibility?: QaFirstSubmissionEligibility;
}
export interface QaFirstSubmissionClaim {
  eligibility: QaFirstSubmissionEligibility; definitions: AchievementDataLike[];
  outputData: ccc.Hex; grantedAt: string;
}
export interface QaFirstWinClaimEligibility extends Omit<QaFirstSubmissionEligibility, "schema" | "reason"> {
  schema: "ckboost-qa-first-quest-win-eligibility/v1";
  reason: "eligible" | "already-claimed";
}
export interface QaTelegramBadgeClaimEligibility extends Omit<QaFirstWinClaimEligibility, "schema"> {
  schema: "ckboost-qa-telegram-badge-eligibility/v1";
}

function assert(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }
function hash(value: ccc.HexLike): ccc.Hex {
  const result = ccc.hexFrom(value).toLowerCase();
  assert(/^0x[0-9a-f]{64}$/.test(result) && result !== `0x${"00".repeat(32)}`, "A complete nonzero QA identity is required.");
  return result as ccc.Hex;
}
function point(cell: ccc.Cell): string {
  const index = ccc.numFrom(cell.outPoint.index);
  assert(index >= 0n && index <= 0xffff_ffffn, "The QA Cell output index is invalid.");
  return `${hash(cell.outPoint.txHash)}:${ccc.numToHex(index)}`;
}
function connection(type: ccc.Script, protocolHash: ccc.Hex) {
  const value = ConnectedTypeID.decode(type.args);
  assert(ccc.hexFrom(ConnectedTypeID.encode(value)) === type.args && hash(value.connected_key) === protocolHash,
    "The Cell has a noncanonical or foreign-protocol ConnectedTypeID.");
  return { typeId: hash(value.type_id) };
}
function protocolLock(): ccc.Script {
  return ccc.Script.from({ codeHash: PROTOCOL_LOCK_CODE, hashType: "type", args: ccc.hexFrom(ConnectedTypeID.encode({
    type_id: QA_ACHIEVEMENTS_OWNER, connected_key: QA_ACHIEVEMENTS_PROTOCOL,
  })) });
}
function dataWithinBudget(data: ccc.Hex) {
  assert(ccc.bytesFrom(data).length <= MAX_DATA_BYTES, "The QA achievement data exceeds the verification budget.");
}
function assertOccupied(output: Pick<ccc.Cell, "cellOutput" | "outputData">) {
  // Omit the supplied capacity when calculating occupied bytes; a constructor
  // must never silently repair an insufficient-capacity transaction for us.
  const minimum = ccc.CellOutput.from({ lock: output.cellOutput.lock, type: output.cellOutput.type }, output.outputData).capacity;
  assert(output.cellOutput.capacity >= minimum, "The achievement Cell capacity is below its actual occupied bytes.");
}

/** Pure identity/configuration validation. The caller must separately prove
 * current live Cells and canonical parents before signing or broadcasting. */
export function assertQaAchievementsScope(scope: ProfileReadScope): QaAchievementsScope {
  const runtime = getIsolatedRuntime();
  assert(runtime?.network === "testnet" && runtime.profileHash === QA_ACHIEVEMENTS_PROFILE &&
    runtime.protocol.typeHash === QA_ACHIEVEMENTS_PROTOCOL && scope.network === "testnet" && scope.client.addressPrefix === "ckt",
  "Achievements are available only in the explicitly isolated QA profile.");
  const protocolType = scope.protocolCell.cellOutput.type;
  assert(protocolType && scope.protocolHash === QA_ACHIEVEMENTS_PROTOCOL && protocolType.eq(runtime.protocol.typeScript) &&
    protocolType.hash() === QA_ACHIEVEMENTS_PROTOCOL && scope.protocolCell.cellOutput.lock.eq(protocolLock()),
  "The achievement scope does not match the exact QA Protocol identity and lock.");
  dataWithinBudget(scope.protocolCell.outputData);
  const protocol = ProtocolData.decode(scope.protocolCell.outputData);
  assert(ccc.hexFrom(ProtocolData.encode(protocol)) === scope.protocolCell.outputData &&
    ccc.hexFrom(ProtocolData.encode(scope.protocol)) === scope.protocolCell.outputData,
  "The achievement scope does not contain canonical current Protocol data.");
  const codes = protocol.protocol_config.script_code_hashes;
  for (const [name, code, expected] of [
    ["ckboostAchievementType", codes.ckb_boost_achievement_type_code_hash, ACHIEVEMENT_CODE],
    ["ckboostUserType", codes.ckb_boost_user_type_code_hash, USER_CODE],
    ["ckboostProtocolLock", codes.ckb_boost_protocol_lock_code_hash, PROTOCOL_LOCK_CODE],
  ] as const) assert(hash(code) === expected && runtime.current.testnet[name]?.typeHash === expected,
    "The achievement scope uses an unexpected QA executable identity.");
  assert(hash(codes.ckb_boost_protocol_type_code_hash) === protocolType.codeHash &&
    protocol.protocol_config.admin_lock_hash_vec.some(value => hash(value) === QA_ACHIEVEMENTS_OWNER),
  "The QA Protocol authority or executable identity changed.");
  assert(scope.walletLock.hash() === scope.lockHash &&
    ccc.Address.fromScript(scope.walletLock, scope.client).toString() === scope.address,
  "The achievement wallet identity changed or does not match its address.");
  const registered = protocol.protocol_config.achievement_type_hashes.map(hash);
  assert(new Set(registered).size === registered.length, "The Protocol contains duplicate achievement registrations.");
  return { profileHash: QA_ACHIEVEMENTS_PROFILE, protocolHash: QA_ACHIEVEMENTS_PROTOCOL, ownerLockHash: QA_ACHIEVEMENTS_OWNER,
    achievementCodeHash: ACHIEVEMENT_CODE, userCodeHash: USER_CODE, protocolLockCodeHash: PROTOCOL_LOCK_CODE,
    protocolOutPoint: point(scope.protocolCell), protocolDataHash: ccc.hashCkb(scope.protocolCell.outputData), walletLockHash: scope.lockHash };
}

export function validateQaAchievementDefinition(scope: ProfileReadScope, cell: ccc.Cell,
  options: QaAchievementsOptions & { requireRegistered?: boolean } = {}): QaAchievementDefinition {
  options.assertCurrent?.();
  const checked = assertQaAchievementsScope(scope), type = cell.cellOutput.type;
  assert(type?.hashType === "type" && type.codeHash === checked.achievementCodeHash,
    "The definition is not the exact configured QA Achievement type.");
  const connected = connection(type, checked.protocolHash);
  assert(cell.cellOutput.lock.eq(protocolLock()), "The definition is not locked by the exact QA ProtocolLock and owner.");
  point(cell); dataWithinBudget(cell.outputData); assertOccupied(cell);
  const definitions = AchievementDataVec.decode(cell.outputData) as AchievementDataLike[];
  assert(ccc.hexFrom(AchievementDataVec.encode(definitions)) === cell.outputData, "The achievement definitions are not canonical.");
  const titles = new Set<string>();
  for (const definition of definitions) {
    assert(definition.achievement_title.trim().length > 0 && !titles.has(definition.achievement_title),
      "Achievement definitions must have distinct nonempty titles.");
    titles.add(definition.achievement_title);
    const receivers = definition.receiver_user_record_vec.map(receiver => hash(receiver.receiver_user_type_hash));
    assert(new Set(receivers).size === receivers.length, "An achievement has duplicate receiver records.");
  }
  const typeHash = type.hash();
  if (options.requireRegistered !== false) assert(scope.protocol.protocol_config.achievement_type_hashes.some(value => hash(value) === typeHash),
    "The complete QA achievement state type hash is not registered in this Protocol.");
  options.assertCurrent?.();
  return { cell, definitions, typeHash, typeId: connected.typeId, dataHash: ccc.hashCkb(cell.outputData) };
}

/** The two original positions are immutable. Only the reviewed Telegram
 * definition may follow them, with no arbitrary fourth entry. */
export function validateQaFirstWinDefinition(scope: ProfileReadScope, cell: ccc.Cell): QaAchievementDefinition {
  const definition = validateQaAchievementDefinition(scope, cell);
  const registered = scope.protocol.protocol_config.achievement_type_hashes;
  assert(registered.length === 1 && hash(registered[0]) === QA_FIRST_WIN_REGISTRY &&
    definition.typeHash === QA_FIRST_WIN_REGISTRY, "First Quest Win requires the sole reviewed QA achievement registry.");
  const entries = definition.definitions;
  assert((entries.length === 2 || (entries.length === 3 && entries[2].achievement_title === TELEGRAM_VERIFICATION_TITLE)) &&
    entries[0].achievement_title === FIRST_SUBMISSION_TITLE &&
    entries[1].achievement_title === FIRST_QUEST_WIN_TITLE && entries.every(entry => entry.achievement_metadata === ""),
  "The registered QA state must contain the reviewed First Submission and First Quest Win definitions.");
  return definition;
}

export function validateQaTelegramDefinition(scope: ProfileReadScope, cell: ccc.Cell): QaAchievementDefinition {
  const definition = validateQaFirstWinDefinition(scope, cell);
  assert(definition.definitions.length === 3, "The QA Telegram Verification definition has not been published.");
  return definition;
}

/** Reuse the canonical User snapshot. The Telegram entitlement comes from
 * the independently verified QA profile update, never a submission count. */
export function makeQaTelegramBadgeClaim(scope: ProfileReadScope, definitionCell: ccc.Cell, userCell: ccc.Cell,
  grantedAt: ccc.NumLike, proof: QaTelegramBadgeProof, expected?: QaTelegramBadgeClaimEligibility) {
  const identity = qaFirstSubmissionEligibility(scope, definitionCell, userCell);
  const { definitions } = validateQaTelegramDefinition(scope, definitionCell);
  assert(proof.eligible && proof.userTypeId === identity.userTypeId && proof.lockHash === identity.walletLockHash &&
    Number.isSafeInteger(proof.earnedAt) && proof.earnedAt > 0, "Telegram Verification requires this contributor's verified QA profile.");
  const seconds = ccc.numFrom(grantedAt);
  assert(seconds > 0n && seconds <= UINT64_MAX && seconds >= BigInt(Math.floor(proof.earnedAt / 1000)),
    "Telegram Verification grant time must not precede the verified profile.");
  const records = definitions[2].receiver_user_record_vec;
  assert(!records.some(row => hash(row.receiver_user_type_hash) === identity.userTypeHash),
    "Telegram Verification has already been claimed by this contributor.");
  const eligibility: QaTelegramBadgeClaimEligibility = {
    ...identity, schema: "ckboost-qa-telegram-badge-eligibility/v1", claimed: false, eligible: true, reason: "eligible",
  };
  if (expected) for (const key of Object.keys(eligibility) as Array<keyof QaTelegramBadgeClaimEligibility>)
    assert(eligibility[key] === expected[key], "Telegram Verification eligibility changed after review.");
  records.push({ receiver_user_type_hash: identity.userTypeHash, granted_at: seconds });
  const outputData = ccc.hexFrom(AchievementDataVec.encode(definitions));
  dataWithinBudget(outputData);
  return { eligibility, definitions, outputData, grantedAt: seconds.toString() };
}

/** First Submission means a current canonical UserData contains at least one
 * submission. It does not assert approval, Telegram verification or Points. */
export function qaFirstSubmissionEligibility(scope: ProfileReadScope, definitionCell: ccc.Cell, userCell: ccc.Cell,
  options: QaAchievementsOptions = {}): QaFirstSubmissionEligibility {
  options.assertCurrent?.();
  const checked = assertQaAchievementsScope(scope), definition = validateQaAchievementDefinition(scope, definitionCell, options);
  const type = userCell.cellOutput.type;
  assert(type?.hashType === "type" && type.codeHash === checked.userCodeHash,
    "First Submission requires the configured QA User type.");
  const connected = connection(type, checked.protocolHash);
  assert(userCell.cellOutput.lock.eq(scope.walletLock), "The current User does not belong to this wallet.");
  dataWithinBudget(userCell.outputData);
  const user = UserData.decode(userCell.outputData);
  assert(ccc.hexFrom(UserData.encode(user)) === userCell.outputData, "The current QA User data is not canonical.");
  const entry = definition.definitions.find(value => value.achievement_title === FIRST_SUBMISSION_TITLE);
  const userTypeHash = type.hash(), submissionCount = user.submission_records.length;
  const claimed = Boolean(entry?.receiver_user_record_vec.some(receiver => hash(receiver.receiver_user_type_hash) === userTypeHash));
  const reason = !entry ? "not-published" : claimed ? "already-claimed" : !submissionCount ? "no-submissions" : "eligible";
  options.assertCurrent?.();
  return { schema: "ckboost-qa-first-submission-eligibility/v1", profileHash: checked.profileHash,
    protocolHash: checked.protocolHash, protocolOutPoint: checked.protocolOutPoint, protocolDataHash: checked.protocolDataHash,
    walletLockHash: checked.walletLockHash, userTypeId: connected.typeId, userTypeHash, userOutPoint: point(userCell),
    userDataHash: ccc.hashCkb(userCell.outputData), userCellOutputHash: ccc.hashCkb(userCell.cellOutput.toBytes()),
    definitionTypeHash: definition.typeHash, definitionOutPoint: point(definitionCell), definitionDataHash: definition.dataHash,
    definitionCellOutputHash: ccc.hashCkb(definitionCell.cellOutput.toBytes()), submissionCount, claimed, eligible: reason === "eligible", reason };
}

export function makeQaFirstSubmissionClaim(scope: ProfileReadScope, definitionCell: ccc.Cell, userCell: ccc.Cell,
  grantedAt: ccc.NumLike, options: QaFirstSubmissionClaimOptions = {}): QaFirstSubmissionClaim {
  const eligibility = qaFirstSubmissionEligibility(scope, definitionCell, userCell, options);
  if (options.expectedEligibility) for (const key of Object.keys(eligibility) as Array<keyof QaFirstSubmissionEligibility>)
    assert(eligibility[key] === options.expectedEligibility[key], "The wallet, Protocol, User or definition changed after the eligibility review.");
  assert(eligibility.eligible, `First Submission cannot be claimed: ${eligibility.reason}.`);
  const timestamp = ccc.numFrom(grantedAt);
  assert(timestamp > 0n && timestamp <= UINT64_MAX, "The achievement grant timestamp must be a positive Uint64.");
  const definitions = AchievementDataVec.decode(definitionCell.outputData) as AchievementDataLike[];
  definitions.find(value => value.achievement_title === FIRST_SUBMISSION_TITLE)!.receiver_user_record_vec.push({
    receiver_user_type_hash: eligibility.userTypeHash, granted_at: timestamp,
  });
  const outputData = ccc.hexFrom(AchievementDataVec.encode(definitions));
  dataWithinBudget(outputData); options.assertCurrent?.();
  return { eligibility, definitions, outputData, grantedAt: timestamp.toString() };
}

/** This is the deterministic receiver delta. The transaction service must
 * additionally prove the published award against live QA data before signing. */
export function makeQaFirstWinClaim(scope: ProfileReadScope, definitionCell: ccc.Cell, userCell: ccc.Cell,
  grantedAt: ccc.NumLike, proof: QaFirstWinEligibility, expected?: QaFirstWinClaimEligibility) {
  // Reuse the canonical wallet, User and definition snapshots. The first
  // submission's claimed flag is independent of the winner's entitlement.
  const identity = qaFirstSubmissionEligibility(scope, definitionCell, userCell);
  const { definitions } = validateQaFirstWinDefinition(scope, definitionCell);
  assert(proof.eligible && proof.userTypeId === identity.userTypeId && proof.lockHash === identity.walletLockHash &&
    proof.earnedAt != null && Number.isSafeInteger(proof.earnedAt) && proof.earnedAt > 0,
  "First Quest Win requires this contributor's verified winning result.");
  const seconds = ccc.numFrom(grantedAt);
  assert(seconds > 0n && seconds <= UINT64_MAX && seconds >= BigInt(Math.floor(proof.earnedAt / 1000)),
    "First Quest Win grant time must not precede the verified result.");
  const records = definitions[1].receiver_user_record_vec;
  const claimed = records.some(entry => hash(entry.receiver_user_type_hash) === identity.userTypeHash);
  const eligibility: QaFirstWinClaimEligibility = {
    ...identity, schema: "ckboost-qa-first-quest-win-eligibility/v1", claimed,
    eligible: !claimed, reason: claimed ? "already-claimed" : "eligible",
  };
  assert(!claimed, "First Quest Win has already been claimed by this contributor.");
  if (expected) for (const key of Object.keys(eligibility) as Array<keyof QaFirstWinClaimEligibility>)
    assert(eligibility[key] === expected[key], "First Quest Win eligibility changed after review.");
  records.push({ receiver_user_type_hash: identity.userTypeHash, granted_at: seconds });
  const outputData = ccc.hexFrom(AchievementDataVec.encode(definitions));
  dataWithinBudget(outputData);
  return { eligibility, definitions, outputData, grantedAt: seconds.toString() };
}

export function validateQaFirstSubmissionClaim(scope: ProfileReadScope, before: ccc.Cell,
  after: Pick<ccc.Cell, "cellOutput" | "outputData">, userCell: ccc.Cell, grantedAt: ccc.NumLike,
  options: QaFirstSubmissionClaimOptions = {}): QaFirstSubmissionClaim {
  const expected = makeQaFirstSubmissionClaim(scope, before, userCell, grantedAt, options);
  assert(after.cellOutput.type?.eq(before.cellOutput.type!) && after.cellOutput.lock.eq(before.cellOutput.lock),
    "Claiming must preserve the complete achievement type and lock scripts.");
  assert(after.cellOutput.capacity >= before.cellOutput.capacity, "Claiming cannot withdraw existing achievement Cell capacity.");
  assertOccupied(after);
  assert(after.outputData === expected.outputData,
    "Claiming may only append this User's First Submission receiver; all definitions and existing records must remain byte-identical.");
  options.assertCurrent?.();
  return expected;
}
