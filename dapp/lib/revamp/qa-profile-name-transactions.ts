import { ccc } from "@ckb-ccc/connector-react";
import { ConnectedTypeID, ProtocolData, TransactionRecipe, UserData } from "ssri-ckboost/types";
import { getLatestDisplayName, decodeProfileRecords } from "@/lib/profile/profile-data";
import { getIsolatedRuntime } from "@/lib/ckb/isolated-runtime.mjs";
import { makeProfileReadScope, readProfileIdentity, withProfileDeadline } from "./profile-model";
import { verifyQaAchievementClaimSignature } from "./qa-achievements-claim-transactions";
import { QA_ACHIEVEMENTS_OWNER, QA_ACHIEVEMENTS_PROTOCOL } from "./qa-achievements-pins";
import { qaTelegramEnabled } from "./qa-telegram";
import { qaNameEnabled } from "./qa-profile-name-scope";
import { workflowOperatorLock, workflowWalletDeps } from "./reward-workflow-code";

// The local operator signs first. Nothing in this module can sign on behalf
// of Account 1 or accept arbitrary signing payloads from the profile page.
export const QA_NAME_ADMIN_HASH = QA_ACHIEVEMENTS_OWNER;
export const QA_NAME_ADDRESS = "ckt1qrejnmlar3r452tcg57gvq8patctcgy8acync0hxfnyka35ywafvkqgjnzna3m76h52ujdc98ppftl7gre3tfhdgqqmrcnfq";
const ADMIN = workflowOperatorLock();
const OWNER = ccc.Script.from({...ADMIN, args: "0x1298a7d8efdabd15c93705384295ffc81e62b4dda800"});
const PROTOCOL = QA_ACHIEVEMENTS_PROTOCOL;
const GENESIS = "0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606";
const USER_CODE = "0xecc4b989dc3bfc2f80e22226d14b4b04257e8f4bf3d8298f80619b798e12cb2c";
const USER_DATA_HASH = "0x76dbd826aa15708eee36d857fde53b92eb7904bfd0e6fe0ccf6d16c263bc4382";
const EMPTY = ccc.hexFrom(new Uint8Array(85));
const RECIPE = ccc.hexFrom(TransactionRecipe.encode({
  method_path: ccc.hexFrom(ccc.bytesFrom("CKBoostUser.update_verification_data", "utf8")),
  arguments: [{arg_type: 2, data: ccc.numToBytes(0, 4)}],
  cell_deps: null, header_deps: null,
}));
const MAX_COST = 500n * 100_000_000n;
const MAX_FEE = 100_000n;

type Mode = "create" | "rename";
type Guard = () => boolean;
export interface QaNamePlan {
  mode: Mode;
  address: string;
  previousName: string | null;
  name: string;
  transactionHash: ccc.Hex;
  transactionHex: ccc.Hex;
  feeShannons: string;
  storageShannons: string;
  adminRefundShannons: string;
}
export interface QaNameReceipt extends QaNamePlan {
  phase: "admin-signed" | "broadcast-attempted";
}
type Result = {status: "pending" | "unknown" | "confirmed" | "rejected"; message: string};
type Stage = "preview" | "owner" | "both";
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

function scope(client: ccc.Client) {
  const r = getIsolatedRuntime();
  check(qaTelegramEnabled() && r && r.rpcUrl === "https://testnet.ckbapp.dev/"
    && r.executorUrl === "http://127.0.0.1:9091/" && ccc.Script.from(r.protocol.typeScript).hash() === PROTOCOL
    && ADMIN.hash() === QA_NAME_ADMIN_HASH, "Only the isolated QA profile is allowed.");
  const code = r.current.testnet.ckboostUserType;
  check(code?.typeHash === USER_CODE && code.dataHash === USER_DATA_HASH && code.isTypeId
    && code.typeScript && ccc.Script.from(code.typeScript).hash() === USER_CODE, "Unexpected QA UserType deployment.");
  check(client.addressPrefix === "ckt" &&
    /^(?:https:\/\/testnet\.ckb(?:app)?\.dev\/?|wss:\/\/testnet\.ckb(?:app)?\.dev\/ws)$/.test(client.url),
    "Switch to the isolated Testnet client.");
  return {script: r.protocol.typeScript, lock: r.sources.protocolManifest.protocolLockScript as ccc.ScriptLike,
    codePoint: ccc.OutPoint.from({txHash: code.transactionHash, index: code.index})};
}

