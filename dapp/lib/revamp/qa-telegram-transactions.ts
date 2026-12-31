import { reviewedCommunityRevision } from "@/lib/ckb/qa-funding-upgrade-runtime.mjs";
import {ccc} from "@ckb-ccc/connector-react";
import {ConnectedTypeID, ProtocolData, TransactionRecipe, UserData} from "ssri-ckboost/types";
import {getIsolatedRuntime} from "@/lib/ckb/isolated-runtime.mjs";
import {verifyQaAchievementClaimSignature} from "./qa-achievements-claim-transactions";
import {withProfileDeadline} from "./profile-model";

// Only the local verification service issues this pseudonym. No Telegram login
// payload, identity, bot token or raw chat ID belongs in the receipt.
const PROFILE = "0x4faf44b759bbcd6218fdb86acb3a27b28c1d41a867c21a60d0b169745563ee06";
const REVISION = "0x0673ed0f54bb51f7f2a0d711e30206707d2d657eabb549d23618972fa00963f7";
const PROTOCOL = "0x4eacaf9b1a120d2bfd99f26fcedfdcfe6ef116484e9b478b0a104a872316e034";
const USER_TYPE = "0x71da849b8da51bd2bf556d8c07813b9232269055097188e6c596db1475ed2556";
const ADMIN = ccc.Script.from({
  codeHash: "0xf329effd1c475a2978453c8600e1eaf0bc2087ee093c3ee64cc96ec6847752cb",
  hashType: "type", args: "0x1270de01d042a23bfab1dc06375138b48ea03d006900",
});
const MEMBER = ccc.Script.from({...ADMIN, args: "0x121eed0a14e8cc8d5f81e2a82abc4e8f70bc772d4400"});
const PROTOCOL_LOCK = ccc.Script.from({
  codeHash: "0xe91b5a78463c293318331c21d372e031eb9ffad87b379fbe0563222fcdd28815",
  hashType: "type", args: ConnectedTypeID.encode({type_id: ADMIN.hash(), connected_key: PROTOCOL}),
});
const WALLET_DEPS: ccc.CellDepLike[] = [
  {outPoint: {txHash: "0xf8de3bb47d055cdf460d93a2a6e1b05f7432f9777c8c474abf4eec1d4aee5d37", index: 0}, depType: "depGroup"},
  {outPoint: {txHash: "0xec18bf0d857c981c3d1f4e17999b9b90c484b303378e94de1a57b0872f5d4602", index: 0}, depType: "code"},
];
const RECIPE = ccc.hexFrom(TransactionRecipe.encode({
  method_path: ccc.hexFrom(ccc.bytesFrom("CKBoostUser.update_verification_data", "utf8")),
  arguments: [{arg_type: 2, data: ccc.numToBytes(0, 4)}],
  cell_deps: null, header_deps: null,
}));
const EMPTY = ccc.hexFrom(new Uint8Array(85));
const MAX_FEE = 100_000n;
const KEY = ["ckboost:qa-telegram:v1", REVISION, USER_TYPE].join(":");
type Guard = () => boolean;
export interface QaTelegramPrepared {
  chatTag: string;
  transactionHash: ccc.Hex;
  transactionHex: ccc.Hex;
  feeShannons: string;
}
export interface QaTelegramReceipt extends QaTelegramPrepared {
  phase: "admin-signed" | "contributor-signed" | "broadcast-attempted";
}
type Result = {status: "confirmed" | "pending" | "unknown" | "rejected"; message: string};

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

function qa(client?: ccc.Client) {
  const r = getIsolatedRuntime();
  check(typeof window !== "undefined" && ["http://localhost:9004", "http://127.0.0.1:9004"].includes(window.location.origin)
    && r?.schema === "ckboost-isolated-testnet-runtime/v6" && r.network === "testnet"
    && r.profileHash === PROFILE && reviewedCommunityRevision(r) === REVISION && r.protocol.typeHash === PROTOCOL
    && ccc.Script.from(r.protocol.typeScript).hash() === PROTOCOL, "Only the isolated local QA v6 deployment is allowed.");
  if (client) {
    const u = new URL(client.url);
    check(client.addressPrefix === "ckt" && ["testnet.ckbapp.dev", "testnet.ckb.dev"].includes(u.hostname)
      && !u.port && !u.search && !u.hash && !u.username && !u.password
      && ((u.protocol === "https:" && u.pathname === "/") || (u.protocol === "wss:" && u.pathname === "/ws")),
    "The wallet must use the official Testnet client.");
  }
  const code = r.current.testnet.ckboostUserType;
  check(code?.isTypeId && code.typeScript && ccc.Script.from(code.typeScript).hash() === code.typeHash,
    "The QA UserType pin is unavailable.");
  return {code, protocol: r.protocol.typeScript};
}

