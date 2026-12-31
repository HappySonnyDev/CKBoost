import {ccc} from "@ckb-ccc/connector-react";
import {QA_ACHIEVEMENTS_OWNER} from "@/lib/revamp/qa-achievements-pins";
import {verifyQaAchievementClaimSignature} from "@/lib/revamp/qa-achievements-claim-transactions";
import {qaCompletionTokenDependency} from "@/lib/revamp/qa-completion-token";
import {buildClaim, verifyClaimSignature} from "./faucet-claim";
import {QA_UDT_CODE_PIN, QA_UDT_TYPE_SCRIPT} from "@/lib/revamp/qa-udt-setup";
import {assertRewardQaRuntime} from "@/lib/revamp/reward-qa-scope";
import {sameWorkflowCell, workflowOperatorLock, workflowWalletDeps} from "@/lib/revamp/reward-workflow-code";
import {AMOUNT, BATCH, CELL_CKB, FAUCET_CODE, FEE} from "./faucet-config";

const CKB = 100_000_000n;
const FINALITY = 6;
const MAX_INPUTS = 16;
const tokenData = (amount: bigint) => ccc.hexFrom(ccc.numLeToBytes(amount, 16));
const capacity = CELL_CKB * CKB;
const deposit = BigInt(BATCH) * AMOUNT;
const faucetLock = () => ccc.Script.from({codeHash: FAUCET_CODE.dataHash, hashType:"data2", args:"0x"});

export type Action = "fund" | "claim";
export type FaucetReview = {
  action: Action;
  storage: bigint;
  address: string;
  fee: bigint;
  hash: ccc.Hex;
  changeAmount: bigint;
  changeCapacity: bigint;
};

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

export function faucetRole(address: ccc.Address) {
  return address.prefix === "ckt" && address.script.eq(workflowOperatorLock()) &&
    address.script.hash() === QA_ACHIEVEMENTS_OWNER ? "owner" : "other";
}

function checkClient(client: ccc.Client) {
  const runtime = assertRewardQaRuntime();
  check(client.addressPrefix === "ckt" && client.url.replace(/\/$/, "") === runtime.rpcUrl.replace(/\/$/, ""),
    "Use the CKBoost QA Testnet connection.");
}

async function lookup(client: ccc.Client, hash: ccc.Hex) {
  const result = await client.getTransactionNoCache(hash);
  if (!result) return null;
  check(result.transaction?.hash() === hash, "The Testnet node returned a different transaction.");
  if (result.status === "rejected") throw Error("This transaction was rejected. Check the original transaction before retrying.");
  if (result.status !== "committed") return {tx: result.transaction, confirmations: 0};
  check(result.blockNumber != null && result.blockHash, "Missing transaction block. Refresh to check again.");
  const [header, tip] = await Promise.all([client.getHeaderByNumberNoCache(result.blockNumber), client.getTipHeader()]);
  check(header?.hash === result.blockHash && header.number === result.blockNumber && tip.number >= header.number,
    "The Testnet block could not be verified. Refresh to check again.");
  return {tx: result.transaction, confirmations: Number(tip.number - header.number + 1n)};
}

export async function readConfirmation(client: ccc.Client, hash: ccc.Hex): Promise<number> {
  checkClient(client);
  return (await lookup(client, hash))?.confirmations ?? 0;
}

async function verifyInput(client: ccc.Client, cell: ccc.Cell) {
  const [live, parent] = await Promise.all([
    client.getCellLiveNoCache(cell.outPoint, true, true), lookup(client, cell.outPoint.txHash),
  ]);
  const index = Number(cell.outPoint.index);
  check(sameWorkflowCell(live, cell) && parent && parent.confirmations >= FINALITY &&
    parent.tx.outputs[index]?.eq(cell.cellOutput) && parent.tx.outputsData[index] === cell.outputData,
    "An input is spent, changed or awaiting confirmations. Refresh the faucet and review again.");
}

async function verifyCode(client: ccc.Client) {
  const code = await client.getCellLiveNoCache(FAUCET_CODE.outPoint, true, true);
  check(code && code.outPoint.eq(FAUCET_CODE.outPoint) && !code.cellOutput.type &&
    ccc.bytesFrom(code.outputData).length === Number(FAUCET_CODE.bytes) &&
    ccc.hashCkb(code.outputData) === FAUCET_CODE.dataHash, "Could not verify the QA faucet contract.");
  await verifyInput(client, code);
}

