import {readAdminCampaignCells, type AdminCampaignRead} from "./admin-campaign-read";
import { ccc } from "@ckb-ccc/connector-react";
import { getLatestDisplayName } from "@/lib/profile/profile-data";
import type { AdminRegistration } from "./admin-activity";
import { CampaignData, ConnectedTypeID, TippingData, UserData } from "ssri-ckboost/types";
import { coalesceDiscoveryRead, discoveryAbortError, runDiscoveryRequest } from "./discovery-loader";
import { profileTimestamp, readProfilePages, withProfileDeadline, type ProfileReadScope } from "./profile-model";
import type { AdminTipRow } from "./admin-tipping-model";
import { needsTipReview } from "./tip-review-queue";

export type AdminPeriod = "weekly" | "quarterly" | "yearly";
export interface AdminResource<T> {data: T | null;loading: boolean;error: string | null}
export interface AdminMetric {value: number | bigint | null;deltaPercent: number | null;unavailableReason?: string;retryable?: boolean}
export interface AdminOverviewMetrics {newUsers: AdminMetric;campaignsCreated: AdminMetric;questParticipants: AdminMetric;coverageNote: string;registrations?: AdminRegistration[]}
export interface AdminActionItem {id: string;type: "campaign" | "tipping";title: string;description: string;at: number | null;actionLabel: "Approve" | "Review" | "Endorse";href?: string}
export interface AdminActivityItem {id: string;kind: "campaign" | "tipping" | "user" | "achievement" | "reward";title: string;description: string;at: number | null;href?: string}
export interface AdminFundingAsset {id: string;symbol: string;decimals: number | null;campaignAmount: bigint | null;tippingAmount: bigint | null}
export interface AdminHistoryPoint {at: number;value: bigint}
type Pool = "campaign" | "tipping";
export interface AdminOverviewFunding {
  campaignCkbShannons: bigint | null;
  tippingCkbShannons: bigint | null;
  assets: AdminFundingAsset[];
  campaignHistory: AdminHistoryPoint[] | null;
  tippingHistory: AdminHistoryPoint[] | null;
  historyUnavailableReason: string;
  historyStatus?: Record<Pool, "pending" | "error" | "success">;
  nativeOutpoints?: Record<Pool, string[]>;
}
export interface AdminCampaignRecord {id: ccc.Hex;cell: ccc.Cell;data: ReturnType<typeof CampaignData.decode>}
export interface AdminTippingRecord {id: ccc.Hex;cell: ccc.Cell;data: ReturnType<typeof TippingData.decode>}
export interface AdminCurrentSnapshot {protocolTypeHash: ccc.Hex;campaigns: AdminCampaignRecord[];tippings: AdminTippingRecord[]}
export const ADMIN_PERIOD_DAYS = {weekly: 7, quarterly: 90, yearly: 365} as const;
const hash = (value: ccc.BytesLike): ccc.Hex => {
  const result = ccc.hexFrom(value).toLowerCase();
  if (!/^0x[0-9a-f]{64}$/.test(result)) throw new Error("An Admin overview identity is invalid.");
  return result as ccc.Hex;
};
export function isOverviewAdmin(scope: ProfileReadScope): boolean {
  return scope.protocolCell.cellOutput.type?.hash().toLowerCase() === scope.protocolHash.toLowerCase() &&
    scope.walletLock.hash().toLowerCase() === scope.lockHash.toLowerCase() &&
    scope.protocol.protocol_config.admin_lock_hash_vec.some(value => hash(value) === scope.lockHash.toLowerCase());
}
function assertAdmin(scope: ProfileReadScope) {if (!isOverviewAdmin(scope)) throw new Error("Only a current platform Admin can open this overview.");}
function assertSnapshot(scope: ProfileReadScope, snapshot: AdminCurrentSnapshot) {
  assertAdmin(scope); if (snapshot.protocolTypeHash !== scope.protocolHash) throw new Error("The overview snapshot belongs to another protocol.");
  const codes = scope.protocol.protocol_config.script_code_hashes;
  if (snapshot.campaigns.some(record => scopedId(record.cell, hash(codes.ckb_boost_campaign_type_code_hash), scope) !== record.id) ||
    snapshot.tippings.some(record => scopedId(record.cell, hash(codes.ckb_boost_tipping_type_code_hash), scope) !== record.id)) throw new Error("An overview record does not match its complete protocol identity.");
}
function request<T>(scope: ProfileReadScope, key: string, read: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  return withProfileDeadline(() => coalesceDiscoveryRead(scope.client, `admin-overview:${key}`, () => runDiscoveryRequest(scope.client, read)), signal, 12_000);
}
/** A shared code hash is insufficient: require canonical full ConnectedTypeID
 * and the exact current protocol before decoding business data. */
