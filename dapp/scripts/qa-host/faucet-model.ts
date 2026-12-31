import {ccc} from "@ckb-ccc/connector-react";
import {getLeaderboardClaimPin, makeLeaderboardClaimLock, verifyLeaderboardClaimCode} from "@/lib/revamp/leaderboard-claims";
import {makeProfileReadScope} from "@/lib/revamp/profile-model";
import {QA_ACHIEVEMENTS_OWNER} from "@/lib/revamp/qa-achievements-pins";
import {verifyQaAchievementClaimSignature} from "@/lib/revamp/qa-achievements-claim-transactions";
import {qaCompletionTokenDependency} from "@/lib/revamp/qa-completion-token";
import {assertJoyIdOwner, joyIdDeps, JOY_ID_EMPTY, verifyJoyIdSignature} from "@/lib/revamp/qa-joyid";
import {QA_UDT_CODE_PIN, QA_UDT_TYPE_SCRIPT} from "@/lib/revamp/qa-udt-setup";
import {assertRewardQaRuntime, REWARD_QA_PROTOCOL} from "@/lib/revamp/reward-qa-scope";
import {sameWorkflowCell, workflowOperatorLock, workflowWalletDeps} from "@/lib/revamp/reward-workflow-code";

// This one-off grant is independent of leaderboard settlements. No URL, wallet
// role or browser storage entry can supply the recipient, inputs or amount.
export const RECIPIENT_ADDRESS = "ckt1qrfrwcdnvssswdwpn3s9v8fp87emat306ctjwsm3nmlkjg8qyza2cqgqqxduxzjxgccd3f7d6g2ycf270tfcm40j55tv6w9q";
const RECIPIENT_LOCK = "0xff3c067bcbca3fab25a1d046b9ecaee6fa3c12e5a9df7fb134bd71231a7b8e21";
export const AMOUNT = 100n;
export const GRANT_CKB = 269n;
const CKB = 100_000_000n;
const FEE = 5_000n; // shannons, fixed so the grant outpoint is known before signing
const FINALITY = 6;
const tokenData = (amount: bigint) => ccc.hexFrom(ccc.numLeToBytes(amount, 16));
const assetDep: ccc.CellDepLike = {outPoint: QA_UDT_CODE_PIN.outPoint, depType: "code"};
type Action = "fund" | "claim";
export type FaucetStatus = {
  state: "unfunded" | "funding" | "ready" | "claiming" | "claimed";
  hash?: ccc.Hex;
  confirmations?: number;
};
export type FaucetReview = {
  action: Action;
  fee: bigint;
  hash: ccc.Hex;
  changeAmount?: bigint;
  changeCapacity?: bigint;
};

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

export function faucetRole(address: ccc.Address) {
  if (address.prefix !== "ckt") return "other";
  const hash = address.script.hash();
  if (hash === QA_ACHIEVEMENTS_OWNER) return "owner";
  if (hash === RECIPIENT_LOCK) return "recipient";
  return "other";
}

function checkClient(client: ccc.Client) {
  const runtime = assertRewardQaRuntime();
  check(client.addressPrefix === "ckt" && client.url.replace(/\/$/, "") === runtime.rpcUrl.replace(/\/$/, ""),
    "Use the CKBoost QA Testnet connection.");
}

// Both inputs are immutable, already issued QAUDT. The issuer also has mint
// authority, so explicitly conserve every token and return all change to it.
export async function faucetGrant(client: ccc.Client) {
  checkClient(client);
  const recipient = await ccc.Address.fromString(RECIPIENT_ADDRESS, client);
  const owner = workflowOperatorLock();
  check(faucetRole(recipient) === "recipient" && owner.hash() === QA_ACHIEVEMENTS_OWNER, "Invalid QA wallet configuration.");
  const pin = getLeaderboardClaimPin({network: "testnet", protocolHash: REWARD_QA_PROTOCOL});
  check(pin, "The QA claim contract is unavailable.");
  const id = ccc.hashCkb(ccc.bytesFrom("ckboost/qaudt-faucet/v1/" + RECIPIENT_LOCK, "utf8"));
  const lock = makeLeaderboardClaimLock(pin, id, recipient.script);
  const type = ccc.Script.from(QA_UDT_TYPE_SCRIPT);
  const source = (txHash: ccc.Hex, index: number, amount: bigint, capacity: bigint) => ccc.Cell.from({
    outPoint: {txHash, index}, cellOutput: {capacity: capacity * CKB, lock: owner, type}, outputData: tokenData(amount),
  });
  const inputs = [
    source("0xd17e077b38c14cc1ef0cae126dcfdd499311da94a7cf4c3fbe02806fdc06787a", 0, 100n, 154n),
    source("0xc02f7b82f71e05872dccc380de069c092486716f36d08896898ddf7215f648f2", 3, 658n, 288n),
  ];
  const changeAmount = inputs.reduce((sum,c) => sum + ccc.numLeFromBytes(c.outputData), 0n) - AMOUNT;
  const changeCapacity = inputs.reduce((sum,c) => sum + c.cellOutput.capacity, 0n) - GRANT_CKB * CKB - FEE;
  const tx = ccc.Transaction.from({
    inputs, cellDeps: [assetDep, ...workflowWalletDeps()],
    outputs: [{lock, type, capacity: GRANT_CKB * CKB}, {lock: owner, type, capacity: changeCapacity}],
    outputsData: [tokenData(AMOUNT), tokenData(changeAmount)],
    witnesses: [ccc.WitnessArgs.from({lock: ccc.hexFrom(new Uint8Array(85))}).toBytes(), "0x"],
  });
  const pool = ccc.Cell.from({outPoint: {txHash: tx.hash(), index: 0}, cellOutput: tx.outputs[0], outputData: tx.outputsData[0]});
  return {pin, recipient: recipient.script, inputs, tx, pool, changeAmount, changeCapacity};
}
type Grant = Awaited<ReturnType<typeof faucetGrant>>;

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

