import {ccc} from "@ckb-ccc/connector-react";
import {discoveryAbortError} from "./discovery-loader";

type Entry = [ccc.Hex, bigint, ...bigint[]];
export interface HistoryCheckpoint {
  height: string;
  block: ccc.Hex;
  count: number;
  digest: ccc.Hex;
}

function digest(entries:Entry[]) {
  const contents = entries.map(([id,...positions]) => [id,...positions.map(n=>n.toString())]);
  return ccc.hashCkb(ccc.bytesFrom(JSON.stringify(contents),"utf8"));
}

export function makeHistoryCheckpoint(anchor:ccc.ClientBlockHeader, entries:Entry[]):HistoryCheckpoint {
  return {height:anchor.number.toString(),block:anchor.hash,count:entries.length,digest:digest(entries)};
}

// Verify the entire indexed prefix, including transfers and spends. A changed
// block, missing transaction or different position invalidates the snapshot.
export async function verifiedHistoryPrefix(
  checkpoint:HistoryCheckpoint, client:ccc.Client, anchor:ccc.ClientBlockHeader,
  entries:Entry[], signal?:AbortSignal,
) {
  try {
    const height=BigInt(checkpoint.height);
    if (height<0n || height>anchor.number || !Number.isSafeInteger(checkpoint.count) || checkpoint.count<0) return null;
    const prefix=entries.filter(([,number])=>number<=height);
    if (prefix.length!==checkpoint.count || digest(prefix)!==checkpoint.digest) return null;
    const header=height===anchor.number ? anchor : await client.getHeaderByNumberNoCache(height);
    if (header?.number!==height || header.hash!==checkpoint.block) return null;
    if (signal?.aborted) throw discoveryAbortError();
    return prefix;
  } catch {
    if (signal?.aborted) throw discoveryAbortError();
    return null;
  }
}
