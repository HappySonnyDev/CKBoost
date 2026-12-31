import {useCallback, useEffect, useLayoutEffect, useRef, useState} from "react";
import {ccc} from "@ckb-ccc/connector-react";
import {useProtocol} from "@/lib/providers/protocol-provider";
import {usePendingTransactions} from "@/lib/providers/pending-transaction-provider";
import {claimWalletDeclined} from "@/lib/revamp/leaderboard-claim-key";
import {RevampSiteShell} from "@/components/revamp/site-shell";
import {FigmaIcon} from "@/components/revamp/figma-icon";
import {LaunchSteps} from "@/components/revamp/publication-steps";
import type {SigningStage} from "@/components/revamp/signing-progress";
import {RevampAlert, RevampButton, RevampTag} from "@/components/revamp/ui";
import {AMOUNT, BATCH, CELL_CKB, FAUCET_CODE, FEE} from "./faucet-config";
import {faucetRole, prepareFaucet, readConfirmation, readFaucet, submitFaucet, type FaucetReview, type Action} from "./faucet-model";
import styles from "./qaudt-faucet.module.css";

const isHash = (value: unknown): value is ccc.Hex => typeof value === "string" && /^0x[0-9a-f]{64}$/.test(value);
type Refresh = () => void;

// Save only a public transaction hash in this tab. Reloading never requests
// another claim or signature. A saved hash can only trigger a Testnet read.
function useReceipt(account: string, refresh: Refresh) {
  const {client} = ccc.useCcc();
  const key = "ckboost:qaudt-faucet:" + FAUCET_CODE.dataHash + ":" + account;
  const [kind, setKind] = useState<"claim" | "deposit">(() => {
    try { return sessionStorage.getItem(key + ":kind") === "deposit" ? "deposit" : "claim"; }
    catch { return "claim"; }
  });
  const [hash, setHash] = useState<ccc.Hex | undefined>(() => {
    try {
      const saved = sessionStorage.getItem(key);
      if (isHash(saved)) return saved;
    } catch { /* Storage is optional. */ }
  });
  const [count, setCount] = useState(0);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const confirmed = count >= 6;
  function track(value?: ccc.Hex, action: Action = "claim") {
    const label = action === "fund" ? "deposit" : "claim";
    setKind(label);
    try {
      if (value) { sessionStorage.setItem(key, value); sessionStorage.setItem(key + ":kind", label); }
      else sessionStorage.removeItem(key);
    } catch { if (value) throw Error("Allow session storage before broadcasting a transaction."); }
    setCount(0);
    setFailed(false);
    setHash(value);
  }
  useEffect(() => {
    if (!hash || confirmed) return;
    let stale = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const n = await readConfirmation(client, hash);
        if (stale) return;
        setFailed(false);
        setCount(n);
        if (n >= 6) {
          try { sessionStorage.removeItem(key); } catch { /* Optional. */ }
          refresh();
        } else timer = setTimeout(poll, 8000);
      } catch {
        if (!stale) setFailed(true);
      }
    };
    void poll();
    return () => { stale = true; clearTimeout(timer); };
  }, [hash, client, key, confirmed, attempt, refresh]);

  const status = hash && <>
    {confirmed ? <RevampAlert tone="success">{kind === "claim" ? "Claim" : "Deposit"} confirmed on CKB Testnet.</RevampAlert> :
      failed ? <RevampAlert tone="warning">Could not verify the transaction. Check its status before trying again.</RevampAlert> :
      <p role="status">Confirming {kind} on Testnet… {count} of 6 confirmations.</p>}
    <a className={styles.link} href={`https://pudge.explorer.nervos.org/transaction/${hash}`}
      target="_blank" rel="noopener noreferrer">View {kind} on CKB Explorer ↗</a>
    {confirmed ? <RevampButton variant="secondary" onClick={() => track()}>
      {kind === "claim" ? "Back to faucet" : "View faucet"}
    </RevampButton> : <RevampButton variant="secondary" onClick={() => setAttempt(n => n + 1)}>Check status</RevampButton>}
  </>;
  return {track, status, pending: !!hash && !confirmed, failed};
}

