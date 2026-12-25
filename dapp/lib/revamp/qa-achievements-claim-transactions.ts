import { ccc } from "@ckb-ccc/connector-react";
import { AchievementDataVec, TransactionRecipe } from "ssri-ckboost/types";
import { getIsolatedRuntime } from "@/lib/ckb/isolated-runtime.mjs";
import { makeProfileReadScope, withProfileDeadline } from "./profile-model";
import {
  makeQaFirstSubmissionClaim,
  validateQaFirstSubmissionClaim,
  QA_ACHIEVEMENTS_PROFILE,
  QA_ACHIEVEMENTS_PROTOCOL,
  QA_ACHIEVEMENTS_OWNER,
  type QaFirstSubmissionEligibility,
  FIRST_QUEST_WIN_TITLE,
  FIRST_SUBMISSION_TITLE,
  makeQaFirstWinClaim,
  validateQaFirstWinDefinition,
  type QaFirstWinClaimEligibility,
  TELEGRAM_VERIFICATION_TITLE,
  makeQaTelegramBadgeClaim,
  validateQaTelegramDefinition,
  type QaTelegramBadgeClaimEligibility,
} from "./qa-achievements-model";
import { QA_TELEGRAM_BADGE_ADDRESS } from "./qa-achievements-pins";
import type { QaFirstWinEligibility } from "./qa-first-win-eligibility";
import type { QaTelegramBadgeProof } from "./qa-telegram-badge-eligibility";
import { readQaFirstSubmissionEligibility, type QaFirstSubmissionRead } from "./qa-achievements-reader";
import type { QaAchievementSetupCell } from "./qa-achievements-transactions";

export type QaAchievementClaimGuard = () => boolean | void | Promise<boolean | void>;
export interface QaAchievementClaimStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}
interface CodePin {
  name: "ckboostAchievementType" | "ckboostProtocolLock" | "ckboostProtocolType" | "ckboostUserType";
  outPoint: { txHash: ccc.Hex; index: string };
  typeHash: ccc.Hex;
  dataHash: ccc.Hex;
  byteLength: number;
}
export interface QaAchievementClaimPrepared {
  schema: "ckboost-qa-first-submission-prepared/v1";
  transactionHash: ccc.Hex;
  transactionHex: ccc.Hex;
  targetAddress: string;
  targetLockHash: ccc.Hex;
  userTypeHash: ccc.Hex;
  achievementTypeHash: ccc.Hex;
  feeShannons: string;
  storageIncreaseShannons: string;
  inputCount: number;
  adminWitnessIndex: 1;
  contributorWitnessIndex: 2;
  grantedAt: string;
  eligibility: QaFirstSubmissionEligibility;
  protocolBefore: QaAchievementSetupCell;
  definitionBefore: QaAchievementSetupCell;
  userBefore: QaAchievementSetupCell;
  inputs: QaAchievementSetupCell[];
  codePins: CodePin[];
}
export interface QaAchievementClaimReceipt extends Omit<QaAchievementClaimPrepared, "schema"> {
  schema: "ckboost-qa-first-submission-receipt/v1";
  profileHash: typeof QA_ACHIEVEMENTS_PROFILE;
  adminLockHash: typeof QA_ACHIEVEMENTS_OWNER;
  phase: "admin-signed" | "contributor-signed" | "broadcast-attempted";
  adminSignedTransactionHex: ccc.Hex;
}
export interface QaFirstWinClaimPrepared extends Omit<QaAchievementClaimPrepared, "schema" | "eligibility"> {
  schema: "ckboost-qa-first-quest-win-prepared/v1";
  eligibility: QaFirstWinClaimEligibility;
  winProof: QaFirstWinEligibility;
}
export interface QaFirstWinClaimReceipt extends Omit<QaAchievementClaimReceipt, "schema" | "eligibility"> {
  schema: "ckboost-qa-first-quest-win-receipt/v1";
  eligibility: QaFirstWinClaimEligibility;
  winProof: QaFirstWinEligibility;
}
export interface QaTelegramBadgeClaimPrepared extends Omit<QaAchievementClaimPrepared, "schema" | "eligibility"> {
  schema: "ckboost-qa-telegram-badge-prepared/v1";
  eligibility: QaTelegramBadgeClaimEligibility;
  telegramProof: QaTelegramBadgeProof;
}
export interface QaTelegramBadgeClaimReceipt extends Omit<QaAchievementClaimReceipt, "schema" | "eligibility"> {
  schema: "ckboost-qa-telegram-badge-receipt/v1";
  eligibility: QaTelegramBadgeClaimEligibility;
  telegramProof: QaTelegramBadgeProof;
}
type Prepared = QaAchievementClaimPrepared | QaFirstWinClaimPrepared | QaTelegramBadgeClaimPrepared;
type Receipt = QaAchievementClaimReceipt | QaFirstWinClaimReceipt | QaTelegramBadgeClaimReceipt;
type ClaimKind = "submission" | "win" | "telegram";

export interface QaAchievementClaimConfirmation {
  status: "confirmed" | "pending" | "unknown" | "rejected";
  transactionHash: ccc.Hex;
  message: string;
  achievementTypeHash: ccc.Hex;
  userTypeHash: ccc.Hex;
  confirmations?: string;
  reason?: string;
}
const OWNER = ccc.Script.from({
    codeHash: "0xf329effd1c475a2978453c8600e1eaf0bc2087ee093c3ee64cc96ec6847752cb",
    hashType: "type",
    args: "0x1270de01d042a23bfab1dc06375138b48ea03d006900",
  }),
  TYPE_ID = "0x00000000000000000000000000000000000000000000000000545950455f4944",
  MAX_FEE = 100000000n,
  MAX_BYTES = 120000;
const WALLET_DEPS: ccc.CellDepLike[] = [
  {
    outPoint: { txHash: "0xf8de3bb47d055cdf460d93a2a6e1b05f7432f9777c8c474abf4eec1d4aee5d37", index: 0 },
    depType: "depGroup",
  },
  {
    outPoint: { txHash: "0xec18bf0d857c981c3d1f4e17999b9b90c484b303378e94de1a57b0872f5d4602", index: 0 },
    depType: "code",
  },
];
const assert: (value: unknown, message: string) => asserts value = (value, message) => {
  if (!value) throw Error(message);
};
const sj = (s: ccc.Script) => ({ codeHash: s.codeHash, hashType: s.hashType, args: s.args }),
  point = (p: ccc.OutPointLike) => ccc.hexFrom(ccc.OutPoint.from(p).toBytes());
const cellJson = (c: ccc.Cell): QaAchievementSetupCell => ({
  outPoint: { txHash: c.outPoint.txHash, index: ccc.numToHex(c.outPoint.index) },
  cellOutput: {
    capacity: c.cellOutput.capacity.toString(),
    lock: sj(c.cellOutput.lock),
    ...(c.cellOutput.type ? { type: sj(c.cellOutput.type) } : {}),
  },
  outputData: c.outputData,
});
const same = (a: ccc.Cell | undefined, b: ccc.Cell) =>
  Boolean(a && a.outPoint.eq(b.outPoint) && a.cellOutput.eq(b.cellOutput) && a.outputData === b.outputData);
const txFrom = (raw: ccc.Hex) => {
  assert(
    typeof raw === "string" && raw.length < MAX_BYTES * 2 + 2,
    "The public claim transaction exceeds its byte budget."
  );
  const tx = ccc.Transaction.fromBytes(raw);
  assert(ccc.hexFrom(tx.toBytes()) === raw, "The public claim bytes are not canonical.");
  return tx;
};
const claimRecipe = () =>
  ccc.hexFrom(
    TransactionRecipe.encode({
      method_path: ccc.hexFrom(ccc.bytesFrom("CKBoostAchievement.claim_achievement", "utf8")),
      arguments: [],
      cell_deps: null,
      header_deps: null,
    })
  );
