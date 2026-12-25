import { ccc } from "@ckb-ccc/connector-react";
import { AchievementDataVec, ConnectedTypeID, ProtocolData, UserData } from "ssri-ckboost/types";
import publicQa from "@/config/qa/ckboost-testnet-admin-v4.json";
import { readQaFirstSubmissionEligibility } from "../qa-achievements-reader";
import { QA_ACHIEVEMENTS_OWNER, QA_ACHIEVEMENTS_PROTOCOL } from "../qa-achievements-model";
import { runDiscoveryRequest } from "../discovery-loader";

jest.mock("@ckb-ccc/connector-react", () => ({ ccc: jest.requireActual("@ckb-ccc/core") }));
let mockRuntime: unknown = publicQa;
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({ getIsolatedRuntime: () => mockRuntime }));
const h = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as ccc.Hex;
const code = (name: keyof typeof publicQa.current.testnet) => publicQa.current.testnet[name]!.typeHash as ccc.Hex;
const connected = (id: ccc.Hex, protocol = QA_ACHIEVEMENTS_PROTOCOL) => ccc.hexFrom(ConnectedTypeID.encode({ type_id: id, connected_key: protocol }));
const key = (p: ccc.OutPointLike) => ccc.hexFrom(ccc.OutPoint.from(p).toBytes());
const copy = (c: ccc.Cell) => ccc.Cell.from({ outPoint: ccc.OutPoint.fromBytes(c.outPoint.toBytes()), cellOutput: ccc.CellOutput.fromBytes(c.cellOutput.toBytes()), outputData: c.outputData });
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { promise, resolve }; }