async function actor(signer: ccc.Signer, client: ccc.Client, lock: ccc.Script, guard: Guard) {
  qa(client);
  check(guard() && signer.client === client, "The wallet or session changed.");
  const address = await withProfileDeadline(() => signer.getRecommendedAddressObj());
  check(guard() && signer.client === client && address.script.eq(lock),
    lock.eq(ADMIN) ? "Connect QA Account 1." : "Connect the QA contributor wallet ending in gp89.");
}

function tag(value: string) {
  check(typeof value === "string" && /^[1-9][0-9]{18}$/.test(value)
    && BigInt(value) >= (1n << 62n) && BigInt(value) < (1n << 63n),
    "Invalid QA verification tag.");
  return BigInt(value);
}

function witness(index: number, lock = EMPTY) {
  return ccc.hexFrom(ccc.WitnessArgs.from({lock, outputType: index === 0 ? RECIPE : undefined}).toBytes());
}

function parse(value: QaTelegramPrepared, phase?: QaTelegramReceipt["phase"]) {
  tag(value.chatTag);
  check(typeof value.transactionHex === "string" && value.transactionHex.length <= 100_002,
    "Invalid verification transaction size.");
  const tx = ccc.Transaction.fromBytes(value.transactionHex);
  check(ccc.hexFrom(tx.toBytes()) === value.transactionHex && tx.hash() === value.transactionHash
    && tx.inputs.length === 3 && tx.outputs.length === 3 && tx.outputsData.length === 3
    && tx.witnesses.length === 3 && tx.witnesses[2] === "0x" && tx.cellDeps.length === 4
    && value.feeShannons === fee(tx).toString() && tx.outputs[0].type?.hash() === USER_TYPE
    && tx.outputs[0].lock.eq(MEMBER) && tx.outputs[1].lock.eq(ADMIN) && tx.outputs[2].lock.eq(MEMBER)
    && UserData.decode(tx.outputsData[0]).verification_data.telegram_personal_chat_id === tag(value.chatTag),
    "The verification receipt does not match the reviewed transaction.");
  for (const i of [0, 1]) {
    const lock = ccc.WitnessArgs.fromBytes(tx.witnesses[i]).lock;
    const signed = phase !== undefined && (i === 1 || phase !== "admin-signed");
    check(lock && ccc.bytesFrom(lock).length === 85 && (lock !== EMPTY) === signed
      && tx.witnesses[i] === witness(i, lock), "The verification witnesses or recipe changed.");
  }
  return tx;
}

export function readQaTelegramReceipt(): QaTelegramReceipt | null {
  if (typeof window === "undefined") return null;
  qa();
  const raw = window.localStorage.getItem(KEY);
  if (raw === null) return null;
  const r = JSON.parse(raw) as QaTelegramReceipt;
  check(r && ["admin-signed", "contributor-signed", "broadcast-attempted"].includes(r.phase),
    "Invalid saved verification phase. Keep the existing receipt.");
  parse(r, r.phase);
  return r;
}

function unchanged(expected: QaTelegramReceipt | null) {
  check(JSON.stringify(readQaTelegramReceipt()) === JSON.stringify(expected),
    "A saved verification already exists or changed. Reload and check it before continuing.");
}

function save(value: QaTelegramReceipt, previous: QaTelegramReceipt | null) {
  unchanged(previous);
  parse(value, value.phase);
  window.localStorage.setItem(KEY, JSON.stringify(value));
  unchanged(value);
  return value;
}

let busy = false;
async function exclusive<T>(run: () => Promise<T>): Promise<T> {
  check(!busy, "Another verification is in progress.");
  busy = true;
  try {
    if (!window.navigator.locks) return await run();
    return await window.navigator.locks.request(KEY, {ifAvailable: true}, async lock => {
      check(lock, "Another tab is processing this verification.");
      return run();
    });
  } finally { busy = false; }
}

function same(a: ccc.Cell | undefined, b: ccc.Cell) {
  return a && a.outPoint.eq(b.outPoint) && a.cellOutput.eq(b.cellOutput) && a.outputData === b.outputData;
}

