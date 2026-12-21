import {ccc} from "@ckb-ccc/connector-react";
import {ConnectedTypeID, UserData} from "ssri-ckboost/types";
import {profileTimestamp, withProfileDeadline} from "./profile-model";
import type {ProfileBadgeIdentity, ProfileBadgeResult} from "./profile-badges";
import {QA_ACHIEVEMENTS_PROTOCOL, QA_FIRST_WIN_REGISTRY} from "./qa-achievements-pins";
import {readQaFirstSubmissionEligibility} from "./qa-achievements-reader";
import {validateQaFirstWinDefinition} from "./qa-achievements-model";
import {reviewedTelegramDate} from "./qa-telegram-badge-eligibility";
import {sameWorkflowCell} from "./reward-workflow-code";

// Require an unbroken lineage from the current wallet's User cell to its
// creation. A retained submission may be an edit or a resubmission. Use the
// first canonical block containing a submission, not its editable timestamp.
export async function readUserMilestones(client: ccc.Client, user: ccc.Cell, signal: AbortSignal) {
  const type = user.cellOutput.type!;
  const id = ccc.hexFrom(ConnectedTypeID.decode(type.args).type_id);
  const page = await client.findTransactionsPaged({script:type, scriptType:"type",
    scriptSearchMode:"exact", groupByTransaction:true}, "desc", 40);
  let first: number | null = null, telegram: number | null = null;
  let newer: ccc.Transaction | undefined;
  const tip = await client.getTipHeader();
  for (const point of page.transactions) {
    if (signal.aborted) return null;
    const [tx, block] = await Promise.all([client.getTransactionNoCache(point.txHash),
      client.getHeaderByNumberNoCache(point.blockNumber)]);
    if (signal.aborted || tx?.status !== "committed" || tx.blockNumber !== point.blockNumber ||
        tx.transaction.hash() !== point.txHash || !block || block.number !== point.blockNumber ||
        block.hash !== tx.blockHash || tip.number < block.number + 5n) return null;
    const body = tx.transaction;
    const matches = body.outputs.flatMap((out, i) => out.type?.eq(type) ? [i] : []);
    if (matches.length !== 1 || !body.outputs[matches[0]].lock.eq(user.cellOutput.lock)) return null;
    const index = matches[0];
    const cell = ccc.Cell.from({outPoint:{txHash:point.txHash, index},
      cellOutput:body.outputs[index], outputData:body.outputsData[index]});
    if (newer ? !newer.inputs.some(input => input.previousOutput.eq(cell.outPoint)) : !sameWorkflowCell(cell, user)) return null;
    const data = UserData.decode(cell.outputData);
    if (ccc.hexFrom(UserData.encode(data)) !== cell.outputData) return null;
    if (data.submission_records.length) first = profileTimestamp(block.timestamp);
    telegram ??= reviewedTelegramDate(cell, block);
    if (body.inputs.length && ccc.hashTypeId(body.inputs[0], index) === id) return {first, telegram};
    newer = body;
  }
  return null;
}

/** Optional, read-only dates. Never supply claimability or change a receiver. */
export async function readClaimedBadgeDates(source: ProfileBadgeResult, client: ccc.Client,
  protocolCell: ccc.Cell, target: ProfileBadgeIdentity, signal: AbortSignal): Promise<Map<string, number>> {
  const dates = new Map<string, number>();
  const {address, lockHash} = target;
  const endpoint = client.url;
  const current = () => !signal.aborted && process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA === "1" &&
    client.addressPrefix === "ckt" && client.url === endpoint && address === target.address && lockHash === target.lockHash &&
    protocolCell.cellOutput.type?.hash() === QA_ACHIEVEMENTS_PROTOCOL;
  if (!current() || source.definitionsStatus !== "ready") return dates;
  return withProfileDeadline(async active => {
    const {scope, userCell, definitionCell} = await readQaFirstSubmissionEligibility({
      client, targetAddress:address, requireFirstWin:true, signal:active, assertCurrent:current,
    });
    if (!current() || active.aborted || scope.client !== client || scope.address !== address ||
        scope.lockHash !== lockHash || !sameWorkflowCell(scope.protocolCell, protocolCell)) return dates;
    const {definitions} = validateQaFirstWinDefinition(scope, definitionCell);
    const typeHash = userCell.cellOutput.type!.hash();
    const events = await readUserMilestones(client, userCell, active);
    if (!events || !current() || active.aborted) return dates;
    const live = await Promise.all([userCell, definitionCell].map(cell => client.getCellLiveNoCache(cell.outPoint, true, true)));
    if (!current() || active.aborted || !sameWorkflowCell(live[0], userCell) || !sameWorkflowCell(live[1], definitionCell)) return dates;
    for (const [index, earned] of [[0, events.first], [2, events.telegram]] as const) {
      const badge = source.badges[index], definition = definitions[index];
      if (!earned || !badge?.claimed || !badge.claimedAt || !definition || badge.title !== definition.achievement_title ||
          badge.id !== QA_FIRST_WIN_REGISTRY + ":" + index || badge.claimedAt < Math.floor(earned / 1000) * 1000) continue;
      const grant = definition.receiver_user_record_vec.find(row => ccc.hexFrom(row.receiver_user_type_hash) === typeHash);
      if (grant && profileTimestamp(grant.granted_at) === badge.claimedAt) dates.set(badge.id, earned);
    }
    return dates;
  }, signal, 30_000);
}