function reviewOrigin() {
  check(typeof window !== "undefined" && window.location.origin === "http://localhost:9014"
    && qaNameEnabled(window.location.host), "Open the local QA review on localhost:9014.");
}

function witness(i: number, lock = EMPTY) {
  return ccc.hexFrom(ccc.WitnessArgs.from({lock, outputType: i === 0 ? RECIPE : undefined}).toBytes());
}
function same(a: ccc.Cell | undefined, b: ccc.Cell) {
  return a && a.outPoint.eq(b.outPoint) && a.cellOutput.eq(b.cellOutput) && a.outputData === b.outputData;
}

async function parent(client: ccc.Client, point: ccc.OutPoint, live: boolean, six = false) {
  const [p, current, tip] = await Promise.all([
    client.getTransactionNoCache(point.txHash),
    live ? client.getCellLiveNoCache(point, true, true) : undefined,
    six ? client.getTipHeader() : undefined,
  ]);
  const index = Number(point.index);
  check(p?.status === "committed" && p.blockNumber != null && p.blockHash && p.transaction.hash() === point.txHash
    && p.transaction.outputs[index] && p.transaction.outputsData[index]
    && (await client.getHeaderByNumberNoCache(p.blockNumber))?.hash === p.blockHash,
    "The input has no canonical QA parent.");
  check(!six || (tip && tip.number >= p.blockNumber + 5n), "Wait for six confirmations on the first name.");
  const cell = ccc.Cell.from({outPoint: point, cellOutput: p.transaction.outputs[index], outputData: p.transaction.outputsData[index]});
  check(!live || same(current, cell), "A reviewed input is no longer live. Check the original receipt.");
  return cell;
}

async function currentUser(client: ccc.Client) {
  const {cells} = await client.findCellsPagedNoCache({
    script: {codeHash: USER_CODE, hashType: "type", args: "0x"},
    scriptType: "type", scriptSearchMode: "prefix", withData: true,
  }, "asc", 100);
  check(cells.length < 100, "Incomplete QA user index.");
  const matches = cells.filter(c => c.cellOutput.lock.eq(OWNER)
    && c.cellOutput.type && ccc.hexFrom(ConnectedTypeID.decode(c.cellOutput.type.args).connected_key) === PROTOCOL);
  check(matches.length <= 1, "Multiple QA profiles found for this wallet.");
  return matches[0];
}

function plain(cell: ccc.Cell, lock: ccc.Script) {
  return cell.cellOutput.lock.eq(lock) && !cell.cellOutput.type && cell.outputData === "0x"
    && cell.cellOutput.capacity >= ccc.CellOutput.from({lock}, "0x").capacity;
}

async function funding(client: ccc.Client, lock: ccc.Script, extra = 0n) {
  const {cells} = await client.findCellsPagedNoCache({
    script: lock, scriptType: "lock", scriptSearchMode: "exact", withData: true,
    filter: {scriptLenRange: [0, 1], outputDataLenRange: [0, 1]},
  }, "asc", 100);
  const cell = cells.find(c => plain(c, lock) && c.cellOutput.capacity >= ccc.CellOutput.from({lock}, "0x").capacity + extra);
  check(cell, "No suitable ordinary Testnet funding input.");
  return cell;
}

