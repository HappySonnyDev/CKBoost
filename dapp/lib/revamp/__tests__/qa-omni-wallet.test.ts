/** @jest-environment node */
import { randomBytes } from "node:crypto";
import { ccc } from "@ckb-ccc/connector-react";
import { signMessageSecp256k1 } from "@ckb-ccc/core";
import { isBtcOrDoge, verifyBtcOrDogeSignature } from "../qa-omni-wallet";
import { workflowOperatorLock, workflowWalletDeps } from "../reward-workflow-code";

jest.mock("@ckb-ccc/connector-react", () => ({ ccc: jest.requireActual("@ckb-ccc/core") }));
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({ getIsolatedRuntime: () => undefined }));

const empty = ccc.hexFrom(new Uint8Array(85));
const witness = (lock: ccc.Hex, outputType?: ccc.Hex) => ccc.hexFrom(ccc.WitnessArgs.from({ lock, outputType }).toBytes());

async function fixture(kind: "BTC" | "Doge", update = true) {
  const client = new ccc.ClientPublicTestnet({ url: "http://127.0.0.1:1", fallbacks: [] });
  jest.spyOn(client, "findSingletonCellByType").mockResolvedValue(undefined);
  const key = randomBytes(32);
  const doge = new ccc.SignerDogePrivateKey(client, key);
  const pubkey = await doge.getDogePublicKey();
  const btc = new ccc.SignerBtcPublicKeyReadonly(client, ccc.btcP2pkhAddressFromPublicKey(pubkey, 0x6f), pubkey);
  // Keep the real CCC BTC transaction builder. Only the extension's raw
  // message-signing call is replaced by a disposable offline test key.
  btc.signMessageRaw = async message => {
    const sig = ccc.bytesFrom(signMessageSecp256k1(ccc.messageHashBtcEcdsa(message), key));
    return ccc.bytesTo(ccc.bytesConcat([31 + sig[64]], sig.slice(0, 64)), "base64");
  };
  const signer = kind === "BTC" ? btc : doge;
  const { script } = await signer.getRecommendedAddressObj();
  const inputs = [script, workflowOperatorLock(), ...(update ? [script] : [])].map((lock, index) =>
    ccc.Cell.from({
      outPoint: { txHash: "0x" + "56".repeat(32), index },
      cellOutput: { capacity: 200_00000000n, lock },
      outputData: "0x",
    }));
  const draft = ccc.Transaction.from({
    cellDeps: workflowWalletDeps(),
    inputs: inputs.map(({ outPoint, cellOutput, outputData }) => ({ previousOutput: outPoint, cellOutput, outputData })),
    outputs: [{ capacity: 190_00000000n, lock: script }],
    outputsData: ["0x"],
    witnesses: [witness(empty, "0x0102"), witness(empty), ...(update ? ["0x"] : [])],
  });
  const before = ccc.hexFrom(draft.toBytes());
  const prepared = await signer.prepareTransaction(draft);
  expect(ccc.hexFrom(prepared.toBytes())).toBe(before);
  const tx = await signer.signOnlyTransaction(prepared);
  return { tx, inputs, script };
}

describe.each(["BTC", "Doge"] as const)("%s Testnet OmniLock", kind => {
  test.each([false, true])("verifies the exact member group without changing the receipt, update=%s", async update => {
    const { tx, inputs, script } = await fixture(kind, update);
    expect(isBtcOrDoge(script)).toBe(true);
    expect(script.args.startsWith(kind === "BTC" ? "0x04" : "0x05")).toBe(true);
    const before = ccc.hexFrom(tx.toBytes());
    await expect(verifyBtcOrDogeSignature(tx, inputs, script, 0)).resolves.toBeUndefined();
    expect(ccc.hexFrom(tx.toBytes())).toBe(before);
    tx.witnesses[1] = witness(ccc.hexFrom(new Uint8Array(85).fill(1)));
    await expect(verifyBtcOrDogeSignature(tx, inputs, script, 0)).resolves.toBeUndefined();
  });

  test("rejects foreign code, nonstandard modes, mismatched snapshots and other identities", async () => {
    const { tx, inputs, script } = await fixture(kind);
    expect(isBtcOrDoge(workflowOperatorLock())).toBe(false);
    expect(isBtcOrDoge(ccc.Script.from({ ...script, hashType: "data" }))).toBe(false);
    expect(isBtcOrDoge(ccc.Script.from({ ...script, codeHash: "0x" + "cd".repeat(32) }))).toBe(false);
    expect(isBtcOrDoge(ccc.Script.from({ ...script, args: script.args.slice(0, -2) + "01" }))).toBe(false);
    expect(isBtcOrDoge(ccc.Script.from({ ...script, args: script.args + "00" }))).toBe(false);
    await expect(verifyBtcOrDogeSignature(tx, inputs, script, 2)).rejects.toThrow();
    await expect(verifyBtcOrDogeSignature(tx, [...inputs].reverse(), script, 0)).rejects.toThrow();
    for (const args of [
      script.args.slice(0, 4) + "ef".repeat(20) + "00",
      (kind === "BTC" ? "0x05" : "0x04") + script.args.slice(4),
    ]) {
      const foreign = ccc.Script.from({ ...script, args });
      inputs[0].cellOutput.lock = inputs[2].cellOutput.lock = foreign;
      await expect(verifyBtcOrDogeSignature(tx, inputs, foreign, 0)).rejects.toThrow(/does not authorize/);
    }
  });

  test.each(["amount", "recipe", "group", "extra", "empty", "header", "identity", "signature"])("rejects changed %s", async field => {
    const { tx, inputs, script } = await fixture(kind);
    const lock = ccc.bytesFrom(ccc.WitnessArgs.fromBytes(tx.witnesses[0]).lock!);
    if (field === "amount") tx.outputs[0].capacity--;
    if (field === "group") tx.witnesses[2] = "0xaa";
    if (field === "extra") tx.witnesses.push("0xab");
    if (field === "header") lock[4] ^= 1;
    if (field === "identity") lock[20] = 27;
    if (field === "signature") lock[23] ^= 1;
    tx.witnesses[0] = witness(field === "empty" ? empty : ccc.hexFrom(lock), field === "recipe" ? "0xab" : "0x0102");
    await expect(verifyBtcOrDogeSignature(tx, inputs, script, 0)).rejects.toThrow();
  });
});
