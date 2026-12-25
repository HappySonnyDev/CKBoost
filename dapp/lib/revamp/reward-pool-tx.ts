import { ccc } from "@ckb-ccc/connector-react";
import { decodeClaimablePoolData, encodeClaimablePoolData } from "ckb-claimable-pool-lock";
import { ProtocolData } from "ssri-ckboost/types";
import type { CompletionClaimCodePin } from "./completion-claim-code";
import { verifyQaAchievementClaimSignature } from "./qa-achievements-claim-transactions";
import { isJoyId, joyIdDeps, JOY_ID_EMPTY, verifyJoyIdSignature } from "./qa-joyid";
import { isNostr, nostrDeps, NOSTR_EMPTY, verifyNostrSignature } from "./qa-nostr-wallet";
import { isBtcOrDoge, verifyBtcOrDogeSignature } from "./qa-omni-wallet";
import { isSecp, SECP_EMPTY, verifySecpSignature } from "./qa-secp";
import { QA_UDT_CODE_PIN, QA_UDT_TYPE_SCRIPT } from "./qa-udt-setup";
import { recoveryPoolCodes } from "./reward-pool-deployment";
import { assertRewardQaRuntime, REWARD_QA_PROTOCOL } from "./reward-qa-scope";
import { workflowCheck as check, workflowWalletDeps } from "./reward-workflow-code";
import { workflowRewardActor } from "./reward-workflow-funding";

const FEE = 100_000n; // shannons, same fixed fee as completion claims
const OMNI_EMPTY = ccc.hexFrom(new Uint8Array(85));
const point = (p: ccc.OutPointLike) => ccc.hexFrom(ccc.OutPoint.from(p).toBytes());

function recyclerWallet(actor: ccc.Script) {
  if (isJoyId(actor)) return { empty: JOY_ID_EMPTY, deps: joyIdDeps(), verify: verifyJoyIdSignature };
  if (isSecp(actor)) return { empty: SECP_EMPTY, deps: workflowWalletDeps().slice(0, 1), verify: verifySecpSignature };
  if (isNostr(actor)) return { empty: NOSTR_EMPTY, deps: nostrDeps(), verify: verifyNostrSignature };
  if (isBtcOrDoge(actor)) return { empty: OMNI_EMPTY, deps: workflowWalletDeps(), verify: verifyBtcOrDogeSignature };
  workflowRewardActor(ccc.hexFrom(actor.toBytes()));
  return { empty: OMNI_EMPTY, deps: workflowWalletDeps(), verify: verifyQaAchievementClaimSignature };
}

function pin(code: { transactionHash: string; index: string; typeHash: string; dataHash: string; contractSize: number }): CompletionClaimCodePin {
  return {
    outPoint: { txHash: code.transactionHash as ccc.Hex, index: code.index },
    typeHash: code.typeHash,
    dataHash: code.dataHash,
    byteLength: code.contractSize,
  };
}

/** The recycler is fixed in the pool lock. Neither a platform role nor a
 * campaign role can substitute a different wallet. Origin and conclusion are
 * checked separately against the independent campaign before each operation. */