function scopedId(cell: ccc.Cell, code: ccc.Hex, scope: ProfileReadScope): ccc.Hex | null {
  const type = cell.cellOutput.type;
  if (!type || type.hashType !== "type" || type.codeHash.toLowerCase() !== code) return null;
  try {
    const connected = ConnectedTypeID.decode(type.args);
    if (hash(connected.connected_key) !== scope.protocolHash || ccc.hexFrom(ConnectedTypeID.encode(connected)).toLowerCase() !== type.args.toLowerCase()) return null;
    return hash(connected.type_id);
  } catch {return null;}
}
async function typedCells(scope: ProfileReadScope, code: ccc.Hex, signal?: AbortSignal): Promise<ccc.Cell[]> {
  assertAdmin(scope);
  return (await readProfilePages(scope, {script: {codeHash: code, hashType: "type", args: "0x"}, scriptType: "type", scriptSearchMode: "prefix", withData: true}, `admin:${scope.protocolHash}:${code}`, signal)).filter(cell => scopedId(cell, code, scope));
}
export async function readAdminCurrentSnapshot(scope: ProfileReadScope, signal?: AbortSignal, shared?: AdminCampaignRead): Promise<AdminCurrentSnapshot> {
  assertAdmin(scope);
  const codes = scope.protocol.protocol_config.script_code_hashes;
  const [campaignCells, tippingCells] = await Promise.all([
    readAdminCampaignCells(scope, signal, shared).then(cells => cells.filter(cell => scopedId(cell, hash(codes.ckb_boost_campaign_type_code_hash), scope))),
    typedCells(scope, hash(codes.ckb_boost_tipping_type_code_hash), signal),
  ]);
  const campaigns = campaignCells.map(cell => ({id: scopedId(cell, hash(codes.ckb_boost_campaign_type_code_hash), scope)!, cell, data: CampaignData.decode(cell.outputData)}));
  const tippings = tippingCells.map(cell => ({id: scopedId(cell, hash(codes.ckb_boost_tipping_type_code_hash), scope)!, cell, data: TippingData.decode(cell.outputData)}));
  if (new Set(campaigns.map(record => record.id)).size !== campaigns.length || new Set(tippings.map(record => record.id)).size !== tippings.length) throw new Error("Multiple current cells identify the same overview record. Retry before using totals.");
  return {protocolTypeHash: scope.protocolHash, campaigns, tippings};
}
// The queue needs the current policy and time, while activity and funding use
// the full chain snapshot, including proposals that no longer need a vote.
export function adminNeedActions(scope: ProfileReadScope, snapshot: Omit<AdminCurrentSnapshot, "tippings"> & {tippings: AdminTipRow[]}): AdminActionItem[] {
  assertSnapshot(scope, snapshot);
  const approvedCampaigns = new Set(scope.protocol.campaigns_approved.map(hash));
  return [
    ...snapshot.campaigns.filter(record => !approvedCampaigns.has(record.id)).map(record => ({id: record.id, type: "campaign" as const, title: record.data.metadata.title || "Untitled campaign", description: "Not in the current platform approval list. Review the campaign before approving.", at: profileTimestamp(record.data.created_at), actionLabel: "Review" as const, href: `/revamp/admin/campaigns/${record.id}`})),
    ...snapshot.tippings.filter(row => needsTipReview(row, scope.lockHash)).map(row => ({
      id: row.id, type: "tipping" as const, title: row.title || "Untitled tip proposal",
      description: row.status === "pending" ? "Pending platform admin review." : "Awaiting your endorsement.",
      at: row.createdAt, actionLabel: row.status === "pending" ? "Review" as const : "Endorse" as const,
      href: `/revamp/admin/tipping/${row.id}`,
    })),
  ].sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
}
export function adminRecordedActivity(scope: ProfileReadScope, snapshot: AdminCurrentSnapshot): AdminActivityItem[] {
  assertSnapshot(scope, snapshot);
  // These are current record timestamps, explicitly not reconstructed approvals
  // or a complete ledger of historical transactions.
  return [
    ...snapshot.campaigns.map(record => ({id: `campaign:${record.id}`, kind: "campaign" as const, title: record.data.metadata.title || "Untitled campaign", description: "Campaign record · recorded last update", at: profileTimestamp(record.data.metadata.last_updated), href: `/revamp/campaign/${record.id}`})),
    ...snapshot.tippings.map(record => ({id: `tipping:${record.id}`, kind: "tipping" as const, title: record.data.metadata.contribution_title || "Untitled tip proposal", description: record.data.status === "granted" ? "Tip record · recorded grant" : "Tip proposal record · recorded creation", at: profileTimestamp(record.data.status === "granted" ? record.data.granted_at : record.data.metadata.creation_timestamp), href: `/revamp/admin/tipping/${record.id}`})),
  ].sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).slice(0, 20);
}
export async function readAdminFunding(scope: ProfileReadScope, snapshot: AdminCurrentSnapshot, signal?: AbortSignal): Promise<AdminOverviewFunding> {
  assertSnapshot(scope, snapshot);
  const codes = scope.protocol.protocol_config.script_code_hashes, fundingCode = hash(codes.ckb_boost_funding_lock_code_hash);
  const campaignHashes = new Set(snapshot.campaigns.map(record => record.cell.cellOutput.type!.hash().toLowerCase()));
  const accepted = new Set(scope.protocol.protocol_config.script_code_hashes.accepted_udt_type_scripts.map(script => ccc.Script.from(script).hash().toLowerCase()));
  const pointsType = ccc.Script.from({codeHash: hash(codes.ckb_boost_points_udt_type_code_hash), hashType: "type", args: scope.protocolHash});
  accepted.add(pointsType.hash().toLowerCase());
  const cells = await readProfilePages(scope, {script: {codeHash: fundingCode, hashType: "type", args: "0x"}, scriptType: "lock", scriptSearchMode: "prefix", withData: true}, `admin-funding:${scope.protocolHash}:${fundingCode}`, signal);
  let campaignCkbShannons = 0n, tippingCkbShannons = 0n;
  const assets = new Map<string, AdminFundingAsset>();
  const nativeOutpoints: Record<Pool, string[]> = {campaign: [], tipping: []};
  const {udtRegistry} = await import("@/lib/services/udt-registry");
  for (const cell of cells) {
    const lock = cell.cellOutput.lock;
    if (lock.codeHash.toLowerCase() !== fundingCode || lock.hashType !== "type") continue;
    const campaign = campaignHashes.has(lock.args.toLowerCase()), tipping = lock.args.toLowerCase() === scope.protocolHash;
    if (!campaign && !tipping) continue;
    const type = cell.cellOutput.type;
    if (!type) {
      if (campaign) campaignCkbShannons += cell.cellOutput.capacity;
      else tippingCkbShannons += cell.cellOutput.capacity;
      nativeOutpoints[campaign ? "campaign" : "tipping"].push(`${cell.outPoint.txHash}:${cell.outPoint.index}`);
      continue;
    }
    const id = type.hash().toLowerCase(), isPoints = type.eq(pointsType), token = udtRegistry.getTokenByScriptHash(id);
    const trustedToken = token?.network === scope.network ? token : undefined;
    const knownAmount = accepted.has(id), bytes = ccc.bytesFrom(cell.outputData);
    if (knownAmount && bytes.length < 16) throw new Error("A configured funding asset has invalid amount data. Funding totals are unavailable.");
    const previous = assets.get(id) ?? {id, symbol: isPoints ? "Points" : trustedToken?.symbol ?? `Asset ${id.slice(0, 10)}…`, decimals: isPoints ? 0 : trustedToken?.decimals ?? null, campaignAmount: knownAmount ? 0n : null, tippingAmount: knownAmount ? 0n : null};
    if (knownAmount) {
      const amount = ccc.numLeFromBytes(bytes.slice(0, 16));
      if (campaign) previous.campaignAmount = previous.campaignAmount! + amount; else previous.tippingAmount = previous.tippingAmount! + amount;
    }
    assets.set(id, previous);
  }
  return {campaignCkbShannons, tippingCkbShannons, assets: [...assets.values()], nativeOutpoints, campaignHistory: null, tippingHistory: null,
    historyUnavailableReason: "Current untyped CKB capacity and configured UDT balances only. Historical balance series are unavailable; typed-cell storage capacity is not spendable CKB funding."};
}
/** Stream grouped transactions at the same six-confirmation anchor. A repeated
 * transaction for one script is invalid. Transfers across scripts are merged
 * by the funding replay, with each script's cells checked independently. */
