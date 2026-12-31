"use client";

import {useRef, useState} from "react";
import type {ccc} from "@ckb-ccc/connector-react";
import type {AdminCampaignRow} from "@/lib/revamp/admin-campaigns-model";
import {MAX_CAMPAIGN_REJECTION_LENGTH} from "@/lib/revamp/admin-registry-model";
import type {useAdminCampaigns} from "@/lib/revamp/use-admin-campaigns";
import {SigningProgress, type SigningStage} from "./signing-progress";
import {CreationModal} from "./creation-modal";
import {RevampButton} from "./ui";
import styles from "./admin-campaigns.module.css";

export function AdminCampaignRejection({data, row, disabled, onPending, onBusy}: {
  data: ReturnType<typeof useAdminCampaigns>;
  row: AdminCampaignRow;
  disabled: boolean;
  onPending: () => void;
  onBusy: (busy: boolean) => void;
}) {
  const [open, setOpen] = useState(false), [reason, setReason] = useState("");
  const [pending, setPending] = useState<ccc.Hex | null>(row.pendingRejection ?? null);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const [stage, setStage] = useState<SigningStage>("preparing");
  const sending = useRef(false);
  const {scope, signer} = data;
  if (!scope || !signer || !data.canReject || scope.network !== "testnet" || row.status !== "under-review") return null;
  const triggerId = `reject-campaign-${row.id}`;

  const submit = async () => {
    if (busy || sending.current || disabled || (!pending && !reason.trim()) || !data.isCurrent()) return;
    sending.current = true;
    setStage(pending ? "confirming" : "preparing");
    setBusy(true);
    onBusy(true);
    setError(null);
    try {
      const {saveAdminCampaignRejection} = await import("@/lib/revamp/admin-registry-service");
      await saveAdminCampaignRejection(scope,signer,row.record,reason,async () => {
        if (!data.isCurrent()) throw new Error("The administrator or campaign changed. Reload this review.");
      }, {
        confirmOnly:pending ?? undefined,
        onStage:setStage,
        onPending:hash => {if (data.isCurrent()) {setPending(hash); onPending();}},
      });
      if (data.isCurrent()) {setOpen(false); data.reload();}
    } catch (e) {
      if (data.isCurrent()) setError(e instanceof Error ? e.message : "Campaign rejection could not be verified.");
    } finally {sending.current = false; setBusy(false); onBusy(false);}
  };

  return <>
    <RevampButton id={triggerId} variant="secondary" intent="danger" disabled={disabled || busy || !row.ownerLockHash}
      onClick={() => setOpen(true)}>{pending ? "Check rejection" : "Reject campaign"}</RevampButton>
    {open && (busy || pending ?
      <SigningProgress title="Campaign rejection" stage={busy ? stage : "confirming"} txHash={pending ?? undefined}
        error={error} onClose={busy ? undefined : () => setOpen(false)}>
        {!busy && pending && <RevampButton variant="secondary" disabled={disabled}
          onClick={() => void submit()}>Check confirmation</RevampButton>}
      </SigningProgress> :
      <CreationModal open title="Reject campaign?"
      description="This decision and reason will be public in the Testnet QA registry. The campaign stays unlisted. A new version requires a new review."
      returnFocusId={triggerId} onClose={() => {if (!busy) {setOpen(false); if (!pending) setError(null);}}}>
      <dl className={styles.reviewFacts}>
        <div><dt>Campaign</dt><dd>{row.title}</dd></div>
        <div><dt>Campaign ID</dt><dd><code>{row.id}</code></dd></div>
        <div><dt>Reviewed version</dt><dd><code>{row.record.cell.outPoint.txHash}:{row.record.cell.outPoint.index.toString()}</code></dd></div>
        <div><dt>Administrator lock hash</dt><dd><code>{scope.lockHash}</code></dd></div>
      </dl>
      <label className={styles.rejectionReason}>Reason for rejection
        <textarea required rows={3} maxLength={MAX_CAMPAIGN_REJECTION_LENGTH} disabled={busy}
          value={reason} onChange={event => setReason(event.target.value)} />
      </label>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      <div className={styles.reviewButtons}>
        <RevampButton variant="secondary" disabled={busy} onClick={() => setOpen(false)}>Cancel</RevampButton>
        <RevampButton intent="danger" loading={busy} disabled={disabled || !reason.trim()}
          onClick={() => void submit()}>Continue to wallet</RevampButton>
      </div>
    </CreationModal>)}
  </>;
}
