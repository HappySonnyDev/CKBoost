"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ccc } from "@ckb-ccc/connector-react";
import { RevampButton } from "./ui";
import { QA_ACHIEVEMENTS_OWNER } from "@/lib/revamp/qa-achievements-model";
import {
  prepareQaFirstWinDefinition, signQaFirstWinDefinition, broadcastQaFirstWinDefinition,
  readQaFirstWinDefinitionReceipt, checkQaFirstWinDefinition,
  type QaFirstWinDefinitionPrepared, type QaFirstWinDefinitionReceipt,
  prepareQaTelegramDefinition, signQaTelegramDefinition, broadcastQaTelegramDefinition,
  readQaTelegramDefinitionReceipt, checkQaTelegramDefinition,
  type QaTelegramDefinitionPrepared, type QaTelegramDefinitionReceipt,
  type QaFirstWinDefinitionConfirmation,
} from "@/lib/revamp/qa-first-win-definition";
import styles from "./testnet-admin-upgrade.module.css";

const format = (amount: string) => ccc.fixedPointToString(BigInt(amount)) + " tCKB";
const message = (error: unknown) => error instanceof Error ? error.message : "Unable to verify this change.";

export function QaFirstWinDefinitionPage() {
  return <DefinitionPage title="First Quest Win" retained="First Submission"
    read={readQaFirstWinDefinitionReceipt} prepare={prepareQaFirstWinDefinition}
    sign={signQaFirstWinDefinition} submit={broadcastQaFirstWinDefinition} verify={checkQaFirstWinDefinition} />;
}

export function QaTelegramDefinitionPage() {
  return <DefinitionPage title="Telegram Verification" retained="First Submission and First Quest Win"
    read={readQaTelegramDefinitionReceipt} prepare={prepareQaTelegramDefinition}
    sign={signQaTelegramDefinition} submit={broadcastQaTelegramDefinition} verify={checkQaTelegramDefinition} />;
}

type Guard = () => boolean;
function DefinitionPage<P extends QaFirstWinDefinitionPrepared | QaTelegramDefinitionPrepared,
  R extends QaFirstWinDefinitionReceipt | QaTelegramDefinitionReceipt>(
  {title, retained, read, prepare, sign, submit, verify}: {
    title: string;
    retained: string;
    read: () => R | null;
    prepare: (signer: ccc.Signer, guard: Guard) => Promise<P>;
    sign: (signer: ccc.Signer, plan: P, guard: Guard) => Promise<R>;
    submit: (signer: ccc.Signer, guard: Guard) => Promise<R>;
    verify: (client: ccc.Client, receipt: R, guard: Guard) => Promise<QaFirstWinDefinitionConfirmation>;
  }) {
  const signer = ccc.useSigner();
  const { open } = ccc.useCcc();
  const client = useMemo(() => new ccc.ClientPublicTestnet({
    url: "https://testnet.ckbapp.dev/", fallbacks: [], timeout: 8_000,
  }), []);
  const [review, setReview] = useState<P | null>(null);
  const [receipt, setReceipt] = useState<R | null>(null);
  const [result, setResult] = useState<QaFirstWinDefinitionConfirmation | null>(null);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const active = useRef<ccc.Signer | undefined | null>(signer);
  const generation = useRef(0);
  const mounted = useRef(false);
  active.current = signer;

  const restore = useCallback(() => {
    try {
      setReceipt(read());
      setReady(true);
    } catch (reason) {
      setReady(false);
      setError(message(reason));
    }
  }, [read]);

  useEffect(() => {
    generation.current++;
    mounted.current = true;
    setReview(null);
    setResult(null);
    setError("");
    restore();
    return () => { mounted.current = false; };
  }, [signer, restore]);

  async function run(action: "prepare" | "sign" | "submit" | "check") {
    if (!ready || running.current) return;
    const version = generation.current;
    const guard = () => mounted.current && generation.current === version && active.current === signer;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      if (action === "check" && receipt) {
        const check = await verify(client, receipt, guard);
        if (guard()) setResult(check);
        return;
      }
      if (!signer || (await signer.getRecommendedAddressObj()).script.hash() !== QA_ACHIEVEMENTS_OWNER) {
        throw Error("Switch to the QA administrator wallet ending in 2rlz.");
      }
      if (!guard()) return;
      if (action === "prepare" && !receipt) {
        const plan = await prepare(signer, guard);
        if (guard()) setReview(plan);
      } else if (action === "sign" && review && !receipt) {
        await sign(signer, review, guard);
      } else if (action === "submit" && receipt?.phase === "signed") {
        await submit(signer, guard);
        if (guard()) setResult(null);
      }
    } catch (reason) {
      if (guard()) setError(message(reason));
    } finally {
      running.current = false;
      if (mounted.current) {
        restore();
        setBusy(false);
      }
    }
  }

  const plan = receipt ?? review;
  const confirmed = result?.status === "confirmed";
  const canSubmit = receipt?.phase === "signed" && !confirmed && result?.status !== "pending" && result?.status !== "rejected";
  return <main className={styles.workspace}>
    <p className={styles.eyebrow}>Independent QA · CKB Testnet</p>
    <h1>Register {title}</h1>
    <p>Add one badge definition to the QA registry. This step grants no badges and pays no rewards.</p>
    <section className={styles.card} aria-busy={busy}>
      <h2>{confirmed ? "Registration confirmed" : receipt ? "Saved transaction" : "Review badge registration"}</h2>
      <p>Account 1 (…2rlz) covers the extra storage and fee. Existing {retained} records stay in place.</p>
      {plan && <>
        <dl>
          <dt>Badge definitions</dt><dd>{plan.previousDefinitionCount} → {plan.previousDefinitionCount + 1}</dd>
          <dt>Existing grants preserved</dt><dd>{plan.preservedReceiverCount}</dd>
          <dt>Additional storage</dt><dd>{format(plan.storageIncreaseShannons)}</dd>
          <dt>Network fee</dt><dd>{format(plan.feeShannons)}</dd>
        </dl>
        <p>Transaction <code>{plan.transactionHash}</code></p>
      </>}
      {receipt && <p role="status" className={styles.notice}>
        {result?.message ?? (receipt.phase === "signed" ? "Signature saved on this device. Submit once when ready."
          : "Submission attempted. Check confirmation before continuing. No further signature is needed.")}
        {result?.confirmations !== undefined && <> Confirmations {result.confirmations}</>}
      </p>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {!signer && (!receipt || canSubmit) && <RevampButton disabled={busy} onClick={() => open()}>Connect Account 1</RevampButton>}
      {ready && signer && !receipt && (!review
        ? <RevampButton loading={busy} onClick={() => void run("prepare")}>Review definition</RevampButton>
        : <>
          <RevampButton loading={busy} onClick={() => void run("sign")}>Sign definition</RevampButton>
          <RevampButton variant="secondary" disabled={busy} onClick={() => { setReview(null); setError(""); }}>Back</RevampButton>
        </>)}
      {ready && canSubmit && signer && <RevampButton disabled={busy} onClick={() => void run("submit")}>Submit saved definition</RevampButton>}
      {receipt && ready && !confirmed && <RevampButton variant="secondary" disabled={busy} onClick={() => void run("check")}>Check confirmation</RevampButton>}
    </section>
  </main>;
}
