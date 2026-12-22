import { ccc } from "@ckb-ccc/connector-react";
import { ConnectedTypeID, ProtocolData, TransactionRecipe, UserData } from "ssri-ckboost/types";
import { getIsolatedRuntime } from "@/lib/ckb/isolated-runtime.mjs";
import { isProfileAvatar } from "@/lib/profile/avatar";
import {
  createDisplayNameRecord,
  decodeProfileRecords,
  getLatestDisplayName,
  getLatestProfileAvatar,
} from "@/lib/profile/profile-data";
import { makeProfileReadScope, readProfileIdentity, withProfileDeadline } from "./profile-model";
import { verifyQaAchievementClaimSignature } from "./qa-achievements-claim-transactions";
import { QA_ACHIEVEMENTS_OWNER, QA_ACHIEVEMENTS_PROTOCOL } from "./qa-achievements-pins";
import { qaNameEnabled } from "./qa-profile-name-scope";
import { validOnboardingName } from "./onboarding-name";
import { readOnboardingPreview, readPreviewAccount } from "./qa-onboarding-reads";
import { assertJoyIdOwner, isJoyId, joyIdDeps, JOY_ID_EMPTY, verifyJoyIdSignature } from "./qa-joyid";
import { isSecp, SECP_EMPTY, verifySecpSignature } from "./qa-secp";
import { isBtcOrDoge, verifyBtcOrDogeSignature } from "./qa-omni-wallet";
import { isNostr, nostrDeps, NOSTR_EMPTY, verifyNostrSignature } from "./qa-nostr-wallet";
import { workflowOperatorLock, workflowWalletDeps } from "./reward-workflow-code";

