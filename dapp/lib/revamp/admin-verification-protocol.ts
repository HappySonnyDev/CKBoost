import {ccc} from "@ckb-ccc/connector-react";
import {logProtocolCheck} from "./admin-protocol-diagnostics";
import {readDiscoveryProtocol} from "./discovery-cells";
import {withProfileDeadline} from "./profile-model";

const endpoints = ["https://testnet.ckbapp.dev/", "https://testnet.ckb.dev/"] as const;
const pinned = new WeakMap<ccc.Client, {endpoint: string; blockNumber: bigint}>();
const fixedClient = (url: string) => new ccc.ClientPublicTestnet({url, fallbacks: [], timeout: 4_000});

/** Pin before reading any state. A concurrent discovery request must never
 * move a verification to another node during preparation or wallet review. */
export async function verificationClient(client: ccc.Client): Promise<ccc.Client> {
  if (pinned.has(client)) return client;
  if (client.addressPrefix !== "ckt") throw new Error("Manual verification requires Testnet.");
  for (const endpoint of endpoints) {
    const reader = fixedClient(endpoint);
    try {
      const header = await withProfileDeadline(() => reader.getTipHeader(), undefined, 5_000);
      if (header?.number == null || header.number < 0n) throw new Error("Invalid Testnet tip.");
      pinned.set(reader, {endpoint, blockNumber: header.number});
      return reader;
    } catch {
      // The tip is only a reachability check and diagnostic height. No
      // protocol, profile or registry evidence has been read from this node.
      logProtocolCheck({flow:"verification", stage:"node-tip", endpoint, result:"unavailable"});
    }
  }
  throw new Error("Neither Testnet node is available for manual verification. Please try again.");
}

export function logVerification(client: ccc.Client, stage: string, result: Parameters<typeof logProtocolCheck>[0]["result"], cell?: ccc.Cell, attempt?: number, reason?: string) {
  const node = pinned.get(client);
  if (node) logProtocolCheck({flow:"verification", ...node, stage, result, protocolTx:cell?.outPoint.txHash, index:cell?.outPoint.index, attempt, reason});
}

export function sameCellVersion(a: ccc.Cell, b: ccc.Cell) {
  return a.outPoint.eq(b.outPoint) && a.cellOutput.eq(b.cellOutput) && a.outputData === b.outputData;
}

export const PROTOCOL_CHANGED = "Protocol permissions changed while preparing this update.";

/** A new indexer row alone cannot authorize recovery. Prove a single forward
 * change of the exact old dependency on the pinned node. A second node may
 * veto this transition, but never supplies any part of the proof or write. */
export async function assertVerificationSuccessor(client: ccc.Client, previous: ccc.Cell, next: ccc.Cell) {
  const node = pinned.get(client);
  const type = previous.cellOutput.type;
  if (!node || previous.outPoint.eq(next.outPoint) || !type || !next.cellOutput.type?.eq(type)) {
    logVerification(client, "protocol-transition", "conflict", next);
    throw new Error(PROTOCOL_CHANGED);
  }
  const peer = endpoints.find(url => url !== node.endpoint)!;
  const [live, parent, other] = await withProfileDeadline(signal => Promise.all([
    client.getCellLiveNoCache(next.outPoint, true, true),
    client.getTransactionNoCache(next.outPoint.txHash),
    readDiscoveryProtocol(fixedClient(peer), type, signal).catch(error => {
      logProtocolCheck({flow:"verification", stage:"peer-version", endpoint:peer, result:"unavailable"});
      throw error;
    }),
  ])).catch(error => {
    logVerification(client, "protocol-transition", "unavailable", next);
    throw error;
  });
  const consistent = sameCellVersion(other, next);
  logProtocolCheck({flow:"verification", stage:"peer-version", endpoint:peer, result:consistent ? "ok" : "conflict", protocolTx:other.outPoint.txHash, index:other.outPoint.index});
  const index = Number(next.outPoint.index), tx = parent?.transaction;
  if (!consistent || !live || !sameCellVersion(live, next) || parent?.status !== "committed" ||
      parent.blockNumber == null || parent.blockNumber < 0n || !tx || tx.hash() !== next.outPoint.txHash ||
      !tx.inputs.some(input => input.previousOutput.eq(previous.outPoint)) ||
      !Number.isSafeInteger(index) || index < 0 || !tx.outputs[index]?.eq(next.cellOutput) || tx.outputsData[index] !== next.outputData) {
    logVerification(client, "protocol-transition", "conflict", next);
    throw new Error(PROTOCOL_CHANGED);
  }
  logProtocolCheck({flow:"verification", stage:"protocol-transition", endpoint:node.endpoint, result:"retry", protocolTx:next.outPoint.txHash, index:next.outPoint.index, blockNumber:parent.blockNumber, attempt:2});
}
