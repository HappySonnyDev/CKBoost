import {ccc} from "@ckb-ccc/connector-react";
import {decodeClaimablePoolData} from "ckb-claimable-pool-lock";
import {CampaignData, ProtocolData} from "ssri-ckboost/types";
import {verifyCampaignOwnership} from "./campaign-permissions";
import {readPublishedPool} from "./campaign-results";
import {readCreationAuthorization} from "./creation-authorization";
import {readDiscoveryCampaignExact} from "./discovery-cells";
import {runDiscoveryRequest} from "./discovery-loader";
import {makeProfileReadScope, profilePointsType, type ProfileReadScope} from "./profile-model";
import {taskPoolSources, type TaskPoolLookup, type TaskPoolSource} from "./profile-task-history";
import {QA_UDT_TYPE_SCRIPT} from "./qa-udt-setup";
import {recoveryPoolCodes} from "./reward-pool-deployment";
import type {ManagedPool, PoolAsset, PoolGuard, PoolMember, PoolScope} from "./reward-pool-model";
import {assertRewardQaRuntime, assertRewardQaScope, REWARD_QA_PROTOCOL} from "./reward-qa-scope";
import {sameWorkflowCell, workflowCheck as check, workflowCurrent as active} from "./reward-workflow-code";

type PoolRow = {pool:ManagedPool;users:ccc.Hex[]};
const key = (cell: ccc.Cell) => cell.outPoint.txHash + ":" + cell.outPoint.index;

function requireClient(client: ccc.Client) {
  const runtime = assertRewardQaRuntime();
  check(client.addressPrefix === "ckt" && client.url.replace(/\/$/, "") === runtime.rpcUrl.replace(/\/$/, ""),
    "Use the independent QA Testnet to manage reward pools.");
  return runtime;
}

/** A deadline or campaign status cannot establish that the results were published. */
export async function readManagedCampaign(client: ccc.Client, protocolCell: ccc.Cell, campaignId: string, current: PoolGuard) {
  active(current);
  const runtime = requireClient(client);
  const protocol = ProtocolData.decode(protocolCell.outputData);
  const campaignCodeHash = ccc.hexFrom(protocol.protocol_config.script_code_hashes.ckb_boost_campaign_type_code_hash);
  check(protocolCell.cellOutput.type?.hash() === REWARD_QA_PROTOCOL &&
    protocolCell.cellOutput.lock.eq(runtime.sources.protocolManifest.protocolLockScript as ccc.ScriptLike) &&
    ccc.hexFrom(ProtocolData.encode(protocol)) === protocolCell.outputData &&
    campaignCodeHash === runtime.current.testnet.ckboostCampaignType?.typeHash &&
    protocol.campaigns_approved.some(id => ccc.hexFrom(id) === campaignId),
    "This campaign is not approved by the independent QA Protocol.");
  const campaign = await readDiscoveryCampaignExact(client, {protocolTypeHash:REWARD_QA_PROTOCOL, campaignCodeHash}, campaignId);
  active(current);
  check(campaign && verifyCampaignOwnership({cell:campaign,campaignTypeId:campaignId,campaignTypeCodeHash:campaignCodeHash,
    protocolTypeHash:REWARD_QA_PROTOCOL,protocolLockCodeHash:runtime.current.testnet.ckboostProtocolLock!.typeHash,
    protocolLockHashType:protocolCell.cellOutput.lock.hashType}) &&
    ccc.hexFrom(CampaignData.encode(CampaignData.decode(campaign.outputData))) === campaign.outputData &&
    sameWorkflowCell(await client.getCellLiveNoCache(campaign.outPoint,true,true),campaign),
    "The current QA campaign could not be verified. Refresh before recovering.");
  active(current);
  const published = await readPublishedPool(client,protocolCell,campaign,campaignId,current);
  active(current);
  return {campaign, concluded:published?.state.concluded === true};
}

