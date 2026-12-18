import {QA_D05_WIN_ADDRESS, QA_D05_WIN_LOCK, QA_FIRST_WIN_LOCK as WINNER_LOCK, QA_FIRST_WIN_REGISTRY as REGISTRY} from "./qa-achievements-pins";
import {assertD05Completion, assertD05Submission, D05_BLOCK, D05_HEIGHT, D05_WIN} from "./qa-first-win-completion";
import {ccc} from "@ckb-ccc/connector-react";
import {ConnectedTypeID, UserData} from "ssri-ckboost/types";
import config from "@/config/reward-workflow-unranked-test.json";
import {profileTimestamp, withProfileDeadline, type ProfileReadScope} from "./profile-model";
import {assertQaAchievementsScope, QA_ACHIEVEMENTS_PROTOCOL, validateQaFirstWinDefinition} from "./qa-achievements-model";
import type {ProfileBadgeIdentity, ProfileBadgeResult} from "./profile-badges";
import {rewardWorkflowPoolScript, sameWorkflowCell} from "./reward-workflow-code";
import {decodeRewardWorkflow} from "./reward-workflow-codec";
import {workflowCampaignFacts} from "./reward-workflow-initialization";

// Original single-winner publication. Do not infer a win from a balance,
// a claim transaction, a local receipt or a placement in a different pool.
const PUBLICATION = "0xc0f049b1fbba422b5481b6ef03afe82fe73e5d0daf96191f65b7e9a306abbcb0";
const HEIGHT = 23_404_203n;
const BLOCK = "0xdbe0b48388e2070311021c1ed76c0c7b5b6923ecd51f7e84ec386ac627a72494";
const POOL = "0xa55d058e80a373da6aedc7eb46e7f5d41fece003ac4c268fa181f394123cdcdd";
const WINNER_ID = "0xd6ea96930252bb6b8df227848fae5a243812d18fcaa2bd182e2f580effb54e17";
const USER_CODE = "0xecc4b989dc3bfc2f80e22226d14b4b04257e8f4bf3d8298f80619b798e12cb2c";
const CAMPAIGN = ccc.hexFrom(config.campaignTypeId);

export interface QaFirstWinEligibility {
  eligible: boolean;
  /** Canonical results publication block time in milliseconds. */
  earnedAt: number | null;
  campaignTypeId: ccc.Hex;
  stateTypeHash: ccc.Hex;
  publicationTxHash: ccc.Hex;
  userTypeId: ccc.Hex;
  lockHash: ccc.Hex;
}

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

function identity(cell: ccc.Cell) {
  const {type, lock} = cell.cellOutput;
  check(type?.codeHash === USER_CODE && type.hashType === "type", "First Win requires the QA User type.");
  const connected = ConnectedTypeID.decode(type.args);
  const userTypeId = ccc.hexFrom(connected.type_id), lockHash = lock.hash();
  check(ccc.hexFrom(ConnectedTypeID.encode(connected)) === type.args &&
    ccc.hexFrom(connected.connected_key) === QA_ACHIEVEMENTS_PROTOCOL && userTypeId !== `0x${"00".repeat(32)}` &&
    ccc.hexFrom(UserData.encode(UserData.decode(cell.outputData))) === cell.outputData,
  "The First Win User is malformed or belongs to another protocol.");
  check((userTypeId === WINNER_ID) === (lockHash === WINNER_LOCK), "The published winner's User and wallet no longer match.");
  check((userTypeId === D05_WIN.userTypeId) === (lockHash === QA_D05_WIN_LOCK), "The D05 winner's User and wallet no longer match.");
  return {userTypeId, lockHash};
}

function validTime(value: number | null): value is number {
  return value !== null && Number.isSafeInteger(value) && value >= 1_000_000_000_000 && value <= 8_640_000_000_000_000;
}

/** Validate frozen fields only. Before signing, compare with a fresh read,
 * including its independently verified publication timestamp. */
