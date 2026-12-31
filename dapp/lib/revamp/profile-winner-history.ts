import {ccc} from "@ckb-ccc/connector-react";
import mixedTest from "@/config/reward-workflow-mixed-test.json";
import {CampaignData, ProtocolData} from "ssri-ckboost/types";
import {discoveryCampaignId} from "./discovery-cells";
import {coalesceDiscoveryRead, discoveryAbortError, runDiscoveryRequest} from "./discovery-loader";
import {profilePointsType, type ProfileReadScope, type ProfileRewardRow} from "./profile-model";
import {REWARD_QA_PROFILE, REWARD_QA_PROTOCOL} from "./reward-qa-scope";
import {assertWorkflowBinding, rewardWorkflowPoolScript, WORKFLOW_CODE, workflowCellJson} from "./reward-workflow-code";
import {validateWorkflowClaim} from "./reward-workflow-claims";
import {decodeRewardWorkflow, workflowReserved, workflowTotals} from "./reward-workflow-codec";
import {validateWorkflowQaudt} from "./reward-workflow-qaudt";
import {workflowTokenLabel, workflowTokenScript, type WorkflowTokenKind} from "./reward-workflow-token";

// The wallet index is shared with task claims. Intersect it with the workflow
// index before loading any bodies. Older active wallets get one extra page.
const FIRST_PAGE = 20, EXTRA_PAGE = 108, WORKFLOW_PAGE = 64, MAX_CANDIDATES = 12;
const PLACES = ["Unranked", "1st place", "2nd place", "3rd place"];
type WinnerAsset = "ckb" | WorkflowTokenKind;

function inScope(scope: ProfileReadScope) {
  try {
    const qa = assertWorkflowBinding();
    return scope.network === "testnet" && scope.client.addressPrefix === "ckt" &&
      scope.client.url.replace(/\/$/, "") === qa.rpcUrl.replace(/\/$/, "") &&
      scope.protocolHash === REWARD_QA_PROTOCOL && scope.protocolCell.cellOutput.type?.eq(qa.protocol.typeScript) &&
      scope.protocolCell.cellOutput.lock.eq(qa.sources.protocolManifest.protocolLockScript as ccc.ScriptLike) &&
      scope.protocolCell.outputData === ccc.hexFrom(ProtocolData.encode(scope.protocol)) &&
      scope.walletLock.hash() === scope.lockHash &&
      ccc.Address.from({script:scope.walletLock, prefix:"ckt"}).toString() === scope.address;
  } catch { return false; }
}

// On both supported claim paths the first output is the continuing state.
// A refund can also produce a payout, but never changes a claimed flag.
function claimAsset(tx: ccc.Transaction, scope: ProfileReadScope): WinnerAsset | false {
  const token = tx.inputs.length === 3;
  const state = tx.outputs[0];
  const mixed = token && state?.lock.hash() === mixedTest.stateTypeHash;
  const code = mixed ? mixedTest : WORKFLOW_CODE;
  if ((!token && tx.inputs.length !== 2) || (tx.outputs.length !== (token ? 4 : 2) && !(mixed && tx.outputs.length === 3)) ||
      tx.cellDeps.length !== (token ? 6 : 5) || !tx.cellDeps[0].outPoint.eq(code.codeOutPoint) ||
      !state.type?.eq(state.lock) || state.lock.hashType !== "data2" ||
      state.lock.codeHash !== code.codeDataHash || !tx.outputs[token ? 2 : 1].lock.eq(scope.walletLock) ||
      tx.witnesses.length !== tx.inputs.length || tx.witnesses.slice(0,-1).some(w => w !== "0x")) return false;
  try {
    const witness = ccc.WitnessArgs.fromBytes(tx.witnesses[tx.inputs.length - 1]);
    if (!witness.lock || ccc.bytesFrom(witness.lock).length !== 85 ||
        (witness.inputType && witness.inputType !== "0x") || (witness.outputType && witness.outputType !== "0x")) return false;
    const after = decodeRewardWorkflow(tx.outputsData[0]);
    if (!after.concluded || !after.awards.some(a => a.claimed && a.lock === ccc.hexFrom(scope.walletLock.toBytes()))) return false;
    if (!token) return "ckb";
    // With only tCKB left the wallet has a single plain output. The original
    // Points escrow is still input and output 1 even when it contains zero.
    const type = mixed && tx.outputs.length === 3 ? tx.outputs[1].type : tx.outputs[2].type;
    if (!type || !tx.outputs[1].type?.eq(type)) return false;
    if (!mixed && type.eq(workflowTokenScript("qaudt"))) return "qaudt";
    // Both the active profile and the historical Protocol used by the
    // transaction must authorize the same independent QA Points script.
    return type.eq(workflowTokenScript("points")) && type.eq(profilePointsType(scope)) ? "points" : false;
  } catch { return false; }
}