export async function readPoolParent(p: ccc.OutPoint, blockNumber: bigint, lookup: TaskPoolLookup) {
  const record = await lookup(p.txHash);
  if (!record || record.status !== "committed" || record.blockNumber == null || record.blockNumber > blockNumber ||
      record.transaction.hash() !== p.txHash || p.index >= BigInt(record.transaction.outputs.length)) return;
  return ccc.Cell.from({outPoint:p,cellOutput:record.transaction.outputs[Number(p.index)],
    outputData:record.transaction.outputsData[Number(p.index)]});
}

// The original lock is shared across deployments. Even a matching recycler
// and an exact asset are insufficient: prove the historical QA Protocol dep,
// the actual campaign approval transition and the approving wallet input.
async function approvedByWallet(scope: ProfileReadScope, source: TaskPoolSource, lookup: TaskPoolLookup) {
  const approval = await lookup(source.approval);
  if (!approval || approval.blockNumber == null) return false;
  const {transaction:tx, blockNumber} = approval;
  // The approval builder adds the campaign executable then the Protocol.
  // Its historical code outpoint can differ after an in-place code upgrade.
  const protocolDep = tx.cellDeps[1];
  if (protocolDep?.depType !== "code" || !tx.inputs.length || tx.inputs.length > 64) return false;
  const parents = await Promise.all([protocolDep.outPoint,...tx.inputs.map(i => i.previousOutput)]
    .map(p => readPoolParent(p,blockNumber,lookup)));
  const [protocol,...inputs] = parents;
  const campaigns = inputs.filter(c => c?.cellOutput.type?.eq(source.campaign.cellOutput.type!));
  const previous = campaigns[0];
  if (inputs.some(c => !c) || !inputs.some(c => c?.cellOutput.lock.eq(scope.walletLock)) ||
      !protocol?.cellOutput.type?.eq(scope.protocolCell.cellOutput.type!) ||
      !protocol.cellOutput.lock.eq(scope.protocolCell.cellOutput.lock) || campaigns.length !== 1 ||
      !previous?.cellOutput.lock.eq(source.campaign.cellOutput.lock)) return false;
  try {
    const data = ProtocolData.decode(protocol.outputData);
    if (ccc.hexFrom(ProtocolData.encode(data)) !== protocol.outputData ||
        !data.campaigns_approved.some(id => ccc.hexFrom(id) === source.campaignId)) return false;
    const before = CampaignData.decode(previous.outputData);
    const after = CampaignData.decode(source.campaign.outputData);
    const prior = before.quests.filter(q => Number(q.quest_id) === source.questId);
    if (prior.length !== 1 || ccc.hexFrom(CampaignData.encode(before)) !== previous.outputData) return false;
    const accepted = after.quests.find(q => Number(q.quest_id) === source.questId)!.accepted_submission_user_type_ids;
    const expected = new Set(prior[0].accepted_submission_user_type_ids.map(v => ccc.hexFrom(v)));
    for (const id of source.users) {
      if (expected.has(id)) return false;
      expected.add(id);
    }
    return accepted.length === expected.size && accepted.every(id => expected.has(ccc.hexFrom(id)));
  } catch { return false; }
}

function toPool(source: TaskPoolSource, cell: ccc.Cell, asset: PoolAsset, concluded: boolean): ManagedPool {
  const before = decodeClaimablePoolData(source.origin.outputData);
  const {remainingAmount:remaining, entries} = decodeClaimablePoolData(cell.outputData);
  const owed = new Map(entries.map(e => [ccc.hexFrom(e.claimantLockHash),ccc.numFrom(e.amount)]));
  const members: PoolMember[] = before.entries.map(entry => {
    const lockHash = ccc.hexFrom(entry.claimantLockHash), amount = ccc.numFrom(entry.amount);
    const claimed = !owed.has(lockHash);
    check(claimed || owed.get(lockHash) === amount, "A reward allocation changed during claim verification.");
    owed.delete(lockHash);
    return {lockHash,amount,claimed};
  });
  const storage = cell.cellOutput.capacity - (asset === "ckb" ? remaining : 0n);
  check(!owed.size && storage === source.origin.cellOutput.capacity - (asset === "ckb" ? before.remainingAmount : 0n),
    "The original reward pool storage or allocation changed.");
  const {campaignId,campaignTitle,questId,questTitle} = source;
  return {id:key(cell),campaignId,campaignTitle,questId,questTitle,cell,asset,remaining,storage,concluded,members,
    claimed:members.length - entries.length,total:members.length};
}

