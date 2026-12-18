"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ccc } from "@ckb-ccc/connector-react";
import {
  QA_NAME_ADMIN_HASH, confirmQaName, readQaNameReceipt, signQaNameAdmin, submitQaName, verifyQaNamePlan,
  type QaNamePlan, type QaNameReceipt,
} from "@/lib/revamp/qa-profile-name-transactions";
import { RevampButton } from "./ui";
import styles from "./testnet-admin-upgrade.module.css";

type Review =
  | { step: "connect" | "switch" | "sign" }
  | { step: "submit" | "check"; receipt: QaNameReceipt }
  | { step: "blocked"; message: string };

const amount = (shannons: string) => /^\d{1,20}$/.test(shannons)
  ? ccc.fixedPointToString(BigInt(shannons)) + " tCKB" : "Invalid amount";
const message = (reason: unknown) => reason instanceof Error ? reason.message : "The QA transaction could not be verified.";

export function QaProfileNamePage({ plan }: { plan: QaNamePlan }) {
  const signer = ccc.useSigner();
  const { client, open } = ccc.useCcc();
  const session = useMemo(() => ({ signer, client, plan }), [signer, client, plan]);
  const current = useRef<typeof session | null>(null);
  const running = useRef(false);
  const [revision, setRevision] = useState(0);
  const [review, setReview] = useState<Review | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ session: typeof session; message: string } | null>(null);
  const [result, setResult] = useState<Awaited<ReturnType<typeof confirmQaName>> | null>(null);

  useEffect(() => {
    current.current = session;
    let active = true;
    setReview(null);
    setResult(null);

    async function restore(): Promise<Review> {
      const { signer, client, plan } = session;
      const saved = readQaNameReceipt(plan);
      // The inputs may already be spent after submission. Check the original hash without a wallet.
      if (saved?.phase === "broadcast-attempted") return { step: "check", receipt: saved };
      if (!signer) return { step: "connect" };
      const address = await signer.getRecommendedAddressObj();
      if (address.script.hash() !== QA_NAME_ADMIN_HASH) return { step: "switch" };
      if (saved) return { step: "submit", receipt: saved };
      if (active) await verifyQaNamePlan(client, plan);
      return { step: "sign" };
    }

    restore().then(
      value => { if (active) setReview(value); },
      reason => { if (active) setReview({ step: "blocked", message: message(reason) }); },
    );
    return () => { active = false; current.current = null; };
  }, [session, revision]);

  async function run() {
    const guard = () => current.current === session;
    if (!review || running.current || !guard()) return;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      if (review.step === "connect" || review.step === "switch") {
        await open();
      } else if (review.step === "check") {
        setResult(null);
        const confirmation = await confirmQaName(client, review.receipt);
        if (guard()) setResult(confirmation);
      } else if (signer && (review.step === "sign" || review.step === "submit")) {
        // A different tab may have advanced the receipt since review. Never skip a click.
        const saved = readQaNameReceipt(plan);
        if (review.step === "sign" && !saved) await signQaNameAdmin(signer, plan, guard);
        if (review.step === "submit" && saved?.phase === "admin-signed") {
          await submitQaName(signer, review.receipt, guard);
        }
      }
    } catch (reason) {
      if (guard()) setError({ session, message: message(reason) });
    } finally {
      running.current = false;
      setBusy(false);
      // An interrupted signature or a lost broadcast response can still leave a durable receipt.
      if (current.current && (review.step === "sign" || review.step === "submit" || review.step === "blocked")) {
        setReview(null);
        setRevision(value => value + 1);
      }
    }
  }

  const step = review?.step;
  const confirmed = result?.status === "confirmed";
  const rejected = result?.status === "rejected";
  const failure = review?.step === "blocked" ? review.message : error?.session === session ? error.message : "";
  return <main className={styles.workspace} id="revamp-main">
    <p className={styles.eyebrow}>Isolated QA · CKB Testnet</p>
    <h1>{plan.mode === "create" ? "Create a QA profile" : "Rename the QA profile"}</h1>
    <p>The QA wallet pays for storage and the network fee. Account 1 (…2rlz) authorizes the change and receives its full input back.</p>
    <section className={styles.card}>
      <h2>Transaction details</h2>
      <dl>
        <dt>Previous name</dt><dd><bdi>{plan.previousName ?? "No existing profile"}</bdi></dd>
        <dt>New name</dt><dd><strong><bdi>{plan.name}</bdi></strong></dd>
        <dt>QA wallet</dt><dd><code>{plan.address}</code></dd>
        <dt>Additional storage</dt><dd>{amount(plan.storageShannons)}</dd>
        <dt>Network fee</dt><dd>{amount(plan.feeShannons)}</dd>
        <dt>Account 1 full refund</dt><dd>{amount(plan.adminRefundShannons)}</dd>
        <dt>Transaction hash</dt><dd><code>{plan.transactionHash}</code></dd>
      </dl>
      {!review && <p role="status">Checking the QA transaction…</p>}
      {(step === "switch" || step === "connect") && <>
        <p className={styles.notice}>Only QA Account 1 (…2rlz) can sign or submit this transaction.</p>
        <RevampButton loading={busy} onClick={() => void run()}>
          {step === "switch" ? "Switch to Account 1" : "Connect Account 1"}
        </RevampButton>
      </>}
      {step === "sign" && <>
        <p className={styles.notice} role="status">QA wallet signature verified. Signing as Account 1 saves both signatures here. Submission is a separate step.</p>
        <RevampButton loading={busy} onClick={() => void run()}>Sign as Account 1</RevampButton>
      </>}
      {step === "submit" && <>
        <p className={styles.notice} role="status">Both signatures are saved. Submitting will publish the new name on CKB Testnet.</p>
        <RevampButton loading={busy} onClick={() => void run()}>Submit signed transaction</RevampButton>
      </>}
      {step === "check" && <>
        <p className={rejected ? styles.error : styles.notice} role={rejected ? "alert" : "status"}>
          {busy ? "Checking confirmation…" : result?.message ?? "Submission attempted. Check the original transaction hash here."}
        </p>
        {!confirmed && <RevampButton loading={busy} onClick={() => void run()}>Check confirmation</RevampButton>}
      </>}
      {failure && <p role="alert" className={styles.error}>{failure}</p>}
      {step === "blocked" && <RevampButton variant="secondary" disabled={busy} onClick={() => void run()}>Retry checks</RevampButton>}
    </section>
  </main>;
}
