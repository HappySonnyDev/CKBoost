import {ccc} from "@ckb-ccc/connector-react";
import {ConnectedTypeID} from "ssri-ckboost/types";
import pools from "@/config/reward-workflow-pools.json";
import {getCreationCapabilities, type CreationAuthorizationSnapshot} from "./creation-authorization";
import {REVIEW_AUTH_TIMEOUT_MS, withReviewDeadline} from "./review-request";
import {assertRewardQaScope} from "./reward-qa-scope";
import {
  WORKFLOW_CODE, rewardWorkflowPoolScript, sameWorkflowCell, workflowCheck as check,
  workflowCurrent as current, workflowInitializationSeed,
} from "./reward-workflow-code";
import {decodeRewardWorkflow} from "./reward-workflow-codec";

const PAGE_SIZE = 64;
const SEED_END = 2 + 32 * 2; // 0x prefix and 32 bytes of hex

/** Only a published conclusion is permanent. Read and verification failures can be retried. */
export class CampaignConcludedError extends Error {
  readonly name = "CampaignConcludedError";
}

async function checkPools(client: ccc.Client, campaign: ccc.Cell, id: string, active: () => boolean) {
  // Pool args are [initialization seed, QA protocol hash, full campaign type hash].
  // A second seed changes the address but cannot make a published result disappear.
  const type = campaign.cellOutput.type!;
  const expected = rewardWorkflowPoolScript(type);
  const suffix = expected.args.slice(SEED_END);
  const owner = ccc.hexFrom(ConnectedTypeID.decode(campaign.cellOutput.lock.args).type_id);
  const registered = pools.pools.find(pool => pool.campaignTypeId === id.toLowerCase());
  const dedicated = !ccc.OutPoint.from(workflowInitializationSeed(type)).eq(WORKFLOW_CODE.initializationSeed);
  const query = {
    script: {codeHash: expected.codeHash, hashType: expected.hashType, args: "0x"},
    scriptType: "type", scriptSearchMode: "prefix", withData: true,
  } as const;
  const seen = new Set<string>();
  const matched = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < 8; page++) {
    current(active);
    const result = await client.findCellsPagedNoCache(query, "asc", PAGE_SIZE, cursor);
    current(active);
    check(result.cells.length <= PAGE_SIZE, "The QA reward pool index returned an invalid page.");
    for (const cell of result.cells) {
      const script = cell.cellOutput.type;
      check(script && script.codeHash === expected.codeHash && script.hashType === expected.hashType &&
        script.args.length === expected.args.length, "Unexpected QA reward pool script. Refresh before reopening.");
      const key = ccc.hexFrom(cell.outPoint.toBytes());
      check(!seen.has(key), "The QA reward pool index repeated a cell. Refresh before reopening.");
      seen.add(key);
      if (script.args.slice(SEED_END) !== suffix) continue;

      const hash = script.hash();
      check(!matched.has(hash) && cell.cellOutput.lock.eq(script), "The QA reward pool identity is ambiguous.");
      matched.add(hash);
      const live = await client.getCellLiveNoCache(cell.outPoint, true, true);
      current(active);
      check(sameWorkflowCell(live, cell), "The QA reward pool changed. Refresh before reopening.");
      const state = decodeRewardWorkflow(cell.outputData);
      check(state.owner === owner, "The QA reward pool owner differs from the campaign owner.");
      if (state.concluded) throw new CampaignConcludedError("This campaign's reward pool is concluded. The campaign cannot be reopened.");
    }
    if (result.cells.length < PAGE_SIZE) {
      // Ordinary campaigns do not need an independent pool. A known pool cannot be destroyed.
      if (registered || dedicated) {
        check(matched.has(registered?.stateTypeHash ?? expected.hash()), "The configured QA reward pool could not be verified.");
      }
      return;
    }
    check(result.lastCursor && result.lastCursor !== cursor, "The QA reward pool scan was incomplete.");
    cursor = result.lastCursor;
  }
  throw Error("The QA reward pool scan exceeded its limit. Reopening requires a complete check.");
}

/** Reopening an expired campaign must also respect results frozen outside the campaign cell. */
export async function assertCampaignCanReopen(snapshot: CreationAuthorizationSnapshot, isCurrent: () => boolean): Promise<void> {
  const {client, signer, campaignTypeId: id, campaignCell: cell, campaignData: data, protocolCell, protocolData, lockHash} = snapshot;
  current(isCurrent);
  const runtime = assertRewardQaScope(snapshot);
  check(client.url?.replace(/\/$/, "") === runtime.rpcUrl.replace(/\/$/, ""), "Reopening requires the independent QA Testnet RPC.");
  check(id && cell?.cellOutput.type && data, "A current QA campaign is required.");
  const rights = getCreationCapabilities(lockHash, protocolCell, protocolData, {id, cell, data});
  check(snapshot.capabilities.isApproved && rights.isApproved, "Reopening requires an approved campaign.");
  check(snapshot.capabilities.canEditCampaign && rights.canEditCampaign, "Reopening requires current campaign edit permission.");
  if (ccc.numFrom(data.status) >= 5n) throw new CampaignConcludedError("A concluded campaign cannot be reopened.");
  check(rights.status === "completed" && ccc.numFrom(data.ending_time) > ccc.numFrom(data.starting_time),
    "Only an expired campaign can be reopened.");
  await withReviewDeadline(async active => {
    const [account, protocol, campaign] = await Promise.all([
      signer.getRecommendedAddressObj(),
      client.getCellLiveNoCache(protocolCell.outPoint, true, true),
      client.getCellLiveNoCache(cell.outPoint, true, true),
      checkPools(client, cell, id, active),
    ]);
    current(active);
    check(account.script.hash() === lockHash, "The wallet changed. Review the campaign again.");
    check(sameWorkflowCell(protocol, protocolCell) && sameWorkflowCell(campaign, cell),
      "The campaign or protocol changed. Refresh before reopening.");
  }, REVIEW_AUTH_TIMEOUT_MS, "The QA reopening check timed out. Refresh and try again.", isCurrent);
}
