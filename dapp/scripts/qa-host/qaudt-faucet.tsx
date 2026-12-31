import {useEffect, useLayoutEffect, useRef, useState} from "react";
import {ccc} from "@ckb-ccc/connector-react";
import {useProtocol} from "@/lib/providers/protocol-provider";
import {usePendingTransactions} from "@/lib/providers/pending-transaction-provider";
import {claimWalletDeclined} from "@/lib/revamp/leaderboard-claim-key";
import {RevampSiteShell} from "@/components/revamp/site-shell";
import {FigmaIcon} from "@/components/revamp/figma-icon";
import {LaunchSteps} from "@/components/revamp/publication-steps";
import type {SigningStage} from "@/components/revamp/signing-progress";
import {RevampAlert, RevampButton, RevampTag} from "@/components/revamp/ui";
import {
  AMOUNT, GRANT_CKB, RECIPIENT_ADDRESS, faucetRole, prepareFaucet, readFaucet, submitFaucet,
  type FaucetReview, type FaucetStatus,
} from "./faucet-model";
import styles from "./qaudt-faucet.module.css";

type Session = {signer: ccc.Signer; role: ReturnType<typeof faucetRole>; signal: AbortSignal};

function Connected({session}: {session: Session}) {
  const {signer, role, signal} = session;
  const owner = role === "owner";
  const title = owner ? "Fund QAUDT faucet" : "Claim QAUDT";
  const protocol = useProtocol();
  const {register} = usePendingTransactions();
  const [status, setStatus] = useState<FaucetStatus>();
  const [review, setReview] = useState<FaucetReview>();
  const [stage, setStage] = useState<SigningStage>();
  const [error, setError] = useState("");
  const [reading, setReading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const active = useRef(false);
  const current = () => !signal.aborted;
  const pending = status?.state === "funding" || status?.state === "claiming";
  const canAct = status?.state === (owner ? "unfunded" : "ready");

  // Poll the chain only. Returning to a pending claim never opens a wallet.
  useEffect(() => {
    let stale = false;
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      if (stale || signal.aborted) return;
      setReading(true);
      try {
        const next = await readFaucet(signer.client);
        if (stale || signal.aborted) return;
        setStatus(next);
        if (next.state === "funding" || next.state === "claiming") {
          timer = setTimeout(check, 8000);
        }
      } catch (reason) {
        if (stale || signal.aborted) return;
        setError(reason instanceof Error ? reason.message : "Could not check the faucet. Try again.");
      } finally {
        if (!stale && !signal.aborted) setReading(false);
      }
    }
    void check();
    return () => { stale = true; clearTimeout(timer); };
  }, [signer, signal, refresh]);

  async function proceed() {
    if (!current() || active.current || reading || !canAct || error || !protocol.protocolCell) return;
    active.current = true;
    setStage("preparing");
    try {
      if (!review) {
        const result = await prepareFaucet(signer, protocol.protocolCell);
        if (result.action !== (owner ? "fund" : "claim")) {
          throw new Error("The wallet changed. Reconnect before reviewing this transaction.");
        }
        if (current()) setReview(result);
        return;
      }
      const hash = await submitFaucet(signer, protocol.protocolCell, review, current, phase => {
        if (current()) setStage(phase === "wallet" ? "wallet" : "submitting");
      });
      if (!current()) return;
      setReview(undefined);
      setStatus({state: owner ? "funding" : "claiming", hash});
      setRefresh(n => n + 1);
      register(hash, {label: title});
    } catch (reason) {
      if (!current()) return;
      setReview(undefined);
      setError(claimWalletDeclined(reason) ? "Signature canceled in your wallet." :
        reason instanceof Error ? reason.message : "Check the transaction status before trying again.");
    } finally {
      active.current = false;
      if (current()) setStage(undefined);
    }
  }

  const message = {
    unfunded: owner ? "Fund this one-time claim for the wallet below." : "Your claim is waiting for funding. Check back soon.",
    funding: "Confirming the faucet deposit…",
    ready: owner ? "Funded. The recipient can now claim the tokens." : "Your tokens are ready. You’ll need tCKB for the network fee.",
    claiming: "Confirming the claim…",
    claimed: owner ? "The recipient claimed these tokens." : "Claim complete. Your tokens are in your wallet.",
  };
  const waiting = status?.state === (owner ? "funding" : "claiming");
  const progress = stage === "preparing" ? 0 : stage === "wallet" ? 1 : stage === "submitting" ? 2 : 3;
  const checkAgain = () => {
    setReading(true);
    setError("");
    setReview(undefined);
    setRefresh(n => n + 1);
  };
  return <>
    <p role="status">{status ? message[status.state] : !error && "Checking claim status…"}
      {pending && status?.confirmations != null && ` ${status.confirmations} of 6 confirmations.`}
    </p>
    <dl className={styles.details}>
      <div><dt>Recipient</dt><dd><code>{RECIPIENT_ADDRESS}</code></dd></div>
      <div><dt>Included for token storage</dt><dd>{GRANT_CKB.toString()} tCKB</dd></div>
      {review && <div><dt>Network fee</dt><dd>{ccc.fixedPointToString(review.fee)} tCKB</dd></div>}
      {owner && review?.changeAmount != null && review.changeCapacity != null &&
        <div><dt>Change to your wallet</dt><dd>{review.changeAmount.toString()} QAUDT · {ccc.fixedPointToString(review.changeCapacity)} tCKB</dd></div>}
    </dl>
    {status?.hash && <a className={styles.link} href={`https://pudge.explorer.nervos.org/transaction/${status.hash}`}
      target="_blank" rel="noopener noreferrer">{status.state === "ready" || status.state === "funding" ? "View deposit" : "View claim"} on CKB Explorer ↗</a>}
    {error && <RevampAlert tone="error">{error}</RevampAlert>}
    {canAct && !error && !protocol.isLoading && (protocol.error || !protocol.protocolCell) ?
      <><RevampAlert tone="error">Could not load the QA configuration.</RevampAlert>
        <RevampButton onClick={() => {setReview(undefined); void protocol.refreshProtocolData();}}>Retry</RevampButton></> :
      canAct && !error && <div className={styles.actions}>
        {review && <RevampButton variant="secondary" disabled={!!stage} onClick={() => setReview(undefined)}>Back</RevampButton>}
        <RevampButton onClick={proceed} loading={!!stage || protocol.isLoading} disabled={reading || !protocol.protocolCell}>
          {review ? "Continue to wallet" : owner ? "Review deposit" : "Review claim"}
        </RevampButton>
      </div>}
    {(error || (status && !canAct && status.state !== "claimed")) &&
      <RevampButton variant="secondary" disabled={reading} onClick={checkAgain}>Check status</RevampButton>}
    {(stage || waiting) && <div className={styles.steps} aria-live="polite">
      <LaunchSteps count={progress} failed={false} unverified={!!error}
        steps={["Prepare transaction", "Sign in your wallet", "Submit to CKB", "Confirm on CKB"]}/>
    </div>}
  </>;
}

