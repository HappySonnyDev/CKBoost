"use client";

import {useRef, useState} from "react";
import type {ccc} from "@ckb-ccc/connector-react";
import type {AdminCampaignRow} from "@/lib/revamp/admin-campaigns-model";
import {MAX_CAMPAIGN_REJECTION_LENGTH} from "@/lib/revamp/admin-registry-model";
import type {useAdminCampaigns} from "@/lib/revamp/use-admin-campaigns";
import {CreationModal} from "./creation-modal";
import {RevampButton} from "./ui";
import styles from "./admin-campaigns.module.css";

export function AdminCampaignRejection({data, row, disabled, onPending}: {
  data: ReturnType<typeof useAdminCampaigns>;
  row: AdminCampaignRow;
  disabled: boolean;
  onPending: () => void;
}) {
  const [open, setOpen] = useState(false), [reason, setReason] = useState("");
  const [pending, setPending] = useState<ccc.Hex | null>(row.pendingRejection ?? null);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const sending = useRef(false);
  const {scope, signer} = data;
  if (!scope || !signer || !data.canReject || scope.network !== "testnet" || row.status !== "under-review") return null;
  const triggerId = `reject-campaign-${row.id}`;

  const submit = async () => {
    if (busy || sending.current || disabled || (!pending && !reason.trim()) || !data.isCurrent()) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      const {saveAdminCampaignRejection} = await import("@/lib/revamp/admin-registry-service");
      await saveAdminCampaignRejection(scope,signer,row.record,reason,async () => {
        if (!data.isCurrent()) throw new Error("The administrator or campaign changed. Reload this review.");
      }, {
        confirmOnly:pending ?? undefined,
        onPending:hash => {if (data.isCurrent()) {setPending(hash); onPending();}},
      });
      if (data.isCurrent()) {setOpen(false); data.reload();}
    } catch (e) {
      if (data.isCurrent()) setError(e instanceof Error ? e.message : "Campaign rejection could not be verified.");
    } finally {sending.current = false; setBusy(false);}
  };

  return <>
    <RevampButton id={triggerId} variant="secondary" intent="danger" disabled={disabled || busy || !row.ownerLockHash}
      onClick={() => setOpen(true)}>{pending ? "Check rejection" : "Reject campaign"}</RevampButton>
    {open && <CreationModal open title={pending ? "Check rejection" : "Reject campaign?"}
      description="This decision and reason will be public in the Testnet QA registry. The campaign stays unlisted. A new version requires a new review."
      returnFocusId={triggerId} onClose={() => {if (!busy) {setOpen(false); if (!pending) setError(null);}}}>
      <dl className={styles.reviewFacts}>
        <div><dt>Campaign</dt><dd>{row.title}</dd></div>
        <div><dt>Campaign ID</dt><dd><code>{row.id}</code></dd></div>
        <div><dt>Reviewed version</dt><dd><code>{row.record.cell.outPoint.txHash}:{row.record.cell.outPoint.index.toString()}</code></dd></div>
        <div><dt>Administrator lock hash</dt><dd><code>{scope.lockHash}</code></dd></div>
        {pending && <div><dt>Transaction</dt><dd><code>{pending}</code></dd></div>}
      </dl>
      {(!pending || reason) && <label className={styles.rejectionReason}>Reason for rejection
        <textarea required rows={3} maxLength={MAX_CAMPAIGN_REJECTION_LENGTH} disabled={busy || !!pending}
          value={reason} onChange={event => setReason(event.target.value)} />
      </label>}
      {pending && <p role="status" className={styles.notice}>Waiting for confirmation. No further signature is needed.</p>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      <div className={styles.reviewButtons}>
        <RevampButton variant="secondary" disabled={busy} onClick={() => setOpen(false)}>{pending ? "Close" : "Cancel"}</RevampButton>
        <RevampButton intent={pending ? "standard" : "danger"} loading={busy} disabled={disabled || (!pending && !reason.trim())}
          onClick={() => void submit()}>{pending ? "Check confirmation" : "Continue to wallet"}</RevampButton>
      </div>
    </CreationModal>}
  </>;
}
