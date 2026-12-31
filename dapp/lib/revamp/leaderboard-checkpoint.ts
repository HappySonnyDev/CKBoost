import {ccc} from "@ckb-ccc/connector-react";
import type {LeaderboardMint} from "./public-leaderboard-model";
import {discoveryAbortError} from "./discovery-loader";
import {REWARD_QA_PROFILE, REWARD_QA_PROTOCOL} from "./reward-qa-scope";

const schema = "ckboost-qa-public-points/v2";
const hash = /^0x[0-9a-f]{64}$/;
const depth = 6n;
export interface PointsCheckpoint {
  schema: typeof schema;
  network: "testnet";
  profile: string;
  protocol: string;
  revision: string;
  points: ccc.Hex;
  height: string;
  block: ccc.Hex;
  count: number;
  mints: {tx:ccc.Hex; recipient:ccc.Hex; lock:ccc.Hex|null; amount:string; at:number}[];
}

// Publication requires proof of indexer coverage before scanning: an empty
// result from a lagging indexer must never become a permanent zero balance.
export async function confirmedPointsAnchor(client:ccc.Client, tip:ccc.ClientBlockHeader) {
  const requestor = (client as ccc.Client & {
    requestor?: {request:(method:string,params:unknown[])=>Promise<unknown>};
  }).requestor;
  if (!requestor?.request || tip.number < depth) throw Error("Cannot verify a confirmed Points index.");
  const height = tip.number - depth;
  const indexed = await requestor.request("get_indexer_tip", []) as {block_number?:string;block_hash?:string} | null;
  if (!indexed?.block_number || !/^0x[0-9a-f]+$/.test(indexed.block_number) ||
      !indexed.block_hash || !hash.test(indexed.block_hash) || BigInt(indexed.block_number) < height) {
    throw Error("The Points indexer has not reached the checkpoint.");
  }
  const indexedAt = BigInt(indexed.block_number);
  const [anchor, coverage] = await Promise.all([
    client.getHeaderByNumberNoCache(height), client.getHeaderByNumberNoCache(indexedAt),
  ]);
  if (anchor?.number !== height || !hash.test(anchor.hash) ||
      coverage?.number !== indexedAt || coverage.hash !== indexed.block_hash) {
    throw Error("The Points indexer or anchor is not canonical.");
  }
  return anchor;
}

export function makePointsCheckpoint(
  revision:string, points:ccc.Script, anchor:ccc.ClientBlockHeader, count:number, mints:LeaderboardMint[],
):PointsCheckpoint {
  return {
    schema, network:"testnet", profile:REWARD_QA_PROFILE, protocol:REWARD_QA_PROTOCOL, revision,
    points:points.hash(), height:anchor.number.toString(), block:anchor.hash, count,
    mints:mints.map(mint => ({
      tx:mint.transactionHash, recipient:mint.lockHash,
      lock:mint.lock ? ccc.hexFrom(mint.lock.toBytes()) : null,
      amount:mint.amount.toString(), at:mint.at,
    })),
  };
}

export const pointsCheckpointDigest = (body:string) => ccc.hashCkb(ccc.bytesFrom(body,"utf8"));
export const pointsCheckpointFile = (digest:ccc.Hex) => `qa-points-${digest}.json`;

// The digest is pinned by the same trusted QA build that verified each mint.
// This file is a public display optimization only. It never feeds settlement,
// claim construction or wallet signing. A file cannot authorize itself.
async function loadPointsCheckpoint(digest:ccc.Hex, signal?:AbortSignal):Promise<PointsCheckpoint> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const timer = setTimeout(cancel,8_000);
  signal?.addEventListener("abort",cancel,{once:true});
  try {
    const response = await fetch("/"+pointsCheckpointFile(digest),{
      signal:controller.signal, mode:"same-origin", credentials:"omit", redirect:"error", cache:"force-cache",
    });
    if (!response.ok) throw Error("Unavailable Points checkpoint.");
    const body = await response.text();
    if (pointsCheckpointDigest(body) !== digest) throw Error("Mismatched Points checkpoint.");
    return JSON.parse(body);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort",cancel);
  }
}

export async function restorePointsCheckpoint(
  digest:string | undefined, revision:string | undefined, client:ccc.Client, points:ccc.Script,
  tip:ccc.ClientBlockHeader, signal?:AbortSignal,
) {
  if (signal?.aborted) throw discoveryAbortError();
  if (!digest || !hash.test(digest) || !revision || !hash.test(revision)) return null;
  try {
    const checkpoint = await loadPointsCheckpoint(digest as ccc.Hex,signal);
    if (signal?.aborted) throw discoveryAbortError();
    if (checkpoint.schema !== schema || checkpoint.network !== "testnet" ||
        checkpoint.profile !== REWARD_QA_PROFILE || checkpoint.protocol !== REWARD_QA_PROTOCOL ||
        checkpoint.revision !== revision || checkpoint.points !== points.hash() ||
        !hash.test(checkpoint.block) || typeof checkpoint.height !== "string" ||
        !/^(?:0|[1-9][0-9]{0,19})$/.test(checkpoint.height) ||
        !Number.isSafeInteger(checkpoint.count) || checkpoint.count < 0 || !Array.isArray(checkpoint.mints)) return null;
    const height = BigInt(checkpoint.height);
    if (height + depth > tip.number) return null;
    const anchor = await client.getHeaderByNumberNoCache(height);
    if (signal?.aborted) throw discoveryAbortError();
    if (anchor?.number !== height || anchor.hash !== checkpoint.block) return null;
    const seen = new Set<string>(), times = new Map<string,number>();
    const mints = checkpoint.mints.map(({tx,recipient,lock,amount,at}):LeaderboardMint=>{
      const script = lock === null ? null : ccc.Script.fromBytes(lock);
      const key = tx+":"+recipient;
      if (!hash.test(tx) || !hash.test(recipient) || seen.has(key) || (times.has(tx) && times.get(tx)!==at) ||
          (script && (script.hash()!==recipient || ccc.hexFrom(script.toBytes())!==lock)) ||
          typeof amount!=="string" || !/^[1-9][0-9]*$/.test(amount) ||
          !Number.isSafeInteger(at) || at<0) throw Error("Invalid Points checkpoint.");
      seen.add(key);
      times.set(tx,at);
      return {transactionHash:tx,lockHash:recipient,lock:script,amount:BigInt(amount),at};
    });
    if (times.size > checkpoint.count) return null;
    return {mints, height, mintIds:times};
  } catch {
    if (signal?.aborted) throw discoveryAbortError();
    return null;
  }
}
