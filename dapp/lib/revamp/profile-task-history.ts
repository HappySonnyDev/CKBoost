import {ccc} from "@ckb-ccc/connector-react";
import {decodeClaimablePoolData, encodeClaimablePoolData} from "ckb-claimable-pool-lock";
import {CampaignData, ProtocolData, TransactionRecipe} from "ssri-ckboost/types";
import {verifyCampaignOwnership} from "./campaign-permissions";
import {validateCompletionClaim, type CompletionClaimAsset} from "./completion-claims";
import {discoveryCampaignId} from "./discovery-cells";
import {coalesceDiscoveryRead, discoveryAbortError, runDiscoveryRequest} from "./discovery-loader";
import {profilePointsType, type ProfileReadScope, type ProfileRewardRow} from "./profile-model";
import {QA_UDT_TYPE_SCRIPT} from "./qa-udt-setup";
import {assertRewardQaRuntime, REWARD_QA_PROTOCOL} from "./reward-qa-scope";
import {recoveryPoolCodes} from "./reward-pool-deployment";
import {workflowCellJson} from "./reward-workflow-code";

const RECENT = 20;
const MAX_PARENTS = 24;
const LABEL = {points: "points", ckb: "tCKB", qaudt: "QAUDT"};

function independentScope(scope: ProfileReadScope) {
  try {
    const runtime = assertRewardQaRuntime();
    if (scope.network !== "testnet" || scope.client.addressPrefix !== "ckt" ||
        scope.client.url.replace(/\/$/, "") !== runtime.rpcUrl.replace(/\/$/, "") ||
        scope.protocolHash !== REWARD_QA_PROTOCOL || scope.protocolCell.cellOutput.type?.hash() !== scope.protocolHash ||
        !scope.protocolCell.cellOutput.lock.eq(runtime.sources.protocolManifest.protocolLockScript as ccc.ScriptLike) ||
        ccc.hexFrom(ProtocolData.encode(scope.protocol)) !== scope.protocolCell.outputData ||
        scope.walletLock.hash() !== scope.lockHash ||
        ccc.Address.from({script:scope.walletLock, prefix:"ckt"}).toString() !== scope.address) return;
    return runtime;
  } catch { return; }
}

function output(tx: ccc.Transaction, index: number) {
  return ccc.Cell.from({outPoint:{txHash:tx.hash(), index}, cellOutput:tx.outputs[index], outputData:tx.outputsData[index]});
}

