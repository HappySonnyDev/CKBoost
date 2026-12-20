"use client";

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
import { RevampButton } from "./ui";
import page from "./contributor.module.css";
import ui from "./reward-workflow-preview.module.css";
import styles from "./reward-conclusion.module.css";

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
  return result.info ? <RefundCard request={request} info={result.info} onRefresh={() => retry((n) => n + 1)} /> : null;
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
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<BonusPreview>();
  const [attempted, setAttempted] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const mounted = useRef(false),
    lock = useRef(false);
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
      } else if (!attempted) {
        setAttempted(true);
        const receipt = await submitBonusRefund(request, preview, current);
        if (current()) setStatus("Check the refund transaction on Testnet. " + receipt.transactionHash);
      } else {
        const result = await checkBonusRefund(request, preview, current);
        if (!current()) return;
        if (result.status === "confirmed") {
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
  return (
    <section className={page.unusedFunding} aria-label="Unused winner funding">
      <div>
        <h2>Unused winner funding</h2>
        <strong>{format(confirmed ? 0n : info.unused, info)}</strong>
        <p>Reserved for contributors · {format(info.reserved, info)}</p>
        {confirmed && <p role="status">Unused funds reclaimed on Testnet.</p>}
        {info.receipt ? (
          <Link href={info.recovery}>Check saved transaction →</Link>
        ) : (
          !confirmed &&
          info.canReturn &&
          info.unused > 0n && (
            <div>
              <RevampButton disabled={busy} onClick={act}>
                Reclaim unused funds
              </RevampButton>
            </div>
          )
        )}
      </div>
      {open && (
        <RewardActionDialog
          title="Reclaim unused funds"
          description="Earned rewards stay reserved for contributors."
          busy={busy}
          onClose={() => {
            setOpen(false);
            setPreview(undefined);
            setError("");
            if (attempted) onRefresh();
          }}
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
          {status && <p role="status">{status}</p>}
          {error && (
            <p role="alert" className={ui.error}>
              {error}
            </p>
          )}
          {attempted && <Link href={info.recovery}>Check or recover saved transaction →</Link>}
          <div className={ui.modalActions}>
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
              <RevampButton loading={busy} disabled={!preview} onClick={act}>
                {attempted ? "Check confirmation" : "Continue in wallet"}
              </RevampButton>
            )}
          </div>
        </RewardActionDialog>
      )}
    </section>
  );
}