async function* historyTransactions(
  scope: ProfileReadScope, script: ccc.Script, scriptType: "type" | "lock",
  anchor: ccc.ClientBlockHeader, signal?: AbortSignal,
) {
  const cursors = new Set<string>(), hashes = new Set<ccc.Hex>();
  const key = `history:${anchor.hash}:${scriptType}:${script.hash()}`, limit = 100;
  let after: string | undefined;
  while (true) {
    if (signal?.aborted) throw discoveryAbortError();
    const cursor = after;
    const page = await request(scope, `${key}:${cursor}`, () => scope.client.findTransactionsPaged({
      script, scriptType, scriptSearchMode: "exact", groupByTransaction: true, filter: {blockRange: [0, anchor.number + 1n]},
    }, "asc", limit, cursor), signal);
    for (const row of page.transactions) {
      if (signal?.aborted) throw discoveryAbortError();
      if (hashes.has(row.txHash)) throw new Error("Repeated transaction in the history index.");
      hashes.add(row.txHash);
      yield row;
    }
    if (page.transactions.length < limit) return;
    if (!page.lastCursor || cursors.has(page.lastCursor)) throw new Error("Incomplete history index.");
    cursors.add(page.lastCursor);
    after = page.lastCursor;
  }
}

/** Replay the exact locks represented by the overview's live balance. A transfer
 * between campaigns appears in both indexes but only changes the total once.
 * Typed cells are tracked for continuity, never counted as native funding. */
