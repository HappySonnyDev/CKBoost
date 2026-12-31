import {ccc} from "@ckb-ccc/connector-react";
import {readProtocolTipPool, readProtocolTipTransactionInputs, tipPoolLock} from "./admin-tipping-model";
import {personalTipAssets} from "./personal-tip-transactions";
import type {ProfileReadScope} from "./profile-model";
import {makeHistoryCheckpoint, verifiedHistoryPrefix, type HistoryCheckpoint} from "./history-checkpoint";
import {REWARD_QA_PROTOCOL} from "./reward-qa-scope";
import {readTipHistoryIndex, type TipHistoryEntry} from "./tip-history-index";
export interface TipPoolHistoryPoint {
  at: number;
  balances: Record<string, bigint>;
}
interface TipPoolCheckpoint extends HistoryCheckpoint {
  pool: ccc.Hex;
  assets: string[];
  series: {at:number; balances:Record<string,string>}[];
}

async function restoreTipPool(
  checkpoint:TipPoolCheckpoint | undefined, scope:ProfileReadScope, pool:ccc.Hex, assets:string[],
  anchor:ccc.ClientBlockHeader, entries:TipHistoryEntry[], signal?:AbortSignal,
) {
  if (!checkpoint || scope.network!=="testnet" || scope.client.addressPrefix!=="ckt" ||
      scope.protocolHash!==REWARD_QA_PROTOCOL || scope.protocolCell.cellOutput.type?.hash()!==REWARD_QA_PROTOCOL ||
      checkpoint.pool!==pool || JSON.stringify(checkpoint.assets)!==JSON.stringify(assets)) return [];
  const prefix=await verifiedHistoryPrefix(checkpoint,scope.client,anchor,entries,signal);
  if (!prefix || checkpoint.series?.length!==prefix.length) return [];
  const restored:TipPoolHistoryPoint[]=[];
  for (const point of checkpoint.series) {
    if (!Number.isSafeInteger(point.at) || point.at<0 || point.at>Number(anchor.timestamp)) return [];
    const balances:Record<string,bigint>={};
    for (const asset of assets) {
      const value=point.balances?.[asset];
      if (typeof value!=="string" || !/^\d+$/.test(value)) return [];
      balances[asset]=BigInt(value);
    }
    restored.push({at:point.at,balances});
  }
  return restored;
}

/** Save only the verified balance changes, excluding the moving chart endpoint. */
export async function createTipPoolCheckpoint(scope:ProfileReadScope, signal?:AbortSignal):Promise<TipPoolCheckpoint> {
  const {anchor, entries, series, pool, assets}=await loadTipPoolHistory(scope,signal);
  return {
    ...makeHistoryCheckpoint(anchor,entries), pool, assets,
    series:series.map(({at,balances})=>({
      at, balances:Object.fromEntries(assets.map(id=>[id,balances[id].toString()])),
    })),
  };
}

/** Reconstruct the exact pool's native/UDT deltas from its complete indexed
 * input/output history. No sample chart or invented historical balance. */
export async function readTipPoolHistory(
  scope: ProfileReadScope,
  signal?: AbortSignal,
  checkpoint=process.env.NEXT_PUBLIC_CKBOOST_QA_TIP_POOL_INDEX as unknown as TipPoolCheckpoint | undefined,
): Promise<TipPoolHistoryPoint[]> {
  const {series,anchor}=await loadTipPoolHistory(scope,signal,checkpoint);
  const at = Number(anchor.timestamp);
  if (series.length && series.at(-1)!.at < at) series.push({at, balances: {...series.at(-1)!.balances}});
  return series;
}

async function loadTipPoolHistory(scope:ProfileReadScope, signal?:AbortSignal, checkpoint?:TipPoolCheckpoint) {
  const checkActive = () => {
    if (signal?.aborted) throw new DOMException("Read cancelled", "AbortError");
  };
  checkActive();
  const client = scope.client,
    lock = tipPoolLock(scope),
    assets = personalTipAssets(scope),
    tip = await client.getTipHeader();
  // Match personal tips: the containing block counts as confirmation one.
  // Pin both the indexer range and the last chart point to this same header.
  checkActive();
  const confirmations = 6n;
  if (tip.number + 1n < confirmations) throw new Error("Pool history is waiting for six confirmations.");
  const height = tip.number + 1n - confirmations;
  const anchor = await client.getHeaderByNumberNoCache(height);
  if (!anchor?.hash || anchor.number !== height)
    throw new Error("Pool history anchor unavailable. Refresh the chart.");
  const entries = await readTipHistoryIndex(client, lock, height, signal);
  const assetIds=assets.map(asset=>asset.id);
  const series=await restoreTipPool(checkpoint,scope,lock.hash(),assetIds,anchor,entries,signal);
  const balances: Record<string,bigint> = series.length ? {...series.at(-1)!.balances} :
    Object.fromEntries(assetIds.map(id=>[id,0n]));
  for (const [hash, blockNumber] of entries.slice(series.length)) {
    checkActive();
    const parent = await client.getTransactionNoCache(hash);
    if (
      parent?.status !== "committed" ||
      parent.blockNumber !== blockNumber ||
      parent.transaction.hash() !== hash
    )
      throw new Error("Pool history parent is not canonical.");
    checkActive();
    const header = await client.getHeaderByNumberNoCache(blockNumber);
    if (!header || !parent.blockHash || header.hash !== parent.blockHash)
      throw new Error("Pool history block is not canonical.");
    checkActive();
    const inputs = await readProtocolTipTransactionInputs(scope, parent.transaction, signal);
    checkActive();
    const add = (output: ccc.CellOutput, data: ccc.Hex, sign: bigint) => {
      if (!output.lock.eq(lock)) return;
      for (const asset of assets) {
        if (asset.kind === "ckb") {
          if (!output.type && data === "0x") balances[asset.id] += output.capacity * sign;
        } else if (output.type?.eq(asset.typeScript!)) {
          if (ccc.bytesFrom(data).length !== 16) throw new Error("Malformed pool asset history.");
          balances[asset.id] += ccc.numLeFromBytes(data) * sign;
        }
      }
    };
    for (const c of inputs) add(c.cellOutput, c.outputData, -1n);
    parent.transaction.outputs.forEach((o, i) => add(o, parent.transaction.outputsData[i], 1n));
    if (Object.values(balances).some((v) => v < 0n))
      throw new Error("Pool history is missing earlier funding.");
    series.push({at: Number(header.timestamp), balances: {...balances}});
  }
  checkActive();
  const current = await readProtocolTipPool(scope, signal);
  checkActive();
  if (
    balances.ckb !== current.ckb ||
    current.udts.some((u) => u.precisionKnown && u.amount !== (balances[u.asset.id] ?? 0n))
  ) {
    throw new Error("Pool balances differ from confirmed history. Refresh after six confirmations.");
  }
  const verified = await client.getHeaderByNumberNoCache(height);
  checkActive();
  if (verified?.number !== height || verified.hash !== anchor.hash) {
    throw new Error("Pool history reorganized during the read.");
  }
  return {anchor,entries,series,pool:lock.hash(),assets:assetIds};
}