export const QA_ONBOARDING_ADMIN_HASH = QA_ACHIEVEMENTS_OWNER;
const ADMIN = workflowOperatorLock();
const automatic = () => process.env.NEXT_PUBLIC_QA_PROFILE_AUTO === "1";
const servicePath = "/api/qa/profile-signer";
const telegramPath = "/api/qa/telegram/sign";
const TELEGRAM_SIGNER = "0x27b20519661fd3eb61287c49dddc3b0987ee2887a31a3d7b6b8a062ab243f31c";
const PROTOCOL = QA_ACHIEVEMENTS_PROTOCOL;
const GENESIS = "0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606";
const USER_CODE = "0xecc4b989dc3bfc2f80e22226d14b4b04257e8f4bf3d8298f80619b798e12cb2c";
const USER_DATA_HASH = "0x76dbd826aa15708eee36d857fde53b92eb7904bfd0e6fe0ccf6d16c263bc4382";
const EMPTY = ccc.hexFrom(new Uint8Array(85));
const RECIPE = ccc.hexFrom(
  TransactionRecipe.encode({
    method_path: ccc.hexFrom(ccc.bytesFrom("CKBoostUser.update_verification_data", "utf8")),
    arguments: [{ arg_type: 2, data: ccc.numToBytes(0, 4) }],
    cell_deps: null,
    header_deps: null,
  })
);
const MAX_STORAGE = 768n * 100_000_000n;
const MAX_FEE = 100_000n;
type Guard = () => boolean;
export interface QaOnboardingPlan {
  mode: "create" | "update";
  address: string;
  lockHash: ccc.Hex;
  name: string;
  avatar: string;
  previousName: string | null;
  // Only an opaque QA tag goes in the receipt. The login proof stays in memory.
  telegramTag?: string;
  requiresAdmin: boolean;
  transactionHash: ccc.Hex;
  transactionHex: ccc.Hex;
  feeShannons: string;
  storageShannons: string;
  adminRefundShannons: string;
  phase: "preview" | "owner-signed" | "signed" | "broadcast-attempted";
}
type Result = { status: "unknown" | "pending" | "confirmed" | "rejected"; message: string };

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}
function scope(client: ccc.Client) {
  check(
    (typeof window !== "undefined" && window.location.origin === "http://localhost:9014" && qaNameEnabled(window.location.host)) ||
      (typeof window === "undefined" && process.env.QA_PROFILE_SIGNER_RUNTIME === "1" && automatic()),
    "Open the independent Testnet QA on localhost:9014."
  );
  const r = getIsolatedRuntime();
  check(
    r &&
      r.rpcUrl === "https://testnet.ckbapp.dev/" &&
      r.executorUrl === "http://127.0.0.1:9091/" &&
      ccc.Script.from(r.protocol.typeScript).hash() === PROTOCOL &&
      ADMIN.hash() === QA_ONBOARDING_ADMIN_HASH &&
      client.addressPrefix === "ckt" &&
      /^(?:https:\/\/testnet\.ckb(?:app)?\.dev\/?|wss:\/\/testnet\.ckb(?:app)?\.dev\/ws)$/.test(client.url),
    "Unexpected QA network or protocol."
  );
  const code = r.current.testnet.ckboostUserType;
  check(
    code?.isTypeId &&
      code.typeHash === USER_CODE &&
      code.dataHash === USER_DATA_HASH &&
      code.typeScript &&
      ccc.Script.from(code.typeScript).hash() === USER_CODE,
    "Unexpected QA UserType."
  );
  return {
    script: r.protocol.typeScript,
    lock: r.sources.protocolManifest.protocolLockScript as ccc.ScriptLike,
    codePoint: ccc.OutPoint.from({ txHash: code.transactionHash, index: code.index }),
  };
}
function profileWallet(script: ccc.Script) {
  if (isJoyId(script)) return { empty: JOY_ID_EMPTY, deps: joyIdDeps(), verify: verifyJoyIdSignature };
  if (isSecp(script)) return { empty: SECP_EMPTY, deps: [], verify: verifySecpSignature };
  if (isBtcOrDoge(script)) return { empty: EMPTY, deps: [], verify: verifyBtcOrDogeSignature };
  if (isNostr(script)) return { empty: NOSTR_EMPTY, deps: nostrDeps(), verify: verifyNostrSignature };
  check(
    script.codeHash === ADMIN.codeHash && script.hashType === ADMIN.hashType && /^0x12[0-9a-f]{40}00$/.test(script.args),
    "This Testnet wallet lock is not supported for profile signing. Use a standard CKB, JoyID main key, EVM, BTC, Doge or Nostr wallet."
  );
  return { empty: EMPTY, deps: [], verify: verifyQaAchievementClaimSignature };
}
function same(a: ccc.Cell | undefined, b: ccc.Cell) {
  return a && a.outPoint.eq(b.outPoint) && a.cellOutput.eq(b.cellOutput) && a.outputData === b.outputData;
}
async function parent(client: ccc.Client, point: ccc.OutPoint) {
  const rec = await client.getTransactionNoCache(point.txHash);
  const i = Number(point.index);
  check(
    rec?.status === "committed" &&
      rec.blockNumber != null &&
      rec.blockHash &&
      rec.transaction.hash() === point.txHash &&
      rec.transaction.outputs[i] &&
      rec.transaction.outputsData[i] &&
      (await client.getHeaderByNumberNoCache(rec.blockNumber))?.hash === rec.blockHash,
    "Unverified QA input or protocol."
  );
  return ccc.Cell.from({ outPoint: point, cellOutput: rec.transaction.outputs[i], outputData: rec.transaction.outputsData[i] });
}
async function currentUser(client: ccc.Client, owner: ccc.Script) {
  const { cells } = await client.findCellsPagedNoCache(
    {
      script: owner,
      scriptType: "lock",
      scriptSearchMode: "exact",
      withData: true,
      filter: { script: { codeHash: USER_CODE, hashType: "type", args: "0x" } },
    },
    "asc",
    100
  );
  check(cells.length < 100, "Incomplete QA user index.");
  const users = cells.filter((c) => {
    const t = c.cellOutput.type;
    return (
      c.cellOutput.lock.eq(owner) &&
      t?.codeHash === USER_CODE &&
      t.hashType === "type" &&
      ccc.hexFrom(ConnectedTypeID.decode(t.args).connected_key) === PROTOCOL
    );
  });
  check(users.length <= 1, "Multiple QA profiles found for this wallet.");
  return users[0] as ccc.Cell | undefined;
}
function plain(c: ccc.Cell, lock: ccc.Script) {
  return (
    c.cellOutput.lock.eq(lock) &&
    !c.cellOutput.type &&
    c.outputData === "0x" &&
    c.cellOutput.capacity >= ccc.CellOutput.from({ lock }, "0x").capacity
  );
}
async function funding(client: ccc.Client, lock: ccc.Script, extra = 0n, member?: ccc.Script) {
  const { cells } = await client.findCellsPagedNoCache(
    {
      script: lock,
      scriptType: "lock",
      scriptSearchMode: "exact",
      withData: true,
      filter: { scriptLenRange: [0, 1], outputDataLenRange: [0, 1] },
    },
    "asc",
    100
  );
  const candidates = cells.filter((c) => plain(c, lock) && c.cellOutput.capacity >= ccc.CellOutput.from({ lock }, "0x").capacity + extra);
  check(candidates.length, member ? "No QA administrator input is available. Please contact the QA administrator."
    : "This wallet needs an ordinary Testnet CKB cell for profile storage and fees.");
  // Spread independent reviews over available admin cells. An indexer can
  // still report an input already reserved by a transaction in the pool.
  const start = member ? Number.parseInt(member.hash().slice(2, 10), 16) % candidates.length : 0;
  for (let i = 0; i < Math.min(candidates.length, 5); i++) {
    const cell = candidates[(start + i) % candidates.length];
    if (same(await client.getCellLiveNoCache(cell.outPoint, true, true), cell)) return cell;
  }
  throw Error("The Testnet funding index is catching up. Please try again shortly.");
}
function requiresAdmin(client: ccc.Client, protocol: ccc.Cell, owner: ccc.Script) {
  const { script, lock } = scope(client);
  const cfg = ProtocolData.decode(protocol.outputData).protocol_config;
  const admins = cfg.admin_lock_hash_vec.map((h) => ccc.hexFrom(h));
  check(
    protocol.cellOutput.type?.eq(script) &&
      protocol.cellOutput.lock.eq(lock) &&
      admins.includes(QA_ONBOARDING_ADMIN_HASH) &&
      ccc.hexFrom(cfg.script_code_hashes.ckb_boost_user_type_code_hash) === USER_CODE,
    "Invalid QA administrator or protocol."
  );
  return !admins.includes(owner.hash());
}

