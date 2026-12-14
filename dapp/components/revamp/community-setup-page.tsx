"use client";

import {useEffect, useRef, useState} from "react";
import {ccc} from "@ckb-ccc/connector-react";
import {getIsolatedRuntime} from "@/lib/ckb/isolated-runtime.mjs";
import {COMMUNITY_RELEASE} from "@/lib/ckb/community-release-pins.mjs";
import {
  checkCommunityUpgrade,
  communityUpgradeAction,
  loadCommunityUpgradeStorage,
  prepareCommunityUpgrade,
  type CommunityUpgradePrepared,
  type CommunityUpgradeReceipt,
} from "@/lib/revamp/community-upgrade";
import {workflowOperatorLock} from "@/lib/revamp/reward-workflow-code";
import {REWARD_QA_PROTOCOL} from "@/lib/revamp/reward-qa-scope";
import type {WorkflowSignedStorage} from "@/lib/revamp/reward-workflow-signed-action";
import {RevampSiteShell} from "./site-shell";
import {RevampButton} from "./ui";
import common from "./public-community.module.css";

type Guard = () => boolean;
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

function readReceipt(storage: WorkflowSignedStorage) {
  return communityUpgradeAction.read(REWARD_QA_PROTOCOL, workflowOperatorLock().hash(), storage);
}

