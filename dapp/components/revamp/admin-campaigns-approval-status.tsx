"use client";
import type {useAdminCampaignsApproval} from "@/lib/revamp/use-admin-campaigns-approval";
import {isFailedQaAttempt} from "@/lib/revamp/qa-approval-compat";
import {SigningProgress} from "./signing-progress";
import {CreationModal} from "./creation-modal";
import {RevampButton} from "./ui";
import styles from "./admin-campaigns.module.css";

type Approval = ReturnType<typeof useAdminCampaignsApproval>;

export function approvalTriggerId(campaignId: string) {
  return `approve-campaign-${campaignId}`;
}

export function AdminCampaignApprovalStatus({approval, network, detailCampaignId}: {approval: Approval; network?: "mainnet" | "testnet"; detailCampaignId?: string}) {
  const {plan, operation, pending, busy} = approval;
  // A saved approval can finish in the background on any campaign page.
  // Pending receipts still block the whole protocol and must remain actionable.
  const op = operation?.phase === "confirmed" && detailCampaignId && operation.campaignId !== detailCampaignId
    ? null : operation;
  const endpoint = network === "mainnet" ? "https://explorer.nervos.org" : "https://pudge.explorer.nervos.org";
  const current = pending.find(receipt => receipt.transactionHash === op?.transactionHash);
  const remaining = pending.filter(receipt => receipt.transactionHash !== current?.transactionHash);
  const pendingRow = (receipt: Approval["pending"][number]) => (
    <div className={styles.pendingReceipt} key={receipt.transactionHash}>
      <span title={receipt.campaignId}>Campaign {receipt.campaignId.slice(0,10)}…{receipt.campaignId.slice(-6)}</span>
      <a href={`${endpoint}/transaction/${receipt.transactionHash}`} target="_blank" rel="noreferrer">View transaction</a>
      <RevampButton size="small" variant="secondary" disabled={busy} onClick={() => void approval.check(receipt)}>
        {isFailedQaAttempt(receipt) ? "Verify and archive failed approval" : "Check confirmation"}
      </RevampButton>
    </div>
  );
  return <>
    {plan && network === "testnet" && !approval.writeUnavailableReason && !pending.length && !busy &&
      <CreationModal open kind="compact" title="Approve campaign?" onClose={approval.cancel}
        returnFocusId={approvalTriggerId(plan.campaignId)}
        description="This will list the campaign publicly on CKB Testnet. Review the campaign and administrator wallet before signing.">
        <dl className={styles.reviewFacts}>
          <div><dt>Campaign</dt><dd>{plan.campaignTitle}</dd></div>
          <div><dt>Campaign ID</dt><dd><code>{plan.campaignId}</code></dd></div>
          <div><dt>Administrator lock hash</dt><dd><code>{plan.actorLockHash}</code></dd></div>
          <div><dt>Protocol</dt><dd><code>{plan.protocolHash}</code></dd></div>
        </dl>
        <div className={styles.reviewButtons}>
          <RevampButton variant="secondary" onClick={approval.cancel}>Cancel</RevampButton>
          <RevampButton onClick={() => void approval.approve(plan)}>Continue to wallet</RevampButton>
        </div>
      </CreationModal>}
    {op && (op.phase === "error" || op.phase === "confirmed" ?
      <section role={op.phase === "error" ? "alert" : "status"} className={op.phase === "error" ? styles.error : styles.transaction}>
        <strong>{op.phase === "error" ? "Campaign approval needs attention" :
          detailCampaignId === op.campaignId ? "Approval receipt" : "Campaign approval confirmed"}</strong>
        {op.detail && <p>{op.detail}</p>}
        {op.error && <p>{op.error}</p>}
        {current ? pendingRow(current) : op.transactionHash &&
          <a href={endpoint + "/transaction/" + op.transactionHash} target="_blank" rel="noreferrer">{op.transactionHash}</a>}
      </section> :
      <SigningProgress title="Campaign approval" stage={op.phase === "checking" || op.phase === "preparing" ? "preparing" :
        op.phase === "signing" ? "wallet" :
        op.phase === "verifying" || op.phase === "broadcasting" ? "submitting" : "confirming"}
        detail={op.phase === "checking" ? "Checking the current protocol and campaign…" :
          op.phase === "preparing" ? "Preparing approval. No signature is needed yet." :
          op.phase === "signing" ? "Confirm campaign approval in your wallet" :
          op.phase === "verifying" ? "Checking the signed approval. No further signature is needed." :
          op.phase === "broadcasting" ? "Broadcasting the signed approval…" :
          op.phase === "confirming" ? "Approval submitted · checking confirmation" :
          op.phase === "waiting" ? "Awaiting confirmation" : undefined}
        txHash={op.transactionHash} paused={op.phase === "waiting"}>
        {op.detail && <p>{op.detail}</p>}
        {current && pendingRow(current)}
      </SigningProgress>)}
    {remaining.length > 0 && <section className={styles.transaction} aria-label="Saved campaign approvals">
      <p>Check the saved approval before sending another one.</p>
      {remaining.map(pendingRow)}
    </section>}
  </>;
}
