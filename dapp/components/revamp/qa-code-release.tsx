import { useEffect, useMemo, useRef, useState } from "react";
import { ccc } from "@ckb-ccc/connector-react";
import { REWARD_QA_PROTOCOL } from "@/lib/revamp/reward-qa-scope";
import { workflowOperatorLock } from "@/lib/revamp/reward-workflow-code";
import type {
  createWorkflowSignedAction, WorkflowActionIdentity, WorkflowActionPhase, WorkflowSignedStorage,
} from "@/lib/revamp/reward-workflow-signed-action";
import { RevampSiteShell } from "./site-shell";
import { RevampButton } from "./ui";
import common from "./public-community.module.css";

const errorText = (e: unknown) => e instanceof Error ? e.message : "Could not verify the QA deployment.";
const display = (amount: string | bigint) => ccc.fixedPointToString(BigInt(amount)) + " tCKB";
type Mode = "review" | "sign" | "submit" | "check";
type Release = WorkflowActionIdentity & { schema: string; growthShannons: string; feeShannons: string };
type Receipt = Release & { phase: WorkflowActionPhase };

interface ReleaseProps<P extends Release, R extends Receipt> {
  title: string;
  activeMessage?: string;
  description: string;
  note: string;
  walletPrompt: string;
  action: Pick<ReturnType<typeof createWorkflowSignedAction<P, R>>, "read" | "sign" | "broadcast" | "confirmation">;
  openStorage: () => Promise<WorkflowSignedStorage>;
  review: (signer: ccc.Signer, guard: () => boolean, storage: WorkflowSignedStorage) => Promise<P>;
  walletChange?: (value: P | R) => bigint;
}

