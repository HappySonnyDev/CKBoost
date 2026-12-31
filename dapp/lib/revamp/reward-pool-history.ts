import {ccc} from "@ckb-ccc/connector-react";
import {decodeClaimablePoolData} from "ckb-claimable-pool-lock";
import {ProtocolData} from "ssri-ckboost/types";
import {runDiscoveryRequest} from "./discovery-loader";
import {recoveryPoolCodes} from "./reward-pool-deployment";
import type {PoolAsset, PoolGuard, PoolReceipt, PoolScope} from "./reward-pool-model";
import {openPoolReader, readPoolParent} from "./reward-pool-reader";
import {matchRecoveryBody, recoveryBody} from "./reward-pool-tx";
import {workflowCurrent as active} from "./reward-workflow-code";

const RECENT = 64;
type Reader = Awaited<ReturnType<typeof openPoolReader>>;
type Candidate = {txHash:ccc.Hex; blockNumber:bigint; inputs:Map<bigint,ccc.Hex>};

// A valid recovery consumes one or more pools and a separate wallet input.
// It never recreates a pool. The wallet input and both possible payouts must
// belong to the same recycler. Indexer rows alone are not transaction proof.
async function verifiedRecovery(reader:Reader, candidate:Candidate, current:PoolGuard): Promise<PoolReceipt | undefined> {
  const {scope,lookup,sourceFor} = reader;
  const {txHash,blockNumber} = candidate;
  const record = await lookup(txHash);
  if (!record || record.status !== "committed" || !record.blockHash ||
      record.blockNumber !== blockNumber || record.transaction.hash() !== txHash) return;
  const tx = record.transaction;
  if (tx.inputs.length < 2 || tx.inputs.length > 17 || tx.outputs.length < 1 || tx.outputs.length > 2 ||
      !tx.outputs.every(output => output.lock.eq(scope.walletLock))) return;
  const resolved = await Promise.all(tx.inputs.map(i => readPoolParent(i.previousOutput,blockNumber,lookup)));
  active(current);
  const funds = resolved.pop();
  if (!funds?.cellOutput.lock.eq(scope.walletLock)) return;
  const pools = resolved.filter((cell): cell is ccc.Cell => !!cell);
  if (pools.length !== resolved.length) return;
  for (const [index,code] of candidate.inputs) {
    if (pools[Number(index)]?.cellOutput.lock.codeHash !== code) return;
  }
  // The protocol follows the distinct lock and asset code dependencies.
  // Rebuild and compare every byte of the raw transaction below, including
  // the exact historical protocol outpoint, asset, fee and recipient change.
  const codes = new Set(pools.flatMap(({cellOutput:{lock,type}}) => type ? [lock.codeHash,type.codeHash] : [lock.codeHash]));
  const dep = tx.cellDeps[codes.size];
  if (!dep || dep.depType !== "code") return;
  const protocol = await readPoolParent(dep.outPoint,blockNumber,lookup);
  if (!protocol) return;

  let body: ReturnType<typeof recoveryBody>;
  let force: boolean;
  try {
    force = decodeClaimablePoolData(pools[0].outputData).remainingAmount > 0n;
    body = recoveryBody(protocol,pools,funds,force);
    matchRecoveryBody(body,ccc.hexFrom(tx.toBytes()),txHash,true);
    await body.wallet.verify(tx,body.inputs,body.actor,body.walletIndex);
  } catch { return; }
  active(current);
  const approved = new Set(ProtocolData.decode(protocol.outputData).campaigns_approved.map(id => ccc.hexFrom(id)));
  const items: PoolReceipt["pools"] = [];
  const origins = new Set<string>();
  for (const [index,cell] of pools.entries()) {
    const {remaining,storage} = body.amounts[index];
    const asset: PoolAsset = !cell.cellOutput.type ? "ckb" : cell.cellOutput.type.eq(reader.points) ? "points" : "qaudt";
    const source = await sourceFor(cell,asset,blockNumber);
    if (!source || !approved.has(ccc.hexFrom(source.campaignId))) return;
    const origin = ccc.hexFrom(source.origin.outPoint.toBytes());
    if (origins.has(origin)) return;
    origins.add(origin);
    items.push({id:cell.outPoint.txHash + ":" + cell.outPoint.index,campaignId:source.campaignId,
      campaignTitle:source.campaignTitle,asset,remaining,storage});
  }
  const header = await runDiscoveryRequest(scope.client,() => scope.client.getHeaderByNumberNoCache(blockNumber));
  active(current);
  const createdAt = Number(header?.timestamp);
  if (!header || header.number !== blockNumber || header.hash !== record.blockHash ||
      !Number.isSafeInteger(createdAt) || createdAt <= 0 || createdAt > 8_640_000_000_000_000) return;
  return {txHash,actor:scope.lockHash,mode:force ? "force" : items.length > 1 ? "all" : "recover",
    status:"confirmed",createdAt,pools:items,fee:body.fee,tokenStorage:body.tokenStorage,
    returnedCkb:body.released - body.tokenStorage - body.fee};
}

/** Recent, canonical QA recoveries independent of browser storage. A campaign
 * filter keeps entire matching transactions so batch totals remain exact. */
export async function readRecoveryHistory(request:PoolScope, current:PoolGuard): Promise<PoolReceipt[]> {
  const reader = await openPoolReader(request,current);
  const {client,lockHash} = reader.scope;
  const candidates = new Map<ccc.Hex,Candidate>();
  const conflicts = new Set<ccc.Hex>();
  const tip = await runDiscoveryRequest(client,() => client.getTipHeader());
  for (const {typeHash} of recoveryPoolCodes()) {
    active(current);
    const page = await runDiscoveryRequest(client,() => client.findTransactionsPaged({
      script:{codeHash:typeHash,hashType:"type",args:lockHash},
      scriptType:"lock",scriptSearchMode:"exact",groupByTransaction:true,
    },"desc",RECENT));
    active(current);
    for (const {txHash,blockNumber,cells} of page.transactions.slice(0,RECENT)) {
      if (tip.number < blockNumber + 5n || !cells.length || cells.length > 16 ||
          cells.some(cell => !cell.isInput || cell.cellIndex >= 16n)) continue;
      const row = candidates.get(txHash) ?? {txHash,blockNumber,inputs:new Map<bigint,ccc.Hex>()};
      if (row.blockNumber !== blockNumber) conflicts.add(txHash);
      for (const {cellIndex} of cells) {
        const previous = row.inputs.get(cellIndex);
        if (previous && previous !== typeHash) conflicts.add(txHash);
        row.inputs.set(cellIndex,typeHash);
      }
      candidates.set(txHash,row);
    }
  }
  const rows = [...candidates.values()].filter(row => !conflicts.has(row.txHash));
  const result:PoolReceipt[] = [];
  for (let i=0; i<rows.length; i+=4) {
    active(current);
    const batch = await Promise.all(rows.slice(i,i+4).map(row => verifiedRecovery(reader,row,current)));
    for (const receipt of batch) {
      if (receipt && (!request.campaignId || receipt.pools.some(p => p.campaignId === request.campaignId))) result.push(receipt);
    }
  }
  await reader.finish();
  return result.sort((a,b) => b.createdAt - a.createdAt);
}
