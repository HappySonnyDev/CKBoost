"use client";

import {useState} from "react";
import {formatRewardPreviewAmount as units} from "@/lib/revamp/reward-creation";
import {exactPreviewBonus} from "@/lib/revamp/reward-preview-model";
import type {RewardScreen} from "@/lib/revamp/reward-preview-screens";
import {RewardPreviewModal} from "./reward-preview-ui";
import {RevampButton, RevampInput} from "./ui";
import {useFundingCalculation} from "./use-funding-calculation";
import styles from "./reward-workflow-preview.module.css";

type Amounts = {ckb: bigint; rusd: bigint};
const unit = 100_000_000n;

// In 4689:50170 each reward costs 5 RUSD. The 2 RUSD already in the pool
// reduce the deposit, regardless of which submission is approved first.
export function previewApprovalCost(names: string[], screen: RewardScreen["key"]): Amounts {
  const count = BigInt(names.length);
  const rusd = screen === "fund-multiple" || screen === "reviewer-edit" ? count * 5n : 0n;
  return {ckb: count * 100n * unit, rusd: rusd * unit};
}

function shortfall(cost: Amounts, pool: Amounts): Amounts {
  return {
    ckb: cost.ckb > pool.ckb ? cost.ckb - pool.ckb : 0n,
    rusd: cost.rusd > pool.rusd ? cost.rusd - pool.rusd : 0n,
  };
}

function summary(count: number, left: Amounts) {
  const submissions = count + (count === 1 ? " submission" : " submissions");
  const balances = [];
  if (left.ckb) balances.push(units(left.ckb) + " CKB");
  if (left.rusd) balances.push(units(left.rusd) + " RUSD");
  if (!balances.length) return "Funds and approves " + submissions + ".";
  return "Approves " + submissions + ". The remaining " + balances.join(" and ")
    + (balances.length === 1 ? " stays" : " stay") + " available for future approvals.";
}

type Props = {
  screen: RewardScreen["key"];
  pending: string[];
  selected: string[];
  pool: Amounts;
  wallet: Amounts;
  onClose: () => void;
  onApprove: (topUp: Amounts, remaining: Amounts) => void;
};

export function RewardFundingPreview({screen, pending, selected, pool, wallet, onClose, onApprove}: Props) {
  const all = previewApprovalCost(pending, screen);
  const cost = previewApprovalCost(selected, screen);
  const multi = all.rusd > 0n;
  const minimum = shortfall(cost, pool);
  const suggested = shortfall(all, pool);
  const exact = screen === "fund-exact";
  const address = exact ? "ckt113930…932942902x4k" : "ckt1…9x4k";
  const [ckb, setCkb] = useState(units(exact ? minimum.ckb : suggested.ckb));
  const [rusd, setRusd] = useState(units(suggested.rusd));
  const info = useFundingCalculation(screen === "fund-calculation");
  const [copyStatus, setCopyStatus] = useState("");
  const [submitted, setSubmitted] = useState(false);

  // The illustrative 1 CKB allowance is separate from the rewards deposited.
  const describe = ({ckb, rusd}: Amounts) => units(ckb) + " CKB" + (multi ? " + " + units(rusd) + " RUSD" : "");
  function calculation(asset: keyof Amounts) {
    if (!all[asset]) return null;
    const format = (value: bigint) => units(value) + " " + asset.toUpperCase();
    return <p>{pending.length} × {format(all[asset] / BigInt(pending.length))} {pool[asset] > all[asset]
      ? `covered by ${format(pool[asset])} available`
      : `− ${format(pool[asset])} available = ${format(suggested[asset])}`}</p>;
  }
  function review() {
    try {
      const topUp = {ckb: exactPreviewBonus(ckb, "ckb-testnet"), rusd: multi ? exactPreviewBonus(rusd, "rusd") : 0n};
      if (topUp.ckb < minimum.ckb) return {error: "Top-up must cover the selected submissions."};
      if (topUp.rusd < minimum.rusd) return {error: "RUSD top-up must cover the selected submissions."};
      if (topUp.ckb > wallet.ckb || topUp.rusd > wallet.rusd) return {error: "Insufficient sample wallet balance."};
      const remaining = {ckb: pool.ckb + topUp.ckb - cost.ckb, rusd: pool.rusd + topUp.rusd - cost.rusd};
      return {topUp, remaining};
    } catch (error) {
      return {error: (error as Error).message};
    }
  }
  const result = review();
  const walletRow = (
    <div className={styles.fundingWallet}>
      <span className={styles.joyId} aria-hidden="true" />
      <div>
        <div className={styles.fundingAddress}>
          {address}
          <button type="button" aria-label="Copy sample wallet address" onClick={async () => {
            try {
              await navigator.clipboard.writeText(address);
              setCopyStatus("Sample copied");
            } catch {
              setCopyStatus("Copy unavailable");
            }
          }}><span /></button>
          {copyStatus && <span role="status">{copyStatus}</span>}
        </div>
        <strong>{units(wallet.ckb)} CKB{multi && ", " + units(wallet.rusd) + " RUSD"}</strong>
      </div>
    </div>
  );

  return (
    <RewardPreviewModal funding title="Fund & approve" onClose={onClose} onEscapeKeyDown={info.onEscapeKeyDown}
      description={selected.length === 1 ? "Add reward funding before approving this submission." : "Add reward funding before approving these submissions."}>
      <section className={styles.fundingTotal} onMouseLeave={info.onMouseLeave}>
        <span>Suggested wallet total for {pending.length} pending submission{pending.length === 1 ? "" : "s"}</span>
        <div className={styles.suggestion}>
          <strong>{describe({...suggested, ckb: suggested.ckb + unit})}</strong>
          <button type="button" className={styles.infoButton} {...info.trigger}><span /></button>
          {info.open && <div className={styles.calculationSlot}>
            <div className={styles.calculation} role="tooltip" id={info.id}>
              <strong>How we calculated this</strong>
              {calculation("ckb")}
              {calculation("rusd")}
              <p>+ 1 CKB network fee buffer</p>
              <p>Your wallet shows the actual network fee.</p>
            </div>
          </div>}
        </div>
      </section>
      {!multi && walletRow}
      <div className={styles.fundingFields}>
        <label>Reward top-up (CKB)
          <RevampInput aria-label="Reward top-up CKB" inputMode="decimal" value={ckb} onChange={event => setCkb(event.target.value)} />
        </label>
        {multi && <label>Reward top-up (RUSD)
          <RevampInput aria-label="Reward top-up RUSD" inputMode="decimal" value={rusd} onChange={event => setRusd(event.target.value)} />
        </label>}
      </div>
      {multi && walletRow}
      <div className={styles.fundingActions}>
        {result.remaining
          ? <p className={styles.muted} aria-live="polite">{summary(selected.length, result.remaining)}</p>
          : submitted
            ? <p className={styles.error} role="alert">{result.error}</p>
            : <p className={styles.muted}>Minimum top-up for this selection is {describe(minimum)}.</p>}
        <RevampButton onClick={() => {
          if (result.remaining) onApprove(result.topUp, result.remaining);
          else setSubmitted(true);
        }}>Fund &amp; approve {selected.length}</RevampButton>
      </div>
    </RewardPreviewModal>
  );
}