export function assertQaFirstWinEligibility(value: QaFirstWinEligibility, userCell: ccc.Cell): void {
  const {userTypeId, lockHash} = identity(userCell);
  if (userTypeId === D05_WIN.userTypeId) {
    assertD05Submission(userCell);
    check(value && (Object.keys(D05_WIN) as Array<keyof QaFirstWinEligibility>).every(key => value[key] === D05_WIN[key]),
      "First Win eligibility does not match the reviewed D05 approval or contributor.");
    return;
  }
  check(value?.eligible === true && validTime(value.earnedAt) &&
    value.publicationTxHash === PUBLICATION && value.campaignTypeId === CAMPAIGN && value.stateTypeHash === POOL &&
    value.userTypeId === WINNER_ID && value.userTypeId === userTypeId && value.lockHash === lockHash,
  "First Win eligibility does not match the reviewed QA publication or contributor.");
}

/** Enrich only the reviewed registry and winners. These QA publications cannot
 * prove that a different contributor has never won another campaign. */
export async function verifyQaFirstWinBadge(
  result: ProfileBadgeResult, client: ccc.Client, protocolCell: ccc.Cell,
  target: ProfileBadgeIdentity, signal: AbortSignal,
): Promise<ProfileBadgeResult> {
  const [first, win, telegram] = result.badges;
  if (signal.aborted || client.addressPrefix !== "ckt" ||
      !(target.lockHash === WINNER_LOCK || (target.lockHash === QA_D05_WIN_LOCK && target.address === QA_D05_WIN_ADDRESS)) ||
      protocolCell.cellOutput.type?.hash() !== QA_ACHIEVEMENTS_PROTOCOL || result.definitionsStatus !== "ready" ||
      first?.id !== `${REGISTRY}:0` || first.classification !== "first-submission" ||
      win?.id !== `${REGISTRY}:1` || win.classification !== "first-quest-win" ||
      !(result.badges.length === 2 || (result.badges.length === 3 &&
        telegram?.id === `${REGISTRY}:2` && telegram.classification === "telegram-verification"))) return result;
  const {readQaFirstSubmissionEligibility} = await import("./qa-achievements-reader");
  const {scope, userCell, definitionCell} = await readQaFirstSubmissionEligibility({
    client, targetAddress: target.address, requireFirstWin: true, signal,
  });
  if (signal.aborted || !sameWorkflowCell(scope.protocolCell, protocolCell) || scope.lockHash !== target.lockHash ||
      scope.address !== target.address) return result;
  const {definitions, typeHash} = validateQaFirstWinDefinition(scope, definitionCell);
  const userHash = userCell.cellOutput.type!.hash();
  const record = definitions[1].receiver_user_record_vec.find(row => ccc.hexFrom(row.receiver_user_type_hash) === userHash);
  if (typeHash !== REGISTRY || definitions.length !== result.badges.length ||
      definitions.some((entry, i) => entry.achievement_title !== result.badges[i].title) ||
      win.claimed !== Boolean(record) ||
      win.claimedAt !== (record ? profileTimestamp(record.granted_at) : null)) return result;
  const proof = await readQaFirstWinEligibility(scope, userCell, () => !signal.aborted);
  if (signal.aborted || !proof.eligible || !proof.earnedAt ||
      (win.claimedAt && win.claimedAt < Math.floor(proof.earnedAt / 1000) * 1000)) return result;
  // The result read may have raced a claim. Never revive the old eligibility
  // after its registry Cell has been spent, even if the award is still valid.
  const live = await withProfileDeadline(() => client.getCellLiveNoCache(definitionCell.outPoint, true, true), signal);
  if (signal.aborted || !sameWorkflowCell(live, definitionCell)) return result;
  const badges = result.badges.map(badge => badge === win ? {...badge, earnedAt: proof.earnedAt, claimable: !badge.claimed} : badge);
  return {...result, badges, eligibilityUnavailableReason: badges.some(b => b.claimable === null) ? result.eligibilityUnavailableReason : null};
}