async function parentOutput(client: ccc.Client, point: ccc.OutPoint, live: boolean) {
  const [p, cell] = await Promise.all([
    client.getTransactionNoCache(point.txHash),
    live ? client.getCellLiveNoCache(point, true, true) : undefined,
  ]);
  const index = Number(point.index);
  check(p?.status === "committed" && p.blockNumber != null && p.blockHash && p.transaction.hash() === point.txHash
    && p.transaction.outputs[index] && p.transaction.outputsData[index]
    && (await client.getHeaderByNumberNoCache(p.blockNumber))?.hash === p.blockHash,
    "An input is missing from its canonical parent block.");
  const out = ccc.Cell.from({outPoint: point, cellOutput: p.transaction.outputs[index], outputData: p.transaction.outputsData[index]});
  check(!live || same(cell, out), "A reviewed cell changed or was spent. Keep any existing receipt.");
  return out;
}

async function currentUser(client: ccc.Client, chatTag: string) {
  const {code} = qa(client);
  const {cells} = await client.findCellsPagedNoCache({
    script: {codeHash: code.typeHash, hashType: "type", args: "0x"},
    scriptType: "type", scriptSearchMode: "prefix", withData: true,
  }, "asc", 100);
  check(cells.length < 100, "Cannot verify uniqueness across an incomplete QA user list.");
  const users = cells.filter(c => {
    const script = c.cellOutput.type;
    check(script?.codeHash === code.typeHash && script.hashType === "type", "Unexpected UserType in the index.");
    if (ccc.hexFrom(ConnectedTypeID.decode(script.args).connected_key) !== PROTOCOL) return false;
    if (c.cellOutput.lock.eq(MEMBER)) return true;
    check(UserData.decode(c.outputData).verification_data.telegram_personal_chat_id !== tag(chatTag),
      "This QA verification is already associated with another wallet.");
    return false;
  });
  check(users.length === 1 && users[0].cellOutput.type?.hash() === USER_TYPE,
    "Expected exactly one registered gp89 profile with its original UserType.");
  return users[0];
}

async function protocolCell(client: ccc.Client) {
  const {protocol} = qa(client);
  const {cells} = await client.findCellsPagedNoCache({
    script: protocol, scriptType: "type", scriptSearchMode: "exact", withData: true,
  }, "asc", 2);
  check(cells.length === 1, "The unique QA protocol could not be located.");
  return cells[0];
}

function plain(cell: ccc.Cell, lock: ccc.Script) {
  return cell.cellOutput.lock.eq(lock) && !cell.cellOutput.type && cell.outputData === "0x"
    && cell.cellOutput.capacity >= ccc.CellOutput.from({lock}, "0x").capacity + (lock.eq(MEMBER) ? MAX_FEE : 0n);
}

async function funding(client: ccc.Client, lock: ccc.Script) {
  const {cells} = await client.findCellsPagedNoCache({
    script: lock, scriptType: "lock", scriptSearchMode: "exact", withData: true,
    filter: {scriptLenRange: [0, 1], outputDataLenRange: [0, 1]},
  }, "asc", 100);
  const cell = cells.find(c => plain(c, lock));
  check(cell, "No suitable ordinary CKB cell for the required wallet.");
  return cell;
}

function fee(tx: ccc.Transaction) {
  // Both OmniLock placeholders have their final size. Use 2,000 shannons/kB.
  const amount = BigInt(tx.toBytes().length + 4) * 2n;
  check(amount <= MAX_FEE, "Verification exceeds the QA network fee limit.");
  return amount;
}

function compose(client: ccc.Client, inputs: ccc.Cell[], protocol: ccc.Cell, chatTag: string) {
  const {code} = qa(client);
  const [user, admin, funds] = inputs;
  const config = ProtocolData.decode(protocol.outputData).protocol_config;
  const admins = config.admin_lock_hash_vec.map(h => ccc.hexFrom(h));
  check(protocol.cellOutput.type?.hash() === PROTOCOL && protocol.cellOutput.lock.eq(PROTOCOL_LOCK)
    && ccc.hexFrom(config.script_code_hashes.ckb_boost_user_type_code_hash) === code.typeHash
    && admins.includes(ADMIN.hash()) && !admins.includes(MEMBER.hash()), "Invalid QA protocol or Admin authorization.");
  check(user.cellOutput.lock.eq(MEMBER) && user.cellOutput.type?.hash() === USER_TYPE
    && user.cellOutput.type.codeHash === code.typeHash && plain(admin, ADMIN) && plain(funds, MEMBER),
    "Only gp89, an ordinary Account 1 authorization cell and ordinary gp89 fee funds are allowed.");
  const data = UserData.decode(user.outputData);
  check(data.verification_data.telegram_personal_chat_id === 0n && ccc.hexFrom(UserData.encode(data)) === user.outputData,
    "The current profile is already verified or cannot be preserved exactly.");
  data.verification_data.telegram_personal_chat_id = tag(chatTag);
  const outputData = ccc.hexFrom(UserData.encode(data));
  check(outputData.length === user.outputData.length, "Unexpected profile storage change.");

  // Input 0 and input 2 belong to the same lock group. Witness 0 holds
  // both the member signature and the verification recipe. Input 1 is
  // independent, with an exact refund to its original Admin lock.
  const tx = ccc.Transaction.from({
    inputs: inputs.map(c => ({previousOutput: c.outPoint, since: 0})),
    outputs: inputs.map(c => c.cellOutput.clone()),
    outputsData: [outputData, "0x", "0x"],
    cellDeps: [
      {outPoint: {txHash: code.transactionHash, index: code.index}, depType: "code"},
      {outPoint: protocol.outPoint, depType: "code"},
      ...WALLET_DEPS,
    ],
    witnesses: [witness(0), witness(1), "0x"],
  });
  const feeShannons = fee(tx);
  tx.outputs[2].capacity -= feeShannons;
  return {chatTag, transactionHash: tx.hash(), transactionHex: ccc.hexFrom(tx.toBytes()), feeShannons: feeShannons.toString()};
}

