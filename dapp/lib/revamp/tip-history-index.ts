import {ccc} from "@ckb-ccc/connector-react";
import {withProfileDeadline} from "./profile-model";

export type TipHistoryEntry = [ccc.Hex, bigint, bigint];

/** Follow all pages at one block height. Only compact positions, not transaction
 * bodies, are retained for deduplication and checkpoint verification. */
export async function readTipHistoryIndex(
  client: ccc.Client, lock: ccc.Script, height: bigint, signal?: AbortSignal,
): Promise<TipHistoryEntry[]> {
  const entries = new Map<ccc.Hex, TipHistoryEntry>();
  const cursors = new Set<string>();
  const pageSize = 100;
  let after: string | undefined;
  while (true) {
    const cursor = after, before = entries.size;
    const page = await withProfileDeadline(() => client.findTransactionsPaged({
      script: lock, scriptType: "lock", scriptSearchMode: "exact", groupByTransaction: true,
      filter: {blockRange: [0, height + 1n]},
    }, "asc", pageSize, cursor), signal);
    for (const tx of page.transactions) {
      const block = ccc.numFrom(tx.blockNumber), index = ccc.numFrom(tx.txIndex);
      if (block > height) throw new Error("Tip history is outside the requested block range.");
      const previous = entries.get(tx.txHash);
      if (previous && (previous[1] !== block || previous[2] !== index))
        throw new Error("The tip history index changed during the read.");
      entries.set(tx.txHash, [tx.txHash, block, index]);
    }
    if (page.transactions.length < pageSize) break;
    if (entries.size === before || !page.lastCursor || cursors.has(page.lastCursor))
      throw new Error("Tip history pagination is incomplete.");
    cursors.add(page.lastCursor);
    after = page.lastCursor;
  }
  return [...entries.values()].sort((a, b) => a[1] === b[1] ? Number(a[2] - b[2]) : a[1] < b[1] ? -1 : 1);
}
