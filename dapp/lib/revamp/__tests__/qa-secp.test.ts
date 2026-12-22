/** @jest-environment node */
import { randomBytes } from "node:crypto";
import { ccc } from "@ckb-ccc/connector-react";
import { isSecp, SECP_EMPTY, verifySecpSignature } from "../qa-secp";
import { workflowOperatorLock, workflowWalletDeps } from "../reward-workflow-code";

jest.mock("@ckb-ccc/connector-react", () => ({ ccc: jest.requireActual("@ckb-ccc/core") }));
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({ getIsolatedRuntime: () => undefined }));

const client = new ccc.ClientPublicTestnet({ url: "http://127.0.0.1:1", fallbacks: [] });
const witness = (lock: ccc.Hex, outputType?: ccc.Hex) =>
  ccc.hexFrom(ccc.WitnessArgs.from({ lock, outputType }).toBytes());

async function fixture(update = true) {
  // Offline ephemeral key. The only other group represents the QA administrator.
  const signer = new ccc.SignerCkbPrivateKey(client, randomBytes(32));
  const { script } = await signer.getRecommendedAddressObj();
  const inputs = [script, workflowOperatorLock(), ...(update ? [script] : [])].map((lock, index) =>
    ccc.Cell.from({
      outPoint: { txHash: "0x" + "34".repeat(32), index },
      cellOutput: { capacity: 200_00000000n, lock },
      outputData: "0x",
    }));
  const draft = ccc.Transaction.from({
    cellDeps: workflowWalletDeps(),
    inputs: inputs.map(({ outPoint, cellOutput, outputData }) => ({ previousOutput: outPoint, cellOutput, outputData })),
    outputs: [{ capacity: 190_00000000n, lock: script }],
    outputsData: ["0x"],
    witnesses: [witness(SECP_EMPTY, "0x0102"), witness(ccc.hexFrom(new Uint8Array(85))), ...(update ? ["0x"] : [])],
  });
  const before = ccc.hexFrom(draft.toBytes());
  const ready = await signer.prepareTransaction(draft);
  expect(ccc.hexFrom(ready.toBytes())).toBe(before);
  const tx = await signer.signOnlyTransaction(ready);
  return { tx, inputs, script };
}

test.each([false, true])("verifies the exact CKB member group before and after the admin signs, update=%s", async update => {
  const { tx, inputs, script } = await fixture(update);
  expect(isSecp(script)).toBe(true);
  expect(ccc.bytesFrom(SECP_EMPTY)).toHaveLength(65);
  const original = ccc.hexFrom(tx.toBytes());
  await expect(verifySecpSignature(tx, inputs, script, 0)).resolves.toBeUndefined();
  expect(ccc.hexFrom(tx.toBytes())).toBe(original);
  tx.witnesses[1] = witness(ccc.hexFrom(new Uint8Array(85).fill(1)));
  await expect(verifySecpSignature(tx, inputs, script, 0)).resolves.toBeUndefined();
});

test("rejects foreign code, hash type, account, group position and reordered snapshots", async () => {
  const { tx, inputs, script } = await fixture();
  expect(isSecp(ccc.Script.from({ ...script, hashType: "data" }))).toBe(false);
  expect(isSecp(ccc.Script.from({ ...script, args: script.args + "00" }))).toBe(false);
  expect(isSecp(ccc.Script.from({ ...script, codeHash: workflowOperatorLock().codeHash }))).toBe(false);
  await expect(verifySecpSignature(tx, inputs, script, 2)).rejects.toThrow();
  await expect(verifySecpSignature(tx, [...inputs].reverse(), script, 0)).rejects.toThrow();
  const foreign = ccc.Script.from({ ...script, args: "0x" + "ef".repeat(20) });
  inputs[0].cellOutput.lock = inputs[2].cellOutput.lock = foreign;
  await expect(verifySecpSignature(tx, inputs, foreign, 0)).rejects.toThrow(/does not authorize/);
});

test.each(["body", "recipe", "funds", "extra", "empty", "wrong size", "recovery ID"])("rejects an altered %s", async field => {
  const { tx, inputs, script } = await fixture();
  const lock = ccc.WitnessArgs.fromBytes(tx.witnesses[0]).lock!;
  if (field === "body") tx.outputs[0].capacity--;
  if (field === "recipe") tx.witnesses[0] = witness(lock, "0x0304");
  if (field === "funds") tx.witnesses[2] = "0xaa";
  if (field === "extra") tx.witnesses.push("0xab");
  if (field === "empty") tx.witnesses[0] = witness(SECP_EMPTY, "0x0102");
  if (field === "wrong size") tx.witnesses[0] = witness(ccc.hexFrom(new Uint8Array(85)), "0x0102");
  if (field === "recovery ID") tx.witnesses[0] = witness(ccc.hexFrom(lock.slice(0, -2) + "ff"), "0x0102");
  await expect(verifySecpSignature(tx, inputs, script, 0)).rejects.toThrow();
});