function qa(client: ccc.Client) {
  const runtime = getIsolatedRuntime(),
    u = new URL(client.url);
  assert(
    runtime?.network === "testnet" &&
      runtime.profileHash === QA_ACHIEVEMENTS_PROFILE &&
      runtime.protocol.typeHash === QA_ACHIEVEMENTS_PROTOCOL,
    "Achievement claiming requires the exact isolated QA profile."
  );
  assert(
    client.addressPrefix === "ckt" &&
      ["testnet.ckbapp.dev", "testnet.ckb.dev"].includes(u.hostname) &&
      !u.port &&
      !u.search &&
      !u.hash &&
      !u.username &&
      !u.password &&
      ((u.protocol === "https:" && u.pathname === "/") || (u.protocol === "wss:" && u.pathname === "/ws")),
    "Only the fixed official Testnet client is permitted."
  );
  return runtime;
}
function pins(client: ccc.Client): CodePin[] {
  const runtime = qa(client);
  return (["ckboostAchievementType", "ckboostProtocolLock", "ckboostProtocolType", "ckboostUserType"] as const).map(
    (name) => {
      const p = runtime.current.testnet[name];
      assert(
        p && p.isTypeId && p.dataHash && Number.isSafeInteger(p.contractSize) && p.contractSize > 0,
        "The reviewed claim executable pins are incomplete."
      );
      return {
        name,
        outPoint: { txHash: p.transactionHash as ccc.Hex, index: p.index },
        typeHash: p.typeHash as ccc.Hex,
        dataHash: p.dataHash as ccc.Hex,
        byteLength: p.contractSize,
      };
    }
  );
}
function normalOmni(lock: ccc.Script) {
  assert(
    lock.codeHash === OWNER.codeHash && lock.hashType === "type" && /^0x12[0-9a-f]{40}00$/.test(lock.args),
    "This two-wallet claim currently supports canonical normal EVM OmniLock wallets only."
  );
}
async function current(guard: QaAchievementClaimGuard) {
  assert(
    (await guard()) !== false,
    "The wallet or claim operation changed. No further signing or submission is allowed."
  );
}
async function actor(signer: ccc.Signer, expected: ccc.Script, guard: QaAchievementClaimGuard, client = signer.client) {
  await current(guard);
  qa(client);
  assert(signer.client === client, "The wallet client changed.");
  const address = await withProfileDeadline(() => signer.getRecommendedAddressObj(), undefined, 8000);
  await current(guard);
  assert(
    signer.client === client && address.script.eq(expected),
    expected.eq(OWNER)
      ? "Connect Account 1 to authorize this frozen claim."
      : "Connect the exact contributor wallet to complete this saved claim."
  );
}
function normalizedAddress(value: string) {
  assert(
    typeof value === "string" && value.length < 512 && /^ckt1[02-9ac-hj-np-z]+$/i.test(value.trim()),
    "A complete public Testnet contributor address is required."
  );
  return value.trim().toLowerCase();
}
async function targetAddress(value: string, client: ccc.Client) {
  const text = normalizedAddress(value),
    address = await ccc.Address.fromString(text, client);
  assert(address.toString() === text, "Use the canonical full contributor address.");
  normalOmni(address.script);
  assert(!address.script.eq(OWNER), "The contributor must be a different wallet from Account 1.");
  return address;
}
/** A single operation has four public reads in flight, shared with the reader.
 * This proxy neither mutates nor replaces the actual wallet/send client. */
function readClient(client: ccc.Client, guard: QaAchievementClaimGuard) {
  const deadline = Date.now() + 45000,
    queue: Array<() => void> = [];
  let active = 0;
  return new Proxy(client, {
    get(target, key) {
      const value = Reflect.get(target, key, target);
      if (typeof value !== "function") return value;
      if (!String(key).endsWith("NoCache") && key !== "getTipHeader") return value.bind(target);
      return async (...args: unknown[]) => {
        if (active < 4) active++;
        else await new Promise<void>((resolve) => queue.push(resolve));
        try {
          await current(guard);
          const left = deadline - Date.now();
          assert(left > 0, "The bounded claim verification timed out. Keep any saved signatures.");
          const result = await withProfileDeadline(() => value.apply(target, args), undefined, Math.min(12000, left));
          await current(guard);
          return result;
        } finally {
          const next = queue.shift();
          if (next) next();
          else active--;
        }
      };
    },
  });
}
class Proofs {
  private parents = new Map<string, Promise<{ transaction: ccc.Transaction; blockNumber: bigint; blockHash: ccc.Hex }>>();
  constructor(readonly client: ccc.Client, readonly guard: QaAchievementClaimGuard) {
    qa(client);
  }
  async parent(hash: ccc.Hex) {
    if (!this.parents.has(hash))
      this.parents.set(
        hash,
        (async () => {
          await current(this.guard);
          const r = await this.client.getTransactionNoCache(hash);
          assert(
            r?.status === "committed" && r.blockNumber != null && r.blockHash,
            "A canonical committed claim prerequisite is unavailable."
          );
          const tx = ccc.Transaction.fromBytes(r.transaction.toBytes());
          assert(tx.hash() === hash, "A canonical claim parent raw hash differs.");
          const header = await this.client.getHeaderByNumberNoCache(r.blockNumber);
          assert(header?.hash === r.blockHash, "A claim prerequisite is not in its canonical block.");
          await current(this.guard);
          return { transaction: tx, blockNumber: r.blockNumber, blockHash: r.blockHash };
        })()
      );
    return this.parents.get(hash)!;
  }
  async actual(cell: ccc.Cell, live = true) {
    const [p, l] = await Promise.all([
        this.parent(cell.outPoint.txHash),
        live ? this.client.getCellLiveNoCache(cell.outPoint, true, true) : Promise.resolve(undefined),
      ]),
      i = Number(cell.outPoint.index);
    assert(
      p.transaction.outputs[i]?.eq(cell.cellOutput) && p.transaction.outputsData[i] === cell.outputData,
      "A claim Cell differs from its canonical parent output."
    );
    if (live)
      assert(
        same(l, cell),
        "A frozen claim prerequisite is spent or changed. Do not replace inputs in a signed transaction."
      );
    return cell;
  }
  async codes() {
    await Promise.all(
      pins(this.client).map(async (pin) => {
        const [live, parent] = await Promise.all([
          this.client.getCellLiveNoCache(pin.outPoint, true, true),
          this.parent(pin.outPoint.txHash),
        ]);
        assert(live, "The reviewed claim executable is no longer live.");
        assert(
          live.outPoint.eq(pin.outPoint) &&
            live.cellOutput.type?.hash() === pin.typeHash &&
            live.cellOutput.type.codeHash === TYPE_ID &&
            live.cellOutput.type.hashType === "type" &&
            ccc.bytesFrom(live.cellOutput.type.args).length === 32 &&
            ccc.bytesFrom(live.outputData).length === pin.byteLength &&
            ccc.hashCkb(live.outputData) === pin.dataHash,
          "The actual claim executable is not the reviewed live code pin."
        );
        const i = Number(ccc.numFrom(pin.outPoint.index));
        assert(
          parent.transaction.outputs[i]?.eq(live.cellOutput) &&
            parent.transaction.outputsData[i] === live.outputData &&
            parent.transaction.outputs.filter((o) => o.type?.eq(live.cellOutput.type!)).length === 1,
          "The reviewed live claim executable differs from its unique canonical output."
        );
      })
    );
  }
  async funding(lock: ccc.Script, required: bigint, one = false) {
    normalOmni(lock);
    const cells: ccc.Cell[] = [],
      seen = new Set<string>();
    let sum = 0n,
      cursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      const rows = await this.client.findCellsPagedNoCache(
        { script: lock, scriptType: "lock", scriptSearchMode: "exact", withData: true },
        "asc",
        100,
        cursor
      );
      for (const c of rows.cells) {
        const key = point(c.outPoint);
        assert(!seen.has(key), "Claim funding pagination repeated a Cell.");
        seen.add(key);
        if (
          c.cellOutput.lock.eq(lock) &&
          !c.cellOutput.type &&
          c.outputData === "0x" &&
          (!one || c.cellOutput.capacity >= required)
        ) {
          cells.push(c);
          sum += c.cellOutput.capacity;
          assert(cells.length <= 20, "The bounded claim input budget was exceeded.");
          if (sum >= required) {
            await Promise.all(cells.map((c) => this.actual(c)));
            return cells;
          }
        }
      }
      if (rows.cells.length < 100) break;
      assert(rows.lastCursor && rows.lastCursor !== cursor, "Claim funding pagination is incomplete.");
      cursor = rows.lastCursor;
    }
    throw Error(
      one
        ? "Account 1 needs one live plain native Cell for authorization; its full capacity is refunded."
        : "The contributor needs enough live plain native capacity for achievement storage, change and fee."
    );
  }
}
function claimKind(value: Prepared | Receipt): ClaimKind {
  const mismatch = "The claim proof does not match the reviewed badge.";
  switch (value.schema) {
    case "ckboost-qa-first-quest-win-prepared/v1":
    case "ckboost-qa-first-quest-win-receipt/v1":
      assert(!("telegramProof" in value) && value.winProof?.eligible === true &&
        value.eligibility?.schema === "ckboost-qa-first-quest-win-eligibility/v1", mismatch);
      return "win";
    case "ckboost-qa-telegram-badge-prepared/v1":
    case "ckboost-qa-telegram-badge-receipt/v1":
      assert(!("winProof" in value) && value.telegramProof?.eligible === true &&
        value.eligibility?.schema === "ckboost-qa-telegram-badge-eligibility/v1" &&
        value.targetAddress === QA_TELEGRAM_BADGE_ADDRESS, mismatch);
      return "telegram";
    case "ckboost-qa-first-submission-prepared/v1":
    case "ckboost-qa-first-submission-receipt/v1":
      assert(!("winProof" in value) && !("telegramProof" in value) &&
        value.eligibility?.schema === "ckboost-qa-first-submission-eligibility/v1", mismatch);
      return "submission";
    default:
      throw Error(mismatch);
  }
}