export function recoveryBody(protocol: ccc.Cell, pools: readonly ccc.Cell[], funds: ccc.Cell, force: boolean) {
  const runtime = assertRewardQaRuntime();
  const data = ProtocolData.decode(protocol.outputData);
  const pointsCode = runtime.current.testnet.ckboostPointsUdt;
  check(protocol.cellOutput.type?.eq(runtime.protocol.typeScript) && protocol.cellOutput.type.hash() === REWARD_QA_PROTOCOL &&
    protocol.cellOutput.lock.eq(runtime.sources.protocolManifest.protocolLockScript as ccc.ScriptLike) &&
    ccc.hexFrom(ProtocolData.encode(data)) === protocol.outputData &&
    pointsCode?.typeHash === ccc.hexFrom(data.protocol_config.script_code_hashes.ckb_boost_points_udt_type_code_hash),
  "The QA reward protocol or Points deployment changed.");
  const points = ccc.Script.from({ codeHash: pointsCode.typeHash, hashType: "type", args: REWARD_QA_PROTOCOL });
  const actor = funds.cellOutput.lock;
  const wallet = recyclerWallet(actor);
  const plainMinimum = ccc.CellOutput.from({ lock: actor }, "0x").capacity;
  check(!funds.cellOutput.type && funds.outputData === "0x" && funds.cellOutput.capacity >= plainMinimum,
    "Recovery requires one live empty CKB cell from the recycler wallet.");
  check(pools.length > 0 && pools.length <= 16 && (!force || pools.length === 1),
    "Recover up to 16 fully claimed pools, or force recycle one pool at a time.");
  const inputs = [...pools, funds];
  check(new Set(inputs.map(c => point(c.outPoint))).size === inputs.length, "Duplicate recovery inputs.");
  const codes = recoveryPoolCodes();
  const codePins = new Map<string, CompletionClaimCodePin>();
  let released = 0n;
  let tokenStorage = 0n;
  const outputs: ccc.CellOutput[] = [];
  const outputsData: ccc.Hex[] = [];
  const amounts = pools.map(pool => {
    const { capacity, type, lock } = pool.cellOutput;
    const poolCode = codes.find(code => code.typeHash === lock.codeHash);
    check(poolCode && lock.hashType === "type" && lock.args === actor.hash(),
      "Only the wallet recorded in this reward pool can recover it.");
    codePins.set(poolCode.typeHash, pin(poolCode));
    if (type?.eq(points)) codePins.set(points.codeHash, pin(pointsCode));
    else if (type?.eq(QA_UDT_TYPE_SCRIPT)) codePins.set(type.codeHash, QA_UDT_CODE_PIN);
    else check(!type, "Unknown reward pool asset. Nothing was recycled.");
    check(pool.outputData.length <= 128_002, "This pool exceeds the QA review limit.");
    const decoded = decodeClaimablePoolData(pool.outputData);
    check(encodeClaimablePoolData(decoded) === pool.outputData, "The reward pool balance or entries changed.");
    const remaining = decoded.remainingAmount;
    check(force === (remaining > 0n), "Only fully claimed pools can be recovered without a separate force recycle confirmation.");
    const storage = capacity - (type ? 0n : remaining);
    check(storage >= ccc.CellOutput.from({ lock, type }, pool.outputData).capacity,
      "The pool does not cover its storage and remaining rewards.");
    released += capacity;
    // Return only the token amount in a standard spendable UDT cell. Retaining
    // the pool's claim list would lock excess capacity and confuse wallets.
    if (type && remaining > 0n) {
      const amountData = ccc.hexFrom(ccc.numToBytes(remaining, 16));
      const output = ccc.CellOutput.from({ lock: actor, type }, amountData);
      outputs.push(output);
      outputsData.push(amountData);
      tokenStorage += output.capacity;
    }
    return { remaining, storage, asset: !type ? "ckb" : type.eq(points) ? "points" : "qaudt" };
  });
  const change = funds.cellOutput.capacity + released - tokenStorage - FEE;
  check(change >= plainMinimum && change < (1n << 64n) && change > funds.cellOutput.capacity,
    "This transaction cannot return spendable CKB to the recycler.");
  outputs.push(ccc.CellOutput.from({ lock: actor, capacity: change }));
  outputsData.push("0x");
  const pins = [...codePins.values()];
  const deps: ccc.CellDepLike[] = [...pins.map(p => ({ outPoint: p.outPoint, depType: "code" as const })),
    { outPoint: protocol.outPoint, depType: "code" }, ...wallet.deps];
  const references = [...deps.map(d => point(d.outPoint)), ...inputs.map(c => point(c.outPoint))];
  check(new Set(references).size === references.length, "Conflicting recovery input or dependency.");
  const tx = ccc.Transaction.from({
    inputs: inputs.map(c => ({ previousOutput: c.outPoint, since: 0 })),
    outputs, outputsData, cellDeps: deps,
    witnesses: [...pools.map(() => "0x" as const), ccc.hexFrom(ccc.WitnessArgs.from({ lock: wallet.empty }).toBytes())],
  });
  check(inputs.reduce((total, c) => total + c.cellOutput.capacity, 0n) - tx.getOutputsCapacity() === FEE,
    "The reviewed recovery fee changed.");
  return { tx, inputs, actor, pins, amounts, released, tokenStorage, fee: FEE, wallet, walletIndex: pools.length };
}

export function matchRecoveryBody(body: ReturnType<typeof recoveryBody>, hex: ccc.Hex, hash: ccc.Hex, signed: boolean) {
  const tx = ccc.Transaction.fromBytes(hex);
  check(tx.hash() === hash && ccc.hexFrom(tx.toBytes()) === hex &&
    ccc.hexFrom(tx.rawToBytes()) === ccc.hexFrom(body.tx.rawToBytes()) &&
    tx.witnesses.length === body.tx.witnesses.length && tx.witnesses.every((w, index) =>
      (signed && index === body.walletIndex) || w === body.tx.witnesses[index]),
    "Recovery inputs, outputs, dependencies or witnesses changed. Review again.");
  if (signed) {
    const raw = tx.witnesses[body.walletIndex];
    const witness = ccc.WitnessArgs.fromBytes(raw);
    check(witness.lock && witness.lock !== body.wallet.empty && witness.lock.length <= body.wallet.empty.length &&
      raw === ccc.hexFrom(ccc.WitnessArgs.from({ lock: witness.lock }).toBytes()),
      "An exact recycler wallet signature is required.");
  }
  return tx;
}