// An approval creates the original pool and campaign in the same transaction.
function campaignSource(scope: ProfileReadScope, parent: ccc.Transaction, asset: CompletionClaimAsset, pool: ccc.Cell, user?: ccc.Hex) {
  try {
    const codes = scope.protocol.protocol_config.script_code_hashes;
    const campaignCodeHash = ccc.hexFrom(codes.ckb_boost_campaign_type_code_hash);
    const matches = parent.outputs.flatMap((o,i) => o.type?.codeHash === campaignCodeHash ? [i] : []);
    if (matches.length !== 1) return;
    const [index] = matches, cell = output(parent, index);
    const campaignId = discoveryCampaignId(cell, {protocolTypeHash:scope.protocolHash, campaignCodeHash});
    if (!campaignId || !verifyCampaignOwnership({cell, campaignTypeId:campaignId, campaignTypeCodeHash:campaignCodeHash,
      protocolTypeHash:scope.protocolHash, protocolLockCodeHash:ccc.hexFrom(codes.ckb_boost_protocol_lock_code_hash),
      protocolLockHashType:scope.protocolCell.cellOutput.lock.hashType})) return;
    const data = CampaignData.decode(cell.outputData);
    if (!data.metadata.title.trim() || ccc.hexFrom(CampaignData.encode(data)) !== cell.outputData) return;
    const witnesses = [...new Set([index,parent.inputs.length])].flatMap(i => {
      const raw = parent.witnesses[i];
      if (!raw || raw === "0x") return [];
      return ccc.WitnessArgs.fromBytes(raw).outputType ?? [];
    });
    if (witnesses.length !== 1) return;
    const recipe = TransactionRecipe.decode(witnesses[0]);
    const [ref,quest,users] = recipe.arguments;
    if (ccc.hexFrom(TransactionRecipe.encode(recipe)) !== witnesses[0] ||
        ccc.bytesTo(recipe.method_path,"utf8") !== "CKBoostCampaign.approve_completion" ||
        recipe.arguments.length !== 3 || ref.arg_type !== 2 ||
        ccc.hexFrom(ref.data) !== ccc.hexFrom(ccc.numLeToBytes(index,4)) ||
        quest.arg_type !== 0 || ccc.bytesFrom(quest.data).length !== 4 || users.arg_type !== 0) return;
    const questId = Number(ccc.numLeFromBytes(quest.data));
    const tasks = data.quests.filter(q => Number(q.quest_id) === questId);
    if (tasks.length !== 1) return;
    const [task] = tasks;
    const ids = ccc.mol.Byte32Vec.decode(users.data).map(v => ccc.hexFrom(v));
    if (!ids.length || !task || new Set(ids).size !== ids.length || (user && !ids.includes(user))) return;
    const accepted = new Set(task.accepted_submission_user_type_ids.map(v => ccc.hexFrom(v)));
    if (accepted.size !== task.accepted_submission_user_type_ids.length || !ids.every(id => accepted.has(id))) return;
    const perUser = asset === "points" ? BigInt(task.points) : task.rewards_on_completion.reduce((sum,reward) => {
      if (asset === "ckb") return sum + BigInt(reward.ckb_amount);
      return sum + reward.udt_assets.filter(a => a.udt_script.eq(QA_UDT_TYPE_SCRIPT))
        .reduce((n,a) => n + BigInt(a.amount),0n);
    },0n);
    if (!perUser) return;
    // Match the entire set of newly created pools of this asset, not a
    // similarly named campaign or a coincidental wallet amount.
    let total = 0n;
    const claimants = new Set<string>();
    for (const [i,o] of parent.outputs.entries()) {
      if (!o.lock.eq(pool.cellOutput.lock) || o.type?.hash() !== pool.cellOutput.type?.hash()) continue;
      const {entries,remainingAmount} = decodeClaimablePoolData(parent.outputsData[i]);
      if (!entries.length || entries.length > 100 || encodeClaimablePoolData(entries) !== parent.outputsData[i] ||
          o.capacity < ccc.CellOutput.from({lock:o.lock,type:o.type},parent.outputsData[i]).capacity +
            (o.type ? 0n : remainingAmount)) return;
      for (const entry of entries) {
        const key = ccc.hexFrom(entry.claimantLockHash);
        if (claimants.has(key) || ccc.numFrom(entry.amount) % perUser !== 0n) return;
        claimants.add(key);
      }
      total += remainingAmount;
    }
    if (total !== perUser * BigInt(ids.length)) return;
    return {campaignId, campaignTitle:data.metadata.title, questTitle:task.metadata.title || "Quest reward",
      questId, users:ids, campaign:cell, origin:pool};
  } catch { return; }
}

// Reuse the same closed validator as the claim flow. A wallet transfer, a
// recycled pool or the minimum capacity top-up alone cannot count as a reward.
function verifiedAmount(protocolHash: string, actor: ccc.Script, tx: ccc.Transaction, protocol: ccc.Cell,
  inputs: ccc.Cell[], count: number, asset: CompletionClaimAsset) {
  try {
    const lockHash = actor.hash();
    const pools = inputs.slice(0,count), funds = inputs[inputs.length - 1];
    const wallet = inputs.length === count + 2 ? inputs[count] : null;
    const amount = pools.reduce((sum,c) => sum + decodeClaimablePoolData(c.outputData).entries
      .filter(e => e.claimantLockHash === lockHash).reduce((n,e) => n + ccc.numFrom(e.amount),0n),0n);
    if (!amount) return null;
    const fee = inputs.reduce((sum,c) => sum + c.cellOutput.capacity,0n) - tx.getOutputsCapacity();
    const before = asset === "ckb" ? funds.cellOutput.capacity : wallet ? ccc.numLeFromBytes(wallet.outputData) : 0n;
    const after = before + amount - (asset === "ckb" ? fee : 0n);
    const storage = funds.cellOutput.capacity - tx.outputs[count+1].capacity - fee;
    const hash = tx.hash();
    validateCompletionClaim({
      schema:"ckboost-completion-claim-receipt/v1", phase:"broadcast-attempted", profileHash:assertRewardQaRuntime().profileHash,
      campaignTypeId:protocolHash, asset, actorLockHash:lockHash,actorLock:ccc.hexFrom(actor.toBytes()),
      amountUnits:String(amount),walletBeforeUnits:String(before),walletAfterUnits:String(after),
      newStorageShannons:String(storage),feeShannons:String(fee), protocol:workflowCellJson(protocol),
      pools:pools.map(workflowCellJson), wallet:wallet ? workflowCellJson(wallet) : null, funds:workflowCellJson(funds),
      transactionHash:hash,transactionHex:ccc.hexFrom(tx.toBytes()),
    });
    return amount;
  } catch { return null; }
}

