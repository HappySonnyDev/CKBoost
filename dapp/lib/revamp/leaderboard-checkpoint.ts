import {ccc} from "@ckb-ccc/connector-react";
import type {LeaderboardMint} from "./public-leaderboard-model";
import {discoveryAbortError} from "./discovery-loader";

type IndexEntry = [ccc.Hex, bigint];
export interface PointsCheckpoint {
  points: ccc.Hex;
  height: string;
  block: ccc.Hex;
  count: number;
  digest: ccc.Hex;
  mints: {tx:ccc.Hex; recipient:ccc.Hex; lock:ccc.Hex|null; amount:string; at:number}[];
}

// Include transfers as well as mints. A changed, missing or reordered
// transaction in the historical prefix invalidates the entire checkpoint.
function digest(entries: IndexEntry[]) {
  const contents = entries.map(([id,height]) => [id,height.toString()]);
  return ccc.hashCkb(ccc.bytesFrom(JSON.stringify(contents),"utf8"));
}

export function makePointsCheckpoint(points:ccc.Script, tip:ccc.ClientBlockHeader, entries:IndexEntry[], mints:LeaderboardMint[]):PointsCheckpoint {
  return {
    points:points.hash(), height:tip.number.toString(), block:tip.hash,
    count:entries.length, digest:digest(entries),
    mints:mints.map(mint => ({
      tx:mint.transactionHash, recipient:mint.lockHash,
      lock:mint.lock ? ccc.hexFrom(mint.lock.toBytes()) : null,
      amount:mint.amount.toString(), at:mint.at,
    })),
  };
}

/** Only the verified QA build supplies a checkpoint. Treat it as a cache
 * miss if the current chain or the complete index prefix has moved. */
export async function restorePointsCheckpoint(
  checkpoint:PointsCheckpoint | undefined, client:ccc.Client, points:ccc.Script,
  tip:ccc.ClientBlockHeader, entries:IndexEntry[], signal?:AbortSignal,
) {
  if (!checkpoint || checkpoint.points !== points.hash()) return null;
  try {
    const height=BigInt(checkpoint.height);
    if (height<0n || height>tip.number || !Number.isSafeInteger(checkpoint.count) || checkpoint.count<0) return null;
    const prefix=entries.filter(([,number])=>number<=height);
    if (prefix.length!==checkpoint.count || digest(prefix)!==checkpoint.digest) return null;
    const header=height===tip.number ? tip : await client.getHeaderByNumberNoCache(height);
    if (header?.number!==height || header.hash!==checkpoint.block) return null;
    const ids=new Set(prefix.map(([id])=>id));
    const mints=checkpoint.mints.map(({tx,recipient,lock,amount,at}):LeaderboardMint=>{
      const script=lock ? ccc.Script.fromBytes(lock) : null;
      if (!ids.has(tx) || !/^0x[0-9a-f]{64}$/.test(recipient) || (script && script.hash()!==recipient) ||
          !/^[1-9][0-9]*$/.test(amount) || !Number.isSafeInteger(at) || at<0) throw Error("Invalid Points checkpoint.");
      return {transactionHash:tx,lockHash:recipient,lock:script,amount:BigInt(amount),at};
    });
    return {mints, remaining:entries.filter(([,number])=>number>height)};
  } catch {
    if(signal?.aborted)throw discoveryAbortError();
    return null;
  }
}
