"use client";
import { SigningProgress, type SigningStage } from "./signing-progress";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { withReviewDeadline, REVIEW_SCAN_TIMEOUT_MS } from "@/lib/revamp/review-request";
import { displayPrize } from "@/lib/revamp/campaign-conclusion";
import { campaignPointUnit } from "@/lib/revamp/campaign-labels";
import {
  readBonusRefund,
  prepareBonusRefund,
  submitBonusRefund,
  checkBonusRefund,
  type RefundRequest,
  type BonusRefund,
  type BonusPreview,
} from "@/lib/revamp/reward-reclaim-action";
import { RewardActionDialog } from "./reward-conclusion-dialog";
import { useRefundFocus } from "./use-refund-focus";
import { RevampButton } from "./ui";
import page from "./contributor.module.css";
import ui from "./reward-workflow-preview.module.css";
import styles from "./reward-conclusion.module.css";
import refund from "./original-quest-refund.module.css";

const format = (value: bigint, info: BonusRefund) =>
  info.token
    ? displayPrize(value, 0) + " " + (info.tokenKind === "points" ? campaignPointUnit(value) : "QAUDT")
    : displayPrize(value) + " CKB (Testnet)";

export default function CampaignBonusRefund({ id, actor, signer, cell }: RefundRequest) {
  const [attempt, retry] = useState(0);
  const request = useMemo(() => ({ id, actor, signer, cell, attempt }), [id, actor, signer, cell, attempt]);
  const [result, setResult] = useState<{ request: typeof request; info?: BonusRefund | null; failed?: boolean }>();
  useEffect(() => {
    let active = true;
    withReviewDeadline(
      (current) => readBonusRefund(request, current),
      REVIEW_SCAN_TIMEOUT_MS,
      "The refund check timed out.",
      () => active
    ).then(
      (info) => {
        if (active) setResult({ request, info });
      },
      (error) => {
        if (active)
          setResult({ request, failed: error?.message !== "Initialize this campaign’s QA reward pool first." });
      }
    );
    return () => {
      active = false;
    };
  }, [request]);

  if (result?.request !== request) return null;
  if (result.failed)
    return (
      <section className={page.unusedFunding} aria-label="Unused winner funding">
        <p role="alert">Couldn’t verify the winner pool.</p>
        <RevampButton size="small" variant="secondary" onClick={() => retry((n) => n + 1)}>
          Retry
        </RevampButton>
      </section>
    );
  const info = result.info;
  if (!info) return null;
  if (info.locked)
    return (
      <section className={page.unusedFunding} aria-label="Winner funding">
        <div>
          <h2>Winner funding</h2>
          <strong>{format(info.unused, info)}</strong>
          <p>Reclaim unused funds after you conclude the campaign.</p>
        </div>
      </section>
    );
  return <RefundCard request={request} info={info} onRefresh={() => retry((n) => n + 1)} />;
}