export type TaskPoolLookup = (hash: ccc.Hex) => Promise<ccc.ClientTransactionResponse | undefined>;
export type TaskPoolSource = NonNullable<ReturnType<typeof campaignSource>> & {
  approval: ccc.Hex; latest: ccc.Cell;
};
type PoolRef = {outPoint: ccc.OutPoint; asset: CompletionClaimAsset};

// Each verified claim recreates its pools in input order. Follow only the
// matching index, never the first campaign found among unrelated inputs.
// Optional provenance has its own read budget and cannot change the payment.
export function taskPoolSources(scope: ProfileReadScope, lookup: TaskPoolLookup, active: () => boolean, management = false) {
  // The approval builder chunks pools at 100 distinct claimants. The last
  // claimant can leave an empty, still recoverable pool 100 spends later.
  const maxDepth = management ? 100 : 4;
  const cache = new Map<ccc.Hex, ReturnType<TaskPoolLookup>>();
  function get(hash: ccc.Hex) {
    if (!active()) return;
    // The management reader shares a bounded transaction cache with its
    // additional approval checks. Optional history labels get a smaller cap.
    if (management) return lookup(hash);
    if (!cache.has(hash) && cache.size < MAX_PARENTS) cache.set(hash,lookup(hash));
    return cache.get(hash);
  }
  async function trace({outPoint,asset}: PoolRef, user?: ccc.Hex, ceiling?: bigint): Promise<TaskPoolSource | undefined> {
    let latest: ccc.Cell | undefined;
    for (let depth = 0; depth <= maxDepth && active(); depth++) {
      const {txHash,index} = outPoint;
      const record = await get(txHash);
      if (!record || record.status !== "committed" || record.blockNumber == null ||
          (ceiling != null && record.blockNumber > ceiling) || record.transaction.hash() !== txHash) return;
      const tx = record.transaction;
      if (index >= BigInt(tx.outputs.length)) return;
      const pool = output(tx,Number(index));
      latest ??= pool;
      const source = campaignSource(scope,tx,asset,pool,user);
      if (source) return {...source,approval:txHash,latest};
      const count = tx.outputs.length - 2;
      if (depth === maxDepth || count < 1 || count > 16 || index >= BigInt(count) ||
          tx.inputs.length < count + 1 || tx.inputs.length > count + 2 ||
          tx.cellDeps.length !== (asset === "ckb" ? 4 : 5)) return;
      const dep = tx.cellDeps[tx.cellDeps.length-3].outPoint;
      const points = [dep, ...tx.inputs.map(input => input.previousOutput)];
      const parents = await Promise.all(points.map(p => get(p.txHash)));
      const cells: ccc.Cell[] = [];
      for (const [i,p] of points.entries()) {
        const parent = parents[i];
        if (!parent || parent.status !== "committed" || parent.blockNumber == null ||
            parent.blockNumber > record.blockNumber || parent.transaction.hash() !== p.txHash ||
            p.index >= BigInt(parent.transaction.outputs.length)) return;
        cells.push(output(parent.transaction,Number(p.index)));
      }
      if (!verifiedAmount(scope.protocolHash,tx.outputs[count].lock,tx,cells[0],cells.slice(1),count,asset)) return;
      outPoint = tx.inputs[Number(index)].previousOutput;
      ceiling = record.blockNumber;
    }
  }
  return async (pools: PoolRef[], user?: ccc.Hex, ceiling?: bigint) => {
    try {
      const sources = await Promise.all(pools.map(p => trace(p,user,ceiling)));
      const first = sources[0];
      if (first && active() && sources.every(s => s?.approval === first.approval)) return first;
    } catch (error) {
      // Optional history labels may degrade. A recovery preview may not.
      if (management) throw error;
    }
  };
}

/** A recent history, not a balance. Limit the wallet page and distinct parent
 * reads separately. Pool entries may already have been spent on later claims. */