type Session = {signer: ccc.Signer; address: ccc.Address; signal: AbortSignal};
type Stock = {available: bigint; confirmations: number};

function Connected({session, stock, refresh}: {session: Session; stock?: Stock; refresh: Refresh}) {
  const {signer,address,signal} = session;
  const protocol = useProtocol();
  const {register} = usePendingTransactions();
  const receipt = useReceipt(address.script.hash(), refresh);
  const [review, setReview] = useState<FaucetReview>();
  const [stage, setStage] = useState<SigningStage>();
  const [error, setError] = useState("");
  const active = useRef(false);
  const current = () => !signal.aborted;
  const action: Action = stock?.available === 0n && faucetRole(address) === "owner" ? "fund" : "claim";
  const funding = action === "fund";
  const ready = stock && (funding || stock.available > 0n && stock.confirmations >= 6);
  const title = funding ? "Fund QAUDT faucet" : "Claim QAUDT";

  useEffect(() => { setReview(undefined); setError(""); }, [stock?.available]);

  async function proceed() {
    if (!current() || active.current || receipt.status || !protocol.protocolCell || !ready) return;
    active.current = true;
    setError("");
    setStage("preparing");
    try {
      if (!review) {
        const next = await prepareFaucet(signer, protocol.protocolCell, action);
        if (current()) setReview(next);
        return;
      }
      if (review.action !== action) throw Error("The balance changed. Review the transaction again.");
      const hash = await submitFaucet(signer, protocol.protocolCell, review, current, phase => {
        if (current()) setStage(phase === "wallet" ? "wallet" : "submitting");
      }, hash => receipt.track(hash, action));
      if (!current()) return;
      setReview(undefined);
      register(hash, {label:title});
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

  const progress = stage === "preparing" ? 0 : stage === "wallet" ? 1 : stage === "submitting" ? 2 : 3;
  return <>
    {error && !receipt.status && <RevampAlert tone="error">{error}</RevampAlert>}
    {error && receipt.pending && <RevampAlert tone="warning">The broadcast response was interrupted. Check the original transaction below.</RevampAlert>}
    {receipt.status || <>
      {funding && <p>Deposit {(AMOUNT*BigInt(BATCH)).toString()} existing QAUDT for {BATCH} public claims. The last claim returns the {CELL_CKB.toString()} tCKB deposit capacity to Account 1.</p>}
      <dl className={styles.details}>
        <div><dt>{funding ? "Funding wallet" : "Recipient"}</dt><dd><code>{address.toString()}</code></dd></div>
        {funding && review && <div><dt>Faucet contract</dt><dd><code>{review.address}</code></dd></div>}
        {funding && <div><dt>Deposit</dt><dd>{(BigInt(BATCH)*AMOUNT).toString()} QAUDT · {CELL_CKB.toString()} tCKB</dd></div>}
        {review && !funding && <div><dt>Token storage in your wallet</dt><dd>{ccc.fixedPointToString(review.storage)} tCKB</dd></div>}
        {review && funding && <div><dt>Tokens returned to your wallet</dt><dd>{review.changeAmount.toString()} QAUDT</dd></div>}
        {review && <div><dt>Spendable change</dt><dd>{ccc.fixedPointToString(review.changeCapacity)} tCKB</dd></div>}
        <div><dt>Network fee</dt><dd>{ccc.fixedPointToString(FEE)} tCKB</dd></div>
      </dl>
      {ready && (!protocol.isLoading && (protocol.error || !protocol.protocolCell) ?
        <><RevampAlert tone="error">Could not load the QA configuration.</RevampAlert>
          <RevampButton onClick={() => {setReview(undefined); void protocol.refreshProtocolData();}}>Retry</RevampButton></> :
        <div className={styles.actions}>
          {review && <RevampButton variant="secondary" disabled={!!stage} onClick={() => setReview(undefined)}>Back</RevampButton>}
          <RevampButton onClick={proceed} loading={!!stage || protocol.isLoading} disabled={!protocol.protocolCell}>
            {review ? "Continue to wallet" : funding ? "Review deposit" : "Review claim"}
          </RevampButton>
        </div>)}
    </>}
    {(stage || receipt.pending) && <div className={styles.steps} aria-live="polite">
      <LaunchSteps count={progress} failed={false} unverified={receipt.failed}
        steps={["Prepare transaction", "Sign in your wallet", "Submit to CKB", "Confirm on CKB"]}/>
    </div>}
  </>;
}

function Wallet({stock, refresh}: {stock?:Stock; refresh:Refresh}) {
  const {client,open} = ccc.useCcc();
  const signer = ccc.useSigner();
  const [revision, setRevision] = useState(0);
  const [session, setSession] = useState<Session>();
  const [failed, setFailed] = useState(false);
  // Connectors may replace an account in place, even mid-signature.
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
      if (!signal.aborted) setSession({signer,address,signal});
    }).catch(() => { if (!signal.aborted) setFailed(true); });
    return () => { controller.abort(); unsubscribe?.(); };
  }, [signer, client, revision]);
  if (!signer) return <RevampButton onClick={() => open()}><FigmaIcon name="wallet" size={18}/>Connect wallet to claim</RevampButton>;
  if (failed) return <RevampButton onClick={() => setRevision(n => n+1)}>Retry wallet connection</RevampButton>;
  if (!session || session.signal.aborted || session.signer !== signer) return <p role="status">Checking wallet…</p>;
  return <Connected key={session.address.script.hash()+revision} session={session} stock={stock} refresh={refresh}/>;
}

