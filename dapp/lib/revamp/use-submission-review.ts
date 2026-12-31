"use client";
import {useContext} from "react";
import {QueryClientContext} from "@tanstack/react-query";
import {invalidateCampaignReads} from "@/lib/revamp/campaign-read-cache";

import { useCallback, useEffect, useRef, useState } from "react";
import { ccc, ssri } from "@ckb-ccc/connector-react";
import { Campaign } from "ssri-ckboost";
import { CampaignData, ConnectedTypeID, ProtocolData, UserData, type CampaignDataLike, type ProtocolDataLike } from "ssri-ckboost/types";
import { ProtocolService } from "@/lib/services/protocol-service";
import { CampaignAdminService } from "@/lib/services/campaign-admin-service";
import { fetchCampaignByTypeId } from "@/lib/ckb/campaign-cells";
import { deploymentManager } from "@/lib/ckb/deployment-manager";
import { usePendingTransactions } from "@/lib/providers/pending-transaction-provider";
import { getCampaignCapabilities, verifyCampaignOwnership } from "./campaign-permissions";
import { buildReviewQueue, normalizeReviewId, unsupportedReviewRewardReason, type ReviewRow } from "./submission-review";
import {verifyReviewerCodes,reviewerPermissionsEnabled} from "./reviewer-access-code";
import type {CompletionFundingRequirement} from "./completion-approval-funding";
import { createContributorSigner } from "./contributor-transaction";
import { contributorRewardDisplay } from "./contributor-rewards";
import type { CampaignRewardDisplay } from "./campaign-rewards";
import { takeReviewFundingReturn, walletRequestCanceled } from "./submission-review-feedback";
import { createReviewReadSigner, REVIEW_AUTH_TIMEOUT_MS, REVIEW_SCAN_TIMEOUT_MS, withReviewDeadline } from "./review-request";
import {assertCampaignMutable, assertCampaignResultsOpen} from "./campaign-mutation";
import {clearReviewReceipt, readReviewReceipt, reviewReceiptKey, saveReviewReceipt, withReviewApprovalLock, type ReviewReceipt} from "./review-approval-receipt";

type ReviewContext = {
  protocolCell: ccc.Cell;
  protocolData: ProtocolDataLike;
  campaignCell: ccc.Cell;
  campaignData: CampaignDataLike;
  lockHash: string;
  capabilities: ReturnType<typeof getCampaignCapabilities>;
};
type ServiceData = Awaited<ReturnType<CampaignAdminService["fetchCampaignSubmissions"]>>;
export type ReviewDataset = ServiceData & {context: ReviewContext; signer: ccc.Signer; campaignTypeId: string; rewardDisplay?: CampaignRewardDisplay};
type ReviewAccess = "loading" | "scanning" | "allowed" | "disconnected" | "error"
  | {status: "invited" | "denied"; epoch: number; deniedViewer?: string};
export type ReviewApprovalState = {
  phase: "checking" | "signing" | "submitting" | "confirming" | "pending" | "confirmed" | "error";
  questId: number;
  userTypeIds: string[];
  txHash?: string;
  confirmedAt?: number;
  message?: string;
  funding?: CompletionFundingRequirement;
  feedback?: {
    result: "approved" | "canceled" | "funded-canceled" | "rejected";
    actorLockHash: string;
    campaignTypeId: string;
  };
};

const messageOf = (error: unknown) => error instanceof Error && error.message.trim() ? error.message : "Unable to load submissions.";
const vectorHex = (values: readonly ccc.HexLike[]) => values.map(value => ccc.hexFrom(value));
const pendingMessage = "Confirmation is still pending. Check this transaction before approving again.";

// Only isolated QA approvals have a durable receipt. The CCC waiter may reuse
// a cached inclusion, so verify that very inclusion against the latest chain
// before applying its campaign output or dropping the receipt.
async function canonicalApproval(
  client: ccc.Client, hash: ccc.Hex, observed: ccc.ClientTransactionResponse,
  target: number, isCurrent: () => boolean
) {
  const {blockNumber, blockHash} = observed;
  if (!isCurrent() || client.addressPrefix !== "ckt" || blockNumber == null || blockNumber < 0n ||
      !blockHash || !/^0x[0-9a-f]{64}$/i.test(blockHash)) throw Error(pendingMessage);
  return withReviewDeadline(async active => {
    const [fresh, tip] = await Promise.all([client.getTransactionNoCache(hash), client.getTipHeader()]);
    if (!active() || fresh?.status !== "committed" || fresh.blockNumber !== blockNumber ||
        fresh.blockHash !== blockHash || fresh.transaction.hash() !== hash ||
        fresh.transaction.hashFull() !== observed.transaction.hashFull() ||
        tip.number - blockNumber + 1n < BigInt(target)) throw Error(pendingMessage);
    // Check by height after reading the tip. Looking up the observed block by
    // hash alone would also find a block that fell off the canonical chain.
    const header = await client.getHeaderByNumberNoCache(blockNumber);
    if (!active() || header?.number !== blockNumber || header.hash !== blockHash) throw Error(pendingMessage);
    return {tx:fresh.transaction, confirmedAt:Number(header.timestamp) || undefined};
  }, REVIEW_AUTH_TIMEOUT_MS, pendingMessage, isCurrent);
}