export async function readTaskClaimHistory(scope: ProfileReadScope, signal?: AbortSignal): Promise<ProfileRewardRow[]> {
  if (signal?.aborted) throw discoveryAbortError();
  const runtime = independentScope(scope);
  if (!runtime) return [];
  const {client,walletLock} = scope;
  const request = <T>(key:string, load:()=>Promise<T>) => runDiscoveryRequest(client,
    () => coalesceDiscoveryRead(client,"task-claims:"+key,load),{signal});
  const [page,tip] = await Promise.all([
    request(scope.lockHash, () => client.findTransactionsPaged({
      script:walletLock,scriptType:"lock",scriptSearchMode:"exact",groupByTransaction:true,
    },"desc",RECENT)),
    request("tip", () => client.getTipHeader()),
  ]);
  const transactions = new Map<ccc.Hex,Promise<ccc.ClientTransactionResponse | undefined>>();
  function lookup(hash: ccc.Hex) {
    if (!transactions.has(hash)) transactions.set(hash,request(hash,()=>client.getTransactionNoCache(hash)));
    return transactions.get(hash)!;
  }
  const sourceFor = taskPoolSources(scope,lookup,() => !signal?.aborted);
  const seen = new Set<string>();
  const candidates = page.transactions.slice(0,RECENT).filter(row => {
    // All supported claims spend one or two claimant inputs and produce
    // exactly two claimant outputs, following the updated pool outputs.
    const outputs = row.cells.filter(c => !c.isInput);
    if (seen.has(row.txHash) || tip.number < row.blockNumber + 5n || outputs.length !== 2 ||
        row.cells.length < 3 || row.cells.length > 4 || outputs.some(c=>c.cellIndex===0n)) return false;
    seen.add(row.txHash);
    return true;
  });
  const poolCodes = recoveryPoolCodes();
  const results = await Promise.all(candidates.map(async row => {
    const result = await lookup(row.txHash);
    if (!result || result.status !== "committed" || result.blockNumber !== row.blockNumber ||
        !result.blockHash || result.transaction.hash() !== row.txHash) return null;
    const tx = result.transaction, count = tx.outputs.length - 2;
    if (count < 1 || count > 16 || tx.inputs.length < count+1 || tx.inputs.length > count+2 ||
        !tx.outputs.slice(count).every(o => o.lock.eq(walletLock)) ||
        !tx.outputs.slice(0,count).every(o => poolCodes.some(code => o.lock.codeHash === code.typeHash) && o.lock.hashType === "type")) return null;
    const type = tx.outputs[0].type;
    const asset = !type ? "ckb" : type.eq(profilePointsType(scope)) ? "points" : type.eq(QA_UDT_TYPE_SCRIPT) ? "qaudt" : null;
    if (!asset || tx.cellDeps.length !== (type ? 5 : 4)) return null;
    return {tx,count,asset,number:row.blockNumber,blockHash:result.blockHash} as const;
  }));
  const required = new Set<ccc.Hex>();
  const tasks = [];
  for (const candidate of results) {
    if (!candidate) continue;
    const {tx,count,asset,number,blockHash} = candidate;
    const dep = tx.cellDeps[tx.cellDeps.length-3].outPoint;
    const points = tx.inputs.map(i => i.previousOutput);
    const parents = [...new Set([...points,dep].map(p=>p.txHash))];
    for (const hash of parents) if (!transactions.has(hash)) required.add(hash);
    if (required.size > MAX_PARENTS) break;
    tasks.push((async () => {
      const [header,records] = await Promise.all([
        request("header:"+number,()=>client.getHeaderByNumberNoCache(number)),
        Promise.all(parents.map(lookup)),
      ]);
      const occurredAt = Number(header?.timestamp);
      if (!header || header.number !== number || header.hash !== blockHash ||
          !Number.isSafeInteger(occurredAt) || occurredAt <= 0 || occurredAt > 8_640_000_000_000_000) return null;
      // A confirmed transaction commits to the exact raw hashes and indexes
      // of its inputs and code dependencies, including its historical Protocol.
      const parentsByHash = new Map<ccc.Hex,ccc.Transaction>();
      for (const [i,r] of records.entries()) {
        if (!r || r.status !== "committed" || r.blockNumber == null || r.blockNumber > number ||
            r.transaction.hash() !== parents[i]) return null;
        parentsByHash.set(parents[i],r.transaction);
      }
      const resolve = (p:ccc.OutPoint) => output(parentsByHash.get(p.txHash)!,Number(p.index));
      if ([...points,dep].some(p=>p.index >= BigInt(parentsByHash.get(p.txHash)!.outputs.length))) return null;
      const inputs = points.map(resolve);
      const amount = verifiedAmount(scope.protocolHash,walletLock,tx,resolve(dep),inputs,count,asset);
      if (!amount) return null;
      const source = await sourceFor(points.slice(0,count).map(outPoint => ({outPoint,asset})), undefined, number);
      if (signal?.aborted) throw discoveryAbortError();
      const hash = tx.hash();
      const reward: ProfileRewardRow = {id:hash, transactionHash:hash, occurredAt, amount, assetLabel:LABEL[asset],
        amountLabel:asset === "ckb" ? ccc.fixedPointToString(amount) + " tCKB" : undefined,
        explorerUrl:"https://pudge.explorer.nervos.org/transaction/" + hash,
        campaignId:source?.campaignId ?? null, campaignTitle:source?.campaignTitle ?? "Quest reward claimed"};
      return reward;
    })());
  }
  return (await Promise.all(tasks)).filter((v):v is ProfileRewardRow=>v!==null);
}
