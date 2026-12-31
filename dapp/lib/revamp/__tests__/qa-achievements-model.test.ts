import { ccc } from "@ckb-ccc/connector-react";
import { AchievementDataVec, ConnectedTypeID, ProtocolData, UserData, type AchievementDataLike } from "ssri-ckboost/types";
import publicQa from "@/config/qa/ckboost-testnet-admin-v4.json";
import type { ProfileReadScope } from "../profile-model";
import {
  assertQaAchievementsScope, validateQaAchievementDefinition, qaFirstSubmissionEligibility,
  makeQaFirstSubmissionClaim, validateQaFirstSubmissionClaim,
  makeQaFirstWinClaim, validateQaFirstWinDefinition, FIRST_QUEST_WIN_TITLE,
  makeQaTelegramBadgeClaim, validateQaTelegramDefinition, TELEGRAM_VERIFICATION_TITLE,
  QA_ACHIEVEMENTS_PROFILE, QA_ACHIEVEMENTS_PROTOCOL, QA_ACHIEVEMENTS_OWNER, FIRST_SUBMISSION_TITLE,
} from "../qa-achievements-model";

jest.mock("@ckb-ccc/connector-react", () => ({ ccc: jest.requireActual("@ckb-ccc/core") }));
let mockRuntime: unknown = publicQa;
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({ getIsolatedRuntime: () => mockRuntime }));

const h = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as ccc.Hex;
const code = (name: keyof typeof publicQa.current.testnet) => publicQa.current.testnet[name]!.typeHash as ccc.Hex;
const connected = (id: ccc.Hex, protocol = QA_ACHIEVEMENTS_PROTOCOL) =>
  ccc.hexFrom(ConnectedTypeID.encode({ type_id: id, connected_key: protocol }));
const grantAt = 1_795_200_000_000n;

