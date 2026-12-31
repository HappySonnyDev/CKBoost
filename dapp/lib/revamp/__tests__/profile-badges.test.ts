import { ccc } from "@ckb-ccc/connector-react";
import { AchievementDataVec, ConnectedTypeID, ProtocolData } from "ssri-ckboost/types";
import { BADGE_ELIGIBILITY_UNAVAILABLE, readProfileBadges } from "../profile-badges";

jest.mock("@ckb-ccc/connector-react", () => ({ ccc: jest.requireActual("@ckb-ccc/core") }));
jest.mock("ssri-ckboost", () => ({ createScopedLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }) }), { virtual: true });
const mockLegacyService = jest.fn((..._args: unknown[]) => { throw new Error("The legacy service must not be used."); });
jest.mock("@/lib/services/achievement-service", () => ({ AchievementService: (...args: unknown[]) => mockLegacyService(...args) }));

const hash = (byte: string) => `0x${byte.repeat(32)}` as ccc.Hex;
const lock = ccc.Script.from({ codeHash: hash("11"), hashType: "type", args: hash("12") });
const address = new ccc.Address(lock, "ckt").toString();
const protocolType = ccc.Script.from({ codeHash: hash("21"), hashType: "type", args: hash("22") });
const protocolHash = protocolType.hash(), userCode = hash("31"), achievementCode = hash("41");
const connected = (id: ccc.Hex, protocol = protocolHash) => ccc.hexFrom(ConnectedTypeID.encode({ type_id: id, connected_key: protocol }));
function cell(code: ccc.Hex, id: ccc.Hex, protocol = protocolHash, outputData: ccc.Hex = "0x", wallet = lock) {
  return ccc.Cell.from({ outPoint: { txHash: id, index: 0 }, cellOutput: { capacity: ccc.fixedPointFrom(600), lock: wallet, type: { codeHash: code, hashType: "type", args: connected(id, protocol) } }, outputData });
}
function fixture(options: { claimed?: boolean; grantedAt?: bigint; empty?: boolean; foreignRecord?: boolean; registered?: ccc.Hex[] } = {}) {
  const user = cell(userCode, hash("32"));
  const foreignUser = cell(userCode, hash("33"), hash("24"));
  const definitions = cell(achievementCode, hash("42"), protocolHash, ccc.hexFrom(AchievementDataVec.encode(options.empty ? [] : [{
    achievement_title: "First Submission", achievement_metadata: "nevent1actual-chain-reference",
    receiver_user_record_vec: options.claimed ? [{ receiver_user_type_hash: (options.foreignRecord ? foreignUser : user).cellOutput.type!.hash(), granted_at: options.grantedAt ?? 1_795_162_000_000n }] : [],
  }])));
  const protocolData = {
    campaigns_approved: [], tippings_approved: [], endorsers_whitelist: [], last_updated: 1_795_162_000,
    tipping_config: { approval_requirement_thresholds: [1000], expiration_duration: 2592000 },
    protocol_config: { admin_lock_hash_vec: [lock.hash()], streak_bonus_interval: 0, streak_bonus_amount: 0,
      achievement_type_hashes: options.registered ?? [definitions.cellOutput.type!.hash()],
      script_code_hashes: {
        ckb_boost_protocol_type_code_hash: protocolType.codeHash, ckb_boost_protocol_lock_code_hash: hash("25"),
        ckb_boost_campaign_type_code_hash: hash("26"), ckb_boost_funding_lock_code_hash: hash("27"),
        ckb_boost_user_type_code_hash: userCode, ckb_boost_points_udt_type_code_hash: hash("28"),
        ckb_boost_tipping_type_code_hash: hash("29"), ckb_boost_achievement_type_code_hash: achievementCode,
        accepted_udt_type_scripts: [], accepted_dob_type_scripts: [],
      },
    },
  };
  const protocolCell = ccc.Cell.from({ outPoint: { txHash: hash("23"), index: 0 }, cellOutput: { capacity: ccc.fixedPointFrom(1000), lock, type: protocolType }, outputData: ccc.hexFrom(ProtocolData.encode(protocolData)) });
  const definitionQuery = jest.fn(async () => ({ cells: [definitions], lastCursor: "done" }));
  const userQuery = jest.fn(async () => ({ cells: [foreignUser, user], lastCursor: "done" }));
  const client = {
    addressPrefix: "ckt",
    findCellsPaged: jest.fn(async (key: { scriptType: string }) => key.scriptType === "type" ? definitionQuery() : userQuery()),
    getTransaction: jest.fn(async () => ({ blockNumber: 1n })),
    sendTransaction: jest.fn(),
  } as unknown as ccc.Client;
  return { user, foreignUser, definitions, protocolCell, protocolData, definitionQuery, userQuery, client, options: { client, protocolCell, identity: { address, lockHash: lock.hash() } } };
}