/** Never treat a claimed submission, Points or a local receipt as an award.
 * The publication evidence must be re-derived on each side of the handoff. */
async function winnerEvidence(
  read: QaFirstSubmissionRead,
  guard: QaAchievementClaimGuard,
  expected?: QaFirstWinEligibility
) {
  await current(guard);
  const { readQaFirstWinEligibility, assertQaFirstWinEligibility } = await import("./qa-first-win-eligibility");
  const actual = await readQaFirstWinEligibility(read.scope, read.userCell);
  await current(guard);
  assertQaFirstWinEligibility(actual, read.userCell);
  assert(
    actual.eligible && actual.lockHash === read.scope.lockHash && actual.userTypeId === read.eligibility.userTypeId,
    "The selected contributor has no verified First Quest Win."
  );
  if (expected)
    for (const key of Object.keys(actual) as Array<keyof QaFirstWinEligibility>)
      assert(expected[key] === actual[key], "First Quest Win publication proof changed after review.");
  return actual;
}

async function telegramEvidence(
  read: QaFirstSubmissionRead,
  guard: QaAchievementClaimGuard,
  expected?: QaTelegramBadgeProof
) {
  await current(guard);
  assert(read.scope.address === QA_TELEGRAM_BADGE_ADDRESS, "Only the reviewed QA Telegram contributor can claim this badge.");
  validateQaTelegramDefinition(read.scope, read.definitionCell);
  const { readQaTelegramBadgeProof, assertQaTelegramBadgeProof } = await import("./qa-telegram-badge-eligibility");
  const actual = await readQaTelegramBadgeProof(read.scope, read.userCell);
  await current(guard);
  assertQaTelegramBadgeProof(actual, read.userCell);
  assert(actual.eligible === true && actual.lockHash === read.scope.lockHash &&
    actual.userTypeId === read.eligibility.userTypeId, "This contributor has no verified Telegram badge proof.");
  if (expected) {
    const keys = Object.keys(actual) as Array<keyof QaTelegramBadgeProof>;
    assert(keys.length === Object.keys(expected).length && keys.every(key => expected[key] === actual[key]),
      "Telegram Verification proof changed after review.");
  }
  return actual;
}

