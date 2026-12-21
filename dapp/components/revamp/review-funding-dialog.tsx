"use client";

import {useEffect, useId, useMemo, useState} from "react";
import Link from "next/link";
import {ccc} from "@ckb-ccc/connector-react";
import {formatCreationReward} from "@/lib/revamp/creation-rewards";
import {
  plainCkb, reviewDepositAmounts, rewardDepositHref, type ApprovalFundingPlan, type DepositAmounts,
} from "@/lib/revamp/review-funding-amounts";
import type {readReviewFundingWallet} from "@/lib/revamp/review-funding-wallet";
import {CreationModal} from "./creation-modal";
import {FigmaIcon} from "./figma-icon";
import {RevampButton, RevampInput} from "./ui";
import styles from "./reward-workflow-preview.module.css";
import layout from "./review-funding-dialog.module.css";

type Wallet = Awaited<ReturnType<typeof readReviewFundingWallet>>;
type Props = {
  plan: ApprovalFundingPlan;
  signer: ccc.Signer;
  actor: string;
  campaignTypeId: string;
  onTopUp: () => void;
};

const ckb = (n: bigint) => formatCreationReward(n, 8) + " tCKB";
const count = (n: number) => n + (n === 1 ? " submission" : " submissions");
const buffer = 100_000_000n;
function describe({native, token}: DepositAmounts, join = " + ") {
  return [native ? ckb(native) : "", token ? token + " QAUDT" : ""].filter(Boolean).join(join) || "0 tCKB";
}

function calculation(plan: ApprovalFundingPlan, asset: keyof DepositAmounts) {
  const total = plan.pending[asset], available = plan.available[asset];
  if (!total) return null;
  const amount = asset === "native" ? ckb : (value: bigint) => value + " QAUDT";
  const unit = total / BigInt(plan.pendingCount);
  const gap = total > available ? total - available : 0n;
  return <p>{plan.pendingCount} × {amount(unit)} {available > total
    ? `covered by ${amount(available)} available`
    : `− ${amount(available)} available = ${amount(gap)}`}
    {gap !== plan.suggested[asset] && <> · {amount(plan.suggested[asset])} with cell capacity</>}
  </p>;
}

function review(plan: ApprovalFundingPlan, native: string, token: string, wallet?: Wallet) {
  try {
    const {deposit, remaining} = reviewDepositAmounts(plan, native, token);
    if (wallet) {
      const storage = deposit.token ? wallet.storage : 0n;
      const total = deposit.native + storage + wallet.change;
      if (deposit.token > wallet.token) return {error:"Insufficient QAUDT in this wallet."};
      if (total > wallet.native) return {error:"Insufficient tCKB for rewards, storage and wallet change."};
      if (total + wallet.fee > wallet.native) return {error:"Not enough tCKB for the network fee."};
      if (total + wallet.fee > wallet.largest) return {error:"One wallet cell must cover the deposit, storage, fee and change."};
    }
    const left = {native:plan.required.native ? remaining.native : 0n, token:plan.required.token ? remaining.token : 0n};
    const summary = left.native || left.token
      ? `Covers ${count(plan.selectedCount)}. The remaining ${describe(left, " and ")} ${left.native && left.token ? "stay" : "stays"} available for future approvals.`
      : `Covers ${count(plan.selectedCount)}. Approve separately after the deposit confirms.`;
    return {deposit, summary};
  } catch (error) {
    return {error:error instanceof Error ? error.message : "Check the reward amounts."};
  }
}

/** Read-only wallet presentation shared by the funding review and QA.
 * The caller alone owns the deposit plan and any navigation to a top-up. */
export function useReviewFundingWallet(signer: ccc.Signer, actor: string, open: boolean, hasToken: boolean) {
  const {wallet: connector, signerInfo} = ccc.useCcc();
  const connectedSigner = signerInfo?.signer;
  const walletChanged = !!connectedSigner && connectedSigner !== signer;
  // CCC labels the passkey connector "JoyID Passkey". Its signer name alone
  // identifies a chain (CKB, BTC, …), not the wallet providing the account.
  const joyId = connectedSigner === signer && /^joyid(?: passkey)?$/i.test(connector?.name?.trim() ?? "");
  const [attempt, setAttempt] = useState(0);
  // Never render a previous account's address, copy result or deposit link
  // while a replacement balance request is pending.
  const request = useMemo(() => ({signer, actor, connectedSigner, open, attempt}),
    [signer, actor, connectedSigner, open, attempt]);
  const [balance, setBalance] = useState<{request: typeof request; wallet?: Wallet; error?: string; copy?: string}>();
  const current = balance?.request === request ? balance : undefined;
  const wallet = current?.wallet;
  const error = walletChanged ? "The reviewing wallet changed." : current?.error;
  useEffect(() => {
    if (!request.open || walletChanged) return;
    let active = true;
    void import("@/lib/revamp/review-funding-wallet")
      .then(module => active ? module.readReviewFundingWallet(request.signer, request.actor, () => active) : undefined)
      .then(data => {if (active) setBalance({request, wallet:data});})
      .catch(e => {if (active) setBalance({request, error:e instanceof Error ? e.message : "Unable to check your wallet."});});
    return () => {active = false;};
  }, [request, walletChanged]);
  async function copyAddress() {
    if (!wallet) return;
    let copy = "Copied";
    try {await navigator.clipboard.writeText(wallet.address);}
    catch {copy = "Copy failed";}
    setBalance(previous => previous?.request === request ? {...previous, copy} : previous);
  }
  const walletRow = wallet ? <div className={styles.fundingWallet + " " + layout.walletRow}>
    {joyId ? <span className={styles.joyId} role="img" aria-label="JoyID"/> :
      <span className={layout.walletIcon}><FigmaIcon name="wallet" size={24}/></span>}
    <div>
      <div className={styles.fundingAddress}>
        <span title={wallet.address}>{wallet.address.slice(0,4)}…{wallet.address.slice(-4)}</span>
        <button type="button" aria-label="Copy wallet address" onClick={copyAddress}><span/></button>
        {current.copy && <span role="status">{current.copy}</span>}
      </div>
      <strong>{ckb(wallet.native)}{hasToken && ", " + wallet.token + " QAUDT"}</strong>
    </div>
  </div> : error ? <div role="alert">{error} {!walletChanged && <RevampButton variant="secondary" size="small"
    onClick={() => setAttempt(n => n+1)}>Retry balance check</RevampButton>}</div> :
    <p role="status">Checking wallet balances…</p>;
  return {wallet, walletRow};
}

