import { ccc } from "@ckb-ccc/connector-react";

// CCC KnownScript.NostrLock on CKB Testnet. No Nostr relay is used.
export const NOSTR_EMPTY = ccc.hexFrom(new Uint8Array(572));
export function nostrDeps(): ccc.CellDepLike[] {
  return [{ outPoint: { txHash: "0xa2a434dcdbe280b9ed75bb7d6c7d68186a842456aba0fc506657dc5ed7c01d68", index: 0 }, depType: "code" }];
}
export function isNostr(script: ccc.Script) {
  return script.codeHash === "0x6ae5ee0cb887b2df5a9a18137315b9bdc55be8d52637b2de0624092d5f0c91d5" &&
    script.hashType === "type" && /^0x00[0-9a-f]{40}$/.test(script.args);
}

export async function verifyNostrSignature(tx: ccc.Transaction, inputs: readonly ccc.Cell[], script: ccc.Script, index: number) {
  const copy = ccc.Transaction.fromBytes(tx.toBytes());
  if (!isNostr(script) || index < 0 || inputs.findIndex(c => c.cellOutput.lock.eq(script)) !== index ||
      copy.inputs.length !== inputs.length || !copy.inputs.every((v, i) => v.previousOutput.eq(inputs[i].outPoint)))
    throw new Error("The Nostr group does not match the reviewed Testnet inputs.");
  const witness = ccc.WitnessArgs.fromBytes(copy.witnesses[index]);
  const body = new TextDecoder("utf-8", {fatal:true}).decode(ccc.bytesFrom(witness.lock ?? "0x"));
  const event: Required<ccc.NostrEvent> = JSON.parse(body);
  witness.lock = NOSTR_EMPTY;
  copy.witnesses[index] = ccc.hexFrom(witness.toBytes());
  copy.inputs.forEach((v, i) => {
    v.cellOutput = inputs[i].cellOutput;
    v.outputData = inputs[i].outputData;
  });
  const offline = {getCell: async () => { throw Error("Missing Nostr input."); }} as unknown as ccc.Client;
  const info = await copy.getSignHashInfo(script, offline);
  if (!info || info.position !== index || !event || JSON.stringify(event) !== body ||
      Object.keys(event).sort().join() !== "content,created_at,id,kind,pubkey,sig,tags" ||
      !Number.isSafeInteger(event.created_at) || event.created_at <= 0 ||
      event.kind !== ccc.SignerNostr.CKB_UNLOCK_EVENT_KIND || event.content !== ccc.SignerNostr.CKB_UNLOCK_EVENT_CONTENT ||
      JSON.stringify(event.tags) !== JSON.stringify([[ccc.SignerNostr.CKB_SIG_HASH_ALL_TAG, info.message.slice(2)]]) ||
      !/^[0-9a-f]{64}$/.test(event.pubkey) || !/^[0-9a-f]{128}$/.test(event.sig) ||
      ccc.hashCkb("0x" + event.pubkey).slice(2, 42) !== script.args.slice(4) ||
      ccc.hexFrom(ccc.nostrEventHash(event)).slice(2) !== event.id)
    throw Error("The Nostr event does not match this wallet and reviewed transaction.");
  const address = await new ccc.SignerNostrPublicKeyReadonly(offline, "0x" + event.pubkey).getInternalAddress();
  if (!ccc.verifyMessageNostrEvent(body, "0x" + event.sig, address))
    throw Error("Invalid Nostr transaction signature.");
}
