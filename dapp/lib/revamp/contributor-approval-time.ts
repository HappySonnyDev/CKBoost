import {ccc} from "@ckb-ccc/connector-react";
import {CampaignData, ConnectedTypeID, TransactionRecipe} from "ssri-ckboost/types";
import type {CampaignDisplay} from "@/lib/utils/campaign-utils";
import type {ContributorIdentity} from "./contributor-data";
import type {ReviewDataset} from "./use-submission-review";
import {getCreationCapabilities} from "./creation-authorization";
import {assertRewardQaScope} from "./reward-qa-scope";
import {coalesceDiscoveryRead, runDiscoveryRequest} from "./discovery-loader";
import {withProfileDeadline} from "./profile-model";

// One page of the exact campaign type, never a scan of all funding inputs.
const HISTORY_LIMIT = 9;
const APPROVE = ccc.hexFrom(ccc.bytesFrom("CKBoostCampaign.approve_completion", "utf8"));

function approvals(data: ccc.Hex, user: ccc.Hex) {
  const campaign = CampaignData.decode(data);
  if (ccc.hexFrom(CampaignData.encode(campaign)) !== data) throw new Error("Invalid campaign data");
  const result = new Map<number, boolean>();
  for (const quest of campaign.quests) {
    const id = Number(quest.quest_id);
    const count = quest.accepted_submission_user_type_ids.filter(value => ccc.hexFrom(value) === user).length;
    if (result.has(id) || count > 1) throw new Error("Ambiguous quest approval");
    result.set(id, count === 1);
  }
  return result;
}

// An ordinary edit, creation with pre-populated IDs or a recipe for a different
// quest is not evidence that the reviewer approved this contributor.
export function approvedBy(tx: ccc.Transaction, index: number, quest: number, user: ccc.Hex) {
  try {
    // Completing a wallet transaction can move the recipe after the input
    // witnesses. Its referenced output must still be this exact campaign.
    const candidates = new Set([index, tx.inputs.length]);
    const outputs = [...candidates].flatMap(position => {
      const witness = tx.witnesses[position];
      if (!witness || witness === "0x") return [];
      const data = ccc.WitnessArgs.fromBytes(witness).outputType;
      return data && data !== "0x" ? [data] : [];
    });
    if (outputs.length !== 1) return false;
    const [raw] = outputs;
    const recipe = TransactionRecipe.decode(raw);
    const [output, id, users] = recipe.arguments;
    return ccc.hexFrom(TransactionRecipe.encode(recipe)) === raw && ccc.hexFrom(recipe.method_path) === APPROVE &&
      recipe.arguments.length === 3 && Number(output.arg_type) === 2 &&
      ccc.hexFrom(output.data) === ccc.hexFrom(ccc.numLeToBytes(index, 4)) &&
      Number(id.arg_type) === 0 && ccc.hexFrom(id.data) === ccc.hexFrom(ccc.numLeToBytes(quest, 4)) &&
      Number(users.arg_type) === 0 && ccc.mol.Byte32Vec.decode(users.data).filter(value => ccc.hexFrom(value) === user).length === 1;
  } catch { return false; }
}

/** Keys are on-chain quest IDs, values are canonical CKB block timestamps in ms.
 * The UI can still show approval without a date if provenance is unavailable. */
export async function readContributorApprovalTimes(
  campaign: CampaignDisplay,
  identity: ContributorIdentity,
): Promise<Record<number, number>> {
  try {
    const {userTypeId: user, userCell, protocolHash, signer} = identity;
    const cell = campaign.cell, type = cell.cellOutput.type, userType = userCell?.cellOutput.type;
    if (!campaign.typeId || !user || !userCell || type?.hashType !== "type" || userType?.hashType !== "type" ||
      userCell.cellOutput.lock.hash() !== identity.lockHash ||
      type.args !== ccc.hexFrom(ConnectedTypeID.encode({type_id:campaign.typeId, connected_key:protocolHash})) ||
      userType.args !== ccc.hexFrom(ConnectedTypeID.encode({type_id:user, connected_key:protocolHash}))) return {};

    return readApprovalTransitions(signer.client, cell, user);
  } catch { return {}; }
}

// Scope positive results to one authorized queue. Refreshing it or switching
// accounts discards the cache, even when the same quest and contributor recur.
const reviewTimes = new WeakMap<ReviewDataset, Map<string, number>>();