function fixture(options: { registryId?: ccc.Hex; submitted?: boolean; registered?: boolean; claimed?: boolean } = {}) {
  const client = {
    addressPrefix: "ckt", getTransaction: jest.fn(), getCellLive: jest.fn(), findCellsPaged: jest.fn(),
    sendTransaction: jest.fn(),
  } as unknown as ccc.Client;
  const walletLock = ccc.Script.from({ codeHash: h(100), hashType: "type", args: `0x${"12".repeat(22)}` });
  const stateLock = ccc.Script.from({ codeHash: code("ckboostProtocolLock"), hashType: "type", args: connected(QA_ACHIEVEMENTS_OWNER) });
  const userData = {
    verification_data: { telegram_personal_chat_id: 0, identity_verification_data: "0x" },
    total_points_earned: 0, last_activity_timestamp: 1_795_200_000, last_bonus_streak_at: 0, profile_data: [],
    submission_records: options.submitted === false ? [] : [{ campaign_type_id: h(102), quest_id: 1,
      submission_timestamp: 1_795_190_000, submission_content: "nevent1public-current-user-submission" }],
  };
  const userCell = ccc.Cell.from({ outPoint: { txHash: h(103), index: 1n },
    cellOutput: { capacity: ccc.fixedPointFrom(1000), lock: walletLock,
      type: { codeHash: code("ckboostUserType"), hashType: "type", args: connected(h(104)) } },
    outputData: ccc.hexFrom(UserData.encode(userData)) });
  const definitions: AchievementDataLike[] = [
    { achievement_title: "Another badge", achievement_metadata: "nevent1preserve-other-definition",
      receiver_user_record_vec: [{ receiver_user_type_hash: h(105), granted_at: 1n }] },
    { achievement_title: FIRST_SUBMISSION_TITLE, achievement_metadata: "nevent1preserve-first-submission-metadata",
      receiver_user_record_vec: [
        { receiver_user_type_hash: h(106), granted_at: 1_700_000_000n },
        ...(options.claimed ? [{ receiver_user_type_hash: userCell.cellOutput.type!.hash(), granted_at: grantAt - 1n }] : []),
      ] },
  ];
  const definitionCell = ccc.Cell.from({ outPoint: { txHash: h(107), index: 0n },
    cellOutput: { capacity: ccc.fixedPointFrom(1500), lock: stateLock,
      type: { codeHash: code("ckboostAchievementType"), hashType: "type", args: connected(options.registryId ?? h(108)) } },
    outputData: ccc.hexFrom(AchievementDataVec.encode(definitions)) });
  const protocolData = {
    campaigns_approved: [], tippings_approved: [], endorsers_whitelist: [], last_updated: 1_795_200_000,
    tipping_config: { approval_requirement_thresholds: [1000], expiration_duration: 86400 },
    protocol_config: { admin_lock_hash_vec: [QA_ACHIEVEMENTS_OWNER], streak_bonus_interval: 0, streak_bonus_amount: 0,
      achievement_type_hashes: options.registered === false ? [] : [definitionCell.cellOutput.type!.hash()],
      script_code_hashes: {
        ckb_boost_protocol_type_code_hash: publicQa.protocol.typeScript.codeHash,
        ckb_boost_protocol_lock_code_hash: code("ckboostProtocolLock"),
        ckb_boost_campaign_type_code_hash: code("ckboostCampaignType"),
        ckb_boost_funding_lock_code_hash: code("ckboostFundingLock"),
        ckb_boost_user_type_code_hash: code("ckboostUserType"),
        ckb_boost_points_udt_type_code_hash: code("ckboostPointsUdt"),
        ckb_boost_tipping_type_code_hash: code("ckboostTippingType"),
        ckb_boost_achievement_type_code_hash: code("ckboostAchievementType"),
        accepted_udt_type_scripts: [], accepted_dob_type_scripts: [],
      } },
  };
  const protocolCell = ccc.Cell.from({ outPoint: { txHash: h(109), index: 0 },
    cellOutput: { capacity: ccc.fixedPointFrom(2000), lock: stateLock,
      type: { ...publicQa.protocol.typeScript, hashType: "type" as const } },
    outputData: ccc.hexFrom(ProtocolData.encode(protocolData)) });
  const scope: ProfileReadScope = { client, protocolCell, protocol: ProtocolData.decode(protocolCell.outputData),
    protocolHash: protocolCell.cellOutput.type!.hash(), walletLock, lockHash: walletLock.hash(),
    address: ccc.Address.fromScript(walletLock, client).toString(), network: "testnet" };
  return { scope, definitionCell, userCell, definitions, userData, client, stateLock };
}
function updateProtocol(f: ReturnType<typeof fixture>, mutate: (value: ProfileReadScope["protocol"]) => void) {
  mutate(f.scope.protocol); f.scope.protocolCell.outputData = ccc.hexFrom(ProtocolData.encode(f.scope.protocol));
}
function output(f: ReturnType<typeof fixture>) {
  const claim = makeQaFirstSubmissionClaim(f.scope, f.definitionCell, f.userCell, grantAt);
  return { cellOutput: f.definitionCell.cellOutput.clone(), outputData: claim.outputData };
}

beforeEach(() => { mockRuntime = publicQa; jest.clearAllMocks(); });

test("uses the real public QA identity and permits a Member to evaluate its own submitted User without any network or wallet actions", () => {
  const f = fixture(), eligibility = qaFirstSubmissionEligibility(f.scope, f.definitionCell, f.userCell);
  expect(eligibility).toMatchObject({ profileHash: QA_ACHIEVEMENTS_PROFILE, protocolHash: QA_ACHIEVEMENTS_PROTOCOL,
    eligible: true, claimed: false, reason: "eligible", submissionCount: 1, walletLockHash: f.scope.lockHash,
    userTypeHash: f.userCell.cellOutput.type!.hash(), userOutPoint: `${h(103)}:0x1`, definitionOutPoint: `${h(107)}:0x0` });
  expect(f.scope.protocol.campaigns_approved).toEqual([]); // No approved quest or Telegram claim is inferred.
  expect(f.scope.protocol.protocol_config.admin_lock_hash_vec).not.toContain(f.scope.lockHash);
  for (const method of [f.client.getTransaction, f.client.getCellLive, f.client.findCellsPaged, f.client.sendTransaction]) expect(method).not.toHaveBeenCalled();
});