// Real public QA script identities and real CCC/Molecule encoding. These parent
// transactions are deliberately synthetic offline fixtures, not chain evidence.
function fixture(options: { submitted?: boolean; claimed?: boolean } = {}) {
  let sequence = 100;
  const parents = new Map<string, ccc.ClientTransactionResponse>(), lives = new Map<string, ccc.Cell>();
  const header = (number: bigint) => ({ number, hash: h(Number(number) + 10000), timestamp: 1_796_000_000_000n } as ccc.ClientBlockHeader);
  function state(output: ccc.CellOutputLike, outputData: ccc.Hex, blockNumber = 10n) {
    const transaction = ccc.Transaction.from({ inputs: [{ previousOutput: { txHash: h(++sequence), index: 0 } }], outputs: [output], outputsData: [outputData] });
    parents.set(transaction.hash(), { transaction, status: "committed", blockNumber, blockHash: header(blockNumber).hash } as ccc.ClientTransactionResponse);
    const cell = ccc.Cell.from({ outPoint: { txHash: transaction.hash(), index: 0 }, cellOutput: transaction.outputs[0], outputData });
    lives.set(key(cell.outPoint), cell); return cell;
  }
  const walletLock = ccc.Script.from({ codeHash: h(9), hashType: "type", args: `0x${"12".repeat(22)}` });
  const ownerLock = ccc.Script.from({ codeHash: code("ckboostProtocolLock"), hashType: "type", args: connected(QA_ACHIEVEMENTS_OWNER) });
  const userData = { verification_data: { telegram_personal_chat_id: 0, identity_verification_data: "0x" },
    total_points_earned: 0, last_activity_timestamp: 1_796_000_000, profile_data: [], last_bonus_streak_at: 0,
    submission_records: options.submitted === false ? [] : [{ campaign_type_id: h(200), quest_id: 1,
      submission_timestamp: 1_795_000_000, submission_content: "nevent1offline-signed-content-reference" }] };
  const user = state({ capacity: ccc.fixedPointFrom(1000), lock: walletLock,
    type: { codeHash: code("ckboostUserType"), hashType: "type", args: connected(h(201)) } }, ccc.hexFrom(UserData.encode(userData)), 11n);
  const definitions = [{ achievement_title: "First Submission", achievement_metadata: "",
    receiver_user_record_vec: options.claimed ? [{ receiver_user_type_hash: user.cellOutput.type!.hash(), granted_at: 1_796_000_000_000n }] : [] }];
  const definition = state({ capacity: ccc.fixedPointFrom(1000), lock: ownerLock,
    type: { codeHash: code("ckboostAchievementType"), hashType: "type", args: connected(h(202)) } }, ccc.hexFrom(AchievementDataVec.encode(definitions)), 12n);
  const data = { campaigns_approved: [], tippings_approved: [], endorsers_whitelist: [], last_updated: 1_796_000_000,
    tipping_config: { approval_requirement_thresholds: [1000], expiration_duration: 86400 },
    protocol_config: { admin_lock_hash_vec: [QA_ACHIEVEMENTS_OWNER], streak_bonus_interval: 0, streak_bonus_amount: 0,
      achievement_type_hashes: [definition.cellOutput.type!.hash()], script_code_hashes: {
        ckb_boost_protocol_type_code_hash: publicQa.protocol.typeScript.codeHash,
        ckb_boost_protocol_lock_code_hash: code("ckboostProtocolLock"), ckb_boost_campaign_type_code_hash: code("ckboostCampaignType"),
        ckb_boost_funding_lock_code_hash: code("ckboostFundingLock"), ckb_boost_user_type_code_hash: code("ckboostUserType"),
        ckb_boost_points_udt_type_code_hash: code("ckboostPointsUdt"), ckb_boost_tipping_type_code_hash: code("ckboostTippingType"),
        ckb_boost_achievement_type_code_hash: code("ckboostAchievementType"), accepted_udt_type_scripts: [], accepted_dob_type_scripts: [],
      } } };
  let protocol = state({ capacity: ccc.fixedPointFrom(2000), lock: ownerLock, type: publicQa.protocol.typeScript as ccc.ScriptLike }, ccc.hexFrom(ProtocolData.encode(data)), 13n);
  let protocolRows = [protocol], definitionRows = [definition], userRows = [user];
  const pages = jest.fn(async (search: Parameters<ccc.Client["findCellsPagedNoCache"]>[0]) => ({
    cells: search.scriptType === "lock" ? userRows : ccc.Script.from(search.script).eq(publicQa.protocol.typeScript as ccc.ScriptLike) ? protocolRows : definitionRows,
    lastCursor: "end",
  }));
  const parent = jest.fn(async (hash: ccc.Hex) => parents.get(hash));
  const live = jest.fn(async (p: ccc.OutPointLike) => { const cell = lives.get(key(p)); return cell ? copy(cell) : undefined; });
  const canonicalHeader = jest.fn(async (number: ccc.NumLike) => header(ccc.numFrom(number)));
  const forbidden = () => { throw Error("Cached, server, wallet, SSRI or write APIs must not be used"); };
  const client = { url: "https://testnet.ckbapp.dev/", addressPrefix: "ckt", findCellsPagedNoCache: pages,
    getTransactionNoCache: parent, getCellLiveNoCache: live, getHeaderByNumberNoCache: canonicalHeader,
    findCellsPaged: jest.fn(forbidden), getTransaction: jest.fn(forbidden), getCellLive: jest.fn(forbidden),
    sendTransaction: jest.fn(forbidden), sendTransactionNoCache: jest.fn(forbidden), estimateCycles: jest.fn(forbidden),
  } as unknown as ccc.Client;
  const targetAddress = ccc.Address.fromScript(walletLock, client).toString();
  function protocolUpdate(mutate: (value: ReturnType<typeof ProtocolData.decode>) => void) {
    const next = ProtocolData.decode(protocol.outputData); mutate(next); lives.delete(key(protocol.outPoint));
    protocol = state(protocol.cellOutput, ccc.hexFrom(ProtocolData.encode(next)), 14n); protocolRows = [protocol];
    return protocol;
  }
  return { client, targetAddress, user, definition, userData, data, parents, lives, header, state, pages, parent, live, canonicalHeader,
    walletLock, ownerLock, protocol: () => protocol, protocolUpdate,
    setProtocolRows: (rows: ccc.Cell[]) => { protocolRows = rows; },
    setDefinitionRows: (rows: ccc.Cell[]) => { definitionRows = rows; },
    setUserRows: (rows: ccc.Cell[]) => { userRows = rows; },
    read: (extra: Partial<Parameters<typeof readQaFirstSubmissionEligibility>[0]> = {}) => readQaFirstSubmissionEligibility({ client, targetAddress, ...extra }),
  };
}
beforeEach(() => { mockRuntime = publicQa; jest.clearAllMocks(); });

