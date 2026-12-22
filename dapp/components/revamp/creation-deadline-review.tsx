"use client";

import {useEffect, useRef, useState} from "react";
import {formatCampaignSchedule} from "@/lib/revamp/campaign-discovery";
import type {CreationAuthorizationSnapshot} from "@/lib/revamp/creation-authorization";
import {submitRewardQaDeadline, type RewardQaDeadlineReview} from "@/lib/revamp/reward-qa-deadline";
import {checkRewardQaDeadlineReceipt, clearRewardQaDeadlineReceipt, readRewardQaDeadlineReceipt,
  type RewardQaDeadlineReceipt} from "@/lib/revamp/reward-qa-receipt";
import {verifyReviewerCodes} from "@/lib/revamp/reviewer-access-code";
import {REVIEW_AUTH_TIMEOUT_MS, withReviewDeadline} from "@/lib/revamp/review-request";
import {SigningProgress, type SigningStage} from "./signing-progress";
import {CreationModal} from "./creation-modal";
import {RevampButton} from "./ui";
import styles from "./creation-workspace.module.css";

export type DeadlineAction = RewardQaDeadlineReview | RewardQaDeadlineReceipt;
type Props = {
  snapshot: CreationAuthorizationSnapshot;
  action: DeadlineAction;
  zone: string;
  onClose: () => void;
  onResolved: (confirmed: boolean, endSeconds: string) => void;
};

/** Reuse the independent Testnet deadline receipt, including after reload or a lost RPC response. */
export function CreationDeadlineReview({snapshot, action, zone, onClose, onResolved}: Props) {
  const [receipt, setReceipt] = useState("transactionHash" in action ? action : null);
  const [stage, setStage] = useState<SigningStage>("preparing");
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const current = useRef(snapshot);
  const running = useRef(false);
  const mounted = useRef(true);
  current.current = snapshot;
  useEffect(() => {
    mounted.current = true;
    return () => {mounted.current = false;};
  }, []);
  const matches = () => mounted.current && current.current === snapshot;
  const profile = "signerLockHash" in action ? action.signerLockHash : action.actor;
  const format = (seconds: string) => formatCampaignSchedule(Number(seconds) * 1000, zone);

  async function proceed() {
    if (running.current || !matches()) return;
    running.current = true;
    setStage("preparing");
    setBusy(true);
    setError("");
    setProgress("Checking the current Testnet transaction…");
    try {
      if (snapshot.lockHash !== profile || snapshot.campaignTypeId !== action.campaignTypeId)
        throw Error("The campaign or wallet changed. Reopen this review.");
      const saved = readRewardQaDeadlineReceipt(profile, action.campaignTypeId, localStorage);
      if (saved || receipt) {
        const tx = receipt ?? saved!;
        setReceipt(tx);
        const result = await withReviewDeadline(
          active => checkRewardQaDeadlineReceipt(snapshot.client, tx, active),
          REVIEW_AUTH_TIMEOUT_MS, "The confirmation check timed out. Keep the saved receipt and check again.", matches,
        );
        if (!matches()) return;
        if (result.status === "confirmed" || result.status === "rejected") {
          clearRewardQaDeadlineReceipt(tx, localStorage);
          onResolved(result.status === "confirmed", tx.newEndSeconds);
        } else {
          setProgress(result.status === "pending" ? `Waiting for confirmations · ${result.confirmations}/6` :
            "The transaction is not yet confirmed. Keep the receipt and check again.");
        }
        return;
      }
      if (!("signerLockHash" in action)) return;
      await verifyReviewerCodes(snapshot.client, () => {
        if (!matches()) throw Error("The editor changed. Review the current campaign again.");
      });
      await submitRewardQaDeadline(snapshot.signer, action, matches, (step, detail) => {
        if (!matches()) return;
        setStage(step === "signing" ? "wallet" : step === "broadcasting" ? "submitting" : "preparing");
        setProgress(detail);
      });
      if (!matches()) return;
      const sent = readRewardQaDeadlineReceipt(profile, action.campaignTypeId, localStorage);
      if (!sent) throw Error("Check the transaction in your wallet before continuing.");
      setReceipt(sent);
      setProgress("Submitted. Check for six confirmations.");
    } catch (failure) {
      if (!matches()) return;
      // The node may have accepted the signed transaction even if the request timed out.
      try {
        const saved = readRewardQaDeadlineReceipt(profile, action.campaignTypeId, localStorage);
        if (saved) setReceipt(saved);
      } catch { /* Keep the original error visible. */ }
      setProgress("");
      setError(failure instanceof Error ? failure.message : "The deadline update could not be verified.");
    } finally {
      running.current = false;
      if (matches()) setBusy(false);
    }
  }

  if (busy || receipt) return <SigningProgress title="Deadline update"
    stage={receipt ? "confirming" : stage}
    txHash={receipt?.transactionHash} detail={progress || undefined} error={error}
    paused={!busy && !!receipt} onClose={busy ? undefined : onClose}>
    {receipt && <>
      <p>New end time · {format(receipt.newEndSeconds)}</p>
      <RevampButton disabled={busy} loading={busy} onClick={() => void proceed()}>Check confirmation</RevampButton>
    </>}
  </SigningProgress>;

  return <CreationModal open kind="compact" title="Extend campaign deadline"
    description="Review the new end time on the independent Testnet."
    onClose={() => {if (!running.current) onClose();}}>
    <div className={styles.deadlineDetails}>
      <strong>{snapshot.campaignData?.metadata.title}</strong>
      {"oldEndSeconds" in action && <>
        <p>Current end time · {format(action.oldEndSeconds)}</p>
        <p>New end time · {format(action.newEndSeconds)}</p>
        <p>{action.followingQuestIds.length ? `Quest deadlines that move with the campaign · ${action.followingQuestIds.map(id => "#"+id).join(", ")}` : "No quest deadlines will change."}</p>
        <p className={styles.caption}>Content, approvals, permissions and rewards stay unchanged. No new storage. Maximum network fee 1 tCKB.</p>
      </>}
      {error && <p className={styles.fieldError} role="alert">{error}</p>}
    </div>
    <div className={styles.modalActions}>
      <RevampButton variant="secondary" onClick={onClose}>Cancel</RevampButton>
      <RevampButton disabled={busy} loading={busy} onClick={() => void proceed()}>Continue to wallet</RevampButton>
    </div>
  </CreationModal>;
}