// Reconstruct the one permitted UserData change independently of the SDK
// draft. The creation recipe resets the activity timestamp to zero.
function profile(mode: Mode, input: ccc.Cell, bytes: ccc.Hex) {
  const create = mode === "create";
  check(create || mode === "rename", "Invalid QA step.");
  const name = create ? "Yuqi" : "QA Operator";
  const old = create ? null : UserData.decode(input.outputData);
  const previousName = old && getLatestDisplayName(old.profile_data);
  const before = old?.profile_data ?? [];
  check(create ? plain(input, OWNER) : input.cellOutput.lock.eq(OWNER)
    && input.cellOutput.type?.codeHash === USER_CODE && input.cellOutput.type.hashType === "type"
    && ccc.hexFrom(ConnectedTypeID.decode(input.cellOutput.type.args).connected_key) === PROTOCOL
    && old && ccc.hexFrom(UserData.encode(old)) === input.outputData
    && before.length === 1 && previousName === "Yuqi", "Expected the original QA operator profile.");
  const updated = UserData.decode(bytes);
  const entry = updated.profile_data[before.length];
  const createdAt = entry && decodeProfileRecords([entry])[0]?.createdAt;
  check(typeof createdAt === "number" && Number.isSafeInteger(createdAt) && createdAt > 0
    && createdAt <= Date.now() + 300_000 && getLatestDisplayName(updated.profile_data) === name,
    "Unexpected name or timestamp.");
  const timestamp = updated.last_activity_timestamp;
  check(create ? timestamp === 0n : timestamp >= BigInt(createdAt - 1000) && timestamp <= BigInt(createdAt + 120_000),
    "The activity timestamp changed unexpectedly.");
  const expected = ccc.hexFrom(UserData.encode({
    ...(old ?? {verification_data: {telegram_personal_chat_id: 0n, identity_verification_data: "0x"},
      total_points_earned: 0n, submission_records: [], last_bonus_streak_at: 0n}),
    profile_data: [...before, ccc.hexFrom(ccc.bytesFrom(JSON.stringify({
      kind: "display_name", version: 1, createdAt, payload: {value: name},
    }), "utf8"))], last_activity_timestamp: timestamp,
  }));
  check(bytes === expected, "Only a display name and its timestamp may change.");
  const type = create ? ccc.Script.from({codeHash: USER_CODE, hashType: "type", args: ConnectedTypeID.encode({
    type_id: ccc.hashTypeId(ccc.CellInput.from({previousOutput: input.outPoint, since: 0}), 0), connected_key: PROTOCOL,
  })}) : input.cellOutput.type!;
  return {name, previousName, output: ccc.CellOutput.from({lock: OWNER, type}, bytes)};
}

function compose(client: ccc.Client, mode: Mode, inputs: ccc.Cell[], protocol: ccc.Cell, bytes: ccc.Hex): QaNamePlan {
  const {script, lock, codePoint} = scope(client);
  const [first, admin] = inputs;
  const funds = mode === "create" ? first : inputs[2];
  const config = ProtocolData.decode(protocol.outputData).protocol_config;
  check(protocol.cellOutput.type?.eq(script) && protocol.cellOutput.lock.eq(lock)
    && config.admin_lock_hash_vec.some(h => ccc.hexFrom(h) === QA_NAME_ADMIN_HASH)
    && ccc.hexFrom(config.script_code_hashes.ckb_boost_user_type_code_hash) === USER_CODE, "Invalid QA protocol authorization.");
  check(plain(admin, ADMIN) && plain(funds, OWNER) && inputs.length === (mode === "create" ? 2 : 3)
    && new Set(inputs.map(c => c.outPoint.toBytes().join(","))).size === inputs.length, "Unexpected QA funding inputs.");
  const {name, previousName, output} = profile(mode, first, bytes);
  const storage = output.capacity - (mode === "create" ? 0n : first.cellOutput.capacity);
  check(storage > 0n && storage <= MAX_COST, "Unexpected QA storage increase.");
  const tx = ccc.Transaction.from({
    inputs: inputs.map(c => ({previousOutput: c.outPoint, since: 0})),
    outputs: [output, admin.cellOutput.clone(), funds.cellOutput.clone()],
    outputsData: [bytes, "0x", "0x"],
    cellDeps: [{outPoint: codePoint, depType: "code"}, {outPoint: protocol.outPoint, depType: "code"}, ...workflowWalletDeps()],
    witnesses: inputs.map((_, i) => i < 2 ? witness(i) : "0x"),
  });
  const fee = BigInt(tx.toBytes().length + 4) * 2n;
  check(fee <= MAX_FEE && funds.cellOutput.capacity >= storage + fee + ccc.CellOutput.from({lock: OWNER}, "0x").capacity,
    "Insufficient QA operator funding or invalid fee.");
  tx.outputs[2].capacity -= storage + fee;
  return {mode, address: QA_NAME_ADDRESS, name, previousName, transactionHash: tx.hash(), transactionHex: ccc.hexFrom(tx.toBytes()),
    storageShannons: String(storage), feeShannons: String(fee), adminRefundShannons: String(admin.cellOutput.capacity)};
}