// Only the dedicated Testnet service can supply this public identity. It must
// also be independently authorized by the current QA protocol. Never send a
// member signature to the service on behalf of the original manual signer.
function serviceLock(args: unknown, protocol: ccc.Cell) {
  check(automatic() && typeof args === "string" && /^0x12[0-9a-f]{40}00$/.test(args) && args !== ADMIN.args,
    "Unexpected QA profile signer.");
  const lock = ccc.Script.from({codeHash: ADMIN.codeHash, hashType: ADMIN.hashType, args});
  check(ProtocolData.decode(protocol.outputData).protocol_config.admin_lock_hash_vec.some(h => ccc.hexFrom(h) === lock.hash()),
    "The QA profile service is waiting for authorization. No signature was requested.");
  return lock;
}

async function profileSigner(protocol: ccc.Cell) {
  if (!automatic()) return ADMIN;
  const response = await fetch(servicePath, {
    method: "GET", mode: "same-origin", credentials: "omit", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(12_000),
  });
  check(response.ok, "The QA profile service is unavailable. Try again later. No signature was requested.");
  return serviceLock((await response.json()).args, protocol);
}
function witness(i: number, lock = EMPTY) {
  return ccc.hexFrom(ccc.WitnessArgs.from({ lock, outputType: i === 0 ? RECIPE : undefined }).toBytes());
}
function validFields(name: string, avatar: string) {
  check(validOnboardingName(name) && isProfileAvatar(avatar), "Invalid display name or avatar.");
}

function validTelegramTag(tag: string) {
  check(automatic() && typeof tag === "string" && /^[1-9][0-9]{18}$/.test(tag) &&
    BigInt(tag) >= (1n << 62n) && BigInt(tag) < (1n << 63n), "Invalid QA Telegram verification tag.");
}

type Change = { kind: "profile"; name: string; avatar: string; entry: ccc.Hex } | { kind: "telegram"; tag: string };

function profileBytes(change: Change, old?: ReturnType<typeof UserData.decode>) {
  const data = old ?? {
    verification_data: { telegram_personal_chat_id: 0n, identity_verification_data: "0x" },
    total_points_earned: 0n,
    submission_records: [],
    last_bonus_streak_at: 0n,
    last_activity_timestamp: 0n,
    profile_data: [],
  };
  if (change.kind === "telegram") {
    validTelegramTag(change.tag);
    check(data.verification_data.telegram_personal_chat_id === 0n, "This Testnet wallet already has a linked Telegram account.");
    return ccc.hexFrom(UserData.encode({
      ...data,
      verification_data: { ...data.verification_data, telegram_personal_chat_id: BigInt(change.tag) },
    }));
  }
  const {name, avatar, entry} = change;
  validFields(name, avatar);
  const createdAt = decodeProfileRecords([entry])[0]?.createdAt;
  check(
    Number.isSafeInteger(createdAt) &&
      createdAt > 0 &&
      createdAt <= Date.now() + 300_000 &&
      ccc.hexFrom(
        ccc.bytesFrom(JSON.stringify({ kind: "display_name", version: 1, createdAt, payload: { value: name, avatar } }), "utf8")
      ) === entry,
    "The reviewed name, avatar or timestamp changed."
  );
  const profile_data = [...data.profile_data, entry];
  check(getLatestDisplayName(profile_data) === name && getLatestProfileAvatar(profile_data) === avatar, "Stale profile record.");
  return ccc.hexFrom(UserData.encode({ ...data, profile_data, last_activity_timestamp: old ? BigInt(createdAt) : 0n }));
}

