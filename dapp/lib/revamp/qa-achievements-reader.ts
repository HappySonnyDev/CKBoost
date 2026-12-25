import { ccc } from "@ckb-ccc/connector-react";
import { ConnectedTypeID, ProtocolData } from "ssri-ckboost/types";
import { getIsolatedRuntime } from "@/lib/ckb/isolated-runtime.mjs";
import { withProfileDeadline, type ProfileReadScope } from "./profile-model";
import {
  assertQaAchievementsScope, validateQaAchievementDefinition, qaFirstSubmissionEligibility,
  FIRST_SUBMISSION_TITLE, FIRST_QUEST_WIN_TITLE, QA_ACHIEVEMENTS_PROFILE, QA_ACHIEVEMENTS_PROTOCOL,
  type QaFirstSubmissionEligibility,
} from "./qa-achievements-model";

export interface QaFirstSubmissionReadOptions {
  client: ccc.Client;
  /** The connected contributor or an explicit preview target. This is never an
   * authority grant to the caller; the actual registered User must own it. */
  targetAddress: string;
  /** A First Quest Win claim uses the reviewed extension of the same state. */
  requireFirstWin?: boolean;
  assertCurrent?: () => boolean | void | Promise<boolean | void>;
  signal?: AbortSignal;
}
export interface QaFirstSubmissionRead {
  scope: ProfileReadScope;
  definitionCell: ccc.Cell;
  userCell: ccc.Cell;
  eligibility: QaFirstSubmissionEligibility;
}

const PAGE_SIZE = 100, MAX_PAGES = 20, DEADLINE_MS = 30_000, CONCURRENCY = 4;
function assert(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }
function hash(value: ccc.HexLike): ccc.Hex {
  const result = ccc.hexFrom(value).toLowerCase();
  assert(/^0x[0-9a-f]{64}$/.test(result) && !/^0x0{64}$/.test(result), "The achievement query requires complete nonzero identities.");
  return result as ccc.Hex;
}
function copy(cell: ccc.Cell): ccc.Cell {
  return ccc.Cell.from({ outPoint: ccc.OutPoint.fromBytes(cell.outPoint.toBytes()),
    cellOutput: ccc.CellOutput.fromBytes(cell.cellOutput.toBytes()), outputData: cell.outputData });
}
const point = (cell: ccc.Cell) => ccc.hexFrom(cell.outPoint.toBytes());
const same = (a: ccc.Cell | undefined, b: ccc.Cell) => Boolean(a && a.outPoint.eq(b.outPoint) &&
  ccc.hexFrom(a.cellOutput.toBytes()) === ccc.hexFrom(b.cellOutput.toBytes()) && a.outputData === b.outputData);
function qa(client: ccc.Client) {
  const runtime = getIsolatedRuntime();
  assert(runtime?.network === "testnet" && runtime.profileHash === QA_ACHIEVEMENTS_PROFILE &&
    runtime.protocol.typeHash === QA_ACHIEVEMENTS_PROTOCOL && client.addressPrefix === "ckt",
  "First Submission eligibility requires the exact isolated QA profile and Testnet client.");
  const url = new URL(client.url);
  assert(["testnet.ckbapp.dev", "testnet.ckb.dev"].includes(url.hostname) && !url.username && !url.password &&
    !url.port && !url.search && !url.hash &&
    (url.protocol === "https:" && url.pathname === "/" || url.protocol === "wss:" && url.pathname === "/ws"),
  "Eligibility reads require a fixed official Testnet endpoint.");
  assert(typeof client.findCellsPagedNoCache === "function" && typeof client.getTransactionNoCache === "function" &&
    typeof client.getHeaderByNumberNoCache === "function" && typeof client.getCellLiveNoCache === "function",
  "Eligibility requires uncached enumeration, transaction, canonical header and live-cell APIs; no cached fallback is permitted.");
  return runtime;
}

/** Independent public reads: no Discovery queue/cache, eligibility POST, wallet,
 * server key, SSRI execution, transaction building, signing or broadcasting. */