beforeEach(() => {
  jest.clearAllMocks();
});

it("classifies First Quest Win without inferring eligibility or earned time from a title", async () => {
  const {options, definitions, user} = fixture({claimed: true});
  const rows = AchievementDataVec.decode(definitions.outputData);
  rows.push({achievement_title: "First Quest Win", achievement_metadata: "", receiver_user_record_vec: []});
  definitions.outputData = ccc.hexFrom(AchievementDataVec.encode(rows));
  const unclaimed = await readProfileBadges(options);
  expect(unclaimed.badges[1]).toMatchObject({classification:"first-quest-win", claimed:false, claimable:null});
  expect(unclaimed.eligibilityUnavailableReason).toBe(BADGE_ELIGIBILITY_UNAVAILABLE);
  rows[1].receiver_user_record_vec.push({receiver_user_type_hash: user.cellOutput.type!.hash(), granted_at: 1_797_420_000n});
  definitions.outputData = ccc.hexFrom(AchievementDataVec.encode(rows));
  const claimed = await readProfileBadges(options);
  expect(claimed.badges[1]).toMatchObject({claimed:true, claimedAt:1_797_420_000_000, claimable:false});
  expect(claimed.badges[1].earnedAt).toBeUndefined();
  expect(claimed.eligibilityUnavailableReason).toBeNull();
});

it("uses actual current-protocol receiver records and normalizes a real 13-digit timestamp", async () => {
  const { options, client } = fixture({ claimed: true });
  const result = await readProfileBadges(options);
  expect(result.badges).toEqual([expect.objectContaining({ title: "First Submission", claimed: true, claimedAt: 1_795_162_000_000, claimable: false, image: { kind: "none" }, description: null, classification: "first-submission" })]);
  expect(result.eligibilityUnavailableReason).toBeNull();
  expect(result.definitionsStatus).toBe("ready");
  // The newer foreign protocol is excluded before a latest-user/history lookup.
  expect(client.getTransaction).not.toHaveBeenCalled();
  expect(client.findCellsPaged).toHaveBeenCalledWith(expect.objectContaining({ filter: { script: { codeHash: userCode, hashType: "type", args: "0x" } } }), "asc", 100, undefined);
  expect(client.sendTransaction).not.toHaveBeenCalled();
});

it("preserves legacy seconds, while an invalid date does not erase a proven receiver record", async () => {
  const valid = fixture({ claimed: true, grantedAt: 1_795_162_000n });
  expect((await readProfileBadges(valid.options)).badges[0].claimedAt).toBe(1_795_162_000_000);
  const invalid = fixture({ claimed: true, grantedAt: 2n ** 64n - 1n });
  expect((await readProfileBadges(invalid.options)).badges[0]).toMatchObject({ claimed: true, claimedAt: null, claimable: false });
});

it("does not convert a foreign protocol's receiver record into claimed or fabricate eligibility", async () => {
  const { options } = fixture({ claimed: true, foreignRecord: true });
  const result = await readProfileBadges(options);
  expect(result.badges[0]).toMatchObject({ claimed: false, claimedAt: null, claimable: null });
  expect(result.eligibilityUnavailableReason).toBe(BADGE_ELIGIBILITY_UNAVAILABLE);
  expect(mockLegacyService).not.toHaveBeenCalled();
});

it("keeps an actually empty definition vector empty without querying users or manufacturing badges", async () => {
  const { options, userQuery } = fixture({ empty: true });
  expect(await readProfileBadges(options)).toEqual({ definitionsStatus: "ready", badges: [], eligibilityUnavailableReason: null });
  expect(userQuery).not.toHaveBeenCalled();
});

