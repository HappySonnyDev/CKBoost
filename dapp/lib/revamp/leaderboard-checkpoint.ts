import {ccc} from "@ckb-ccc/connector-react";
import type {LeaderboardMint} from "./public-leaderboard-model";
import {discoveryAbortError} from "./discovery-loader";
import {makeHistoryCheckpoint,verifiedHistoryPrefix,type HistoryCheckpoint} from "./history-checkpoint";

type IndexEntry = [ccc.Hex, bigint];
export interface PointsCheckpoint extends HistoryCheckpoint {
  points: ccc.Hex;
  mints: {tx:ccc.Hex; recipient:ccc.Hex; lock:ccc.Hex|null; amount:string; at:number}[];
}

export function makePointsCheckpoint(points:ccc.Script, tip:ccc.ClientBlockHeader, entries:IndexEntry[], mints:LeaderboardMint[]):PointsCheckpoint {
  return {
    points:points.hash(), ...makeHistoryCheckpoint(tip,entries),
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
    const prefix=await verifiedHistoryPrefix(checkpoint,client,tip,entries,signal);
    if (!prefix) return null;
    const ids=new Set(prefix.map(([id])=>id));
    const mints=checkpoint.mints.map(({tx,recipient,lock,amount,at}):LeaderboardMint=>{
      const script=lock ? ccc.Script.fromBytes(lock) : null;
      if (!ids.has(tx) || !/^0x[0-9a-f]{64}$/.test(recipient) || (script && script.hash()!==recipient) ||
          !/^[1-9][0-9]*$/.test(amount) || !Number.isSafeInteger(at) || at<0) throw Error("Invalid Points checkpoint.");
      return {transactionHash:tx,lockHash:recipient,lock:script,amount:BigInt(amount),at};
    });
    return {mints, remaining:entries.filter(([,number])=>number>BigInt(checkpoint.height))};
  } catch {
    if(signal?.aborted)throw discoveryAbortError();
    return null;
  }
}