/** Read-only proof scoped to two pinned publications. Missing, stale or conflicting
 * evidence is an error, never a definitive negative eligibility result. */
export async function readQaFirstWinEligibility(
  scope: ProfileReadScope, userCell: ccc.Cell, guard: () => boolean = () => true,
): Promise<QaFirstWinEligibility> {
  const {client, protocolCell} = scope;
  check(guard(), "The First Win request is no longer current.");
  assertQaAchievementsScope(scope);
  const endpoint = client.url, url = new URL(endpoint);
  check(["testnet.ckbapp.dev", "testnet.ckb.dev"].includes(url.hostname) &&
    !url.username && !url.password && !url.port && !url.search && !url.hash &&
    ((url.protocol === "https:" && url.pathname === "/") || (url.protocol === "wss:" && url.pathname === "/ws")),
  "First Win requires a reviewed Testnet read endpoint.");
  const {userTypeId, lockHash} = identity(userCell);
  check(userCell.cellOutput.lock.eq(scope.walletLock), "The First Win target wallet changed.");
  return withProfileDeadline(async signal => {
    function current() {
      check(!signal.aborted && guard() && scope.client === client && scope.protocolCell === protocolCell &&
        scope.lockHash === lockHash && client.url === endpoint,
      "The First Win request is no longer current.");
    }
    async function live(cell: ccc.Cell) {
      current();
      const actual = await client.getCellLiveNoCache(cell.outPoint, true, true);
      current();
      check(sameWorkflowCell(actual, cell), "A First Win prerequisite is no longer live or its contents changed.");
    }
    async function lookup(type: ccc.Script, pool = false) {
      current();
      // Scan the code prefix as well as the seed to reject a competing pool
      // for this protocol and campaign, matching the workflow reader.
      const limit = pool ? 129 : 2;
      const {cells} = await client.findCellsPagedNoCache({
        script: pool ? {codeHash: type.codeHash, hashType: type.hashType, args: "0x"} : type,
        scriptType: "type", scriptSearchMode: pool ? "prefix" : "exact", withData: true,
      }, "asc", limit);
      current();
      check(cells.length < limit, "The First Win index is ambiguous or incomplete.");
      const matches = pool ? cells.filter(cell => {
        const script = cell.cellOutput.type;
        check(script?.codeHash === type.codeHash && script.hashType === type.hashType,
          "The First Win pool index returned a foreign script.");
        return script.args.length === type.args.length && script.args.slice(66) === type.args.slice(66);
      }) : cells;
      check(matches.length === 1 && matches[0].cellOutput.type?.eq(type), "The First Win User, campaign or pool is missing or ambiguous.");
      return matches[0];
    }
    if (userTypeId === D05_WIN.userTypeId) {
      check(scope.address === QA_D05_WIN_ADDRESS, "The D05 contributor address changed.");
      assertD05Submission(userCell);
      const campaignType = ccc.Script.from({
        codeHash:scope.protocol.protocol_config.script_code_hashes.ckb_boost_campaign_type_code_hash, hashType:"type",
        args:ccc.hexFrom(ConnectedTypeID.encode({type_id:D05_WIN.campaignTypeId, connected_key:QA_ACHIEVEMENTS_PROTOCOL})),
      });
      check(campaignType.hash() === D05_WIN.stateTypeHash, "The reviewed D05 campaign type changed.");
      const [publication, header, tip, campaign, user] = await Promise.all([
        client.getTransactionNoCache(D05_WIN.publicationTxHash), client.getHeaderByNumberNoCache(D05_HEIGHT),
        client.getTipHeader(), lookup(campaignType), lookup(userCell.cellOutput.type!),
      ]);
      current();
      check(publication?.status === "committed" && publication.blockNumber === D05_HEIGHT &&
        publication.blockHash === D05_BLOCK && header?.number === D05_HEIGHT && header.hash === D05_BLOCK &&
        header.timestamp === BigInt(D05_WIN.earnedAt) && tip.number >= D05_HEIGHT + 5n,
      "First Win requires six canonical confirmations of the D05 approval.");
      check(sameWorkflowCell(user, userCell), "The indexed D05 contributor changed.");
      assertD05Completion(protocolCell, campaign, publication.transaction, WINNER_ID);
      await Promise.all([live(protocolCell), live(userCell), live(campaign)]);
      current();
      assertQaAchievementsScope(scope);
      assertQaFirstWinEligibility(D05_WIN, userCell);
      return {...D05_WIN};
    }
    const campaignType = ccc.Script.fromBytes(config.campaignType);
    const poolType = rewardWorkflowPoolScript(campaignType);
    check(poolType.hash() === POOL && config.stateTypeHash === POOL, "The reviewed First Win pool changed.");
    const [publication, header, tip, campaign, pool] = await Promise.all([
      client.getTransactionNoCache(PUBLICATION), client.getHeaderByNumberNoCache(HEIGHT),
      client.getTipHeader(), lookup(campaignType), lookup(poolType, true),
    ]);
    current();
    check(publication?.status === "committed" && publication.blockNumber === HEIGHT && publication.blockHash === BLOCK &&
      publication.transaction.hash() === PUBLICATION && header?.number === HEIGHT && header.hash === BLOCK &&
      tip.number >= HEIGHT + 5n, "First Win requires six canonical confirmations of the reviewed publication.");
    const earnedAt = Number(header.timestamp);
    check(validTime(earnedAt), "The First Win publication time is unavailable.");
    const tx = publication.transaction;
    check(tx.outputs[0]?.type?.eq(poolType) && tx.outputs[0].lock.eq(poolType) && pool.cellOutput.lock.eq(poolType),
      "First Win pool scripts do not match the published result.");
    const published = decodeRewardWorkflow(tx.outputsData[0]);
    const currentPool = decodeRewardWorkflow(pool.outputData);
    for (const state of [published, currentPool]) {
      const award = state.awards[0];
      check(state.concluded && state.owner === config.ownerLockHash && state.revision >= published.revision &&
        state.awards.length === 1 && award.user === WINNER_ID && award.quest === 1 && award.rank === 0 &&
        ccc.Script.fromBytes(award.lock).hash() === WINNER_LOCK && award.amounts[0] === 100_000_000n &&
        award.amounts.slice(1).every(n => n === 0n) && award.mainnetCkb === 0n,
      "The reviewed unranked First Win award is missing or changed.");
    }
    if (pool.outPoint.txHash === PUBLICATION) {
      check(pool.outPoint.index === 0n && pool.cellOutput.eq(tx.outputs[0]) && pool.outputData === tx.outputsData[0],
        "The First Win pool differs from its published output.");
    }
    const {campaignData, ownership} = workflowCampaignFacts(protocolCell, campaign, CAMPAIGN);
    const quests = campaignData.quests.filter(q => ccc.numFrom(q.quest_id) === 1n);
    check(ownership.ownerLockHash === config.ownerLockHash && quests.length === 1 &&
      quests[0].accepted_submission_user_type_ids.filter(id => ccc.hexFrom(id) === WINNER_ID).length === 1,
    "The First Win winner is not a verified accepted contributor for this quest.");
    await Promise.all([live(protocolCell), live(userCell), live(campaign), live(pool)]);
    current();
    assertQaAchievementsScope(scope);
    const eligible = userTypeId === WINNER_ID;
    const value: QaFirstWinEligibility = {eligible, earnedAt: eligible ? earnedAt : null, campaignTypeId: CAMPAIGN,
      stateTypeHash: POOL, publicationTxHash: PUBLICATION, userTypeId, lockHash};
    if (eligible) assertQaFirstWinEligibility(value, userCell);
    return value;
  });
}
