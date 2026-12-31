/** @jest-environment node */
import { createHash, generateKeyPairSync, sign, webcrypto } from "node:crypto";
import { ccc } from "@ckb-ccc/connector-react";
import { assertJoyIdOwner, isJoyId, joyIdDeps, JOY_ID_EMPTY, verifyJoyIdSignature } from "../qa-joyid";

jest.mock("@ckb-ccc/connector-react", () => ({ ccc: jest.requireActual("@ckb-ccc/core") }));
if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, "crypto", { value: webcrypto });

const rp = "testnet.joyid.dev";
const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const { x, y } = publicKey.export({ format: "jwk" });
const pub = Buffer.concat([Buffer.from(x!, "base64url"), Buffer.from(y!, "base64url")]);
const owner = ccc.Script.from({
  codeHash: "0xd23761b364210735c19c60561d213fb3beae2fd6172743719eff6920e020baac",
  hashType: "type",
  args: `0x0001${ccc.hashCkb(pub).slice(2, 42)}`,
});
const admin = ccc.Script.from({ ...owner, args: "0x12" + "00".repeat(21) });
const signer = (keyType = "main_key", key = pub.toString("hex")) => ({
  client: { addressPrefix: "ckt" },
  signType: ccc.SignerSignType.JoyId,
  getRecommendedAddressObj: async () => ({ script: owner }),
  getIdentity: async () => JSON.stringify({ keyType, publicKey: key }),
}) as unknown as ccc.Signer;

async function fixture(origin = `https://${rp}`, rpId = rp, flags = 5) {
  const inputs = [owner, admin, owner].map((lock, index) => ccc.Cell.from({
    outPoint: { txHash: "0x" + "11".repeat(32), index },
    cellOutput: { capacity: 100_00000000n, lock },
    outputData: "0x",
  }));
  const witness = ccc.WitnessArgs.from({ outputType: "0xc0ffee", lock: ccc.hexFrom(new Uint8Array(129)) });
  const tx = ccc.Transaction.from({
    inputs: inputs.map(c => ({ previousOutput: c.outPoint, cellOutput: c.cellOutput, outputData: c.outputData })),
    outputs: [{ capacity: 299_00000000n, lock: owner }],
    outputsData: ["0x"],
    cellDeps: joyIdDeps(),
    witnesses: [ccc.hexFrom(witness.toBytes()), "0x0123", "0x", "0x1234"],
  });
  // Use CCC's own group calculation and Node's independent P1363 signer.
  const digest = await tx.getSignHashInfo(owner, {} as ccc.Client);
  const challenge = Buffer.from(digest!.message.slice(2)).toString("base64url");
  const client = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge, origin, crossOrigin: false }));
  const auth = Buffer.concat([createHash("sha256").update(rpId).digest(), Buffer.from([flags, 0, 0, 0, 1])]);
  const payload = Buffer.concat([auth, createHash("sha256").update(client).digest()]);
  const signature = sign("sha256", payload, { key: privateKey, dsaEncoding: "ieee-p1363" });
  witness.lock = ccc.hexFrom(Buffer.concat([Buffer.from([1]), pub, signature, auth, client]));
  tx.setWitnessArgsAt(0, witness);
  return { tx, inputs, witness };
}

test("accepts only the JoyID Testnet P-256 owner and reserves CCC's fee placeholder", async () => {
  expect(isJoyId(owner)).toBe(true);
  expect(isJoyId(ccc.Script.from({ ...owner, hashType: "data" }))).toBe(false);
  expect(isJoyId(ccc.Script.from({ ...owner, codeHash: "0xd00c84f0ec8fd441c38bc3f87a371f547190f2fcff88e642bc5bf54b9e318323" }))).toBe(false);
  expect(isJoyId(admin)).toBe(false);
  expect(JOY_ID_EMPTY).toBe("0x" + "00".repeat(1000));
  await expect(assertJoyIdOwner(signer())).resolves.toBeUndefined();
  await expect(assertJoyIdOwner(signer("sub_key"))).rejects.toThrow(/original JoyID/);
  await expect(assertJoyIdOwner(signer("main_session_key"))).rejects.toThrow(/original JoyID/);
  await expect(assertJoyIdOwner(signer("main_key", "00".repeat(64)))).rejects.toThrow(/owner/);
});

test("verifies the non-contiguous JoyID group before and after the admin signs without mutating witnesses", async () => {
  const { tx, inputs } = await fixture();
  const before = ccc.hexFrom(tx.toBytes());
  await expect(verifyJoyIdSignature(tx, inputs, owner, 0)).resolves.toBeUndefined();
  expect(ccc.hexFrom(tx.toBytes())).toBe(before);
  tx.witnesses[1] = "0xabcd";
  await expect(verifyJoyIdSignature(tx, inputs, owner, 0)).resolves.toBeUndefined();
  await expect(verifyJoyIdSignature(tx, inputs, owner, 2)).rejects.toThrow(/group/);
  await expect(verifyJoyIdSignature(tx, [inputs[2], inputs[1], inputs[0]], owner, 0)).rejects.toThrow(/group/);
  const reused = tx.clone();
  reused.inputs[2] = reused.inputs[0];
  await expect(verifyJoyIdSignature(reused, [inputs[0], inputs[1], inputs[0]], owner, 0)).rejects.toThrow(/group/);
});

test("binds the body, recipe, other member witness and trailing witness", async () => {
  const { tx, inputs } = await fixture();
  const body = tx.clone();
  body.outputs[0].capacity -= 1n;
  const recipe = tx.clone();
  recipe.setWitnessArgsAt(0, { ...tx.getWitnessArgsAt(0)!, outputType: "0xcafe" });
  const group = tx.clone();
  group.witnesses[2] = "0x00";
  const extra = tx.clone();
  extra.witnesses.pop();
  for (const altered of [body, recipe, group, extra]) {
    await expect(verifyJoyIdSignature(altered, inputs, owner, 0)).rejects.toThrow(/challenge/);
  }
});

test("rejects a placeholder, subkey mode, unrelated passkey or invalid signature", async () => {
  const { tx, inputs, witness } = await fixture();
  const original = ccc.bytesFrom(witness.lock!);
  tx.setWitnessArgsAt(0, { ...witness, lock: JOY_ID_EMPTY });
  await expect(verifyJoyIdSignature(tx, inputs, owner, 0)).rejects.toThrow(/main-key/);
  for (const [offset, error] of [[0, /main-key/], [1, /profile owner/], [65, /signature/]] as const) {
    const bytes = Uint8Array.from(original);
    bytes[offset] ^= 3;
    tx.setWitnessArgsAt(0, { ...witness, lock: ccc.hexFrom(bytes) });
    await expect(verifyJoyIdSignature(tx, inputs, owner, 0)).rejects.toThrow(error);
  }
});

test("rejects otherwise valid assertions from a different origin, RP or absent user", async () => {
  for (const { tx, inputs } of await Promise.all([
    fixture("https://app.joy.id"), fixture(undefined, "app.joy.id"), fixture(undefined, rp, 0),
  ])) {
    await expect(verifyJoyIdSignature(tx, inputs, owner, 0)).rejects.toThrow(/Testnet/);
  }
});
