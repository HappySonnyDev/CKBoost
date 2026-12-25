"use client";
import { SigningProgress, type SigningStage } from "./signing-progress";

import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { ccc } from "@ckb-ccc/connector-react";
import { usePendingTransactions } from "@/lib/providers/pending-transaction-provider";
import { getIsolatedRuntime } from "@/lib/ckb/isolated-runtime.mjs";
import {
  QA_ACHIEVEMENTS_PROFILE, QA_ACHIEVEMENTS_PROTOCOL, QA_FIRST_WIN_REGISTRY,
  QA_WIN_TARGETS,
  QA_TELEGRAM_BADGE_ADDRESS,
} from "@/lib/revamp/qa-achievements-pins";
import {
  broadcastQaAchievementClaim, checkQaAchievementClaim, qaAchievementClaimReceiptKey, readQaAchievementClaimReceipt,
  signQaAchievementClaimContributor, verifyQaFirstSubmissionClaimReceipt, type QaAchievementClaimReceipt,
  broadcastQaFirstWinClaim, checkQaFirstWinClaim, qaFirstWinClaimReceiptKey, readQaFirstWinClaimReceipt,
  signQaFirstWinClaimContributor, verifyQaFirstWinClaimReceipt, type QaFirstWinClaimReceipt,
  broadcastQaTelegramBadgeClaim, checkQaTelegramBadgeClaim, qaTelegramBadgeClaimReceiptKey, readQaTelegramBadgeClaimReceipt,
  signQaTelegramBadgeClaimContributor, verifyQaTelegramBadgeClaimReceipt, type QaTelegramBadgeClaimReceipt,
} from "@/lib/revamp/qa-achievements-claim-transactions";
import { RevampButton } from "./ui";
import styles from "./first-win-claim-action.module.css";

const firstWins = Object.values(QA_WIN_TARGETS).map(target => ({
  ...target, title: "First Quest Win", key: qaFirstWinClaimReceiptKey,
  read: readQaFirstWinClaimReceipt, check: checkQaFirstWinClaim,
  sign: signQaFirstWinClaimContributor, broadcast: broadcastQaFirstWinClaim,
}));
const telegram = {
  title: "Telegram Verification", address: QA_TELEGRAM_BADGE_ADDRESS, key: qaTelegramBadgeClaimReceiptKey,
  read: readQaTelegramBadgeClaimReceipt, check: checkQaTelegramBadgeClaim,
  sign: signQaTelegramBadgeClaimContributor, broadcast: broadcastQaTelegramBadgeClaim,
};

type Props = { address: string; onConfirmed: () => void; renderInfo?: (description?: string) => ReactNode };
const submission = (address: string) => ({
  title: "First Submission", address, key: qaAchievementClaimReceiptKey,
  read: readQaAchievementClaimReceipt, check: checkQaAchievementClaim,
  sign: signQaAchievementClaimContributor, broadcast: broadcastQaAchievementClaim,
  reviewHref: "/revamp/profile/badges/first-submission?address=" + encodeURIComponent(address),
});
type Claim = typeof firstWins[number] | typeof telegram | ReturnType<typeof submission>;
type Receipt = QaFirstWinClaimReceipt | QaTelegramBadgeClaimReceipt | QaAchievementClaimReceipt;
type Action = "load" | "refresh" | "review" | "sign" | "submit";
type View =
  | { kind: "unapproved" | "waiting" | "confirmed" }
  | { kind: "checking" | "error" | "tracking"; message: string; detail?: string; txHash?: string }
  | { kind: "ready" | "review"; receipt: Receipt };

const confirmationDetail = "This badge will appear in Claimed after six confirmations.";

