"use client";

import { useEffect, useRef, useState } from "react";
import { ccc } from "@ckb-ccc/connector-react";
import { QA_ACHIEVEMENTS_OWNER } from "@/lib/revamp/qa-achievements-model";
import { isLocalQa, MEMBER_LOCK, readTelegramProof, type TelegramProof } from "@/lib/revamp/qa-telegram";
import {
  prepareQaTelegram, signQaTelegramAdmin, signQaTelegramMember, submitQaTelegram,
  confirmQaTelegram, readQaTelegramReceipt, type QaTelegramPrepared, type QaTelegramReceipt,
} from "@/lib/revamp/qa-telegram-transactions";
import { RevampButton } from "./ui";
import styles from "./testnet-admin-upgrade.module.css";

type Guard = () => boolean;

export function QaTelegramPage() {
  const signer = ccc.useSigner();
  const {client, open} = ccc.useCcc();
  const [wallet, setWallet] = useState<string | null>(null);
  const [proof, setProof] = useState<TelegramProof | null>(null);
  const [preview, setPreview] = useState<QaTelegramPrepared | null>(null);
  const [receipt, setReceipt] = useState<QaTelegramReceipt | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [confirmation, setConfirmation] = useState<Awaited<ReturnType<typeof confirmQaTelegram>> | null>(null);
  const current = useRef({signer, client});
  const mounted = useRef(false);
  const running = useRef(false);
  if (current.current.signer !== signer || current.current.client !== client) current.current = {signer,client};

  function restore() {
    try {
      if (!isLocalQa()) throw new Error("Open this page on localhost port 9004.");
      setReceipt(readQaTelegramReceipt());
      setReady(true);
    } catch (e) {
      setReady(false);
      setError(e instanceof Error ? e.message : "The saved verification could not be read.");
    }
  }
  useEffect(() => {
    mounted.current = true;
    let active = true;
    setWallet(null);
    setPreview(null);
    setError("");
    restore();
    signer?.getRecommendedAddressObj().then(a => {
      if (active) setWallet(a.script.hash());
    }).catch(() => { if (active) setError("Reconnect your Testnet wallet."); });
    return () => { active = false; mounted.current = false; };
  }, [signer,client]);

  async function run(label:string, action:(guard:Guard)=>Promise<void>) {
    if (!ready || running.current) return;
    running.current = true;
    setBusy(label);
    setError("");
    const session = current.current;
    const guard = () => mounted.current && current.current === session;
    try {
      await action(guard);
    } catch (e) {
      if (guard()) setError(e instanceof Error ? e.message : "Verification stopped. Keep any saved receipt.");
    } finally {
      running.current = false;
      if (mounted.current) {
        setBusy("");
        restore();
      }
    }
  }
  async function recheck(guard: Guard) {
    try {
      const fresh = await readTelegramProof();
      if (!proof || fresh.chatTag !== proof.chatTag || fresh.expiresAt !== proof.expiresAt) {
        throw new Error("The verification changed. Check Telegram again before reviewing.");
      }
      return fresh;
    } catch (e) {
      if (guard()) {
        setPreview(null);
        setProof(null);
      }
      throw e;
    }
  }
  const plan = receipt ?? preview;
  const admin = wallet === QA_ACHIEVEMENTS_OWNER;
  const member = wallet === MEMBER_LOCK;
  const confirmed = confirmation?.status === "confirmed";
  const waiting = receipt?.phase === "broadcast-attempted";
  const needAdmin = !receipt && !!proof;
  const needMember = !!receipt && !waiting && !confirmed;
  const disabled = !ready || !!busy;
  return <main className={styles.workspace} id="revamp-main">
    <p className={styles.eyebrow}>INDEPENDENT QA · CKB TESTNET</p>
    <h1>Verify Telegram for QA Contributor</h1>
    <p>This test links Account 2 (gp89) to a private Telegram challenge. Only a random verification marker goes on the public Testnet. Your Telegram ID and messages stay off chain.</p>
    <section className={styles.card}>
      <h2>{confirmed ? "Verification confirmed" : waiting ? "Check confirmation" :
        receipt?.phase === "contributor-signed" ? "Submit saved transaction" :
        needMember ? "3. Contributor approval" : needAdmin ? "2. Administrator approval" : "1. Verify in Telegram"}</h2>
      {!receipt && !proof && <>
        <p>Run the local QA Telegram helper. Open the private link it prints, press Start and keep the terminal open.</p>
        <RevampButton disabled={disabled} onClick={() => void run("Checking Telegram…", async guard => {
          const value = await readTelegramProof();
          if (guard()) setProof(value);
        })}>Check Telegram verification</RevampButton>
      </>}
      {(needAdmin || needMember) && <>
        <p>Connected wallet · {admin ? "Account 1 (2rlz)" : member ? "Account 2 (gp89)" : signer ? "Other wallet" : "Disconnected"}</p>
        {!signer && <RevampButton disabled={disabled} onClick={()=>void open()}>Connect wallet</RevampButton>}
        {needAdmin && !admin && <p className={styles.notice}>Telegram check passed. Switch to Account 1 (2rlz) to review the update.</p>}
        {needMember && !member && <p className={styles.notice}>Switch to Account 2 (gp89) to continue with the same transaction.</p>}
      </>}
      {needAdmin && admin && !preview && <>
        <p>Review the profile update before signing. Account 1 authorizes it and receives its entire input back.</p>
        <RevampButton disabled={disabled} onClick={()=>void run("Checking the QA profile…",async guard=>{
          const verified = await recheck(guard);
          if (!guard() || !signer) return;
          const result = await prepareQaTelegram(signer, verified.chatTag, guard);
          if (guard()) setPreview(result);
        })}>Review profile update</RevampButton>
      </>}
      {plan && !confirmed && <div className={styles.notice}>
        <p>Account 2 (gp89) pays a network fee of <strong>{ccc.fixedPointToString(BigInt(plan.feeShannons))} tCKB</strong>. All existing profile fields except the verification marker stay unchanged.</p>
        <p>Transaction <code>{plan.transactionHash}</code></p>
      </div>}
      {needAdmin && preview && admin && <>
        <p>Your signature will be saved here for Account 2 to review.</p>
        <RevampButton disabled={disabled} onClick={()=>void run("Checking the proof and requesting Account 1 approval…",async guard=>{
          const verified = await recheck(guard);
          const valid = () => guard() && Date.now() < verified.expiresAt;
          if (valid() && signer && preview.chatTag === verified.chatTag) await signQaTelegramAdmin(signer,preview,valid);
        })}>Sign admin approval</RevampButton>
        <RevampButton variant="secondary" disabled={disabled} onClick={()=>setPreview(null)}>Back</RevampButton>
      </>}
      {receipt?.phase === "admin-signed" && member && <>
        <p>Account 1 signed. Confirm this change to your QA profile. Submission is a separate step.</p>
        <RevampButton disabled={disabled} onClick={()=>void run("Checking the admin signature and requesting Account 2 approval…",async guard=>{
          if (signer) await signQaTelegramMember(signer,receipt,guard);
        })}>Sign profile update</RevampButton>
      </>}
      {receipt?.phase === "contributor-signed" && member && !confirmed && <>
        <p>Both signatures are saved. Submit this update once to CKB Testnet.</p>
        <RevampButton disabled={disabled} onClick={()=>void run("Submitting the saved transaction…",async guard=>{
          if (signer) await submitQaTelegram(signer,receipt,guard);
        })}>Submit signed update</RevampButton>
      </>}
      {receipt && waiting && !confirmed && <>
        <p>Submission recorded. Check the original transaction without signing again.</p>
        <RevampButton disabled={disabled} onClick={()=>void run("Checking confirmation…",async guard=>{
          const result = await confirmQaTelegram(client,receipt);
          if (guard()) setConfirmation(result);
        })}>Check confirmation</RevampButton>
      </>}
      {busy && <p role="status">{busy}</p>}
      {error && <p className={styles.error} role="alert">{error}</p>}
      {!busy && confirmation && <p role="status">{confirmation.message}</p>}
      {confirmed && <RevampButton asChild><a href="/revamp/tipping/new">Create a proposal</a></RevampButton>}
    </section>
  </main>;
}