function historical(value: Prepared | Receipt, client: ccc.Client) {
  claimKind(value);
  const before = ccc.Cell.from(value.definitionBefore),
    user = ccc.Cell.from(value.userBefore),
    protocol = ccc.Cell.from(value.protocolBefore),
    wallet = user.cellOutput.lock;
  normalOmni(wallet);
  const address = ccc.Address.fromScript(wallet, client);
  assert(
    address.toString() === value.targetAddress && wallet.hash() === value.targetLockHash && !wallet.eq(OWNER),
    "The frozen contributor address or full lock changed."
  );
  const scope = makeProfileReadScope(client, protocol, address, "testnet");
  assert(
    scope.protocol.protocol_config.admin_lock_hash_vec.some((h) => ccc.hexFrom(h) === QA_ACHIEVEMENTS_OWNER),
    "Account 1 was not the captured current Admin."
  );
  const seconds = ccc.numFrom(value.grantedAt);
  assert(
    seconds > 0n && seconds < 100000000000n && seconds <= BigInt(Math.floor(Date.now() / 1000) + 300),
    "The claim grant timestamp must be a valid Unix-second declaration."
  );
  const claim = "telegramProof" in value
    ? makeQaTelegramBadgeClaim(scope, before, user, seconds, value.telegramProof, value.eligibility)
    : "winProof" in value
      ? makeQaFirstWinClaim(scope, before, user, seconds, value.winProof, value.eligibility)
      : makeQaFirstSubmissionClaim(scope, before, user, seconds, { expectedEligibility: value.eligibility });
  assert(
    value.userTypeHash === user.cellOutput.type?.hash() && value.achievementTypeHash === before.cellOutput.type?.hash(),
    "The frozen User or definition full type hash changed."
  );
  return { scope, before, user, wallet, claim };
}
function validateRecipe(tx: ccc.Transaction) {
  assert(tx.witnesses.length === tx.inputs.length, "Only one witness per frozen input is supported.");
  for (let i = 0; i < tx.witnesses.length; i++) {
    const raw = tx.witnesses[i];
    if (raw === "0x") {
      assert(i > 0, "The claim recipe is missing.");
      continue;
    }
    const witness = ccc.WitnessArgs.fromBytes(raw);
    assert(!witness.inputType || witness.inputType === "0x", "Unexpected claim inputType witness.");
    if (i === 0)
      assert(
        witness.outputType === claimRecipe() && (!witness.lock || witness.lock === "0x"),
        "The first witness must contain exactly the zero-argument claim recipe."
      );
    else assert(!witness.outputType || witness.outputType === "0x", "Additional claim recipes are forbidden.");
  }
}
function shape(value: Prepared | Receipt, client: ccc.Client) {
  qa(client);
  const tx = txFrom(value.transactionHex),
    frozen = historical(value, client),
    inputs = value.inputs.map((c) => ccc.Cell.from(c));
  assert(JSON.stringify(value.codePins) === JSON.stringify(pins(client)), "The reviewed claim executable pins changed.");
  assert(
    tx.hash() === value.transactionHash &&
      tx.version === 0n &&
      tx.headerDeps.length === 0 &&
      tx.inputs.length === inputs.length &&
      inputs.length === value.inputCount &&
      inputs.length >= 3 &&
      inputs.length <= 22 &&
      tx.inputs.every((input, i) => input.since === 0n && input.previousOutput.eq(inputs[i].outPoint)) &&
      new Set(inputs.map((c) => point(c.outPoint))).size === inputs.length &&
      same(inputs[0], frozen.before) &&
      value.adminWitnessIndex === 1 &&
      value.contributorWitnessIndex === 2,
    "The frozen claim body/input order/hash changed."
  );
  const admin = inputs[1];
  assert(
    admin.cellOutput.lock.eq(OWNER) && !admin.cellOutput.type && admin.outputData === "0x",
    "Authorization requires one actual Account 1 plain native input."
  );
  const funds = inputs.slice(2);
  funds.forEach((c) =>
    assert(
      c.cellOutput.lock.eq(frozen.wallet) && !c.cellOutput.type && c.outputData === "0x",
      "Only the exact contributor's plain native funds may pay this claim."
    )
  );
  assert(
    !tx.inputs.some(
      (i) => i.previousOutput.eq(frozen.user.outPoint) || i.previousOutput.eq(frozen.scope.protocolCell.outPoint)
    ),
    "Protocol and User must remain unconsumed claim dependencies."
  );
  assert(
    tx.outputs.length === 3 && tx.outputsData.length === 3,
    "Only definition, full Admin refund and contributor change outputs are permitted."
  );
  const next = tx.outputs[0],
    data = tx.outputsData[0],
    minimum = ccc.CellOutput.from(
      { lock: frozen.before.cellOutput.lock, type: frozen.before.cellOutput.type },
      frozen.claim.outputData
    ),
    capacity =
      minimum.capacity > frozen.before.cellOutput.capacity ? minimum.capacity : frozen.before.cellOutput.capacity;
  assert(
    next.capacity === capacity &&
      next.lock.eq(frozen.before.cellOutput.lock) &&
      next.type?.eq(frozen.before.cellOutput.type!) &&
      data === frozen.claim.outputData,
    "The achievement output may only append this exact receiver and retain its capacity floor."
  );
  if (!("winProof" in value) && !("telegramProof" in value))
    validateQaFirstSubmissionClaim(
      frozen.scope,
      frozen.before,
      { cellOutput: next, outputData: data },
      frozen.user,
      value.grantedAt,
      { expectedEligibility: value.eligibility }
    );
  assert(
    tx.outputs[1].eq(admin.cellOutput) && tx.outputsData[1] === "0x",
    "The full native Admin authorization input must be returned unchanged."
  );
  assert(
    tx.outputs[2].lock.eq(frozen.wallet) &&
      !tx.outputs[2].type &&
      tx.outputsData[2] === "0x" &&
      tx.outputs[2].capacity >= ccc.CellOutput.from({ lock: frozen.wallet }, "0x").capacity,
    "Contributor change is missing or below its exact occupied capacity."
  );
  const growth = next.capacity - frozen.before.cellOutput.capacity,
    fee = inputs.reduce((s, c) => s + c.cellOutput.capacity, 0n) - tx.getOutputsCapacity(),
    contributorSpend = funds.reduce((s, c) => s + c.cellOutput.capacity, 0n) - tx.outputs[2].capacity;
  assert(
    fee > 0n &&
      fee <= MAX_FEE &&
      fee.toString() === value.feeShannons &&
      growth.toString() === value.storageIncreaseShannons &&
      contributorSpend === growth + fee,
    "The contributor must pay only actual storage growth and the reviewed fee."
  );
  const deps: ccc.CellDepLike[] = [
    ...value.codePins.map((c) => ({ outPoint: c.outPoint, depType: "code" as const })),
    { outPoint: frozen.scope.protocolCell.outPoint, depType: "code" },
    { outPoint: frozen.user.outPoint, depType: "code" },
    ...WALLET_DEPS,
  ];
  assert(
    tx.cellDeps.length === deps.length &&
      deps.every((d) => tx.cellDeps.some((v) => v.depType === d.depType && v.outPoint.eq(d.outPoint))),
    "The frozen claim code, Protocol, User or wallet dependencies changed."
  );
  validateRecipe(tx);
  return { tx, inputs, ...frozen };
}
function placeholder(tx: ccc.Transaction, index: number) {
  const witness = ccc.WitnessArgs.fromBytes(tx.witnesses[index]);
  assert(
    witness.lock === ccc.hexFrom(new Uint8Array(85)),
    "Both EVM groups must be prepared with their exact 85-byte zero signature placeholder."
  );
}
function signature(tx: ccc.Transaction, index: number) {
  const w = ccc.WitnessArgs.fromBytes(tx.witnesses[index]),
    bytes = ccc.bytesFrom(w.lock ?? "0x");
  assert(bytes.length === 85, "The signed normal OmniLock witness must be exactly 85 bytes.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert(
    [85, 16, 85, 85, 65].every((v, i) => view.getUint32(i * 4, true) === v),
    "The normal OmniLock signature Molecule header changed."
  );
  const sig = bytes.slice(20);
  assert(
    sig.length === 65 && sig[64] <= 1 && sig.slice(0, 64).some((v) => v !== 0),
    "A valid nonempty normalized EVM signature is required."
  );
  return ccc.hexFrom(sig);
}
/** Verify an actual normal-EVM signature using CCC's own sighash and Ethereum
 * personal-message verifier. Inputs here are frozen canonical snapshots; no
 * remote lookup, private key or wallet operation occurs in this function. */
export async function verifyQaAchievementClaimSignature(
  txLike: ccc.TransactionLike,
  inputs: readonly ccc.Cell[],
  lock: ccc.ScriptLike,
  index: number
): Promise<void> {
  const tx = ccc.Transaction.fromBytes(ccc.Transaction.from(txLike).toBytes()),
    script = ccc.Script.from(lock);
  normalOmni(script);
  assert(
    tx.inputs.length === inputs.length &&
      inputs[index]?.cellOutput.lock.eq(script) &&
      tx.inputs.every((v, i) => v.previousOutput.eq(inputs[i].outPoint)),
    "Signature inputs do not match their frozen snapshots."
  );
  const sig = signature(tx, index),
    first = inputs.findIndex((c) => c.cellOutput.lock.eq(script));
  assert(first === index, "The EVM signature is not at its actual input-group first witness.");
  const w = ccc.WitnessArgs.fromBytes(tx.witnesses[index]);
  w.lock = ccc.hexFrom(new Uint8Array(85));
  tx.witnesses[index] = ccc.hexFrom(w.toBytes());
  for (let i = 0; i < tx.inputs.length; i++) {
    tx.inputs[i].cellOutput = inputs[i].cellOutput;
    tx.inputs[i].outputData = inputs[i].outputData;
  }
  const snapshotClient = {
    getCell: async (p: ccc.OutPointLike) => {
      const c = inputs.find((c) => c.outPoint.eq(p));
      assert(c, "Signature requested an unknown input.");
      return c;
    },
  } as unknown as ccc.Client;
  const info = await tx.getSignHashInfo(script, snapshotClient);
  assert(info?.position === index, "The normal EVM signing digest is unavailable.");
  const identity = "0x" + script.args.slice(4, 44);
  assert(
    await ccc.Signer.verifyMessage(
      `CKB transaction: ${info.message}`,
      new ccc.Signature(sig, identity, ccc.SignerSignType.EvmPersonal)
    ),
    "The saved EVM signature does not authorize this exact frozen body."
  );
}
function preserve(before: ccc.Transaction, after: ccc.Transaction, allowed: number) {
  assert(
    ccc.hexFrom(before.rawToBytes()) === ccc.hexFrom(after.rawToBytes()) &&
      before.witnesses.length === after.witnesses.length &&
      before.witnesses.every((w, i) => i === allowed || w === after.witnesses[i]),
    "Wallet preparation/signing changed the frozen body or another input group's witness."
  );
}
async function signatures(value: Receipt, client: ccc.Client) {
  const checked = shape(value, client),
    admin = txFrom(value.adminSignedTransactionHex);
  if ("telegramProof" in value) {
    const { assertQaTelegramBadgeProof } = await import("./qa-telegram-badge-eligibility");
    assertQaTelegramBadgeProof(value.telegramProof, checked.user);
  }
  assert(
    admin.hash() === checked.tx.hash() && admin.witnesses[1] === checked.tx.witnesses[1],
    "The contributor transaction did not retain the exact Admin witness."
  );
  placeholder(admin, 2);
  preserve(admin, checked.tx, 2);
  await verifyQaAchievementClaimSignature(checked.tx, checked.inputs, OWNER, 1);
  if (value.phase === "admin-signed") {
    assert(value.transactionHex === value.adminSignedTransactionHex, "Admin-only receipt bytes differ.");
    placeholder(checked.tx, 2);
  } else await verifyQaAchievementClaimSignature(checked.tx, checked.inputs, checked.wallet, 2);
  return checked;
}
/** Authenticate the saved amounts and witnesses before showing a contributor
 * review. Signing and submission still require fresh live-cell checks. */
