"use client";
import { SigningProgress, type SigningStage } from "./signing-progress";
import { useEffect, useRef, useState } from "react";
import { ccc } from "@ckb-ccc/connector-react";
import { usePendingTransactions } from "@/lib/providers/pending-transaction-provider";
import type { ProfileReadScope } from "@/lib/revamp/profile-model";
import { claimWalletDeclined, leaderboardClaimReceiptKey } from "@/lib/revamp/leaderboard-claim-key";
import { formatRewardAmount, type AdminRewardPeriod } from "@/lib/revamp/admin-rewards-model";
import {
  prepareLeaderboardClaim, signAndSubmitLeaderboardClaim, submitLeaderboardClaim,
  readLeaderboardClaimReceipt, confirmLeaderboardClaim,
  type PreparedLeaderboardClaim, type LeaderboardClaimReceipt, type LeaderboardClaimStatus,
} from "@/lib/revamp/leaderboard-claims";
import { CommunityModal, shortWallet } from "./community-shared";
import { RevampButton } from "./ui";
import styles from "./public-community.module.css";

type ClaimProps = {
  scope: ProfileReadScope;
  period: AdminRewardPeriod;
  allocation: PreparedLeaderboardClaim["claim"];
  address: string | null;
  onClose: () => void;
  onConfirmed: (kind: AdminRewardPeriod["asset"]["kind"]) => void;
  onNext?: () => void;
  progress?: { position: number; total: number };
};

const messages = {
  preview: "Checking your published allocation and network fee…",
  revalidate: "Rechecking the allocation and fee before requesting a signature…",
  wallet: "Confirm the reward claim in your wallet. Keep this tab open until your signature is saved.",
  submit: "Signature saved. Submitting the transaction…",
  check: "Checking the original transaction…",
};
type Action = keyof typeof messages;
const stages: Record<Action, SigningStage> = {
  preview: "preparing", revalidate: "preparing", wallet: "wallet", submit: "submitting", check: "confirming",
};
const submitted = "Submitted. Check confirmation to continue.";
const claimProgress: Record<LeaderboardClaimStatus, string> = {
  "not-found": "Transaction not found at this node. Keep the receipt and check again. Do not sign again.",
  unknown: "The node cannot verify this transaction yet. Check the original transaction again.",
  pending: "The transaction is waiting for a block. No further signature is needed.",
  confirming: "Awaiting six canonical confirmations. No further signature is needed.",
  rejected: "Keep the original receipt. Do not sign a replacement.",
};

