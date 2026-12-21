import {ccc} from "@ckb-ccc/connector-react";
import {CampaignData, ConnectedTypeID} from "ssri-ckboost/types";
import pools from "@/config/reward-workflow-pools.json";
import {hasEarlyResultPool} from "./campaign-mutation";
import reviewerTest from "@/config/reward-workflow-reviewer-test.json";
import {decodeCampaignReviewers, encodeCampaignReviewers, REVIEWER_QA_PROTOCOL} from "./reviewer-access";
import {getCreationCapabilities, type CreationAuthorizationSnapshot} from "./creation-authorization";
import {REVIEW_AUTH_TIMEOUT_MS, withReviewDeadline} from "./review-request";
import {assertRewardQaScope} from "./reward-qa-scope";
import {
  WORKFLOW_CODE, isMixedV2Campaign, isReviewerV2Campaign, readMixedV2Pool, readReviewerV2Pool, rewardWorkflowPoolScript, sameWorkflowCell, workflowCheck as check,
  workflowCurrent as current, workflowInitializationSeed, workflowUnrankedOwner,
} from "./reward-workflow-code";
import {decodeRewardWorkflow} from "./reward-workflow-codec";

const PAGE_SIZE = 64;
const SEED_END = 2 + 32 * 2; // 0x prefix and 32 bytes of hex

/** Only a published conclusion is permanent. Read and verification failures can be retried. */
export class CampaignConcludedError extends Error {
  readonly name = "CampaignConcludedError";
}

type Intent = "reopen" | "mutate" | "accept-before-initialization";

async function checkPools(client: ccc.Client, campaign: ccc.Cell, id: string, active: () => boolean, intent: Intent) {
  // Pool args are [initialization seed, QA protocol hash, full campaign type hash].
  // A second seed changes the address but cannot make a published result disappear.
  const type = campaign.cellOutput.type!;
  if (isMixedV2Campaign(type)) {
    check(intent !== "accept-before-initialization", "The QA mixed campaign has no reviewer invitations.");
    const pool = await readMixedV2Pool(client, campaign, active);
    check(pool, "The configured QA mixed pool could not be verified.");
    if (decodeRewardWorkflow(pool.outputData).concluded)
      throw new CampaignConcludedError("This campaign's reward pool is concluded. The campaign cannot be reopened.");
    check(intent !== "reopen", "The dedicated QA mixed campaign cannot be reopened.");
    return;
  }
  if (isReviewerV2Campaign(type)) {
    const pool = await readReviewerV2Pool(client, campaign, active);
    if (intent === "accept-before-initialization") {
      check(!pool, "The reviewer pool already exists. Refresh the invitation.");
      const seedPoint = workflowInitializationSeed(type);
      const seed = await client.getCellLiveNoCache(seedPoint, true, true);
      current(active);
      check(seed?.outPoint.eq(seedPoint) && seed.cellOutput.lock.eq(workflowUnrankedOwner()) &&
        seed.cellOutput.capacity === BigInt(reviewerTest.seedCapacityShannons) &&
        !seed.cellOutput.type && seed.outputData === "0x",
        "The dedicated reviewer pool input is missing, spent or changed.");
      return;
    }
    check(pool, "The configured QA reviewer pool could not be verified.");
    if (decodeRewardWorkflow(pool.outputData).concluded)
      throw new CampaignConcludedError("This campaign's reward pool is concluded. The campaign cannot be reopened.");
    check(intent !== "reopen", "The dedicated QA reviewer campaign cannot be reopened.");
    return;
  }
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
  return checkCampaignAndPools(snapshot, isCurrent, "reopen");
}

// Reviewer acceptance and funding have their own permissions. Checking the
// independent result pool must not accidentally grant edit or reopen access.
export async function assertCampaignNotConcluded(snapshot: CreationAuthorizationSnapshot, isCurrent: () => boolean): Promise<void> {
  return checkCampaignAndPools(snapshot, isCurrent, "mutate");
}

/** Only this QA pool requires the two original invitations to be accepted
 * before its initialization. All standard mutation checks still require it. */
export async function assertReviewerCanAcceptBeforePool(snapshot: CreationAuthorizationSnapshot, isCurrent: () => boolean) {
  return checkCampaignAndPools(snapshot, isCurrent, "accept-before-initialization");
}

async function checkCampaignAndPools(snapshot: CreationAuthorizationSnapshot, isCurrent: () => boolean, intent: Intent) {
  const {client, signer, campaignTypeId: id, campaignCell: cell, campaignData: data, protocolCell, protocolData, lockHash} = snapshot;
  current(isCurrent);
  const runtime = assertRewardQaScope(snapshot);
  check(client.url?.replace(/\/$/, "") === runtime.rpcUrl.replace(/\/$/, ""), "Reopening requires the independent QA Testnet RPC.");
  check(id && cell?.cellOutput.type && data, "A current QA campaign is required.");
  const rights = getCreationCapabilities(lockHash, protocolCell, protocolData, {id, cell, data});
  check(snapshot.capabilities.isApproved && rights.isApproved, "Reopening requires an approved campaign.");
  if (intent === "reopen") check(snapshot.capabilities.canEditCampaign && rights.canEditCampaign, "Reopening requires current campaign edit permission.");
  if (intent === "accept-before-initialization") {
    check(id === reviewerTest.campaignTypeId && isReviewerV2Campaign(cell.cellOutput.type) &&
      snapshot.capabilities.roles.reviewerPending && rights.roles.reviewerPending && !rights.canManageStaff,
      "Only a pending reviewer of this QA campaign can accept before initialization.");
    const policy = decodeCampaignReviewers(data.staff_lock_hash_vec.map(v => ccc.hexFrom(v)), REVIEWER_QA_PROTOCOL);
    check(policy.version === 2 && policy.reviewers.length === 2, "The original QA invitations are required.");
    // Compare every field, including both locks and permissions. Only the two
    // acceptance bits may vary while the reviewers respond independently.
    const words = encodeCampaignReviewers(policy.reviewers.map(row => ({...row, accepted: true})));
    check(ccc.hashCkb(CampaignData.encode({...data, staff_lock_hash_vec: words as ccc.Hex[]})) === reviewerTest.acceptedCampaignDataHash,
      "The original QA reviewer campaign or invitations changed.");
  }
  if (ccc.numFrom(data.status) >= 5n) throw new CampaignConcludedError("A concluded campaign cannot be reopened.");
  // Only a mutation can inspect a dedicated live pool early. Reopening and
  // the reviewer initialization exception retain the original expiry gate.
  const earlyCheck = intent === "mutate" && hasEarlyResultPool(id) && rights.status != null;
  check((rights.status === "completed" || earlyCheck) && ccc.numFrom(data.ending_time) > ccc.numFrom(data.starting_time),
    "Only an expired campaign can be reopened.");
  await withReviewDeadline(async active => {
    const [account, protocol, campaign] = await Promise.all([
      signer.getRecommendedAddressObj(),
      client.getCellLiveNoCache(protocolCell.outPoint, true, true),
      client.getCellLiveNoCache(cell.outPoint, true, true),
      checkPools(client, cell, id, active, intent),
    ]);
    current(active);
    check(account.script.hash() === lockHash, "The wallet changed. Review the campaign again.");
    check(sameWorkflowCell(protocol, protocolCell) && sameWorkflowCell(campaign, cell),
      "The campaign or protocol changed. Refresh before reopening.");
  }, REVIEW_AUTH_TIMEOUT_MS, "The QA reopening check timed out. Refresh and try again.", isCurrent);
}
