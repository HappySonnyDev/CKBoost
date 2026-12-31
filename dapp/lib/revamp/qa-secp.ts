import { ccc } from "@ckb-ccc/connector-react";
import {
  hashCkbShort,
  recoverMessageSecp256k1,
  SECP256K1_SIGNATURE_LENGTH,
  verifyMessageSecp256k1,
} from "@ckb-ccc/core";

// Standard single-signature CKB lock. The caller separately pins Testnet,
// the QA deployment, the exact transaction shape and the profile recipe.
const SECP_CODE_HASH = "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8";
export const SECP_EMPTY = ccc.hexFrom(new Uint8Array(SECP256K1_SIGNATURE_LENGTH));

export function isSecp(script: ccc.Script): boolean {
  return script.codeHash === SECP_CODE_HASH && script.hashType === "type" && /^0x[0-9a-f]{40}$/.test(script.args);
}

/** Verify the member's CKB sighash-all group without asking a wallet or RPC. */
export async function verifySecpSignature(
  tx: ccc.Transaction,
  inputs: readonly ccc.Cell[],
  script: ccc.Script,
  index: number,
): Promise<void> {
  const copy = ccc.Transaction.fromBytes(tx.toBytes());
  const owner = ccc.Script.fromBytes(script.toBytes());
  if (
    !isSecp(owner) || !Number.isInteger(index) || index < 0 ||
    inputs.length !== copy.inputs.length || copy.witnesses.length < inputs.length ||
    inputs.findIndex(cell => cell.cellOutput.lock.eq(owner)) !== index ||
    !copy.inputs.every((input, i) => input.previousOutput.eq(inputs[i].outPoint)) ||
    new Set(copy.inputs.map(input => ccc.hexFrom(input.previousOutput.toBytes()))).size !== inputs.length
  ) {
    throw new Error("The CKB signing group does not match the reviewed wallet and inputs.");
  }
  const raw = copy.witnesses[index];
  const witness = ccc.WitnessArgs.fromBytes(raw);
  const signature = witness.lock;
  if (!signature || signature === SECP_EMPTY || ccc.bytesFrom(signature).length !== SECP256K1_SIGNATURE_LENGTH ||
      ccc.hexFrom(witness.toBytes()) !== raw) {
    throw new Error("A complete CKB single signature is required.");
  }
  // Preserve the recipe and all other witnesses. CCC hashes witnesses from
  // this lock group and any trailing witnesses, excluding the admin group.
  witness.lock = SECP_EMPTY;
  copy.witnesses[index] = ccc.hexFrom(witness.toBytes());
  copy.inputs.forEach((input, i) => {
    input.cellOutput = inputs[i].cellOutput.clone();
    input.outputData = inputs[i].outputData;
  });
  const offline = { getCell: async () => { throw new Error("Missing reviewed CKB input."); } } as unknown as ccc.Client;
  const info = await copy.getSignHashInfo(owner, offline);
  if (!info || info.position !== index) throw new Error("The CKB signing digest is unavailable.");
  try {
    const publicKey = recoverMessageSecp256k1(info.message, signature);
    if (hashCkbShort(publicKey) === owner.args && verifyMessageSecp256k1(info.message, signature, publicKey)) return;
  } catch {
    // Invalid compact signatures and recovery IDs are rejected below.
  }
  throw new Error("The CKB signature does not authorize the reviewed transaction for this wallet.");
}