function matchPlan(plan: QaNamePlan, expected: QaNamePlan) {
  check(plan.mode === expected.mode && plan.address === expected.address && plan.previousName === expected.previousName
    && plan.name === expected.name && plan.transactionHash === expected.transactionHash
    && plan.feeShannons === expected.feeShannons && plan.storageShannons === expected.storageShannons
    && plan.adminRefundShannons === expected.adminRefundShannons, "The reviewed name, transaction or costs changed.");
}
function parse(plan: QaNamePlan, stage: Stage) {
  check(plan && (plan.mode === "create" || plan.mode === "rename") && plan.address === QA_NAME_ADDRESS
    && typeof plan.transactionHex === "string" && plan.transactionHex.length <= 60_000, "Invalid QA name transaction.");
  const tx = ccc.Transaction.fromBytes(plan.transactionHex);
  check(tx.hash() === plan.transactionHash && ccc.hexFrom(tx.toBytes()) === plan.transactionHex
    && tx.inputs.length === (plan.mode === "create" ? 2 : 3) && tx.cellDeps.length === 4 && tx.outputs.length === 3
    && tx.outputsData.length === 3 && tx.witnesses.length === tx.inputs.length
    && (tx.inputs.length === 2 || tx.witnesses[2] === "0x"), "The saved QA transaction changed.");
  for (const i of [0, 1]) {
    const lock = ccc.WitnessArgs.fromBytes(tx.witnesses[i]).lock;
    const signed = stage === "both" || (stage === "owner" && i === 0);
    check(lock && ccc.bytesFrom(lock).length === 85 && (lock !== EMPTY) === signed && tx.witnesses[i] === witness(i, lock),
      "Unexpected wallet witness or verification recipe.");
  }
  return tx;
}

async function validate(client: ccc.Client, plan: QaNamePlan, stage: Stage, live = true) {
  const {codePoint} = scope(client);
  const tx = parse(plan, stage);
  check(tx.cellDeps[0].outPoint.eq(codePoint), "The pinned QA code changed.");
  const [genesis, code, inputs, protocol, indexed, known] = await Promise.all([
    client.getHeaderByNumberNoCache(0), client.getCellLiveNoCache(codePoint, true, true),
    Promise.all(tx.inputs.map((i, index) => parent(client, i.previousOutput, live, plan.mode === "rename" && index === 0))),
    parent(client, tx.cellDeps[1].outPoint, live), live ? currentUser(client) : undefined,
    live ? client.getTransactionNoCache(plan.transactionHash) : undefined,
  ]);
  check(genesis?.hash === GENESIS && code?.outPoint.eq(codePoint) && code.cellOutput.type?.hash() === USER_CODE
    && ccc.hashCkb(code.outputData) === USER_DATA_HASH, "The QA network or deployed UserType changed.");
  if (live) {
    check(!known || known.status === "unknown", "The node already knows this transaction. Check confirmation.");
    check(plan.mode === "create" ? !indexed : same(indexed, inputs[0]), "The operator profile has changed.");
  }
  const expected = compose(client, plan.mode, inputs, protocol, tx.outputsData[0]);
  matchPlan(plan, expected);
  if (stage !== "preview") await verifyQaAchievementClaimSignature(tx, inputs, OWNER, 0);
  if (stage === "both") await verifyQaAchievementClaimSignature(tx, inputs, ADMIN, 1);
  return {tx, inputs, protocol};
}

// Used only by the local operator runner. The SDK supplies the actual profile
// bytes, first input and recipe. Rebuild funding, witnesses and dependencies
// before either wallet signs and require the SDK result to agree.
export async function prepareQaName(client: ccc.Client, mode: Mode, draft: ccc.Transaction) {
  const {codePoint} = scope(client);
  check(draft.inputs.length === 1 && draft.outputs.length === 1 && draft.outputsData.length === 1
    && draft.cellDeps.length === 2 && draft.cellDeps[0].outPoint.eq(codePoint)
    && draft.cellDeps.every(d => d.depType === "code") && !draft.headerDeps.length
    && ccc.WitnessArgs.fromBytes(draft.witnesses[0]).outputType === RECIPE, "Unexpected profile draft.");
  const [first, admin, protocol, funds] = await Promise.all([
    parent(client, draft.inputs[0].previousOutput, true), funding(client, ADMIN),
    parent(client, draft.cellDeps[1].outPoint, true), mode === "rename" ? funding(client, OWNER, MAX_COST + MAX_FEE) : undefined,
  ]);
  const plan = compose(client, mode, funds ? [first, admin, funds] : [first, admin], protocol, draft.outputsData[0]);
  const {tx} = await validate(client, plan, "preview");
  check(tx.inputs[0].eq(draft.inputs[0]) && tx.outputs[0].lock.eq(draft.outputs[0].lock)
    && tx.outputs[0].type?.eq(draft.outputs[0].type!), "The SDK draft does not match the operator or profile type.");
  return plan;
}