test("reads real QA full-script identities and canonical/live proofs for an explicit contributor, without requiring that contributor to be Admin", async () => {
  const f = fixture(), result = await f.read();
  expect(result.scope.address).toBe(f.targetAddress); expect(result.scope.lockHash).toBe(f.walletLock.hash());
  expect(result.eligibility).toMatchObject({ eligible: true, reason: "eligible", submissionCount: 1,
    protocolHash: QA_ACHIEVEMENTS_PROTOCOL, userTypeHash: f.user.cellOutput.type!.hash(), definitionTypeHash: f.definition.cellOutput.type!.hash() });
  expect(result.scope.protocol.protocol_config.admin_lock_hash_vec).not.toContain(result.scope.lockHash);
  expect(f.pages.mock.calls[0]).toEqual([expect.objectContaining({ scriptType: "type", scriptSearchMode: "exact", withData: true }), "asc", 2]);
  for (const cell of [f.protocol(), f.definition, f.user]) expect(f.live).toHaveBeenCalledWith(cell.outPoint, true, true);
  expect(f.parent).toHaveBeenCalledTimes(3); // Per-read parent dedup; end proof rechecks live/header.
  for (const method of [f.client.findCellsPaged, f.client.getTransaction, f.client.getCellLive, f.client.sendTransaction, f.client.sendTransactionNoCache, f.client.estimateCycles]) expect(method).not.toHaveBeenCalled();
  f.user.outputData = "0x"; f.definition.outputData = "0x"; f.protocol().outputData = "0x";
  expect(result.userCell.outputData).not.toBe("0x"); expect(result.definitionCell.outputData).not.toBe("0x"); expect(result.scope.protocolCell.outputData).not.toBe("0x");
});

test.each(["no-submissions", "already-claimed"] as const)("returns accurate %s rather than throwing or inventing eligibility", async reason => {
  const f = fixture({ submitted: reason !== "no-submissions", claimed: reason === "already-claimed" });
  expect((await f.read()).eligibility).toMatchObject({ eligible: false, reason });
});

test("fails before enumeration for the wrong runtime, endpoint, network, missing uncached API, or malformed target", async () => {
  const f = fixture(); mockRuntime = null; await expect(f.read()).rejects.toThrow(/isolated QA/); mockRuntime = publicQa;
  for (const targetAddress of ["gp89", "ckb1invalid", "ckt1invalid", ""]) await expect(f.read({ targetAddress })).rejects.toThrow();
  for (const change of [(c: ccc.Client) => { Object.defineProperty(c, "url", { value: "https://example.com/" }); },
    (c: ccc.Client) => { Object.defineProperty(c, "addressPrefix", { value: "ckb" }); },
    (c: ccc.Client) => { Object.defineProperty(c, "getTransactionNoCache", { value: undefined }); }]) {
    const other = fixture(); change(other.client); await expect(other.read()).rejects.toThrow(); expect(other.pages).not.toHaveBeenCalled();
  }
  expect(f.pages).not.toHaveBeenCalled();
});

test.each(["absent", "duplicate", "wrong-script"])("rejects %s current Protocol instead of falling back to a shared namespace", async mode => {
  const f = fixture(), other = copy(f.protocol()); other.outPoint.index = 1n;
  if (mode === "wrong-script") other.cellOutput.type!.args = h(230);
  f.setProtocolRows(mode === "absent" ? [] : mode === "duplicate" ? [f.protocol(), other] : [other]);
  await expect(f.read()).rejects.toThrow(/current QA Protocol/); expect(f.parent).not.toHaveBeenCalled();
});