export async function verifyQaFirstSubmissionClaimReceipt(receipt: QaAchievementClaimReceipt, client: ccc.Client): Promise<void> {
  const saved: QaAchievementClaimReceipt = JSON.parse(JSON.stringify(receipt));
  assert(
    saved?.schema === "ckboost-qa-first-submission-receipt/v1" &&
      claimKind(saved) === "submission" && saved.profileHash === QA_ACHIEVEMENTS_PROFILE &&
      saved.adminLockHash === QA_ACHIEVEMENTS_OWNER &&
      ["admin-signed", "contributor-signed", "broadcast-attempted"].includes(saved.phase),
    "Unexpected First Submission authorization."
  );
  await signatures(saved, client);
}
export async function verifyQaFirstWinClaimReceipt(receipt: QaFirstWinClaimReceipt, client: ccc.Client): Promise<void> {
  assert(
    receipt?.schema === "ckboost-qa-first-quest-win-receipt/v1" &&
      claimKind(receipt) === "win" && receipt.profileHash === QA_ACHIEVEMENTS_PROFILE &&
      receipt.adminLockHash === QA_ACHIEVEMENTS_OWNER &&
      ["admin-signed", "contributor-signed", "broadcast-attempted"].includes(receipt.phase),
    "Unexpected First Quest Win authorization."
  );
  await signatures(receipt, client);
}
export async function verifyQaTelegramBadgeClaimReceipt(
  receipt: QaTelegramBadgeClaimReceipt,
  client: ccc.Client
): Promise<void> {
  const saved: QaTelegramBadgeClaimReceipt = JSON.parse(JSON.stringify(receipt));
  assert(
    saved?.schema === "ckboost-qa-telegram-badge-receipt/v1" &&
      claimKind(saved) === "telegram" && saved.profileHash === QA_ACHIEVEMENTS_PROFILE &&
      saved.adminLockHash === QA_ACHIEVEMENTS_OWNER &&
      ["admin-signed", "contributor-signed", "broadcast-attempted"].includes(saved.phase),
    "Unexpected Telegram Verification authorization."
  );
  await signatures(saved, client);
}
async function fresh(
  signer: ccc.Signer,
  value: Prepared | Receipt,
  expectedActor: ccc.Script,
  guard: QaAchievementClaimGuard
) {
  const client = signer.client;
  await actor(signer, expectedActor, guard, client);
  const checked = shape(value, client),
    read = readClient(client, guard),
    proofs = new Proofs(read, guard);
  const [currentRead] = await Promise.all([
    readQaFirstSubmissionEligibility({
      client: read,
      targetAddress: value.targetAddress,
      assertCurrent: guard,
      requireFirstWin: claimKind(value) !== "submission",
    }),
    proofs.codes(),
    Promise.all(checked.inputs.map((c) => proofs.actual(c))),
  ]);
  assert(
    same(currentRead.scope.protocolCell, ccc.Cell.from(value.protocolBefore)) &&
      same(currentRead.definitionCell, checked.before) &&
      same(currentRead.userCell, checked.user),
    "The Protocol, contributor, definition or eligibility changed after review. Do not replace state in a signed claim."
  );
  if ("telegramProof" in value) await telegramEvidence(currentRead, guard, value.telegramProof);
  else if ("winProof" in value) await winnerEvidence(currentRead, guard, value.winProof);
  else
    makeQaFirstSubmissionClaim(currentRead.scope, currentRead.definitionCell, currentRead.userCell, value.grantedAt, {
      expectedEligibility: value.eligibility,
    });
  const known = await read.getTransactionNoCache(value.transactionHash);
  assert(!known, "This transaction is already known. Keep the receipt and only Check confirmation.");
  await actor(signer, expectedActor, guard, client);
  return checked;
}

interface ClaimOperations<P, R> {
  receiptKey(target: string): string;
  readReceipt(target: string, storage?: QaAchievementClaimStorage): R | null;
  prepare(
    signer: ccc.Signer,
    target: string,
    guard?: QaAchievementClaimGuard,
    storage?: QaAchievementClaimStorage
  ): Promise<P>;
  signAdmin(
    signer: ccc.Signer,
    value: P,
    guard?: QaAchievementClaimGuard,
    storage?: QaAchievementClaimStorage,
    onWalletRequest?: () => void
  ): Promise<R>;
  signContributor(
    signer: ccc.Signer,
    target: string,
    guard?: QaAchievementClaimGuard,
    storage?: QaAchievementClaimStorage,
    onWalletRequest?: () => void
  ): Promise<R>;
  broadcast(
    signer: ccc.Signer,
    target: string,
    guard?: QaAchievementClaimGuard,
    storage?: QaAchievementClaimStorage
  ): Promise<R>;
  check(
    client: ccc.Client,
    target: string,
    guard?: QaAchievementClaimGuard,
    storage?: QaAchievementClaimStorage
  ): Promise<QaAchievementClaimConfirmation>;
}