async function signatures(tx: ccc.Transaction, inputs: ccc.Cell[], phase?: QaTelegramReceipt["phase"]) {
  if (!phase) return;
  await verifyQaAchievementClaimSignature(tx, inputs, ADMIN, 1);
  if (phase !== "admin-signed") await verifyQaAchievementClaimSignature(tx, inputs, MEMBER, 0);
}

// Always reconstruct the body from trusted parent outputs. A stored hash,
// browser cache or indexer result alone cannot authorize any movement.
async function validate(client: ccc.Client, value: QaTelegramPrepared, phase?: QaTelegramReceipt["phase"], live = true) {
  const {code} = qa(client);
  const tx = parse(value, phase);
  check(tx.cellDeps[0].outPoint.eq({txHash: code.transactionHash, index: code.index})
    && tx.cellDeps[0].depType === "code" && tx.cellDeps[1].depType === "code",
    "Invalid verification dependencies.");
  const [inputs, protocol, executable, userNow, protocolNow, known] = await Promise.all([
    Promise.all(tx.inputs.map(c => parentOutput(client, c.previousOutput, live))),
    parentOutput(client, tx.cellDeps[1].outPoint, live),
    live ? client.getCellLiveNoCache({txHash: code.transactionHash, index: code.index}, true, true) : undefined,
    live ? currentUser(client, value.chatTag) : undefined,
    live ? protocolCell(client) : undefined,
    live ? client.getTransactionNoCache(value.transactionHash) : undefined,
  ]);
  if (live) {
    check(!known, "This verification is already known to the node. Check confirmation.");
    check(same(userNow, inputs[0]) && same(protocolNow, protocol), "The current QA profile or protocol changed.");
    check(executable?.outPoint.eq({txHash: code.transactionHash, index: code.index})
      && executable.cellOutput.type?.hash() === code.typeHash && executable.outputData.length === 2 + 2 * code.contractSize
      && ccc.hashCkb(executable.outputData) === code.dataHash, "The reviewed QA UserType executable is no longer live.");
  }
  const expected = compose(client, inputs, protocol, value.chatTag);
  check(expected.transactionHash === value.transactionHash && expected.feeShannons === value.feeShannons,
    "The reviewed verification body, refund, fee or dependencies changed.");
  await signatures(tx, inputs, phase);
  return {tx, inputs};
}

export async function prepareQaTelegram(signer: ccc.Signer, chatTag: string, guard: Guard): Promise<QaTelegramPrepared> {
  const client = signer.client;
  tag(chatTag);
  await actor(signer, client, ADMIN, guard);
  unchanged(null);
  const [user, protocol, admin, funds] = await withProfileDeadline(() => Promise.all([
    currentUser(client, chatTag), protocolCell(client), funding(client, ADMIN), funding(client, MEMBER),
  ]));
  const result = compose(client, [user, admin, funds], protocol, chatTag);
  await withProfileDeadline(() => validate(client, result));
  await actor(signer, client, ADMIN, guard);
  unchanged(null);
  return result;
}