// Reconstruct the entire update_verification_data recipe from canonical input cells.
// The two operations are exclusive. A profile edit cannot introduce a Telegram
// tag and a Telegram binding cannot append a record or change the existing data.
function compose(
  client: ccc.Client,
  protocol: ccc.Cell,
  owner: ccc.Script,
  user: ccc.Cell | undefined,
  funds: ccc.Cell,
  admin: ccc.Cell | undefined,
  change: Change
) {
  // Always validate the protocol, even for an owner with admin rights.
  const dual = requiresAdmin(client, protocol, owner) || change.kind === "telegram";
  const wallet = profileWallet(owner);
  // Old receipts retain Account 1's exact input. Keep verifying them against
  // their original protocol, even after the protocol cell has been replaced.
  const authorizer = admin && !admin.cellOutput.lock.eq(ADMIN) ? serviceLock(admin.cellOutput.lock.args, protocol) : ADMIN;
  if (change.kind === "telegram") {
    check(authorizer.hash() === TELEGRAM_SIGNER && !owner.eq(authorizer), "Unexpected Telegram verification signer.");
  }
  check(plain(funds, owner) && (dual ? admin && plain(admin, authorizer) : !admin), "Invalid QA funding or administrator input.");
  const first = user ?? funds;
  const inputs = [first, ...(admin ? [admin] : []), ...(user ? [funds] : [])];
  const old = user && UserData.decode(user.outputData);
  const previous = user?.cellOutput.type;
  check(
    !user ||
      (user.cellOutput.lock.eq(owner) &&
        previous?.codeHash === USER_CODE &&
        previous.hashType === "type" &&
        ccc.hexFrom(ConnectedTypeID.decode(previous.args).connected_key) === PROTOCOL &&
        ccc.hexFrom(ConnectedTypeID.encode(ConnectedTypeID.decode(previous.args))) === previous.args &&
        old &&
        ccc.hexFrom(UserData.encode(old)) === user.outputData),
    "Unexpected previous profile."
  );
  const bytes = profileBytes(change, old);
  const type =
    previous ??
    ccc.Script.from({
      codeHash: USER_CODE,
      hashType: "type",
      args: ConnectedTypeID.encode({
        type_id: ccc.hashTypeId(ccc.CellInput.from({ previousOutput: first.outPoint, since: 0 }), 0),
        connected_key: PROTOCOL,
      }),
    });
  const output = ccc.CellOutput.from({ lock: owner, type }, bytes);
  const oldCapacity = user?.cellOutput.capacity ?? 0n;
  if (output.capacity < oldCapacity) output.capacity = oldCapacity;
  const storage = output.capacity - oldCapacity;
  check(storage <= MAX_STORAGE, "Unexpected profile storage cost.");
  const tx = ccc.Transaction.from({
    inputs: inputs.map((c) => ({ previousOutput: c.outPoint, since: 0 })),
    outputs: [output, ...(admin ? [admin.cellOutput.clone()] : []), funds.cellOutput.clone()],
    outputsData: [bytes, ...(admin ? ["0x" as const] : []), "0x"],
    cellDeps: [
      { outPoint: scope(client).codePoint, depType: "code" },
      { outPoint: protocol.outPoint, depType: "code" },
      ...workflowWalletDeps(),
      ...wallet.deps,
    ],
    witnesses: inputs.map((_, i) => i === 0 ? witness(i, wallet.empty) : dual && i === 1 ? witness(i) : "0x"),
  });
  const fee = BigInt(tx.toBytes().length + 4) * 2n;
  check(
    fee <= MAX_FEE && funds.cellOutput.capacity >= storage + fee + ccc.CellOutput.from({ lock: owner }, "0x").capacity,
    "Insufficient QA wallet funding or invalid fee."
  );
  tx.outputs[tx.outputs.length - 1].capacity -= storage + fee;
  const plan: QaOnboardingPlan = {
    mode: user ? "update" : "create",
    address: ccc.Address.fromScript(owner, client).toString(),
    lockHash: owner.hash(),
    ...(change.kind === "telegram"
      ? { telegramTag: change.tag, name: "", avatar: "", previousName: null }
      : { name: change.name, avatar: change.avatar, previousName: getLatestDisplayName(old?.profile_data) }),
    requiresAdmin: dual,
    transactionHash: tx.hash(),
    transactionHex: ccc.hexFrom(tx.toBytes()),
    feeShannons: String(fee),
    storageShannons: String(storage),
    adminRefundShannons: String(admin?.cellOutput.capacity ?? 0n),
    phase: "preview",
  };
  return { plan, tx, inputs };
}

function parse(value: QaOnboardingPlan) {
  check(
    value &&
      ["preview", "owner-signed", "signed", "broadcast-attempted"].includes(value.phase) &&
      (value.mode === "create" || value.mode === "update") &&
      typeof value.requiresAdmin === "boolean" &&
      (value.requiresAdmin || value.phase !== "owner-signed") &&
      typeof value.transactionHex === "string" &&
      value.transactionHex.length <= 100_000,
    "Invalid QA onboarding receipt."
  );
  if (value.telegramTag === undefined) {
    validFields(value.name, value.avatar);
  } else {
    validTelegramTag(value.telegramTag);
    check(value.requiresAdmin && value.name === "" && value.avatar === "" && value.previousName === null,
      "A Telegram binding cannot edit your profile.");
  }
  const tx = ccc.Transaction.fromBytes(value.transactionHex);
  check(
    tx.hash() === value.transactionHash &&
      ccc.hexFrom(tx.toBytes()) === value.transactionHex &&
      tx.inputs.length === 1 + Number(value.mode === "update") + Number(value.requiresAdmin) &&
      tx.outputs.length === 2 + Number(value.requiresAdmin) &&
      tx.outputsData.length === tx.outputs.length &&
      tx.cellDeps.length === 4 + profileWallet(tx.outputs[0].lock).deps.length &&
      tx.witnesses.length === tx.inputs.length,
    "Unexpected profile transaction shape."
  );
  for (let i = 0; i < tx.inputs.length; i++) {
    if (i > 1 || (i === 1 && !value.requiresAdmin)) {
      check(tx.witnesses[i] === "0x", "Unexpected funding witness.");
      continue;
    }
    const signed = value.phase !== "preview" && (i === 0 || value.phase !== "owner-signed");
    const lock = ccc.WitnessArgs.fromBytes(tx.witnesses[i]).lock;
    const empty = i === 0 ? profileWallet(tx.outputs[0].lock).empty : EMPTY;
    check(
      lock && (signed ? lock !== empty && lock !== "0x" &&
        (empty === JOY_ID_EMPTY ? lock.length <= empty.length : lock.length === empty.length) : lock === empty) &&
        tx.witnesses[i] === witness(i, lock),
      "Unexpected wallet witness or verification recipe."
    );
  }
  return tx;
}

