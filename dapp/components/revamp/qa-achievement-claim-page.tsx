"use client";

import { useEffect, useRef, useState } from "react";
import { ccc } from "@ckb-ccc/connector-react";
import { RevampButton } from "./ui";
import {
  prepareQaAchievementClaim, signQaAchievementClaimAdmin, signQaAchievementClaimContributor,
  broadcastQaAchievementClaim, checkQaAchievementClaim, readQaAchievementClaimReceipt,
  type QaAchievementClaimPrepared, type QaAchievementClaimReceipt, type QaAchievementClaimConfirmation,
} from "@/lib/revamp/qa-achievements-claim-transactions";
import { QA_ACHIEVEMENTS_OWNER } from "@/lib/revamp/qa-achievements-model";
import styles from "./testnet-admin-upgrade.module.css";

const QA_CONTRIBUTOR = "ckt1qrejnmlar3r452tcg57gvq8patctcgy8acync0hxfnyka35ywafvkqgjrmks598gejx4lq0z4q4tcn50wz78wt2yqqsjgp89";

function saveReceipt(receipt: QaAchievementClaimReceipt) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(receipt, null, 2)], { type: "application/json" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "qa-first-submission-claim-receipt.json";
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export function QaAchievementClaimPage({ initialTargetAddress }: { initialTargetAddress?: string }) {
  const signer = ccc.useSigner();
  const { open, client } = ccc.useCcc();
  const [target, setTarget] = useState(initialTargetAddress || QA_CONTRIBUTOR);
  const [connectedLock, setConnectedLock] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<QaAchievementClaimReceipt | null>(null);
  const [review, setReview] = useState<QaAchievementClaimPrepared | null>(null);
  const [confirmation, setConfirmation] = useState<QaAchievementClaimConfirmation | null>(null);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true), running = useRef(false), generation = useRef(0);
  const session = useRef({ signer, client, target });
  if (session.current.signer !== signer || session.current.client !== client || session.current.target !== target)
    session.current = { signer, client, target };

  function restore() { setReceipt(readQaAchievementClaimReceipt(target)); }
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; generation.current++; }; }, []);
  useEffect(() => {
    generation.current++;
    setReview(null); setConfirmation(null); setConnectedLock(null); setError(null);
    try { restore(); setReady(true); } catch (cause) {
      setReady(false); setError(cause instanceof Error ? cause.message : "Saved claim receipts could not be read.");
    }
    let cancelled = false;
    signer?.getRecommendedAddressObj().then(address => {
      if (!cancelled) setConnectedLock(address.script.hash());
    }).catch(() => { if (!cancelled) setConnectedLock(null); });
    return () => { cancelled = true; };
  }, [signer, client, target]); // eslint-disable-line react-hooks/exhaustive-deps

  async function run(work: (guard: () => boolean) => Promise<void>) {
    if (running.current) return;
    running.current = true; setBusy(true); setError(null);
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
          setReady(false); setError(cause instanceof Error ? cause.message : "Receipt storage is unavailable.");
        }
      }
    }
  }

  const plan = receipt ?? review;
  const isAdmin = connectedLock === QA_ACHIEVEMENTS_OWNER;
  const isContributor = Boolean(plan && connectedLock === plan.targetLockHash);
  const confirmed = confirmation?.status === "confirmed";
  const amount = (value: string) => ccc.fixedPointToString(BigInt(value));

  return <main id="revamp-main" className={styles.workspace}>
    <p className={styles.eyebrow}>QA TESTNET</p>
    <h1>Claim First Submission</h1>
    <p>Account 1 authorizes the claim first. The contributor then signs and submits it from their own wallet.</p>
    <section className={styles.card}>
      <h2>{confirmed ? "Claim confirmed" : !receipt ? "1. Administrator approval" : "2. Contributor claim"}</h2>
      <label>Contributor wallet address
        <input aria-label="Contributor wallet address" value={target} maxLength={512} disabled={busy || Boolean(receipt)}
          style={{ width: "100%", marginTop: 8, padding: 10, color: "inherit", background: "var(--ckb-background-raised)", border: "1px solid var(--ckb-border-subtle)", borderRadius: 8 }}
          onChange={event => setTarget(event.target.value.trim())} />
      </label>
      {!signer && <RevampButton disabled={busy} onClick={() => open()}>Connect wallet</RevampButton>}
      {signer && <RevampButton variant="secondary" disabled={busy} onClick={() => void run(async guard => {
        const address = await signer.getRecommendedAddressObj();
        if (guard()) setConnectedLock(address.script.hash());
      })}>Check wallet</RevampButton>}
      {connectedLock && <p>Connected: {isAdmin ? "Account 1 · administrator" : isContributor ? "Contributor wallet" : "another wallet"}</p>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {!receipt && !review && <>
        <p>Review checks this contributor’s current QA profile and submission record. Only an eligible, unclaimed First Submission can proceed.</p>
        {!isAdmin && signer && <p>Connect Account 1 · 2rlz to prepare the administrator approval.</p>}
        <RevampButton disabled={!ready || !signer || !isAdmin || busy} onClick={() => void run(async guard => {
          if (!signer) return;
          const value = await prepareQaAchievementClaim(signer, target, guard);
          if (guard()) setReview(value);
        })}>{busy ? "Checking eligibility…" : "Review claim"}</RevampButton>
      </>}
      {plan && !confirmed && <div className={styles.notice} aria-label="Claim review">
        <p>First Submission eligibility was verified for this QA user.<br />
          Contributor storage: <strong>{amount(plan.storageIncreaseShannons)} tCKB</strong><br />
          Contributor transaction fee: <strong>{amount(plan.feeShannons)} tCKB</strong></p>
        <p>Account 1’s authorization capacity returns in full. The contributor pays the storage and fee shown above.</p>
      </div>}
      {review && !receipt && <>
        <p>Account 1 signs an approval only. This step saves the signature and does not submit the transaction.</p>
        <RevampButton disabled={!ready || busy || !isAdmin} onClick={() => void run(async guard => {
          if (!signer || !review) return;
          await signQaAchievementClaimAdmin(signer, review, guard);
          if (guard()) setReview(null);
        })}>{busy ? "Waiting for wallet…" : "Sign admin approval"}</RevampButton>
        <RevampButton variant="secondary" disabled={busy} onClick={() => setReview(null)}>Back</RevampButton>
      </>}
      {receipt?.phase === "admin-signed" && !confirmed && <>
        <p role="status">Administrator approval is saved. Switch to the contributor wallet ending {target.slice(-4)} to finish this claim.</p>
        <RevampButton variant="secondary" disabled={busy} onClick={() => open()}>Open wallet</RevampButton>
        <RevampButton disabled={!ready || busy || !isContributor} onClick={() => void run(async guard => {
          if (!signer) return;
          await signQaAchievementClaimContributor(signer, target, guard);
          if (guard()) await broadcastQaAchievementClaim(signer, target, guard);
        })}>{busy ? "Waiting for wallet…" : "Confirm & sign"}</RevampButton>
      </>}
      {receipt?.phase === "contributor-signed" && !confirmed && <>
        <p role="status">Both signatures are saved. Submit this saved transaction once.</p>
        <RevampButton disabled={!ready || busy || !isContributor} onClick={() => void run(async guard => {
          if (signer) await broadcastQaAchievementClaim(signer, target, guard);
        })}>Submit saved claim</RevampButton>
      </>}
      {receipt?.phase === "broadcast-attempted" && !confirmed && <p role="status">Submission was attempted. Check confirmation; no further signature is needed.</p>}
      {receipt && receipt.phase !== "admin-signed" && !confirmed && <RevampButton variant="secondary" disabled={busy} onClick={() => void run(async guard => {
        const value = await checkQaAchievementClaim(client, target, guard);
        if (guard()) setConfirmation(value);
      })}>{busy ? "Checking…" : "Check confirmation"}</RevampButton>}
      {confirmation && <p role="status">{confirmation.message}</p>}
      {plan && <details><summary>Transaction details</summary>
        <p>Transaction <code>{plan.transactionHash}</code></p>
        <p>QA user <code>{plan.userTypeHash}</code></p>
        <p>Achievement <code>{plan.achievementTypeHash}</code></p>
        {receipt && <RevampButton variant="secondary" onClick={() => saveReceipt(receipt)}>Save claim receipt</RevampButton>}
      </details>}
    </section>
    <p><a href="/revamp/profile/badges">Back to badges</a></p>
  </main>;
}