/** Read both protocol membership and campaign assignments before exposing the
 * queue, and again at the approval boundary. No cached global role flag grants
 * access to this screen. */
async function readReviewContextOnce(source: ccc.Signer, campaignTypeId: string, active: () => boolean): Promise<ReviewContext> {
  if (!/^0x[0-9a-f]{64}$/i.test(campaignTypeId)) throw new Error("Invalid campaign type ID.");
  // The protocol service reads a single cell and logs iterator exceptions as RPC
  // failures. Check cancellation around that read so switching wallets is silent.
  const checkActive = () => {
    if (!active()) throw new DOMException("Review access check expired.", "AbortError");
  };
  checkActive();
  const protocolCell = await new ProtocolService(source.client).getProtocolCell();
  checkActive();
  const signer = createReviewReadSigner(source, active);
  const protocolData = ProtocolData.decode(protocolCell.outputData) as ProtocolDataLike;
  const codeHash = ccc.hexFrom(protocolData.protocol_config.script_code_hashes.ckb_boost_campaign_type_code_hash);
  const campaignCell = await fetchCampaignByTypeId(campaignTypeId as ccc.Hex, codeHash, signer.client, protocolCell);
  if (!campaignCell) throw new Error("Campaign not found.");
  const campaignData = CampaignData.decode(campaignCell.outputData) as CampaignDataLike;
  const lockHash = (await signer.getRecommendedAddressObj()).script.hash();
  const protocolTypeHash = protocolCell.cellOutput.type?.hash();
  if (!protocolTypeHash) throw new Error("Protocol type script is unavailable.");
  const ownershipVerified = verifyCampaignOwnership({campaignTypeId, protocolTypeHash,
    campaignTypeCodeHash: codeHash,
    protocolLockCodeHash: ccc.hexFrom(protocolData.protocol_config.script_code_hashes.ckb_boost_protocol_lock_code_hash),
    protocolLockHashType: protocolCell.cellOutput.lock.hashType, cell: campaignCell});
  if (!ownershipVerified) throw new Error("Campaign input ownership, code or protocol binding is invalid. Refresh the current campaign before reviewing.");
  const capabilities = getCampaignCapabilities({
    signerLockHash: lockHash,
    protocol: {
      adminLockHashes: vectorHex(protocolData.protocol_config.admin_lock_hash_vec),
      endorserLockHashes: protocolData.endorsers_whitelist.map(endorser => ccc.hexFrom(endorser.endorser_lock_hash)),
      approvedCampaignTypeIds: vectorHex(protocolData.campaigns_approved),
      protocolTypeHash,
    },
    campaign: {
      typeId: campaignTypeId,
      ownershipVerified,
      endorserLockHash: ccc.hexFrom(campaignData.endorser_lock_hash),
      staffLockHashes: vectorHex(campaignData.staff_lock_hash_vec),
      startDate: Number(campaignData.starting_time) * 1000,
      endDate: Number(campaignData.ending_time) * 1000,
    },
  });
  return {protocolCell, protocolData, campaignCell, campaignData, lockHash, capabilities};
}

function readReviewContext(signer: ccc.Signer, campaignTypeId: string, isCurrent?: () => boolean): Promise<ReviewContext> {
  return withReviewDeadline(active => readReviewContextOnce(signer, campaignTypeId, active), REVIEW_AUTH_TIMEOUT_MS, "Review access check timed out. Try again to check the latest permissions.", isCurrent);
}

function assertSameReviewScope(previous: ReviewContext, fresh: ReviewContext) {
  if (fresh.lockHash.toLowerCase() !== previous.lockHash.toLowerCase()) {
    throw new Error("Wallet account changed. Reload its review access.");
  }
  if (fresh.protocolCell.cellOutput.type?.hash() !== previous.protocolCell.cellOutput.type?.hash() ||
      fresh.campaignCell.cellOutput.type?.hash() !== previous.campaignCell.cellOutput.type?.hash()) {
    throw new Error("The campaign or protocol changed. Reload the submission queue.");
  }
}

function createReviewService(signer: ccc.Signer, context: ReviewContext, forApproval = false) {
  const codeHash = ccc.hexFrom(context.protocolData.protocol_config.script_code_hashes.ckb_boost_campaign_type_code_hash);
  const userCodeHash = ccc.hexFrom(context.protocolData.protocol_config.script_code_hashes.ckb_boost_user_type_code_hash);
  const protocolTypeHash = context.protocolCell.cellOutput.type?.hash();
  if (!protocolTypeHash) throw new Error("Protocol type script is unavailable.");
  let campaign: Campaign | null = null;
  if (forApproval) {
    const network = deploymentManager.getCurrentNetwork();
    const outPoint = deploymentManager.getContractOutPoint(network, "ckboostCampaignType");
    const deployedHash = deploymentManager.getContractCodeHash(network, "ckboostCampaignType");
    if (!outPoint || deployedHash?.toLowerCase() !== codeHash.toLowerCase() || !context.campaignCell.cellOutput.type) {
      throw new Error("Campaign contract configuration changed. Refresh before approving.");
    }
    campaign = new Campaign(outPoint, context.campaignCell.cellOutput.type, context.protocolCell, {
      executor: new ssri.ExecutorJsonRpc(process.env.NEXT_PUBLIC_SSRI_EXECUTOR_URL || "http://localhost:9090"),
    });
  }
  return new CampaignAdminService(signer, userCodeHash, protocolTypeHash, codeHash, context.protocolCell, campaign);
}