// Each QA release keeps its own body validation, storage key and signature type.
export function QaCodeRelease<P extends Release, R extends Receipt>({
  title, activeMessage, description, note, walletPrompt, action, openStorage, review, walletChange,
}: ReleaseProps<P, R>) {
  const signer = ccc.useSigner(), { open } = ccc.useCcc();
  const [preview, setPreview] = useState<P>();
  const [receipt, setReceipt] = useState<R>();
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const epoch = useRef(0), locked = useRef(false);
  const actor = workflowOperatorLock().hash();

  useEffect(() => {
    const generation = ++epoch.current;
    locked.current = false;
    setReady(false);
    setBusy(false);
    setStatus("");
    setError("");
    setConfirmed(false);
    if (!signer || activeMessage) {
      setPreview(undefined);
      setReceipt(undefined);
      return;
    }
    async function load(account: ccc.Signer) {
      const storage = await openStorage();
      const saved = action.read(REWARD_QA_PROTOCOL, actor, storage);
      const address = await account.getRecommendedAddressObj();
      if (epoch.current !== generation) return;
      if (address.script.hash() !== actor) {
        setReceipt(undefined);
        setPreview(undefined);
        setError("Switch MetaMask to Account 1 (…2rlz) for localhost:9014, then check the wallet.");
        return;
      }
      setReady(true);
      setReceipt(saved ?? undefined);
      if (saved) {
        setPreview(undefined);
        setStatus("A saved release was found. No further signature is needed.");
      }
    }
    void load(signer).catch(e => { if (epoch.current === generation) setError(errorText(e)); });
    return () => { epoch.current = generation + 1; };
  }, [signer, activeMessage, actor, attempt, action, openStorage]);

  async function run(mode: Mode) {
    if (!signer || !ready || locked.current || activeMessage || confirmed) return;
    locked.current = true;
    const generation = epoch.current, guard = () => epoch.current === generation;
    setBusy(true);
    setError("");
    setStatus("Checking the independent Testnet deployment…");
    let storage: WorkflowSignedStorage | undefined;
    try {
      storage = await openStorage();
      if (!guard()) return;
      const saved = action.read(REWARD_QA_PROTOCOL, actor, storage);
      if (saved) setReceipt(saved);
      if (mode === "review" && !saved) {
        const value = await review(signer, guard, storage);
        if (guard()) {
          setPreview(value);
          setStatus("Review the storage and fee before opening your wallet.");
        }
        return;
      }
      if (mode === "check" && saved) {
        const result = await action.confirmation(signer.client, saved, guard);
        if (!guard()) return;
        setConfirmed(result.status === "confirmed");
        setStatus(result.status === "confirmed" ? "Confirmed on Testnet. Local activation is verified separately."
          : result.status === "pending" ? "Waiting for confirmation · " + result.confirmations + "/6"
          : "Confirmation unavailable. Keep this receipt and check again.");
        return;
      }
      if (mode === "sign" && preview && !saved) {
        const signed = await action.sign(signer, preview, guard, storage, () => {
          if (guard()) setStatus(walletPrompt);
        });
        if (!guard()) return;
        setReceipt(signed);
      } else if (mode !== "submit" || saved?.phase !== "signed" || saved.transactionHash !== receipt?.transactionHash) {
        throw Error("The release or receipt changed. Check its current status.");
      }
      setStatus("The signature is saved. Checking the transaction before submission…");
      const submitted = await action.broadcast(signer, REWARD_QA_PROTOCOL, actor, guard, storage);
      if (guard()) {
        setReceipt(submitted);
        setStatus("Submission attempted. Check confirmation without signing again.");
      }
    } catch (e) {
      if (!guard()) return;
      setStatus("");
      setError(errorText(e));
      setPreview(undefined);
      try {
        if (storage) setReceipt(action.read(REWARD_QA_PROTOCOL, actor, storage) ?? undefined);
      } catch {
        setReady(false);
      }
    } finally {
      if (guard()) {
        locked.current = false;
        setBusy(false);
      }
    }
  }

  const value = ready ? receipt ?? preview : undefined;
  const change = useMemo(() => value && walletChange?.(value), [value, walletChange]);
  return <RevampSiteShell>
    <main id="revamp-main" className={common.main}>
      <div className={common.body} style={{paddingBlock: 32, maxWidth: 880, overflowWrap: "anywhere"}}>
        <h1 style={{fontSize: 36, lineHeight: "44px", marginBottom: 24}}>{title}</h1>
        <section className={common.card} style={{display: "grid", padding: 24, gap: 16, minWidth: 0}}>
          <h2>Independent CKB Testnet</h2>
          {activeMessage ? <p className={common.success}>{activeMessage}</p> : <>
            <p>{description}</p>
            <p className={common.note}>{note}</p>
            <p>Signing wallet · Account 1 (…2rlz)</p>
            {value && <>
              <div>
                <p>Additional code storage · {display(value.growthShannons)}</p>
                <p>Network fee · {display(value.feeShannons)}</p>
                {change !== undefined && <p>Change to Account 1 · {display(change)}</p>}
              </div>
              <p className={common.note}>Transaction <code>{value.transactionHash}</code></p>
            </>}
            {error && <p className={common.error} role="alert">{error}</p>}
            {status && <p role="status">{status}</p>}
            {!confirmed && <div style={{display: "flex", gap: 12, flexWrap: "wrap"}}>
              {!signer ? <RevampButton onClick={open}>Connect Account 1</RevampButton>
                : !ready ? <RevampButton disabled={busy} onClick={() => setAttempt(n => n + 1)}>Check wallet</RevampButton>
                : receipt ? <>
                  {receipt.phase === "signed" && !busy && <RevampButton variant="secondary" onClick={() => void run("submit")}>Submit saved transaction</RevampButton>}
                  <RevampButton disabled={busy} onClick={() => void run("check")}>Check confirmation</RevampButton>
                </> : preview ? <RevampButton disabled={busy} onClick={() => void run("sign")}>Continue to wallet</RevampButton>
                  : <RevampButton disabled={busy} onClick={() => void run("review")}>Review QA release</RevampButton>}
            </div>}
          </>}
        </section>
      </div>
    </main>
  </RevampSiteShell>;
}