function RefundCard({
  request,
  info,
  onRefresh,
}: {
  request: RefundRequest;
  info: BonusRefund;
  onRefresh: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [stage, setStage] = useState<SigningStage>("preparing");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<BonusPreview>();
  const [submission, setSubmission] = useState<"attempted" | "submitted">();
  const submitted = submission === "submitted";
  const [confirmed, setConfirmed] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const mounted = useRef(false),
    lock = useRef(false);
  const { reclaimButton, checkButton, successMessage, restoreFocus } = useRefundFocus(busy, open, submitted, confirmed);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const current = () => mounted.current;

  async function act() {
    if (lock.current || confirmed || info.receipt || !info.canReturn || !info.unused) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      if (!preview) {
        setOpen(true);
        const value = await withReviewDeadline(
          (guard) => prepareBonusRefund(request, info, guard),
          REVIEW_SCAN_TIMEOUT_MS,
          "The refund review timed out.",
          current
        );
        if (current()) setPreview(value);
      } else if (!submission) {
        setSubmission("attempted");
        const receipt = await submitBonusRefund(request, preview, current, next => {
          if (current()) setStage(next);
        });
        if (!current()) return;
        if (receipt.transactionHash !== preview.transactionHash) throw Error("The recorded refund changed. Refresh balances.");
        restoreFocus.current = true;
        setSubmission("submitted");
        setStatus("Check the saved transaction on Testnet. No further signature is needed.");
      } else if (submitted) {
        restoreFocus.current = true;
        const result = await withReviewDeadline(
          (guard) => checkBonusRefund(request, preview, guard),
          REVIEW_SCAN_TIMEOUT_MS,
          "The confirmation check timed out. Keep the saved transaction.",
          current
        );
        if (!current()) return;
        if (result.status === "confirmed" && result.confirmations >= 6) {
          setConfirmed(true);
          setOpen(false);
        } else
          setStatus(
            result.status === "pending"
              ? "Waiting for confirmation · " + result.confirmations + "/6"
              : "Confirmation unavailable. Check your saved transaction."
          );
      }
    } catch (e) {
      if (current()) setError(e instanceof Error ? e.message : "The refund could not be verified.");
    } finally {
      lock.current = false;
      if (current()) setBusy(false);
    }
  }
  function close() {
    restoreFocus.current = true;
    setOpen(false);
    if (submitted) return;
    setPreview(undefined);
    setError("");
    if (submission) onRefresh();
  }
  const check = submitted && preview && (
    <>
      {!open && <p className={refund.transaction}>Transaction <code>{preview.transactionHash}</code></p>}
      {!open && status && <p role="status">{status}</p>}
      {!open && error && <p role="alert" className={refund.error}>{error}</p>}
      <Link href={info.recovery}>Check or recover saved transaction →</Link>
      <div className={open ? ui.modalActions : undefined}>
        <RevampButton ref={checkButton} disabled={busy} loading={busy} variant="secondary" onClick={act}>
          Check confirmation
        </RevampButton>
      </div>
    </>
  );
  return (
    <section className={page.unusedFunding} aria-label="Unused winner funding">
      <div>
        <h2>Unused winner funding</h2>
        <strong>{format(confirmed ? 0n : info.unused, info)}</strong>
        <p>Reserved for contributors · {format(info.reserved, info)}</p>
        {confirmed ? (
          <p ref={successMessage} tabIndex={-1} role="status">Unused funds reclaimed on Testnet.</p>
        ) : info.receipt ? (
          <Link href={info.recovery}>Check saved transaction →</Link>
        ) : submitted ? !open && check : (
          info.canReturn &&
          info.unused > 0n && (
            <div>
              <RevampButton ref={reclaimButton} disabled={busy} onClick={act}>
                Reclaim unused funds
              </RevampButton>
            </div>
          )
        )}
      </div>
      {open && (submitted || (busy && preview)) ? (
        <SigningProgress title="Reclaim unused funds" stage={submitted ? "confirming" : stage}
          paused={!!submitted && !busy} detail={status || undefined} error={error}
          txHash={submitted ? preview?.transactionHash : undefined}
          onClose={busy ? undefined : close}>
          {check}
        </SigningProgress>
      ) : open && (
        <RewardActionDialog
          title="Reclaim unused funds"
          description="Earned rewards stay reserved for contributors."
          busy={busy}
          onClose={close}
        >
          <div className={styles.refund}>
            <strong>{format(info.unused, info)}</strong>
            <p>
              Returns to the funding wallet ·{" "}
              <span title={info.address}>
                {info.address.slice(0, 7)}…{info.address.slice(-5)}
              </span>
            </p>
          </div>
          {error && <p role="alert" className={ui.error}>{error}</p>}
          {error && submission && <Link href={info.recovery}>Check or recover saved transaction →</Link>}
          <div className={ui.modalActions + " " + refund.reviewActions}>
            {preview && (
              <p className={styles.cost}>
                {"newStorageShannons" in preview && (
                  <>New storage {displayPrize(BigInt(preview.newStorageShannons))} tCKB · </>
                )}
                Network fee {displayPrize(BigInt(preview.feeShannons))} tCKB
              </p>
            )}
            {error ? (
              <RevampButton onClick={onRefresh}>Refresh balances</RevampButton>
            ) : (
              <RevampButton loading={busy} disabled={!preview || busy} onClick={act}>
                Continue in wallet
              </RevampButton>
            )}
          </div>
        </RewardActionDialog>
      )}
    </section>
  );
}
