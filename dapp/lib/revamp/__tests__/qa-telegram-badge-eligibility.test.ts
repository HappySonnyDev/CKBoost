import { ccc } from "@ckb-ccc/connector-react";
import { AchievementDataVec, ConnectedTypeID, ProtocolData, UserData } from "ssri-ckboost/types";
import { QA_TELEGRAM_BADGE_ADDRESS, QA_ACHIEVEMENTS_PROTOCOL, QA_ACHIEVEMENTS_OWNER, QA_FIRST_WIN_REGISTRY } from "../qa-achievements-pins";
import type { ProfileReadScope } from "../profile-model";
import type { ProfileBadgeResult } from "../profile-badges";
import { readQaTelegramBadgeProof, assertQaTelegramBadgeProof, verifyQaTelegramBadge } from "../qa-telegram-badge-eligibility";
import { readQaFirstSubmissionEligibility } from "../qa-achievements-reader";
import { qaFirstSubmissionEligibility } from "../qa-achievements-model";
import { h, rewardQaFixture } from "./reward-qa.fixture";

const mockHash = jest.fn();
let mockRuntime: unknown;
jest.mock("@ckb-ccc/connector-react", () => ({
  ccc: {...jest.requireActual("@ckb-ccc/core"), hashCkb: (data: unknown) => mockHash(data)},
}));
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({getIsolatedRuntime: () => mockRuntime}));
jest.mock("@/lib/ckb/protocol-cells", () => ({fetchProtocolCell: jest.fn()}));
jest.mock("@/lib/ckb/campaign-cells", () => ({fetchCampaignByTypeId: jest.fn()}));
jest.mock("@/lib/pending-transactions", () => ({registerPendingTransaction: jest.fn()}));
jest.mock("../qa-achievements-reader", () => ({readQaFirstSubmissionEligibility: jest.fn()}));
jest.mock("../qa-telegram", () => ({qaTelegramEnabled: () => true, MEMBER_LOCK: "0x36495d2ce662042a50ff73e1be89227fa05ea044d84b954041e119d4a11e338b"}));

const txHash = "0xd902b389f89b6c7abe5e8eb36a900f799ed5d3f7422df3c332c917027f68b84f";
const block = {number: 23395650n, hash: "0x21693f7814b6ee38df9b251f143b7db1eb812d43c76dd7e661fa659f567850f3", timestamp: 1797341317193n};

async function fixture() {
  // Synthetic profile bytes and a mock digest keep the private challenge out of the fixture.
  const wallet = await ccc.Address.fromString(QA_TELEGRAM_BADGE_ADDRESS, {addressPrefix: "ckt"} as ccc.Client);
  const outputData = ccc.hexFrom(UserData.encode({
    verification_data: {telegram_personal_chat_id: 1n, identity_verification_data: "0x"},
    submission_records: [], profile_data: [], total_points_earned: 0n, last_activity_timestamp: 0n, last_bonus_streak_at: 0n,
  }));
  const {hashCkb} = jest.requireActual("@ckb-ccc/core");
  mockHash.mockImplementation(data => data === outputData ?
    "0xa7e64caa1c969dd31744bcdf059b773105a2ba900e5334b97829f31cffa940b8" : hashCkb(data));
  const cellOutput = ccc.CellOutput.from({lock: wallet.script, type: {
    codeHash: "0xecc4b989dc3bfc2f80e22226d14b4b04257e8f4bf3d8298f80619b798e12cb2c", hashType: "type",
    args: ConnectedTypeID.encode({connected_key: QA_ACHIEVEMENTS_PROTOCOL, type_id: "0xb79cec80984809b30f771d3367126a234e490346041170c8907da0553761d370"}),
  }}, outputData);
  const user = ccc.Cell.from({outPoint: {txHash, index: 0}, cellOutput, outputData});
  const transaction = {hash: () => txHash, outputs: [cellOutput], outputsData: [outputData]};
  const rpc = {
    addressPrefix: "ckt",
    url: "https://testnet.ckbapp.dev/",
    getTransactionNoCache: jest.fn().mockResolvedValue({status: "committed", transaction, blockNumber: block.number, blockHash: block.hash}),
    getHeaderByNumberNoCache: jest.fn().mockResolvedValue(block),
    getTipHeader: jest.fn().mockResolvedValue({number: block.number + 5n}),
    getCellLiveNoCache: jest.fn().mockResolvedValue(user),
  };
  const {runtime, protocolCell, snapshot} = rewardQaFixture(wallet.script);
  mockRuntime = runtime;
  const protocol = snapshot.protocolData;
  protocol.protocol_config.admin_lock_hash_vec = [QA_ACHIEVEMENTS_OWNER];
  protocol.protocol_config.script_code_hashes.ckb_boost_achievement_type_code_hash =
    ccc.hexFrom(runtime.current.testnet.ckboostAchievementType!.typeHash);
  protocol.protocol_config.achievement_type_hashes = [QA_FIRST_WIN_REGISTRY];
  protocolCell.outputData = ccc.hexFrom(ProtocolData.encode(protocol));
  const scope: ProfileReadScope = {client: rpc as unknown as ccc.Client, address: QA_TELEGRAM_BADGE_ADDRESS,
    walletLock: wallet.script, lockHash: wallet.script.hash(), network: "testnet", protocolCell,
    protocol: ProtocolData.decode(protocolCell.outputData), protocolHash: QA_ACHIEVEMENTS_PROTOCOL};
  return {user, rpc, scope};
}

