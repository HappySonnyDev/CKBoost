import { ccc } from "@ckb-ccc/connector-react";
import { TESTNET_JOYID_CODE_HASH, TESTNET_JOYID_RAW_LIMIT } from "./testnet-code-deployment";

// CCC reserves 1000 bytes when preparing a JoyID transaction. The passkey
// challenge uses a different, fixed-size placeholder (mode + key + signature).
export const JOY_ID_EMPTY = ccc.hexFrom(new Uint8Array(1000));
const CHALLENGE_LOCK = ccc.hexFrom(new Uint8Array(129));
const TESTNET_RP = "testnet.joyid.dev";

// KnownScript.JoyId, in CCC order, resolved by type ID on both QA Testnet
// endpoints. Freeze these code cells before preview. A subsequent upgrade
// must be reviewed if prepareTransaction resolves different dependencies.
export function joyIdDeps(): ccc.CellDepLike[] {
  return [
    { outPoint: { txHash: "0x862537e61bfb73ce065ec7e7b3a5807d36cf2fdc9d41a215e265ddcfd51fcd8a", index: 0 }, depType: "code" },
    { outPoint: { txHash: "0x05836e21a7f08cc0eb9492ce457f22108ee9a1ce83487a5a44c5fd2c46068c30", index: 2 }, depType: "code" },
    { outPoint: { txHash: "0xf2c9dbfe7438a8c622558da8fa912d36755271ea469d3a25cb8d3373d35c8638", index: 1 }, depType: "code" },
    { outPoint: { txHash: "0x95ecf9b41701b45d431657a67bbfa3f07ef7ceb53bf87097f3674e1a4a19ce62", index: 1 }, depType: "code" },
    { outPoint: { txHash: "0x8b3255491f3c4dcc1cfca33d5c6bcaec5409efe4bbda243900f9580c47e0242e", index: 1 }, depType: "code" },
  ];
}

export function isJoyId(script: ccc.Script): boolean {
  return script.codeHash === TESTNET_JOYID_CODE_HASH && script.hashType === "type" && /^0x0001[0-9a-f]{40}$/.test(script.args);
}

function check(value: unknown, reason: string): asserts value {
  if (!value) throw new Error(reason);
}

function checkKey(script: ccc.Script, publicKey: Uint8Array) {
  check(isJoyId(script) && publicKey.length === 64 && ccc.hashCkb(publicKey).slice(2, 42) === script.args.slice(6),
    "The JoyID passkey does not match the Testnet profile owner.");
}

export async function assertJoyIdOwner(signer: ccc.Signer): Promise<void> {
  check(signer.client.addressPrefix === "ckt" && signer.signType === ccc.SignerSignType.JoyId,
    "Connect your JoyID CKB Testnet wallet.");
  const { script } = await signer.getRecommendedAddressObj();
  const identityJson = await signer.getIdentity();
  let identity: { keyType?: string; publicKey?: string };
  try {
    identity = JSON.parse(identityJson);
  } catch {
    throw new Error("Reconnect your JoyID Testnet wallet to check the profile owner.");
  }
  // CCC needs the first witness's outputType for a subkey CoTA proof.
  // This field already carries the CKBoost profile recipe.
  check(identity?.keyType === "main_key" && typeof identity.publicKey === "string" && /^[0-9a-f]{128}$/i.test(identity.publicKey),
    "Use your original JoyID Testnet passkey to save this profile. Subkeys and session keys cannot sign this update.");
  checkKey(script, ccc.bytesFrom(`0x${identity.publicKey}`));
}

/** Verify the member's group offline against the caller's frozen input cells.
 * The caller separately verifies the admin group and the full recipe/body. */
export async function verifyJoyIdSignature(
  tx: ccc.Transaction,
  inputs: readonly ccc.Cell[],
  script: ccc.Script,
  index: number
): Promise<void> {
  check(isJoyId(script) && tx.rawToBytes().length <= TESTNET_JOYID_RAW_LIMIT &&
    tx.inputs.length === inputs.length && tx.inputs.every((v, i) => v.previousOutput.eq(inputs[i].outPoint)) &&
    new Set(tx.inputs.map(v => ccc.hexFrom(v.previousOutput.toBytes()))).size === inputs.length &&
    index >= 0 && inputs.findIndex(c => c.cellOutput.lock.eq(script)) === index && tx.witnesses[index],
    "The JoyID signature group does not match the reviewed Testnet inputs.");
  const first = ccc.WitnessArgs.fromBytes(tx.witnesses[index]);
  const lock = ccc.bytesFrom(first.lock ?? "0x");
  // JoyID main-key ES256 witness: 01 | X,Y | r,s | authenticatorData | clientDataJSON.
  check(lock[0] === 1 && lock.length > 166 && lock.length <= 1000 && ccc.hexFrom(first.toBytes()) === tx.witnesses[index],
    "A signed JoyID main-key witness is required.");
  const key = lock.slice(1, 65);
  checkKey(script, key);

  // Match @joyid/ckb calculateChallenge, including inputType, outputType,
  // all other witnesses in this group and any witnesses beyond the inputs.
  first.lock = CHALLENGE_LOCK;
  const hasher = new ccc.HasherCkb();
  hasher.update(tx.hash());
  ccc.Transaction.hashWitnessToHasher(ccc.hexFrom(first.toBytes()), hasher);
  for (let i = index + 1; i < tx.witnesses.length; i++) {
    if (i >= inputs.length || inputs[i].cellOutput.lock.eq(script)) {
      ccc.Transaction.hashWitnessToHasher(tx.witnesses[i], hasher);
    }
  }
  const challenge = btoa(hasher.digest().slice(2)).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
  const authData = lock.slice(129, 166);
  const clientData = lock.slice(166);
  let client: { type?: string; challenge?: string; origin?: string; crossOrigin?: boolean };
  try {
    client = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(clientData));
  } catch {
    throw new Error("The JoyID passkey response is malformed.");
  }
  check(client?.type === "webauthn.get" && client.challenge === challenge &&
    client.origin === `https://${TESTNET_RP}` && (client.crossOrigin === undefined || client.crossOrigin === false),
    "The JoyID passkey challenge does not match this Testnet transaction.");

  // The CKB witness contains the compact P1363 signature expected by
  // WebCrypto. JoyID's message-signing helper expects a DER signature.
  const subtle = globalThis.crypto?.subtle;
  check(subtle, "JoyID verification requires HTTPS or localhost.");
  const rpHash = await subtle.digest("SHA-256", new TextEncoder().encode(TESTNET_RP));
  check(ccc.hexFrom(authData.slice(0, 32)) === ccc.hexFrom(new Uint8Array(rpHash)) && (authData[32] & 1) === 1,
    "The passkey did not confirm user presence for JoyID Testnet.");
  const publicKey = await subtle.importKey("raw", new Uint8Array([4, ...key]),
    { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  const clientHash = await subtle.digest("SHA-256", clientData);
  const message = new Uint8Array([...authData, ...new Uint8Array(clientHash)]);
  check(await subtle.verify({ name: "ECDSA", hash: "SHA-256" }, publicKey, lock.slice(65, 129), message),
    "The saved JoyID signature does not authorize this exact transaction.");
}