async function signatures(value: QaOnboardingPlan, tx: ccc.Transaction, inputs: ccc.Cell[]) {
  if (value.phase !== "preview") await profileWallet(tx.outputs[0].lock).verify(tx, inputs, tx.outputs[0].lock, 0);
  if (value.requiresAdmin && (value.phase === "signed" || value.phase === "broadcast-attempted")) {
    await verifyQaAchievementClaimSignature(tx, inputs, inputs[1].cellOutput.lock, 1);
  }
}
class UnavailableInput extends Error {
  constructor(readonly cell: ccc.Cell, readonly role: string) {
    super(`The ${role} is unavailable on Testnet. Check again before signing.`);
  }
}
class TransactionSeen extends Error {
  constructor() { super("This transaction is already known to Testnet. Reopen My profile to check its status."); }
}
async function validate(client: ccc.Client, value: QaOnboardingPlan) {
  const { codePoint } = scope(client);
  const tx = parse(value);
  const owner = tx.outputs[0].lock;
  const live = value.phase !== "broadcast-attempted";
  check(tx.cellDeps[0].outPoint.eq(codePoint), "Unexpected QA code reference.");
  const points = [tx.cellDeps[1].outPoint, ...tx.inputs.map(c => c.previousOutput)];
  const [genesis, code, protocol, inputs, indexed, known, available] = await Promise.all([
    client.getHeaderByNumberNoCache(0),
    client.getCellLiveNoCache(codePoint, true, true),
    parent(client, points[0]),
    Promise.all(tx.inputs.map((c) => parent(client, c.previousOutput))),
    live ? currentUser(client, owner) : undefined,
    live ? client.getTransactionNoCache(value.transactionHash) : undefined,
    live ? Promise.all(points.map(p => client.getCellLiveNoCache(p, true, true))) : undefined,
  ]);
  check(
    genesis?.hash === GENESIS &&
      code?.outPoint.eq(codePoint) &&
      code.cellOutput.type?.hash() === USER_CODE &&
      ccc.hashCkb(code.outputData) === USER_DATA_HASH,
    "The QA chain or UserType changed."
  );
  const user = value.mode === "update" ? inputs[0] : undefined;
  let change: Change;
  if (value.telegramTag === undefined) {
    const records = UserData.decode(tx.outputsData[0]).profile_data;
    check(records.length > 0, "Missing profile record.");
    change = { kind: "profile", name: value.name, avatar: value.avatar, entry: ccc.hexFrom(records[records.length - 1]) };
  } else {
    change = { kind: "telegram", tag: value.telegramTag };
  }
  const { plan } = compose(
    client,
    protocol,
    owner,
    user,
    user ? inputs[inputs.length - 1] : inputs[0],
    value.requiresAdmin ? inputs[1] : undefined,
    change
  );
  for (const k of Object.keys(plan) as (keyof QaOnboardingPlan)[]) {
    if (k !== "phase" && k !== "transactionHex") check(plan[k] === value[k], "The reviewed profile, transaction or costs changed.");
  }
  await signatures(value, tx, inputs);
  if (available) {
    if (known && known.status !== "unknown" && known.status !== "rejected") throw new TransactionSeen();
    const expected = [protocol, ...inputs];
    // A missing pool-aware read can be transient. It is not proof of a spend.
    for (let i = 0; i < expected.length; i++) {
      if (available[i]) {
        check(same(available[i], expected[i]), "The Testnet input data is inconsistent. Retry verification.");
        continue;
      }
      const role = i === 0 ? "QA protocol reference" : i === 1 && user ? "previous profile input"
        : i === 2 && value.requiresAdmin ? "QA administrator input" : "wallet funding input";
      throw new UnavailableInput(expected[i], role);
    }
    if (known?.status === "rejected") throw new Error("The node rejected this profile. Keep the receipt for review.");
    check(user ? same(indexed, user) : !indexed, "This wallet's profile has changed.");
  }
  return { tx, inputs, owner, protocol };
}
export async function verifyQaOnboarding(client: ccc.Client, plan: QaOnboardingPlan): Promise<void> {
  await withProfileDeadline(() => validate(client, { ...plan }), undefined, 45_000);
}