// The public read scope is not a wallet identity. The page keys this dialog
// by protocol, period and the connected recipient's allocation.
export function LeaderboardClaimModal({ scope, period, allocation, address, onClose, onConfirmed, onNext, progress }: ClaimProps) {
  const signer = ccc.useSigner();
  const {register} = usePendingTransactions();
  const actor = allocation.recipient.hash();
  const { amount, storageCkbShannons: storage } = allocation.payout;
  const native = scope.network === "testnet" ? "tCKB" : "CKB";
  const symbol = period.asset.kind === "ckb" ? native : period.asset.symbol;
  const loadReceipt = () => {
    try {
      const receipt = readLeaderboardClaimReceipt(scope, period.id, actor);
      if (receipt && !allocation.cell.outPoint.eq(receipt.pool)) return { receipt: null, blocked: true };
      return { receipt, blocked: false };
    } catch {
      return { receipt: null, blocked: true };
    }
  };
  const [{ receipt, blocked }, setSaved] = useState(loadReceipt);
  const [prepared, setPrepared] = useState<PreparedLeaderboardClaim | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [lookup, setLookup] = useState<LeaderboardClaimStatus | null>(null);
  const [submissionSeen, setSubmissionSeen] = useState(false);
  const [changed, setChanged] = useState(false);
  // An old "signed" marker can survive a submission made in a different tab.
  // Require a fresh read before offering to submit that exact signature.
  const canSubmit = !allocation.claimed && receipt?.phase === "signed" && !submissionSeen && lookup === "not-found";
  const pending = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  function retireReceipt() {
    setChanged(true);
    setPrepared(null);
    setSaved({ receipt: null, blocked: false });
    setError("The saved claim changed or was cleared. Close this dialog and refresh the reward period.");
  }
  const receiptKey = leaderboardClaimReceiptKey(scope, period.id, actor);
  useEffect(() => {
    if (confirmed || changed || (!receipt && !prepared)) return;
    function onStorage(event: StorageEvent) {
      // The service independently checks the exact receipt during in-flight requests.
      if (!pending.current && (event.key === null || event.key === receiptKey)) retireReceipt();
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [receiptKey, confirmed, changed, prepared, receipt]);

  async function run(next: Exclude<Action, "revalidate">) {
    if (pending.current || blocked || changed || confirmed || !signer || (allocation.claimed && next !== "check")) return;
    pending.current = true;
    setAction(next === "wallet" ? "revalidate" : next);
    setError(null);
    setNotice(null);
    setLookup(null);
    function report(status: LeaderboardClaimStatus) {
      if (!mounted.current) return;
      setLookup(status);
      if (status === "pending" || status === "confirming" || status === "rejected") setSubmissionSeen(true);
    }
    try {
      if (next === "check" && receipt) {
        const done = await confirmLeaderboardClaim(scope, receipt, report);
        if (!mounted.current) return;
        if (done) {
          register(receipt.transactionHash, {label: "Claim reward"});
          setConfirmed(true);
          onConfirmed(period.asset.kind);
        }
      } else if (next === "preview" && !receipt) {
        const review = await prepareLeaderboardClaim(scope, signer, period.id);
        if (review.actor !== actor || review.periodId !== period.id ||
            !review.claim.cell.outPoint.eq(allocation.cell.outPoint) ||
            review.claim.payout.amount !== amount || review.claim.payout.storageCkbShannons !== storage) {
          throw new Error("The wallet or reward changed. Close this dialog and review the current allocation.");
        }
        setPrepared(review);
      } else {
        let result: LeaderboardClaimReceipt;
        if (next === "submit" && canSubmit) {
          result = await submitLeaderboardClaim(scope, signer, receipt, report);
        } else if (next === "wallet" && prepared && !receipt) {
          result = await signAndSubmitLeaderboardClaim(scope, signer, prepared, phase => {
            if (mounted.current) setAction(phase);
          }, report);
        } else return;
        register(result.transactionHash, {label: "Claim reward"});
        if (!mounted.current) return;
        setSaved({ receipt: result, blocked: false });
        // The service can recognise a transaction already on chain while the
        // original local receipt still has its earlier "signed" marker.
        setSubmissionSeen(true);
        setNotice(submitted);
      }
    } catch (reason) {
      // A failure can occur after saving the signature or recording the
      // broadcast attempt. Never turn that into another wallet request.
      if (!mounted.current) return;
      const saved = loadReceipt();
      if (receipt && !saved.blocked && (!saved.receipt || saved.receipt.transactionHash !== receipt.transactionHash ||
          saved.receipt.transactionHex !== receipt.transactionHex)) {
        retireReceipt();
        return;
      }
      if (saved.blocked) setPrepared(null);
      setSaved(saved);
      if (next === "wallet" && !saved.receipt && !claimWalletDeclined(reason)) setPrepared(null);
      setError(reason instanceof Error ? reason.message : "The reward claim could not be completed.");
    } finally {
      pending.current = false;
      setAction(null);
    }
  }

  const busy = action !== null;
  const status = action ? messages[action] : confirmed ? "Your reward is now in your wallet." :
    canSubmit ? "Transaction not found at this node. You can submit your saved signature without signing again." :
    lookup ? claimProgress[lookup] : notice ??
      (receipt ? "Check the saved transaction. No further signature is needed." : null);
  const issue = blocked ? "Your saved claim could not be verified. Check browser storage before continuing." : error;
  const actions =
    <div className={styles.modalActions}>
      {action ? null :
        confirmed ? <RevampButton onClick={onNext??onClose}>{onNext?"Review next reward":"Done"}</RevampButton> :
        changed ? <RevampButton onClick={onClose}>Close</RevampButton> :
        blocked ? <RevampButton onClick={() => {
          const saved = loadReceipt();
          if (!saved.blocked && !saved.receipt) return retireReceipt();
          setError(null);
          setLookup(null);
          setSaved(saved);
        }}>Retry saved claim</RevampButton> :
        receipt ? <>
          {canSubmit && <RevampButton disabled={!signer}
            onClick={() => void run("submit")}>Submit saved signature</RevampButton>}
          <RevampButton disabled={!signer}
            onClick={() => void run("check")}>Check confirmation</RevampButton>
        </> : allocation.claimed ? <RevampButton onClick={onClose}>Close</RevampButton> :
          <RevampButton disabled={!signer}
          onClick={() => void run(prepared ? "wallet" : "preview")}>{prepared ? "Continue to wallet" : "Review reward claim"}</RevampButton>}
    </div>;
  if (action || receipt) {
    const signedOnly = receipt?.phase === "signed" && !submissionSeen && !confirmed;
    const stage = signedOnly ? "submitting" : action ? stages[action] : confirmed ? "confirmed" : "confirming";
    return <SigningProgress title={confirmed ? "Reward claimed" : "Claim reward"} stage={stage} txHash={receipt?.transactionHash}
      paused={(!busy && !confirmed) || (signedOnly && action === "check")} detail={status ?? undefined} error={issue}
      onClose={busy ? undefined : onClose}>
      <div className={styles.modalText}>
        {progress && <span>Reward {progress.position} of {progress.total} · {symbol}</span>}
        <strong>{formatRewardAmount(amount, period.asset.decimals)} {symbol}</strong>
        {receipt && <a className={styles.textLink} href={`https://pudge.explorer.nervos.org/transaction/${receipt.transactionHash}`}
          target="_blank" rel="noopener noreferrer">Transaction {shortWallet(receipt.transactionHash)}</a>}
      </div>
      {actions}
    </SigningProgress>;
  }
  return <CommunityModal title="Claim reward" busy={false} onClose={onClose}
    description={progress ? `Reward ${progress.position} of ${progress.total} · ${symbol}` : undefined}>
    <div className={styles.modalText}>
      <h3>{period.name}</h3>
      <p>Reward <strong>{formatRewardAmount(amount, period.asset.decimals)} {symbol}</strong></p>
      {period.asset.kind==="udt" && <p>Token identity <code>{period.asset.id}</code></p>}
      {address && <p>Recipient <span title={address}>{shortWallet(address)}</span></p>}
      <p>{scope.network === "testnet" ? "CKB Testnet" : "CKB Mainnet"}</p>
      {storage > 0n && <p>Storage subsidy {formatRewardAmount(storage, 8)} {native}</p>}
      {period.asset.kind === "ckb" && storage > 0n &&
        <p>Total to wallet {formatRewardAmount(amount + storage, 8)} {native} before fees</p>}
      {prepared && <p>Network fee {formatRewardAmount(prepared.fee, 8)} {native}</p>}
      {prepared?.interruptedHash && <>
        <p role="status">No signed receipt was saved for the previous request. The reward is still available. Review it before signing.</p>
        <details className={styles.claimDetails}>
          <summary>Previous transaction ID</summary>
          <code>{prepared.interruptedHash}</code>
        </details>
      </>}
      {prepared && <details className={styles.claimDetails}>
        <summary>Transaction ID</summary>
        <code>{prepared.transaction.hash()}</code>
      </details>}
    </div>
    {issue && <p className={styles.error} role="alert">{issue}</p>}
    {actions}
  </CommunityModal>;
}