function verifiedRow(scope: ProfileReadScope, tx: ccc.Transaction, asset: WinnerAsset, occurredAt: number,
  inputs: ccc.Cell[], protocol: ccc.Cell, campaign: ccc.Cell): ProfileRewardRow | null {
  try {
    const campaignId = discoveryCampaignId(campaign, {protocolTypeHash:scope.protocolHash,
      campaignCodeHash:ccc.hexFrom(scope.protocol.protocol_config.script_code_hashes.ckb_boost_campaign_type_code_hash)});
    const campaignData = CampaignData.decode(campaign.outputData);
    const campaignTitle = campaignData.metadata.title;
    if (!campaignId || !campaignTitle.trim()) return null;

    const pool = inputs[0], funds = inputs[inputs.length - 1];
    const before = decodeRewardWorkflow(pool.outputData), after = decodeRewardWorkflow(tx.outputsData[0]);
    const awards = after.awards.filter((award,i) => award.claimed && !before.awards[i].claimed);
    const actorLock = ccc.hexFrom(scope.walletLock.toBytes());
    if (!awards.length || awards.some(a => a.lock !== actorLock ||
        !campaignData.quests.some(q => Number(q.quest_id) === a.quest))) return null;

    const index = asset === "ckb" ? 0 : before.assets.indexOf(ccc.hexFrom(workflowTokenScript(asset).toBytes()));
    if (index < 0) return null;
    const amount = awards.reduce((total,a) => total + a.amounts[index], 0n);
    const mixed = asset === "points" && campaignId === mixedTest.campaignTypeId;
    const native = mixed ? awards.reduce((total,a) => total + a.amounts[0], 0n) : 0n;
    if (amount <= 0n && native <= 0n) return null;
    const fee = inputs.reduce((total,c) => total + c.cellOutput.capacity, 0n) - tx.getOutputsCapacity();
    const hash = tx.hash();
    const common = {
      profileHash:REWARD_QA_PROFILE, campaignTypeId:campaignId, campaignTitle, actorLock, actorLockHash:scope.lockHash,
      protocol:workflowCellJson(protocol), campaign:workflowCellJson(campaign), pool:workflowCellJson(pool),
      funds:workflowCellJson(funds), transactionHex:ccc.hexFrom(tx.toBytes()), transactionHash:hash, feeShannons:String(fee),
    };
    // These validators deterministically reconstruct the complete transaction,
    // including the deployed pool seed, quest balances, frozen recipients,
    // wallet change, dependency order and the exclusion of organizer payouts.
    if (asset !== "ckb") {
      validateWorkflowQaudt({
        ...common, schema:"ckboost-workflow-qaudt-prepared/v1", operation:"claim", quest:0,
        ...(asset === "points" ? {tokenKind:asset} : {}),
        ...(mixed ? {nativeClaimShannons:String(native)} : {}),
        tokens:[], escrow:workflowCellJson(inputs[1]), amountUnits:String(amount),
        balanceBefore:String(workflowTotals(before)[index]), balanceAfter:String(workflowTotals(after)[index]),
        reservedUnits:String(workflowReserved(before).reduce((total,balances) => total + balances[index], 0n)),
        newStorageShannons:amount > 0n ? String(tx.outputs[2].capacity) : "0",
      });
    } else {
      validateWorkflowClaim({
        ...common, schema:"ckboost-workflow-claim-native-prepared/v1", address:scope.address, amountShannons:String(amount),
        stateTypeHash:pool.cellOutput.lock.hash(), sourceOutPoint:ccc.hexFrom(pool.outPoint.toBytes()),
        poolStorageShannons:String(pool.cellOutput.capacity - workflowTotals(before)[0]),
      });
    }
    const ranks = new Set(awards.map(a => a.rank));
    const rewardLabel = ranks.size === 1 ? PLACES[awards[0].rank] + " · Winner reward" : "Winner rewards";
    const nativeOnly = asset === "ckb" || (mixed && amount === 0n);
    return {
      id:hash, transactionHash:hash, campaignId, campaignTitle, rewardLabel, occurredAt, amount:amount || native,
      assetLabel:nativeOnly ? "tCKB" : workflowTokenLabel(asset),
      amountLabel:mixed ? ccc.fixedPointToString(native) + " tCKB" + (amount ? ` + ${amount} ${amount === 1n ? "Point" : "Points"}` : "") :
        asset === "ckb" ? ccc.fixedPointToString(amount) + " tCKB" : undefined,
      explorerUrl:"https://pudge.explorer.nervos.org/transaction/" + hash,
    };
  } catch { return null; }
}

