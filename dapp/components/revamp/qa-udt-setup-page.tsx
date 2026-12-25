"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ccc } from "@ckb-ccc/connector-react";
import { RevampButton } from "./ui";
import {
  QA_UDT_METADATA, prepareQaUdtSetup, signQaUdtSetup, broadcastQaUdtSetup,
  checkQaUdtSetup, readQaUdtSetupReceipt,
  qaUdtRegistrationNeedsRepair, retireFailedQaUdtRegistration, readRetiredQaUdtRegistration,
  type QaUdtSetupStage, type QaUdtSetupPrepared, type QaUdtSetupReceipt, type QaUdtSetupConfirmation,
} from "@/lib/revamp/qa-udt-setup";
import styles from "./testnet-admin-upgrade.module.css";

const stages: QaUdtSetupStage[] = ["mint", "register"];
type Receipts = Partial<Record<QaUdtSetupStage, QaUdtSetupReceipt>>;
type Checks = Partial<Record<QaUdtSetupStage, QaUdtSetupConfirmation>>;

function exportReceipt(receipt: QaUdtSetupReceipt) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(receipt, null, 2)], { type: "application/json" }));
  const anchor = document.createElement("a");
  anchor.href = url; anchor.download = `qa-udt-${receipt.stage}-receipt.json`; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export function QaUdtSetupPage() {
  const signer = ccc.useSigner(), { open } = ccc.useCcc();
  const client = useMemo(() => new ccc.ClientPublicTestnet({ url: "https://testnet.ckbapp.dev/", fallbacks: [], timeout: 8_000 }), []);
  const [stage, setStage] = useState<QaUdtSetupStage>("mint");
  const [receipts, setReceipts] = useState<Receipts>({}), [checks, setChecks] = useState<Checks>({});
  const [review, setReview] = useState<QaUdtSetupPrepared | null>(null);
  const [retired, setRetired] = useState<QaUdtSetupReceipt | null>(null);
  const [error, setError] = useState<string | null>(null), [ready, setReady] = useState(false), [busy, setBusy] = useState(false);
  const mounted = useRef(true), running = useRef(false), generation = useRef(0), session = useRef({ signer });
  if (session.current.signer !== signer) session.current = { signer };

  function restore() {
    const saved: Receipts = {};
    for (const item of stages) { const receipt = readQaUdtSetupReceipt(item); if (receipt) saved[item] = receipt; }
    setReceipts(saved);
    setRetired(readRetiredQaUdtRegistration());
  }
  useEffect(() => {
    mounted.current = true;
    try { restore(); setReady(true); } catch (cause) { setError(cause instanceof Error ? cause.message : "Saved token receipts could not be read."); }
    return () => { mounted.current = false; generation.current++; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    generation.current++; setReview(null); setChecks({});
    try { setStage(readQaUdtSetupReceipt("register") || readRetiredQaUdtRegistration() ? "register" : "mint"); }
    catch (cause) { setReady(false); setError(cause instanceof Error ? cause.message : "Receipt storage is unavailable."); }
  }, [signer]);

  async function run(work: (guard: () => boolean) => Promise<void>) {
    if (running.current) return;
    running.current = true; setBusy(true); setError(null);
    const captured = session.current, version = generation.current;
    const guard = () => mounted.current && session.current === captured && generation.current === version;
    try { await work(guard); } catch (cause) {
      if (guard()) setError(cause instanceof Error ? cause.message : "The operation stopped. Check the saved transaction before continuing.");
    } finally {
      running.current = false;
      if (mounted.current) {
        setBusy(false);
        try { restore(); } catch (cause) { setReady(false); setError(cause instanceof Error ? cause.message : "Receipt storage is unavailable."); }
      }
    }
  }

  const receipt = receipts[stage], result = checks[stage], confirmed = result?.status === "confirmed";
  const needsRepair = stage === "register" && qaUdtRegistrationNeedsRepair(receipt);
  const minted = checks.mint?.status === "confirmed";
  const allowed = ready && Boolean(signer) && !busy;
  const canReview = allowed && !receipt && (stage === "mint" || minted || Boolean(retired));

  return <main id="revamp-main" className={styles.workspace}>
    <p className={styles.eyebrow}>QA TESTNET</p><h1>Set up QA test tokens</h1>
    <p>Mint tokens to Account 1, then register this asset with the isolated QA protocol. Complete one step at a time.</p>
    <ol aria-label="Token setup progress"><li aria-current={stage === "mint" ? "step" : undefined}>Mint test tokens{minted ? " · confirmed" : ""}</li>
      <li aria-current={stage === "register" ? "step" : undefined}>Register with QA{stage === "register" && confirmed ? " · confirmed" : ""}</li></ol>
    <section className={styles.card}>
      <h2>{stage === "mint" ? "1. Mint QA test tokens" : "2. Register with QA"}</h2>
      <dl><dt>Token</dt><dd>{QA_UDT_METADATA.name} ({QA_UDT_METADATA.symbol})</dd>
        <dt>{stage === "mint" ? "Mint amount" : "Existing token supply"}</dt><dd>{QA_UDT_METADATA.mintBaseUnits} {QA_UDT_METADATA.symbol} · whole units</dd>
        <dt>Signing wallet</dt><dd>Account 1 · 2rlz</dd></dl>
      <p>{stage === "mint" ? "Account 1 issues this dedicated test asset using the verified existing Testnet token contract. Tokens and native change return to Account 1."
        : "Add this exact token to the QA protocol’s accepted assets. Other protocol settings are preserved. Campaign reward funding is a later step."}</p>
      {!signer && <RevampButton disabled={busy} onClick={() => open()}>Connect Account 1</RevampButton>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {needsRepair && <div className={styles.notice} role="status"><p>This saved registration includes a token reference rejected by the current QA protocol. It was stopped before submission. Prepare a corrected transaction below; your old signature will be archived first.</p>
        <RevampButton disabled={!allowed} onClick={() => void run(async guard => {
          if (!signer) return;
          const previous = await retireFailedQaUdtRegistration(signer, guard);
          if (!guard()) return;
          setRetired(previous);
          const corrected = await prepareQaUdtSetup(signer, "register", guard);
          if (guard()) setReview(corrected);
        })}>{busy ? "Checking saved transaction…" : "Prepare corrected registration"}</RevampButton>
      </div>}
      {stage === "register" && retired && <details><summary>Archived registration signature</summary><p>The old signed bytes are preserved. The corrected transaction requires a new signature because its dependencies changed.</p><code>{retired.transactionHash}</code><RevampButton variant="secondary" onClick={() => exportReceipt(retired)}>Save archived receipt</RevampButton></details>}
      {review && !receipt && <div className={styles.notice} aria-label="Token transaction review">
        <p>Additional storage: <strong>{ccc.fixedPointToString(BigInt(review.storageIncreaseShannons))} tCKB</strong><br />
          Transaction fee: <strong>{ccc.fixedPointToString(BigInt(review.feeShannons))} tCKB</strong></p>
        <p>Confirming requests one wallet signature and submits this transaction once.</p>
      </div>}
      {!receipt && !confirmed && (!review ? <RevampButton disabled={!canReview} onClick={() => void run(async guard => {
        if (!signer) return;
        const value = await prepareQaUdtSetup(signer, stage, guard);
        if (guard()) setReview(value);
      })}>{busy ? "Preparing…" : "Review transaction"}</RevampButton> : <>
        <RevampButton disabled={!allowed} onClick={() => void run(async guard => {
          if (!signer || !review || review.stage !== stage) return;
          await signQaUdtSetup(signer, review, guard);
          if (!guard()) return;
          setReview(null);
          await broadcastQaUdtSetup(signer, stage, guard);
        })}>{busy ? "Waiting for wallet…" : "Confirm & sign"}</RevampButton>
        <RevampButton variant="secondary" disabled={busy} onClick={() => setReview(null)}>Back</RevampButton>
      </>)}
      {receipt && !confirmed && <>
        <p role="status">{receipt.phase === "signed" ? "Your signature is saved. This page has not submitted it yet." : "Submission was attempted. Check confirmation to continue; no further signature is needed."}</p>
        {receipt.phase === "signed" && !needsRepair && <RevampButton disabled={!allowed} onClick={() => void run(async guard => {
          if (signer) await broadcastQaUdtSetup(signer, stage, guard);
        })}>Submit saved signature</RevampButton>}
        <RevampButton variant="secondary" disabled={busy} onClick={() => void run(async guard => {
          const value = await checkQaUdtSetup(client, stage, guard);
          if (guard()) setChecks(previous => ({ ...previous, [stage]: value }));
        })}>{busy ? "Checking…" : "Check confirmation"}</RevampButton>
      </>}
      {result && <p role="status">{result.message}</p>}
      {confirmed && stage === "mint" && <RevampButton disabled={busy} onClick={() => {
        generation.current++; setReview(null); setError(null); setStage("register");
      }}>Continue to registration</RevampButton>}
      {confirmed && stage === "register" && <p>The QA test asset is ready for the next campaign funding step.</p>}
      {(receipt || review) && <details><summary>Transaction details</summary>
        <p>Transaction <code>{(receipt ?? review)!.transactionHash}</code></p><p>Full token identity <code>{(receipt ?? review)!.tokenTypeHash}</code></p>
        {receipt && <RevampButton variant="secondary" onClick={() => exportReceipt(receipt)}>Save transaction receipt</RevampButton>}
      </details>}
    </section><p><a href="/revamp/admin/rewards">Back to rewards</a></p>
  </main>;
}
