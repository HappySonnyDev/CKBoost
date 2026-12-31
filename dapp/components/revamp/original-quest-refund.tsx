"use client";
import { SigningProgress, type SigningStage } from "./signing-progress";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { displayPrize } from "@/lib/revamp/campaign-conclusion";
import { withReviewDeadline, REVIEW_SCAN_TIMEOUT_MS } from "@/lib/revamp/review-request";
import type { RefundRequest } from "@/lib/revamp/reward-reclaim-action";
import {
  isOriginalRefundEnabled,
  readOriginalRefund,
  prepareOriginalRefund,
  submitOriginalRefund,
  checkOriginalRefund,
  type OriginalInfo,
  type OriginalPreview,
} from "@/lib/revamp/original-funding-action";
import { RewardActionDialog } from "./reward-conclusion-dialog";
import { useRefundFocus } from "./use-refund-focus";
import { RevampButton } from "./ui";
import page from "./contributor.module.css";
import ui from "./reward-workflow-preview.module.css";
import styles from "./reward-conclusion.module.css";
import refund from "./original-quest-refund.module.css";

const storage = (capacity: bigint | string) => displayPrize(BigInt(capacity)) + " tCKB";
const amount = (units: bigint, capacity: bigint, empty = false) =>
  units > 0n ? displayPrize(empty ? 0n : units, 0) + " QAUDT" : storage(empty ? 0n : capacity);

export default function OriginalQuestRefund({ children, ...request }: RefundRequest & { children: ReactNode }) {
  if (
    process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA !== "1" ||
    request.signer.client.addressPrefix !== "ckt" ||
    !isOriginalRefundEnabled(request.id, request.actor)
  ) return <>{children}</>;
  return <AuditedFunding {...request} />;
}

function AuditedFunding({ id, actor, signer, cell }: RefundRequest) {
  const request = useMemo(() => ({ id, actor, signer, cell }), [id, actor, signer, cell]);
  const [retry, refresh] = useState<{ request?: RefundRequest; warning?: string }>({});
  const scope = useMemo(() => ({ request, retry }), [request, retry]);
  const [read, setRead] = useState<{ scope: typeof scope; info?: OriginalInfo }>();
  useEffect(() => {
    let current = true;
    withReviewDeadline(
      (guard) => readOriginalRefund(request, guard),
      REVIEW_SCAN_TIMEOUT_MS,
      "The campaign funding check timed out.",
      () => current
    ).then(
      (info) => { if (current) setRead({ scope, info }); },
      () => { if (current) setRead({ scope }); }
    );
    return () => { current = false; };
  }, [scope, request]);

  const result = read?.scope === scope ? read : undefined;
  if (!result?.info)
    return (
      <section className={page.unusedFunding} aria-label="Unused quest funding">
        <div>
          <h2>Unused quest funding</h2>
          {result ? (
            <>
              <p role="alert">Couldn’t verify the original funding and saved transaction.</p>
              <div><RevampButton variant="secondary" onClick={() => refresh({})}>Retry</RevampButton></div>
            </>
          ) : <p role="status">Checking campaign funding…</p>}
        </div>
      </section>
    );
  return (
    <RefundCard
      request={request}
      info={result.info}
      warning={retry.request === request ? retry.warning : undefined}
      reread={(warning) => refresh({ request, warning })}
    />
  );
}