function Wallet() {
  const {open, client} = ccc.useCcc();
  const signer = ccc.useSigner();
  const [revision, setRevision] = useState(0);
  const [session, setSession] = useState<Session>();
  const [failed, setFailed] = useState(false);
  // Connectors can replace an account in place. Invalidate the submit guard
  // synchronously, including while a signature is still awaiting a response.
  useLayoutEffect(() => {
    setSession(undefined);
    setFailed(false);
    if (!signer) return;
    const controller = new AbortController();
    const {signal} = controller;
    const unsubscribe = signer.onReplaced?.(() => {
      controller.abort();
      setRevision(n => n + 1);
    });
    signer.getRecommendedAddressObj().then(address => {
      if (!signal.aborted) setSession({signer, role: faucetRole(address), signal});
    }).catch(() => { if (!signal.aborted) setFailed(true); });
    return () => { controller.abort(); unsubscribe?.(); };
  }, [signer, client, revision]);

  if (!signer) return <>
    <p>Connect your invited testnet wallet to check your claim.</p>
    <RevampButton onClick={() => open()}><FigmaIcon name="wallet" size={18}/>Connect wallet</RevampButton>
  </>;
  if (failed) return <>
    <RevampAlert tone="error">Could not read the connected wallet.</RevampAlert>
    <RevampButton onClick={() => setRevision(n => n + 1)}>Retry</RevampButton>
  </>;
  if (!session || session.signal.aborted || session.signer !== signer) return <p role="status">Checking wallet…</p>;
  if (session.role === "other") return <p role="status">This wallet has no allocation. Switch to the invited testnet wallet to claim.</p>;
  return <Connected key={revision + session.role} session={session}/>;
}

export default function QaUdtFaucet() {
  return <RevampSiteShell>
    <main id="revamp-main" className={styles.main}>
      <h1>QAUDT faucet</h1>
      <section className={styles.card} aria-label="Test token claim">
        <div className={styles.amount}>
          <h2><FigmaIcon name="udt" size={32}/>{AMOUNT.toString()} QAUDT</h2>
          <RevampTag tone="violet">One-time claim</RevampTag>
        </div>
        <Wallet/>
      </section>
    </main>
  </RevampSiteShell>;
}