export async function readAdminFundingSeries(
  scope: ProfileReadScope, snapshot: AdminCurrentSnapshot, funding: AdminOverviewFunding, pool: Pool, signal?: AbortSignal,
): Promise<AdminHistoryPoint[]> {
  assertSnapshot(scope, snapshot);
  const expected = funding.nativeOutpoints?.[pool], total = funding[`${pool}CkbShannons`];
  if (!expected || total == null) throw new Error("Missing current funding evidence.");
  const {client} = scope;
  const active = () => {if (signal?.aborted) throw discoveryAbortError();};
  active();
  const height = (await request(scope, "funding-tip", () => client.getTipHeader(), signal)).number - 5n;
  if (height < 0n) throw new Error("Waiting for six confirmations.");
  const anchor = await request(scope, `funding-anchor:${height}`, () => client.getHeaderByNumberNoCache(height), signal);
  if (!anchor?.hash || anchor.number !== height) throw new Error("Missing funding history anchor.");
  const codeHash = hash(scope.protocol.protocol_config.script_code_hashes.ckb_boost_funding_lock_code_hash);
  const argsSet = new Set(pool === "campaign" ? snapshot.campaigns.map(r => r.cell.cellOutput.type!.hash()) : [scope.protocolHash]);
  const indexed = new Map<ccc.Hex, {height: bigint; index: bigint; cells: Set<string>}>();
  for (const args of argsSet) {
    const lock = ccc.Script.from({codeHash, hashType:"type", args});
    for await (const tx of historyTransactions(scope, lock, "lock", anchor, signal)) {
      const row = indexed.get(tx.txHash) ?? {height:tx.blockNumber, index:tx.txIndex, cells:new Set<string>()};
      if (row.height !== tx.blockNumber || row.index !== tx.txIndex || row.height > height || !tx.cells.length)
        throw new Error("Inconsistent funding index.");
      for (const cell of tx.cells) row.cells.add(`${args}:${cell.isInput}:${cell.cellIndex}`);
      indexed.set(tx.txHash, row);
    }
  }
  const rows = [...indexed].sort(([, a], [, b]) => Number(a.height - b.height || a.index - b.index));
  const live = new Map<string, {args: ccc.Hex; native: bigint | null}>();
  const series: AdminHistoryPoint[] = [];
  let balance = 0n;
  for (let start = 0; start < rows.length; start += 4) {
    active();
    const batch = await Promise.all(rows.slice(start, start + 4).map(async ([id, row]) => {
      const [tx, block] = await Promise.all([
        request(scope, `funding-tx:${id}`, () => client.getTransactionNoCache(id), signal),
        request(scope, `funding-block:${row.height}`, () => client.getHeaderByNumberNoCache(row.height), signal),
      ]);
      if (tx?.status !== "committed" || tx.transaction.hash() !== id || tx.blockNumber !== row.height ||
          !block?.hash || block.number !== row.height || block.hash !== tx.blockHash || !Number.isSafeInteger(Number(block.timestamp)))
        throw new Error("Funding transaction is not canonical.");
      return {id, row, tx:tx.transaction, at:Number(block.timestamp)};
    }));
    for (const {id, row, tx, at} of batch) {
      const before = balance;
      tx.inputs.forEach(({previousOutput}, i) => {
        const key = `${previousOutput.txHash}:${previousOutput.index}`, cell = live.get(key);
        if (!cell) return;
        if (!row.cells.delete(`${cell.args}:true:${i}`)) throw new Error("Funding input missing from index.");
        if (cell.native != null) balance -= cell.native;
        live.delete(key);
      });
      tx.outputs.forEach(({lock, type, capacity}, i) => {
        if (lock.codeHash !== codeHash || lock.hashType !== "type" || !argsSet.has(lock.args)) return;
        if (!row.cells.delete(`${lock.args}:false:${i}`)) throw new Error("Funding output missing from index.");
        live.set(`${id}:${i}`, {args:lock.args, native:type ? null : capacity});
        if (!type) balance += capacity;
      });
      if (row.cells.size) throw new Error("Funding history is missing earlier transactions.");
      if (before !== balance) series.push({at, value:balance});
    }
  }
  const native = [...live].filter(([, value]) => value.native != null).map(([key]) => key);
  const expectedKeys = new Set(expected);
  if (balance !== total || native.length !== expected.length || native.some(key => !expectedKeys.has(key)))
    throw new Error("Funding has changed. Refresh after six confirmations.");
  const verified = await request(scope, `verify-funding:${height}`, () => client.getHeaderByNumberNoCache(height), signal);
  active();
  if (verified?.number !== height || verified.hash !== anchor.hash) throw new Error("Funding history changed during the read.");
  if (series.length && series.at(-1)!.at < Number(anchor.timestamp)) series.push({at:Number(anchor.timestamp), value:balance});
  return series;
}
function metric(timestamps: readonly number[], now: number, days: number): AdminMetric {
  const width = days * 86400000, start = now - width, previousStart = start - width;
  const value = timestamps.filter(time => time >= start && time <= now).length;
  const previous = timestamps.filter(time => time >= previousStart && time < start).length;
  return comparedCounts(value, previous);
}
function comparedCounts(value: number, previous: number): AdminMetric {
  return {value, deltaPercent: previous > 0 ? (value - previous) * 100 / previous : null};
}

