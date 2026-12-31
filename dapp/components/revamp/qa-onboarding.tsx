"use client";

import {useEffect, useEffectEvent, useRef, useState} from "react";
import {useQueryClient} from "@tanstack/react-query";
import {walletProfileIdentityKey} from "@/lib/revamp/wallet-profile-cache";
import {ccc} from "@ckb-ccc/connector-react";
import {getLatestDisplayName} from "@/lib/profile/profile-data";
import {avatarUrl, isPhoto} from "@/lib/profile/avatar";
import {qaNameEnabled} from "@/lib/revamp/qa-profile-name-scope";
import {makeProfileReadScope, readProfileIdentity, withProfileDeadline, type ProfileIdentity} from "@/lib/revamp/profile-model";
import {QA_ACHIEVEMENTS_OWNER, QA_ACHIEVEMENTS_PROTOCOL} from "@/lib/revamp/qa-achievements-pins";
import {archiveConflictedReceipt, exclusiveProfile, savedOnboarding, saveReceipt, unchanged} from "@/lib/revamp/onboarding-receipts";
import type {QaOnboardingPlan as Plan} from "@/lib/revamp/qa-onboarding-transactions";
import {OnboardingDialog, type OnboardingDraft} from "./onboarding-dialog";
import {SigningProgress, type SigningStage} from "./signing-progress";
import {ProfileAvatar} from "./profile-avatar";
import {RevampButton} from "./ui";
import styles from "./onboarding.module.css";

const transactions = () => import("@/lib/revamp/qa-onboarding-transactions");
const handoff = "ckboost:qa-profile-handoff";
const dismissal = (actor: string) => "ckboost:onboarding-dismissed:" + QA_ACHIEVEMENTS_PROTOCOL + ":" + actor;
const amount = (shannons: string) => ccc.fixedPointToString(BigInt(shannons)) + " tCKB";
const walletError = "The wallet changed. Open My profile with the original account.";
async function checkQaPhoto(avatar: string, upload?: Uint8Array) {
  // Next compiles this loopback route on the first request. Give the cold
  // build time to finish, without retrying a wallet call or broadcast.
  const signal = AbortSignal.timeout(process.env.NODE_ENV === "development" ? 45_000 : 12_000);
  const response = await fetch(avatarUrl(avatar), {
    ...(upload ? {method:"PUT", body:new Uint8Array(upload), headers:{"Content-Type":"image/jpeg"}} : {}),
    mode:"same-origin", redirect:"error", cache:"no-store", signal,
  }).catch(reason => {
    if (signal.aborted || reason?.name === "TimeoutError")
      throw new Error("The QA photo check timed out. No signature was requested in this step. Your review is still here.");
    throw new Error("Could not reach the local QA photo service. Check the connection and try again.");
  });
  if (!response.ok) throw new Error("The cropped photo could not be verified on this QA server.");
}

function feedback(error: unknown) {
  if (error instanceof Error && error.name === "QuotaExceededError")
    return "Not enough space to save a receipt. Free some browser storage before continuing.";
  if ((error as {code?:number})?.code === 4001 || (error instanceof Error && /user rejected|denied/i.test(error.message)))
    return "You cancelled the wallet request. Your changes are still here.";
  return error instanceof Error ? error.message : "Could not verify this profile. Please try again.";
}

// The automatic prompt belongs to the connected homepage. My profile can
// always reopen it, including after a dismissal or a switch to the co-signer.
export function HomeOnboarding({actor, protocol}: {actor: string; protocol: ccc.Cell}) {
  const signer = ccc.useSigner();
  const cache = useQueryClient();
  const [identity, setIdentity] = useState<ProfileIdentity>();
  useEffect(() => {
    if (!signer || !qaNameEnabled(location.host) || protocol.cellOutput.type?.hash() !== QA_ACHIEVEMENTS_PROTOCOL) return;
    const controller = new AbortController();
    const {signal} = controller;
    void withProfileDeadline(async active => {
      const address = await signer.getRecommendedAddressObj();
      if (address.script.hash() !== actor || signer.client.addressPrefix !== "ckt") return;
      const scope = makeProfileReadScope(signer.client, protocol, address, "testnet");
      const data = await readProfileIdentity(scope, active);
      if (active.aborted || data.lockHash !== actor) return;
      // Always check onboarding against the chain. Let the menu and My profile
      // reuse this successful read only after resolving their own wallet.
      cache.setQueryData(walletProfileIdentityKey(signer, signer.client, protocol, actor), data);
      setIdentity(data);
    }, signal).catch(() => { /* Keep campaign discovery usable. My profile has retry UI. */ });
    return () => controller.abort();
  }, [signer, actor, protocol, cache]);
  return identity && identity.lockHash === actor ? <QaOnboarding identity={identity} home /> : null;
}

