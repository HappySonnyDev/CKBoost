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
import { workflowOperatorLock, workflowWalletDeps } from "./reward-workflow-code";

export const QA_ONBOARDING_ADMIN_HASH = QA_ACHIEVEMENTS_OWNER;
const ADMIN = workflowOperatorLock();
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
    typeof window !== "undefined" && window.location.origin === "http://localhost:9014" && qaNameEnabled(window.location.host),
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
function ownerLock(script: ccc.Script) {
  check(
    script.codeHash === ADMIN.codeHash && script.hashType === ADMIN.hashType && /^0x12[0-9a-f]{40}00$/.test(script.args),
    "Use a Testnet EVM OmniLock wallet for QA onboarding."
  );
  return script;
}
function same(a: ccc.Cell | undefined, b: ccc.Cell) {
  return a && a.outPoint.eq(b.outPoint) && a.cellOutput.eq(b.cellOutput) && a.outputData === b.outputData;
}
async function parent(client: ccc.Client, point: ccc.OutPoint, live: boolean) {
  const [rec, current] = await Promise.all([
    client.getTransactionNoCache(point.txHash),
    live ? client.getCellLiveNoCache(point, true, true) : undefined,
  ]);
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
  const cell = ccc.Cell.from({ outPoint: point, cellOutput: rec.transaction.outputs[i], outputData: rec.transaction.outputsData[i] });
  check(!live || same(current, cell), "A reviewed cell was spent. Refresh your profile.");
  return cell;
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
async function funding(client: ccc.Client, lock: ccc.Script, extra = 0n) {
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
  const cell = cells.find((c) => plain(c, lock) && c.cellOutput.capacity >= ccc.CellOutput.from({ lock }, "0x").capacity + extra);
  check(cell, "No suitable ordinary Testnet funding input.");
  return cell;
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
function witness(i: number, lock = EMPTY) {
  return ccc.hexFrom(ccc.WitnessArgs.from({ lock, outputType: i === 0 ? RECIPE : undefined }).toBytes());
}
function validFields(name: string, avatar: string) {
  check(validOnboardingName(name) && isProfileAvatar(avatar), "Invalid display name or avatar.");
}

// Reconstruct the entire update_verification_data recipe from canonical input cells.
// Only one versioned display record is appended. Never trust a draft's other fields.
function compose(
  client: ccc.Client,
  protocol: ccc.Cell,
  owner: ccc.Script,
  user: ccc.Cell | undefined,
  funds: ccc.Cell,
  admin: ccc.Cell | undefined,
  name: string,
  avatar: string,
  entry: ccc.Hex
) {
  validFields(name, avatar);
  const dual = requiresAdmin(client, protocol, owner);
  check(plain(funds, owner) && (dual ? admin && plain(admin, ADMIN) : !admin), "Invalid QA funding or administrator input.");
  const first = user ?? funds;
  const inputs = [first, ...(admin ? [admin] : []), ...(user ? [funds] : [])];
  const old = user && UserData.decode(user.outputData);
  const previousName = getLatestDisplayName(old?.profile_data);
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
  const profile_data = [...(old?.profile_data ?? []), entry];
  check(getLatestDisplayName(profile_data) === name && getLatestProfileAvatar(profile_data) === avatar, "Stale profile record.");
  const bytes = ccc.hexFrom(
    UserData.encode({
      ...(old ?? {
        verification_data: { telegram_personal_chat_id: 0n, identity_verification_data: "0x" },
        total_points_earned: 0n,
        submission_records: [],
        last_bonus_streak_at: 0n,
      }),
      profile_data,
      last_activity_timestamp: old ? BigInt(createdAt) : 0n,
    })
  );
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
    ],
    witnesses: inputs.map((_, i) => (i === 0 || (dual && i === 1) ? witness(i) : "0x")),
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
    name,
    avatar,
    previousName,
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
  validFields(value.name, value.avatar);
  const tx = ccc.Transaction.fromBytes(value.transactionHex);
  check(
    tx.hash() === value.transactionHash &&
      ccc.hexFrom(tx.toBytes()) === value.transactionHex &&
      tx.inputs.length === 1 + Number(value.mode === "update") + Number(value.requiresAdmin) &&
      tx.outputs.length === 2 + Number(value.requiresAdmin) &&
      tx.outputsData.length === tx.outputs.length &&
      tx.cellDeps.length === 4 &&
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
    check(
      lock && ccc.bytesFrom(lock).length === 85 && (lock !== EMPTY) === signed && tx.witnesses[i] === witness(i, lock),
      "Unexpected wallet witness or verification recipe."
    );
  }
  return tx;
}

async function signatures(value: QaOnboardingPlan, tx: ccc.Transaction, inputs: ccc.Cell[]) {
  if (value.phase !== "preview") await verifyQaAchievementClaimSignature(tx, inputs, tx.outputs[0].lock, 0);
  if (value.requiresAdmin && (value.phase === "signed" || value.phase === "broadcast-attempted")) {
    await verifyQaAchievementClaimSignature(tx, inputs, ADMIN, 1);
  }
}
async function validate(client: ccc.Client, value: QaOnboardingPlan) {
  const { codePoint } = scope(client);
  const tx = parse(value);
  const owner = ownerLock(tx.outputs[0].lock);
  const live = value.phase !== "broadcast-attempted";
  check(tx.cellDeps[0].outPoint.eq(codePoint), "Unexpected QA code reference.");
  const [genesis, code, protocol, inputs, indexed, known] = await Promise.all([
    client.getHeaderByNumberNoCache(0),
    client.getCellLiveNoCache(codePoint, true, true),
    parent(client, tx.cellDeps[1].outPoint, live),
    Promise.all(tx.inputs.map((c) => parent(client, c.previousOutput, live))),
    live ? currentUser(client, owner) : undefined,
    live ? client.getTransactionNoCache(value.transactionHash) : undefined,
  ]);
  check(
    genesis?.hash === GENESIS &&
      code?.outPoint.eq(codePoint) &&
      code.cellOutput.type?.hash() === USER_CODE &&
      ccc.hashCkb(code.outputData) === USER_DATA_HASH,
    "The QA chain or UserType changed."
  );
  const user = value.mode === "update" ? inputs[0] : undefined;
  if (live) {
    check(!known || known.status === "unknown", "Already submitted. Check confirmation.");
    check(user ? same(indexed, user) : !indexed, "This wallet's profile has changed.");
  }
  const records = UserData.decode(tx.outputsData[0]).profile_data;
  check(records.length > 0, "Missing profile record.");
  const { plan } = compose(
    client,
    protocol,
    owner,
    user,
    user ? inputs[inputs.length - 1] : inputs[0],
    value.requiresAdmin ? inputs[1] : undefined,
    value.name,
    value.avatar,
    ccc.hexFrom(records[records.length - 1])
  );
  for (const k of Object.keys(plan) as (keyof QaOnboardingPlan)[]) {
    if (k !== "phase" && k !== "transactionHex") check(plan[k] === value[k], "The reviewed profile, transaction or costs changed.");
  }
  await signatures(value, tx, inputs);
  return { tx, inputs, owner, protocol };
}
export async function verifyQaOnboarding(client: ccc.Client, plan: QaOnboardingPlan): Promise<void> {
  await withProfileDeadline(() => validate(client, { ...plan }), undefined, 45_000);
}
async function account(signer: ccc.Signer, client: ccc.Client, actor: ccc.Script, guard: Guard) {
  scope(client);
  check(
    (await signer.getRecommendedAddressObj()).script.eq(actor) && signer.client === client && guard(),
    "Your wallet or review changed. Reopen this profile."
  );
}

export async function prepareQaOnboarding(signer: ccc.Signer, name: string, avatar: string, guard: Guard): Promise<QaOnboardingPlan> {
  const client = signer.client;
  const { script } = scope(client);
  validFields(name, avatar);
  return withProfileDeadline(
    async () => {
      const owner = ownerLock((await signer.getRecommendedAddressObj()).script);
      const [{ cells }, user] = await Promise.all([
        client.findCellsPagedNoCache({ script, scriptType: "type", scriptSearchMode: "exact", withData: true }, "asc", 2),
        currentUser(client, owner),
      ]);
      check(cells.length === 1, "Missing or ambiguous QA protocol.");
      const dual = requiresAdmin(client, cells[0], owner);
      const entry = ccc.hexFrom(createDisplayNameRecord(name, avatar));
      // For creation, the output's Type ID depends on the first input, but its
      // occupied capacity does not. Size the candidate using the same codec.
      const extra = user
        ? BigInt(ccc.bytesFrom(entry).length + 8) * 100_000_000n
        : ccc.CellOutput.from(
            {
              lock: owner,
              type: {
                codeHash: USER_CODE,
                hashType: "type",
                args: ConnectedTypeID.encode({ type_id: PROTOCOL, connected_key: PROTOCOL }),
              },
            },
            UserData.encode({
              verification_data: { telegram_personal_chat_id: 0n, identity_verification_data: "0x" },
              total_points_earned: 0n,
              submission_records: [],
              last_bonus_streak_at: 0n,
              last_activity_timestamp: 0n,
              profile_data: [entry],
            })
          ).capacity;
      const [funds, admin] = await Promise.all([funding(client, owner, extra + MAX_FEE), dual ? funding(client, ADMIN) : undefined]);
      const { plan } = compose(client, cells[0], owner, user, funds, admin, name, avatar, entry);
      await validate(client, plan);
      await account(signer, client, owner, guard);
      return plan;
    },
    undefined,
    45_000
  );
}

export async function signQaOnboarding(signer: ccc.Signer, plan: QaOnboardingPlan, guard: Guard): Promise<QaOnboardingPlan> {
  const value = { ...plan };
  check(value.phase === "preview" || value.phase === "owner-signed", "Already signed. Check your saved transaction.");
  const client = signer.client;
  const { tx, owner, inputs } = await withProfileDeadline(() => validate(client, value), undefined, 45_000);
  const admin = value.phase === "owner-signed";
  const actor = admin ? ADMIN : owner;
  await account(signer, client, actor, guard);
  const prepared = await signer.prepareTransaction(tx.clone());
  check(ccc.hexFrom(prepared.toBytes()) === value.transactionHex, "Wallet preparation changed the reviewed profile.");
  await account(signer, client, actor, guard);
  const signed = await signer.signOnlyTransaction(prepared);
  check(
    signed.witnesses.every((w, i) => i === Number(admin) || w === tx.witnesses[i]),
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
  await account(signer, client, value.requiresAdmin ? ADMIN : owner, guard);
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
      if (tip.number < rec.blockNumber + 5n) return { status: "pending", message: "Waiting for six confirmations." };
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