it("rejects wrong-protocol, noncanonical or wrong-code definitions returned by an indexer", async () => {
  const { options, definitions, definitionQuery } = fixture();
  const wrongProtocol = definitions.clone(); wrongProtocol.cellOutput.type!.args = connected(hash("42"), hash("ff"));
  const wrongCode = definitions.clone(); wrongCode.cellOutput.type!.codeHash = hash("ee");
  const wrongHashType = definitions.clone(); wrongHashType.cellOutput.type!.hashType = "data1";
  const malformed = definitions.clone(); malformed.cellOutput.type!.args = `${definitions.cellOutput.type!.args}00` as ccc.Hex;
  for (const result of [wrongProtocol, wrongCode, wrongHashType, malformed]) {
    definitionQuery.mockResolvedValueOnce({ cells: [result], lastCursor: "done" });
    await expect(readProfileBadges(options)).rejects.toThrow("registered badge definitions are unavailable");
  }
});

it("excludes another wallet and a malformed matching user, even when the receiver references it", async () => {
  const { options, user, userQuery } = fixture({ claimed: true });
  user.cellOutput.lock = ccc.Script.from({ codeHash: hash("71"), hashType: "type", args: "0x" });
  const badType = user.clone(); badType.outPoint.txHash = hash("35"); badType.cellOutput.lock = lock; badType.cellOutput.type!.hashType = "data1";
  userQuery.mockResolvedValue({ cells: [user, badType], lastCursor: "done" });
  expect((await readProfileBadges(options)).badges[0]).toMatchObject({ claimed: false, claimable: null });
});

it("fails as unknown rather than choosing an arbitrary receiver when duplicate current users cannot be ordered", async () => {
  const { options, user, userQuery, client } = fixture({ claimed: true });
  const duplicate = cell(userCode, hash("34"));
  userQuery.mockResolvedValue({ cells: [user, duplicate], lastCursor: "done" });
  jest.mocked(client.getTransaction).mockRejectedValue(new Error("RPC offline"));
  await expect(readProfileBadges(options)).rejects.toThrow("RPC offline");
});

it("fails as ambiguous for two current User profiles in the latest block", async () => {
  const { options, user, userQuery } = fixture({ claimed: true });
  userQuery.mockResolvedValue({ cells: [user, cell(userCode, hash("34"))], lastCursor: "done" });
  await expect(readProfileBadges(options)).rejects.toThrow("ambiguous");
});

function unrelatedPage(code: ccc.Hex, page: number) {
  return Array.from({length: 100}, (_, i) =>
    cell(code, ccc.hexFrom(ccc.numToBytes(page * 100 + i, 32)), hash("24")));
}

it("follows definitions and receiver indexes past 20 pages and coalesces simultaneous reads", async () => {
  const {options, definitionQuery, userQuery} = fixture({claimed: true});
  for (let page = 0; page < 20; page++) {
    definitionQuery.mockResolvedValueOnce({cells: unrelatedPage(achievementCode, page), lastCursor: String(page)});
    userQuery.mockResolvedValueOnce({cells: unrelatedPage(userCode, page), lastCursor: String(page)});
  }
  const results = await Promise.all([readProfileBadges(options), readProfileBadges(options)]);
  for (const result of results) expect(result.badges[0]).toMatchObject({claimed: true, claimable: false});
  expect(definitionQuery).toHaveBeenCalledTimes(21);
  expect(userQuery).toHaveBeenCalledTimes(21);
});

it("rejects a cursor cycle even when all badge cells are distinct", async () => {
  const {options, definitionQuery, userQuery} = fixture();
  for (const [page, lastCursor] of ["A","B","A"].entries()) {
    definitionQuery.mockResolvedValueOnce({cells: unrelatedPage(achievementCode, page), lastCursor});
  }
  await expect(readProfileBadges(options)).rejects.toThrow("did not finish");
  expect(userQuery).not.toHaveBeenCalled();
});

it("stops a receiver scan after an account switch", async () => {
  const {options, userQuery} = fixture({claimed: true});
  let current = true;
  userQuery.mockImplementationOnce(async () => {
    current = false;
    return {cells: unrelatedPage(userCode, 0), lastCursor: "next"};
  });
  await expect(readProfileBadges({...options, isCurrent: () => current})).rejects.toThrow("wallet or protocol changed");
  expect(userQuery).toHaveBeenCalledTimes(1);
});

it("does not publish receiver status after repeated or nonterminal pagination", async () => {
  const { options, user, userQuery } = fixture({ claimed: true });
  userQuery.mockResolvedValue({ cells: [user, user], lastCursor: "done" });
  await expect(readProfileBadges(options)).rejects.toThrow("repeated a cell");
  const fullPage = Array.from({ length: 100 }, (_, index) => cell(userCode, `0x${index.toString(16).padStart(64, "0")}`));
  userQuery.mockResolvedValue({ cells: fullPage, lastCursor: "" });
  await expect(readProfileBadges(options)).rejects.toThrow("did not finish");
});