test.each([
  ["absent", null], ["profile", { ...publicQa, profileHash: h(200) }],
  ["network", { ...publicQa, network: "mainnet" }],
  ["protocol", { ...publicQa, protocol: { ...publicQa.protocol, typeHash: h(201) } }],
])("rejects missing or changed isolated runtime %s", (_kind, runtime) => {
  const f = fixture(); mockRuntime = runtime;
  expect(() => assertQaAchievementsScope(f.scope)).toThrow(/isolated QA/);
});

test("rejects a wrong scope network, protocol, canonical data, wallet or owner before eligibility", () => {
  const cases: Array<(f: ReturnType<typeof fixture>) => void> = [
    f => { f.scope.network = "mainnet"; }, f => { f.scope.protocolHash = h(201); },
    f => { f.scope.protocol.last_updated++; }, f => { f.scope.lockHash = h(202); },
    f => { f.scope.address = ccc.Address.fromScript(f.stateLock, f.client).toString(); },
    f => { f.scope.protocolCell.cellOutput.lock.args = connected(h(203)); },
    f => { updateProtocol(f, p => { p.protocol_config.admin_lock_hash_vec = [h(204)]; }); },
    f => { f.scope.protocolCell.cellOutput.type!.args = h(205); },
  ];
  for (const mutate of cases) { const f = fixture(); mutate(f); expect(() => assertQaAchievementsScope(f.scope)).toThrow(); }
});

test.each(["ckb_boost_achievement_type_code_hash", "ckb_boost_user_type_code_hash", "ckb_boost_protocol_lock_code_hash"] as const)("rejects changed configured executable %s", field => {
  const f = fixture(); updateProtocol(f, p => { p.protocol_config.script_code_hashes[field] = h(206); });
  expect(() => assertQaAchievementsScope(f.scope)).toThrow(/executable/);
});

test("requires a registered full definition type hash, while a deliberate setup validation can inspect an unregistered state", () => {
  const f = fixture({ registered: false });
  expect(() => validateQaAchievementDefinition(f.scope, f.definitionCell)).toThrow(/not registered/);
  expect(validateQaAchievementDefinition(f.scope, f.definitionCell, { requireRegistered: false }).typeHash).toBe(f.definitionCell.cellOutput.type!.hash());
  for (const value of [code("ckboostAchievementType"), h(108)]) {
    updateProtocol(f, p => { p.protocol_config.achievement_type_hashes = [value]; });
    expect(() => validateQaAchievementDefinition(f.scope, f.definitionCell)).toThrow(/not registered/);
  }
  updateProtocol(f, p => { p.protocol_config.achievement_type_hashes = [f.definitionCell.cellOutput.type!.hash(), f.definitionCell.cellOutput.type!.hash()]; });
  expect(() => validateQaAchievementDefinition(f.scope, f.definitionCell)).toThrow(/duplicate achievement registrations/);
});

test.each(["wrong-code", "wrong-hash-type", "foreign-protocol", "malformed-args", "zero-id", "wrong-lock-code", "wrong-lock-owner", "foreign-lock-protocol", "low-capacity"])("rejects definition %s", mode => {
  const f = fixture(), type = f.definitionCell.cellOutput.type!, lock = f.definitionCell.cellOutput.lock;
  if (mode === "wrong-code") type.codeHash = h(210);
  if (mode === "wrong-hash-type") type.hashType = "data1";
  if (mode === "foreign-protocol") type.args = connected(h(108), h(211));
  if (mode === "malformed-args") type.args = `${type.args}00`;
  if (mode === "zero-id") type.args = connected(h(0));
  if (mode === "wrong-lock-code") lock.codeHash = h(212);
  if (mode === "wrong-lock-owner") lock.args = connected(h(213));
  if (mode === "foreign-lock-protocol") lock.args = connected(QA_ACHIEVEMENTS_OWNER, h(214));
  if (mode === "low-capacity") f.definitionCell.cellOutput.capacity = 1n;
  expect(() => validateQaAchievementDefinition(f.scope, f.definitionCell, { requireRegistered: false })).toThrow();
});

