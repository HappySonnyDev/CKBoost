import {ccc} from "@ckb-ccc/connector-react";

/** Ledger v1 is consensus data, not the Registry's opaque period JSON. The
 * administrator attests the ranking/evidence; this format does not prove it. */
export const REWARD_SETTLEMENT_MAGIC = "CKBRWDLG";
export const REWARD_SETTLEMENT_VERSION = 1;
export const REWARD_SETTLEMENT_MAX_BYTES = 131_072;
export const REWARD_SETTLEMENT_MAX_RECORDS = 128;
export const REWARD_SETTLEMENT_MAX_RECIPIENTS = 10;
export const REWARD_SETTLEMENT_MAX_SCRIPT_BYTES = 1_024;
export const REWARD_SETTLEMENT_PERIOD_DOMAIN = "CKBOOST_REWARD_PERIOD_V1";
export type RewardSettlementAssetKind = 0 | 1 | 2;
export type RewardSettlementUint = bigint | number | string;
export interface RewardSettlementPayout {
  rank: number;
  fullLock: ccc.Script;
  amount: bigint;
  storageCkbShannons: bigint;
  outIndex: number;
}
export interface RewardSettlementRecord {
  periodId: string;
  configHash: ccc.Hex;
  evidenceHash: ccc.Hex;
  anchorHash: ccc.Hex;
  anchorHeight: bigint;
  anchorTimeMs: bigint;
  startAtMs: bigint;
  endAtMs: bigint;
  /** 0 = native CKB; 1 = newly minted protocol Points; 2 = accepted UDT. */
  assetKind: RewardSettlementAssetKind;
  assetScript: ccc.Script | null;
  totalAmount: bigint;
  awardedAmount: bigint;
  remainderAmount: bigint;
  payouts: RewardSettlementPayout[];
}
export interface RewardSettlementLedger {
  protocolHash: ccc.Hex;
  registryTypeHash: ccc.Hex;
  revision: bigint;
  records: RewardSettlementRecord[];
}
export type RewardSettlementPayoutLike = Omit<RewardSettlementPayout,"fullLock"|"amount"|"storageCkbShannons"> & {
  fullLock: ccc.ScriptLike; amount: RewardSettlementUint; storageCkbShannons: RewardSettlementUint;
};
export type RewardSettlementRecordLike = Omit<RewardSettlementRecord,"configHash"|"evidenceHash"|"anchorHash"|"anchorHeight"|"anchorTimeMs"|"startAtMs"|"endAtMs"|"assetScript"|"totalAmount"|"awardedAmount"|"remainderAmount"|"payouts"> & {
  configHash: ccc.HexLike; evidenceHash: ccc.HexLike; anchorHash: ccc.HexLike;
  anchorHeight: RewardSettlementUint; anchorTimeMs: RewardSettlementUint;
  startAtMs: RewardSettlementUint; endAtMs: RewardSettlementUint;
  assetScript: ccc.ScriptLike | null;
  totalAmount: RewardSettlementUint; awardedAmount: RewardSettlementUint; remainderAmount: RewardSettlementUint;
  payouts: readonly RewardSettlementPayoutLike[];
};
export type RewardSettlementLedgerLike = Omit<RewardSettlementLedger,"protocolHash"|"registryTypeHash"|"revision"|"records"> & {
  protocolHash: ccc.HexLike; registryTypeHash: ccc.HexLike;
  revision: RewardSettlementUint; records: readonly RewardSettlementRecordLike[];
};
const SHANNONS_PER_CKB = 100_000_000n;
const MAX_U64 = (1n << 64n) - 1n;
const MAX_U128 = (1n << 128n) - 1n;
const le = (value: bigint | number, size: number) => ccc.numLeToBytes(value,size);
function concat(parts: readonly Uint8Array[]): Uint8Array {
  const bytes = new Uint8Array(parts.reduce((length,part) => length + part.length,0));
  let offset = 0;
  for (const part of parts) {bytes.set(part,offset); offset += part.length;}
  return bytes;
}
function uint(value: RewardSettlementUint, bits: 64 | 128, label: string): bigint {
  let result: bigint;
  if (typeof value === "bigint") result = value;
  else if (typeof value === "number" && Number.isSafeInteger(value)) result = BigInt(value);
  else if (typeof value === "string" && /^(0|[1-9][0-9]*)$/.test(value) && value.length <= (bits === 64 ? 20 : 39)) result = BigInt(value);
  else throw new Error(`${label} must be a canonical unsigned integer.`);
  if (result < 0n || result > (bits === 64 ? MAX_U64 : MAX_U128)) throw new Error(`${label} exceeds Uint${bits}.`);
  return result;
}
function hash(value: ccc.HexLike, label: string): ccc.Hex {
  const result = ccc.hexFrom(value).toLowerCase() as ccc.Hex;
  if (!/^0x[0-9a-f]{64}$/.test(result) || /^0x0{64}$/.test(result)) throw new Error(`${label} must be a complete nonzero hash.`);
  return result;
}
function periodBytes(periodId: string): Uint8Array {
  if (typeof periodId !== "string" || !/^[A-Za-z0-9_-]{1,80}$/.test(periodId)) throw new Error("The settlement period id must contain 1–80 ASCII letters, digits, underscores or hyphens.");
  return ccc.bytesFrom(periodId,"utf8");
}
function script(value: ccc.ScriptLike, label: string): ccc.Script {
  try {
    const encoded = ccc.bytesFrom(ccc.Script.from(value).toBytes());
    if (encoded.length > REWARD_SETTLEMENT_MAX_SCRIPT_BYTES) throw new Error("Oversized script.");
    const result = ccc.Script.fromBytes(encoded);
    if (!["data","type","data1","data2"].includes(result.hashType) || ccc.hexFrom(result.toBytes()) !== ccc.hexFrom(encoded)) throw new Error("Noncanonical script.");
    return result;
  } catch {throw new Error(`${label} must be a canonical supported Script of at most ${REWARD_SETTLEMENT_MAX_SCRIPT_BYTES} bytes.`);}
}
function asset(value: Pick<RewardSettlementRecordLike,"assetKind"|"assetScript">) {
  if (value.assetKind !== 0 && value.assetKind !== 1 && value.assetKind !== 2) throw new Error("Unsupported settlement asset kind.");
  if (value.assetKind === 0) {
    if (value.assetScript !== null) throw new Error("Native CKB settlement must not have an asset Script.");
    return null;
  }
  if (!value.assetScript) throw new Error("A typed settlement requires its complete asset Script.");
  return script(value.assetScript,"Settlement asset Script");
}
/** The stored storage subsidy is explicit. A native reward below occupied
 * capacity receives only the exact necessary top-up; typed outputs use 16-byte
 * amounts and their exact occupied capacity. No fixed wallet-size assumption. */
