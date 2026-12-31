"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ccc } from "@ckb-ccc/connector-react";
import { RevampButton } from "./ui";
import {
  prepareQaAchievementSetup, signQaAchievementSetup, broadcastQaAchievementSetup,
  checkQaAchievementSetup, readQaAchievementSetupReceipt,
  type QaAchievementSetupStage, type QaAchievementSetupPrepared as QaAchievementPrepared,
  type QaAchievementSetupReceipt as QaAchievementReceipt, type QaAchievementSetupConfirmation as QaAchievementConfirmation,
} from "@/lib/revamp/qa-achievements-transactions";
import styles from "./testnet-admin-upgrade.module.css";

const stages: QaAchievementSetupStage[] = ["initialize", "register"];
type Receipts = Partial<Record<QaAchievementSetupStage, QaAchievementReceipt>>;
type Checks = Partial<Record<QaAchievementSetupStage, QaAchievementConfirmation>>;

function exportReceipt(receipt: QaAchievementReceipt) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(receipt, null, 2)], { type: "application/json" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `qa-first-submission-${receipt.stage}-receipt.json`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export function QaAchievementsSetupPage() {
  const signer = ccc.useSigner();
  const { open } = ccc.useCcc();
  const client = useMemo(() => new ccc.ClientPublicTestnet({
    url: "https://testnet.ckbapp.dev/", fallbacks: [], timeout: 8_000,
  }), []);
  const [stage, setStage] = useState<QaAchievementSetupStage>("initialize");
  const [receipts, setReceipts] = useState<Receipts>({});
  const [checks, setChecks] = useState<Checks>({});
  const [review, setReview] = useState<QaAchievementPrepared | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const mounted = useRef(true);
  const generation = useRef(0);
  const session = useRef({ signer });
  if (session.current.signer !== signer) session.current = { signer };

  function restore() {
    const restored: Receipts = {};
    for (const item of stages) {
      const receipt = readQaAchievementSetupReceipt(item);
      if (receipt) restored[item] = receipt;
    }
    setReceipts(restored);
    return restored;
  }

  useEffect(() => {
    mounted.current = true;
    try {
      const saved = restore();
      if (saved.register) setStage("register");
      setReady(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Saved setup receipts could not be read.");
    }
    return () => { mounted.current = false; generation.current++; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    generation.current++;
    setReview(null);
    setChecks({});
    try {
      setStage(readQaAchievementSetupReceipt("register") ? "register" : "initialize");
    } catch (cause) {
      setReady(false);
      setError(cause instanceof Error ? cause.message : "Receipt storage is unavailable.");
    }
  }, [signer]);

  async function run(work: (guard: () => boolean) => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    const captured = session.current;
    const version = generation.current;
    const guard = () => mounted.current && session.current === captured && generation.current === version;
    try {
      await work(guard);
    } catch (cause) {
      if (guard()) setError(cause instanceof Error ? cause.message : "Setup stopped. Check the saved transaction before continuing.");
    } finally {
      running.current = false;
      if (mounted.current) {
        setBusy(false);
        try { restore(); } catch (cause) {
          setReady(false);
          setError(cause instanceof Error ? cause.message : "Receipt storage is unavailable.");
        }
      }
    }
  }

  const receipt = receipts[stage];
  const result = checks[stage];
  const confirmed = result?.status === "confirmed";
  const initialized = checks.initialize?.status === "confirmed";
  const canPrepare = ready && Boolean(signer) && !busy && !receipt && (stage === "initialize" || initialized);

  function prepare() {
    void run(async guard => {
      if (!signer) return;
      const value = await prepareQaAchievementSetup(signer, stage, guard);
      if (guard()) setReview(value);
    });
  }

  function confirmAndSign() {
    void run(async guard => {
      if (!signer || !review || review.stage !== stage) return;
      await signQaAchievementSetup(signer, review, guard);
      if (!guard()) return;
      setReview(null);
      // The user's explicit confirmation authorizes this exact reviewed body.
      // The signed receipt is stored durably before the one submission attempt.
      await broadcastQaAchievementSetup(signer, stage, guard);
    });
  }

  function check() {
    void run(async guard => {
      const value = await checkQaAchievementSetup(client, stage, guard);
      if (guard()) setChecks(previous => ({ ...previous, [stage]: value }));
    });
  }

  return <main id="revamp-main" className={styles.workspace}>
    <p className={styles.eyebrow}>QA TESTNET</p>
    <h1>Enable First Submission</h1>
    <p>Publish the first QA achievement, then register it with this QA protocol. Complete one step at a time.</p>
    <ol aria-label="Setup progress">
      <li aria-current={stage === "initialize" ? "step" : undefined}>Create the achievement definition{initialized ? " · confirmed" : ""}</li>
      <li aria-current={stage === "register" ? "step" : undefined}>Register the definition{stage === "register" && confirmed ? " · confirmed" : ""}</li>
    </ol>
    <section className={styles.card}>
      <h2>{stage === "initialize" ? "1. Create the achievement" : "2. Register with QA"}</h2>
      <dl>
        <dt>Achievement</dt><dd>First Submission</dd>
        <dt>Qualification</dt><dd>At least one submission in the current QA user profile.</dd>
        <dt>Signing wallet</dt><dd>Account 1 · 2rlz</dd>
      </dl>
      <p>{stage === "initialize"
        ? "This creates a QA definition using the existing achievement contract. Account 1 provides its storage capacity and transaction fee."
        : "This adds the confirmed definition to the QA protocol. Other protocol settings are preserved."}</p>
      {!signer && <RevampButton onClick={() => open()} disabled={busy}>Connect Account 1</RevampButton>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {review && !receipt && <div aria-label="Transaction review" className={styles.notice}>
        <p>Additional storage: <strong>{ccc.fixedPointToString(BigInt(review.storageIncreaseShannons))} tCKB</strong><br />
          Transaction fee: <strong>{ccc.fixedPointToString(BigInt(review.feeShannons))} tCKB</strong></p>
        <p>Confirming requests one wallet signature and submits this transaction once.</p>
      </div>}
      {!receipt && !confirmed && (!review
        ? <RevampButton disabled={!canPrepare} onClick={prepare}>{busy ? "Preparing…" : "Review transaction"}</RevampButton>
        : <><RevampButton disabled={busy || !ready || !signer} onClick={confirmAndSign}>{busy ? "Waiting for wallet…" : "Confirm & sign"}</RevampButton>
          <RevampButton variant="secondary" disabled={busy} onClick={() => setReview(null)}>Back</RevampButton></>)}
      {receipt && !confirmed && <>
        <p role="status">{receipt.phase === "signed"
          ? "Your signature is saved. This transaction has not been submitted by this page."
          : "Submission was attempted. Check confirmation to continue; no further signature is needed."}</p>
        {receipt.phase === "signed" && <RevampButton disabled={busy || !ready || !signer} onClick={() => void run(async guard => {
          if (signer) await broadcastQaAchievementSetup(signer, stage, guard);
        })}>Submit saved signature</RevampButton>}
        <RevampButton variant="secondary" disabled={busy} onClick={check}>{busy ? "Checking…" : "Check confirmation"}</RevampButton>
      </>}
      {result && <p role="status">{result.message}</p>}
      {confirmed && stage === "initialize" && <RevampButton disabled={busy} onClick={() => {
        generation.current++;
        setReview(null);
        setError(null);
        setStage("register");
      }}>Continue to registration</RevampButton>}
      {confirmed && stage === "register" && <p>The QA definition is registered. The next step is to verify the contributor and connect the claim flow.</p>}
      {(receipt || review) && <details><summary>Transaction details</summary>
        <p>Transaction <code>{(receipt ?? review)!.transactionHash}</code></p>
        <p>Achievement identity <code>{(receipt ?? review)!.achievementTypeHash}</code></p>
        {receipt && <RevampButton variant="secondary" onClick={() => exportReceipt(receipt)}>Save transaction receipt</RevampButton>}
      </details>}
    </section>
    <p><a href="/revamp/profile">Back to profile</a></p>
  </main>;
}
