/** @jest-environment node */
import {ccc} from "@ckb-ccc/connector-react";
import {Wallet} from "ethers";
import {verifyQaAchievementClaimSignature} from "../qa-achievements-claim-transactions";

jest.mock("@ckb-ccc/connector-react", () => ({ccc: jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({getIsolatedRuntime: () => null}));

// Two throwaway keys, no RPC, no wallet provider, no real outpoints or script dependencies.
async function offlineClaim() {
  const wallets = [Wallet.createRandom(), Wallet.createRandom()];
  const cells = wallets.map((wallet, index) => ccc.Cell.from({
    outPoint: {txHash: ccc.hashCkb(ccc.bytesFrom("CKBoost offline fixture", "utf8")), index},
    cellOutput: {
      capacity: 20000000000n,
      lock: {
        codeHash: "0xf329effd1c475a2978453c8600e1eaf0bc2087ee093c3ee64cc96ec6847752cb",
        hashType: "type", args: "0x12" + wallet.address.slice(2).toLowerCase() + "00",
      },
    },
    outputData: "0x",
  }));
  const tx = ccc.Transaction.from({
    inputs: cells.map(c => ({previousOutput: c.outPoint})),
    outputs: cells.map(c => c.cellOutput),
    outputsData: ["0x", "0x"],
    witnesses: cells.map(() => ccc.WitnessArgs.from({lock: new Uint8Array(85)}).toBytes()),
  });
  tx.outputs[1].capacity -= 1000n;
  const local = {getCell: async (point: ccc.OutPointLike) =>
    cells.find(c => c.outPoint.eq(point))} as ccc.Client;
  for (const [index, wallet] of wallets.entries()) {
    const info = await tx.getSignHashInfo(cells[index].cellOutput.lock, local);
    if (info?.position !== index) throw Error("Unexpected signing group");
    const signature = ccc.bytesFrom(await wallet.signMessage(`CKB transaction: ${info.message}`));
    signature[64] -= 27;
    const lock = new Uint8Array(85);
    const header = new DataView(lock.buffer);
    [85,16,85,85,65].forEach((value,i) => header.setUint32(i * 4, value, true));
    lock.set(signature, 20);
    tx.witnesses[index] = ccc.hexFrom(ccc.WitnessArgs.from({lock}).toBytes());
  }
  const verify = (index: number) => verifyQaAchievementClaimSignature(tx, cells, cells[index].cellOutput.lock, index);
  return {tx, verify};
}

test("offline QA verifies both independent signature groups and rejects a changed output", async () => {
  const {tx, verify} = await offlineClaim();
  await verify(0);
  await verify(1);
  tx.outputs[1].capacity--;
  await expect(verify(0)).rejects.toThrow(/exact frozen body/);
  await expect(verify(1)).rejects.toThrow(/exact frozen body/);
});

test("offline QA rejects a signature copied from a different wallet", async () => {
  const {tx, verify} = await offlineClaim();
  tx.witnesses[1] = tx.witnesses[0];
  await expect(verify(1)).rejects.toThrow(/exact frozen body/);
});