async function verifyInput(client: ccc.Client, cell: ccc.Cell) {
  const [live, parent] = await Promise.all([
    client.getCellLiveNoCache(cell.outPoint, true, true), lookup(client, cell.outPoint.txHash),
  ]);
  const index = Number(cell.outPoint.index);
  check(sameWorkflowCell(live, cell) && parent && parent.confirmations >= FINALITY &&
    parent.tx.outputs[index]?.eq(cell.cellOutput) && parent.tx.outputsData[index] === cell.outputData,
    "An input is spent, changed or awaiting confirmations. Refresh to check the original grant.");
}

// A locally saved hash is only a lookup hint. Recovery on another device uses
// the indexed spend of the exact grant, never a balance or arbitrary receipt.
const hintKey = (fundingHash: ccc.Hex) => "ckboost:qaudt-faucet:" + fundingHash;
async function claimStatus(client: ccc.Client, grant: Grant, hash: ccc.Hex): Promise<FaucetStatus | null> {
  const result = await lookup(client, hash);
  if (!result || !result.tx.inputs.some(i => i.previousOutput.eq(grant.pool.outPoint))) return null;
  const total = result.tx.outputs.reduce((sum, output, i) => {
    check(output.lock.eq(grant.recipient) && (!output.type || output.type.eq(QA_UDT_TYPE_SCRIPT)), "Unexpected claim output.");
    return output.type ? sum + ccc.numLeFromBytes(result.tx.outputsData[i]) : sum;
  }, 0n);
  check(total === AMOUNT && result.tx.getOutputsCapacity() >= grant.pool.cellOutput.capacity, "Unexpected claim payout.");
  return {state: result.confirmations >= FINALITY ? "claimed" : "claiming", hash, confirmations: result.confirmations};
}

export async function readFaucet(client: ccc.Client): Promise<FaucetStatus> {
  const grant = await faucetGrant(client);
  const hash = grant.tx.hash();
  const result = await lookup(client, hash);
  if (!result) {
    const inputs = await Promise.all(grant.inputs.map(c => client.getCellLiveNoCache(c.outPoint, true, true)));
    check(inputs.every((c,i) => sameWorkflowCell(c, grant.inputs[i])), "Funding inputs are unavailable. Refresh to check the grant.");
    return {state: "unfunded"};
  }
  if (result.confirmations < FINALITY) return {state: "funding", hash, confirmations: result.confirmations};
  const saved = localStorage.getItem(hintKey(hash));
  if (saved && /^0x[0-9a-f]{64}$/.test(saved)) {
    const status = await claimStatus(client, grant, saved as ccc.Hex);
    if (status) return status;
  }
  const live = await client.getCellLiveNoCache(grant.pool.outPoint, true, true);
  if (live) {
    check(sameWorkflowCell(live, grant.pool), "The grant differs from its funding transaction.");
    return {state: "ready", hash, confirmations: result.confirmations};
  }
  const {transactions} = await client.findTransactionsPaged({
    script: grant.pool.cellOutput.lock, scriptType: "lock", scriptSearchMode: "exact", groupByTransaction: false,
  }, "desc", 20);
  for (const row of transactions.filter(t => t.isInput)) {
    const status = await claimStatus(client, grant, row.txHash);
    if (status) return status;
  }
  return {state: "claiming"};
}