// Names are optional labels, never evidence of a claimant or a recycler.
// Match the actual lock rather than assuming that profile and pool order agree.
async function addNames(scope: ProfileReadScope, rows: PoolRow[], current: PoolGuard) {
  const {checkedWorkflowWinner,loadWorkflowWinnerUser} = await import("./reward-workflow-conclusion");
  const names = new Map<ccc.Hex,{lockHash:ccc.Hex; name:string; address:string}>();
  const ids = [...new Set(rows.flatMap(r => r.users))].slice(0,100);
  for (let i=0; i<ids.length; i+=4) {
    active(current);
    await Promise.all(ids.slice(i,i+4).map(async id => {
      try {
        const cell = await loadWorkflowWinnerUser(scope.client,scope.protocolCell,id,current);
        if (!cell) return;
        const {name} = checkedWorkflowWinner(scope.protocolCell,id,cell);
        names.set(id,{name,lockHash:cell.cellOutput.lock.hash(),address:ccc.Address.fromScript(cell.cellOutput.lock,scope.client).toString()});
      } catch { /* Missing profiles leave the verified lock hash visible. */ }
    }));
  }
  for (const {pool,users} of rows) for (const member of pool.members) {
    const matches = users.map(id => names.get(id)).filter(profile => profile?.lockHash === member.lockHash);
    if (matches.length === 1) Object.assign(member,matches[0]);
  }
}

/** Both live balances and historical recoveries use the same verified wallet
 * and approval chain. Spent historical inputs never need to be live today. */
export async function openPoolReader(request: PoolScope, current: PoolGuard) {
  active(current);
  const {signer,actor,campaignId} = request;
  const client = signer.client;
  const runtime = requireClient(client);
  const snapshot = await readCreationAuthorization(signer,undefined,current);
  assertRewardQaScope(snapshot);
  const wallet = (await signer.getRecommendedAddressObj()).script;
  active(current);
  check(snapshot.client === client && snapshot.signer === signer && snapshot.lockHash === actor &&
    wallet.hash() === actor && (campaignId == null || /^0x[0-9a-f]{64}$/.test(campaignId)),
    "The connected recycler or campaign changed. Refresh reward pools.");
  const scope = makeProfileReadScope(client,snapshot.protocolCell,ccc.Address.fromScript(wallet,client),"testnet");
  const points = profilePointsType(scope);
  check(points.codeHash === runtime.current.testnet.ckboostPointsUdt?.typeHash &&
    sameWorkflowCell(await client.getCellLiveNoCache(scope.protocolCell.outPoint,true,true),scope.protocolCell),
    "The QA Protocol or Points asset changed. Refresh reward pools.");
  active(current);

  const records = new Map<ccc.Hex,ReturnType<TaskPoolLookup>>();
  const lookup: TaskPoolLookup = hash => {
    active(current);
    if (!records.has(hash)) {
      check(records.size < 1024,"The reward history exceeds the QA verification limit.");
      records.set(hash,runDiscoveryRequest(client,() => {
        active(current);
        return client.getTransactionNoCache(hash);
      }));
    }
    return records.get(hash)!;
  };
  const resolve = taskPoolSources(scope,lookup,current,true);
  async function sourceFor(cell: ccc.Cell, asset: PoolAsset, ceiling?: bigint) {
    const source = await resolve([{outPoint:cell.outPoint,asset}],undefined,ceiling);
    if (source && sameWorkflowCell(source.latest,cell) && await approvedByWallet(scope,source,lookup)) return source;
  }
  async function finish() {
    active(current);
    check((await signer.getRecommendedAddressObj()).script.eq(wallet) && signer.client === client,
      "The connected recycler changed. Refresh reward pools.");
    active(current);
  }
  return {scope,points,lookup,sourceFor,finish,snapshot};
}