test.each(["not-configured", "unregistered", "duplicate-state", "multiple-first", "missing-first", "wrong-lock", "noncanonical-data"])("rejects definition %s", async mode => {
  const f = fixture();
  if (mode === "not-configured") f.protocolUpdate(d => { d.protocol_config.achievement_type_hashes = []; });
  if (mode === "unregistered") f.protocolUpdate(d => { d.protocol_config.achievement_type_hashes = [h(231)]; });
  if (mode === "duplicate-state") { const d = copy(f.definition); d.outPoint.index = 1n; f.setDefinitionRows([f.definition, d]); }
  if (mode === "multiple-first") {
    const d = f.state({ ...f.definition.cellOutput, type: { ...f.definition.cellOutput.type!, args: connected(h(232)) } }, f.definition.outputData, 12n);
    f.protocolUpdate(p => { p.protocol_config.achievement_type_hashes.push(d.cellOutput.type!.hash()); }); f.setDefinitionRows([f.definition, d]);
  }
  if (mode === "missing-first") {
    const d = f.state(f.definition.cellOutput, ccc.hexFrom(AchievementDataVec.encode([{ achievement_title: "Telegram Verification", achievement_metadata: "", receiver_user_record_vec: [] }])), 12n);
    f.setDefinitionRows([d]);
  }
  if (mode === "wrong-lock") { const d = copy(f.definition); d.cellOutput.lock = f.walletLock; f.setDefinitionRows([d]); }
  if (mode === "noncanonical-data") { const d = copy(f.definition); d.outputData = `${d.outputData}00`; f.setDefinitionRows([d]); }
  await expect(f.read()).rejects.toThrow(/configured|registered|Multiple|ambiguous|publishes|locked|canonical|Molecule|size|length/i);
});

test("ignores unregistered/foreign definitions and foreign/wrong-code/wrong-wallet Users instead of attributing their submissions to the target", async () => {
  const f = fixture(), foreignDefinition = copy(f.definition); foreignDefinition.outPoint = ccc.OutPoint.from({ txHash: h(299), index: 2 });
  foreignDefinition.cellOutput.type!.args = connected(h(233), h(234));
  f.setDefinitionRows([foreignDefinition, f.definition]);
  const foreignUser = copy(f.user); foreignUser.outPoint.index = 3n; foreignUser.cellOutput.type!.args = connected(h(235), h(236));
  const wrongCode = copy(f.user); wrongCode.outPoint.index = 4n; wrongCode.cellOutput.type!.codeHash = h(237);
  const wrongWallet = copy(f.user); wrongWallet.outPoint.index = 5n; wrongWallet.cellOutput.lock = f.ownerLock;
  f.setUserRows([foreignUser, wrongCode, wrongWallet, f.user]);
  expect((await f.read()).userCell.outPoint.eq(f.user.outPoint)).toBe(true);
  expect(f.parent).not.toHaveBeenCalledWith(foreignDefinition.outPoint.txHash);
});

test.each(["absent", "duplicate", "foreign-only", "malformed-data"])("rejects User %s without selecting an arbitrary newest record", async mode => {
  const f = fixture(), other = copy(f.user); other.outPoint.index = 1n;
  if (mode === "absent") f.setUserRows([]);
  if (mode === "duplicate") f.setUserRows([f.user, other]);
  if (mode === "foreign-only") { other.cellOutput.type!.args = connected(h(238), h(239)); f.setUserRows([other]); }
  if (mode === "malformed-data") {
    const user = f.state(f.user.cellOutput, `${f.user.outputData}00`, 11n); f.setUserRows([user]);
  }
  await expect(f.read()).rejects.toThrow(/User|canonical|size|length/i);
});

