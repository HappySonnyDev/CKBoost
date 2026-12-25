"use client";
import { SigningProgress, type SigningStage } from "./signing-progress";

import { useEffect, useRef, useState } from "react";
import { ccc } from "@ckb-ccc/connector-react";
import { usePendingTransactions } from "@/lib/providers/pending-transaction-provider";
import { RevampButton } from "./ui";
import {
  prepareQaAchievementClaim, signQaAchievementClaimAdmin, signQaAchievementClaimContributor,
  broadcastQaAchievementClaim, checkQaAchievementClaim, readQaAchievementClaimReceipt,
  prepareQaFirstWinClaim, signQaFirstWinClaimAdmin, signQaFirstWinClaimContributor,
  broadcastQaFirstWinClaim, checkQaFirstWinClaim, readQaFirstWinClaimReceipt,
  prepareQaTelegramBadgeClaim, signQaTelegramBadgeClaimAdmin, signQaTelegramBadgeClaimContributor,
  broadcastQaTelegramBadgeClaim, checkQaTelegramBadgeClaim, readQaTelegramBadgeClaimReceipt,
  type QaTelegramBadgeClaimPrepared, type QaTelegramBadgeClaimReceipt,
  type QaFirstWinClaimPrepared, type QaFirstWinClaimReceipt,
  type QaAchievementClaimPrepared, type QaAchievementClaimReceipt, type QaAchievementClaimConfirmation,
} from "@/lib/revamp/qa-achievements-claim-transactions";
import {
  QA_ACHIEVEMENTS_OWNER, QA_FIRST_WIN_REGISTRY, QA_WIN_TARGETS, QA_TELEGRAM_BADGE_ADDRESS,
} from "@/lib/revamp/qa-achievements-pins";
import styles from "./testnet-admin-upgrade.module.css";

const QA_CONTRIBUTOR = "ckt1qrejnmlar3r452tcg57gvq8patctcgy8acync0hxfnyka35ywafvkqgjrmks598gejx4lq0z4q4tcn50wz78wt2yqqsjgp89";

type ClaimReceipt = QaAchievementClaimReceipt | QaFirstWinClaimReceipt | QaTelegramBadgeClaimReceipt;
type ClaimReview = QaAchievementClaimPrepared | QaFirstWinClaimPrepared | QaTelegramBadgeClaimPrepared;
type ClaimPageProps = { initialTargetAddress?: string } &
  ({ firstWin?: boolean | "d05" | "d08"; telegramBadge?: never } | { firstWin?: never; telegramBadge: true });

function checkTelegramClaim(value: ClaimReview | ClaimReceipt) {
  if (!("telegramProof" in value) || value.telegramProof?.eligible !== true ||
      value.targetAddress !== QA_TELEGRAM_BADGE_ADDRESS || value.telegramProof.lockHash !== value.targetLockHash ||
      typeof value.telegramProof.verificationTxHash !== "string")
    throw Error("Unexpected Telegram Verification target or proof.");
  if (![value.feeShannons, value.storageIncreaseShannons].every(amount => typeof amount === "string" && /^\d{1,20}$/.test(amount)))
    throw Error("Invalid Telegram Verification claim costs.");
}

const firstWin = {
  title: "First Quest Win", evidence: "the confirmed campaign results",
  prepare: prepareQaFirstWinClaim, readReceipt: readQaFirstWinClaimReceipt,
  signContributor: signQaFirstWinClaimContributor, broadcast: broadcastQaFirstWinClaim, check: checkQaFirstWinClaim,
};
const claims = {
  submission: {
    title: "First Submission", evidence: "submission record", address: null,
    prepare: prepareQaAchievementClaim, readReceipt: readQaAchievementClaimReceipt,
    signContributor: signQaAchievementClaimContributor, broadcast: broadcastQaAchievementClaim, check: checkQaAchievementClaim,
  },
  win: { ...firstWin, ...QA_WIN_TARGETS.win },
  d05: { ...firstWin, ...QA_WIN_TARGETS.d05 },
  d08: { ...firstWin, ...QA_WIN_TARGETS.d08 },
  telegram: {
    title: "Telegram Verification", evidence: "Telegram verification status", address: QA_TELEGRAM_BADGE_ADDRESS,
    prepare: prepareQaTelegramBadgeClaim, readReceipt: readQaTelegramBadgeClaimReceipt,
    signContributor: signQaTelegramBadgeClaimContributor, broadcast: broadcastQaTelegramBadgeClaim, check: checkQaTelegramBadgeClaim,
  },
};