test("rejects duplicate titles, duplicate receivers, malformed or trailing definition bytes", () => {
  for (const mutate of [
    (d: AchievementDataLike[]) => { d.push(d[0]); },
    (d: AchievementDataLike[]) => { d[0].receiver_user_record_vec.push(d[0].receiver_user_record_vec[0]); },
  ]) { const f = fixture(); mutate(f.definitions); f.definitionCell.outputData = ccc.hexFrom(AchievementDataVec.encode(f.definitions)); expect(() => validateQaAchievementDefinition(f.scope, f.definitionCell)).toThrow(/distinct|duplicate/); }
  const f = fixture();
  for (const data of ["0x0102", `${f.definitionCell.outputData}00`]) {
    f.definitionCell.outputData = data as ccc.Hex;
    expect(() => validateQaAchievementDefinition(f.scope, f.definitionCell)).toThrow();
  }
});

test("returns accurate missing-definition, no-submission and already-claimed states without fabricating eligibility", () => {
  const noSubmission = fixture({ submitted: false });
  expect(qaFirstSubmissionEligibility(noSubmission.scope, noSubmission.definitionCell, noSubmission.userCell)).toMatchObject({ eligible: false, reason: "no-submissions", submissionCount: 0 });
  const claimed = fixture({ claimed: true });
  expect(qaFirstSubmissionEligibility(claimed.scope, claimed.definitionCell, claimed.userCell)).toMatchObject({ eligible: false, reason: "already-claimed", claimed: true });
  const absent = fixture(); absent.definitionCell.outputData = ccc.hexFrom(AchievementDataVec.encode([absent.definitions[0]]));
  expect(qaFirstSubmissionEligibility(absent.scope, absent.definitionCell, absent.userCell)).toMatchObject({ eligible: false, reason: "not-published" });
  for (const f of [noSubmission, claimed, absent]) expect(() => makeQaFirstSubmissionClaim(f.scope, f.definitionCell, f.userCell, grantAt)).toThrow(/cannot be claimed/);
});

test.each(["wallet", "code", "hash-type", "protocol", "noncanonical", "data"])("rejects an unverified User %s", mode => {
  const f = fixture(), type = f.userCell.cellOutput.type!;
  if (mode === "wallet") f.userCell.cellOutput.lock = f.stateLock;
  if (mode === "code") type.codeHash = h(220);
  if (mode === "hash-type") type.hashType = "data";
  if (mode === "protocol") type.args = connected(h(104), h(221));
  if (mode === "noncanonical") type.args = `${type.args}00`;
  if (mode === "data") f.userCell.outputData = `${f.userCell.outputData}00`;
  expect(() => qaFirstSubmissionEligibility(f.scope, f.definitionCell, f.userCell)).toThrow();
});

test("appends exactly one receiver without mutating inputs and preserves all other data byte-for-byte", () => {
  const f = fixture(), original = f.definitionCell.outputData, originalUser = f.userCell.outputData;
  const expectedEligibility = qaFirstSubmissionEligibility(f.scope, f.definitionCell, f.userCell);
  const claim = makeQaFirstSubmissionClaim(f.scope, f.definitionCell, f.userCell, grantAt, { expectedEligibility });
  const after = { cellOutput: f.definitionCell.cellOutput.clone(), outputData: claim.outputData };
  expect(validateQaFirstSubmissionClaim(f.scope, f.definitionCell, after, f.userCell, grantAt, { expectedEligibility }).outputData).toBe(claim.outputData);
  expect(f.definitionCell.outputData).toBe(original); expect(f.userCell.outputData).toBe(originalUser);
  expect(ccc.hexFrom(AchievementDataVec.encode([claim.definitions[0]]))).toBe(ccc.hexFrom(AchievementDataVec.encode([f.definitions[0]])));
  expect(claim.definitions[1].receiver_user_record_vec).toEqual([...AchievementDataVec.decode(original)[1].receiver_user_record_vec,
    { receiver_user_type_hash: f.userCell.cellOutput.type!.hash(), granted_at: grantAt }]);
});