/** Concluding the winner pool must never rely on a quest filter or a stale
 * review queue. Re-scan all participants and recheck the campaign after it. */
export async function assertReviewComplete(
  data: Pick<ReviewDataset, "signer" | "campaignTypeId" | "context">,
  current: () => boolean
) {
  const {signer, campaignTypeId, context} = data;
  async function check() {
    const fresh = await readReviewContext(signer, campaignTypeId, current);
    assertSameReviewScope(context, fresh);
    if (!current() || !fresh.capabilities.isApproved || fresh.capabilities.status !== "completed" ||
        !fresh.capabilities.canEditCampaign || !fresh.capabilities.canReviewSubmissions ||
        fresh.campaignCell.outPoint.txHash !== context.campaignCell.outPoint.txHash ||
        fresh.campaignCell.outPoint.index !== context.campaignCell.outPoint.index ||
        fresh.protocolCell.outPoint.txHash !== context.protocolCell.outPoint.txHash ||
        fresh.protocolCell.outPoint.index !== context.protocolCell.outPoint.index) {
      throw Error("Campaign status or access changed. Refresh submissions before concluding.");
    }
    return fresh;
  }
  const snapshot = await check();
  const rows = await withReviewDeadline(active => createReviewService(createReviewReadSigner(signer, active), snapshot)
    .fetchCampaignSubmissions(campaignTypeId.toLowerCase() as ccc.Hex, false, true), REVIEW_SCAN_TIMEOUT_MS,
    "Could not verify the submission queue. Refresh submissions before concluding.", current);
  const latest = await check();
  if (buildReviewQueue(latest.campaignData.quests, rows.submissions).totals.pending) {
    throw Error("Review all pending submissions before concluding.");
  }
  // The campaign cell can remain unchanged while a different pool publishes
  // results. Recheck all seeds before preview and again before wallet dispatch.
  await assertCampaignResultsOpen({ ...latest, signer, client: signer.client, campaignTypeId }, current);
}

async function readCurrentContributorResponseOnce(signer: ccc.Signer, context: ReviewContext, userTypeId: string, questId: number, campaignTypeId: string) {
  const protocolHash = context.protocolCell.cellOutput.type!.hash();
  const typeScript = {
    codeHash: ccc.hexFrom(context.protocolData.protocol_config.script_code_hashes.ckb_boost_user_type_code_hash),
    hashType: "type" as const,
    args: ccc.hexFrom(ConnectedTypeID.encode({type_id: userTypeId, connected_key: protocolHash})),
  };
  for await (const cell of signer.client.findCellsByType(typeScript)) {
    const data = UserData.decode(cell.outputData);
    const records = data.submission_records.filter(record => normalizeReviewId(record.campaign_type_id) === campaignTypeId.toLowerCase() && Number(record.quest_id) === questId);
    return records.reduce<typeof records[number] | null>((latest, record) => !latest || Number(record.submission_timestamp) >= Number(latest.submission_timestamp) ? record : latest, null);
  }
  return null;
}

function readCurrentContributorResponse(signer: ccc.Signer, context: ReviewContext, userTypeId: string, questId: number, campaignTypeId: string, isCurrent: () => boolean) {
  return withReviewDeadline(active => readCurrentContributorResponseOnce(createReviewReadSigner(signer, active), context, userTypeId, questId, campaignTypeId), REVIEW_AUTH_TIMEOUT_MS, "Response freshness check timed out. Refresh and review the latest evidence before approving.", isCurrent);
}