async function sign(signer: ccc.Signer, value: QaTelegramPrepared, previous: QaTelegramReceipt | null, guard: Guard) {
  const client = signer.client;
  const index = previous ? 0 : 1;
  const lock = previous ? MEMBER : ADMIN;
  await actor(signer, client, lock, guard);
  unchanged(previous);
  const {tx, inputs} = await withProfileDeadline(() => validate(client, value, previous?.phase));
  const prepared = await withProfileDeadline(() => signer.prepareTransaction(tx.clone()));
  check(ccc.hexFrom(prepared.toBytes()) === value.transactionHex, "The wallet changed the verification during preparation.");
  await actor(signer, client, lock, guard);
  unchanged(previous);
  // Reserve enough space before opening the wallet. Never overwrite an
  // existing receipt to make room for a different transaction.
  window.localStorage.setItem(KEY + ":probe", JSON.stringify(value) + " ".repeat(128));
  window.localStorage.removeItem(KEY + ":probe");
  const signed = await signer.signOnlyTransaction(prepared);
  check(signed.hash() === tx.hash() && signed.witnesses[1 - index] === tx.witnesses[1 - index],
    "The wallet changed the reviewed body or the other signature.");
  const next: QaTelegramReceipt = {
    ...value, transactionHex: ccc.hexFrom(signed.toBytes()), phase: previous ? "contributor-signed" : "admin-signed",
  };
  await signatures(parse(next, next.phase), inputs, next.phase);
  save(next, previous);
  await actor(signer, client, lock, guard);
  return next;
}

export function signQaTelegramAdmin(signer: ccc.Signer, prepared: QaTelegramPrepared, guard: Guard): Promise<QaTelegramReceipt> {
  const {chatTag, transactionHash, transactionHex, feeShannons} = prepared;
  return exclusive(() => sign(signer, {chatTag, transactionHash, transactionHex, feeShannons}, null, guard));
}

export function signQaTelegramMember(signer: ccc.Signer, receipt: QaTelegramReceipt, guard: Guard): Promise<QaTelegramReceipt> {
  const saved = {...receipt};
  return exclusive(async () => {
    check(saved.phase === "admin-signed", "An Admin-only signature is required.");
    return sign(signer, saved, saved, guard);
  });
}

export function submitQaTelegram(signer: ccc.Signer, receipt: QaTelegramReceipt, guard: Guard): Promise<QaTelegramReceipt> {
  const saved = {...receipt};
  return exclusive(async () => {
    check(saved.phase === "contributor-signed", "Two signatures and no previous submission attempt are required.");
    const client = signer.client;
    await actor(signer, client, MEMBER, guard);
    unchanged(saved);
    const {tx} = await withProfileDeadline(() => validate(client, saved, saved.phase));
    const cycles = await withProfileDeadline(() => client.estimateCycles(tx.clone()));
    check(cycles > 0n, "The node could not verify the signed profile update.");
    await actor(signer, client, MEMBER, guard);
    unchanged(saved);
    const attempted = save({...saved, phase: "broadcast-attempted"}, saved);
    const hash = await client.sendTransactionNoCache(tx);
    check(hash === saved.transactionHash, "Unexpected verification hash. Keep the receipt and check confirmation.");
    return attempted;
  });
}

export async function confirmQaTelegram(client: ccc.Client, receipt: QaTelegramReceipt): Promise<Result> {
  qa(client);
  const saved = {...receipt};
  check(saved.phase === "contributor-signed" || saved.phase === "broadcast-attempted",
    "A fully signed verification receipt is required.");
  parse(saved, saved.phase);
  return withProfileDeadline<Result>(async () => {
    const p = await client.getTransactionNoCache(saved.transactionHash);
    if (!p || p.status === "unknown") return {status: "unknown", message: "The node has no confirmation yet. Keep the receipt."};
    if (p.status === "rejected") return {status: "rejected", message: "The node rejected this verification. Keep the receipt for review."};
    if (p.status !== "committed") return {status: "pending", message: "Waiting for the verification to be included in a block."};
    check(p.transaction.hash() === saved.transactionHash
      && ccc.hexFrom(p.transaction.toBytes()) === saved.transactionHex && p.blockNumber != null && p.blockHash,
      "The committed verification differs from the signed receipt.");
    const [header, tip] = await Promise.all([client.getHeaderByNumberNoCache(p.blockNumber), client.getTipHeader()]);
    check(header?.hash === p.blockHash, "The verification block is no longer canonical.");
    if (tip.number < p.blockNumber + 5n) return {status: "pending", message: "Waiting for six confirmations."};
    const [, profile] = await Promise.all([validate(client, saved, saved.phase, false), currentUser(client, saved.chatTag)]);
    const live = await parentOutput(client, profile.outPoint, true);
    check(same(live, profile) && UserData.decode(live.outputData).verification_data.telegram_personal_chat_id === tag(saved.chatTag),
      "The current gp89 profile does not yet show this verification.");
    return {status: "confirmed", message: "QA verification confirmed for gp89."};
  });
}