test("requires the physical capacity growth of the final receiver bytes instead of silently repairing the output", () => {
  const f = fixture();
  f.definitionCell.cellOutput.capacity = ccc.CellOutput.from({ lock: f.stateLock, type: f.definitionCell.cellOutput.type }, f.definitionCell.outputData).capacity;
  const after = output(f), minimum = ccc.CellOutput.from({ lock: after.cellOutput.lock, type: after.cellOutput.type }, after.outputData).capacity;
  expect(minimum).toBeGreaterThan(after.cellOutput.capacity);
  expect(() => validateQaFirstSubmissionClaim(f.scope, f.definitionCell, after, f.userCell, grantAt)).toThrow(/occupied bytes/);
  after.cellOutput.capacity = minimum;
  expect(validateQaFirstSubmissionClaim(f.scope, f.definitionCell, after, f.userCell, grantAt).outputData).toBe(after.outputData);
});

test.each(["remove-old", "edit-old", "edit-title", "edit-metadata", "reorder", "foreign-receiver", "duplicate-new", "wrong-time", "extra-badge", "claim-telegram"])("rejects non-append-only claim %s", mode => {
  const f = fixture(), after = output(f), next = AchievementDataVec.decode(after.outputData);
  if (mode === "remove-old") next[1].receiver_user_record_vec.shift();
  if (mode === "edit-old") next[1].receiver_user_record_vec[0].granted_at++;
  if (mode === "edit-title") next[0].achievement_title += "changed";
  if (mode === "edit-metadata") next[0].achievement_metadata += "changed";
  if (mode === "reorder") next.reverse();
  if (mode === "foreign-receiver") next[1].receiver_user_record_vec[1].receiver_user_type_hash = h(222);
  if (mode === "duplicate-new") next[1].receiver_user_record_vec.push(next[1].receiver_user_record_vec[1]);
  if (mode === "wrong-time") next[1].receiver_user_record_vec[1].granted_at++;
  if (mode === "extra-badge") next.push({ achievement_title: "New", achievement_metadata: "", receiver_user_record_vec: [] });
  if (mode === "claim-telegram") next[0].receiver_user_record_vec.push(next[1].receiver_user_record_vec[1]);
  after.outputData = ccc.hexFrom(AchievementDataVec.encode(next));
  expect(() => validateQaFirstSubmissionClaim(f.scope, f.definitionCell, after, f.userCell, grantAt)).toThrow(/only append/);
});

test.each(["type", "lock", "withdraw", "under-occupied"])("rejects changed claim output %s", mode => {
  const f = fixture(), after = output(f);
  if (mode === "type") after.cellOutput.type!.args = connected(h(223));
  if (mode === "lock") after.cellOutput.lock.args = connected(h(224));
  if (mode === "withdraw") after.cellOutput.capacity--;
  if (mode === "under-occupied") { f.definitionCell.cellOutput.capacity = 1n; after.cellOutput.capacity = 1n; }
  expect(() => validateQaFirstSubmissionClaim(f.scope, f.definitionCell, after, f.userCell, grantAt)).toThrow();
});

test.each([0n, -1n, 1n << 64n])("rejects invalid grant timestamp %s", timestamp => {
  const f = fixture(); expect(() => makeQaFirstSubmissionClaim(f.scope, f.definitionCell, f.userCell, timestamp)).toThrow();
});

