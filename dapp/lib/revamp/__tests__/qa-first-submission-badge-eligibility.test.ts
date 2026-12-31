import { ccc } from "@ckb-ccc/connector-react";
import { AchievementDataVec, ConnectedTypeID, ProtocolData, UserData } from "ssri-ckboost/types";
import { QA_ACHIEVEMENTS_OWNER, QA_ACHIEVEMENTS_PROTOCOL, QA_FIRST_WIN_REGISTRY } from "../qa-achievements-pins";
import { qaFirstSubmissionEligibility } from "../qa-achievements-model";
import { readQaFirstSubmissionEligibility } from "../qa-achievements-reader";
import { isQaFirstSubmissionVerified } from "../qa-first-submission-badge-eligibility";
import type { ProfileBadgeResult } from "../profile-badges";
import type { ProfileReadScope } from "../profile-model";
import { h, rewardQaFixture } from "./reward-qa.fixture";

let mockRuntime: unknown;
jest.mock("@ckb-ccc/connector-react", () => ({ ccc: jest.requireActual("@ckb-ccc/core") }));
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({ getIsolatedRuntime: () => mockRuntime }));
jest.mock("@/lib/ckb/protocol-cells", () => ({ fetchProtocolCell: jest.fn() }));
jest.mock("@/lib/ckb/campaign-cells", () => ({ fetchCampaignByTypeId: jest.fn() }));
jest.mock("@/lib/pending-transactions", () => ({ registerPendingTransaction: jest.fn() }));
jest.mock("../qa-achievements-reader", () => ({ readQaFirstSubmissionEligibility: jest.fn() }));

const original = process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
beforeEach(() => { process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA = "1"; });
afterEach(() => {
  if (original === undefined) delete process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
  else process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA = original;
});

function fixture({ submitted = true, granted = -1, count = 3 } = {}) {
  const { runtime, actor, actorHash, protocolCell, snapshot, client } = rewardQaFixture();
  mockRuntime = runtime;
  const cfg = snapshot.protocolData.protocol_config;
  cfg.admin_lock_hash_vec = [QA_ACHIEVEMENTS_OWNER];
  cfg.achievement_type_hashes = [QA_FIRST_WIN_REGISTRY];
  cfg.script_code_hashes.ckb_boost_achievement_type_code_hash =
    ccc.hexFrom(runtime.current.testnet.ckboostAchievementType!.typeHash);
  protocolCell.outputData = ccc.hexFrom(ProtocolData.encode(snapshot.protocolData));
  const scope: ProfileReadScope = { client, protocolCell, protocol: ProtocolData.decode(protocolCell.outputData),
    protocolHash: QA_ACHIEVEMENTS_PROTOCOL, address: ccc.Address.fromScript(actor, client).toString(),
    lockHash: actorHash, walletLock: actor, network: "testnet" };
  const connected = (id: ccc.Hex) => ConnectedTypeID.encode({ connected_key: scope.protocolHash, type_id: id });
  const userCell = ccc.Cell.from({ outPoint: { txHash: h(440), index: 1 },
    cellOutput: { capacity: ccc.fixedPointFrom(1000), lock: actor,
      type: { codeHash: cfg.script_code_hashes.ckb_boost_user_type_code_hash, hashType: "type", args: connected(h(441)) } },
    outputData: ccc.hexFrom(UserData.encode({
      verification_data: { telegram_personal_chat_id: 0, identity_verification_data: "0x" },
      total_points_earned: 0, last_activity_timestamp: 1_795_200_000, last_bonus_streak_at: 0, profile_data: [],
      submission_records: submitted ? [{ campaign_type_id: h(442), quest_id: 1,
        submission_timestamp: 1_795_190_000, submission_content: "public submission" }] : [],
    })) });
  const type = ccc.Script.from({ codeHash: cfg.script_code_hashes.ckb_boost_achievement_type_code_hash,
    hashType: "type", args: connected("0x53cc7286f311fb5f4ad7b100309286411acdf765879cc8db40a365058f0741cb") });
  const titles = ["First Submission", "First Quest Win", "Telegram Verification"].slice(0, count);
  const grant = { receiver_user_type_hash: userCell.cellOutput.type!.hash(), granted_at: 1_795_200_000n };
  const definitionCell = ccc.Cell.from({ outPoint: { txHash: h(443), index: 0 },
    cellOutput: { capacity: ccc.fixedPointFrom(1000), lock: protocolCell.cellOutput.lock, type },
    outputData: ccc.hexFrom(AchievementDataVec.encode(titles.map((title, i) => ({
      achievement_title: title, achievement_metadata: "", receiver_user_record_vec: i === granted ? [grant] : [],
    })))) });
  const proof = { scope, definitionCell, userCell, eligibility: qaFirstSubmissionEligibility(scope, definitionCell, userCell) };
  const read = jest.mocked(readQaFirstSubmissionEligibility).mockReset().mockResolvedValue(proof);
  const classes = ["first-submission", "first-quest-win", "telegram-verification"] as const;
  const source: ProfileBadgeResult = { definitionsStatus: "ready", eligibilityUnavailableReason: "Unknown",
    badges: titles.map((title, i) => ({
      id: type.hash() + ":" + i, title, classification: classes[i], description: null, metadataNeventId: "",
      image: { kind: "none" }, claimed: i === granted, claimedAt: i === granted ? Number(grant.granted_at * 1000n) : null,
      claimable: i === granted ? false : null,
    })) };
  const target = { address: scope.address, lockHash: scope.lockHash as string };
  const controller = new AbortController();
  return { proof, read, source, target, client, controller,
    verify: () => isQaFirstSubmissionVerified(source, client, protocolCell, target, controller.signal) };
}