export async function readReviewApprovalTime(
  dataset: ReviewDataset, questId: number, userTypeId: string, signal: AbortSignal,
): Promise<number | undefined> {
  try {
    const {signer, context, campaignTypeId, submissions} = dataset;
    if (signal.aborted || !context.capabilities.canViewSubmissions || !signer ||
      !Number.isSafeInteger(questId) || questId < 0 || !/^0x[0-9a-f]{64}$/i.test(userTypeId)) return;
    const {protocolCell, protocolData, campaignCell, campaignData, lockHash} = context;
    const runtime = assertRewardQaScope({...context, campaignTypeId, signer, client:signer.client});
    if (signer.client.url.replace(/\/$/, "") !== runtime.rpcUrl.replace(/\/$/, "") ||
      !getCreationCapabilities(lockHash, protocolCell, protocolData,
        {id:campaignTypeId, cell:campaignCell, data:campaignData}).canViewSubmissions) return;
    const user = ccc.hexFrom(userTypeId);
    if (!submissions.get(questId)?.some(row => Number(row.quest_id) === questId &&
      row.userTypeId.toLowerCase() === user && ccc.hexFrom(row.campaign_type_id) === campaignTypeId.toLowerCase())) return;
    const key = `${questId}:${user}`;
    const cache = reviewTimes.get(dataset) ?? new Map<string, number>();
    if (cache.has(key)) return cache.get(key);
    reviewTimes.set(dataset, cache);
    const time = (await readApprovalTransitions(signer.client, campaignCell, user, questId, signal))[questId];
    if (signal.aborted || !time) return;
    cache.set(key, time);
    return time;
  } catch { return; }
}

async function readApprovalTransitions(
  client: ccc.Client, cell: ccc.Cell, user: ccc.Hex, selectedQuest?: number, parentSignal?: AbortSignal,
): Promise<Record<number, number>> {
  const result: Record<number, number> = {};
  try {
    const type = cell.cellOutput.type;
    if (!type) return {};
    const pending = new Set([...approvals(cell.outputData, user)]
      .filter(([id, accepted]) => accepted && (selectedQuest === undefined || id === selectedQuest))
      .map(([id]) => id));
    if (!pending.size) return {};
    await withProfileDeadline(async signal => {
      const read = <T>(key: string, load: () => Promise<T>) =>
        coalesceDiscoveryRead(client, "contributor-approval:" + key, () => runDiscoveryRequest(client, load, {signal}));
      const live = await read("live:" + cell.outPoint.txHash + ":" + cell.outPoint.index,
        () => client.getCellLiveNoCache(cell.outPoint, true));
      if (!live || !live.outPoint.eq(cell.outPoint) || !live.cellOutput.eq(cell.cellOutput) || live.outputData !== cell.outputData) return;
      const {transactions} = await read(type.hash(), () => client.findTransactionsPaged({
        script:type, scriptType:"type", scriptSearchMode:"exact", groupByTransaction:true,
      }, "desc", HISTORY_LIMIT));
      let point = cell.outPoint;
      let newer: {tx:ccc.Transaction; index:number; height:bigint; hash:ccc.Hex} | undefined;
      const headers = new Map<bigint, ccc.ClientBlockHeader>();
      const seen = new Set<ccc.Hex>();
      for (const row of transactions.slice(0, HISTORY_LIMIT)) {
        if (signal.aborted || seen.has(row.txHash) || row.txHash !== point.txHash) break;
        seen.add(row.txHash);
        const inputs = row.cells.filter(c => c.isInput), outputs = row.cells.filter(c => !c.isInput);
        if (inputs.length > 1 || outputs.length !== 1 || outputs[0].cellIndex !== point.index) break;
        const response = await read("tx:" + row.txHash, () => client.getTransactionNoCache(row.txHash));
        if (response?.status !== "committed" || !response.blockHash || response.blockNumber !== row.blockNumber) break;
        const tx = response.transaction, index = Number(point.index), output = tx.outputs[index];
        if (tx.hash() !== point.txHash || !output?.type?.eq(type) || !output.lock.eq(cell.cellOutput.lock) ||
          tx.outputs.filter(o => o.type?.eq(type)).length !== 1 ||
          (!newer && (!output.eq(cell.cellOutput) || tx.outputsData[index] !== cell.outputData))) break;
        const states = approvals(tx.outputsData[index], user);
        if (newer) {
          if (row.blockNumber > newer.height) break;
          for (const id of pending) {
            if (states.get(id) === true) continue;
            // Stop at the first discontinuity. Never skip backwards to an
            // unrelated acceptance after a quest was removed or recreated.
            pending.delete(id);
            if (states.get(id) !== false || !approvedBy(newer.tx, newer.index, id, user)) continue;
            const {height, hash} = newer;
            const header = headers.get(height) ?? await read("header:" + height, () => client.getHeaderByNumberNoCache(height));
            const ms = Number(header?.timestamp);
            if (!header || header.number !== height || header.hash !== hash || !Number.isSafeInteger(ms) ||
              ms <= 0 || !Number.isFinite(new Date(ms).getTime())) continue;
            headers.set(height, header);
            result[id] = ms;
          }
        }
        if (!pending.size || !inputs.length) break;
        const input = tx.inputs[Number(inputs[0].cellIndex)];
        if (!input) break;
        point = input.previousOutput;
        newer = {tx, index, height:row.blockNumber, hash:response.blockHash};
      }
    }, parentSignal, 12_000);
  } catch { /* Dates are optional. Keep only independently proven transitions. */ }
  return {...result};
}