export function QaOnboarding({identity, home, editing, dismiss, avatarOnly}: {
  avatarOnly?: boolean;
  identity: ProfileIdentity; home?: boolean; editing?: boolean; dismiss?: () => void;
}) {
  const signer = ccc.useSigner();
  const cache = useQueryClient();
  const actor = identity.lockHash;
  const [open, setOpen] = useState(false);
  const [plan, setPlan] = useState<Plan>();
  const [photo, setPhoto] = useState<Uint8Array>();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState<{actor:string; own:boolean; txHash:string}>();
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState<SigningStage>("preparing");
  const [blocked, setBlocked] = useState(false);
  const [checking, setChecking] = useState(false);
  const [conflict, setConflict] = useState<{conflict: string; role: string}>();
  const [recoveredDraft, setRecoveredDraft] = useState<OnboardingDraft>();
  const [retry, setRetry] = useState(0);
  const session = useRef(0);
  const processing = useRef(false);
  const name = getLatestDisplayName(identity.user?.profile_data) ?? "";
  const missing = !name || !identity.avatar;
  const automatic = process.env.NEXT_PUBLIC_QA_PROFILE_AUTO === "1";
  const manualAdmin = !automatic && actor === QA_ACHIEVEMENTS_OWNER;
  const prompted = useRef(false);

  useEffect(() => {
    if (!manualAdmin) return;
    // A wallet may switch before its previous signature resolves. Only
    // refresh the handoff when it cannot replace an active review.
    function findHandoff() {
      if (!processing.current && (!open || !plan && !editing)) setRetry(n => n + 1);
    }
    window.addEventListener(handoff, findHandoff);
    return () => window.removeEventListener(handoff, findHandoff);
  }, [manualAdmin, open, plan, editing]);

  useEffect(() => {
    if (!signer || !qaNameEnabled(location.host)) return;
    const id = ++session.current;
    if (!editing && prompted.current && !retry) return;
    const restore = async () => {
      try {
        let saved = savedOnboarding(actor, localStorage);
        if (!saved && !editing && (!home || !missing || sessionStorage.getItem(dismissal(actor)))) return;
        let provenConflict;
        if (saved) {
          setChecking(true); setOpen(true);
          const result = await (await transactions()).restoreQaOnboarding(signer.client, saved);
          if (session.current !== id) return;
          if (!unchanged(saved, localStorage)) throw new Error("Another tab updated this receipt. Check its current status.");
          if (result && "submitted" in result) {
            saveReceipt(saved, result.submitted, localStorage);
            saved = result.submitted;
          } else if (result) provenConflict = result;
        }
        if (id !== session.current) return;
        setBlocked(false); setError(""); setConflict(provenConflict); setPlan(saved); setOpen(true);
        // Keep local handoff instructions out of the hosted bundle entirely.
        setMessage(process.env.NEXT_PUBLIC_QA_PROFILE_AUTO !== "1" && retry && !provenConflict && saved?.phase === "owner-signed" && actor === saved.lockHash
          ? "Waiting for the QA administrator to co-sign and submit. No new member signature is needed." : "");
      } catch (reason) {
        if (id !== session.current) return;
        setError(feedback(reason)); setBlocked(true); setOpen(true);
      } finally {
        if (id === session.current) setChecking(false);
      }
    };
    void restore();
    return () => {session.current = id + 1;};
  }, [signer, actor, home, editing, missing, retry]);

  useEffect(() => {
    if (!success) return;
    const timer = setTimeout(() => setSuccess(undefined), 4500);
    return () => clearTimeout(timer);
  }, [success]);

  function close() {
    prompted.current = true;
    if (home) {
      try {sessionStorage.setItem(dismissal(actor), "1");} catch { /* Optional preference */ }
    }
    setOpen(false); setPhoto(undefined); setPlan(undefined); setConflict(undefined); setRecoveredDraft(undefined);
    setError(""); setMessage("");
    setRetry(0); dismiss?.();
    if (document.activeElement === document.body || document.activeElement?.closest("[data-signing-progress]"))
      document.getElementById("revamp-main")?.focus({preventScroll:true});
  }

  async function perform(task: (active: () => boolean) => Promise<void>) {
    if (processing.current || !signer) return;
    const id = session.current;
    const active = () => id === session.current;
    processing.current = true;
    setBusy(true); setError(""); setMessage("");
    try {await task(active);}
    catch (reason) {if (active()) {setMessage(""); setError(feedback(reason));}}
    finally {processing.current = false; setBusy(false);}
  }
  function review(draft: OnboardingDraft) {
    if (!signer || plan || blocked) return;
    setStage("preparing");
    void perform(async active => {
      const pending = savedOnboarding(actor, localStorage);
      if (pending) throw new Error("A transaction was saved in another tab. Reopen My profile to review it.");
      const next = await (await transactions()).prepareQaOnboarding(signer, draft.name, draft.avatar, active);
      if (!active() || next.lockHash !== actor || next.address !== identity.address) throw new Error(walletError);
      setPhoto(draft.photo);
      setPlan(next);
    });
  }
  function advance() {
    if (!signer || !plan || conflict) return;
    setStage(plan.phase === "broadcast-attempted" ? "confirming" :
      plan.phase === "signed" || automatic && plan.phase === "owner-signed" ? "submitting" : "preparing");
    void perform(async active => {
      const api = await transactions();
      await exclusiveProfile(plan, async () => {
        if (!active()) return;
        let current = plan;
        if (automatic && current.lockHash !== actor) throw new Error(walletError);
        if (current.phase === "broadcast-attempted") {
          const result = await api.confirmQaOnboarding(signer.client, current);
          if (!active()) return;
          if (result.status !== "confirmed") {
            if (result.status === "rejected") setError(result.message);
            else setMessage(result.message);
            return;
          }
          saveReceipt(current, null, localStorage);
          close();
          setSuccess({actor, own:current.lockHash === actor, txHash:current.transactionHash});
          void cache.invalidateQueries({queryKey:["revamp-profile"]});
          // Public pages cache names and avatars independently. A co-signer
          // confirms the member's identity, not their own. Keep claim ledgers intact.
          void cache.invalidateQueries({predicate: ({queryKey: [root, networkOrSession, protocol, subject, part, section]}) => {
            if (protocol !== QA_ACHIEVEMENTS_PROTOCOL) return false;
            if (root === "revamp-admin-users") return part === "records";
            if (networkOrSession !== "testnet") return false;
            return (root === "public-contributor" && subject === current.lockHash && section === "identity") ||
              (root === "revamp-public-tipping" && part === "people") ||
              (root === "revamp-public-leaderboard" && (section === "history" || section === "mints"));
          }});
          return;
        }
        const guard = () => active() && unchanged(current, localStorage);
        if (isPhoto(current.avatar)) {
          const upload = current.phase === "preview" ? photo : undefined;
          setMessage(upload ? "Saving the cropped photo to the local QA server…" : "Checking the photo on the local QA server…");
          try {await checkQaPhoto(current.avatar, upload);}
          finally {if (active()) setMessage("");}
          if (!active()) return;
          if (!guard()) throw new Error("The saved profile changed. Reopen My profile before continuing.");
        }
        if (current.phase === "preview" || (!automatic && current.phase === "owner-signed")) {
          const signed = await api.signQaOnboarding(signer, current, guard, () => {
            if (active()) setStage("wallet");
          });
          saveReceipt(current, signed, localStorage);
          if (!automatic && signed.phase === "owner-signed") window.dispatchEvent(new Event(handoff));
          current = signed;
          if (!active()) return;
          setPlan(signed);
        }
        setStage("submitting");
        if (current.phase === "owner-signed") {
          if (!automatic) return;
          // A fresh user signature and an explicit retry share this path.
          // Restoring a saved receipt only verifies it, never posts it.
          setMessage("The service is co-signing your profile. No further signature needed.");
          try {
            const signed = await api.cosignQaOnboarding(signer, current, guard);
            saveReceipt(current, signed, localStorage);
            current = signed;
            if (!active()) return;
            setPlan(signed);
          } finally {
            if (active()) setMessage("");
          }
        }
        setMessage("Verifying the signed transaction before sending it to CKB…");
        await api.submitQaOnboarding(signer, current, guard, attempt => {
          saveReceipt(current, attempt, localStorage);
          if (active()) {setPlan(attempt); setMessage("Sending the signed transaction to CKB…");}
        });
        if (active()) setMessage("Submitted. Waiting for six confirmations.");
      });
    });
  }

  function archive() {
    if (!signer || !plan || !conflict) return;
    void perform(async active => {
      await exclusiveProfile(plan, async () => {
        const status = await (await transactions()).restoreQaOnboarding(signer.client, plan);
        const wallet = await signer.getRecommendedAddressObj();
        if (!active() || wallet.script.hash() !== actor) throw new Error(walletError);
        if (!status || !("conflict" in status) || status.conflict !== conflict.conflict)
          throw new Error("The transaction status changed. Reopen My profile before continuing.");
        archiveConflictedReceipt(plan, status.conflict, localStorage);
        void cache.invalidateQueries({queryKey:["revamp-profile"]});
        if (actor !== plan.lockHash) {close(); return;}
        setRecoveredDraft({name:plan.name, avatar:plan.avatar});
        setPlan(undefined); setConflict(undefined); setPhoto(undefined);
        // Return to the draft. Preparing and signing a replacement both
        // require explicit user actions.
      });
    });
  }

  const check = plan?.phase === "broadcast-attempted";
  // Only an already recorded broadcast is eligible for polling. Reading
  // status must never advance a saved signature to the next write phase.
  const refresh = useEffectEvent(() => {
    if (plan?.phase === "broadcast-attempted" && !processing.current && !document.hidden) advance();
  });
  useEffect(() => {
    if (!open || !check || checking || busy || blocked || conflict || error || !signer) return;
    const timer = window.setInterval(refresh, 10_000);
    return () => window.clearInterval(timer);
  }, [open, check, checking, busy, blocked, conflict, error, signer, actor]);

  if (!open || !signer) {
    return success?.actor === actor && signer ? <SigningProgress title="Public profile" stage="confirmed" txHash={success.txHash}
      detail={success.own ? "Your display name and avatar have been saved." : "The member’s profile update has been confirmed."}
      onClose={() => setSuccess(undefined)} /> : null;
  }
  const waiting = !automatic && plan?.requiresAdmin && plan.phase !== "preview" && !check && !manualAdmin;
  const own = plan?.lockHash === actor;
  const preview = plan?.phase === "preview";
  const walletNext = preview || (manualAdmin && plan?.phase === "owner-signed");
  // The plan is ready before the final account/fee checks. Keep step one
  // complete, but only prompt the user when the wallet actually takes over.
  const validating = walletNext && busy && stage === "preparing";
  function progressStage(): SigningStage {
    if (checking || blocked || conflict) return "preparing";
    if (validating) return "wallet";
    if (busy) return stage;
    if (check) return "confirming";
    if (walletNext) return error ? stage : "wallet";
    return "submitting";
  }
  function progressDetail() {
    if (checking) return "Checking your saved receipt on Testnet…";
    if (blocked || conflict) return "Check your saved transaction before continuing.";
    if (error) {
      if (check) return "Check this transaction before trying again. Do not sign again.";
      return plan && !walletNext ? "Your signature is saved." : "Profile update stopped.";
    }
    if (message) return message;
    if (busy) {
      if (stage === "preparing") return "Checking your wallet and Testnet profile…";
      if (stage === "confirming") return "Checking confirmations on CKB…";
      return;
    }
    if (walletNext) return "Review the public profile and network fee before signing.";
    if (waiting) return "Waiting for a second signature.";
    if (!check) return "Your signature is saved. Resume when ready.";
  }
  const action = check ? "Check confirmation" : plan?.phase === "signed" ? "Submit signed profile"
    : automatic && plan?.phase === "owner-signed" ? "Verify and submit"
    : !automatic && plan?.phase === "preview" && plan.requiresAdmin ? "Sign profile" : "Sign and submit";
  const content = checking ? null : blocked ? <>
    <RevampButton onClick={() => setRetry(n => n + 1)}>Retry verification</RevampButton>
  </> : plan && conflict ? <>
    <div className={styles.review}>
      <p>Another confirmed Testnet transaction used the {conflict.role}. This receipt can no longer be submitted.</p>
      <p>{own ? "Archive it in this browser to review a new transaction with your saved name and avatar."
        : "Archive this copy and ask the member for a new receipt."}</p>
      <p>Profile receipt</p><code dir="ltr">{plan.transactionHash}</code>
      <p>Conflicting transaction</p><code>{conflict.conflict}</code>
    </div>
    <div className={styles.actions}>
      <RevampButton variant="secondary" disabled={busy} onClick={close}>Close</RevampButton>
      <RevampButton loading={busy} onClick={archive}>{own ? "Archive and edit" : "Archive receipt"}</RevampButton>
    </div>
  </> : plan && (!busy || check && stage === "confirming") ? <>
    {!check && <div className={styles.review}>
      <div className={styles.row}>
        <span className={styles.picture}><ProfileAvatar value={plan.avatar} fallback="?"
          preview={photo && isPhoto(plan.avatar) ? "data:image/jpeg;base64," + btoa(Array.from(photo, x => String.fromCharCode(x)).join("")) : undefined}/></span>
        <strong>{plan.name}</strong>
      </div>
      <code>{plan.address}</code>
      <p>{plan.mode === "create" ? "Create profile" : "Update profile"} · {amount(plan.storageShannons)} additional storage · {amount(plan.feeShannons)} network fee</p>
      {isPhoto(plan.avatar) && <p>{plan.phase === "preview" && photo
        ? "The local QA server saves the cropped photo before the wallet opens, even if you cancel."
        : "The cropped photo is stored on this local QA server."} Only its fingerprint and the display name go on Testnet.</p>}
      {automatic && plan.phase === "owner-signed" && !busy && <p>Your signature is saved. Continue without signing again.</p>}
      {process.env.NEXT_PUBLIC_QA_PROFILE_AUTO !== "1" && plan.requiresAdmin && <p>{waiting ? "Your signature is saved. Switch to QA Account 1 in this browser to review and co-sign." :
        own ? "QA Account 1 must co-sign after you sign." :
        "You are reviewing another member’s profile. The member pays storage and fees. The full administrator input of " + amount(plan.adminRefundShannons) + " is returned."}</p>}
      {preview && <details><summary>Transaction ID</summary><code dir="ltr">{plan.transactionHash}</code></details>}
    </div>}
    <div className={styles.actions}>
      {preview && <RevampButton variant="secondary"
        onClick={() => {setPlan(undefined); setError(""); setMessage("");}}>Back</RevampButton>}
      {waiting ? <RevampButton disabled={busy} onClick={() => setRetry(n => n + 1)}>Check status</RevampButton>
        : <RevampButton loading={busy} onClick={advance}>{action}</RevampButton>}
    </div>
  </> : null;
  const progress = (plan || checking || busy || blocked) && <SigningProgress
    title={!plan ? "Public profile" : plan.mode === "create" ? "Create profile" : "Update profile"}
    steps={["Prepare public profile", "Sign in your wallet",
      plan?.requiresAdmin ? "Co-sign and submit to CKB" : "Submit transaction to CKB", "Confirm on CKB"]}
    stage={progressStage()} detail={progressDetail()} paused={validating || (!busy && !checking && !check)}
    error={checking ? undefined : error} txHash={!preview && !conflict && !checking ? plan?.transactionHash : undefined}
    onClose={busy || checking || conflict ? undefined : close}>
    {content}
  </SigningProgress>;
  return <OnboardingDialog key={recoveredDraft ? "recovered" : "initial"} avatarOnly={avatarOnly && !recoveredDraft}
    initial={{name, avatar:identity.avatar ?? ""}} draft={recoveredDraft} busy={busy} error={error}
    onReview={review} progress={progress} onClose={close} />;
}