it.each([2, 3])("accepts an ordinary contributor's canonical submission in the %i-badge registry", async count => {
  const { verify, read, client, target, controller, source } = fixture({ count, granted: 1 });
  expect(await verify()).toBe(true);
  expect(read).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledWith(expect.objectContaining({ client, targetAddress: target.address,
    signal: controller.signal, requireFirstWin: true }));
  expect(source.badges[0].claimable).toBeNull();
  expect(source.badges[1].claimed).toBe(true);
});

it.each(["off", "mainnet", "owner", "claimed", "different registry", "aborted"])("skips a read for %s", async mode => {
  const { verify, read, source, target, client, controller } = fixture();
  if (mode === "off") delete process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
  if (mode === "mainnet") Object.assign(client, { addressPrefix: "ckb" });
  if (mode === "owner") target.lockHash = QA_ACHIEVEMENTS_OWNER;
  if (mode === "claimed") source.badges[0].claimed = true;
  if (mode === "different registry") source.badges[1].id = h(123) + ":1";
  if (mode === "aborted") controller.abort();
  expect(await verify()).toBe(false);
  expect(read).not.toHaveBeenCalled();
});

it.each(["no submission", "claimed on chain", "runtime", "protocol", "client", "wallet", "address",
  "identity", "grant", "title", "metadata", "count", "reader error", "cancelled"])(
  "does not establish eligibility on a missing or inconsistent proof (%s)", async mode => {
    const { proof, verify, read, source, controller } = fixture({ submitted: mode !== "no submission",
      granted: mode === "claimed on chain" ? 0 : -1 });
    if (mode === "claimed on chain") Object.assign(source.badges[0], { claimed: false, claimedAt: null, claimable: null });
    if (mode === "runtime") mockRuntime = undefined;
    if (mode === "protocol") proof.scope.protocolCell = ccc.Cell.from({ ...proof.scope.protocolCell,
      outPoint: { txHash: h(444), index: 0 } });
    if (mode === "client") proof.scope.client = { ...proof.scope.client } as ccc.Client;
    if (mode === "wallet") proof.scope.lockHash = h(445);
    if (mode === "address") proof.scope.address += "other";
    if (mode === "identity") proof.eligibility.userTypeHash = h(446);
    if (mode === "grant") source.badges[1].claimed = true;
    if (mode === "title") source.badges[0].title = "Something else";
    if (mode === "metadata") source.badges[0].metadataNeventId = "nevent-other";
    if (mode === "count") source.badges.pop();
    if (mode === "reader error") read.mockRejectedValueOnce(Error("Ambiguous User"));
    const pending = verify();
    if (mode === "cancelled") controller.abort();
    expect(await pending).toBe(false);
    expect(read).toHaveBeenCalledTimes(1);
  });