export function CommunitySetupPage() {
  const signer = ccc.useSigner();
  const {open} = ccc.useCcc();
  const [prepared, setPrepared] = useState<CommunityUpgradePrepared | null>(null);
  const [receipt, setReceipt] = useState<CommunityUpgradeReceipt | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [walletReady, setWalletReady] = useState(false);
  const generation = useRef(0);
  const walletCheck = useRef(0);
  const currentSigner = useRef(signer);
  const verifiedSigner = useRef<ccc.Signer | undefined>(undefined);

  const runtime = getIsolatedRuntime();
  const allowed = runtime?.profileHash === COMMUNITY_RELEASE.profileHash &&
    runtime.protocol.typeHash === COMMUNITY_RELEASE.protocolHash;
  const deployable = allowed && runtime.schema === "ckboost-isolated-testnet-runtime/v5";
  currentSigner.current = signer;

  useEffect(() => () => {
    generation.current++;
    verifiedSigner.current = undefined;
  }, []);

  useEffect(() => {
    const check = ++walletCheck.current;
    setWalletReady(false);
    verifiedSigner.current = undefined;
    if (!signer || !deployable) {
      generation.current++;
      setPrepared(null);
      setReceipt(null);
      setBusy(false);
      setError(null);
      return;
    }

    async function verifyWallet(account: ccc.Signer) {
      const address = await account.getRecommendedAddressObj();
      if (walletCheck.current !== check) return;
      if (!address.script.eq(workflowOperatorLock())) {
        generation.current++;
        setPrepared(null);
        setReceipt(null);
        setBusy(false);
        setError("Connect Account 1, which owns the dedicated QA code cells.");
        return;
      }
      const storage = await loadCommunityUpgradeStorage();
      if (walletCheck.current !== check) return;
      setReceipt(readReceipt(storage));
      // A replacement signer object for the same account can keep the review.
      verifiedSigner.current = account;
      setWalletReady(true);
      setError(null);
    }
    void verifyWallet(signer).catch(error => {
      if (walletCheck.current === check) {
        generation.current++;
        setBusy(false);
        setError(errorText(error));
      }
    });
    return () => { walletCheck.current++; };
  }, [deployable, signer]);

  async function run(action: (account: ccc.Signer, guard: Guard, storage: WorkflowSignedStorage) => Promise<void>) {
    if (busy || !signer || !walletReady || verifiedSigner.current !== signer) return;
    const token = generation.current;
    const guard = () => generation.current === token && Boolean(currentSigner.current) &&
      currentSigner.current === verifiedSigner.current;
    let storage: WorkflowSignedStorage | undefined;
    setBusy(true);
    setError(null);
    try {
      storage = await loadCommunityUpgradeStorage();
      if (guard()) await action(signer, guard, storage);
    } catch (error) {
      if (generation.current === token) {
        setError(errorText(error));
        if (storage) {
          try { setReceipt(readReceipt(storage)); } catch {}
        }
      }
    } finally {
      if (generation.current === token) setBusy(false);
    }
  }

  async function review(account: ccc.Signer, guard: Guard, storage: WorkflowSignedStorage) {
    const pins = [...Object.entries(COMMUNITY_RELEASE.codes), ["leaderboardClaim", COMMUNITY_RELEASE.claimCode] as const];
    const entries = await Promise.all(pins.map(async ([name, pin]) => {
      const response = await fetch(pin.path, {cache: "no-store"});
      if (!response.ok) throw new Error("The reviewed QA executable could not be loaded.");
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length !== pin.byteLength || ccc.hashCkb(bytes) !== pin.dataHash) {
        throw new Error("The downloaded executable differs from its reviewed pin.");
      }
      return [name, bytes] as const;
    }));
    const binaries = Object.fromEntries(entries) as Parameters<typeof prepareCommunityUpgrade>[1];
    const candidate = await prepareCommunityUpgrade(account, binaries, guard, storage);
    if (guard()) setPrepared(candidate);
  }

  function download() {
    if (!receipt) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(receipt, null, 2)], {type: "application/json"}));
    const link = document.createElement("a");
    link.href = url;
    link.download = "community-upgrade-receipt.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <RevampSiteShell>
    <main id="revamp-main" className={common.main}>
      <div className={common.body} style={{paddingTop: 32}}>
        <h1 style={{fontSize: 40, lineHeight: "48px", marginBottom: 16}}>QA community release</h1>
        {!allowed
          ? <p className={common.error}>This setup is available only in our independent Testnet QA environment.</p>
          : runtime.schema === "ckboost-isolated-testnet-runtime/v6"
            ? <p className={common.success}>The reviewed QA community release is active.</p>
            : <section className={common.card} style={{padding: 24, display: "flex", flexDirection: "column", gap: 16}}>
              <h2>Leaderboard + Tipping contracts</h2>
              <p className={common.note}>One transaction updates the three dedicated QA code cells and deploys the leaderboard reward claim contract. Account 1 pays for additional code storage and the network fee.</p>
              <ul className={common.note}>
                <li>Network: CKB Testnet</li>
                <li>Protocol: {COMMUNITY_RELEASE.protocolHash}</li>
                <li>Preserves existing QA campaign and reviewer permissions</li>
              </ul>
              {prepared && <dl className={common.note}>
                <dt>Additional code storage</dt>
                <dd>{ccc.fixedPointToString(BigInt(prepared.growthShannons))} tCKB</dd>
                <dt>Network fee</dt>
                <dd>{ccc.fixedPointToString(BigInt(prepared.feeShannons))} tCKB</dd>
                <dt>Transaction bytes</dt>
                <dd>{ccc.Transaction.fromBytes(prepared.transactionHex).toBytes().length.toLocaleString("en-US")}</dd>
              </dl>}
              {error && <p className={common.error} role="alert">{error}</p>}
              {notice && <p className={common.note} role="status">{notice}</p>}
              {receipt && <a className={common.textLink} href={`https://pudge.explorer.nervos.org/transaction/${receipt.transactionHash}`} target="_blank" rel="noopener noreferrer">View saved transaction</a>}
              <div className={common.modalActions}>
                {!signer ? <RevampButton onClick={open}>Connect Account 1</RevampButton> : receipt ? <>
                  {receipt.phase === "signed" && <RevampButton loading={busy} disabled={!walletReady} onClick={() => void run(async (account, guard, storage) => {
                    const saved = await communityUpgradeAction.broadcast(account, receipt.campaignTypeId, receipt.actorLockHash, guard, storage);
                    setReceipt(saved);
                    setNotice("Submitted. Check confirmation.");
                  })}>Submit saved signature</RevampButton>}
                  <RevampButton loading={busy} disabled={!walletReady} onClick={() => void run(async account => {
                    const result = await checkCommunityUpgrade(account, receipt);
                    setConfirmed(true);
                    setNotice(`${result.confirmations} canonical confirmations. Save the receipt for local QA activation.`);
                  })}>Check confirmation</RevampButton>
                  <RevampButton variant="secondary" onClick={download}>Save public receipt</RevampButton>
                  {!confirmed && <RevampButton variant="secondary" disabled={!walletReady || busy} onClick={() => void run(async (account, guard, storage) => {
                    await communityUpgradeAction.archiveInvalidated(account, receipt, guard, storage);
                    if (!guard()) return;
                    setReceipt(null);
                    setPrepared(null);
                    setNotice("The previous funding input was spent. Review this new transaction before signing.");
                    await review(account, guard, storage);
                  })}>Replace spent funding input</RevampButton>}
                </> : <>
                  <RevampButton variant="secondary" loading={busy} disabled={!walletReady} onClick={() => void run(review)}>Review QA release</RevampButton>
                  {prepared && <RevampButton loading={busy} disabled={!walletReady} onClick={() => void run(async (account, guard, storage) => {
                    const saved = await communityUpgradeAction.sign(account, prepared, guard, storage);
                    setReceipt(saved);
                    setNotice("Signature saved. Submit it when ready.");
                  })}>Continue to wallet</RevampButton>}
                </>}
              </div>
              {confirmed && <p className={common.success}>Chain confirmation passed. Local activation is a separate verification step.</p>}
            </section>}
      </div>
    </main>
  </RevampSiteShell>;
}