export async function verifyQaNamePlan(client: ccc.Client, plan: QaNamePlan) {
  await withProfileDeadline(() => validate(client, {...plan}, "owner"), undefined, 45_000);
}

async function sign(signer: ccc.Signer, plan: QaNamePlan, admin: boolean, guard: Guard) {
  const client = signer.client;
  const {tx, inputs} = await withProfileDeadline(() => validate(client, plan, admin ? "owner" : "preview"), undefined, 45_000);
  const role = admin ? ADMIN : OWNER;
  const checkAccount = async () => {
    check((await signer.getRecommendedAddressObj()).script.eq(role) && signer.client === client && guard(),
      "The QA wallet or reviewed transaction changed.");
  };
  await checkAccount();
  const prepared = await signer.prepareTransaction(tx.clone());
  check(ccc.hexFrom(prepared.toBytes()) === plan.transactionHex, "Wallet preparation changed the reviewed transaction.");
  await checkAccount();
  const signed = await signer.signOnlyTransaction(prepared);
  check(signed.witnesses[admin ? 0 : 1] === tx.witnesses[admin ? 0 : 1] && signed.hash() === plan.transactionHash,
    "The wallet changed another witness or the reviewed transaction.");
  const next = {...plan, transactionHex: ccc.hexFrom(signed.toBytes())};
  const verified = parse(next, admin ? "both" : "owner");
  await verifyQaAchievementClaimSignature(verified, inputs, OWNER, 0);
  if (admin) await verifyQaAchievementClaimSignature(verified, inputs, ADMIN, 1);
  return next;
}

export function signQaNameOperator(signer: ccc.Signer, preview: QaNamePlan, guard: Guard) {
  return sign(signer, {...preview}, false, guard);
}

const key = (plan: QaNamePlan) => ["ckboost:qa-profile-name:v1", PROTOCOL, OWNER.hash(), plan.mode].join(":");

export function readQaNameReceipt(plan: QaNamePlan): QaNameReceipt | null {
  reviewOrigin();
  const original = parse(plan, "owner");
  const raw = window.localStorage.getItem(key(plan));
  if (raw === null) return null;
  const saved = JSON.parse(raw) as QaNameReceipt;
  check(saved && (saved.phase === "admin-signed" || saved.phase === "broadcast-attempted"), "Invalid saved profile receipt.");
  matchPlan(saved, plan);
  check(parse(saved, "both").witnesses[0] === original.witnesses[0], "The operator signature changed.");
  return saved;
}

function operatorPlan(receipt: QaNameReceipt): QaNamePlan {
  const tx = parse(receipt, "both");
  tx.witnesses[1] = witness(1);
  return {...receipt, transactionHex: ccc.hexFrom(tx.toBytes())};
}

function unchanged(plan: QaNamePlan, previous: QaNameReceipt | null) {
  check(JSON.stringify(readQaNameReceipt(plan)) === JSON.stringify(previous),
    "The saved receipt changed. Reload this review before another action.");
}
function save(plan: QaNamePlan, receipt: QaNameReceipt, previous: QaNameReceipt | null) {
  unchanged(plan, previous);
  window.localStorage.setItem(key(plan), JSON.stringify(receipt));
  unchanged(plan, receipt);
  return receipt;
}

let busy = false;
async function exclusive<T>(plan: QaNamePlan, run: () => Promise<T>): Promise<T> {
  reviewOrigin();
  check(!busy, "Another profile operation is running.");
  busy = true;
  try {
    if (!window.navigator.locks) return await run();
    return await window.navigator.locks.request(key(plan), {ifAvailable: true}, async lock => {
      check(lock, "Another tab is processing this profile.");
      return run();
    });
  } finally { busy = false; }
}

export function signQaNameAdmin(signer: ccc.Signer, value: QaNamePlan, guard: Guard): Promise<QaNameReceipt> {
  const plan = {...value};
  return exclusive(plan, async () => {
    unchanged(plan, null);
    const probe = key(plan) + ":probe";
    window.localStorage.setItem(probe, JSON.stringify(plan) + " ".repeat(128));
    window.localStorage.removeItem(probe);
    const signed = await sign(signer, plan, true, () => {unchanged(plan, null); return guard();});
    return save(plan, {...signed, phase: "admin-signed"}, null);
  });
}