// Registration and participation independently verify the same creation
// transactions. Keep completed reads only for this scan. The shared request
// pool coalesces in-flight reads while each caller keeps its own deadline.
function userTransactions(scope: ProfileReadScope) {
  const completed = new Map<ccc.Hex, Awaited<ReturnType<ccc.Client["getTransactionNoCache"]>>>();
  return async (id: ccc.Hex, signal?: AbortSignal) => {
    if (signal?.aborted) throw discoveryAbortError();
    const cached = completed.get(id);
    if (cached) return cached;
    const result = await request(scope, `transaction:${id}`, () => scope.client.getTransactionNoCache(id), signal);
    if (result?.status === "committed" && result.blockHash && result.blockNumber != null && result.transaction.hash() === id) {
      // Evict old bodies rather than retaining every update of every user.
      if (completed.size >= 128) completed.delete(completed.keys().next().value!);
      completed.set(id, result);
    }
    return result;
  };
}
type ReadUserTransaction = ReturnType<typeof userTransactions>;

export function readAdminUserBirth(scope: ProfileReadScope, userCell: ccc.Cell, signal?: AbortSignal): Promise<number> {
  return verifyUserBirth(scope, userCell, userTransactions(scope), signal);
}

/** Prove a live User type's birth, not its latest update block. Every parent is
 * loaded from its canonical transaction; the full type must be absent in inputs.
 * TypeID recomputation additionally prevents an indexer update from masquerading
 * as creation even when its claimed ascending history is incomplete. */
