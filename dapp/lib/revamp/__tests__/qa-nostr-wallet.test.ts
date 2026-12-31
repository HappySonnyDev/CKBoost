/** @jest-environment node */
import { randomBytes } from "node:crypto";
import { ccc } from "@ckb-ccc/connector-react";
import { isNostr, NOSTR_EMPTY, nostrDeps, verifyNostrSignature } from "../qa-nostr-wallet";
import { workflowOperatorLock, workflowWalletDeps } from "../reward-workflow-code";

jest.mock("@ckb-ccc/connector-react", () => ({ ccc: jest.requireActual("@ckb-ccc/core") }));
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({ getIsolatedRuntime: () => undefined }));

test.each([true, false])("verifies the CCC Nostr profile event against the exact lock group (update %s)", async update => {
  const client = new ccc.ClientPublicTestnet({url:"http://127.0.0.1:1", fallbacks:[]});
  jest.spyOn(client, "findSingletonCellByType").mockResolvedValue(undefined);
  const wallet = new ccc.SignerNostrPrivateKey(client, randomBytes(32));
  const owner = (await wallet.getRecommendedAddressObj()).script;
  expect(isNostr(owner)).toBe(true);
  expect(isNostr(workflowOperatorLock())).toBe(false);
  const inputs = [owner, workflowOperatorLock(), ...(update ? [owner] : [])].map((lock, index) => ccc.Cell.from({
    outPoint: {txHash:"0x" + "16".repeat(32), index}, cellOutput:{lock, capacity:300_00000000n}, outputData:"0x",
  }));
  const tx = ccc.Transaction.from({
    inputs: inputs.map(c => ({previousOutput:c.outPoint, cellOutput:c.cellOutput, outputData:c.outputData})),
    outputs:[{lock:owner, capacity:299_00000000n}], outputsData:["0x"],
    cellDeps: [...workflowWalletDeps(), ...nostrDeps()],
    witnesses:[ccc.hexFrom(ccc.WitnessArgs.from({lock:NOSTR_EMPTY, outputType:"0x0102"}).toBytes()), "0xab", ...(update ? ["0x"] : [])],
  });
  const frozen = ccc.hexFrom(tx.toBytes());
  const prepared = await wallet.prepareTransaction(tx);
  expect(ccc.hexFrom(prepared.toBytes())).toBe(frozen);
  const signed = await wallet.signOnlyTransaction(prepared);
  const witness = ccc.WitnessArgs.fromBytes(signed.witnesses[0]);
  expect(witness.lock!.length).toBeLessThanOrEqual(NOSTR_EMPTY.length);
  const original = ccc.hexFrom(signed.toBytes());
  await expect(verifyNostrSignature(signed, inputs, owner, 0)).resolves.toBeUndefined();
  expect(ccc.hexFrom(signed.toBytes())).toBe(original);
  const modified = signed.clone();
  modified.outputs[0].capacity++;
  await expect(verifyNostrSignature(modified, inputs, owner, 0)).rejects.toThrow();
  await expect(verifyNostrSignature(signed, inputs, owner, 1)).rejects.toThrow();
  const event = JSON.parse(new TextDecoder().decode(ccc.bytesFrom(witness.lock!)));
  event.sig = "00".repeat(64);
  witness.lock = ccc.hexFrom(ccc.bytesFrom(JSON.stringify(event), "utf8"));
  signed.witnesses[0] = ccc.hexFrom(witness.toBytes());
  await expect(verifyNostrSignature(signed, inputs, owner, 0)).rejects.toThrow(/Invalid Nostr/);
});