export async function readQaFirstSubmissionEligibility(options: QaFirstSubmissionReadOptions): Promise<QaFirstSubmissionRead> {
  const { client, targetAddress } = options;
  const runtime = qa(client), protocolType = ccc.Script.from(runtime.protocol.typeScript);
  assert(protocolType.hash() === QA_ACHIEVEMENTS_PROTOCOL, "The configured QA Protocol full type identity changed.");
  assert(typeof targetAddress === "string" && targetAddress.trim().startsWith("ckt1"), "Provide the complete target Testnet CKB address.");

  return withProfileDeadline(async active => {
    async function current() {
      assert(!active.aborted, "First Submission eligibility verification was cancelled.");
      assert(options.client === client && options.targetAddress === targetAddress, "The target or read client changed during eligibility verification.");
      assert(await options.assertCurrent?.() !== false, "The wallet, target or operation changed during eligibility verification.");
      assert(!active.aborted, "First Submission eligibility verification was cancelled.");
      qa(client);
    }
    // This semaphore belongs to this one proof. Timed-out UI discovery jobs
    // cannot occupy it, and no more than four physical reads start at once.
    let running = 0;
    const waiting: Array<() => void> = [];
    async function read<T>(operation: () => Promise<T>): Promise<T> {
      await current();
      if (running >= CONCURRENCY) await new Promise<void>(resolve => waiting.push(resolve));
      else running++;
      try { await current(); const result = await operation(); await current(); return result; }
      finally { const next = waiting.shift(); if (next) next(); else running--; }
    }
    const address = await read(() => ccc.Address.fromString(targetAddress.trim(), client));
    const addressText = ccc.Address.fromScript(address.script, client).toString();
    assert(addressText === targetAddress.trim(), "Provide the complete canonical target Testnet CKB address.");
    const walletLock = ccc.Script.fromBytes(address.script.toBytes()), lockHash = walletLock.hash();
    const parents = new Map<string, Promise<ccc.Transaction>>();
    const headers = new Map<string, Promise<ccc.ClientBlockHeader>>();

    function header(number: bigint) {
      const key = number.toString();
      if (!headers.has(key)) headers.set(key, (async () => {
        const result = await read(() => client.getHeaderByNumberNoCache(number));
        assert(result && result.number === number && /^0x[0-9a-f]{64}$/i.test(result.hash), "A canonical parent block header is unavailable or mismatched.");
        return result;
      })());
      return headers.get(key)!;
    }
    function parent(txHash: ccc.Hex): Promise<ccc.Transaction> {
      if (!parents.has(txHash)) parents.set(txHash, (async () => {
        const result = await read(() => client.getTransactionNoCache(txHash));
        assert(result?.status === "committed" && result.blockNumber != null && result.blockNumber >= 0n && result.blockHash,
          "An eligibility Cell's canonical committed parent is unavailable.");
        const transaction = ccc.Transaction.fromBytes(result.transaction.toBytes());
        assert(transaction.hash() === txHash, "An eligibility parent raw transaction body does not match its requested hash.");
        const canonical = await header(result.blockNumber);
        assert(canonical.hash === result.blockHash, "An eligibility parent is not in its canonical block.");
        return transaction;
      })());
      return parents.get(txHash)!;
    }
    async function live(cell: ccc.Cell) {
      const result = await read(() => client.getCellLiveNoCache(cell.outPoint, true, true));
      assert(same(result, cell), "An eligibility prerequisite is no longer live or its exact output/data changed. Retry the read.");
    }
    async function actual(cell: ccc.Cell) {
      const results = await Promise.allSettled([parent(cell.outPoint.txHash), live(cell)]);
      for (const result of results) if (result.status === "rejected") throw result.reason;
      const transaction = (results[0] as PromiseFulfilledResult<ccc.Transaction>).value;
      const index = Number(cell.outPoint.index), output = transaction.outputs[index], data = transaction.outputsData[index];
      assert(Number.isSafeInteger(index) && index >= 0 && output && data !== undefined &&
        same(ccc.Cell.from({ outPoint: cell.outPoint, cellOutput: output, outputData: data }), cell),
      "An eligibility Cell differs from its exact canonical parent output.");
    }
    async function pages(search: Parameters<ccc.Client["findCellsPagedNoCache"]>[0]): Promise<ccc.Cell[]> {
      const cells: ccc.Cell[] = [], seen = new Set<string>();
      let cursor: string | undefined;
      for (let page = 0; page < MAX_PAGES; page++) {
        const result = await read(() => client.findCellsPagedNoCache(search, "asc", PAGE_SIZE, cursor));
        assert(result.cells.length <= PAGE_SIZE, "The eligibility indexer exceeded the bounded page size.");
        for (const item of result.cells) {
          const cell = copy(item), key = point(cell);
          assert(!seen.has(key), "Eligibility pagination repeated a Cell; no partial result is accepted.");
          seen.add(key); cells.push(cell);
        }
        if (result.cells.length < PAGE_SIZE) return cells;
        assert(result.lastCursor && result.lastCursor !== cursor, "Eligibility pagination did not reach a terminal page.");
        cursor = result.lastCursor;
      }
      throw Error("Eligibility pagination exceeds the verification budget; no partial result is accepted.");
    }

    const protocols = await read(() => client.findCellsPagedNoCache({ script: protocolType, scriptType: "type",
      scriptSearchMode: "exact", withData: true }, "asc", 2));
    assert(protocols.cells.length === 1 && protocols.cells[0].cellOutput.type?.eq(protocolType),
      "The exact current QA Protocol is missing or ambiguous.");
    const protocolCell = copy(protocols.cells[0]);
    await actual(protocolCell);
    const scope: ProfileReadScope = { client, protocolCell, protocol: ProtocolData.decode(protocolCell.outputData),
      protocolHash: protocolType.hash(), walletLock, lockHash, address: addressText, network: "testnet" };
    const checked = assertQaAchievementsScope(scope);
    const registered = new Set(scope.protocol.protocol_config.achievement_type_hashes.map(hash));
    assert(registered.size > 0, "First Submission is not configured: the QA Protocol has no registered achievement state.");
    assert(registered.size <= 100, "The registered achievement state count exceeds the verification budget.");

    const definitionRows = await pages({ script: { codeHash: checked.achievementCodeHash, hashType: "type", args: "0x" },
      scriptType: "type", scriptSearchMode: "prefix", withData: true });
    const definitions = new Map<ccc.Hex, ccc.Cell>();
    for (const cell of definitionRows) {
      const type = cell.cellOutput.type;
      if (!type || !registered.has(type.hash())) continue;
      validateQaAchievementDefinition(scope, cell);
      assert(!definitions.has(type.hash()), "Multiple current Cells identify the same registered achievement state.");
      definitions.set(type.hash(), cell);
    }
    assert(definitions.size === registered.size, "Some registered QA achievement states are missing; an unregistered or foreign state cannot substitute for them.");
    const proofResults = await Promise.allSettled([...definitions.values()].map(actual));
    for (const result of proofResults) if (result.status === "rejected") throw result.reason;
    const first = [...definitions.values()].filter(cell => validateQaAchievementDefinition(scope, cell).definitions
      .some(entry => entry.achievement_title === FIRST_SUBMISSION_TITLE));
    assert(first.length === 1, first.length ? "First Submission is ambiguous across registered QA definitions." : "No registered QA definition publishes First Submission.");
    const definitionCell = first[0];
    if (options.requireFirstWin) {
      const winners = [...definitions.values()].filter(cell => validateQaAchievementDefinition(scope, cell).definitions
        .some(entry => entry.achievement_title === FIRST_QUEST_WIN_TITLE));
      assert(winners.length === 1 && winners[0] === definitionCell,
        "First Quest Win must be published once in the registered First Submission state.");
    }
    const userSearch: Parameters<ccc.Client["findCellsPagedNoCache"]>[0] = { script: walletLock, scriptType: "lock",
      scriptSearchMode: "exact", withData: true, filter: { script: { codeHash: checked.userCodeHash, hashType: "type", args: "0x" } } };
    function matchingUsers(rows: ccc.Cell[]) {
      return rows.filter(cell => {
        const type = cell.cellOutput.type;
        if (!cell.cellOutput.lock.eq(walletLock) || type?.hashType !== "type" || type.codeHash !== checked.userCodeHash) return false;
        try {
          const value = ConnectedTypeID.decode(type.args);
          return ccc.hexFrom(ConnectedTypeID.encode(value)) === type.args && hash(value.connected_key) === checked.protocolHash && Boolean(hash(value.type_id));
        } catch { return false; }
      });
    }
    const users = matchingUsers(await pages(userSearch));
    assert(users.length === 1, users.length ? "Multiple current QA User Cells match this wallet; eligibility is ambiguous." : "No current QA User Cell proves this target wallet.");
    const userCell = users[0];
    await actual(userCell);
    const eligibility = qaFirstSubmissionEligibility(scope, definitionCell, userCell);

    // Re-enumerate the target so a newly created second User cannot hide behind
    // an otherwise still-live old point. Existing state/permission changes also
    // stop the result instead of being silently adopted during this read.
    const finalUsers = matchingUsers(await pages(userSearch));
    assert(finalUsers.length === 1 && same(finalUsers[0], userCell), "The target QA User changed or became ambiguous during eligibility verification.");
    const finalHeaders = await Promise.allSettled([...headers.entries()].map(async ([number, original]) => {
      const expected = await original, result = await read(() => client.getHeaderByNumberNoCache(BigInt(number)));
      assert(result?.number === expected.number && result.hash === expected.hash, "A canonical eligibility parent block changed during verification.");
    }));
    for (const result of finalHeaders) if (result.status === "rejected") throw result.reason;
    const finalProofs = await Promise.allSettled([protocolCell, ...definitions.values(), userCell].map(live));
    for (const result of finalProofs) if (result.status === "rejected") throw result.reason;
    await current();
    assertQaAchievementsScope(scope);
    return { scope, definitionCell, userCell, eligibility };
  }, options.signal, DEADLINE_MS);
}