async function verifyUserBirth(scope: ProfileReadScope, userCell: ccc.Cell, transaction: ReadUserTransaction, signal?: AbortSignal): Promise<number> {
  assertAdmin(scope);
  const userCode = hash(scope.protocol.protocol_config.script_code_hashes.ckb_boost_user_type_code_hash);
  const id = scopedId(userCell, userCode, scope), type = userCell.cellOutput.type;
  if (!id || !type) throw new Error("The registration profile is outside this protocol.");
  UserData.decode(userCell.outputData);
  const page = await request(scope, `birth-index:${type.hash()}`, () => scope.client.findTransactionsPaged({script: type, scriptType: "type", scriptSearchMode: "exact", groupByTransaction: true}, "asc", 1), signal);
  const first = page.transactions[0];
  if (!first || page.transactions.length !== 1) throw new Error("The User type creation transaction could not be located.");
  const response = await transaction(first.txHash, signal);
  if (!response || response.status !== "committed" || response.blockNumber == null || !response.blockHash ||
      response.transaction.hash().toLowerCase() !== first.txHash.toLowerCase() || response.blockNumber !== first.blockNumber)
    throw new Error("The User creation transaction is not confirmed canonical evidence.");
  const tx = response.transaction;
  const outputIndices = tx.outputs.flatMap((output, index) => output.type?.eq(type) ? [index] : []);
  if (outputIndices.length !== 1 || !tx.inputs.length) throw new Error("A unique User creation output was not found.");
  const outputIndex = outputIndices[0];
  if (!first.cells.some(cell => !cell.isInput && cell.cellIndex === BigInt(outputIndex)) || !tx.outputs[outputIndex].lock.eq(userCell.cellOutput.lock) || ccc.hashTypeId(tx.inputs[0], outputIndex).toLowerCase() !== id) throw new Error("The historical User type does not prove creation for this wallet.");
  UserData.decode(tx.outputsData[outputIndex]);
  await Promise.all(tx.inputs.map(async input => {
    const parent = await transaction(input.previousOutput.txHash, signal);
    if (!parent || parent.status !== "committed" || parent.transaction.hash().toLowerCase() !== input.previousOutput.txHash.toLowerCase())
      throw new Error("A registration input parent could not be verified.");
    const output = parent.transaction.outputs[Number(input.previousOutput.index)];
    if (!output || output.type?.eq(type)) throw new Error("The oldest available User transaction is an update, not verified creation.");
  }));
  const header = await request(scope, `header:${response.blockNumber}`, () => scope.client.getHeaderByNumberNoCache(response.blockNumber!), signal);
  const milliseconds = header ? Number(header.timestamp) : NaN;
  if (!header || header.number !== response.blockNumber || header.hash !== response.blockHash ||
      !Number.isSafeInteger(milliseconds) || milliseconds <= 0 || milliseconds > 8_640_000_000_000_000)
    throw new Error("The registration block time is unavailable.");
  return milliseconds;
}

type Participation = {at: number; wallet: ccc.Hex};
function participantMetric(events: Participation[], now: number, days: number): AdminMetric {
  const current = new Set<string>(), previous = new Set<string>();
  const start = now - days * 86_400_000, priorStart = start - days * 86_400_000;
  for (const {at, wallet} of events) {
    if (at >= start && at <= now) current.add(wallet);
    else if (at >= priorStart && at < start) previous.add(wallet);
  }
  return comparedCounts(current.size, previous.size);
}

/** Stop sibling workers on any failed proof. Each metric has a separate
 * deadline so incomplete evidence never becomes a partial count. */