export default function QaUdtFaucet() {
  const {client} = ccc.useCcc();
  const [version, setVersion] = useState(0);
  const [stock, setStock] = useState<Stock>();
  const [failed, setFailed] = useState(false);
  const [reading, setReading] = useState(true);
  const refresh = useCallback(() => setVersion(n => n+1), []);
  useEffect(() => {
    let stale = false;
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      setReading(true);
      try {
        const result = await readFaucet(client);
        if (stale) return;
        setStock(result);
        setFailed(false);
        if (result.pool && result.confirmations < 6) timer = setTimeout(read,8000);
      } catch {
        if (!stale) {setStock(undefined); setFailed(true);}
      } finally {
        if (!stale) setReading(false);
      }
    }
    void read();
    return () => {stale=true; clearTimeout(timer);};
  }, [client,version]);

  return <RevampSiteShell>
    <main id="revamp-main" className={styles.main}>
      <h1>QAUDT faucet</h1>
      <section className={styles.card} aria-label="Test token claim">
        <div className={styles.amount}>
          <h2><FigmaIcon name="udt" size={32}/>{AMOUNT.toString()} QAUDT</h2>
          <RevampTag tone="violet">Per claim</RevampTag>
        </div>
        <p>Claim test tokens with your connected wallet. You’ll need tCKB for token storage and the network fee. You can claim again while tokens remain.</p>
        <div className={styles.stock}>
          <span role="status">{failed ? "Could not check the faucet." : !stock ? "Checking availability…" :
            !stock.available ? "Out of tokens. Check back after the next deposit." :
            stock.confirmations < 6 ? `Confirming faucet balance… ${stock.confirmations} of 6 confirmations.` :
            `${stock.available} QAUDT left · ${stock.available/AMOUNT} ${stock.available === AMOUNT ? "claim" : "claims"} available`}</span>
          <button type="button" className={styles.link} onClick={refresh} disabled={reading}>Refresh</button>
        </div>
        <Wallet refresh={refresh} stock={stock}/>
      </section>
    </main>
  </RevampSiteShell>;
}