test("rejects stale User, definition, Protocol, or wallet snapshots even if the new data is otherwise eligible", () => {
  const changes: Array<(f: ReturnType<typeof fixture>) => void> = [
    f => { f.userCell.outPoint.index = 2n; }, f => { f.userCell.cellOutput.capacity++; },
    f => { f.userCell.outputData = ccc.hexFrom(UserData.encode({ ...f.userData, last_activity_timestamp: 1_795_200_001 })); },
    f => { f.definitionCell.outPoint.index = 1n; }, f => { f.definitionCell.cellOutput.capacity++; },
    f => { const d = AchievementDataVec.decode(f.definitionCell.outputData); d[0].achievement_metadata += "new"; f.definitionCell.outputData = ccc.hexFrom(AchievementDataVec.encode(d)); },
    f => { f.scope.protocolCell.outPoint.index = 1n; },
    f => { updateProtocol(f, p => { p.last_updated++; }); },
    f => { const lock = ccc.Script.from({ ...f.scope.walletLock, args: "0x1234" }); f.scope.walletLock = lock; f.scope.lockHash = lock.hash(); f.scope.address = ccc.Address.fromScript(lock, f.client).toString(); f.userCell.cellOutput.lock = lock; },
  ];
  for (const change of changes) {
    const f = fixture(), expectedEligibility = qaFirstSubmissionEligibility(f.scope, f.definitionCell, f.userCell); change(f);
    expect(() => makeQaFirstSubmissionClaim(f.scope, f.definitionCell, f.userCell, grantAt, { expectedEligibility })).toThrow(/changed after/);
  }
});

test("honors the caller's current-wallet guard both before and after pure validation", () => {
  const f = fixture(), initial = jest.fn(() => { throw new Error("Wallet changed"); });
  expect(() => qaFirstSubmissionEligibility(f.scope, f.definitionCell, f.userCell, { assertCurrent: initial })).toThrow(/Wallet changed/);
  let checks = 0;
  expect(() => makeQaFirstSubmissionClaim(f.scope, f.definitionCell, f.userCell, grantAt, {
    assertCurrent: () => { if (++checks === 5) throw new Error("Late wallet change"); },
  })).toThrow(/Late wallet change/);
});