// No registry or reward-pool state. Only count live, fixed-size allocations
// at the reviewed data2 lock. A malformed third-party deposit is not stock.
export async function readFaucet(client: ccc.Client) {
  checkClient(client);
  const lock = faucetLock();
  const {cells} = await client.findCellsPagedNoCache({
    script:lock, scriptType:"lock", scriptSearchMode:"exact", withData:true,
    filter:{script:QA_UDT_TYPE_SCRIPT, outputCapacityRange:[capacity, capacity+1n], outputDataLenRange:[16,17]},
  }, "asc", 64);
  const valid = cells.filter(c => {
    if (!c.cellOutput.lock.eq(lock) || !c.cellOutput.type?.eq(QA_UDT_TYPE_SCRIPT) ||
      c.cellOutput.capacity !== capacity || ccc.bytesFrom(c.outputData).length !== 16) return false;
    const value = ccc.numLeFromBytes(c.outputData);
    return value > 0n && value <= deposit && value % AMOUNT === 0n;
  });
  const available = valid.reduce((n,c) => n + ccc.numLeFromBytes(c.outputData), 0n);
  const pool = valid[0] as ccc.Cell | undefined;
  const confirmations = pool ? await readConfirmation(client,pool.outPoint.txHash) : 0;
  return {available,pool,confirmations};
}

// The issuer can mint QAUDT. Select only existing, exact 16-byte QAUDT cells
// and preserve every remaining token. Additional capacity may come only from
// empty plain cells belonging to that same wallet.
async function buildDeposit(client: ccc.Client) {
  const destination = ccc.Address.fromScript(faucetLock(), client);
  const owner = workflowOperatorLock();
  check(owner.hash() === QA_ACHIEVEMENTS_OWNER, "Incorrect Testnet deposit owner.");
  const type = ccc.Script.from(QA_UDT_TYPE_SCRIPT);
  const total = capacity + FEE;
  const minimumToken = ccc.CellOutput.from({lock: owner, type}, tokenData(1n)).capacity;
  const minimumPlain = ccc.CellOutput.from({lock: owner}, "0x").capacity;
  const inputs: ccc.Cell[] = [];
  let changeAmount = -deposit;
  let changeCapacity = -total;

  function enough() {
    if (changeAmount < 0n) return false;
    if (changeAmount === 0n) return changeCapacity === 0n || changeCapacity >= minimumPlain;
    return changeCapacity >= minimumToken;
  }
  async function collect(tokens: boolean) {
    const {cells} = await client.findCellsPagedNoCache({
      script: owner, scriptType: "lock", scriptSearchMode: "exact", withData: true,
      filter: tokens ? {script: type, outputDataLenRange: [16,17]} : {scriptLenRange: [0,1], outputDataLenRange: [0,1]},
    }, "asc", 64);
    // Prefer larger capacity cells so a batch can fit the fixed fee budget.
    for (const cell of [...cells].sort((a,b) => Number(b.cellOutput.capacity - a.cellOutput.capacity))) {
      if (!cell.cellOutput.lock.eq(owner)) continue;
      if (tokens) {
        if (!cell.cellOutput.type?.eq(type) || ccc.bytesFrom(cell.outputData).length !== 16) continue;
        changeAmount += ccc.numLeFromBytes(cell.outputData);
      } else if (cell.cellOutput.type || cell.outputData !== "0x") continue;
      check(!inputs.some(c => c.outPoint.eq(cell.outPoint)), "The Testnet indexer repeated a deposit input.");
      check(inputs.length < MAX_INPUTS, "Too many small cells for one deposit. Consolidate the QA wallet first.");
      inputs.push(cell);
      changeCapacity += cell.cellOutput.capacity;
      if (enough()) break;
    }
  }
  await collect(true);
  check(changeAmount >= 0n, "Insufficient existing QAUDT for this deposit.");
  if (!enough()) await collect(false);
  check(enough(), "Insufficient tCKB for token storage, change and the network fee.");

  // One reusable cell carries the entire batch. The last claim returns its capacity to Account 1.
  const tx = ccc.Transaction.from({
    inputs, cellDeps: [{outPoint: QA_UDT_CODE_PIN.outPoint, depType: "code"}, ...workflowWalletDeps()],
    outputs: [{lock: destination.script, type, capacity}],
    outputsData: [tokenData(deposit)],
    witnesses: inputs.map((_, i) => i === 0 ? ccc.WitnessArgs.from({lock: ccc.hexFrom(new Uint8Array(85))}).toBytes() : "0x"),
  });
  // Free excess capacity for the owner's next transaction.
  if (changeAmount > 0n) {
    const held = changeCapacity >= minimumToken + minimumPlain ? minimumToken : changeCapacity;
    tx.addOutput({lock:owner, type, capacity:held}, tokenData(changeAmount));
    changeCapacity -= held;
  }
  if (changeCapacity > 0n) tx.addOutput({lock:owner, capacity:changeCapacity}, "0x");
  check(FEE >= BigInt(tx.toBytes().length + 4), "The deposit exceeds the fixed network fee budget.");
  return {tx, inputs, changeAmount, changeCapacity, storage:capacity, address:destination.toString()};
}