// Share the wallet, transaction and chain checks. Each badge gets its own
// durable receipt namespace and in-memory recovery cache.
function claimOperations(kind: "submission"): ClaimOperations<QaAchievementClaimPrepared, QaAchievementClaimReceipt>;
function claimOperations(kind: "win"): ClaimOperations<QaFirstWinClaimPrepared, QaFirstWinClaimReceipt>;
function claimOperations(kind: "telegram"): ClaimOperations<QaTelegramBadgeClaimPrepared, QaTelegramBadgeClaimReceipt>;
function claimOperations(kind: ClaimKind): ClaimOperations<Prepared, Receipt> {
  const extended = kind !== "submission";
  const { badgeTitle, slug } = {
    submission: { badgeTitle: FIRST_SUBMISSION_TITLE, slug: "first-submission" },
    win: { badgeTitle: FIRST_QUEST_WIN_TITLE, slug: "first-quest-win" },
    telegram: { badgeTitle: TELEGRAM_VERIFICATION_TITLE, slug: "telegram-badge" },
  }[kind];
  const namespace = `ckboost:qa-${slug}`;
  const receiptSchema = `ckboost-qa-${slug}-receipt/v1`;
  const preparedSchema = `ckboost-qa-${slug}-prepared/v1`;
  const memory = new Map<string, Receipt>(),
    busy = new Set<string>();
  function receiptKey(target: string) {
    return `${namespace}:v1:${QA_ACHIEVEMENTS_PROFILE}:${ccc.hashCkb(ccc.bytesFrom(normalizedAddress(target), "utf8"))}`;
  }
  function storage(value?: QaAchievementClaimStorage, required = true) {
    const result = value ?? (typeof localStorage !== "undefined" ? localStorage : undefined);
    if (required) assert(result, "Durable public claim receipt storage is required before signing.");
    return result;
  }
  function receipt(value: Receipt, target: string) {
    assert(
      value?.schema === receiptSchema &&
        claimKind(value) === kind &&
        value.profileHash === QA_ACHIEVEMENTS_PROFILE &&
        value.adminLockHash === QA_ACHIEVEMENTS_OWNER &&
        value.targetAddress === normalizedAddress(target) &&
        ["admin-signed", "contributor-signed", "broadcast-attempted"].includes(value.phase),
      "Invalid or foreign saved claim receipt. Preserve it for recovery instead of signing again."
    );
    txFrom(value.transactionHex);
    txFrom(value.adminSignedTransactionHex);
    return value;
  }
  function snapshot(value: Receipt): Receipt {
    return extended ? JSON.parse(JSON.stringify(value)) : value;
  }
  function readReceipt(target: string, provided?: QaAchievementClaimStorage): Receipt | null {
    const key = receiptKey(target),
      cached = memory.get(key);
    let raw: string | null;
    try {
      raw = storage(provided, false)?.getItem(key) ?? null;
    } catch (e) {
      if (cached) return snapshot(cached);
      throw e;
    }
    if (!raw) return cached ? snapshot(cached) : null;
    assert(raw.length < 1100000, "The saved public claim receipt exceeds its size budget.");
    const parsed = receipt(JSON.parse(raw), target);
    if (cached) {
      assert(
        parsed.transactionHash === cached.transactionHash &&
          parsed.adminSignedTransactionHex === cached.adminSignedTransactionHex,
        "Conflicting saved claim signatures require manual recovery."
      );
      const priority = { "admin-signed": 0, "contributor-signed": 1, "broadcast-attempted": 2 };
      if (priority[cached.phase] > priority[parsed.phase]) return snapshot(cached);
    }
    memory.set(key, parsed);
    return snapshot(parsed);
  }
  // Only a matching durable receipt authorizes a new wallet operation. The
  // in-memory copy may contain a newer signature retained for recovery.
  function unchanged(target: string, provided?: QaAchievementClaimStorage, previous?: Receipt, signed?: Receipt) {
    if (!extended) return;
    const key = receiptKey(target);
    const expected = previous ? JSON.stringify(previous) : null;
    const message = `The saved ${badgeTitle} claim changed. Refresh and check it before continuing.`;
    assert((JSON.stringify(memory.get(key)) ?? null) === expected, message);
    let raw: string | null | undefined;
    try {
      raw = storage(provided)!.getItem(key);
      assert(raw === expected, message);
    } catch (error) {
      // Storage may disappear while the wallet is open. Retain the signature
      // for export, without replacing an approval advanced by another tab.
      if (signed && raw == null) memory.set(key, snapshot(signed));
      throw error;
    }
  }
  function save(value: Receipt, provided?: QaAchievementClaimStorage, previous?: Receipt) {
    receipt(value, value.targetAddress);
    const raw = JSON.stringify(value), key = receiptKey(value.targetAddress);
    const attempt = extended && value.phase === "broadcast-attempted";
    unchanged(value.targetAddress, provided, previous, attempt ? undefined : value);
    // Keep wallet signatures on write failure. Mark the broadcast attempt
    // in memory only once the write and read-back have succeeded.
    if (!attempt) memory.set(key, extended ? JSON.parse(raw) : value);
    const st = storage(provided)!;
    st.setItem(key, raw);
    assert(
      st.getItem(key) === raw,
      "The exact public signed claim could not be durably saved/read back. Nothing may be broadcast."
    );
    if (attempt) memory.set(key, JSON.parse(raw));
  }
  async function exclusive<T>(target: string, fn: () => Promise<T>) {
    const key = receiptKey(target);
    assert(!busy.has(key), "A claim operation for this contributor is already running.");
    busy.add(key);
    try {
      if (extended && typeof navigator !== "undefined" && navigator.locks) {
        return await navigator.locks.request(key, { ifAvailable: true }, lock => {
          assert(lock, `Another tab is updating this ${badgeTitle} claim.`);
          return fn();
        });
      }
      return await fn();
    } finally {
      busy.delete(key);
    }
  }
  function testStorage(provided?: QaAchievementClaimStorage) {
    const st = storage(provided)!,
      key = `${namespace}:probe`;
    assert(st.removeItem, "Durable storage capacity cannot be checked.");
    try {
      st.setItem(key, "0".repeat(600000));
      assert(st.getItem(key)?.length === 600000, "Durable claim storage is unavailable.");
    } finally {
      st.removeItem(key);
    }
  }
  async function prepare(
    signer: ccc.Signer,
    target: string,
    guard: QaAchievementClaimGuard = () => true,
    provided?: QaAchievementClaimStorage
  ): Promise<Prepared> {
    return exclusive(target, async () => {
      if (kind === "telegram") assert(normalizedAddress(target) === QA_TELEGRAM_BADGE_ADDRESS,
        "Only the reviewed QA Telegram contributor can claim this badge.");
      assert(
        !readReceipt(target, provided),
        "A saved claim signature/attempt already exists. Resume or Check it instead of preparing another claim."
      );
      const client = signer.client;
      await actor(signer, OWNER, guard, client);
      const address = await targetAddress(target, client),
        read = readClient(client, guard),
        proofs = new Proofs(read, guard);
      const [currentRead] = await Promise.all([
        readQaFirstSubmissionEligibility({
          client: read,
          targetAddress: address.toString(),
          assertCurrent: guard,
          requireFirstWin: extended,
        }),
        proofs.codes(),
      ]);
      assert(currentRead.scope.walletLock.eq(address.script), "The eligibility read belongs to another wallet.");
      const grantedAt = BigInt(Math.floor(Date.now() / 1000)).toString();
      function submissionClaim() {
        assert(
          currentRead.eligibility.eligible && !currentRead.eligibility.claimed,
          "This current registered First Submission is not claimable by the selected contributor."
        );
        const claim = makeQaFirstSubmissionClaim(
          currentRead.scope,
          currentRead.definitionCell,
          currentRead.userCell,
          grantedAt,
          { expectedEligibility: currentRead.eligibility }
        );
        return {
          outputData: claim.outputData,
          fields: { schema: "ckboost-qa-first-submission-prepared/v1" as const, eligibility: claim.eligibility },
        };
      }
      async function winnerClaim() {
        const winProof = await winnerEvidence(currentRead, guard);
        const claim = makeQaFirstWinClaim(
          currentRead.scope,
          currentRead.definitionCell,
          currentRead.userCell,
          grantedAt,
          winProof
        );
        return {
          outputData: claim.outputData,
          fields: { schema: "ckboost-qa-first-quest-win-prepared/v1" as const, eligibility: claim.eligibility, winProof },
        };
      }
      async function telegramClaim() {
        const telegramProof = await telegramEvidence(currentRead, guard);
        const claim = makeQaTelegramBadgeClaim(
          currentRead.scope, currentRead.definitionCell, currentRead.userCell, grantedAt, telegramProof
        );
        return {
          outputData: claim.outputData,
          fields: { schema: "ckboost-qa-telegram-badge-prepared/v1" as const, eligibility: claim.eligibility, telegramProof },
        };
      }
      const claim = kind === "telegram" ? await telegramClaim() : kind === "win" ? await winnerClaim() : submissionClaim();
      const output = ccc.CellOutput.from(
        { lock: currentRead.definitionCell.cellOutput.lock, type: currentRead.definitionCell.cellOutput.type },
        claim.outputData
      );
      output.capacity =
        output.capacity > currentRead.definitionCell.cellOutput.capacity
          ? output.capacity
          : currentRead.definitionCell.cellOutput.capacity;
      const growth = output.capacity - currentRead.definitionCell.cellOutput.capacity,
        minimumChange = ccc.CellOutput.from({ lock: address.script }, "0x").capacity;
      const [admin, funds] = await Promise.all([
          proofs.funding(OWNER, ccc.CellOutput.from({ lock: OWNER }, "0x").capacity, true),
          proofs.funding(address.script, growth + minimumChange + MAX_FEE),
        ]),
        inputs = [currentRead.definitionCell, admin[0], ...funds],
        sum = funds.reduce((n, c) => n + c.cellOutput.capacity, 0n),
        change = ccc.CellOutput.from({ lock: address.script });
      change.capacity = sum - growth - 100000n;
      const deps: ccc.CellDepLike[] = [
        ...pins(client).map((p) => ({ outPoint: p.outPoint, depType: "code" as const })),
        { outPoint: currentRead.scope.protocolCell.outPoint, depType: "code" },
        { outPoint: currentRead.userCell.outPoint, depType: "code" },
        ...WALLET_DEPS,
      ];
      let tx = ccc.Transaction.from({
        inputs: inputs.map((c) => ({ previousOutput: c.outPoint, since: 0 })),
        outputs: [output, admin[0].cellOutput, change],
        outputsData: [claim.outputData, "0x", "0x"],
        cellDeps: deps,
        witnesses: inputs.map(() => "0x" as ccc.Hex),
      });
      tx.witnesses[0] = ccc.hexFrom(ccc.WitnessArgs.from({ outputType: claimRecipe() }).toBytes());
      for (const i of [1, 2]) tx.witnesses[i] = ccc.hexFrom(ccc.WitnessArgs.from({ lock: new Uint8Array(85) }).toBytes());
      const unsigned = ccc.Transaction.fromBytes(tx.toBytes());
      await actor(signer, OWNER, guard, client);
      tx = ccc.Transaction.fromBytes((await signer.prepareTransaction(tx)).toBytes());
      preserve(unsigned, tx, 1);
      placeholder(tx, 1);
      placeholder(tx, 2);
      const fee = BigInt(tx.toBytes().length + 4);
      tx.outputs[2].capacity = sum - growth - fee;
      const result: Prepared = {
        ...claim.fields,
        transactionHash: tx.hash(),
        transactionHex: ccc.hexFrom(tx.toBytes()),
        targetAddress: address.toString(),
        targetLockHash: address.script.hash(),
        userTypeHash: currentRead.userCell.cellOutput.type!.hash(),
        achievementTypeHash: currentRead.definitionCell.cellOutput.type!.hash(),
        feeShannons: fee.toString(),
        storageIncreaseShannons: growth.toString(),
        inputCount: inputs.length,
        adminWitnessIndex: 1,
        contributorWitnessIndex: 2,
        grantedAt,
        protocolBefore: cellJson(currentRead.scope.protocolCell),
        definitionBefore: cellJson(currentRead.definitionCell),
        userBefore: cellJson(currentRead.userCell),
        inputs: inputs.map(cellJson),
        codePins: pins(client),
      };
      shape(result, client);
      await actor(signer, OWNER, guard, client);
      return result;
    });
  }
  async function signAdmin(
    signer: ccc.Signer,
    reviewed: Prepared,
    guard: QaAchievementClaimGuard = () => true,
    provided?: QaAchievementClaimStorage,
    onWalletRequest?: () => void
  ): Promise<Receipt> {
    // Use one immutable snapshot across all asynchronous checks and the wallet handoff.
    const value: Prepared = JSON.parse(JSON.stringify(reviewed));
    return exclusive(value.targetAddress, async () => {
      assert(value.schema === preparedSchema && claimKind(value) === kind, "The prepared action is for a different badge.");
      assert(
        !readReceipt(value.targetAddress, provided),
        "A saved claim already exists. Do not sign another Admin authorization."
      );
      testStorage(provided);
      const client = signer.client;
      await fresh(signer, value, OWNER, guard);
      const checked = shape(value, client),
        before = checked.tx,
        prepared = ccc.Transaction.fromBytes((await signer.prepareTransaction(before.clone())).toBytes());
      preserve(before, prepared, 1);
      placeholder(prepared, 1);
      placeholder(prepared, 2);
      assert(typeof signer.signOnlyTransaction === "function", "This wallet does not support safe group-only signing.");
      await actor(signer, OWNER, guard, client);
      unchanged(value.targetAddress, provided);
      onWalletRequest?.();
      const signed = ccc.Transaction.fromBytes((await signer.signOnlyTransaction(prepared)).toBytes());
      preserve(before, signed, 1);
      placeholder(signed, 2);
      await verifyQaAchievementClaimSignature(signed, checked.inputs, OWNER, 1);
      const hex = ccc.hexFrom(signed.toBytes());
      const approval = {
        profileHash: QA_ACHIEVEMENTS_PROFILE,
        adminLockHash: QA_ACHIEVEMENTS_OWNER,
        phase: "admin-signed",
        transactionHex: hex,
        adminSignedTransactionHex: hex,
      } as const;
      const r: Receipt = "telegramProof" in value
        ? { ...value, ...approval, schema: "ckboost-qa-telegram-badge-receipt/v1" }
        : "winProof" in value
          ? { ...value, ...approval, schema: "ckboost-qa-first-quest-win-receipt/v1" }
          : { ...value, ...approval, schema: "ckboost-qa-first-submission-receipt/v1" };
      shape(r, client);
      save(r, provided);
      await actor(signer, OWNER, guard, client);
      return r;
    });
  }
  async function signContributor(
    signer: ccc.Signer,
    target: string,
    guard: QaAchievementClaimGuard = () => true,
    provided?: QaAchievementClaimStorage,
    onWalletRequest?: () => void
  ): Promise<Receipt> {
    return exclusive(target, async () => {
      const saved = readReceipt(target, provided);
      assert(
        saved?.phase === "admin-signed",
        "A saved Admin-only authorization is required. Completed signatures may only be submitted or checked."
      );
      testStorage(provided);
      const client = signer.client,
        checked = await signatures(saved, client);
      await fresh(signer, saved, checked.wallet, guard);
      const before = checked.tx,
        prepared = ccc.Transaction.fromBytes((await signer.prepareTransaction(before.clone())).toBytes());
      preserve(before, prepared, 2);
      placeholder(prepared, 2);
      await verifyQaAchievementClaimSignature(prepared, checked.inputs, OWNER, 1);
      await actor(signer, checked.wallet, guard, client);
      assert(typeof signer.signOnlyTransaction === "function", "This wallet does not support safe group-only signing.");
      unchanged(target, provided, saved);
      onWalletRequest?.();
      const signed = ccc.Transaction.fromBytes((await signer.signOnlyTransaction(prepared)).toBytes());
      preserve(before, signed, 2);
      await verifyQaAchievementClaimSignature(signed, checked.inputs, OWNER, 1);
      await verifyQaAchievementClaimSignature(signed, checked.inputs, checked.wallet, 2);
      const r: Receipt = { ...saved, phase: "contributor-signed", transactionHex: ccc.hexFrom(signed.toBytes()) };
      shape(r, client);
      save(r, provided, saved);
      await actor(signer, checked.wallet, guard, client);
      return r;
    });
  }
  async function broadcast(
    signer: ccc.Signer,
    target: string,
    guard: QaAchievementClaimGuard = () => true,
    provided?: QaAchievementClaimStorage
  ): Promise<Receipt> {
    return exclusive(target, async () => {
      const saved = readReceipt(target, provided);
      assert(
        saved?.phase === "contributor-signed",
        "Both saved signatures are required, or submission was already attempted. Only Check is permitted after an attempt."
      );
      const checked = await signatures(saved, signer.client),
        client = signer.client;
      await actor(signer, checked.wallet, guard, client);
      await withProfileDeadline(() => client.estimateCycles(checked.tx), undefined, 20000);
      let attempted: Receipt | undefined;
      const proxy = new Proxy(client, {
        get(c, key, receiver) {
          const fn = Reflect.get(c, key, c);
          if (key === "sendTransactionNoCache")
            return async (...args: Parameters<ccc.Client["sendTransactionNoCache"]>) => {
              await fresh(signer, saved, checked.wallet, guard);
              await signatures(saved, client);
              await actor(signer, checked.wallet, guard, client);
              await current(guard);
              // Detach after the last asynchronous check. The client can retain
              // the original transaction while the attempt receipt is saved.
              const outgoing = ccc.Transaction.fromBytes(ccc.Transaction.from(args[0]).toBytes());
              assert(
                signer.client === client && ccc.hexFrom(outgoing.toBytes()) === saved.transactionHex,
                "The wallet client or exact fully signed claim changed at final submission."
              );
              args[0] = outgoing;
              const next = { ...saved, phase: "broadcast-attempted" } as const;
              save(next, provided, saved);
              attempted = next;
              return fn.apply(c, args);
            };
          if (key === "sendTransaction") return fn.bind(receiver);
          return typeof fn === "function" ? fn.bind(c) : fn;
        },
      });
      const actualHash = await proxy.sendTransaction(checked.tx);
      assert(
        actualHash === saved.transactionHash && attempted,
        "Unexpected submission hash/boundary. Keep the saved claim and Check without resending."
      );
      return attempted;
    });
  }
  async function check(
    client: ccc.Client,
    target: string,
    guard: QaAchievementClaimGuard = () => true,
    provided?: QaAchievementClaimStorage
  ): Promise<QaAchievementClaimConfirmation> {
    const saved = readReceipt(target, provided);
    assert(saved, "There is no public claim receipt to check.");
    qa(client);
    const read = readClient(client, guard);
    const proofs = new Proofs(read, guard);
    const actual = await read.getTransactionNoCache(saved.transactionHash);
    const identity = {
      transactionHash: saved.transactionHash,
      achievementTypeHash: saved.achievementTypeHash,
      userTypeHash: saved.userTypeHash,
    };
    if (!actual || actual.status !== "committed") {
      return {
        ...identity,
        status: actual?.status === "rejected" ? "rejected" : actual ? "pending" : "unknown",
        message:
          !actual && saved.phase === "admin-signed"
            ? "No submission found yet. Keep the saved approval and check again after the contributor submits."
            : "No independent confirmation yet. Keep the receipt and do not send a duplicate.",
        ...(actual?.reason ? { reason: actual.reason } : {}),
      };
    }

    // A separate contributor browser can complete the approved transaction. Only
    // its witness can differ. The admin receipt stays read-only and cannot send.
    const actualHex = ccc.hexFrom(actual.transaction.toBytes());
    assert(actual.transaction.hash() === saved.transactionHash, "The committed claim has a different hash.");
    let evidence = saved;
    if (saved.phase === "admin-signed") {
      await signatures(saved, client);
      preserve(txFrom(saved.adminSignedTransactionHex), actual.transaction, 2);
      evidence = { ...saved, phase: "broadcast-attempted", transactionHex: actualHex };
    } else {
      assert(
        actualHex === saved.transactionHex,
        "The actual committed full transaction differs from the saved signed bytes."
      );
    }
    const checked = await signatures(evidence, client);
    const [canonical, tip] = await Promise.all([proofs.parent(saved.transactionHash), read.getTipHeader()]);
    assert(
      ccc.hexFrom(canonical.transaction.toBytes()) === actualHex,
      "Canonical claim witnesses changed during verification."
    );
    const depth = tip.number - canonical.blockNumber + 1n;
    if (depth < 6n)
      return {
        ...identity,
        status: "pending",
        confirmations: depth.toString(),
        message: "Claim is committed. Wait for six confirmations. No more signatures or broadcasts are needed.",
      };
    await Promise.all([...checked.inputs, checked.user, checked.scope.protocolCell].map((c) => proofs.actual(c, false)));
    const currentRead = await readQaFirstSubmissionEligibility({
      client: read,
      targetAddress: saved.targetAddress,
      assertCurrent: guard,
      requireFirstWin: extended,
    });
    assert(
      currentRead.definitionCell.cellOutput.type?.eq(checked.before.cellOutput.type!) &&
        currentRead.eligibility.userTypeHash === saved.userTypeHash,
      "The current registered definition or contributor identity changed."
    );
    if ("telegramProof" in saved) {
      await telegramEvidence(currentRead, guard, saved.telegramProof);
    } else if ("winProof" in saved) {
      await winnerEvidence(currentRead, guard, saved.winProof);
      validateQaFirstWinDefinition(currentRead.scope, currentRead.definitionCell);
    }
    const definitions = AchievementDataVec.decode(currentRead.definitionCell.outputData);
    const records = definitions.find(
      (entry) => entry.achievement_title === badgeTitle
    )?.receiver_user_record_vec;
    assert(
      (extended || currentRead.eligibility.claimed) &&
        records?.some((record) => ccc.hexFrom(record.receiver_user_type_hash) === saved.userTypeHash),
      "The current registered definition does not contain this exact contributor's claimed record."
    );
    const expected = AchievementDataVec.decode(checked.claim.outputData);
    // This exception applies only to the later live state, never to the
    // signed transaction itself. Older receipts may predate the QA publication.
    const titles = [FIRST_SUBMISSION_TITLE, FIRST_QUEST_WIN_TITLE, TELEGRAM_VERIFICATION_TITLE];
    const appended = expected.length < definitions.length && definitions.length <= titles.length &&
      definitions.every((entry, i) => entry.achievement_title === titles[i] && entry.achievement_metadata === "");
    assert(
      (expected.length === definitions.length || appended) &&
        expected.every((entry, i) => {
          const now = definitions[i];
          return (
            now.achievement_title === entry.achievement_title &&
            now.achievement_metadata === entry.achievement_metadata &&
            now.receiver_user_record_vec.length >= entry.receiver_user_record_vec.length &&
            entry.receiver_user_record_vec.every(
              (record, j) =>
                ccc.hexFrom(AchievementDataVec.encode([{ ...entry, receiver_user_record_vec: [record] }])) ===
                ccc.hexFrom(
                  AchievementDataVec.encode([{ ...now, receiver_user_record_vec: [now.receiver_user_record_vec[j]] }])
                )
            )
          );
        }),
      "The current definition did not preserve the complete confirmed receiver prefix."
    );
    if (appended) {
      if (definitions.length === 3) validateQaTelegramDefinition(currentRead.scope, currentRead.definitionCell);
      else validateQaFirstWinDefinition(currentRead.scope, currentRead.definitionCell);
    }
    await current(guard);
    return {
      ...identity,
      status: "confirmed",
      confirmations: depth.toString(),
      message: `${badgeTitle} is confirmed for this contributor. Both signatures and the badge record were verified.`,
    };
  }

  return { receiptKey, readReceipt, prepare, signAdmin, signContributor, broadcast, check };
}