export function rewardSettlementRequiredStorage(
  record: Pick<RewardSettlementRecordLike,"assetKind"|"assetScript">,
  payout: Pick<RewardSettlementPayoutLike,"fullLock"|"amount">,
): bigint {
  const lock = script(payout.fullLock,"Payout lock"), type = asset(record), amount = uint(payout.amount,128,"Payout amount");
  if (!amount) throw new Error("Payout amounts must be positive.");
  const occupied = (8n + 33n + BigInt(ccc.bytesFrom(lock.args).length) + (type ? 33n + BigInt(ccc.bytesFrom(type.args).length) + 16n : 0n)) * SHANNONS_PER_CKB;
  return record.assetKind === 0 ? amount < occupied ? occupied - amount : 0n : occupied;
}
export function rewardSettlementOutputCapacity(
  record: Pick<RewardSettlementRecordLike,"assetKind"|"assetScript">,
  payout: Pick<RewardSettlementPayoutLike,"fullLock"|"amount"|"storageCkbShannons">,
): bigint {
  const required = rewardSettlementRequiredStorage(record,payout), storage = uint(payout.storageCkbShannons,64,"Payout storage"), amount = uint(payout.amount,128,"Payout amount");
  if (storage !== required) throw new Error("Payout storage must equal its final output's exact occupied-capacity subsidy.");
  const capacity = record.assetKind === 0 ? amount + storage : storage;
  if (capacity > MAX_U64) throw new Error("Payout capacity exceeds Uint64.");
  return capacity;
}
function normalizeRecord(value: RewardSettlementRecordLike): RewardSettlementRecord {
  periodBytes(value.periodId);
  const configHash = hash(value.configHash,"Period configuration hash"), evidenceHash = hash(value.evidenceHash,"Allocation evidence hash"), anchorHash = hash(value.anchorHash,"Anchor hash");
  const anchorHeight = uint(value.anchorHeight,64,"Anchor height"), anchorTimeMs = uint(value.anchorTimeMs,64,"Anchor time"), startAtMs = uint(value.startAtMs,64,"Period start"), endAtMs = uint(value.endAtMs,64,"Period end");
  if (startAtMs === 0n || startAtMs >= endAtMs || endAtMs > anchorTimeMs) throw new Error("The settlement anchor must be at or after the period end, after its positive start.");
  const assetScript = asset(value), totalAmount = uint(value.totalAmount,128,"Period total"), awardedAmount = uint(value.awardedAmount,128,"Awarded total"), remainderAmount = uint(value.remainderAmount,128,"Remainder total");
  if (!totalAmount || awardedAmount + remainderAmount !== totalAmount) throw new Error("A positive period total must equal awards plus remainder.");
  if (!Array.isArray(value.payouts) || value.payouts.length > REWARD_SETTLEMENT_MAX_RECIPIENTS) throw new Error("A settlement supports at most ten recipients.");
  const locks = new Set<string>(), indices = new Set<number>(); let rank = 0, sum = 0n;
  const payouts = value.payouts.map(item => {
    if (!Number.isInteger(item.rank) || item.rank <= rank || item.rank > 10) throw new Error("Payout ranks must be strictly increasing from 1 to 10.");
    rank = item.rank;
    if (!Number.isInteger(item.outIndex) || item.outIndex < 0 || item.outIndex > 0xffffffff || indices.has(item.outIndex)) throw new Error("Payout output indices must be unique Uint32 integers.");
    indices.add(item.outIndex);
    const fullLock = script(item.fullLock,"Payout lock"), lock = ccc.hexFrom(fullLock.toBytes());
    if (locks.has(lock)) throw new Error("A wallet lock cannot receive more than one settlement rank.");
    locks.add(lock);
    const amount = uint(item.amount,128,"Payout amount"), storageCkbShannons = uint(item.storageCkbShannons,64,"Payout storage");
    rewardSettlementOutputCapacity({assetKind:value.assetKind,assetScript},{fullLock,amount,storageCkbShannons});
    sum += amount; if (sum > MAX_U128) throw new Error("The payout sum exceeds Uint128.");
    return {rank:item.rank,fullLock,amount,storageCkbShannons,outIndex:item.outIndex};
  });
  if (sum !== awardedAmount || (payouts.length === 0) !== (awardedAmount === 0n)) throw new Error("Payouts must exactly account for the awarded amount.");
  return {periodId:value.periodId,configHash,evidenceHash,anchorHash,anchorHeight,anchorTimeMs,startAtMs,endAtMs,assetKind:value.assetKind,assetScript,totalAmount,awardedAmount,remainderAmount,payouts};
}
function normalize(value: RewardSettlementLedgerLike): RewardSettlementLedger {
  const protocolHash = hash(value.protocolHash,"Protocol hash"), registryTypeHash = hash(value.registryTypeHash,"Registry type hash"), revision = uint(value.revision,64,"Ledger revision");
  if (!Array.isArray(value.records) || value.records.length > REWARD_SETTLEMENT_MAX_RECORDS) throw new Error("Too many settlement records; a reviewed Ledger migration is required.");
  if (revision !== BigInt(value.records.length)) throw new Error("Ledger revision must equal its append-only settlement count.");
  const ids = new Set<string>();
  const records = value.records.map(record => {const result = normalizeRecord(record);if (ids.has(result.periodId)) throw new Error("A stable period id cannot be settled twice.");ids.add(result.periodId);return result;});
  return {protocolHash,registryTypeHash,revision,records};
}
function prefixedScript(value: ccc.Script | null): Uint8Array[] {
  const bytes = value ? ccc.bytesFrom(value.toBytes()) : new Uint8Array(); return [le(bytes.length,2),bytes];
}
function encodeNormalized(value: RewardSettlementLedger): Uint8Array {
  const records = value.records.map(record => {
    const id = periodBytes(record.periodId), body = concat([le(id.length,2),id,ccc.bytesFrom(record.configHash),ccc.bytesFrom(record.evidenceHash),ccc.bytesFrom(record.anchorHash),le(record.anchorHeight,8),le(record.anchorTimeMs,8),le(record.startAtMs,8),le(record.endAtMs,8),le(record.assetKind,1),...prefixedScript(record.assetScript),le(record.totalAmount,16),le(record.awardedAmount,16),le(record.remainderAmount,16),le(record.payouts.length,1),...record.payouts.flatMap(payout => [le(payout.rank,1),...prefixedScript(payout.fullLock),le(payout.amount,16),le(payout.storageCkbShannons,8),le(payout.outIndex,4)])]);
    return [le(body.length,4),body];
  });
  const encoded = concat([ccc.bytesFrom(REWARD_SETTLEMENT_MAGIC,"utf8"),le(REWARD_SETTLEMENT_VERSION,4),ccc.bytesFrom(value.protocolHash),ccc.bytesFrom(value.registryTypeHash),le(value.revision,8),le(value.records.length,4),...records.flat()]);
  if (encoded.length > REWARD_SETTLEMENT_MAX_BYTES) throw new Error("Settlement Ledger exceeds its supported byte size; a reviewed migration is required.");
  return encoded;
}
export function validateRewardSettlementLedger(input: RewardSettlementLedgerLike): RewardSettlementLedger {
  const result = normalize(input); encodeNormalized(result); return result;
}
export function encodeRewardSettlementLedger(input: RewardSettlementLedgerLike): ccc.Hex {
  return ccc.hexFrom(encodeNormalized(normalize(input)));
}
/** Off-chain counterpart of the consensus append rule. This checks bytes,
 * not just ids: changing a historical allocation or its proof is forbidden. */
