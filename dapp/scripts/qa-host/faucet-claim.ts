import {ccc} from "@ckb-ccc/connector-react";
import {verifyQaAchievementClaimSignature} from "@/lib/revamp/qa-achievements-claim-transactions";
import {assertJoyIdOwner, isJoyId, joyIdDeps, JOY_ID_EMPTY, verifyJoyIdSignature} from "@/lib/revamp/qa-joyid";
import {isNostr, nostrDeps, NOSTR_EMPTY, verifyNostrSignature} from "@/lib/revamp/qa-nostr-wallet";
import {isBtcOrDoge, verifyBtcOrDogeSignature} from "@/lib/revamp/qa-omni-wallet";
import {isSecp, SECP_EMPTY, verifySecpSignature} from "@/lib/revamp/qa-secp";
import {QA_UDT_CODE_PIN, QA_UDT_TYPE_SCRIPT} from "@/lib/revamp/qa-udt-setup";
import {workflowOperatorLock, workflowWalletDeps} from "@/lib/revamp/reward-workflow-code";
import {AMOUNT, BATCH, CELL_CKB, FAUCET_CODE, FEE} from "./faucet-config";

const OMNI_EMPTY = ccc.hexFrom(new Uint8Array(85));
const tokenData = (amount: bigint) => ccc.hexFrom(ccc.numLeToBytes(amount, 16));

function claimWallet(lock: ccc.Script) {
  if (isJoyId(lock)) return {empty: JOY_ID_EMPTY, deps: joyIdDeps(), verify: verifyJoyIdSignature};
  if (isSecp(lock)) return {empty: SECP_EMPTY, deps: workflowWalletDeps().slice(0, 1), verify: verifySecpSignature};
  if (isNostr(lock)) return {empty: NOSTR_EMPTY, deps: nostrDeps(), verify: verifyNostrSignature};
  if (isBtcOrDoge(lock)) return {empty: OMNI_EMPTY, deps: workflowWalletDeps(), verify: verifyBtcOrDogeSignature};
  if (lock.codeHash === workflowOperatorLock().codeHash && lock.hashType === "type" && /^0x12[0-9a-f]{40}00$/.test(lock.args)) {
    return {empty: OMNI_EMPTY, deps: workflowWalletDeps(), verify: verifyQaAchievementClaimSignature};
  }
  throw Error("Use a standard CKB, JoyID main key, EVM, BTC, Doge or Nostr wallet on Testnet.");
}

// Select only the claimant's plain inputs. The entire faucet capacity stays
// with the contract or returns to the depositor on the final claim.
async function payment(client: ccc.Client, lock: ccc.Script, storage: bigint) {
  const minimum = ccc.CellOutput.from({lock}, "0x").capacity;
  const {cells} = await client.findCellsPagedNoCache({
    script: lock, scriptType: "lock", scriptSearchMode: "exact", withData: true,
    filter: {scriptLenRange: [0, 1], outputDataLenRange: [0, 1]},
  }, "asc", 64);
  const plain = cells.filter(c => c.cellOutput.lock.eq(lock) && !c.cellOutput.type &&
    c.outputData === "0x" && c.cellOutput.capacity >= minimum);
  const cost = storage + FEE;
  // Prefer one small input with valid change before combining smaller cells.
  plain.sort((a,b) => Number(a.cellOutput.capacity - b.cellOutput.capacity));
  const single = plain.find(c => c.cellOutput.capacity === cost || c.cellOutput.capacity >= cost + minimum);
  if (single) return {funds: [single], changeCapacity: single.cellOutput.capacity - cost};

  const funds: ccc.Cell[] = [];
  let changeCapacity = -cost;
  for (const cell of plain.reverse().slice(0, 16)) {
    if (funds.some(c => c.outPoint.eq(cell.outPoint))) throw Error("Duplicate Testnet input. Refresh and retry.");
    funds.push(cell);
    changeCapacity += cell.cellOutput.capacity;
    if (changeCapacity === 0n || changeCapacity >= minimum) return {funds, changeCapacity};
  }
  throw Error(`Insufficient spendable tCKB. Allow ${ccc.fixedPointToString(cost + minimum)} tCKB for token storage, the fee and a valid change output.`);
}

export async function buildClaim(signer: ccc.Signer, pool: ccc.Cell) {
  const client = signer.client;
  const {script: lock, prefix} = await signer.getRecommendedAddressObj();
  if (client.addressPrefix !== "ckt" || prefix !== "ckt") throw Error("Connect a CKB Testnet wallet.");
  const wallet = claimWallet(lock);
  const type = ccc.Script.from(QA_UDT_TYPE_SCRIPT);
  const {capacity, lock: source} = pool.cellOutput;
  const balance = ccc.numLeFromBytes(pool.outputData);
  if (!source.eq({codeHash: FAUCET_CODE.dataHash, hashType: "data2", args: "0x"}) ||
      !pool.cellOutput.type?.eq(type) || capacity !== CELL_CKB * 100_000_000n ||
      ccc.bytesFrom(pool.outputData).length !== 16 || balance < AMOUNT ||
      balance > BigInt(BATCH) * AMOUNT || balance % AMOUNT !== 0n) {
    throw Error("The faucet input does not match the reviewed Testnet grant.");
  }
  if (isJoyId(lock)) await assertJoyIdOwner(signer);
  const payout = ccc.CellOutput.from({lock, type}, tokenData(AMOUNT));
  const {funds, changeCapacity} = await payment(client, lock, payout.capacity);
  const inputs = [...funds, pool];
  const tx = ccc.Transaction.from({
    inputs,
    cellDeps: [
      {outPoint: QA_UDT_CODE_PIN.outPoint, depType: "code"},
      {outPoint: FAUCET_CODE.outPoint, depType: "code"},
      ...wallet.deps,
    ],
    outputs: [payout], outputsData: [tokenData(AMOUNT)],
    witnesses: inputs.map((_, i) => i === 0 ? ccc.WitnessArgs.from({lock: wallet.empty}).toBytes() : "0x"),
  });
  if (changeCapacity > 0n) tx.addOutput({lock, capacity: changeCapacity}, "0x");
  if (balance === AMOUNT) tx.addOutput({lock: workflowOperatorLock(), capacity}, "0x");
  else tx.addOutput(pool.cellOutput.clone(), tokenData(balance - AMOUNT));
  return {inputs, tx, storage: payout.capacity, changeCapacity};
}

export async function verifyClaimSignature(signed: ccc.Transaction, inputs: readonly ccc.Cell[], address: ccc.Address) {
  const first = signed.getWitnessArgsAt(0);
  if (address.prefix !== "ckt" || !first?.lock || first.inputType || first.outputType ||
      signed.witnesses.length !== inputs.length || signed.witnesses.slice(1).some(w => w !== "0x")) {
    throw Error("The faucet requires only the connected Testnet wallet signature.");
  }
  await claimWallet(address.script).verify(signed, inputs, address.script, 0);
}