export async function readWinnerClaimHistory(scope: ProfileReadScope, signal?: AbortSignal): Promise<ProfileRewardRow[]> {
  if (signal?.aborted) throw discoveryAbortError();
  if (!inScope(scope)) return [];
  const {client,walletLock} = scope;
  const request = <T>(key:string, load:()=>Promise<T>) => runDiscoveryRequest(client,
    () => coalesceDiscoveryRead(client, "task-claims:" + key, load), {signal});
  const wallet = {script:walletLock,scriptType:"lock",scriptSearchMode:"exact",groupByTransaction:true} as const;
  const mixedApproved = scope.protocol.campaigns_approved.some(id => ccc.hexFrom(id) === mixedTest.campaignTypeId);
  const [first,workflow,tip,mixed] = await Promise.all([
    request(scope.lockHash, () => client.findTransactionsPaged(wallet,"desc",FIRST_PAGE)),
    request("winner-index", () => client.findTransactionsPaged({
      script:{codeHash:WORKFLOW_CODE.codeDataHash,hashType:"data2",args:"0x"},
      scriptType:"type",scriptSearchMode:"prefix",groupByTransaction:true,
    },"desc",WORKFLOW_PAGE)),
    request("tip", () => client.getTipHeader()),
    mixedApproved ? request("winner-index:" + mixedTest.stateTypeHash, () => client.findTransactionsPaged({
      script:rewardWorkflowPoolScript(ccc.Script.fromBytes(mixedTest.campaignType)),
      scriptType:"type",scriptSearchMode:"exact",groupByTransaction:true,
    },"desc",WORKFLOW_PAGE)) : null,
  ]);
  const changes = new Map<ccc.Hex,bigint>();
  for (const row of [...workflow.transactions.slice(0,WORKFLOW_PAGE), ...(mixed?.transactions.slice(0,WORKFLOW_PAGE) ?? [])]) {
    if (row.blockNumber + 5n <= tip.number && row.cells.some(c => c.isInput && c.cellIndex === 0n) &&
        row.cells.some(c => !c.isInput && c.cellIndex === 0n)) changes.set(row.txHash,row.blockNumber);
  }
  if (!changes.size) return [];
  const rows = first.transactions.slice(0,FIRST_PAGE);
  if (rows.length === FIRST_PAGE && first.lastCursor && [...changes.values()].some(n => n <= rows[FIRST_PAGE-1].blockNumber)) {
    const more = await request("winner-index:" + scope.lockHash + ":" + first.lastCursor,
      () => client.findTransactionsPaged(wallet,"desc",EXTRA_PAGE,first.lastCursor));
    rows.push(...more.transactions.slice(0,EXTRA_PAGE));
  }
  const candidates = new Map<ccc.Hex,bigint>();
  for (const row of rows) {
    if (changes.get(row.txHash) !== row.blockNumber) continue;
    const inputs = row.cells.filter(c => c.isInput), outputs = row.cells.filter(c => !c.isInput);
    if (inputs.length !== 1 || !(inputs[0].cellIndex === 1n && outputs.length === 1 && outputs[0].cellIndex === 1n ||
        inputs[0].cellIndex === 2n && outputs.some(c => c.cellIndex === 2n) &&
        ((outputs.length === 2 && outputs.some(c => c.cellIndex === 3n)) || (mixedApproved && outputs.length === 1)))) continue;
    candidates.set(row.txHash,row.blockNumber);
    if (candidates.size === MAX_CANDIDATES) break;
  }

  const transactions = new Map<ccc.Hex,Promise<ccc.ClientTransactionResponse | undefined>>();
  function lookup(hash:ccc.Hex) {
    if (!transactions.has(hash)) transactions.set(hash,request(hash, () => client.getTransactionNoCache(hash)));
    return transactions.get(hash)!;
  }
  const results = await Promise.all([...candidates].map(async ([hash,height]) => {
    const record = await lookup(hash);
    if (!record || record.status !== "committed" || !record.blockHash ||
        record.blockNumber !== height || record.transaction.hash() !== hash) return null;
    const tx = record.transaction;
    const asset = claimAsset(tx,scope);
    if (!asset) return null;
    const points = [...tx.inputs.map(i => i.previousOutput),tx.cellDeps[1].outPoint,tx.cellDeps[2].outPoint];
    const [header,parents] = await Promise.all([
      request("header:" + height, () => client.getHeaderByNumberNoCache(height)),
      Promise.all(points.map(p => lookup(p.txHash))),
    ]);
    const occurredAt = Number(header?.timestamp);
    if (!header || header.number !== height || header.hash !== record.blockHash ||
        !Number.isSafeInteger(occurredAt) || occurredAt <= 0 || occurredAt > 8_640_000_000_000_000) return null;
    const cells: ccc.Cell[] = [];
    for (const [i,p] of points.entries()) {
      const parent = parents[i];
      if (!parent || parent.status !== "committed" || parent.blockNumber == null || parent.blockNumber > height ||
          parent.transaction.hash() !== p.txHash || p.index >= BigInt(parent.transaction.outputs.length)) return null;
      const index = Number(p.index);
      cells.push(ccc.Cell.from({outPoint:p,cellOutput:parent.transaction.outputs[index],outputData:parent.transaction.outputsData[index]}));
    }
    const n = tx.inputs.length;
    return verifiedRow(scope,tx,asset,occurredAt,cells.slice(0,n),cells[n],cells[n+1]);
  }));
  return results.filter((row): row is ProfileRewardRow => row !== null);
}