export function submitQaName(signer: ccc.Signer, value: QaNameReceipt, guard: Guard): Promise<QaNameReceipt> {
  const saved = {...value};
  return exclusive(saved, async () => {
    check(saved.phase === "admin-signed", "Already attempted. Check confirmation instead.");
    const client = signer.client;
    const plan = operatorPlan(saved);
    unchanged(plan, saved);
    const {tx} = await withProfileDeadline(() => validate(client, saved, "both"), undefined, 45_000);
    const cycles = await withProfileDeadline(() => client.estimateCycles(tx.clone()));
    check(cycles > 0n && (await signer.getRecommendedAddressObj()).script.eq(ADMIN)
      && signer.client === client && guard(), "Check the QA Account 1 wallet and signed transaction.");
    scope(client);
    const attempt = save(plan, {...saved, phase: "broadcast-attempted"}, saved);
    check(await client.sendTransactionNoCache(tx) === saved.transactionHash, "Unexpected hash. Keep the receipt.");
    return attempt;
  });
}

export async function confirmQaName(client: ccc.Client, value: QaNameReceipt): Promise<Result> {
  scope(client);
  const saved = {...value};
  parse(saved, "both");
  return withProfileDeadline<Result>(async signal => {
    const record = await client.getTransactionNoCache(saved.transactionHash);
    if (!record || record.status === "unknown") return {status: "unknown", message: "No confirmation yet. Keep the receipt."};
    if (record.status === "rejected") return {status: "rejected", message: "The node rejected this transaction. Keep the receipt for review."};
    if (record.status !== "committed") return {status: "pending", message: "Waiting for a block."};
    check(record.blockNumber != null && record.blockHash && ccc.hexFrom(record.transaction.toBytes()) === saved.transactionHex,
      "The committed transaction does not match both signatures.");
    const [header, tip] = await Promise.all([client.getHeaderByNumberNoCache(record.blockNumber), client.getTipHeader()]);
    check(header?.hash === record.blockHash, "The confirmation block is no longer canonical.");
    if (tip.number < record.blockNumber + 5n) return {status: "pending", message: "Waiting for six confirmations."};
    const {protocol, tx} = await validate(client, saved, "both", false);
    const indexed = await currentUser(client);
    const address = await ccc.Address.fromString(QA_NAME_ADDRESS, client);
    const identity = await readProfileIdentity(makeProfileReadScope(client, protocol, address, "testnet"), signal);
    const output = ccc.Cell.from({outPoint: {txHash: saved.transactionHash, index: 0}, cellOutput: tx.outputs[0], outputData: tx.outputsData[0]});
    const live = await client.getCellLiveNoCache(output.outPoint, true, true);
    // A rename consumes the creation output. Verify the direct successor
    // and both profiles instead of treating a missing live cell as success.
    if (!live && saved.mode === "create" && indexed && indexed.outPoint.index === 0n) {
      // The node includes pending spends, but the indexer only sees committed cells.
      if (indexed.outPoint.eq(output.outPoint)) {
        return {status: "pending", message: "Profile created. Waiting for the profile index to catch up."};
      }
      const successor = await client.getTransactionNoCache(indexed.outPoint.txHash);
      check(successor?.status === "committed" && successor.blockNumber != null && successor.blockHash
        && successor.transaction.hash() === indexed.outPoint.txHash && successor.transaction.inputs[0]?.previousOutput.eq(output.outPoint)
        && successor.blockNumber > record.blockNumber
        && (await client.getHeaderByNumberNoCache(successor.blockNumber))?.hash === successor.blockHash,
        "Cannot verify the link between the original profile and the current name.");
      if (tip.number < successor.blockNumber + 5n) return {status: "pending", message: "Profile created. Waiting for the rename to reach six confirmations."};
      const next = profile("rename", output, indexed.outputData);
      const current = await client.getCellLiveNoCache(indexed.outPoint, true, true);
      check(same(current, indexed) && same(identity.userCell ?? undefined, indexed)
        && identity.displayName === next.name && indexed.cellOutput.eq(next.output)
        && successor.transaction.outputs[0]?.eq(next.output) && successor.transaction.outputsData[0] === indexed.outputData,
        "The current operator profile differs from the verified rename.");
      return {status: "confirmed", message: "Profile created as " + saved.name + ". The same profile now displays " + next.name + "."};
    }
    check(same(indexed, output) && same(live, output) && same(identity.userCell ?? undefined, output)
      && identity.displayName === saved.name, "The current operator profile must show the exact confirmed output.");
    return {status: "confirmed", message: "Six confirmations verified. The QA operator profile displays " + saved.name + "."};
  }, undefined, 45_000);
}
