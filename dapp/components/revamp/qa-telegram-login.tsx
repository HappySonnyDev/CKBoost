"use client";

import {useEffect, useEffectEvent, useRef, useState} from "react";
import Link from "next/link";
import {useQueryClient} from "@tanstack/react-query";
import {ccc} from "@ckb-ccc/connector-react";
import {usePendingTransactions} from "@/lib/providers/pending-transaction-provider";
import {beginTelegramLogin, openTelegramLogin} from "@/lib/revamp/hosted-telegram";
import type {QaOnboardingPlan as Plan} from "@/lib/revamp/qa-onboarding-transactions";
import {archiveReceipt, exclusive, readTelegramReceipt, unchanged, updateReceipt} from "./qa-telegram-login-receipts";
import {IdentityView} from "./identity-view";
import {SigningProgress, type SigningStage} from "./signing-progress";
import {RevampButton, RevampTag} from "./ui";
import styles from "./qa-telegram-login.module.css";

const transactions = () => import("@/lib/revamp/qa-onboarding-transactions");
type Login = Awaited<ReturnType<typeof beginTelegramLogin>>;
type Proof = Awaited<ReturnType<typeof openTelegramLogin>>;
type Step =
  | {kind: "initial" | "retry" | "confirmed"; plan?: undefined}
  | {kind: "login"; login: Login; plan?: Plan}
  | {kind: "review"; plan: Plan; proof?: Proof}
  | {kind: "conflict"; plan: Plan; conflict: string};

const amount = (shannons: string) => ccc.fixedPointToString(BigInt(shannons)) + " tCKB";
const signIn = "Sign in to Telegram, then confirm the link in your wallet.";
const transactionTitle = "Link Telegram";

function feedback(reason: unknown) {
  if (reason instanceof Error && reason.name === "QuotaExceededError")
    return "Not enough space to save your receipt. Free some browser storage and try again.";
  if ((reason as {code?:number})?.code === 4001 || (reason instanceof Error && /user rejected|denied/i.test(reason.message)))
    return "You cancelled the wallet request. Review the details before trying again.";
  return reason instanceof Error ? reason.message : "Could not verify this wallet. Please try again.";
}