function checkWinClaim(value: ClaimReview | ClaimReceipt, kind: keyof typeof claims) {
  const expected = claims[kind];
  if (!("lockHash" in expected) || !("winProof" in value) ||
      value.targetAddress !== expected.address || value.targetLockHash !== expected.lockHash ||
      value.achievementTypeHash !== QA_FIRST_WIN_REGISTRY ||
      value.winProof?.eligible !== true || value.winProof.lockHash !== expected.lockHash)
    throw Error("Unexpected First Quest Win target or proof.");
}

function saveReceipt(receipt: ClaimReceipt) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(receipt, null, 2)], { type: "application/json" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = receipt.schema === "ckboost-qa-telegram-badge-receipt/v1" ? "qa-telegram-badge-claim-receipt.json"
    : receipt.schema === "ckboost-qa-first-quest-win-receipt/v1" ? "qa-first-quest-win-claim-receipt.json"
    : "qa-first-submission-claim-receipt.json";
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export function QaAchievementClaimPage({ initialTargetAddress, firstWin, telegramBadge }: ClaimPageProps) {
  const kind = telegramBadge ? "telegram" : typeof firstWin === "string" ? firstWin : firstWin ? "win" : "submission";
  return <ClaimWorkspace key={kind} kind={kind} initialTargetAddress={initialTargetAddress} />;
}

function ClaimWorkspace({ initialTargetAddress, kind }: { initialTargetAddress?: string; kind: keyof typeof claims }) {
  const { title, evidence, address, prepare, readReceipt, signContributor, broadcast, check } = claims[kind];
  const signer = ccc.useSigner();
  const {register} = usePendingTransactions();
  const { open, client } = ccc.useCcc();
  const [enteredAddress, setTarget] = useState(initialTargetAddress || QA_CONTRIBUTOR);
  const target = address ?? enteredAddress;
  const isWin = "lockHash" in claims[kind];
  const [connectedLock, setConnectedLock] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<ClaimReceipt | null>(null);
  const [review, setReview] = useState<ClaimReview | null>(null);
  const [confirmation, setConfirmation] = useState<QaAchievementClaimConfirmation | null>(null);
  const [lookup, setLookup] = useState<"idle" | "checking" | "failed">("idle");
  const [stage, setStage] = useState<SigningStage>();
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true), running = useRef(false), generation = useRef(0);
  const session = useRef({ signer, client, target });
  if (session.current.signer !== signer || session.current.client !== client || session.current.target !== target)
    session.current = { signer, client, target };

  function restore() {
    const saved = readReceipt(target);
    if (kind === "telegram" && saved) checkTelegramClaim(saved);
    if (isWin && saved) checkWinClaim(saved, kind);
    setReceipt(saved);
    return saved;
  }

  // The other signer may have submitted on a different device. A restored
  // approval alone is never evidence that another signature is needed.
  async function checkSaved(saved: ClaimReceipt, guard: () => boolean) {
    setLookup("checking");
    try {
      const value = await check(client, target, guard);
      if (!guard()) return;
      const current = readReceipt(target);
      if (current?.transactionHash !== saved.transactionHash || current.userTypeHash !== saved.userTypeHash ||
          current.achievementTypeHash !== saved.achievementTypeHash ||
          value.transactionHash !== saved.transactionHash || value.userTypeHash !== saved.userTypeHash ||
          value.achievementTypeHash !== saved.achievementTypeHash)
        throw Error(`The confirmation does not match this ${title} claim.`);
      const depth = value.confirmations ?? "";
      if (value.status === "confirmed" && (!/^\d+$/.test(depth) || BigInt(depth) < 6n))
        throw Error("Six confirmations are required to complete the claim.");
      // Another wallet can advance the same receipt while the read is in flight.
      if (current.phase !== saved.phase) setReceipt(current);
      setConfirmation(current.phase !== saved.phase && value.status === "unknown" ? null : value);
      setLookup("idle");
    } catch (cause) {
      if (!guard()) return;
      setLookup("failed");
      setError(cause instanceof Error ? cause.message : "Could not check the saved claim. Check confirmation again.");
    }
  }
  useEffect(() => {
    mounted.current = true;
    const captured = session.current, version = ++generation.current;
    const guard = () => mounted.current && session.current === captured && generation.current === version;
    setReview(null); setConfirmation(null); setConnectedLock(null); setError(null); setLookup("idle");
    try {
      const saved = restore();
      setReady(true);
      if (saved) void checkSaved(saved, guard);
    } catch (cause) {
      setReceipt(null); setReady(false); setError(cause instanceof Error ? cause.message : "Saved claim receipts could not be read.");
    }
    signer?.getRecommendedAddressObj().then(address => {
      if (guard()) setConnectedLock(address.script.hash());
    }).catch(() => { if (guard()) setConnectedLock(null); });
    return () => { mounted.current = false; };
  }, [signer, client, target]); // eslint-disable-line react-hooks/exhaustive-deps

  async function run(work: (guard: () => boolean) => Promise<void>) {
    if (running.current) return;
    running.current = true; setBusy(true); setError(null); setStage(undefined);
    const captured = session.current, version = generation.current;
    const guard = () => mounted.current && session.current === captured && generation.current === version;
    try { await work(guard); } catch (cause) {
      if (guard()) setError(cause instanceof Error ? cause.message : "The operation stopped. Keep the saved claim receipt.");
    } finally {
      running.current = false;
      if (mounted.current) {
        setBusy(false);
        // A wallet/target change must never restore the old target's receipt into the new view.
        if (session.current.target === captured.target) try { restore(); } catch (cause) {
          setReceipt(null); setReady(false); setError(cause instanceof Error ? cause.message : "Receipt storage is unavailable.");
        }
      }
    }
  }

  const plan = receipt ?? review;
  const isAdmin = connectedLock === QA_ACHIEVEMENTS_OWNER;
  const isContributor = Boolean(plan && connectedLock === plan.targetLockHash);
  const confirmed = confirmation?.status === "confirmed";
  const checking = lookup === "checking";
  const waiting = lookup !== "idle" || confirmation?.status === "pending" || confirmation?.status === "rejected";
  const amount = (value: string) => ccc.fixedPointToString(BigInt(value));

  return <main id="revamp-main" className={styles.workspace}>
    {busy && stage && <SigningProgress title={title + " claim"}
      stage={stage === "confirming" && receipt?.phase !== "broadcast-attempted" ? "submitting" : stage}
      detail={stage === "confirming" ? "Checking the saved claim…" : undefined}
      txHash={receipt && receipt.phase !== "admin-signed" ? receipt.transactionHash : undefined} hasReceipt
      paused={stage === "confirming" && receipt?.phase !== "broadcast-attempted"}
      steps={["Check badge eligibility", isAdmin ? "Sign admin approval" : "Sign in your wallet", "Submit claim to CKB", "Confirm on CKB"]}/>}
    <p className={styles.eyebrow}>QA TESTNET{isWin && kind !== "win" && ` · ${kind.toUpperCase()}`}</p>
    <h1>Claim {title}</h1>
    <p>Account 1 authorizes the claim first. The contributor then signs and submits it from their own wallet.</p>
    <section className={styles.card}>
      <h2>{confirmed ? "Claim confirmed" : !receipt ? "1. Administrator approval" : waiting ? "Saved claim" : "2. Contributor claim"}</h2>
      <label>Contributor wallet address
        <textarea className={styles.claimAddress} aria-label="Contributor wallet address" rows={5}
          value={target} maxLength={512} readOnly={address !== null} disabled={busy || Boolean(receipt)} spellCheck={false}
          onChange={address !== null ? undefined : event => setTarget(event.target.value.trim())} />
      </label>
      {!signer && <RevampButton disabled={busy} onClick={() => open()}>Connect wallet</RevampButton>}
      {signer && <RevampButton variant="secondary" disabled={busy || checking} onClick={() => void run(async guard => {
        const address = await signer.getRecommendedAddressObj();
        if (guard()) setConnectedLock(address.script.hash());
      })}>Check wallet</RevampButton>}
      {connectedLock && <p>Connected: {isAdmin ? "Account 1 · administrator" : isContributor ? "Contributor wallet" : "another wallet"}</p>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {!receipt && !review && <>
        <p>Review checks this contributor’s current QA profile and {evidence}. Only an eligible, unclaimed {title} can proceed.</p>
        {!isAdmin && signer && <p>Connect Account 1 · 2rlz to prepare the administrator approval.</p>}
        <RevampButton disabled={!ready || !signer || !isAdmin || busy} onClick={() => void run(async guard => {
          if (!signer) return;
          const value = await prepare(signer, target, guard);
          if (kind === "telegram") checkTelegramClaim(value);
          if (isWin) checkWinClaim(value, kind);
          if (guard()) setReview(value);
        })}>{busy ? "Checking eligibility…" : "Review claim"}</RevampButton>
      </>}
      {plan && !confirmed && !waiting && <div className={styles.notice} aria-label="Claim review">
        <p>{title} eligibility was verified for this QA user.<br />
          Contributor storage: <strong>{amount(plan.storageIncreaseShannons)} tCKB</strong><br />
          Contributor transaction fee: <strong>{amount(plan.feeShannons)} tCKB</strong></p>
        <p>Account 1’s authorization capacity returns in full. The contributor pays the storage and fee shown above.</p>
      </div>}
      {review && !receipt && <>
        <p>Account 1 signs an approval only. This step saves the signature and does not submit the transaction.</p>
        <RevampButton disabled={!ready || busy || !isAdmin} onClick={() => void run(async guard => {
          if (!signer || !review) return;
          setStage("preparing");
          const wallet = () => { if (guard()) setStage("wallet"); };
          if (review.schema === "ckboost-qa-telegram-badge-prepared/v1") {
            if (kind !== "telegram") throw Error("Unexpected badge for this claim.");
            await signQaTelegramBadgeClaimAdmin(signer, review, guard, undefined, wallet);
          } else if (review.schema === "ckboost-qa-first-quest-win-prepared/v1") {
            checkWinClaim(review, kind);
            await signQaFirstWinClaimAdmin(signer, review, guard, undefined, wallet);
          } else {
            if (kind !== "submission") throw Error("Unexpected badge for this claim.");
            await signQaAchievementClaimAdmin(signer, review, guard, undefined, wallet);
          }
          if (guard()) setReview(null);
        })}>Sign admin approval</RevampButton>
        <RevampButton variant="secondary" disabled={busy} onClick={() => setReview(null)}>Back</RevampButton>
      </>}
      {receipt?.phase === "admin-signed" && !confirmed && !waiting && <>
        <p role="status">Administrator approval is saved. {isContributor ? "Confirm with your wallet to finish this claim." : <>Only the contributor wallet ending {target.slice(-4)} can complete this claim. If it was submitted on another device, check confirmation here.</>}</p>
        <RevampButton variant="secondary" disabled={busy} onClick={() => open()}>Open wallet</RevampButton>
        <RevampButton disabled={!ready || busy || !isContributor} onClick={() => void run(async guard => {
          if (!signer) return;
          setConfirmation(null);
          setStage("preparing");
          const signed = await signContributor(signer, target, guard, undefined, () => { if (guard()) setStage("wallet"); });
          if (isWin) {
            checkWinClaim(signed, kind);
            if (signed.phase !== "contributor-signed" || signed.transactionHash !== receipt.transactionHash)
              throw Error("The First Quest Win approval changed. Check the saved receipt.");
          }
          if (guard()) {
            setReceipt(signed);
            setStage("submitting");
            const attempted = await broadcast(signer, target, guard);
            register(attempted.transactionHash, {label:title + " claim"});
          }
        })}>Confirm &amp; sign</RevampButton>
      </>}
      {receipt?.phase === "contributor-signed" && !confirmed && !waiting && <>
        <p role="status">Both signatures are saved. Submit this saved transaction once.</p>
        <RevampButton disabled={!ready || busy || !isContributor} onClick={() => void run(async guard => {
          setConfirmation(null);
          setStage("submitting");
          if (!signer) return;
          const attempted = await broadcast(signer, target, guard);
          register(attempted.transactionHash, {label:title + " claim"});
        })}>Submit saved claim</RevampButton>
      </>}
      {receipt?.phase === "broadcast-attempted" && !confirmation && <p role="status">Submission was attempted. Check confirmation; no further signature is needed.</p>}
      {receipt && !confirmed && <RevampButton variant="secondary" disabled={busy || checking}
        onClick={() => void run(guard => {setStage("confirming"); return checkSaved(receipt, guard);})}>{checking ? "Checking…" : "Check confirmation"}</RevampButton>}
      {confirmation && lookup === "idle" && <p role="status">{confirmation.message}{confirmation.confirmations && <> Confirmations: {confirmation.confirmations}.</>}</p>}
      {plan && <details><summary>Transaction details</summary>
        <p>Transaction <code>{plan.transactionHash}</code></p>
        <p>QA user <code>{plan.userTypeHash}</code></p>
        <p>Achievement <code>{plan.achievementTypeHash}</code></p>
        {"winProof" in plan && <p>Published results <code>{plan.winProof.publicationTxHash}</code></p>}
        {"telegramProof" in plan && <p>Verification transaction <code>{plan.telegramProof.verificationTxHash}</code></p>}
        {receipt && <RevampButton variant="secondary" onClick={() => saveReceipt(receipt)}>Save claim receipt</RevampButton>}
      </details>}
    </section>
    <p><a href="/revamp/profile/badges">Back to badges</a></p>
  </main>;
}
