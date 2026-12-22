"use client";

import { useEffect, useRef } from "react";
import type { useContributorSubmit } from "@/lib/revamp/contributor-hooks";
import { ProgressWheel } from "./publication-steps";
import { RevampButton } from "./ui";
import { usePendingTransactions } from "@/lib/providers/pending-transaction-provider";
import { ContributorCopyButton } from "./contributor-evidence";
import styles from "./contributor.module.css";
import responseStyles from "./contributor-response.module.css";

function compactId(id: string) {
  return id.length > 32 ? `${id.slice(0, 10)}…${id.slice(-12)}` : id;
}

export function ContributorTransactionDock({submission}:{submission:ReturnType<typeof useContributorSubmit>}) {
  const {explorerBaseUrl}=usePendingTransactions();
  const tx=submission.transaction;
  const close=useRef<HTMLButtonElement>(null);
  const checkingFrom=useRef<string|null>(null);
  useEffect(()=>{
    // On success the retry button disappears. Only follow a manual check for
    // this transaction, never a background recovery or a different wallet.
    if(tx?.stage==="confirmed" && tx.txHash && checkingFrom.current===tx.txHash && document.activeElement===document.body){
      close.current?.focus();
    }
    if(!tx?.checking || tx.minimized || tx.txHash!==checkingFrom.current)checkingFrom.current=null;
  },[tx?.stage,tx?.txHash,tx?.checking,tx?.minimized]);
  if (!tx) return null;
  const unverified=Boolean(tx.txHash && (tx.stage==="error" || tx.checking || tx.unknown));
  const deleting=tx.operation==="delete";
  const preparing=!deleting && tx.stage==="signing" && !tx.walletStarted;
  const checkingSigned=!deleting && tx.stage==="signing" && tx.signatureReceived;
  const progress=tx.stage==="confirmed" ? 4 : tx.stage==="broadcasting" || unverified ? 2 : tx.txHash ? 3 : tx.signatureReceived ? 2 : tx.walletStarted || (!deleting && tx.neventId) ? 1 : 0;
  const labels=[deleting ? "Check current submission" : "Upload and verify Nostr content",preparing ? "Prepare transaction" : "Sign in your wallet",checkingSigned ? "Check signed transaction" : "Submit transaction to CKB","Confirm on CKB"] as const;
  const canCancel=!deleting && !tx.cancelling && !tx.txHash && (tx.stage==="uploading" || tx.stage==="signing");
  const subtitle=tx.cancelling ? (checkingSigned || preparing ? "Cancelling submission… Nothing will be sent." : tx.walletStarted ? "Cancelling… Reject any open request in your wallet." : "Cancelling submission… An upload already in progress may still finish.") :
    deleting && tx.stage==="confirmed" ? "Submission deleted" :
    deleting && tx.stage==="error" ? "Check submission deletion" :
    deleting && tx.stage==="signing" && tx.signatureReceived ? "Checking your signed deletion…" :
    deleting && tx.stage==="signing" && !tx.walletStarted ? "Checking your current submission…" :
    checkingSigned ? "Checking your signed submission…" :
    preparing ? "Preparing your submission…" :
    tx.stage==="uploading" ? "Uploading quest response…" : tx.stage==="signing" ? "Waiting for wallet signature" : tx.stage==="broadcasting" ? "Sending transaction to CKB…" : tx.stage==="submitted" ? "Waiting for CKB confirmation" : tx.stage==="confirmed" ? "Quest submitted · Pending review" : "Submission needs attention.";
  return <aside data-operation={tx.operation} className={`${styles.dock} ${tx.stage==="confirmed"?styles.dockConfirmed:""}`} aria-label={`Quest #${tx.questId} submission${deleting ? " deletion" : ""} progress`} aria-live="polite">
    <div className={styles.dockHeader}>
      <ProgressWheel count={progress} steps={labels} label={`${progress} of 4 steps complete`}/>
      <div className={styles.dockHeading}><h2>{deleting ? "Delete submission" : "Quest submission"}</h2><p className={styles.dockSummary}>{subtitle}</p></div><div className={styles.dockControls}>
      {canCancel && <button type="button" onClick={submission.cancel}>Cancel</button>}
      {(tx.minimized || tx.stage!=="confirmed") && <button onClick={submission.minimize} aria-expanded={!tx.minimized} aria-label={tx.minimized ? "Expand submission progress" : "Minimize submission progress"}>{tx.minimized ? "+" : <img src="/assets/revamp/contributor-minimize.svg" alt="" width="16" height="16"/>}</button>}
      {(tx.stage==="confirmed" || (tx.stage==="error" && !tx.txHash)) && <button ref={close} onClick={submission.dismiss} aria-label="Close submission progress"><img src="/assets/revamp/contributor-close.svg" alt="" width="16" height="16"/></button>}
    </div></div>
    {!tx.minimized && <div className={styles.dockBody}>{tx.stage!=="confirmed" && <ol className={styles.steps}>{labels.map((label,index)=>{
      const done=index<progress, active=!done && !unverified && tx.stage!=="error" && tx.stage!=="confirmed" && index===progress;
      return <li key={label} className={`${styles.step} ${done ? styles.stepDone : active ? styles.stepActive : ""}`}><span className={styles.stepIndicator}>{done ? <img src="/assets/revamp/contributor-check.svg" alt="" width="12" height="12"/> : active ? <img className={styles.spinning} src="/assets/revamp/contributor-spinner.svg" alt="" width="16" height="16"/> : null}</span><span className={`${styles.stepLabel} ${done ? responseStyles.doneLabel : ""}`}>{label}</span><span className={styles.stepState}>{done ? "Done" : unverified && index===2 ? "Unverified" : active ? "In progress" : "Queued"}</span></li>;
    })}</ol>}
      {!deleting && tx.stage==="confirmed" && tx.neventId && <div className={`${styles.reference} ${responseStyles.reference}`}>
        <strong>Nostr event IDs</strong>
        <div className={styles.responseReference}>
          <span>Quest response</span>
          <div className={styles.referenceRow}>
            <code className={styles.hash} title={tx.neventId} aria-label={tx.neventId}>{compactId(tx.neventId)}</code>
            <ContributorCopyButton value={tx.neventId} label="Copy event ID"/>
            <a href={`https://njump.me/${encodeURIComponent(tx.neventId)}`} target="_blank" rel="noopener noreferrer">View on Nostr</a>
          </div>
        </div>
      </div>}
      {tx.txHash &&
        <div className={`${styles.reference} ${styles.referenceTransaction} ${responseStyles.reference}`}>
          <strong>CKB transaction ID</strong>
          <div className={styles.referenceRow}>
            <code className={styles.hash} title={tx.txHash} aria-label={tx.txHash}>{deleting ? tx.txHash : compactId(tx.txHash)}</code>
            <ContributorCopyButton value={tx.txHash} label="Copy transaction ID"/>
            <a href={`${explorerBaseUrl}${tx.txHash}`} target="_blank" rel="noopener noreferrer">View on Explorer</a>
          </div>
        </div>}
      {tx.message && <p role="status" className={styles.dockSummary}>{tx.message}</p>}
      {tx.error && <p className={styles.error} role="alert">{tx.error}</p>}
      {tx.receiptChanged ? <RevampButton variant="secondary" size="small" onClick={()=>window.location.reload()}>Refresh campaign</RevampButton>
      : (tx.stage==="error" || (tx.stage==="submitted" && (deleting || tx.checking!=null))) && tx.txHash && (
        <RevampButton variant="secondary" size="small" aria-disabled={tx.checking || undefined}
          onBlur={()=>{checkingFrom.current=null;}}
          onClick={event=>{
            if(tx.checking)return;
            checkingFrom.current=event.currentTarget===document.activeElement ? tx.txHash??null : null;
            void submission.retry();
          }}>
          {tx.checking ? <span role="status">Checking confirmation…</span> : deleting ? "Check confirmation" : "Retry confirmation"}
        </RevampButton>)}
    </div>}
  </aside>;
}