async function forProfiles(
  cells: ccc.Cell[], signal: AbortSignal, read: (cell: ccc.Cell, active: AbortSignal) => Promise<void>,
) {
  if (signal.aborted) throw discoveryAbortError();
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal.addEventListener("abort", cancel, {once: true});
  let index = 0;
  try {
    await Promise.all(Array.from({length: Math.min(4, cells.length)}, async () => {
      while (index < cells.length) {
        if (controller.signal.aborted) throw discoveryAbortError();
        await read(cells[index++], controller.signal);
      }
    }));
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
  }
}

/** User cells hold mutable submissions. Replay every transition for each live
 * type from Type ID creation to the exact current outpoint. Block times place
 * submissions and edits in their windows; withdrawal is not a new submission. */
async function readQuestParticipants(scope: ProfileReadScope, cells: ccc.Cell[], transaction: ReadUserTransaction, signal: AbortSignal): Promise<Participation[]> {
  const {client} = scope;
  const tip = await request(scope, "participant-tip", () => client.getTipHeader(), signal);
  const height = tip.number - 5n;
  if (height < 0n) throw new Error("Waiting for six confirmations.");
  const anchor = await request(scope, `participant-anchor:${height}`, () => client.getHeaderByNumberNoCache(height), signal);
  if (!anchor?.hash || anchor.number !== height) throw new Error("Missing participation history anchor.");
  const code = hash(scope.protocol.protocol_config.script_code_hashes.ckb_boost_user_type_code_hash);
  const events: Participation[] = [];
  await forProfiles(cells, signal, async (cell, active) => {
    const type = cell.cellOutput.type!, lock = cell.cellOutput.lock;
    let last: ccc.OutPoint | undefined, lastData: ccc.Hex | undefined;
    let answers = new Map<string, {at: number; content: string}>();
    for await (const row of historyTransactions(scope, type, "type", anchor, active)) {
      const [response, header] = await Promise.all([
        transaction(row.txHash, active),
        request(scope, `header:${row.blockNumber}`, () => client.getHeaderByNumberNoCache(row.blockNumber), active),
      ]);
      const time = Number(header?.timestamp);
      if (!header?.hash || header.number !== row.blockNumber || header.number > height || !Number.isSafeInteger(time) ||
          time <= 0 || time > 8_640_000_000_000_000 || response?.status !== "committed" || response.blockHash !== header.hash ||
          response.blockNumber !== row.blockNumber || response.transaction.hash() !== row.txHash)
        throw new Error("Unconfirmed submission block.");
      const tx = response.transaction, parent = last;
      const outputs = tx.outputs.flatMap((out, i) => out.type?.eq(type) ? [i] : []);
      const output = outputs[0];
      if (outputs.length !== 1 || !tx.outputs[output].lock.eq(lock) ||
          !row.cells.some(c => !c.isInput && c.cellIndex === BigInt(output))) throw new Error("Unexpected User output.");
      if (!parent) {
        if (!tx.inputs.length || row.cells.some(c => c.isInput) || ccc.hashTypeId(tx.inputs[0], output) !== scopedId(cell, code, scope))
          throw new Error("Missing User creation.");
      } else {
        const inputs = tx.inputs.flatMap((input, i) => input.previousOutput.eq(parent) ? [i] : []);
        if (inputs.length !== 1 || !row.cells.some(c => c.isInput && c.cellIndex === BigInt(inputs[0])))
          throw new Error("Missing User transition.");
      }
      last = ccc.OutPoint.from({txHash: row.txHash, index: output});
      lastData = tx.outputsData[output];
      const updated = new Map<string, {at: number; content: string}>();
      let participated = false;
      for (const record of UserData.decode(lastData).submission_records) {
        const key = `${hash(record.campaign_type_id)}:${record.quest_id}`;
        const at = profileTimestamp(record.submission_timestamp), content = record.submission_content;
        if (!at || updated.has(key)) throw new Error("Unverifiable submission record.");
        updated.set(key, {at, content});
        const old = answers.get(key);
        if (old?.at !== at || old.content !== content) participated = true;
      }
      if (participated) events.push({at: time, wallet: lock.hash()});
      answers = updated;
    }
    if (!last?.eq(cell.outPoint) || lastData !== cell.outputData) throw new Error("Participation history is stale or incomplete.");
  });
  const verified = await request(scope, `verify-participants:${height}`, () => client.getHeaderByNumberNoCache(height), signal);
  if (verified?.number !== height || verified.hash !== anchor.hash) throw new Error("Participation history changed during the read.");
  return events;
}