export function QaTelegramLogin({actor, verified, onConfirmed}: {
  actor: ccc.Hex; verified: boolean; onConfirmed: () => Promise<void>;
}) {
  const signer = ccc.useSigner();
  const {register} = usePendingTransactions();
  const cache = useQueryClient();
  const [step, setStep] = useState<Step>({kind:"initial"});
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState<SigningStage>();
  const [retry, setRetry] = useState(0);
  const session = useRef(0);
  const processing = useRef(false);

  function restart() {setRetry(n => n + 1);}

  // Keep the proof in memory through a transient co-signing failure. Expiry
  // invalidates only the Telegram login, never a saved wallet signature.
  useEffect(() => {
    if (busy || step.kind !== "review" || !step.proof) return;
    const timer = window.setTimeout(() => {
      if (processing.current) return;
      setStep({kind:"retry"});
      setError("The login expired. Log in again with the same Telegram account.");
    }, Math.max(0, step.proof.expiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [step, busy]);

  useEffect(() => {
    const id = ++session.current;
    const active = () => id === session.current;
    setStep({kind:"initial"}); setError(""); setMessage(""); setBusy(false); setStage(undefined);
    processing.current = false;
    async function restore() {
      if (!signer) throw Error("Reconnect your Testnet wallet.");
      let plan = readTelegramReceipt(actor);
      if (plan) {
        const result = await (await transactions()).restoreQaOnboarding(signer.client, plan);
        if (!active()) return;
        if (!unchanged(plan)) throw Error("Your receipt changed. Check its current status.");
        if (result && "submitted" in result) {
          updateReceipt(plan, result.submitted);
          plan = result.submitted;
        } else if (result) {
          setStep({kind:"conflict", plan, conflict:result.conflict});
          return;
        }
        if (plan.phase === "broadcast-attempted" || (!verified && plan.phase === "signed")) {
          setStep({kind:"review", plan});
          return;
        }
      }
      if (verified) {
        if (plan) throw Error("This wallet is already linked. Check your saved transaction before continuing.");
        setStep({kind:"confirmed"});
        return;
      }
      // Preload the challenge here so that opening the popup remains in the
      // user's click handler, even after a refresh with a saved signature.
      const login = await beginTelegramLogin(actor);
      if (active()) setStep({kind:"login", login, plan});
    }
    void restore().catch(reason => {
      if (active()) {setStep({kind:"retry"}); setError(feedback(reason));}
    });
    return () => {session.current++;};
  }, [signer, actor, verified, retry]);

  async function perform(task: (active: () => boolean) => Promise<void>) {
    if (processing.current || !signer) return;
    const id = session.current;
    const active = () => session.current === id;
    processing.current = true;
    setBusy(true); setError(""); setMessage("");
    try {await task(active);}
    catch (reason) {if (active()) {setMessage(""); setError(feedback(reason));}}
    finally {if (active()) {processing.current = false; setBusy(false);}}
  }

  function login() {
    if (step.kind !== "login" || !signer || verified) return;
    void perform(async active => {
      try {
        if (step.login.expiresAt <= Date.now()) throw Error("This login expired. Retry to start a new login.");
        setMessage("Complete the login in Telegram.");
        const proof = await openTelegramLogin(actor, step.login);
        if (!active()) return;
        if (step.plan && proof.chatTag !== step.plan.telegramTag)
          throw Error("Log in with the same Telegram account you used for your saved transaction.");
        setMessage("Preparing the verification transaction…");
        const plan = step.plan ?? await (await transactions()).prepareQaTelegramBinding(signer, proof.chatTag, active);
        if (!active()) return;
        if (plan.lockHash !== actor || plan.telegramTag !== proof.chatTag || !unchanged(plan))
          throw Error("The wallet or verification changed. Check the saved transaction.");
        setMessage("");
        setStep({kind:"review", plan, proof});
      } catch (reason) {
        if (active()) setStep({kind:"retry"});
        throw reason;
      }
    });
  }

  function advance() {
    if (!signer || (step.kind !== "review" && step.kind !== "conflict")) return;
    const reviewed = step;
    void perform(async active => {
      if (reviewed.kind === "review") {
        setStage(reviewed.plan.phase === "preview" ? "preparing" :
          reviewed.plan.phase === "broadcast-attempted" ? "confirming" : "submitting");
      }
      const api = await transactions();
      await exclusive(reviewed.plan, async () => {
        if (!active()) return;
        let current = reviewed.plan;
        const guard = () => active() && unchanged(current);
        if (reviewed.kind === "conflict") {
          const result = await api.restoreQaOnboarding(signer.client, current);
          if (!guard() || !result || !("conflict" in result) || result.conflict !== reviewed.conflict)
            throw Error("The transaction status changed. Reload to check your receipt.");
          archiveReceipt(current, result.conflict);
          restart();
          return;
        }
        if (current.phase === "broadcast-attempted") {
          const result = await api.confirmQaOnboarding(signer.client, current);
          if (!active()) return;
          if (result.status === "rejected") throw Error(result.message);
          if (result.status !== "confirmed") {setMessage(result.message); return;}
          updateReceipt(current, null);
          register(current.transactionHash, {label:transactionTitle});
          setStep({kind:"confirmed"});
          void cache.invalidateQueries({queryKey:["revamp-profile"]});
          void cache.invalidateQueries({queryKey:["revamp-public-tipping"]});
          await onConfirmed();
          return;
        }
        if (verified) throw Error("This Testnet wallet already has a linked Telegram account.");
        const {proof} = reviewed;
        function save(next: Plan) {
          // A wallet may resolve after a tab change or disconnect. Keep its
          // signature with the original wallet, but never continue the flow.
          updateReceipt(current, next);
          current = next;
          if (active()) setStep({kind:"review", plan:next,
            proof:next.phase === "owner-signed" ? proof : undefined});
        }
        if (current.phase !== "signed") {
          if (!proof || proof.expiresAt <= Date.now()) {
            setStep({kind:"retry"});
            throw Error("The login expired. Log in again with the same Telegram account.");
          }
          if (current.phase === "preview") {
            setMessage("Checking the transaction before opening your wallet…");
            save(await api.signQaOnboarding(signer, current, () => guard() && proof.expiresAt > Date.now(), () => {
              if (active()) {
                setStage("wallet");
                setMessage("Confirm the link in your wallet.");
              }
            }));
            if (!active()) return;
          }
          setStage("submitting");
          setMessage("Your signature is saved. The QA service is verifying the link.");
          if (proof.expiresAt <= Date.now()) {
            setStep({kind:"retry"});
            throw Error("Your signature is saved. Log in again with the same Telegram account.");
          }
          save(await api.cosignQaTelegramBinding(signer, current, proof.proof, guard));
          if (!active()) return;
        }
        setMessage("Checking and submitting the signed transaction to CKB Testnet…");
        await api.submitQaOnboarding(signer, current, guard, save);
        register(current.transactionHash, {label:transactionTitle});
        if (active()) {
          setStage("confirming");
          setMessage("Waiting for six confirmations. No further signature is needed.");
        }
      });
    });
  }

  const {plan} = step;
  const submitted = plan?.phase === "broadcast-attempted";
  const poll = useEffectEvent(() => {
    if (submitted && !document.hidden && !processing.current) advance();
  });
  useEffect(() => {
    if (!submitted || busy || error) return;
    const timer = window.setInterval(poll, 10_000);
    return () => window.clearInterval(timer);
  }, [submitted, busy, error]);

  const confirmed = step.kind === "confirmed";
  const conflict = step.kind === "conflict";
  const description = confirmed ? "Your Telegram account is linked to this wallet." :
    conflict ? "Another confirmed transaction spent a required input. Archive this receipt before starting over." :
    submitted ? "Waiting for six confirmations. No further signature is needed." :
    step.kind === "login" && plan ? "Sign in to the same Telegram account to continue. Your wallet signature is saved." :
    plan?.phase === "preview" ? "Review this link. Your wallet address and a verification tag will be public on Testnet." :
    plan ? "Your signature is saved. You can continue without signing again." : signIn;
  const label = conflict ? "Archive receipt" : submitted ? "Check confirmation" :
    plan?.phase === "preview" ? "Continue to wallet" :
    plan?.phase === "owner-signed" && error ? "Retry verification" : "Continue submission";

  // Telegram login itself isn't a transaction. Keep proof, tag, errors and
  // recovery controls in this view. Only the CKB action goes to Transactions.
  const progress = step.kind === "review" && stage && (busy || step.plan.phase !== "preview") &&
    <SigningProgress title={transactionTitle} stage={submitted && !busy ? "confirming" : stage}
      steps={["Check verification transaction", "Sign in your wallet", "Verify and submit to CKB", "Confirm on CKB"]}
      txHash={step.plan.phase !== "preview" ? step.plan.transactionHash : undefined} hasReceipt
      paused={!busy && (!submitted || !!error)}
      detail={error ? "Check the saved receipt on the verification page." :
        step.plan.phase === "owner-signed" ? "Waiting for QA verification. No further wallet signature is needed." :
        !busy && step.plan.phase === "signed" ? "Signature saved. Continue from the verification page." : undefined}/>;
  return <>{progress}<IdentityView
    message={<p>{message || description}</p>}
    tag={confirmed && <RevampTag pill tone="green">Verified</RevampTag>}
    actions={confirmed ? <RevampButton asChild><Link prefetch={false} href="/revamp/profile">My profile</Link></RevampButton> :
      step.kind === "retry" ? <RevampButton onClick={restart} loading={busy}>Retry</RevampButton> :
      step.kind === "login" || step.kind === "initial" ?
        <RevampButton onClick={login} disabled={step.kind === "initial"} loading={busy}>Log in with Telegram</RevampButton> :
        <RevampButton onClick={advance} loading={busy}>{label}</RevampButton>}
    alert={<>
      {plan && <div className={styles.review}>
        <dl>
          <dt>Testnet wallet</dt><dd>{plan.address}</dd>
          <dt>New storage</dt><dd>{amount(plan.storageShannons)}</dd>
          <dt>Network fee</dt><dd>{amount(plan.feeShannons)}</dd>
          {plan.phase !== "preview" && <><dt>Transaction</dt><dd>{plan.transactionHash}</dd></>}
          {step.kind === "conflict" && <><dt>Conflicting transaction</dt><dd>{step.conflict}</dd></>}
        </dl>
        {plan.phase === "preview" && <RevampButton onClick={restart} variant="secondary" disabled={busy}>Cancel</RevampButton>}
        {error && step.kind === "review" && plan.phase !== "preview" && !submitted &&
          <RevampButton onClick={restart} variant="secondary" disabled={busy}>
            {plan.phase === "owner-signed" ? "Log in again" : "Check receipt"}
          </RevampButton>}
      </div>}
      {error && <p className={styles.error} role="alert">{error}</p>}
    </>}
  /></>;
}