async function verifyPrerequisites(signer: ccc.Signer, protocol: ccc.Cell, inputs: ccc.Cell[], action: Action) {
  const client = signer.client;
  checkClient(client);
  const address = await signer.getRecommendedAddressObj();
  check(address.prefix === "ckt" && address.script.eq(inputs[0].cellOutput.lock) &&
    (action === "claim" || faucetRole(address) === "owner"), "The wallet changed. Reconnect and review again.");
  const [dep] = await Promise.all([
    qaCompletionTokenDependency(client, protocol, ccc.Script.from(QA_UDT_TYPE_SCRIPT), {requireAccepted: action === "fund"}),
    verifyCode(client),
    ...inputs.map(c => verifyInput(client, c)),
  ]);
  check(dep?.depType === "code" && ccc.OutPoint.from(dep.outPoint).eq(QA_UDT_CODE_PIN.outPoint),
    "The QAUDT deployment could not be verified.");
}

// Only reviews issued in this tab can be signed. Keep the actual input cells
// out of React state, frozen to the selected wallet and Testnet protocol.
const reviews = new WeakMap<FaucetReview, {
  wallet: ccc.Address; signer: ccc.Signer; protocol: ccc.Cell; tx: ccc.Transaction; inputs: ccc.Cell[]; expires: number;
}>();

export async function prepareFaucet(signer: ccc.Signer, protocol: ccc.Cell, action: Action = "fund"): Promise<FaucetReview> {
  const client = signer.client;
  checkClient(client);
  const wallet = await signer.getRecommendedAddressObj();
  check(wallet.prefix === "ckt", "Connect a Testnet wallet.");
  if (action === "fund") check(faucetRole(wallet) === "owner", "Use Account 1 to fund this faucet.");
  const {pool} = await readFaucet(client);
  const build = async () => {
    if (action === "fund") {
      check(!pool, "The faucet is already funded. Refresh its balance.");
      return buildDeposit(client);
    }
    check(pool, "The faucet is empty. Check again after the next deposit.");
    const claim = await buildClaim(signer, pool);
    return {...claim, address:wallet.toString(), changeAmount:0n};
  };
  const {tx, inputs, changeAmount, changeCapacity, storage, address} = await build();
  check(inputs[0].cellOutput.lock.eq(wallet.script), "Wallet changed during review.");
  await verifyPrerequisites(signer, protocol, inputs, action);
  const ready = await signer.prepareTransaction(tx.clone());
  check(ready.hash() === tx.hash(), "The wallet dependencies changed. Recheck the QA configuration.");
  const review = Object.freeze({action, address, storage, hash: tx.hash(), fee: FEE, changeAmount, changeCapacity});
  reviews.set(review, {wallet, signer, protocol, tx, inputs, expires: Date.now() + 180_000});
  return review;
}

let busy = false;
export async function submitFaucet(
  signer: ccc.Signer, protocol: ccc.Cell, review: FaucetReview, isCurrent: () => boolean,
  onPhase: (phase: "wallet" | "submit") => void, onBroadcast?: (hash: ccc.Hex) => void,
): Promise<ccc.Hex> {
  const record = reviews.get(review);
  check(!busy && record && record.signer === signer && sameWorkflowCell(protocol, record.protocol) && Date.now() < record.expires,
    "This review expired or the wallet changed. Review the transaction again.");
  const {tx, inputs} = record;
  const client = signer.client;
  const guard = () => {
    checkClient(client);
    check(client === signer.client && isCurrent(), "The wallet or page changed. Check the transaction status.");
  };
  guard();
  busy = true;
  try {
    // JoyID must open from the click itself. Wallet replacement invalidates
    // the session synchronously, and verification checks the signing account.
    const address = record.wallet;
    guard();
    check(address.prefix === "ckt" && address.script.eq(inputs[0].cellOutput.lock), "The signing wallet changed. Review again.");
    onPhase("wallet");
    guard();
    const signed = await signer.signOnlyTransaction(tx.clone());
    guard();
    check(signed.hash() === review.hash && signed.witnesses.length === inputs.length &&
      signed.witnesses.slice(1).every(w => w === "0x"), "The wallet changed the reviewed transaction.");
    onPhase("submit");
    if (review.action === "claim") await verifyClaimSignature(signed, inputs, address);
    else await verifyQaAchievementClaimSignature(signed, inputs, address.script, 0);
    await verifyPrerequisites(signer, protocol, inputs, review.action);
    await client.estimateCycles(signed);
    check((await signer.getRecommendedAddressObj()).script.eq(address.script), "The signing wallet changed.");
    guard();
    reviews.delete(review);
    onBroadcast?.(review.hash);
    guard();
    const hash = await client.sendTransaction(signed);
    check(hash === review.hash, "Unexpected broadcast response. Check the original transaction.");
    return hash;
  } finally {
    busy = false;
  }
}