export function useSubmissionReview(rawCampaignTypeId: string) {
  const campaignCache = useContext(QueryClientContext);
  const campaignTypeId = rawCampaignTypeId.toLowerCase();
  const signer = ccc.useSigner();
  const {confirmationTarget, explorerBaseUrl} = usePendingTransactions();
  const [dataset, setDataset] = useState<ReviewDataset | null>(null);
  const [access, setAccess] = useState<ReviewAccess>("loading");
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [approval, setApproval] = useState<ReviewApprovalState | null>(null);
  const [approvalTimes, setApprovalTimes] = useState<Record<string, number>>({});
  const [operationBusy, setOperationBusy] = useState(false);
  const request = useRef(0);
  const invalidateReads = useCallback(() => { request.current++; }, []);
  const current = useRef({signer, campaignTypeId, epoch: 0});
  const [walletRevision, setWalletRevision] = useState(0);
  if (current.current.signer !== signer || current.current.campaignTypeId !== campaignTypeId) current.current = {signer, campaignTypeId, epoch: current.current.epoch + 1};
  const approvalLock = useRef(false);
  const pendingContext = useRef<{signer: ccc.Signer; campaignTypeId: string; epoch: number; context: ReviewContext; state: ReviewApprovalState; receipt?: ReviewReceipt; signedHash?: ccc.Hex} | null>(null);
  const confirmationWait = useRef<typeof pendingContext.current>(null);

  const restoreApproval = useCallback((context: ReviewContext) => {
    if (!signer || pendingContext.current) return false;
    const key = reviewReceiptKey(signer.client, context.protocolCell.cellOutput.type?.hash(), campaignTypeId, context.lockHash);
    const receipt = key && readReviewReceipt(key);
    if (!receipt) return false;
    const {txHash, questId, userTypeIds} = receipt;
    const state: ReviewApprovalState = {phase:"pending", txHash, questId, userTypeIds, message:pendingMessage};
    pendingContext.current = {signer, campaignTypeId, epoch:current.current.epoch, context, state, receipt};
    approvalLock.current = true;
    setOperationBusy(true);
    setApproval(state);
    return true;
  }, [signer, campaignTypeId]);

  // An export calls the same callback again after resolving the submission content.
  // Do not let a previous queue finish downloading after a refresh or unmount.
  const activeQueue = useRef<ReviewDataset | null>(null);
  useEffect(() => {
    activeQueue.current = dataset;
    return () => {activeQueue.current = null;};
  }, [dataset]);
  const dropQueue = useCallback(() => {
    invalidateReads(); // A refresh already in flight must not restore a revoked queue.
    setRefreshing(false);
    activeQueue.current = null;
    setDataset(null);
  }, [invalidateReads]);
  const deny = useCallback((context: ReviewContext) => {
    dropQueue();
    // Only a verified pending invitation for this wallet and campaign has a next step.
    setAccess({
      status: context.capabilities.roles.reviewerPending && reviewerPermissionsEnabled() ? "invited" : "denied",
      epoch: current.current.epoch,
      // Losing approval permission alone must not remove the read-only tab.
      deniedViewer: context.capabilities.canViewSubmissions ? undefined : context.lockHash,
    });
  }, [dropQueue]);

  const refresh = useCallback(async (initial = false) => {
    if (approvalLock.current && !initial) return;
    const generation = ++request.current;
    if (!signer) {setDataset(null); setAccess("disconnected"); return;}
    if (initial) {setDataset(null); setAccess("loading");}
    else setRefreshing(true);
    // A top-up in another wallet can change the balance without changing the
    // campaign cell. Discard only the previous preflight quote, never a receipt.
    setApproval(previous => previous?.phase === "error" && previous.funding?.needsFunding && !previous.txHash
      ? null : previous);
    setError(null);
    const isCurrent = () => generation === request.current && current.current.signer === signer && current.current.campaignTypeId === campaignTypeId;
    try {
      const context = await readReviewContext(signer, campaignTypeId, isCurrent);
      if (!isCurrent()) return;
      if (!context.capabilities.canViewSubmissions) return deny(context);
      // Report progress without exposing the queue before the second check.
      // A manual refresh keeps the already authorized workspace mounted.
      if (initial) setAccess("scanning");
      const data = await withReviewDeadline(active => createReviewService(createReviewReadSigner(signer, active), context).fetchCampaignSubmissions(campaignTypeId.toLowerCase() as ccc.Hex,true), REVIEW_SCAN_TIMEOUT_MS, "Submission scan timed out after 30 seconds. Try again to reload this campaign's responses.", isCurrent);
      if (!isCurrent()) return;
      // Review membership and accepted IDs can change during the contributor scan.
      const latestContext = await readReviewContext(signer, campaignTypeId, isCurrent);
      if (!isCurrent()) return;
      assertSameReviewScope(context, latestContext);
      if (!latestContext.capabilities.canViewSubmissions) return deny(latestContext);
      const rewardDisplay = await contributorRewardDisplay(
        latestContext.protocolCell, latestContext.campaignCell,
        latestContext.protocolData.protocol_config.script_code_hashes.accepted_udt_type_scripts,
      ).catch(() => undefined);
      if (!isCurrent()) return;
      setDataset({...data, userDetails: new Map(Array.from(data.userDetails, ([id, user]) => [normalizeReviewId(id), user])), campaignData: latestContext.campaignData, context: latestContext, rewardDisplay, signer, campaignTypeId});
      setAccess("allowed");
      // Only a freshly authorized viewer can recover their own transaction.
      // Storage errors block approval but should not hide the review queue.
      try {restoreApproval(latestContext);} catch (failure) {setError(messageOf(failure));}
    } catch (failure) {
      if (!isCurrent()) return;
      setError(messageOf(failure));
      setDataset(null);
      setAccess("error");
    } finally {
      if (generation === request.current) setRefreshing(false);
    }
  }, [signer, campaignTypeId, deny, restoreApproval]);

  useEffect(() => signer?.onReplaced?.(() => {
    // The connector may reuse its signer. Invalidate the old queue before
    // any in-flight scan, export or approval can finish with the new wallet.
    current.current.epoch++;
    dropQueue();
    setAccess("loading");
    setApproval(null);
    setWalletRevision(revision => revision + 1);
  }), [signer, walletRevision, dropQueue]);

  useEffect(() => {
    setApprovalTimes({});
    if (pendingContext.current?.receipt) {
      // Keep the durable receipt for the original account, never display it
      // or keep another wallet locked while the original request completes.
      pendingContext.current = null;
      approvalLock.current = false;
      setOperationBusy(false);
    }
    if (!pendingContext.current) setApproval(null);
    // Let a discarded Strict Mode mount cancel before it starts a protocol RPC.
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) return refresh(true);
    });
    return () => { cancelled = true; invalidateReads(); };
  }, [refresh, invalidateReads, walletRevision]);

  const waitForApproval = useCallback(async () => {
    const pending = pendingContext.current;
    if (!pending?.state.txHash || confirmationWait.current === pending) return;
    confirmationWait.current = pending;
    const hash = pending.state.txHash as ccc.Hex;
    const signedHash = pending.receipt?.signedHash ?? pending.signedHash;
    const matchesApproval = (tx?: ccc.Transaction) => tx?.hash() === hash &&
      (signedHash === undefined || tx.hashFull() === signedHash);
    const sameScope = () => current.current.signer === pending.signer &&
      current.current.campaignTypeId === pending.campaignTypeId && current.current.epoch === pending.epoch;
    const viewer = {actorLockHash:pending.context.lockHash, campaignTypeId:pending.campaignTypeId};
    // A wallet may change accounts without replacing the signer, and another
    // tab can settle this campaign and start a different quest while we wait.
    const currentReceiptContext = async () => {
      const {receipt} = pending;
      if (!receipt) return pending.context;
      const active = () => sameScope() && pendingContext.current === pending;
      if (!active()) return;
      let verificationFailed = false;
      try {
        const fresh = await readReviewContext(pending.signer, pending.campaignTypeId, active);
        if (!active()) return;
        const key = reviewReceiptKey(pending.signer.client, fresh.protocolCell.cellOutput.type?.hash(), pending.campaignTypeId, fresh.lockHash);
        if (fresh.capabilities.canViewSubmissions && key === receipt.key) {
          const saved = readReviewReceipt(key);
          if (!saved || (saved.txHash === hash && saved.signedHash === signedHash)) return fresh;
        }
      } catch {
        if (!active()) return;
        verificationFailed = true;
      }
      // Discard only this stale view. The authorized reload recovers the
      // current wallet's pending receipt without signing or rebroadcasting.
      pendingContext.current = null;
      approvalLock.current = false;
      setOperationBusy(false);
      setApproval(null);
      setApprovalTimes({});
      dropQueue();
      if (verificationFailed) {
        setAccess("error");
        setError("Could not verify review access or the saved approval. Try again to reload the queue.");
        return;
      }
      await refresh(true);
    };
    setApproval({...pending.state, phase: "confirming", message: undefined});
    let receivedConfirmedTransaction = false;
    try {
      const client = pending.signer.client;
      // CCC counts blocks *after* inclusion. QA counts the inclusion block
      // as confirmation one, as do the funding receipts and the status badge.
      const target = pending.receipt ? Math.max(6, confirmationTarget) : confirmationTarget;
      if (pending.receipt && !Number.isSafeInteger(target)) throw Error(pendingMessage);
      const receipt = await client.waitTransaction(hash, pending.receipt ? target - 1 : target, 180000, 3000);
      if (receipt?.status !== "committed") throw new Error("Transaction is still awaiting confirmation.");
      if ((pending.receipt || signedHash) && !matchesApproval(receipt.transaction)) throw Error("The node returned another transaction.");
      receivedConfirmedTransaction = true;
      let tx = receipt.transaction;
      let confirmedAt: number | undefined;
      if (pending.receipt) {
        ({tx, confirmedAt} = await canonicalApproval(client, hash, receipt, target,
          () => sameScope() && pendingContext.current === pending && pending.signer.client === client));
      } else {
        try { confirmedAt = Number((await pending.signer.client.getTransactionWithHeader(hash))?.header?.timestamp) || undefined; } catch { /* Receipt confirmation is sufficient; time is optional. */ }
      }
      const previousCell = pending.context.campaignCell;
      const input = pending.receipt
        ? {txHash:pending.receipt.input.txHash, index:BigInt(pending.receipt.input.index)}
        : previousCell.outPoint;
      const typeHash = previousCell.cellOutput.type?.hash();
      const matches = tx.outputs.flatMap((output, i) => output.type?.hash() === typeHash ? [i] : []);
      if (!typeHash || tx.hash() !== hash || matches.length !== 1 ||
          !tx.inputs.some(item => item.previousOutput.eq(input)) ||
          !tx.outputs[matches[0]].lock.eq(previousCell.cellOutput.lock)) {
        throw new Error("Confirmed transaction did not contain the expected campaign. Refresh to inspect its current status.");
      }
      // History checks the live outpoint and its encoded data together. Keeping
      // the spent input here would hide earlier contributors' approval times.
      const [index] = matches;
      const campaignCell = ccc.Cell.from({outPoint: {txHash:hash, index:BigInt(index)},
        cellOutput:tx.outputs[index], outputData:tx.outputsData[index]});
      const confirmedCampaign = CampaignData.decode(campaignCell.outputData) as CampaignDataLike;
      const accepted = new Set(confirmedCampaign.quests.find(quest => Number(quest.quest_id) === pending.state.questId)?.accepted_submission_user_type_ids.map(normalizeReviewId) ?? []);
      if (pending.state.userTypeIds.some(id => !accepted.has(normalizeReviewId(id)))) throw new Error("Confirmed transaction did not approve all selected submissions. Refresh to inspect their current status.");
      const live = pending.receipt ? await currentReceiptContext() : pending.context;
      if (!live) return;
      if (pending.receipt && pending.signer.client !== client) throw Error(pendingMessage);
      if (pending.receipt) clearReviewReceipt(pending.receipt);
      if (sameScope()) {
        // Keep any newer campaign revision and the viewer's live permissions.
        const point = live.campaignCell.outPoint;
        const context = !pending.receipt || (point.txHash === input.txHash && point.index === input.index)
          ? {...live, campaignCell, campaignData: confirmedCampaign} : live;
        setDataset(previous => previous?.signer === pending.signer && previous.campaignTypeId === pending.campaignTypeId
          ? {...previous, campaignData: context.campaignData, context}
          : previous);
        if (confirmedAt) setApprovalTimes(previous => ({...previous, ...Object.fromEntries(pending.state.userTypeIds.map(id => [`${pending.state.questId}:${id.toLowerCase()}`, confirmedAt!]))}));
      }
      invalidateCampaignReads(campaignCache, live.protocolCell.cellOutput.type?.hash(), {id: pending.campaignTypeId});
      setApproval({...pending.state, phase: "confirmed", confirmedAt, message: "Approval confirmed on-chain.",
        feedback: sameScope() ? {...viewer, result:"approved"} : undefined});
      pendingContext.current = null;
      approvalLock.current = false;
      setOperationBusy(false);
    } catch (failure) {
      let rejected = false;
      try {
        const result = receivedConfirmedTransaction ? undefined : await pending.signer.client.getTransactionNoCache(hash);
        // A legacy QA receipt can still confirm the campaign mutation above.
        // Without its witness digest, a rejection cannot unlock another send.
        rejected = !receivedConfirmedTransaction && result?.status === "rejected" &&
          (!pending.receipt || !!signedHash) && matchesApproval(result.transaction);
      } catch { /* An unavailable RPC is not a rejected transaction. */ }
      if (pending.receipt) {
        const live = await currentReceiptContext();
        if (!live) return;
        // Apply permission changes even on timeout or rejection. Do not mark
        // submissions approved until their confirmation has been verified.
        setDataset(previous => previous?.signer === pending.signer && previous.campaignTypeId === pending.campaignTypeId
          ? {...previous, context:{...previous.context, capabilities:live.capabilities}}
          : previous);
      }
      const finalFailure = rejected || (!pending.receipt && receivedConfirmedTransaction);
      if (pending.receipt && finalFailure) clearReviewReceipt(pending.receipt);
      setApproval({...pending.state, phase: finalFailure ? "error" : "pending",
        feedback: sameScope() && rejected ? {...viewer, result:"rejected"} : undefined,
        message: rejected ? "The network rejected this approval."
          : receivedConfirmedTransaction ? messageOf(failure) : pendingMessage});
      if (finalFailure) {pendingContext.current = null; approvalLock.current = false;setOperationBusy(false);}
    } finally {
      if (confirmationWait.current === pending) confirmationWait.current = null;
    }
  }, [confirmationTarget, dropQueue, refresh, campaignCache]);

  const readActionContext = useCallback(async (
    queue: ReviewDataset, action: "approve" | "broadcast" | "export", isCurrent: () => boolean,
    approvals?: readonly string[],
  ) => {
    let fresh: ReviewContext;
    try {
      fresh = await readReviewContext(queue.signer, queue.campaignTypeId, isCurrent);
      if (!isCurrent()) throw new Error("Wallet or campaign changed. Reload the submission queue.");
      assertSameReviewScope(queue.context, fresh);
    } catch (failure) {
      if (isCurrent()) {
        dropQueue();
        setError(messageOf(failure));
        setAccess("error");
      }
      throw failure;
    }
    if (action === "export" ? !fresh.capabilities.canExportSubmissions : !fresh.capabilities.canReviewSubmissions) {
      deny(fresh);
      if (action === "export") throw new Error("Submission export permission changed. Reload the campaign.");
      if (action === "broadcast") throw new Error("Review permission was revoked before broadcast.");
      throw new Error("You are no longer assigned to review this campaign.");
    }
    if(action!=="export")await assertCampaignMutable({
      ...fresh,signer:queue.signer,client:queue.signer.client,campaignTypeId:queue.campaignTypeId,
    },isCurrent,approvals);
    return fresh;
  }, [deny, dropQueue]);

  const approve = useCallback(async (questId: number, rows: readonly ReviewRow[]) => {
    if (approvalLock.current || !signer || !dataset || activeQueue.current !== dataset || dataset.signer !== signer || dataset.campaignTypeId !== campaignTypeId) return;
    const pendingRows = [...new Map(rows.filter(row => row.status === "pending" && Number(row.quest_id) === questId && normalizeReviewId(row.campaign_type_id) === campaignTypeId.toLowerCase()).map(row=>[normalizeReviewId(row.userTypeId),row])).values()];
    if (!pendingRows.length) return;
    approvalLock.current = true;
    setOperationBusy(true);
    invalidateReads(); // An older refresh must not replace a later confirmed result.
    setRefreshing(false);
    const epoch = current.current.epoch;
    const isScopeCurrent = () => current.current.epoch === epoch && current.current.signer === signer && current.current.campaignTypeId === campaignTypeId;
    const assertScope = () => {if (!isScopeCurrent()) throw new Error("Wallet or campaign changed. Review again before approving.");};
    const state: ReviewApprovalState = {phase: "checking", questId, userTypeIds: pendingRows.map(row => row.userTypeId)};
    const viewer = {actorLockHash:dataset.context.lockHash, campaignTypeId};
    const funded = takeReviewFundingReturn(signer, {...viewer, questId, userTypeIds:state.userTypeIds});
    let requestingApproval = false;
    let walletRequested = false;
    let recorded = false;
    let signedHash: ccc.Hex | undefined;
    let funding: CompletionFundingRequirement | undefined;
    setApproval(state);
    try {
      let context = await readActionContext(dataset, "approve", isScopeCurrent, state.userTypeIds);
      assertScope();
      if (restoreApproval(context)) return;
      const quest = context.campaignData.quests.find(quest => Number(quest.quest_id) === questId);
      if (!quest) throw new Error("This quest is no longer available. Refresh the queue.");
      const unsupported = unsupportedReviewRewardReason(quest);
      if (unsupported) throw new Error(unsupported);
      const displayedQuest = dataset.campaignData.quests.find(item => Number(item.quest_id) === questId);
      if (!displayedQuest || ccc.stringify(quest.metadata) !== ccc.stringify(displayedQuest.metadata) || ccc.stringify(quest.sub_tasks) !== ccc.stringify(displayedQuest.sub_tasks)) throw new Error("Quest requirements changed. Refresh and review the latest requirements before approving.");
      const accepted = new Set(quest.accepted_submission_user_type_ids.map(normalizeReviewId));
      if (pendingRows.some(row => accepted.has(row.userTypeId))) throw new Error("One of these submissions has already been approved. Refresh the queue.");
      for (let index = 0; index < pendingRows.length; index += 4) {
        await Promise.all(pendingRows.slice(index, index + 4).map(async row => {
          const latest = await readCurrentContributorResponse(signer, context, row.userTypeId, questId, campaignTypeId, isScopeCurrent);
          if (!latest || Number(latest.submission_timestamp) !== Number(row.submission_timestamp) || latest.submission_content !== row.submission_content) throw new Error("A contributor updated their response. Refresh and review the latest evidence before approving.");
        }));
        assertScope();
      }
      const finalContext = await readActionContext(dataset, "approve", isScopeCurrent, state.userTypeIds);
      assertScope();
      const finalQuest = finalContext.campaignData.quests.find(item => Number(item.quest_id) === questId);
      if (!finalQuest) throw new Error("This quest is no longer available. Refresh the queue.");
      const latestUnsupported = unsupportedReviewRewardReason(finalQuest);
      if (latestUnsupported) throw new Error(latestUnsupported);
      if (ccc.stringify(finalQuest.metadata) !== ccc.stringify(quest.metadata) || ccc.stringify(finalQuest.sub_tasks) !== ccc.stringify(quest.sub_tasks)) throw new Error("Quest requirements changed before signing. Refresh and review again.");
      const latestAccepted = new Set(finalQuest.accepted_submission_user_type_ids.map(normalizeReviewId));
      if (pendingRows.some(row => latestAccepted.has(normalizeReviewId(row.userTypeId)))) throw new Error("One of these submissions has already been approved. Refresh the queue.");
      context = finalContext;
      if(reviewerPermissionsEnabled()&&context.capabilities.canEditCampaign){
        const {readCompletionApprovalFunding}=await import("./completion-approval-funding");
        const queue = buildReviewQueue([finalQuest], dataset.submissions);
        const required = await readCompletionApprovalFunding(signer, campaignTypeId, questId, state.userTypeIds.length, isScopeCurrent, queue.totals.pending);
        assertScope();
        const point=(cell:ccc.Cell)=>`${cell.outPoint.txHash}:${cell.outPoint.index}`;
        if(required.campaignOutPoint!==point(context.campaignCell)||required.protocolOutPoint!==point(context.protocolCell)||required.campaignDataHex!==context.campaignCell.outputData||required.protocolDataHex!==context.protocolCell.outputData)throw Error("Campaign or Protocol changed while checking funding. Refresh before approving.");
        if (required.needsFunding) {
          funding = required;
          const selection = state.userTypeIds.length === 1 ? "this submission" : "these submissions";
          throw Error(`Campaign reward funding is insufficient. Add the missing rewards, confirm the deposit, then return to review ${selection}.`);
        }
      }
      if(context.capabilities.roles.reviewerEdit)await verifyReviewerCodes(signer.client,assertScope);
      const key = reviewReceiptKey(signer.client, context.protocolCell.cellOutput.type?.hash(), campaignTypeId, context.lockHash);
      const rememberAttempt = (txHash: ccc.Hex) => {
        if (!key) return;
        const point = context.campaignCell.outPoint;
        const receipt: ReviewReceipt = {key, txHash, signedHash, questId, userTypeIds:state.userTypeIds,
          input:{txHash:point.txHash, index:String(point.index)}};
        saveReviewReceipt(receipt);
        recorded = true;
        const waiting: ReviewApprovalState = {...state, phase:"submitting", txHash};
        pendingContext.current = {signer, campaignTypeId, epoch, context, state:waiting, receipt};
        setApproval(waiting);
      };
      const guardedSigner = createContributorSigner(signer, async () => {
        assertScope();
        if (key && (activeQueue.current !== dataset || readReviewReceipt(key))) {
          throw Error("The queue changed or another approval is awaiting confirmation. Refresh before approving again.");
        }
        const latest = await readActionContext(dataset, "broadcast", isScopeCurrent, state.userTypeIds);
        assertScope();
        if(latest.capabilities.roles.reviewerEdit)await verifyReviewerCodes(signer.client,assertScope);
        assertScope();
        if (latest.campaignCell.outPoint.txHash !== context.campaignCell.outPoint.txHash || latest.campaignCell.outPoint.index !== context.campaignCell.outPoint.index) throw new Error("Campaign changed while the approval was being built. Refresh and review again.");
        for (let index = 0; index < pendingRows.length; index += 4) {
          await Promise.all(pendingRows.slice(index, index + 4).map(async row => {
            const response = await readCurrentContributorResponse(signer, latest, row.userTypeId, questId, campaignTypeId, isScopeCurrent);
            if (!response || Number(response.submission_timestamp) !== Number(row.submission_timestamp) || response.submission_content !== row.submission_content) throw new Error("A response changed before broadcast. Refresh and review the latest evidence.");
          }));
          assertScope();
        }
      }, transaction => {
        const signed = ccc.Transaction.from(transaction);
        signedHash = signed.hashFull();
        if (key) {
          assertScope();
          if (activeQueue.current !== dataset) throw Error("The approval queue is no longer active.");
          rememberAttempt(signed.hash());
        } else if (isScopeCurrent()) setApproval({...state, phase:"submitting"});
      }, !!key || context.capabilities.roles.reviewerEdit, undefined, () => {
        assertScope();
        walletRequested = true;
        setApproval({...state, phase: "signing"});
      });
      const service = createReviewService(guardedSigner, context, true);
      // Contract execution and fee preparation can fail before the wallet is called.
      setApproval({...state, message: "Preparing the approval transaction…"});
      requestingApproval = true;
      // The same-protocol campaign input authorizes exact Points minting for
      // the real reviewer. No server administrator co-signature is needed.
      const args: [ccc.Hex, number, ccc.Hex[]] = [campaignTypeId as ccc.Hex, questId, state.userTypeIds as ccc.Hex[]];
      const txHash = key
        ? await withReviewApprovalLock(key, () => {
          assertScope();
          if (activeQueue.current !== dataset || readReviewReceipt(key)) throw Error("Refresh the queue before approving again.");
          return service.approveCompletion(...args, {allowFeeRetry:false});
        })
        : await service.approveCompletion(...args);
      requestingApproval = false;
      if (key) {
        if (!isScopeCurrent()) return;
        if (!pendingContext.current) rememberAttempt(txHash as ccc.Hex);
        if (pendingContext.current?.state.txHash !== txHash) throw Error("The node returned another transaction.");
      } else {
        pendingContext.current = {signer, campaignTypeId, epoch, context, state: {...state, txHash}, signedHash};
      }
      setApproval({...state, phase: "confirming", txHash});
      await waitForApproval();
    } catch (failure) {
      if (recorded && !isScopeCurrent()) return;
      const pending = pendingContext.current;
      if (pending?.receipt && pending.epoch === epoch && isScopeCurrent()) {
        // The RPC acknowledgement may have been lost. Only reconcile the
        // locally observed hash, even if the wallet returned another hash.
        setApproval({...pending.state, phase:"pending", message:pendingMessage});
      } else if (!pending) {
        approvalLock.current = false;
        setOperationBusy(false);
        if (isScopeCurrent()) {
          const canceled = requestingApproval && walletRequestCanceled(failure);
          // Keep the outcome visible after the temporary wallet notice disappears.
          const noDetail = !(failure instanceof Error && failure.message.trim());
          const detail = noDetail && requestingApproval
            ? walletRequested
              ? "The wallet request did not complete. Check your wallet before trying again."
              : "Could not prepare the approval. No signature was requested. Refresh the submissions and try again."
            : messageOf(failure);
          const message = !canceled ? detail : funded
            ? "Your deposit was confirmed. You canceled the approval. Review the pending submissions before retrying."
            : "You canceled the approval in your wallet.";
          setApproval({...state, phase: "error", message, funding,
            feedback: canceled ? {...viewer, result: funded ? "funded-canceled" : "canceled"} : undefined});
        }
      }
    }
  }, [signer, dataset, campaignTypeId, waitForApproval, invalidateReads, readActionContext, restoreApproval]);

  const authorizeExport = useCallback(async () => {
    const generation = request.current;
    const isCurrent = () => generation === request.current && current.current.signer === signer &&
      current.current.campaignTypeId === campaignTypeId && activeQueue.current === dataset;
    if (!signer || !dataset || dataset.signer !== signer || dataset.campaignTypeId !== campaignTypeId || !isCurrent()) {
      throw new Error("Reload this wallet's current submission access before exporting.");
    }
    await readActionContext(dataset, "export", isCurrent);
    if (!isCurrent()) throw new Error("The submission queue changed during export.");
  }, [signer, dataset, campaignTypeId, readActionContext]);
  const denial = signer && typeof access !== "string" && access.epoch === current.current.epoch ? access : null;
  const status = !signer ? "disconnected" : typeof access === "string" ? access : denial?.status ?? "loading";
  return {dataset: dataset && dataset.signer === signer && dataset.campaignTypeId === campaignTypeId ? dataset : null, access: status, deniedViewer: denial?.deniedViewer, refreshing, error, refresh, approval, approvalTimes, approve, authorizeExport, checkConfirmation: waitForApproval, explorerBaseUrl, busy: operationBusy};
}