test.each(["missing-parent", "pending-parent", "wrong-body", "wrong-output", "wrong-data", "wrong-header", "spent", "changed-live"])("rejects %s chain evidence", async mode => {
  const f = fixture(), parent = f.parents.get(f.user.outPoint.txHash)!;
  if (mode === "missing-parent") f.parents.delete(f.user.outPoint.txHash);
  if (mode === "pending-parent") parent.status = "pending";
  if (mode === "wrong-body") { parent.transaction = parent.transaction.clone(); parent.transaction.outputs[0].capacity++; }
  if (mode === "wrong-output") { const cell = copy(f.user); cell.cellOutput.capacity++; f.setUserRows([cell]); }
  if (mode === "wrong-data") { const cell = copy(f.user); cell.outputData = ccc.hexFrom(UserData.encode({ ...f.userData, total_points_earned: 100 })); f.setUserRows([cell]); }
  if (mode === "wrong-header") parent.blockHash = h(240);
  if (mode === "spent") f.lives.delete(key(f.user.outPoint));
  if (mode === "changed-live") { const cell = copy(f.user); cell.cellOutput.capacity++; f.lives.set(key(cell.outPoint), cell); }
  await expect(f.read()).rejects.toThrow(/canonical|parent|live|changed/);
});

test("does not return a partial result after a repeated or nonterminal definition page", async () => {
  const f = fixture(), original = f.pages.getMockImplementation()!;
  f.pages.mockImplementation(async search => search.scriptType === "type" && !ccc.Script.from(search.script).eq(publicQa.protocol.typeScript as ccc.ScriptLike)
    ? { cells: Array.from({ length: 100 }, () => f.definition), lastCursor: "repeat" } : original(search));
  await expect(f.read()).rejects.toThrow(/repeated/);
  const other = fixture(), normal = other.pages.getMockImplementation()!;
  const full = Array.from({ length: 100 }, (_, index) => { const cell = copy(other.definition); cell.outPoint.index = BigInt(index); return cell; });
  other.pages.mockImplementation(async search => search.scriptType === "type" && !ccc.Script.from(search.script).eq(publicQa.protocol.typeScript as ccc.ScriptLike)
    ? { cells: full, lastCursor: "" } : normal(search));
  await expect(other.read()).rejects.toThrow(/terminal page/);
});

test("revalidates target enumeration and live prerequisites after the initial proof", async () => {
  for (const kind of ["new-user", "spent-protocol", "changed-header"]) {
    const f = fixture(), original = f.pages.getMockImplementation()!; let queries = 0;
    f.pages.mockImplementation(async search => {
      if (search.scriptType === "lock" && ++queries === 2) {
        if (kind === "new-user") { const cell = copy(f.user); cell.outPoint.index = 1n; f.setUserRows([f.user, cell]); }
        if (kind === "spent-protocol") f.lives.delete(key(f.protocol().outPoint));
        if (kind === "changed-header") f.canonicalHeader.mockResolvedValue({ ...f.header(13n), hash: h(241) });
      }
      return original(search);
    });
    await expect(f.read()).rejects.toThrow(/changed|ambiguous|live/);
  }
});

test("keeps reads independent of four occupied UI Discovery slots", async () => {
  const f = fixture(), gate = deferred<number>(), started = jest.fn();
  const blocked = Array.from({ length: 4 }, () => runDiscoveryRequest(f.client, () => { started(); return gate.promise; }));
  await Promise.resolve(); expect(started).toHaveBeenCalledTimes(4);
  try { expect((await f.read()).eligibility.eligible).toBe(true); }
  finally { gate.resolve(1); await Promise.all(blocked); }
});

test("enforces its own four-read bound and does not use a global cache between complete lookups", async () => {
  const f = fixture(); let inFlight = 0, maximum = 0;
  const extra = Array.from({ length: 6 }, (_, index) => f.state({ ...f.definition.cellOutput,
    type: { ...f.definition.cellOutput.type!, args: connected(h(500 + index)) } },
  ccc.hexFrom(AchievementDataVec.encode([{ achievement_title: `Other ${index}`, achievement_metadata: "", receiver_user_record_vec: [] }])), 12n));
  f.setDefinitionRows([f.definition, ...extra]);
  f.protocolUpdate(data => { data.protocol_config.achievement_type_hashes.push(...extra.map(cell => cell.cellOutput.type!.hash())); });
  function tracked<Args extends unknown[], T>(original: (...args: Args) => Promise<T>) { return async (...args: Args) => {
    maximum = Math.max(maximum, ++inFlight); try { await Promise.resolve(); return await original(...args); } finally { inFlight--; }
  }; }
  f.pages.mockImplementation(tracked(f.pages.getMockImplementation()!));
  f.parent.mockImplementation(tracked(f.parent.getMockImplementation()!));
  f.live.mockImplementation(tracked(f.live.getMockImplementation()!));
  f.canonicalHeader.mockImplementation(tracked(f.canonicalHeader.getMockImplementation()!));
  await f.read(); const parentCalls = f.parent.mock.calls.length; await f.read();
  expect(maximum).toBe(4); expect(f.parent).toHaveBeenCalledTimes(parentCalls * 2);
});