export function ReviewFundingDialog({plan, signer, actor, campaignTypeId, onTopUp}: Props) {
  const [open, setOpen] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [native, setNative] = useState(plainCkb(plan.suggested.native));
  const [token, setToken] = useState(plan.suggested.token.toString());
  const triggerId = useId();
  const calculationId = useId();
  const hasToken = plan.required.token > 0n;
  const multi = hasToken && plan.required.native > 0n;
  const label = "Fund & approve " + plan.selectedCount;
  const {wallet, walletRow} = useReviewFundingWallet(signer, actor, open, hasToken);
  const result = review(plan, native, token, wallet);
  return <>
    <RevampButton id={triggerId} variant="secondary" onClick={() => setOpen(true)}>{label}</RevampButton>
    <CreationModal open={open} title="Fund & approve" kind="funding" returnFocusId={triggerId}
      description="Review the deposit first, then approve separately after confirmation."
      onEscapeKeyDown={event => {
        if (expanded) {event.preventDefault(); setExpanded(false);}
      }}
      onClose={() => {setOpen(false); setExpanded(false);}}>
      <section className={styles.fundingTotal + " " + layout.anchor}>
        <span>Reward top-up + fee buffer for {plan.pendingCount} pending {plan.pendingCount === 1 ? "submission" : "submissions"}</span>
        <div><strong>{describe({...plan.suggested, native:plan.suggested.native + buffer})}</strong>
          <button type="button" className={styles.infoButton} aria-label="Funding calculation"
            onBlur={() => setExpanded(false)}
            aria-expanded={expanded} aria-controls={calculationId} onClick={() => setExpanded(!expanded)}><span/></button>
          {wallet && <span className={layout.reserves}>
            {plan.suggested.token > 0n && <span>Storage · {ckb(wallet.storage)}</span>}
            <span>Min. wallet change · {ckb(wallet.change)}</span>
          </span>}
        </div>
        {expanded && <div className={layout.calculation} id={calculationId} role="tooltip">
          <strong>How we calculated this</strong>
          {calculation(plan, "native")}
          {calculation(plan, "token")}
          <p>+ 1 tCKB network fee buffer</p>
          <p>Check the {wallet && ckb(wallet.fee) + " "}fee in your wallet.</p>
          <p>Selection minimum · {describe(plan.minimum)}</p>
          <p>Pool deposit and change · 0 or ≥ {ckb(plan.cellMinimum)} each</p>
          {wallet && <p>Reserve {ckb(wallet.change)} for wallet change.</p>}
          {wallet && hasToken && <p>QAUDT deposits need {ckb(wallet.storage)} for storage.</p>}
        </div>}
      </section>
      {!multi && walletRow}
      <div className={styles.fundingFields}>
        {plan.required.native > 0n && <label>Reward top-up (tCKB)
          <RevampInput inputMode="decimal" value={native} onChange={event => setNative(event.target.value)} />
        </label>}
        {hasToken && <label>Reward top-up (QAUDT)
          <RevampInput inputMode="numeric" value={token} onChange={event => setToken(event.target.value)} />
        </label>}
      </div>
      {multi && walletRow}
      <div className={styles.fundingActions}>
        {result.error ? <p className={layout.issue} role="alert">{result.error}</p> :
          <p className={layout.summary} aria-live="polite">{result.summary}</p>}
        {wallet && result.deposit
          ? <RevampButton asChild><Link href={rewardDepositHref(campaignTypeId, result.deposit)} onNavigate={onTopUp}>{label}</Link></RevampButton>
          : <RevampButton disabled>{label}</RevampButton>}
      </div>
    </CreationModal>
  </>;
}
