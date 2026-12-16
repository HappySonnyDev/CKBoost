"use client";

import {useState} from "react";
import {formatRewardPreviewAmount as units} from "@/lib/revamp/reward-creation";
import {exactPreviewBonus} from "@/lib/revamp/reward-preview-model";
import type {RewardScreen} from "@/lib/revamp/reward-preview-screens";
import {RewardPreviewModal} from "./reward-preview-ui";
import {RevampButton, RevampInput} from "./ui";
import styles from "./reward-workflow-preview.module.css";

type Amounts = {ckb: bigint; rusd: bigint};
const unit = 100_000_000n;

// Local fixtures only. The first approval uses 3 of the 8 RUSD in frame 4689:50170.
export function previewApprovalCost(names: string[], screen: RewardScreen["key"]): Amounts {
  const count = BigInt(names.length);
  const rusd = screen === "fund-multiple"
    ? names.reduce((sum, name) => sum + (name === "Noah Park" ? 3n : 5n), 0n)
    : screen === "reviewer-edit" ? count * 5n : 0n;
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
  const [calculation, setCalculation] = useState(screen === "fund-calculation");
  const [copyStatus, setCopyStatus] = useState("");
  const [submitted, setSubmitted] = useState(false);

  // The illustrative 1 CKB allowance is separate from the rewards deposited.
  const describe = ({ckb, rusd}: Amounts) => units(ckb) + " CKB" + (multi ? " + " + units(rusd) + " RUSD" : "");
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
    <RewardPreviewModal funding title="Fund & approve" onClose={onClose}
      description={selected.length === 1 ? "Add reward funding before approving this submission." : "Add reward funding before approving these submissions."}>
      <section className={styles.fundingTotal}>
        <span>Suggested wallet total for {pending.length} pending submission{pending.length === 1 ? "" : "s"}</span>
        <div>
          <strong>{describe({...suggested, ckb: suggested.ckb + unit})}</strong>
          <button type="button" className={styles.infoButton} aria-label="Funding calculation"
            aria-expanded={calculation} onClick={() => setCalculation(!calculation)}><span /></button>
        </div>
        {calculation && <div className={styles.calculation} role="tooltip">
          <strong>How funding is calculated</strong>
          <p>Pending submissions ({pending.length}) require {describe(all)}. Available quest funding is {describe(pool)}.</p>
          <p>Top up {describe(suggested)} for all pending submissions. The suggested wallet total includes an extra 1 CKB for estimated fees and storage.</p>
          <p>Minimum top-up for this selection is {describe(minimum)}.</p>
        </div>}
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