// Derive the card and controls from the same view, including restored and cross-tab receipts.
function claimDetail(view: View): string | undefined {
  switch (view.kind) {
    case "review": return view.receipt.phase === "contributor-signed"
      ? "Your claim is signed. Submit it to the network when you’re ready." : undefined;
    case "checking": return view.detail ?? "Checking your claim status…";
    case "tracking": return view.detail ?? confirmationDetail;
    case "waiting": return "An administrator must approve your claim before you can sign.";
    case "error": return "Check your claim status before continuing.";
    case "confirmed": return "You’ve claimed this badge.";
    default: return undefined;
  }
}

function isolated() {
  try {
    const runtime = getIsolatedRuntime();
    return runtime?.network === "testnet" && runtime.profileHash === QA_ACHIEVEMENTS_PROFILE &&
      runtime.protocol?.typeHash === QA_ACHIEVEMENTS_PROTOCOL;
  } catch { return false; }
}

// The service can recover a signature from memory. Never use a memory-only or
// conflicting copy to start another wallet operation on the profile page.
function saved(claim: Claim) {
  const receipt = claim.read(claim.address);
  const raw = localStorage.getItem(claim.key(claim.address));
  if (raw !== (receipt ? JSON.stringify(receipt) : null)) {
    throw Error("The saved approval changed. Keep your receipt and refresh before continuing.");
  }
  return receipt;
}

const amount = (shannons: string) => ccc.fixedPointToString(BigInt(shannons)) + "\u00a0tCKB";

export function FirstWinClaimAction(props: Props) {
  const claim = firstWins.find(target => target.address === props.address);
  if (!claim) return props.renderInfo?.("Connect the eligible wallet to check your claim.") ?? null;
  return <ClaimAction key={claim.address} {...props} claim={claim} />;
}

export function TelegramBadgeClaimAction(props: Props) {
  return <ClaimAction {...props} claim={telegram} />;
}

export function FirstSubmissionClaimAction(props: Props) {
  const claim = useMemo(() => submission(props.address), [props.address]);
  return <ClaimAction {...props} claim={claim} />;
}

function ClaimAction({ address, onConfirmed, claim, renderInfo }: Props & { claim: Claim }) {
  const signer = ccc.useSigner();
  if (!signer || signer.client.addressPrefix !== "ckt" || address !== claim.address || !isolated())
    return renderInfo?.("Connect the eligible wallet to check your claim.") ?? null;
  return <ContributorClaim signer={signer} claim={claim} onConfirmed={onConfirmed} renderInfo={renderInfo} />;
}