// A cell omitted by get_live_cell may just be in the mempool. Require an
// independently confirmed competing spend before offering to retire a receipt.
async function confirmedConflict(client: ccc.Client, missing: ccc.Cell, hash: ccc.Hex) {
  if (await client.getCellLiveNoCache(missing.outPoint, true, false)) return;
  const { transactions } = await client.findTransactionsPaged({
    script: missing.cellOutput.lock, scriptType: "lock", scriptSearchMode: "exact", groupByTransaction: true,
  }, "desc", 32);
  const candidates = transactions.filter(t => t.txHash !== hash && t.cells.some(c => c.isInput));
  const tip = await client.getTipHeader();
  for (let i = 0; i < candidates.length; i += 4) {
    const records = await Promise.all(candidates.slice(i, i + 4).map(t => client.getTransactionNoCache(t.txHash)));
    for (const [j, rec] of records.entries()) {
      if (rec?.status !== "committed" || !rec.blockHash || rec.blockNumber == null ||
          tip.number < rec.blockNumber + 5n || rec.transaction.hash() !== candidates[i + j].txHash ||
          !rec.transaction.inputs.some(input => input.previousOutput.eq(missing.outPoint))) continue;
      const header = await client.getHeaderByNumberNoCache(rec.blockNumber);
      if (header?.hash === rec.blockHash) return rec.transaction.hash();
    }
  }
}

export type ProfileRestore = { submitted: QaOnboardingPlan } | { conflict: ccc.Hex; role: string };

// Shared by localhost and the hosted QA. No signing, broadcasting or storage
// mutations here. The caller must still check its tab, wallet and saved bytes.
export async function restoreQaOnboarding(client: ccc.Client, plan: QaOnboardingPlan): Promise<ProfileRestore | undefined> {
  const saved = { ...plan };
  return withProfileDeadline(async () => {
    try {
      const { inputs } = await validate(client, saved);
      if (automatic() && saved.phase === "owner-signed" && inputs[1].cellOutput.lock.eq(ADMIN)) {
        throw Error("This signature is tied to the previous QA administrator. Keep it and check again after the service upgrade. Do not sign again yet.");
      }
      return;
    } catch (reason) {
      if (!(reason instanceof TransactionSeen || reason instanceof UnavailableInput) ||
          (saved.phase !== "owner-signed" && saved.phase !== "signed")) throw reason;
      const known = await client.getTransactionNoCache(saved.transactionHash);
      if (known && ["pending", "proposed", "committed"].includes(known.status)) {
        // The transaction hash excludes witnesses. The administrator may only
        // have filled their own slot on a second device.
        const tx = known.transaction;
        const original = parse(saved);
        check(tx.hash() === saved.transactionHash && tx.witnesses.length === original.witnesses.length &&
          tx.witnesses.every((w, i) => (saved.phase === "owner-signed" && i === 1) || w === original.witnesses[i]),
          "The Testnet transaction differs from your signed profile. Keep the receipt for review.");
        const submitted: QaOnboardingPlan = {
          ...saved, phase: "broadcast-attempted", transactionHex: ccc.hexFrom(tx.toBytes()),
        };
        await validate(client, submitted);
        return { submitted };
      }
      if (reason instanceof TransactionSeen) throw new Error("Unable to confirm this Testnet transaction. Keep your receipt and check again.");
      const conflict = await confirmedConflict(client, reason.cell, saved.transactionHash);
      if (conflict) return { conflict, role: reason.role };
      throw new Error(`The ${reason.role} is temporarily unavailable. Your receipt is safe. Retry verification before signing again.`);
    }
  }, undefined, 45_000);
}
async function account(signer: ccc.Signer, client: ccc.Client, actor: ccc.Script, guard: Guard) {
  scope(client);
  check(
    (await signer.getRecommendedAddressObj()).script.eq(actor) && signer.client === client && guard(),
    "Your wallet or review changed. Reopen this profile."
  );
}

export async function prepareQaOnboarding(signer: ccc.Signer, name: string, avatar: string, guard: Guard): Promise<QaOnboardingPlan> {
  validFields(name, avatar);
  return prepare(signer, { kind: "profile", name, avatar, entry: ccc.hexFrom(createDisplayNameRecord(name, avatar)) }, guard);
}

export async function prepareQaTelegramBinding(signer: ccc.Signer, chatTag: string, guard: Guard): Promise<QaOnboardingPlan> {
  validTelegramTag(chatTag);
  return prepare(signer, { kind: "telegram", tag: chatTag }, guard);
}

