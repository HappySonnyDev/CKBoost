import { QA_FIRST_WIN_REGISTRY as TYPE_HASH } from "./qa-achievements-pins";
import { qaTelegramEnabled } from "./qa-telegram";
import { ccc } from "@ckb-ccc/connector-react";
import { AchievementDataVec } from "ssri-ckboost/types";
import { withProfileDeadline, type ProfileReadScope } from "./profile-model";
import {
  FIRST_QUEST_WIN_TITLE, FIRST_SUBMISSION_TITLE, QA_ACHIEVEMENTS_OWNER, QA_ACHIEVEMENTS_PROFILE,
  TELEGRAM_VERIFICATION_TITLE, validateQaAchievementDefinition, validateQaFirstWinDefinition, validateQaTelegramDefinition,
} from "./qa-achievements-model";
import { verifyQaAchievementClaimSignature } from "./qa-achievements-claim-transactions";
import {
  qaAchievementUpdateTools as tools,
  type QaAchievementSetupCell, type QaAchievementSetupConfirmation, type QaAchievementSetupGuard,
  type QaAchievementSetupPrepared, type QaAchievementSetupStorage,
} from "./qa-achievements-transactions";

export type QaFirstWinDefinitionGuard = QaAchievementSetupGuard;
export type QaFirstWinDefinitionStorage = QaAchievementSetupStorage;
export type QaFirstWinDefinitionConfirmation = QaAchievementSetupConfirmation;
type DefinitionKind = "first-win" | "telegram";
interface DefinitionPrepared<K extends DefinitionKind> extends Omit<QaAchievementSetupPrepared,
  "schema" | "stage" | "definition" | "initializeTransactionHex"> {
  schema: `ckboost-qa-${K}-definition-prepared/v1`;
  previousDefinitionCount: number;
  preservedReceiverCount: number;
  definitionBefore: QaAchievementSetupCell;
}
interface DefinitionReceipt<K extends DefinitionKind> extends Omit<DefinitionPrepared<K>, "schema"> {
  schema: `ckboost-qa-${K}-definition-receipt/v1`;
  profileHash: typeof QA_ACHIEVEMENTS_PROFILE;
  ownerLockHash: typeof QA_ACHIEVEMENTS_OWNER;
  phase: "signed" | "broadcast-attempted";
}

export type QaFirstWinDefinitionPrepared = DefinitionPrepared<"first-win">;
export type QaFirstWinDefinitionReceipt = DefinitionReceipt<"first-win">;
export type QaTelegramDefinitionPrepared = DefinitionPrepared<"telegram">;
export type QaTelegramDefinitionReceipt = DefinitionReceipt<"telegram">;

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
function assert(value: unknown, message: string): asserts value {
  if (!value) throw Error(message);
}

function registered(scope: ProfileReadScope) {
  const entries = scope.protocol.protocol_config.achievement_type_hashes;
  assert(entries.length === 1 && ccc.hexFrom(entries[0]) === TYPE_HASH,
    "The reviewed First Submission state must be the sole registered QA achievement.");
}

function findDefinition(p: InstanceType<typeof tools.Proofs>) {
  const type = ccc.Script.from({
    codeHash: tools.pins(p.client)[0].typeHash, hashType: "type",
    args: "0x4c0000000c0000002c00000053cc7286f311fb5f4ad7b100309286411acdf765879cc8db40a365058f0741cb4eacaf9b1a120d2bfd99f26fcedfdcfe6ef116484e9b478b0a104a872316e034",
  });
  assert(type.hash() === TYPE_HASH, "The reviewed QA achievement script pin changed.");
  return p.exact(type);
}

function storage(provided?: QaFirstWinDefinitionStorage) {
  const result = provided ?? (typeof localStorage === "undefined" ? undefined : localStorage);
  assert(result, "Durable storage is required for the QA signature.");
  return result;
}

