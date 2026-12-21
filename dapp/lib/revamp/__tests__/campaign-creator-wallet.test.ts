/** @jest-environment node */
import {ccc} from "@ckb-ccc/connector-react";
import {resolvePublicWallet} from "../public-wallet";

jest.mock("@ckb-ccc/connector-react", () => ({
  ccc: {Address: {fromScript: (script: {address: string}) => script.address}},
}));

const hash = ("0x" + "ab".repeat(32)) as ccc.Hex;
const other = {hash: () => "0x00", address: "other"};
const creator = {hash: () => hash, address: "creator"};

function walletFrom(outputs: {lock: typeof other}[]) {
  const client = {getTransaction: async () => ({transaction: {outputs}})} as unknown as ccc.Client;
  return resolvePublicWallet({client}, hash, undefined, "0x01");
}

it("uses the matching creator output even when another wallet appears first", async () => {
  await expect(walletFrom([{lock: other}, {lock: creator}])).resolves.toMatchObject({
    lockHash: hash, address: "creator", lock: creator,
  });
});

it("falls back to the resolver when no wallet script matches", async () => {
  const original = global.fetch;
  const request = jest.fn().mockResolvedValue({ok: false});
  global.fetch = request;
  try {
    await expect(walletFrom([{lock: other}])).rejects.toThrow("could not be resolved");
    expect(request).toHaveBeenCalledWith("/api/resolve-lock-script?hash=" + hash, expect.anything());
  } finally {
    global.fetch = original;
  }
});