async function buildClaim(client: ccc.Client, grant: Grant) {
  const lock = grant.recipient;
  const minimum = ccc.CellOutput.from({lock}, "0x").capacity;
  const {cells} = await client.findCellsPagedNoCache({
    script: lock, scriptType: "lock", scriptSearchMode: "exact", withData: true,
    filter: {outputDataLenRange: [0, 1], scriptLenRange: [0, 1]},
  }, "asc", 64);
  const funds = cells.filter(c => !c.cellOutput.type && c.cellOutput.lock.eq(lock) &&
    c.outputData === "0x" && c.cellOutput.capacity >= minimum + FEE)
    .sort((a,b) => Number(a.cellOutput.capacity - b.cellOutput.capacity))[0];
  check(funds, "This wallet needs a plain Testnet CKB cell to pay the transaction fee.");
  const inputs = [funds, grant.pool];
  const tx = ccc.Transaction.from({
    inputs, cellDeps: [assetDep, {outPoint: grant.pin.outPoint, depType: "code"}, ...joyIdDeps()],
    outputs: [{lock, type: QA_UDT_TYPE_SCRIPT, capacity: grant.pool.cellOutput.capacity},
      {lock, capacity: funds.cellOutput.capacity - FEE}],
    outputsData: [grant.pool.outputData, "0x"],
    witnesses: [ccc.WitnessArgs.from({lock: JOY_ID_EMPTY}).toBytes(), "0x"],
  });
  return {inputs, tx};
}

async function verifyPrerequisites(signer: ccc.Signer, protocol: ccc.Cell, action: Action, inputs: ccc.Cell[]) {
  const client = signer.client;
  checkClient(client);
  const address = await signer.getRecommendedAddressObj();
  check(faucetRole(address) === (action === "fund" ? "owner" : "recipient"), "The wallet changed. Reconnect and review again.");
  const scope = makeProfileReadScope(client, protocol, address, "testnet");
  const [dep] = await Promise.all([
    qaCompletionTokenDependency(client, protocol, ccc.Script.from(QA_UDT_TYPE_SCRIPT), {requireAccepted: action === "fund"}),
    verifyLeaderboardClaimCode(scope),
    ...inputs.map(c => verifyInput(client, c)),
  ]);
  check(dep && ccc.OutPoint.from(dep.outPoint).eq(QA_UDT_CODE_PIN.outPoint), "The QAUDT deployment could not be verified.");
}

// Only reviews issued in this tab can be signed. Keep the actual input cells
// out of React state and supply them to JoyID without a network round trip.
const reviews = new WeakMap<FaucetReview, {
  signer: ccc.Signer; protocol: ccc.Cell; tx: ccc.Transaction; inputs: ccc.Cell[]; expires: number;
}>();

export async function prepareFaucet(signer: ccc.Signer, protocol: ccc.Cell): Promise<FaucetReview> {
  const client = signer.client;
  checkClient(client);
  const role = faucetRole(await signer.getRecommendedAddressObj());
  check(role !== "other", "This wallet has no QAUDT allocation.");
  const action = role === "owner" ? "fund" : "claim";
  const status = await readFaucet(client);
  check(status.state === (action === "fund" ? "unfunded" : "ready"), "This grant has changed. Check its current status.");
  const grant = await faucetGrant(client);
  if (action === "claim") await assertJoyIdOwner(signer);
  const {inputs, tx} = action === "fund" ? grant : await buildClaim(client, grant);
  await verifyPrerequisites(signer, protocol, action, inputs);
  const ready = await signer.prepareTransaction(tx.clone());
  check(ready.hash() === tx.hash(), "The wallet dependencies changed. Recheck the QA configuration.");
  const review: FaucetReview = Object.freeze({action, hash: tx.hash(), fee: FEE, ...(action === "fund" ?
    {changeAmount: grant.changeAmount, changeCapacity: grant.changeCapacity} : {})});
  reviews.set(review, {signer, protocol, tx, inputs, expires: Date.now() + 180_000});
  return review;
}

let busy = false;
export async function submitFaucet(
  signer: ccc.Signer, protocol: ccc.Cell, review: FaucetReview, isCurrent: () => boolean,
  onPhase: (phase: "wallet" | "submit") => void,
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
    const address = await signer.getRecommendedAddressObj();
    guard();
    check(address.script.eq(inputs[0].cellOutput.lock), "The signing wallet changed. Review again.");
    onPhase("wallet");
    guard();
    const signed = await signer.signOnlyTransaction(tx.clone());
    guard();
    check(signed.hash() === review.hash && signed.witnesses.length === inputs.length &&
      signed.witnesses.slice(1).every(w => w === "0x"), "The wallet changed the reviewed transaction.");
    onPhase("submit");
    const verify = review.action === "fund" ? verifyQaAchievementClaimSignature : verifyJoyIdSignature;
    await verify(signed, inputs, address.script, 0);
    await verifyPrerequisites(signer, protocol, review.action, inputs);
    await client.estimateCycles(signed);
    check((await signer.getRecommendedAddressObj()).script.eq(address.script), "The signing wallet changed.");
    guard();
    if (review.action === "claim") {
      const key = hintKey(inputs[1].outPoint.txHash);
      localStorage.setItem(key, review.hash);
      check(localStorage.getItem(key) === review.hash, "The claim reference could not be saved.");
    }
    reviews.delete(review);
    const hash = await client.sendTransaction(signed);
    check(hash === review.hash, "Unexpected broadcast response. Check the original transaction.");
    return hash;
  } finally {
    busy = false;
  }
}