async function prepare(signer: ccc.Signer, change: Change, guard: Guard): Promise<QaOnboardingPlan> {
  const walletClient = signer.client;
  scope(walletClient);
  const owner = (await readPreviewAccount(() => signer.getRecommendedAddressObj())).script;
  if (change.kind === "telegram") check(owner.hash() !== TELEGRAM_SIGNER, "Use a personal Testnet wallet.");
  profileWallet(owner);
  if (isJoyId(owner)) await readPreviewAccount(() => assertJoyIdOwner(signer));
  const preview = await readOnboardingPreview(
    walletClient,
    () => signer.client === walletClient && guard(),
    async (client, step) => {
      const { script } = scope(client);
      const [{ cells }, user] = await step("profile", () => Promise.all([
        client.findCellsPagedNoCache({ script, scriptType: "type", scriptSearchMode: "exact", withData: true }, "asc", 2),
        currentUser(client, owner),
      ]));
      check(cells.length === 1, "Missing or ambiguous QA protocol.");
      const dual = requiresAdmin(client, cells[0], owner) || change.kind === "telegram";
      // For creation, the output's Type ID depends on the first input, but its
      // occupied capacity does not. Size the candidate using the same codec.
      const extra = user
        ? change.kind === "telegram" ? 0n : BigInt(ccc.bytesFrom(change.entry).length + 8) * 100_000_000n
        : ccc.CellOutput.from(
            {
              lock: owner,
              type: {
                codeHash: USER_CODE,
                hashType: "type",
                args: ConnectedTypeID.encode({ type_id: PROTOCOL, connected_key: PROTOCOL }),
              },
            },
            profileBytes(change)
          ).capacity;
      const [funds, admin] = await step("funding", () => Promise.all([
        funding(client, owner, extra + MAX_FEE),
        dual ? profileSigner(cells[0]).then(lock => funding(client, lock, 0n, owner)) : undefined,
      ]));
      const { plan } = compose(client, cells[0], owner, user, funds, admin, change);
      await step("verification", () => validate(client, plan));
      return plan;
    }
  );
  await readPreviewAccount(() => account(signer, walletClient, owner, guard));
  return preview;
}

export async function signQaOnboarding(signer: ccc.Signer, plan: QaOnboardingPlan, guard: Guard,
  onWalletRequest?: () => void): Promise<QaOnboardingPlan> {
  const value = { ...plan };
  check(value.phase === "preview" || value.phase === "owner-signed", "Already signed. Check your saved transaction.");
  const client = signer.client;
  const { tx, owner, inputs } = await withProfileDeadline(() => validate(client, value), undefined, 45_000);
  const admin = value.phase === "owner-signed";
  const actor = admin ? inputs[1].cellOutput.lock : owner;
  if (automatic() && value.requiresAdmin) {
    check(!inputs[1].cellOutput.lock.eq(ADMIN), "This receipt requires the previous QA administrator.");
  }
  await account(signer, client, actor, guard);
  if (isJoyId(actor)) await assertJoyIdOwner(signer);
  const request = tx.clone();
  request.inputs.forEach((input, i) => {
    input.cellOutput = inputs[i].cellOutput.clone();
    input.outputData = inputs[i].outputData;
  });
  const prepared = await signer.prepareTransaction(request);
  check(ccc.hexFrom(prepared.toBytes()) === value.transactionHex, "Wallet preparation changed the reviewed profile.");
  await account(signer, client, actor, guard);
  // Some browser providers serialize the CCC transaction back to plain data.
  onWalletRequest?.();
  const signed = ccc.Transaction.from(await signer.signOnlyTransaction(prepared));
  check(
    ccc.hexFrom(signed.rawToBytes()) === ccc.hexFrom(tx.rawToBytes()) &&
      signed.witnesses.length === tx.witnesses.length && signed.witnesses.every((w, i) => i === Number(admin) || w === tx.witnesses[i]),
    "The wallet changed another witness."
  );
  const next: QaOnboardingPlan = {
    ...value,
    transactionHex: ccc.hexFrom(signed.toBytes()),
    phase: value.requiresAdmin && !admin ? "owner-signed" : "signed",
  };
  await signatures(next, parse(next), inputs);
  return next;
}

// The service may fill only the administrator witness. It receives no
// broadcast capability from the client. A failed request leaves owner-signed
// intact so that the member can continue without another wallet signature.
export async function cosignQaOnboarding(signer: ccc.Signer, plan: QaOnboardingPlan, guard: Guard): Promise<QaOnboardingPlan> {
  check(plan.telegramTag === undefined, "Telegram verification requires a login proof.");
  return cosign(signer, plan, guard);
}

export async function cosignQaTelegramBinding(
  signer: ccc.Signer, plan: QaOnboardingPlan, proof: string, guard: Guard
): Promise<QaOnboardingPlan> {
  check(plan.telegramTag !== undefined && typeof proof === "string" && proof.length > 0 && proof.length <= 4096,
    "A valid Telegram login proof is required.");
  return cosign(signer, plan, guard, proof);
}