// Share verification, signing and confirmation. Each operation has its own
// fixed transition, receipt schema, durable key and in-memory recovery state.
function definitionOperations<K extends DefinitionKind>(kind: K) {
  type Prepared = DefinitionPrepared<K>;
  type Receipt = DefinitionReceipt<K>;
  const telegram = kind === "telegram";
  const title = telegram ? TELEGRAM_VERIFICATION_TITLE : FIRST_QUEST_WIN_TITLE;
  const validateFinal = telegram ? validateQaTelegramDefinition : validateQaFirstWinDefinition;
  const PREPARED = `ckboost-qa-${kind}-definition-prepared/v1` as const;
  const RECEIPT = `ckboost-qa-${kind}-definition-receipt/v1` as const;
  const key = `ckboost:qa-${kind}-definition:v1:${QA_ACHIEVEMENTS_PROFILE}:${QA_ACHIEVEMENTS_OWNER}:${TYPE_HASH}`;

  function requireLocalWriter() {
    if (telegram) assert(process.env.NODE_ENV === "development" && typeof window !== "undefined" &&
      window.location.origin === "http://localhost:9014" && qaTelegramEnabled(),
      "Telegram badge registration is available only in the local QA development environment.");
  }

  /** Rebuild the only permitted transition from the old Cell. Keep any spare
   * capacity, every receiver and timestamp, and the original scripts. */
  function append(scope: ProfileReadScope, cell: ccc.Cell) {
    registered(scope);
    const { definitions, typeHash } = validateQaAchievementDefinition(scope, cell);
    assert(typeHash === TYPE_HASH, "The registered QA achievement identity changed.");
    assert(!definitions.some(entry => entry.achievement_title.trim().toLowerCase() === title.toLowerCase()),
      `${title} is already published. Check the existing transaction.`);
    if (telegram) {
      assert(definitions.length === 2, "Expected exactly two existing QA badge definitions.");
      validateQaFirstWinDefinition(scope, cell);
    } else {
      assert(definitions.length === 1 && definitions[0].achievement_title === FIRST_SUBMISSION_TITLE &&
        definitions[0].achievement_metadata === "", "Expected the original QA First Submission definition.");
    }
    const outputData = ccc.hexFrom(AchievementDataVec.encode([...definitions, {
      achievement_title: title, achievement_metadata: "", receiver_user_record_vec: [],
    }]));
    const { lock, type, capacity } = cell.cellOutput;
    const output = ccc.CellOutput.from({ lock, type }, outputData);
    if (output.capacity < capacity) output.capacity = capacity;
    validateFinal(scope, ccc.Cell.from({ outPoint: cell.outPoint, cellOutput: output, outputData }));
    return {
      output, outputData, growth: output.capacity - capacity, previousDefinitionCount: definitions.length,
      preservedReceiverCount: definitions.reduce((count, entry) => count + entry.receiver_user_record_vec.length, 0),
    };
  }

  function build(scope: ProfileReadScope, inputs: ccc.Cell[]): Prepared {
    assert(inputs.length >= 2 && inputs.length <= 41 &&
      new Set([scope.protocolCell, ...inputs].map(c => tools.point(c.outPoint))).size === inputs.length + 1,
    "The definition and distinct funding Cells are required. The Protocol is read-only.");
    const owner = tools.owner(), codePins = tools.pins(scope.client);
    const { output, outputData, growth, previousDefinitionCount, preservedReceiverCount } = append(scope, inputs[0]);
    const funding = inputs.slice(1).reduce((sum, cell) => {
      assert(!cell.cellOutput.type && cell.outputData === "0x" && cell.cellOutput.lock.eq(owner),
        "Only plain Account 1 capacity can fund the QA definition.");
      return sum + cell.cellOutput.capacity;
    }, 0n);
    const change = ccc.CellOutput.from({ lock: owner });
    const tx = ccc.Transaction.from({
      inputs: inputs.map(c => ({ previousOutput: c.outPoint, since: 0 })),
      outputs: [output, change], outputsData: [outputData, "0x"],
      cellDeps: [
        ...codePins.map(pin => ({ outPoint: pin.outPoint, depType: "code" as const })),
        { outPoint: scope.protocolCell.outPoint, depType: "code" }, ...tools.walletDeps(),
      ],
      witnesses: inputs.map((_, i) => {
        if (i === 0) return ccc.hexFrom(ccc.WitnessArgs.from({ outputType: tools.updateRecipe() }).toBytes());
        if (i === 1) return ccc.hexFrom(ccc.WitnessArgs.from({ lock: new Uint8Array(85) }).toBytes());
        return "0x";
      }),
    });
    const fee = BigInt(tx.toBytes().length + 4);
    assert(fee < 120004n && funding >= growth + fee + change.capacity,
      "The append exceeds the transaction limit or leaves insufficient Account 1 change.");
    tx.outputs[1].capacity = funding - growth - fee;
    return {
      schema: PREPARED, transactionHash: tx.hash(), transactionHex: ccc.hexFrom(tx.toBytes()),
      achievementTypeHash: TYPE_HASH, feeShannons: fee.toString(), storageIncreaseShannons: growth.toString(),
      inputCount: inputs.length, outputCapacityShannons: output.capacity.toString(),
      previousDefinitionCount, preservedReceiverCount, definitionBefore: tools.cellJson(inputs[0]),
      protocolBefore: tools.cellJson(scope.protocolCell), inputs: inputs.map(tools.cellJson), codePins,
    };
  }

  type Review = Prepared | Receipt;
  function identity(value: Review): asserts value is Receipt {
    assert(value?.schema === RECEIPT && "phase" in value && value.profileHash === QA_ACHIEVEMENTS_PROFILE &&
      value.ownerLockHash === QA_ACHIEVEMENTS_OWNER && value.achievementTypeHash === TYPE_HASH &&
      (value.phase === "signed" || value.phase === "broadcast-attempted") &&
      tools.transaction(value.transactionHex).hash() === value.transactionHash,
    `Invalid ${title} receipt. Preserve it for recovery.`);
  }

  async function verify(client: ccc.Client, value: Review) {
    assert(value.schema === PREPARED || value.schema === RECEIPT, `Unknown ${title} review.`);
    assert(value.inputs.length >= 2 && value.inputs.length <= 41, "Invalid QA input count.");
    const tx = tools.transaction(value.transactionHex), protocol = ccc.Cell.from(value.protocolBefore);
    const inputs = value.inputs.map(cell => ccc.Cell.from(cell));
    const expected = build(tools.scopeFor(client, protocol), inputs);
    for (const field of Object.keys(expected) as (keyof Prepared)[]) {
      if (field === "schema" || field === "transactionHex") continue;
      assert(JSON.stringify(expected[field]) === JSON.stringify(value[field]),
        "The reviewed QA definition, inputs, code, fee or history changed.");
    }
    const normalized = tx.clone();
    if (value.schema === RECEIPT) {
      identity(value);
      const witness = ccc.WitnessArgs.fromBytes(tx.witnesses[1]);
      assert(witness.lock && ccc.bytesFrom(witness.lock).length === 85 &&
        ccc.hexFrom(ccc.WitnessArgs.from({ lock: witness.lock }).toBytes()) === tx.witnesses[1],
      "Only Account 1's canonical OmniLock signature is permitted.");
      normalized.witnesses[1] = tools.transaction(expected.transactionHex).witnesses[1];
      await verifyQaAchievementClaimSignature(tx, inputs, tools.owner(), 1);
    }
    assert(ccc.hexFrom(normalized.toBytes()) === expected.transactionHex,
      "The exact QA append body, change, recipe or witnesses changed.");
    return { tx, protocol, inputs };
  }

  async function fresh(signer: ccc.Signer, client: ccc.Client, value: Review, guard: QaFirstWinDefinitionGuard) {
    await tools.actor(signer, guard, client);
    const checked = await verify(client, value);
    const p = new tools.Proofs(client, guard);
    const [scope, live, known] = await Promise.all([
      p.context(), p.exact(checked.inputs[0].cellOutput.type!),
      p.read(() => client.getTransactionNoCache(value.transactionHash)),
      ...checked.inputs.slice(1).map(cell => p.actual(cell)),
    ]);
    assert(tools.same(scope.protocolCell, checked.protocol) && tools.same(live, checked.inputs[0]),
      "The QA Protocol or badge history changed. Preserve any existing signature.");
    assert(!known, "The transaction is already known. Check confirmation.");
    await tools.actor(signer, guard, client);
    return checked;
  }

  // Retain exact public bytes even if storage fails after the wallet returns.
  const cache = new WeakMap<QaFirstWinDefinitionStorage, Receipt>();
  function readReceipt(provided?: QaFirstWinDefinitionStorage): Receipt | null {
    if (!provided && typeof localStorage === "undefined") return null;
    const store = storage(provided), saved = cache.get(store);
    let raw: string | null;
    try { raw = store.getItem(key); }
    catch (error) {
      if (saved) return clone(saved);
      throw error;
    }
    if (!raw) return saved ? clone(saved) : null;
    assert(raw.length <= 1_000_000, "The public receipt exceeds the QA budget.");
    const receipt: Receipt = JSON.parse(raw);
    identity(receipt);
    if (saved) {
      assert(saved.transactionHex === receipt.transactionHex, `Conflicting ${title} receipts require recovery.`);
      if (saved.phase === "broadcast-attempted") return clone(saved);
    }
    cache.set(store, clone(receipt));
    return receipt;
  }
  function persist(store: QaFirstWinDefinitionStorage, receipt: Receipt) {
    // Keep a returned wallet signature even if storage is full. A broadcast
    // attempt only exists once the marker is durably saved and read back.
    if (receipt.phase === "signed") cache.set(store, clone(receipt));
    const raw = JSON.stringify(receipt);
    store.setItem(key, raw);
    assert(store.getItem(key) === raw, "The signed receipt could not be saved. No submission is permitted.");
    if (receipt.phase === "broadcast-attempted") cache.set(store, clone(receipt));
  }

  let busy = false;
  async function exclusive<T>(run: () => Promise<T>) {
    assert(!busy, "The QA definition operation is already in progress.");
    busy = true;
    try {
      if (typeof navigator !== "undefined" && navigator.locks) {
        return await navigator.locks.request(key, { ifAvailable: true }, lock => {
          assert(lock, "Another tab is updating the QA achievement.");
          return run();
        });
      }
      return await run();
    } finally { busy = false; }
  }

  function prepare(signer: ccc.Signer, guard: QaFirstWinDefinitionGuard = () => true,
    provided?: QaFirstWinDefinitionStorage): Promise<Prepared> {
    return exclusive(async () => {
      if (telegram) assert(qaTelegramEnabled(), "This operation requires the reviewed QA release.");
      assert(!readReceipt(provided), "A signed append already exists. Check its receipt.");
      const client = signer.client;
      await tools.actor(signer, guard, client);
      const p = new tools.Proofs(client, guard), scope = await p.context();
      registered(scope);
      const before = await findDefinition(p), { growth } = append(scope, before);
      const change = ccc.CellOutput.from({ lock: tools.owner() });
      const funding = await p.funding(growth + change.capacity + 120004n, [before.outPoint, scope.protocolCell.outPoint]);
      const result = build(scope, [before, ...funding]);
      assert(!await p.read(() => client.getTransactionNoCache(result.transactionHash)),
        "The append transaction is already known. Check its receipt.");
      await tools.actor(signer, guard, client);
      return result;
    });
  }

  function sign(signer: ccc.Signer, review: Prepared,
    guard: QaFirstWinDefinitionGuard = () => true, provided?: QaFirstWinDefinitionStorage): Promise<Receipt> {
    const value = clone(review);
    return exclusive(async () => {
      requireLocalWriter();
      assert(value.schema === PREPARED && !readReceipt(provided),
        "A fresh unsigned review is required. Do not sign a replacement.");
      const client = signer.client, store = storage(provided), probe = key + ":probe";
      const size = JSON.stringify(value).length + 512;
      assert(store.removeItem && size <= 1_000_000, "Durable receipt storage cannot be tested.");
      try {
        store.setItem(probe, "0".repeat(size));
        assert(store.getItem(probe)?.length === size, "Insufficient receipt storage.");
      } finally { store.removeItem(probe); }
      const { tx } = await fresh(signer, client, value, guard);
      const prepared = ccc.Transaction.fromBytes((await signer.prepareTransaction(tx)).toBytes());
      assert(ccc.hexFrom(prepared.toBytes()) === value.transactionHex && typeof signer.signOnlyTransaction === "function",
        "Wallet preparation changed the exact QA review or group-only signing is unavailable. Nothing was signed.");
      await tools.actor(signer, guard, client);
      assert(!readReceipt(store), "An append was already signed in another tab.");
      requireLocalWriter();
      const signed = await signer.signOnlyTransaction(prepared);
      const receipt: Receipt = {
        ...value, schema: RECEIPT, profileHash: QA_ACHIEVEMENTS_PROFILE, ownerLockHash: QA_ACHIEVEMENTS_OWNER,
        phase: "signed", transactionHex: ccc.hexFrom(signed.toBytes()),
      };
      await verify(client, receipt);
      // Another tab may have saved an authorization while the wallet was open.
      // Do not overwrite it. Keep the signature if storage became unavailable.
      let existing: string | null;
      try { existing = store.getItem(key); }
      catch (error) {
        cache.set(store, clone(receipt));
        throw error;
      }
      assert(existing === null && !cache.has(store), "Another tab saved this append during signing. Check its receipt.");
      persist(store, receipt);
      await tools.actor(signer, guard, client);
      return receipt;
    });
  }

  function broadcast(signer: ccc.Signer, guard: QaFirstWinDefinitionGuard = () => true,
    provided?: QaFirstWinDefinitionStorage): Promise<Receipt> {
    return exclusive(async () => {
      requireLocalWriter();
      const client = signer.client, store = storage(provided), receipt = readReceipt(store);
      assert(receipt?.phase === "signed", `A saved, unsubmitted ${title} signature is required.`);
      const { tx } = await fresh(signer, client, receipt, guard);
      await withProfileDeadline(() => client.estimateCycles(tx), undefined, 20000);
      let attempted: Receipt | undefined;
      // The SDK may await additional checks. Revalidate at the actual transport boundary.
      const proxy = new Proxy(client, {
        get(target, prop, receiver) {
          const fn = Reflect.get(target, prop, target);
          if (prop === "sendTransactionNoCache") return async (...args: Parameters<ccc.Client["sendTransactionNoCache"]>) => {
            await fresh(signer, client, receipt, guard);
            const outgoing = ccc.Transaction.fromBytes(ccc.Transaction.from(args[0]).toBytes());
            assert(!attempted && signer.client === client && ccc.hexFrom(outgoing.toBytes()) === receipt.transactionHex &&
              store.getItem(key) === JSON.stringify(receipt), "The wallet, saved receipt or exact submission changed.");
            requireLocalWriter();
            attempted = { ...receipt, phase: "broadcast-attempted" };
            persist(store, attempted);
            args[0] = outgoing;
            return fn.apply(target, args);
          };
          if (prop === "sendTransaction") return fn.bind(receiver);
          return typeof fn === "function" ? fn.bind(target) : fn;
        },
      });
      const hash = await proxy.sendTransaction(tx);
      assert(attempted && hash === receipt.transactionHash, "Unexpected submission response. Check the saved receipt.");
      return attempted;
    });
  }

  async function check(client: ccc.Client, value: Receipt,
    guard: QaFirstWinDefinitionGuard = () => true): Promise<QaFirstWinDefinitionConfirmation> {
    const receipt = clone(value), p = new tools.Proofs(client, guard);
    identity(receipt);
    const { tx, protocol, inputs } = await verify(client, receipt);
    const { transactionHash, achievementTypeHash } = receipt, summary = { transactionHash, achievementTypeHash };
    const actual = await p.read(() => client.getTransactionNoCache(transactionHash));
    if (actual?.status !== "committed") {
      return { ...summary, status: actual?.status === "rejected" ? "rejected" : actual ? "pending" : "unknown",
        message: "No confirmed append yet. Keep this receipt and check again without another signature." };
    }
    const [canonical, tip] = await Promise.all([p.parent(transactionHash), p.read(() => client.getTipHeader())]);
    assert(ccc.hexFrom(canonical.transaction.toBytes()) === receipt.transactionHex,
      "The canonical QA update differs from the signed receipt.");
    const depth = tip.number - canonical.blockNumber + 1n, confirmations = depth.toString();
    if (depth < 6n) return { ...summary, status: "pending", confirmations,
      message: "Waiting for six confirmations. No further signature is required." };
    const [scope, live] = await Promise.all([
      p.context(), findDefinition(p), p.actual(protocol, false), ...inputs.map(cell => p.actual(cell, false)),
    ]);
    registered(scope);
    const current = validateFinal(scope, live);
    // A later claim consumes the definition. Its original history must remain
    // a byte-exact prefix of the same entries in the current registered state.
    const snapshot = AchievementDataVec.decode(tx.outputsData[0]);
    const prefix = current.definitions.slice(0, snapshot.length).map((entry, i) => ({
      ...entry, receiver_user_record_vec: entry.receiver_user_record_vec.slice(0, snapshot[i].receiver_user_record_vec.length),
    }));
    assert(ccc.hexFrom(AchievementDataVec.encode(prefix)) === tx.outputsData[0],
      "The current achievement state no longer preserves the reviewed history.");
    await tools.current(guard);
    return { ...summary, status: "confirmed", confirmations,
      message: `${title} is published in QA. Awarding it is a separate transaction.` };
  }

  return { receiptKey: () => key, readReceipt, prepare, sign, broadcast, check };
}

export const {
  receiptKey: qaFirstWinDefinitionReceiptKey,
  readReceipt: readQaFirstWinDefinitionReceipt,
  prepare: prepareQaFirstWinDefinition,
  sign: signQaFirstWinDefinition,
  broadcast: broadcastQaFirstWinDefinition,
  check: checkQaFirstWinDefinition,
} = definitionOperations("first-win");

export const {
  receiptKey: qaTelegramDefinitionReceiptKey,
  readReceipt: readQaTelegramDefinitionReceipt,
  prepare: prepareQaTelegramDefinition,
  sign: signQaTelegramDefinition,
  broadcast: broadcastQaTelegramDefinition,
  check: checkQaTelegramDefinition,
} = definitionOperations("telegram");
