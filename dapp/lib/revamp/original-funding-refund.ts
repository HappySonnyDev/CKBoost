import { ccc } from "@ckb-ccc/connector-react";
import audit from "@/config/qa-original-funding-audit.json";
import { QA_UDT_CODE_PIN, QA_UDT_TYPE_SCRIPT } from "./qa-udt-setup";
import { workflowCheck as check, workflowOperatorLock, workflowWalletDeps } from "./reward-workflow-code";
import { REWARD_QA_PROFILE, REWARD_QA_PROTOCOL } from "./reward-qa-scope";

// V1 does not record depositors. These two closed QA snapshots were reconciled
// against the full deposit history. Never infer the funder from ownership alone.
export const ORIGINAL_REFUND_FEE = 100_000n;
export const ORIGINAL_REFUND_TAG = ccc.hexFrom(ccc.bytesFrom("CKBoostQA.reclaim_unused.v1", "utf8"));
export const originalFundingAudit = (id: string) => audit.records.find(row => row.id === id);
export type OriginalAudit = NonNullable<ReturnType<typeof originalFundingAudit>>;
export function auditPoint(text: string) {
  const [txHash, index] = text.split(":");
  return ccc.OutPoint.from({txHash: txHash as ccc.Hex, index});
}
export function auditedFundingInputs(id: string) {
  const row = originalFundingAudit(id), token = ccc.Script.from(QA_UDT_TYPE_SCRIPT);
  check(row && audit.protocol === REWARD_QA_PROTOCOL && audit.profile === REWARD_QA_PROFILE &&
    workflowOperatorLock().hash() === audit.owner && token.hash() === audit.qaudtTypeHash,
    "No verified funding history for this Testnet campaign.");
  const lock = ccc.Script.from({ codeHash: audit.typeHash, hashType: "type", args: row.fullTypeHash });
  check(lock.hash() === row.lockHash, "The original funding lock changed.");
  const inputs = row.funding.map(f => ccc.Cell.from({
    outPoint: auditPoint(f.outpoint),
    cellOutput: {capacity: f.capacity, lock, type: f.units === "0" ? undefined : token},
    outputData: f.units === "0" ? "0x" : ccc.hexFrom(ccc.numLeToBytes(BigInt(f.units),16)),
  }));
  const units = row.funding.reduce((n,f) => n + BigInt(f.units),0n);
  const capacity = inputs.reduce((n,c) => n + c.cellOutput.capacity,0n);
  return { row, inputs, units, capacity, lock };
}

// Rebuild every field from the frozen source rows. Only the owner's plain
// input pays the fee. Neither earned rewards nor the winner pool are inputs.
export function originalRefundBody(id: string, code: ccc.OutPointLike, feeCell: ccc.Cell) {
  const { row, inputs, units, capacity } = auditedFundingInputs(id);
  const owner = workflowOperatorLock(), funds = feeCell.cellOutput;
  check(funds.lock.eq(owner) && !funds.type && feeCell.outputData === "0x" &&
    funds.capacity >= ccc.CellOutput.from({lock:owner},"0x").capacity + ORIGINAL_REFUND_FEE &&
    inputs.every(c => !c.outPoint.eq(feeCell.outPoint)), "Use a separate plain funding-wallet input for the fee.");
  const deps: ccc.CellDepLike[] = [code,auditPoint(audit.protocolOutpoint),auditPoint(row.outpoint),auditPoint(row.pool),
    ...(units ? [QA_UDT_CODE_PIN.outPoint] : [])].map(outPoint => ({outPoint,depType:"code"}));
  const since = 0x4000000000000000n | BigInt(row.endingTime);
  const tx = ccc.Transaction.from({
    inputs: [...inputs.map(c=>({previousOutput:c.outPoint,since})),{previousOutput:feeCell.outPoint,since:0n}],
    cellDeps: [...deps,...workflowWalletDeps()],
    outputs: [
      ...inputs.map(c=>({lock:owner,capacity:c.cellOutput.capacity,type:c.cellOutput.type})),
      {lock:owner,capacity:funds.capacity-ORIGINAL_REFUND_FEE},
    ],
    outputsData: [...inputs.map(c=>c.outputData),"0x"],
    witnesses: [
      ...inputs.map((_,i)=>i ? "0x" as const : ORIGINAL_REFUND_TAG),
      ccc.hexFrom(ccc.WitnessArgs.from({lock:ccc.hexFrom(new Uint8Array(85))}).toBytes()),
    ],
  });
  return {tx,inputs:[...inputs,feeCell],walletIndex:inputs.length,units,capacity};
}

export function matchOriginalRefund(expected: ccc.Transaction, raw: ccc.Hex, signed: boolean) {
  const tx = ccc.Transaction.fromBytes(raw);
  check(ccc.hexFrom(tx.toBytes()) === raw && tx.hash() === expected.hash() &&
    tx.witnesses.length === expected.witnesses.length &&
    expected.witnesses.slice(0,-1).every((w,i) => w === tx.witnesses[i]),
    "The reviewed funding inputs, wallet, fee or refund changed.");
  const index = tx.inputs.length-1, witness = ccc.WitnessArgs.fromBytes(tx.witnesses[index]);
  check(witness.lock && ccc.bytesFrom(witness.lock).length === 85 && witness.inputType == null && witness.outputType == null &&
    ccc.hexFrom(witness.toBytes()) === tx.witnesses[index] &&
    (tx.witnesses[index] !== expected.witnesses[index]) === signed, "Unexpected funding-wallet witness.");
  return tx;
}