function RefundCard({ request, info, warning, reread }: {
  request: RefundRequest;
  info: OriginalInfo;
  warning?: string;
  reread: (message: string) => void;
}) {
  const [preview, setPreview] = useState<OriginalPreview>();
  const [receipt, setReceipt] = useState(info.receipt);
  const [open, setOpen] = useState(false);
  const [stage, setStage] = useState<SigningStage>("preparing");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState(info.confirmed ? "" : warning ?? "");
  const [confirmed, setConfirmed] = useState(info.confirmed);
  const [toast, setToast] = useState("");
  const mounted = useRef(false), running = useRef(false);
  const { reclaimButton, checkButton, successMessage, restoreFocus } = useRefundFocus(busy, open, !!receipt, confirmed);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 6000);
    return () => clearTimeout(timer);
  }, [toast]);

  const units = receipt ? BigInt(receipt.units) : info.units;
  const capacity = receipt ? BigInt(receipt.capacity) : info.capacity;
  const available = !confirmed && !receipt && capacity > 0n;
  const current = () => mounted.current;

  async function act() {
    if (running.current || confirmed || (!available && !receipt)) return;
    running.current = true;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      if (receipt) {
        restoreFocus.current = true;
        const result = await withReviewDeadline(
          (guard) => checkOriginalRefund(request, receipt, guard),
          REVIEW_SCAN_TIMEOUT_MS,
          "The confirmation check timed out. Keep the saved transaction.",
          current
        );
        if (!current()) return;
        if (result.status === "confirmed" && result.confirmations >= 6) {
          setConfirmed(true);
          setOpen(false);
          setToast(amount(units, capacity) + " successfully returned to the funding wallet");
        } else {
          setStatus(result.status === "pending"
            ? "Waiting for confirmation · " + result.confirmations + "/6"
            : "Confirmation unavailable. Keep the saved transaction and check again.");
        }
      } else if (preview) {
        const saved = await submitOriginalRefund(request, preview, current, next => {
          if (current()) setStage(next);
        });
        if (!current()) return;
        if (saved.transactionHash !== preview.transactionHash) throw Error("The recorded refund changed.");
        restoreFocus.current = true;
        setReceipt(saved);
        setStatus("Check the saved transaction on Testnet. No further signature is needed.");
      } else {
        setOpen(true);
        const value = await withReviewDeadline(
          (guard) => prepareOriginalRefund(request, guard),
          REVIEW_SCAN_TIMEOUT_MS,
          "The refund review timed out.",
          current
        );
        if (!current()) return;
        if (value.actorLockHash !== request.actor || value.campaignTypeId !== request.id ||
            value.units !== info.units.toString() || value.capacity !== info.capacity.toString() ||
            value.address !== info.address) throw Error("The funding balance or recipient changed. Review it again.");
        setPreview(value);
      }
    } catch (e) {
      if (!current()) return;
      const message = e instanceof Error ? e.message : "The refund could not be verified.";
      // A wallet error can follow a persisted signature. Drop the entire preview,
      // reread the receipt and allow only confirmation if a transaction exists.
      if (receipt) setError(message);
      else reread(message);
    } finally {
      running.current = false;
      if (current()) setBusy(false);
    }
  }

  function close() {
    restoreFocus.current = true;
    setOpen(false);
    setPreview(undefined);
  }
  const check = receipt && (
    <>
      {!open && <p className={refund.transaction}>Transaction <code>{receipt.transactionHash}</code></p>}
      {!open && status && <p role="status">{status}</p>}
      <div className={open ? ui.modalActions : undefined}>
        <RevampButton ref={checkButton} variant="secondary" disabled={busy} loading={busy} onClick={act}>Check confirmation</RevampButton>
      </div>
    </>
  );
  return (
    <>
      <section className={page.unusedFunding} aria-label="Unused quest funding">
        <div>
          <h2>Unused quest funding</h2>
          <strong>{amount(units, capacity, confirmed)}</strong>
          {confirmed ? <p ref={successMessage} tabIndex={-1}>All unused funding was reclaimed.</p> : (
            <>
              {error && !open && <p role="alert" className={refund.error}>{error}</p>}
              {receipt ? !open && check : available ? (
                <>
                  <p>{units > 0n ? "Available to reclaim on Testnet." : "Unused storage available to reclaim on Testnet."} Earned rewards stay reserved for contributors.</p>
                  <div>
                    <RevampButton ref={reclaimButton} variant="secondary" disabled={busy} onClick={act}>Reclaim unused funds</RevampButton>
                  </div>
                </>
              ) : <p>No unused funding is available.</p>}
            </>
          )}
        </div>
      </section>
      {open && (receipt || (busy && preview)) ? (
        <SigningProgress title="Reclaim unused funds" stage={receipt ? "confirming" : stage}
          paused={!!receipt && !busy} detail={status || undefined} error={error}
          txHash={receipt?.transactionHash}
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
          {preview ? (
            <>
              <div className={styles.refund}>
                <div className={refund.amount}>
                  <strong>{amount(units, capacity)} {units > 0n ? "(Testnet)" : "storage"}</strong>
                  {units > 0n && <p>{storage(capacity)} stays in token storage.</p>}
                </div>
                <p>
                  Returns to the funding wallet ·{" "}
                  <span className={refund.address} title={preview.address}>
                    {preview.address.slice(0, 4)}…{preview.address.slice(-4)}
                  </span>
                </p>
              </div>
              {error && <p role="alert" className={refund.error}>{error}</p>}
              <div className={ui.modalActions + " " + refund.reviewActions}>
                <p className={styles.cost}>Network fee {storage(preview.feeShannons)}</p>
                <RevampButton disabled={busy} loading={busy} onClick={act}>Continue in wallet</RevampButton>
              </div>
            </>
          ) : <p role="status">Preparing your refund…</p>}
        </RewardActionDialog>
      )}
      {toast && (
        <div role="status" className={page.reopened}>
          <i aria-hidden className={page.reopenedIcon} />{toast}
        </div>
      )}
    </>
  );
}