/** Only live completion rewards for the connected recycler. No winner funds,
 * other QA namespaces, or unverified standalone cells enter this result. */
export async function readManagedPools(request: PoolScope, current: PoolGuard, resolveNames = true): Promise<ManagedPool[]> {
  return (await readPoolSelection(request, current, undefined, resolveNames)).pools;
}

/** Rebuild the selected rows from the wallet index, never from the displayed
 * cells. Keep both deployment scans and all proofs for each selected pool. */
export async function readPoolSelection(request: PoolScope, current: PoolGuard, selected?: ReadonlySet<string>, resolveNames = false) {
  const {scope,points,sourceFor,finish,snapshot} = await openPoolReader(request,current);
  const {client} = scope, {campaignId} = request;
  const candidates = new Map<string,{cell:ccc.Cell;asset:PoolAsset}>();
  for (const pin of recoveryPoolCodes()) {
    const script = ccc.Script.from({codeHash:pin.typeHash,hashType:"type",args:scope.lockHash});
    const page = await client.findCellsPaged({script,scriptType:"lock",scriptSearchMode:"exact",withData:true},"asc",129);
    active(current);
    check(page.cells.length <= 128,"The wallet exceeds the QA pool scan limit. No partial balance was loaded.");
    for (const cell of page.cells) {
      const {lock,type} = cell.cellOutput;
      if (!lock.eq(script) || cell.outputData.length > 128_002) continue;
      const asset = !type ? "ckb" : type.eq(points) ? "points" : type.eq(QA_UDT_TYPE_SCRIPT) ? "qaudt" : null;
      if (!asset) continue;
      const previous = candidates.get(key(cell));
      check(!previous || sameWorkflowCell(previous.cell,cell),"The reward pool index disagrees about a live cell.");
      candidates.set(key(cell),{cell,asset});
    }
  }

  const approved = new Set(scope.protocol.campaigns_approved.map(id => ccc.hexFrom(id)));
  const campaigns = new Map<string,ReturnType<typeof readManagedCampaign>>();
  const rows: PoolRow[] = [];
  const checked = new Set<string>();
  const entries = [...candidates.values()].filter(({cell}) => !selected || selected.has(key(cell)));
  for (let i=0; i<entries.length; i+=4) {
    active(current);
    const batch = await Promise.all(entries.slice(i,i+4).map(async ({cell,asset}) => {
      const source = await sourceFor(cell,asset);
      if (!source || !approved.has(ccc.hexFrom(source.campaignId)) || (campaignId && source.campaignId !== campaignId)) return;
      active(current);
      const origin = key(source.origin);
      check(!checked.has(origin),"Multiple live cells refer to the same reward pool.");
      checked.add(origin);
      const id = source.campaignId;
      if (!campaigns.has(id)) campaigns.set(id,readManagedCampaign(client,scope.protocolCell,id,current));
      const [{campaign,concluded},live] = await Promise.all([campaigns.get(id)!,client.getCellLiveNoCache(cell.outPoint,true,true)]);
      active(current);
      check(campaign.cellOutput.type?.eq(source.campaign.cellOutput.type!) && campaign.cellOutput.lock.eq(source.campaign.cellOutput.lock)
        && sameWorkflowCell(live,cell),"The campaign or a reward pool changed. Refresh before recovering.");
      return {pool:toPool(source,cell,asset,concluded),users:source.users};
    }));
    for (const row of batch) if (row) rows.push(row);
  }
  if (resolveNames && rows.length) await addNames(scope,rows,current);
  await finish();
  return {snapshot, pools:rows.map(({pool}) => pool)};
}