async function cosign(signer: ccc.Signer, plan: QaOnboardingPlan, guard: Guard, loginProof?: string): Promise<QaOnboardingPlan> {
  const value = { ...plan };
  check(automatic() && value.phase === "owner-signed" && value.requiresAdmin, "A signed member profile is required.");
  const client = signer.client;
  const { tx, inputs, owner } = await withProfileDeadline(() => validate(client, value), undefined, 45_000);
  check(!inputs[1].cellOutput.lock.eq(ADMIN), "This receipt requires the previous QA administrator.");
  await account(signer, client, owner, guard);
  const error = loginProof
    ? "Telegram verification could not finish. Your signature is saved. Check your Telegram login and try again."
    : "Profile verification could not finish. Your signature is saved. Try again without signing again.";
  const response = await fetch(loginProof ? telegramPath : servicePath, {
    method: "POST", mode: "same-origin", credentials: "omit", cache: "no-store", redirect: "error",
    headers: {"Content-Type": "application/json"}, body: JSON.stringify(loginProof ? {plan:value, proof:loginProof} : value),
    signal: AbortSignal.timeout(50_000),
  }).catch(() => { throw Error(error); });
  check(response.ok, error);
  const {witness: proof} = await response.json();
  check(typeof proof === "string" && /^0x[0-9a-f]+$/.test(proof) && proof.length === tx.witnesses[1].length,
    "Invalid QA profile witness.");
  tx.witnesses[1] = ccc.hexFrom(proof);
  const next = {...value, transactionHex: ccc.hexFrom(tx.toBytes()), phase: "signed"} as const;
  await signatures(next, parse(next), inputs);
  await account(signer, client, owner, guard);
  return next;
}

export async function submitQaOnboarding(
  signer: ccc.Signer,
  plan: QaOnboardingPlan,
  guard: Guard,
  saveAttempt: (plan: QaOnboardingPlan) => void
): Promise<QaOnboardingPlan> {
  const value = { ...plan };
  check(value.phase === "signed", "Only a fully signed, unsubmitted transaction can be submitted.");
  const client = signer.client;
  const { tx, owner } = await withProfileDeadline(() => validate(client, value), undefined, 45_000);
  check((await withProfileDeadline(() => client.estimateCycles(tx.clone()))) > 0n, "The signed profile did not pass the dry run.");
  await account(signer, client, value.requiresAdmin && !automatic() ? ADMIN : owner, guard);
  const attempt = { ...value, phase: "broadcast-attempted" } as const;
  // Persist synchronously BEFORE the only broadcast. Any network ambiguity
  // is handled by confirmQaOnboarding, never by obtaining a new signature.
  saveAttempt({ ...attempt });
  check((await client.sendTransactionNoCache(tx)) === value.transactionHash, "Unexpected hash. Keep the saved receipt.");
  return attempt;
}

export async function confirmQaOnboarding(client: ccc.Client, plan: QaOnboardingPlan): Promise<Result> {
  const value = { ...plan };
  check(value.phase === "broadcast-attempted", "This profile has not been submitted.");
  return withProfileDeadline<Result>(
    async (signal) => {
      const { tx, owner, protocol } = await validate(client, value);
      const rec = await client.getTransactionNoCache(value.transactionHash);
      if (!rec || rec.status === "unknown") return { status: "unknown", message: "No confirmation yet. Keep the receipt." };
      if (rec.status === "rejected")
        return { status: "rejected", message: "The node rejected this profile. Keep the receipt for review." };
      if (rec.status !== "committed") return { status: "pending", message: "Waiting for a block." };
      check(
        rec.blockNumber != null && rec.blockHash && ccc.hexFrom(rec.transaction.toBytes()) === value.transactionHex,
        "The committed transaction differs from the signed profile."
      );
      const [header, tip] = await Promise.all([client.getHeaderByNumberNoCache(rec.blockNumber), client.getTipHeader()]);
      check(header?.hash === rec.blockHash, "The profile block is no longer canonical.");
      if (tip.number < rec.blockNumber + 5n) {
        const depth = tip.number >= rec.blockNumber ? tip.number - rec.blockNumber + 1n : 0n;
        return { status: "pending", message: `${depth} of 6 confirmations on CKB.` };
      }
      const output = ccc.Cell.from({
        outPoint: { txHash: value.transactionHash, index: 0 },
        cellOutput: tx.outputs[0],
        outputData: tx.outputsData[0],
      });
      const [live, indexed, identity] = await Promise.all([
        client.getCellLiveNoCache(output.outPoint, true, true),
        currentUser(client, owner),
        readProfileIdentity(makeProfileReadScope(client, protocol, ccc.Address.fromScript(owner, client), "testnet"), signal),
      ]);
      if (!same(indexed, output) || !same(identity.userCell ?? undefined, output))
        return { status: "pending", message: "Waiting for the profile index." };
      if (value.telegramTag !== undefined) {
        check(same(live, output) && identity.verifiedTelegram &&
          identity.user?.verification_data.telegram_personal_chat_id === BigInt(value.telegramTag),
          "The current QA Telegram verification differs from your signed update.");
        return { status: "confirmed", message: "Six confirmations verified. Telegram is linked to your Testnet wallet." };
      }
      check(
        same(live, output) &&
          identity.displayName === value.name &&
          getLatestProfileAvatar(identity.user?.profile_data) === value.avatar,
        "The current QA profile differs from your signed update."
      );
      return { status: "confirmed", message: "Six confirmations verified. Your profile is saved." };
    },
    undefined,
    45_000
  );
}
