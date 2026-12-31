import type {ccc} from "@ckb-ccc/connector-react";

const ids = new WeakMap<object, number>();
let next = 1;
export function walletReadId(value: object) {
  const saved = ids.get(value);
  if (saved) return saved;
  const created = next++;
  ids.set(value, created);
  return created;
}

/** Only for displaying a profile after resolving the wallet address. A
 * protocol outpoint identifies one immutable configuration. Wallet objects
 * and signing data never enter the query key or the cached profile. */
export function walletProfileIdentityKey(
  signer: ccc.Signer, walletClient: ccc.Client, protocolCell: ccc.Cell, lockHash: string,
) {
  return ["revamp-profile", "wallet", walletClient.addressPrefix, protocolCell.cellOutput.type?.hash(),
    lockHash, protocolCell.outPoint.txHash, protocolCell.outPoint.index.toString(),
    walletReadId(walletClient), walletReadId(signer), "identity"] as const;
}