export function assertRewardSettlementAppend(beforeInput: RewardSettlementLedgerLike,afterInput: RewardSettlementLedgerLike): RewardSettlementRecord {
  const before = validateRewardSettlementLedger(beforeInput), after = validateRewardSettlementLedger(afterInput);
  if (after.protocolHash !== before.protocolHash || after.registryTypeHash !== before.registryTypeHash ||
      after.revision !== before.revision + 1n || after.records.length !== before.records.length + 1) throw new Error("A settlement update must append exactly one record to the same Ledger scope.");
  const retained = {...after,revision:before.revision,records:after.records.slice(0,-1)};
  if (encodeRewardSettlementLedger(retained) !== encodeRewardSettlementLedger(before)) throw new Error("Historical settlement bytes must remain unchanged.");
  return after.records[after.records.length - 1];
}
class Reader {
  offset = 0;
  constructor(readonly bytes: Uint8Array) {}
  take(size: number): Uint8Array {if (!Number.isSafeInteger(size) || size < 0 || this.offset + size > this.bytes.length) throw new Error("Truncated settlement Ledger.");const result=this.bytes.slice(this.offset,this.offset+size);this.offset+=size;return result;}
  num(size: number) {return ccc.numLeFromBytes(this.take(size));}
  script(nullable: boolean): ccc.Script | null {
    const size = Number(this.num(2)); if (size > REWARD_SETTLEMENT_MAX_SCRIPT_BYTES || !size && !nullable) throw new Error("Invalid settlement Script length.");
    if (!size) return null;
    const bytes = this.take(size), result = script(ccc.Script.fromBytes(bytes),"Encoded Script");
    if (ccc.hexFrom(result.toBytes()) !== ccc.hexFrom(bytes)) throw new Error("Noncanonical settlement Script.");
    return result;
  }
  end() {if (this.offset !== this.bytes.length) throw new Error("Trailing bytes in settlement Ledger or record.");}
}
export function decodeRewardSettlementLedger(input: ccc.BytesLike): RewardSettlementLedger {
  const bytes = ccc.bytesFrom(input); if (bytes.length > REWARD_SETTLEMENT_MAX_BYTES) throw new Error("Oversized settlement Ledger.");
  const reader = new Reader(bytes);
  if (ccc.bytesTo(reader.take(8),"utf8") !== REWARD_SETTLEMENT_MAGIC || reader.num(4) !== BigInt(REWARD_SETTLEMENT_VERSION)) throw new Error("Unsupported settlement Ledger encoding.");
  const protocolHash = ccc.hexFrom(reader.take(32)), registryTypeHash = ccc.hexFrom(reader.take(32)), revision = reader.num(8), count = Number(reader.num(4));
  if (count > REWARD_SETTLEMENT_MAX_RECORDS) throw new Error("Too many encoded settlement records.");
  const records = Array.from({length:count},() => {
    const record = new Reader(reader.take(Number(reader.num(4)))), idLength = Number(record.num(2));
    if (idLength < 1 || idLength > 80) throw new Error("Invalid encoded settlement period id length.");
    const periodId = ccc.bytesTo(record.take(idLength),"utf8"),configHash=ccc.hexFrom(record.take(32)),evidenceHash=ccc.hexFrom(record.take(32)),anchorHash=ccc.hexFrom(record.take(32));
    const anchorHeight=record.num(8),anchorTimeMs=record.num(8),startAtMs=record.num(8),endAtMs=record.num(8),assetKind=Number(record.num(1)) as RewardSettlementAssetKind,assetScript=record.script(true),totalAmount=record.num(16),awardedAmount=record.num(16),remainderAmount=record.num(16),payoutCount=Number(record.num(1));
    if (payoutCount > REWARD_SETTLEMENT_MAX_RECIPIENTS) throw new Error("Too many encoded settlement recipients.");
    const payouts = Array.from({length:payoutCount},() => ({rank:Number(record.num(1)),fullLock:record.script(false)!,amount:record.num(16),storageCkbShannons:record.num(8),outIndex:Number(record.num(4))}));
    record.end(); return {periodId,configHash,evidenceHash,anchorHash,anchorHeight,anchorTimeMs,startAtMs,endAtMs,assetKind,assetScript,totalAmount,awardedAmount,remainderAmount,payouts};
  });
  reader.end();
  const result = validateRewardSettlementLedger({protocolHash,registryTypeHash,revision,records});
  if (encodeRewardSettlementLedger(result) !== ccc.hexFrom(bytes)) throw new Error("Noncanonical settlement Ledger encoding.");
  return result;
}
/** Configuration/evidence changes deliberately do not create another period
 * key. The canonical Ledger must reject a second record with the same id. */
export function rewardSettlementPeriodKey(protocolHash: ccc.HexLike,registryTypeHash: ccc.HexLike,periodId: string): ccc.Hex {
  const id = periodBytes(periodId);
  return ccc.hashCkb(concat([ccc.bytesFrom(REWARD_SETTLEMENT_PERIOD_DOMAIN,"utf8"),ccc.bytesFrom(hash(protocolHash,"Protocol hash")),ccc.bytesFrom(hash(registryTypeHash,"Registry type hash")),le(id.length,2),id]));
}