describe("First Quest Win receiver, independent from the submission badge", () => {
  function winner(registryId: ccc.Hex = "0x53cc7286f311fb5f4ad7b100309286411acdf765879cc8db40a365058f0741cb") {
    const f = fixture({claimed: true, registryId});
    const definitions = [{...f.definitions[1], achievement_metadata: ""},
      {achievement_title: FIRST_QUEST_WIN_TITLE, achievement_metadata: "", receiver_user_record_vec: []}];
    f.definitionCell.outputData = ccc.hexFrom(AchievementDataVec.encode(definitions));
    const proof = {eligible: true, earnedAt: 1795100000000, campaignTypeId: h(102), stateTypeHash: h(401),
      publicationTxHash: h(402), userTypeId: h(104), lockHash: f.scope.lockHash};
    return {...f, proof};
  }
  it("rejects a matching pair of titles in another registered state or alongside an extra registry", () => {
    const other = winner(h(108));
    expect(() => makeQaFirstWinClaim(other.scope, other.definitionCell, other.userCell, 1795200000n, other.proof)).toThrow(/registry/);
    const extra = winner();
    updateProtocol(extra, p => p.protocol_config.achievement_type_hashes.push(h(111)));
    expect(() => makeQaFirstWinClaim(extra.scope, extra.definitionCell, extra.userCell, 1795200000n, extra.proof)).toThrow(/registry/);
  });
  it("appends only one Telegram receiver after the two original definitions", () => {
    const f = winner();
    const original = AchievementDataVec.decode(f.definitionCell.outputData);
    const proof = {...f.proof, verificationTxHash: h(123)};
    expect(() => validateQaTelegramDefinition(f.scope, f.definitionCell)).toThrow(/published/);
    const telegram = {achievement_title: TELEGRAM_VERIFICATION_TITLE, achievement_metadata: "", receiver_user_record_vec: []};
    f.definitionCell.outputData = ccc.hexFrom(AchievementDataVec.encode([...original, telegram]));
    const claim = makeQaTelegramBadgeClaim(f.scope, f.definitionCell, f.userCell, grantAt, proof);
    expect(claim.definitions.slice(0, 2)).toEqual(original);
    expect(claim.definitions[2].receiver_user_record_vec).toEqual([
      {receiver_user_type_hash: f.userCell.cellOutput.type!.hash(), granted_at: grantAt},
    ]);
    expect(() => makeQaTelegramBadgeClaim(f.scope, f.definitionCell, f.userCell, grantAt, proof,
      {...claim.eligibility, userDataHash: h(333)})).toThrow(/changed/);
    expect(() => makeQaTelegramBadgeClaim(f.scope, f.definitionCell, f.userCell, 1, proof)).toThrow(/precede/);
    expect(() => makeQaTelegramBadgeClaim(f.scope, f.definitionCell, f.userCell, grantAt, {...proof, lockHash: h(17)})).toThrow();
    f.definitionCell.outputData = claim.outputData;
    expect(() => makeQaTelegramBadgeClaim(f.scope, f.definitionCell, f.userCell, grantAt, proof)).toThrow(/already/);
    f.definitionCell.outputData = ccc.hexFrom(AchievementDataVec.encode([...original, telegram, {...telegram, achievement_title: "Other"}]));
    expect(() => validateQaTelegramDefinition(f.scope, f.definitionCell)).toThrow();
  });
  it("appends only the real winner's new receiver, preserving every existing entry and preventing a duplicate", () => {
    const f = winner(), original = f.definitionCell.outputData;
    const claim = makeQaFirstWinClaim(f.scope, f.definitionCell, f.userCell, 1795200000n, f.proof);
    expect(f.definitionCell.outputData).toBe(original);
    expect(claim.definitions[0]).toEqual(AchievementDataVec.decode(original)[0]);
    expect(claim.definitions[1].receiver_user_record_vec).toEqual([
      {receiver_user_type_hash: f.userCell.cellOutput.type!.hash(), granted_at: 1795200000n}
    ]);
    expect(claim.eligibility).toMatchObject({schema:"ckboost-qa-first-quest-win-eligibility/v1", eligible:true, claimed:false});
    expect(() => makeQaFirstWinClaim(f.scope, f.definitionCell, f.userCell, 1795200000n, f.proof,
      {...claim.eligibility, userDataHash:h(404)})).toThrow(/changed/);
    f.definitionCell.outputData = claim.outputData;
    expect(() => makeQaFirstWinClaim(f.scope,f.definitionCell,f.userCell,1795200002n,f.proof)).toThrow(/already/);
  });
  it.each([{eligible:false},{userTypeId:h(123)},{lockHash:h(888)},{earnedAt:null},{earnedAt:1795200001000}])(
    "rejects mismatched eligibility or a grant before the publication %p", change => {
      const f=winner();
      expect(() => makeQaFirstWinClaim(f.scope, f.definitionCell, f.userCell, 1795200000n, {...f.proof,...change})).toThrow();
    });
  it.each(["removed","renamed","swapped","metadata","extra"])("rejects a different publication %s", change => {
    const f=winner(), entries=AchievementDataVec.decode(f.definitionCell.outputData);
    if (change==="removed") entries.pop();
    if (change==="renamed") entries[1].achievement_title="First Submission Bonus";
    if (change==="swapped") entries.reverse();
    if (change==="metadata") entries[1].achievement_metadata="unexpected";
    if (change==="extra") entries.push({...entries[1],achievement_title:"Another"});
    f.definitionCell.outputData=ccc.hexFrom(AchievementDataVec.encode(entries));
    expect(()=>validateQaFirstWinDefinition(f.scope, f.definitionCell)).toThrow(/reviewed/);
  });
});