test("stops on transport errors and stale target/wallet guards without cached or server fallback", async () => {
  const f = fixture(); f.parent.mockRejectedValue(Error("RPC unavailable")); await expect(f.read()).rejects.toThrow(/RPC unavailable/);
  const changed = fixture(), guard = jest.fn().mockReturnValue(false);
  await expect(changed.read({ assertCurrent: guard })).rejects.toThrow(/wallet, target or operation changed/); expect(changed.pages).not.toHaveBeenCalled();
  const late = fixture(), original = late.live.getMockImplementation()!; let current = true;
  late.live.mockImplementation(async point => { const value = await original(point); current = false; return value; });
  await expect(late.read({ assertCurrent: () => current })).rejects.toThrow(/wallet, target or operation changed/);
});

test("cancels before reads and ignores a late response after cancellation", async () => {
  const f = fixture(), early = new AbortController(); early.abort(); await expect(f.read({ signal: early.signal })).rejects.toThrow(/cancel/i); expect(f.pages).not.toHaveBeenCalled();
  const cancel = new AbortController(), pendingPage = deferred<Awaited<ReturnType<ccc.Client["findCellsPagedNoCache"]>>>();
  f.pages.mockReturnValue(pendingPage.promise); const promise = f.read({ signal: cancel.signal }); void promise.catch(() => {});
  await Promise.resolve(); await Promise.resolve(); cancel.abort(); await expect(promise).rejects.toThrow(/cancel/i);
  pendingPage.resolve({ cells: [f.protocol()], lastCursor: "end" }); await Promise.resolve(); await Promise.resolve(); expect(f.parent).not.toHaveBeenCalled();
});

test("has a 30-second total deadline even when an uncached transport never settles", async () => {
  jest.useFakeTimers(); try {
    const f = fixture(), pending = deferred<ccc.ClientTransactionResponse | undefined>(); f.parent.mockReturnValue(pending.promise);
    const result = f.read(); void result.catch(() => {}); await jest.advanceTimersByTimeAsync(30_000);
    await expect(result).rejects.toMatchObject({ name: "DiscoveryTimeoutError" });
    pending.resolve(undefined); await Promise.resolve(); await Promise.resolve(); expect(f.pages).toHaveBeenCalledTimes(1);
  } finally { jest.useRealTimers(); }
});

test("First Quest Win may only share the unique registered submission state", async () => {
  const f = fixture();
  await expect(f.read({requireFirstWin: true})).rejects.toThrow(/First Quest Win/);
  const win = {achievement_title: "First Quest Win", achievement_metadata: "", receiver_user_record_vec: []};
  const both = f.state(f.definition.cellOutput, ccc.hexFrom(AchievementDataVec.encode([
    ...AchievementDataVec.decode(f.definition.outputData), win,
  ])));
  f.setDefinitionRows([both]);
  await expect(f.read({requireFirstWin: true})).resolves.toMatchObject({eligibility:{eligible:true}});
  const other = f.state({lock:f.ownerLock, type: {...f.definition.cellOutput.type!,args:connected(h(301))}, capacity: ccc.fixedPointFrom(1000)},
    ccc.hexFrom(AchievementDataVec.encode([win])));
  f.protocolUpdate(protocol => {protocol.protocol_config.achievement_type_hashes.push(other.cellOutput.type!.hash());});
  for (const first of [both, f.definition]) {
    f.setDefinitionRows([first, other]);
    await expect(f.read({requireFirstWin: true})).rejects.toThrow(/must be published once/);
  }
});