it("binds the proof to the checked QA transaction without returning a Telegram identifier", async () => {
  const {scope, user} = await fixture();
  const proof = await readQaTelegramBadgeProof(scope, user);
  expect(Object.keys(proof).sort()).toEqual(["earnedAt", "eligible", "lockHash", "userTypeId", "verificationTxHash"]);
  expect(proof).toMatchObject({eligible: true, verificationTxHash: txHash, earnedAt: Number(block.timestamp)});
  expect(() => assertQaTelegramBadgeProof({...proof, earnedAt: 1}, user)).toThrow(/proof/);
});

it.each(["foreign endpoint", "changed profile", "spent", "changed block", "five confirmations", "pending", "updated user"])(
  "does not infer eligibility from a verification marker when evidence is invalid (%s)", async mode => {
    const {scope, user, rpc} = await fixture();
    if (mode === "foreign endpoint") rpc.url = "https://unrelated.invalid/";
    if (mode === "changed profile") mockHash.mockReturnValue("0x00");
    if (mode === "spent") rpc.getCellLiveNoCache.mockResolvedValue(undefined);
    if (mode === "changed block") rpc.getHeaderByNumberNoCache.mockResolvedValue({...block, hash: "0x00"});
    if (mode === "five confirmations") rpc.getTipHeader.mockResolvedValue({number: block.number + 4n});
    if (mode === "pending") rpc.getTransactionNoCache.mockResolvedValue({status: "pending"});
    if (mode === "updated user") user.outPoint.index = 1n;
    await expect(readQaTelegramBadgeProof(scope, user)).rejects.toThrow();
    if (mode === "foreign endpoint") expect(rpc.getTransactionNoCache).not.toHaveBeenCalled();
  });

async function registry(claimed = true, grantedAt = block.timestamp / 1000n + 600n) {
  const {scope, user, rpc} = await fixture();
  const type = ccc.Script.from({codeHash: scope.protocol.protocol_config.script_code_hashes.ckb_boost_achievement_type_code_hash,
    hashType: "type", args: ConnectedTypeID.encode({
      type_id: "0x53cc7286f311fb5f4ad7b100309286411acdf765879cc8db40a365058f0741cb",
      connected_key: scope.protocolHash,
    })});
  const titles = ["First Submission", "First Quest Win", "Telegram Verification"];
  const definitions = titles.map((title, i) => ({
    achievement_title: title, achievement_metadata: "", receiver_user_record_vec: i === 2 && claimed
      ? [{receiver_user_type_hash: user.cellOutput.type!.hash(), granted_at: grantedAt}] : [],
  }));
  const definitionCell = ccc.Cell.from({outPoint: {txHash: h(88), index: 0},
    cellOutput: {capacity: ccc.fixedPointFrom(1000), lock: scope.protocolCell.cellOutput.lock, type},
    outputData: ccc.hexFrom(AchievementDataVec.encode(definitions))});
  const read = jest.mocked(readQaFirstSubmissionEligibility);
  read.mockReset().mockResolvedValue({scope, definitionCell, userCell: user,
    eligibility: qaFirstSubmissionEligibility(scope, definitionCell, user)});
  rpc.getCellLiveNoCache.mockImplementation(async point => user.outPoint.eq(point) ? user : definitionCell);
  const classes = ["first-submission", "first-quest-win", "telegram-verification"] as const;
  const source: ProfileBadgeResult = {definitionsStatus: "ready", eligibilityUnavailableReason: "Unknown", badges:
    titles.map((title, i) => ({
      id: type.hash() + ":" + i, title, classification: classes[i], description: null, metadataNeventId: "", image: {kind: "none"},
      claimed: i === 2 && claimed, claimedAt: i === 2 && claimed ? Number(grantedAt * 1000n) : null,
      claimable: i === 2 && claimed ? false : null,
    }))};
  const target = {address: scope.address, lockHash: scope.lockHash};
  const controller = new AbortController();
  return {source, rpc, user, definitionCell, definitions, target, controller, read,
    verify: () => verifyQaTelegramBadge(source, scope.client, scope.protocolCell, target, controller.signal)};
}