export const {
  receiptKey: qaAchievementClaimReceiptKey,
  readReceipt: readQaAchievementClaimReceipt,
  prepare: prepareQaAchievementClaim,
  signAdmin: signQaAchievementClaimAdmin,
  signContributor: signQaAchievementClaimContributor,
  broadcast: broadcastQaAchievementClaim,
  check: checkQaAchievementClaim,
} = claimOperations("submission");

export const {
  receiptKey: qaFirstWinClaimReceiptKey,
  readReceipt: readQaFirstWinClaimReceipt,
  prepare: prepareQaFirstWinClaim,
  signAdmin: signQaFirstWinClaimAdmin,
  signContributor: signQaFirstWinClaimContributor,
  broadcast: broadcastQaFirstWinClaim,
  check: checkQaFirstWinClaim,
} = claimOperations("win");

export const {
  receiptKey: qaTelegramBadgeClaimReceiptKey,
  readReceipt: readQaTelegramBadgeClaimReceipt,
  prepare: prepareQaTelegramBadgeClaim,
  signAdmin: signQaTelegramBadgeClaimAdmin,
  signContributor: signQaTelegramBadgeClaimContributor,
  broadcast: broadcastQaTelegramBadgeClaim,
  check: checkQaTelegramBadgeClaim,
} = claimOperations("telegram");