function ContributorClaim({ signer, claim, onConfirmed, renderInfo }: Omit<Props, "address"> & { signer: ccc.Signer; claim: Claim }) {
  const { address } = claim;
  const {register} = usePendingTransactions();
  const client = signer.client;
  const [stage, setStage] = useState<SigningStage>();
  const [view, setView] = useState<View>({ kind: "checking", message: "Checking approval…" });
  const active = useRef<object | null>(null);
  const tracked = useRef<string | null>(null);
  const complete = useRef(onConfirmed);
  useLayoutEffect(() => { complete.current = onConfirmed; }, [onConfirmed]);
  const reviewId = useId();
  const description = `${reviewId}-title ${reviewId}-fees`;
  const focusTarget = useRef<HTMLButtonElement>(null);
  const statusTarget = useRef<HTMLElement>(null);
  const focusRequest = useRef<"ready" | "review" | "result" | null>(null);
  // Only follow the user's own navigation. A restored approval must not steal focus.
  useLayoutEffect(() => {
    const requested = focusRequest.current;
    if (view.kind === "checking") return;
    focusRequest.current = null;
    if (requested === view.kind) focusTarget.current?.focus();
    // The trigger was removed while checking. Leave focus alone if the user
    // moved on, and never put them directly on a signature or submit button.
    if (requested === "result" && document.activeElement === document.body)
      (statusTarget.current ?? focusTarget.current)?.focus();
  }, [view]);

  const run = useCallback(async (action: Action, trigger?: HTMLButtonElement, reviewed?: Receipt) => {
    if (active.current) return;
    focusRequest.current = trigger === document.activeElement ? "result" : null;
    const token = {};
    active.current = token;
    const current = () => active.current === token && signer.client === client && isolated();
    const confirming = action === "refresh" && tracked.current !== null;
    setStage(action === "sign" ? "preparing" : action === "submit" ? "submitting" : confirming ? "confirming" : undefined);
    setView({ kind: "checking", detail: confirming ? confirmationDetail : undefined,
      txHash: confirming ? tracked.current ?? undefined : action === "submit" ? reviewed?.transactionHash : undefined,
      message: action === "sign" ? "Checking your claim before signing…" : action === "submit" ?
        "Checking your signed claim…" : confirming ? "Checking confirmation…" : "Checking approval…" });
    try {
      const account = await signer.getRecommendedAddressObj();
      if (!current()) return;
      if (account.toString() !== address || ("lockHash" in claim && account.script.hash() !== claim.lockHash))
        throw Error("Reconnect the eligible wallet to claim this badge.");
      const receipt = saved(claim);
      if (reviewed && JSON.stringify(receipt) !== JSON.stringify(reviewed)) {
        throw Error("Your approval changed. Refresh and review it again.");
      }
      if (!receipt) return setView({ kind: action === "load" ? "unapproved" : "waiting" });
      if (receipt.targetAddress !== address || receipt.targetLockHash !== account.script.hash() ||
          receipt.achievementTypeHash !== QA_FIRST_WIN_REGISTRY) throw Error("This approval does not match your badge.");
      if (receipt.schema === "ckboost-qa-telegram-badge-receipt/v1") {
        if (claim !== telegram || receipt.telegramProof?.eligible !== true || receipt.telegramProof.lockHash !== receipt.targetLockHash)
          throw Error("Unexpected Telegram Verification approval.");
        await verifyQaTelegramBadgeClaimReceipt(receipt, client);
      } else if (receipt.schema === "ckboost-qa-first-submission-receipt/v1") {
        if (!("reviewHref" in claim)) throw Error("Unexpected First Submission approval.");
        await verifyQaFirstSubmissionClaimReceipt(receipt, client);
      } else {
        if (!("lockHash" in claim) || receipt.schema !== "ckboost-qa-first-quest-win-receipt/v1" ||
            receipt.winProof?.eligible !== true || receipt.winProof.lockHash !== claim.lockHash)
          throw Error("This approval does not match your badge.");
        await verifyQaFirstWinClaimReceipt(receipt, client);
      }
      if (!current()) return;

      // A contributor may already have completed this approval on another device.
      const result = await claim.check(client, address, current);
      if (!current()) return;
      if (result.transactionHash !== receipt.transactionHash || JSON.stringify(saved(claim)) !== JSON.stringify(receipt)) {
        throw Error("Your claim changed. Refresh to check the latest receipt.");
      }
      if (result.status !== "unknown" || receipt.phase === "broadcast-attempted") tracked.current = receipt.transactionHash;
      if (result.status === "confirmed" && Number(result.confirmations) >= 6) {
        setView({ kind: "confirmed" });
        complete.current();
        return;
      }
      if (tracked.current === receipt.transactionHash) {
        return setView({ kind: "tracking", detail: result.status === "rejected" ? "The network rejected this claim." : undefined,
          message: result.status === "rejected" ?
          "Claim rejected. Keep the receipt and contact support." :
          result.confirmations ? "Waiting for confirmation (" + result.confirmations + "/6)." :
            "Waiting for confirmation. No further signature is needed." });
      }
      if (action === "load" || action === "refresh" || action === "review") {
        return setView({ kind: receipt.phase === "admin-signed" && action !== "review" ? "ready" : "review", receipt });
      }
      if (action === "sign" && receipt.phase === "admin-signed") {
        setView({ kind: "checking", message: "Confirm the claim in your wallet…" });
        const signed = await claim.sign(signer, address, current, undefined, () => { if (current()) setStage("wallet"); });
        if (!current()) return;
        if (signed.phase !== "contributor-signed" || signed.transactionHash !== receipt.transactionHash ||
            JSON.stringify(saved(claim)) !== JSON.stringify(signed)) throw Error("Check your saved claim before submitting.");
        setView({ kind: "review", receipt: signed });
      } else if (action === "submit" && receipt.phase === "contributor-signed") {
        setView({ kind: "checking", txHash: receipt.transactionHash, message: "Submitting your signed claim…", detail: "After submission, you can check confirmation here." });
        const attempted = await claim.broadcast(signer, address, current);
        register(attempted.transactionHash, {label:claim.title + " claim"});
        if (!current()) return;
        tracked.current = receipt.transactionHash;
        setView({ kind: "tracking", message: "Claim submitted. Check for six confirmations." });
      }
    } catch (error) {
      if (current()) setView({ kind: "error", message: error instanceof Error ? error.message : "Claim unavailable. Keep your receipt." });
    } finally {
      if (active.current === token) active.current = null;
    }
  }, [address, signer, client, claim, register]);

  useLayoutEffect(() => {
    const key = claim.key(address);
    function changed(event: StorageEvent) {
      if (event.key !== key && event.key !== null) return;
      active.current = null;
      void run("refresh");
    }
    void run("load");
    window.addEventListener("storage", changed);
    return () => { active.current = null; window.removeEventListener("storage", changed); };
  }, [address, claim, run]);

  const info = renderInfo?.(claimDetail(view));
  if (view.kind === "unapproved") return <>{info}<RevampButton onClick={event => void run("review", event.currentTarget)}>Claim badge</RevampButton></>;
  if (view.kind === "ready") return <>{info}<RevampButton ref={focusTarget} onClick={() => {
    focusRequest.current = "review";
    setView({ ...view, kind: "review" });
  }}>Claim badge</RevampButton></>;
  const signing = view.kind === "review" && view.receipt.phase === "admin-signed";
  return <>{info}<div className={styles.action}>
    {view.kind === "waiting" && <>
      <strong ref={statusTarget} tabIndex={-1}>Awaiting admin approval</strong>
      {"reviewHref" in claim && <Link prefetch={false} href={claim.reviewHref}>Review First Submission</Link>}
      <span>Refresh after approval on this device.</span>
    </>}
    {view.kind === "confirmed" && <span role="status">Badge claimed</span>}
    {view.kind === "checking" && stage ? <SigningProgress title={claim.title + " claim"} stage={stage} txHash={view.txHash} flowId={reviewId}
      detail={stage === "preparing" ? undefined : view.message}/> :
      "message" in view && <span ref={statusTarget} tabIndex={-1} role={view.kind === "error" ? "alert" : "status"}>{view.message}</span>}
    {view.kind === "review" && <>
      <strong ref={statusTarget} tabIndex={-1} id={`${reviewId}-title`}>{signing ? "Review " + claim.title : "Signature saved"}</strong>
      <span id={`${reviewId}-fees`}>Storage {amount(view.receipt.storageIncreaseShannons)} · Network fee {amount(view.receipt.feeShannons)}</span>
      <div className={styles.controls}>
        {signing && <RevampButton ref={focusTarget} aria-describedby={description} size="small" variant="secondary" onClick={() => {
          focusRequest.current = "ready";
          setView({ ...view, kind: "ready" });
        }}>Cancel</RevampButton>}
        <RevampButton aria-describedby={description} onClick={event => void run(signing ? "sign" : "submit", event.currentTarget, view.receipt)}>
          {signing ? "Confirm & sign" : "Submit signed claim"}
        </RevampButton>
      </div>
    </>}
    {(view.kind === "waiting" || view.kind === "tracking" || view.kind === "error") &&
      <RevampButton variant="secondary" size="small" onClick={event => void run("refresh", event.currentTarget)}>
        {view.kind === "tracking" ? "Check confirmation" : "Refresh approval"}
      </RevampButton>}
  </div></>;
}