it("adds only the confirmed verification block time to a matching claimed badge", async () => {
  const {source, verify, rpc} = await registry();
  const result = await verify();
  expect(result.badges[2]).toEqual({...source.badges[2], earnedAt: Number(block.timestamp)});
  expect(result.badges[2].claimable).toBe(false);
  expect(result.badges[2].claimedAt).not.toBe(result.badges[2].earnedAt);
  expect(source.badges[2].earnedAt).toBeUndefined();
  expect(result.badges[0]).toBe(source.badges[0]);
  expect(result.badges[1]).toBe(source.badges[1]);
  expect(result.eligibilityUnavailableReason).toBe(source.eligibilityUnavailableReason);
  expect(rpc.getTransactionNoCache).toHaveBeenCalledWith(txHash);
});

it("leaves the verified unclaimed flow intact and never reopens an existing grant", async () => {
  const fresh = await registry(false);
  expect((await fresh.verify()).badges[2]).toMatchObject({claimed: false, claimable: true, claimedAt: null});
  const stale = await registry();
  Object.assign(stale.source.badges[2], {claimed: false, claimedAt: null, claimable: null});
  await expect(stale.verify()).resolves.toBe(stale.source);
  expect(stale.rpc.getTransactionNoCache).not.toHaveBeenCalled();
});

it.each(["wrong wallet", "wrong registry", "wrong slot", "wrong receiver", "changed grant", "missing date",
  "stale registry", "changed block time", "RPC error", "cancelled"])(
  "preserves the original claimed result without an earned time for %s", async mode => {
    const {source, verify, rpc, target, definitions, definitionCell, user, controller} = await registry();
    if (mode === "wrong wallet") target.lockHash = h(9);
    if (mode === "wrong registry") source.badges[0].id = "foreign:0";
    if (mode === "wrong slot") source.badges[2].classification = "first-quest-win";
    if (mode === "wrong receiver") {
      definitions[2].receiver_user_record_vec[0].receiver_user_type_hash = h(77);
      definitionCell.outputData = ccc.hexFrom(AchievementDataVec.encode(definitions));
    }
    if (mode === "changed grant") source.badges[2].claimedAt! += 1000;
    if (mode === "missing date") source.badges[2].claimedAt = null;
    if (mode === "stale registry") rpc.getCellLiveNoCache.mockResolvedValueOnce(user).mockResolvedValueOnce(undefined);
    if (mode === "changed block time") rpc.getHeaderByNumberNoCache.mockResolvedValue({...block, timestamp: block.timestamp + 1n});
    if (mode === "RPC error") rpc.getTransactionNoCache.mockRejectedValue(Error("Unavailable"));
    if (mode === "cancelled") controller.abort();
    await expect(verify()).resolves.toBe(source);
    expect(source.badges[2]).toMatchObject({claimed: true, claimable: false});
    expect(source.badges[2].earnedAt).toBeUndefined();
  });

it("refuses a grant before the verified block even when the displayed grant time matches", async () => {
  const {source, verify} = await registry(true, block.timestamp / 1000n - 1n);
  await expect(verify()).resolves.toBe(source);
});
