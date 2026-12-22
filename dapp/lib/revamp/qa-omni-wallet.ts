import { ccc } from "@ckb-ccc/connector-react";
import {
  btcEcdsaPublicKeyHash,
  messageHashBtcEcdsa,
  messageHashDogeEcdsa,
  recoverMessageSecp256k1,
  verifyMessageSecp256k1,
} from "@ckb-ccc/core";

const TESTNET_OMNILOCK = "0xf329effd1c475a2978453c8600e1eaf0bc2087ee093c3ee64cc96ec6847752cb";
const EMPTY = ccc.hexFrom(new Uint8Array(85));

export function isBtcOrDoge(script: ccc.Script): boolean {
  return script.codeHash === TESTNET_OMNILOCK && script.hashType === "type" && /^0x0[45][0-9a-f]{40}00$/.test(script.args);
}

/** Verify the first witness of the member's normal BTC/DOGE OmniLock group
 * using the reviewed input snapshots. The QA caller checks the full recipe,
 * authorities and other signing groups separately. */
export async function verifyBtcOrDogeSignature(
  tx: ccc.Transaction,
  inputs: readonly ccc.Cell[],
  script: ccc.Script,
  index: number
): Promise<void> {
  const copy = ccc.Transaction.fromBytes(tx.toBytes());
  const owner = ccc.Script.fromBytes(script.toBytes());
  if (
    !isBtcOrDoge(owner) || !Number.isInteger(index) || index < 0 ||
    inputs.length !== copy.inputs.length || copy.witnesses.length < inputs.length ||
    inputs.findIndex(cell => cell.cellOutput.lock.eq(owner)) !== index ||
    !copy.inputs.every((input, i) => input.previousOutput.eq(inputs[i].outPoint)) ||
    new Set(copy.inputs.map(input => ccc.hexFrom(input.previousOutput.toBytes()))).size !== inputs.length
  ) {
    throw new Error("The OmniLock group does not match the reviewed wallet and inputs.");
  }

  const raw = copy.witnesses[index];
  const witness = ccc.WitnessArgs.fromBytes(raw);
  const lock = ccc.bytesFrom(witness.lock ?? "0x");
  const view = new DataView(lock.buffer, lock.byteOffset, lock.byteLength);
  if (ccc.hexFrom(witness.toBytes()) !== raw || lock.length !== 85 ||
      ![85, 16, 85, 85, 65].every((n, i) => view.getUint32(i * 4, true) === n) ||
      lock[20] < 31 || lock[20] > 34) {
    throw new Error("A complete standard BTC or Dogecoin OmniLock signature is required.");
  }

  witness.lock = EMPTY;
  copy.witnesses[index] = ccc.hexFrom(witness.toBytes());
  copy.inputs.forEach((input, i) => {
    input.cellOutput = inputs[i].cellOutput.clone();
    input.outputData = inputs[i].outputData;
  });
  const offline = { getCell: async () => { throw new Error("Missing reviewed OmniLock input."); } } as unknown as ccc.Client;
  const info = await copy.getSignHashInfo(owner, offline);
  if (info?.position !== index) throw new Error("The OmniLock signing digest is unavailable.");

  // Mirror CCC SignerBtc / SignerDoge message formats. Their compact
  // signatures start with 31 + recovery ID. CCC's secp256k1 helpers take
  // the same signature bytes with the recovery ID at the end.
  const digest = owner.args.startsWith("0x04")
    ? messageHashBtcEcdsa(`CKB (Bitcoin Layer) transaction: ${info.message}`)
    : messageHashDogeEcdsa(info.message.slice(2));
  const signature = ccc.bytesConcat(lock.slice(21), [lock[20] - 31]);
  try {
    const publicKey = recoverMessageSecp256k1(digest, signature);
    if (ccc.hexFrom(btcEcdsaPublicKeyHash(publicKey)).slice(2) === owner.args.slice(4, 44) &&
        verifyMessageSecp256k1(digest, signature, publicKey)) return;
  } catch {
    // A malformed signature is never accepted as a valid handoff.
  }
  throw new Error("The BTC or Dogecoin signature does not authorize the reviewed transaction for this wallet.");
}