async function readRegistrations(scope: ProfileReadScope, cells: ccc.Cell[], transaction: ReadUserTransaction, signal: AbortSignal) {
  const userCode = hash(scope.protocol.protocol_config.script_code_hashes.ckb_boost_user_type_code_hash);
  const births = new Map<string, number>();
  const profiles: AdminRegistration[] = [];
  await forProfiles(cells, signal, async (cell, active) => {
    const at = await verifyUserBirth(scope, cell, transaction, active), lockHash = cell.cellOutput.lock.hash();
    births.set(lockHash, Math.min(births.get(lockHash) ?? Infinity, at));
    profiles.push({userId: scopedId(cell, userCode, scope)!, typeHash: cell.cellOutput.type!.hash(), at,
      name: getLatestDisplayName(UserData.decode(cell.outputData).profile_data) ?? null});
  });
  return {profiles, births: [...births.values()]};
}

export function overviewCoverageNote(period: AdminPeriod) {
  const days = ADMIN_PERIOD_DAYS[period];
  return `Rolling ${days} days versus the preceding equal window. Live profiles only. Each wallet counts once for first registration and once per period for confirmed quest submissions or edits, including withdrawn answers. Campaigns use created_at. Deleted profiles/campaigns are excluded.`;
}

/** The historical proofs are independent of the selected rolling window. */
export async function readAdminOverviewMetrics(scope: ProfileReadScope, snapshot: AdminCurrentSnapshot, signal?: AbortSignal, now = Date.now()): Promise<Record<AdminPeriod, AdminOverviewMetrics>> {
  assertSnapshot(scope, snapshot);
  if (!Number.isSafeInteger(now)) throw new Error("Invalid overview timestamp.");
  const creationTimes = snapshot.campaigns.map(record => profileTimestamp(record.data.created_at));
  let users: Awaited<ReturnType<typeof readRegistrations>> | undefined;
  let events: Participation[] | undefined;
  let registrationError: string | undefined;
  try {
    const userCode = hash(scope.protocol.protocol_config.script_code_hashes.ckb_boost_user_type_code_hash);
    const cells = await withProfileDeadline(active => typedCells(scope, userCode, active), signal, 10_000);
    if (new Set(cells.map(cell => cell.cellOutput.type!.hash())).size !== cells.length) throw new Error("The current registration query contains duplicate User type identities.");
    const transaction = userTransactions(scope);
    // Both branches share four RPC slots with funding history. Allow the same
    // budget in parallel, leaving time for wallet checks within the 45s limit.
    const [births, participants] = await Promise.allSettled([
      withProfileDeadline(active => readRegistrations(scope, cells, transaction, active), signal, 30_000),
      cells.length ? withProfileDeadline(active => readQuestParticipants(scope, cells, transaction, active), signal, 30_000) : [],
    ]);
    if (participants.status === "fulfilled") events = participants.value;
    if (births.status === "rejected") throw births.reason;
    users = births.value;
  } catch (error) {
    registrationError = error instanceof Error ? error.message : "Verified registration history is unavailable.";
  }
  if (signal?.aborted) throw discoveryAbortError();
  function summarize(period: AdminPeriod): AdminOverviewMetrics {
    const days = ADMIN_PERIOD_DAYS[period];
    return {
      newUsers: users ? metric(users.births, now, days) : {
        value: null, deltaPercent: null, retryable: true, unavailableReason: registrationError,
      },
      registrations: users?.profiles,
      campaignsCreated: creationTimes.every(time => time !== null) ? metric(creationTimes, now, days) : {
        value: null, deltaPercent: null, unavailableReason: "Some campaign creation timestamps are unavailable.", retryable: false,
      },
      questParticipants: events ? participantMetric(events, now, days) : {
        value: null, deltaPercent: null, retryable: true,
        unavailableReason: "Submissions can be edited or deleted. Complete confirmed submission history could not be verified.",
      },
      coverageNote: overviewCoverageNote(period),
    };
  }
  return {weekly: summarize("weekly"), quarterly: summarize("quarterly"), yearly: summarize("yearly")};
}