it("does not read definitions for a mismatched wallet identity and stops after scope changes", async () => {
  const { options, client } = fixture();
  await expect(readProfileBadges({ ...options, identity: { address, lockHash: hash("99") } })).rejects.toThrow("identity could not");
  expect(client.findCellsPaged).not.toHaveBeenCalled();
  await expect(readProfileBadges({ ...options, isCurrent: () => false })).rejects.toThrow("changed");
  expect(client.findCellsPaged).not.toHaveBeenCalled();
});

it("treats an explicitly empty protocol registry as unconfigured without any chain reads or legacy service", async () => {
  const { options, client } = fixture({ registered: [] });
  expect(ProtocolData.decode(options.protocolCell.outputData).protocol_config.achievement_type_hashes).toEqual([]);
  expect(await readProfileBadges(options)).toEqual({ definitionsStatus: "not-configured", badges: [], eligibilityUnavailableReason: null });
  expect(client.findCellsPaged).not.toHaveBeenCalled();
  expect(client.getTransaction).not.toHaveBeenCalled();
  expect(client.sendTransaction).not.toHaveBeenCalled();
  expect(mockLegacyService).not.toHaveBeenCalled();
});

it("keeps registered-but-missing and RPC failure as errors rather than unconfigured", async () => {
  const { options, definitionQuery, userQuery } = fixture();
  definitionQuery.mockResolvedValue({ cells: [], lastCursor: "done" });
  await expect(readProfileBadges(options)).rejects.toThrow("registered badge definitions are unavailable");
  definitionQuery.mockRejectedValue(new Error("RPC offline"));
  await expect(readProfileBadges(options)).rejects.toThrow("RPC offline");
  expect(userQuery).not.toHaveBeenCalled();
});

it("requires every registered full type and ignores unregistered same-code definitions", async () => {
  const f = fixture({ claimed: true });
  const second = cell(achievementCode, hash("43"), protocolHash, ccc.hexFrom(AchievementDataVec.encode([{ achievement_title: "Another published badge", achievement_metadata: "nevent-another", receiver_user_record_vec: [] }])));
  const unregistered = cell(achievementCode, hash("44"), protocolHash, f.definitions.outputData);
  f.protocolData.protocol_config.achievement_type_hashes.push(second.cellOutput.type!.hash());
  f.protocolCell.outputData = ccc.hexFrom(ProtocolData.encode(f.protocolData));
  f.definitionQuery.mockResolvedValue({ cells: [unregistered, f.definitions], lastCursor: "done" });
  await expect(readProfileBadges(f.options)).rejects.toThrow("registered badge definitions are unavailable");
  f.definitionQuery.mockResolvedValue({ cells: [unregistered, f.definitions, second], lastCursor: "done" });
  const result = await readProfileBadges(f.options);
  expect(result.badges.map(badge => badge.title)).toEqual(["First Submission", "Another published badge"]);
  expect(result.badges.map(badge => badge.id)).toEqual([`${f.definitions.cellOutput.type!.hash()}:0`, `${second.cellOutput.type!.hash()}:0`]);
  expect(result.eligibilityUnavailableReason).toBe(BADGE_ELIGIBILITY_UNAVAILABLE);
});

it("rejects duplicate live registries, corrupt data and unfinished definition pagination", async () => {
  const { options, definitions, definitionQuery } = fixture();
  const duplicate = definitions.clone(); duplicate.outPoint.txHash = hash("45");
  definitionQuery.mockResolvedValue({ cells: [definitions, duplicate], lastCursor: "done" });
  await expect(readProfileBadges(options)).rejects.toThrow("Multiple live cells");
  const corrupt = definitions.clone(); corrupt.outputData = "0x";
  definitionQuery.mockResolvedValue({ cells: [corrupt], lastCursor: "done" });
  await expect(readProfileBadges(options)).rejects.toThrow();
  definitionQuery.mockResolvedValue({ cells: [definitions, definitions], lastCursor: "done" });
  await expect(readProfileBadges(options)).rejects.toThrow("repeated a cell");
  const fullPage = Array.from({ length: 100 }, (_, index) => cell(achievementCode, `0x${index.toString(16).padStart(64, "0")}`));
  definitionQuery.mockResolvedValue({ cells: fullPage, lastCursor: "" });
  await expect(readProfileBadges(options)).rejects.toThrow("did not finish");
});
