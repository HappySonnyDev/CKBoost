"use client";

import Link from "next/link";
import {useState} from "react";
import type {ManagedPool, PoolAsset, PoolReceipt, RecoveryMode, RecoveryPreview} from "@/lib/revamp/reward-pool-model";
import {displayPrize} from "@/lib/revamp/campaign-conclusion";
import {FigmaIcon} from "./figma-icon";
import {RewardActionDialog} from "./reward-conclusion-dialog";
import {RevampButton, RevampTag} from "./ui";
import profile from "./profile-workspace.module.css";
import ui from "./reward-workflow-preview.module.css";
import styles from "./reward-pool-management.module.css";

const assetName = {ckb: "CKB", points: "Points", qaudt: "QAUDT"};
const MAX_BATCH = 16;
const ckb = (amount: bigint) => displayPrize(amount) + " CKB";
const reward = (asset: PoolAsset, amount: bigint) => asset === "ckb"
  ? ckb(amount) : displayPrize(amount, 0) + " " + assetName[asset];
const short = (value: string) => value.length > 20 ? value.slice(0, 8) + "…" + value.slice(-6) : value;
const poolId = (id: string) => id.split(":").map(short).join(":");
const full = (pool: ManagedPool) => pool.total > 0 && pool.claimed === pool.total && pool.remaining === 0n;
const open = (pool: ManagedPool) => pool.total > pool.claimed && pool.remaining > 0n;
type Source = PoolReceipt["pools"][number];

function Reference({value, transaction}: {value: string; transaction?: boolean}) {
  const [notice, setNotice] = useState("");
  const label = transaction ? "transaction ID" : "receiving wallet address";
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setNotice("Copied");
    } catch { setNotice("Couldn’t copy. Select the full value below."); }
  }
  return <div className={profile.historyReference}>
    <code title={value}>{short(value)}</code>
    <button type="button" aria-label={"Copy " + label} title={"Copy " + label} onClick={copy}>
      <span className={profile.icon + " " + profile.copy} aria-hidden="true"/>
    </button>
    {transaction && <a href={"https://pudge.explorer.nervos.org/transaction/" + encodeURIComponent(value)}
      target="_blank" rel="noopener noreferrer" aria-label="View on explorer" title="View on explorer">
      <span className={profile.explorerIcon} aria-hidden="true"/>
    </a>}
    {notice && <span role="status">{notice}{notice !== "Copied" && <code>{value}</code>}</span>}
  </div>;
}

function PoolSource({pool, link}: {pool: Source; link?: boolean}) {
  return <div className={styles.source}>
    <strong>{link ? <Link prefetch={false} href={"/revamp/campaign/" + encodeURIComponent(pool.campaignId)}>
      {pool.campaignTitle}</Link> : pool.campaignTitle}</strong>
    <code title={pool.id}>{poolId(pool.id)}</code>
  </div>;
}

type PoolTableProps = {
  compact: boolean;
  pools: ManagedPool[];
  disabled: boolean;
  onReview: (selected: ManagedPool[], mode: RecoveryMode) => void;
};

export function PoolTable({compact, pools, disabled, onReview}: PoolTableProps) {
  const eligible = pools.filter(pool => pool.concluded && full(pool));
  const actions = !compact || pools.some(pool => pool.concluded);
  return <>
    <div className={styles.heading}>
      {compact ? <h3>Reward pools</h3> : <h2>Available to recover</h2>}
      {!compact && eligible.length > 0 && <RevampButton size="small" disabled={disabled}
        onClick={() => onReview(eligible.slice(0, MAX_BATCH), "all")}>
        {eligible.length > MAX_BATCH ? "Recover first " + MAX_BATCH + " pools" : "Recover all CKB"}
      </RevampButton>}
    </div>
    {!compact && eligible.length > MAX_BATCH &&
      <p>You can recover up to {MAX_BATCH} fully claimed pools per transaction. {eligible.length} are ready.</p>}
    {!pools.length ? <p>No reward pools available to recover.</p> : <>
      {!actions && <p>You can manage reward pools after the campaign is concluded.</p>}
      <table className={styles.pools} aria-label="Reward pools" data-compact={compact}>
        <thead><tr>
          {!compact && <><th scope="col">Campaign / Pool ID</th><th scope="col">Asset</th></>}
          <th scope="col">Unclaimed</th>
          <th scope="col">{compact && actions ? "Progress" : "Claim progress"}</th>
          {!compact && <th scope="col">Capacity</th>}
          {actions && <th scope="col">Action</th>}
        </tr></thead>
        <tbody>{pools.map(pool => <tr key={pool.id}>
          {!compact && <>
            <td><PoolSource pool={pool} link/></td>
            <td data-field="Asset"><span className={styles.asset}>
              <FigmaIcon name={pool.asset === "points" ? "trophy" : pool.asset === "ckb" ? "ckb" : "udt"} size={16}/>
              {assetName[pool.asset]}</span></td>
          </>}
          <td data-field="Unclaimed"><div className={styles.source}>{reward(pool.asset, pool.remaining)}
            {compact && <code title={pool.id}>{poolId(pool.id)}</code>}</div></td>
          <td data-field="Claim progress"><RevampTag pill tone={full(pool) ? "green" : "amber"}>
            {pool.claimed}/{pool.total} claimed
          </RevampTag></td>
          {!compact && <td data-field="Capacity">{ckb(pool.storage)}</td>}
          {actions && <td>{!pool.concluded ? "After conclusion" : full(pool)
            ? <button type="button" className={styles.action} disabled={disabled}
                onClick={() => onReview([pool], "recover")}>Recover CKB</button>
            : open(pool) ? <button type="button" className={styles.action} data-force disabled={disabled}
                title="Unclaimed rewards will be permanently unavailable to contributors."
                onClick={() => onReview([pool], "force")}>Force recycle</button> : "Unavailable"}</td>}
        </tr>)}</tbody>
      </table>
    </>}
  </>;
}

function Contributors({pool, labels}: {pool: ManagedPool; labels?: ManagedPool}) {
  const lost = pool.total - pool.claimed;
  // The freshly prepared transaction supplies the amounts and claim status.
  // Verified display names from the initial read are presentation only.
  const names = new Map(labels?.members.map(m => [m.lockHash, m]));
  const members = pool.members.map(m => ({...names.get(m.lockHash), ...m}))
    .sort((a,b) => Number(a.claimed) - Number(b.claimed));
  return <>
    <p className={styles.warning} role="alert">After you recycle this pool, {lost} {lost === 1 ? "contributor" : "contributors"} will permanently lose the ability to claim their rewards.</p>
    <div>
      <div className={styles.line}><strong>Contributors by claim status</strong>
        <span>{pool.claimed}/{pool.total} claimed</span></div>
      <ul className={styles.members} data-scroll-inset tabIndex={0} aria-label="Contributors by claim status">
        {members.map(member => <li key={member.lockHash} className={styles.line}>
          <div className={styles.source}>
            {member.name && <strong>{member.name}</strong>}
            <code title={member.address || member.lockHash}>{short(member.address || member.lockHash)}</code>
          </div>
          <span>{reward(pool.asset, member.amount)}</span>
          <RevampTag pill tone={member.claimed ? "green" : "amber"}>{member.claimed ? "Claimed" : "Unclaimed"}</RevampTag>
        </li>)}
      </ul>
    </div>
  </>;
}

export function RecoveryReview({preview, labels, opener, onClose, onSign}: {
  preview: RecoveryPreview;
  labels?: ManagedPool;
  opener: HTMLElement | null;
  onClose: () => void;
  onSign: () => void;
}) {
  const {pools, mode, address, returnedCkb, tokenStorage, fee} = preview;
  const force = mode === "force";
  const pool = pools[0];
  return <RewardActionDialog
    title={force ? "Force recycle this pool?" : pools.length > 1
      ? "Recover CKB from " + pools.length + " pools?" : "Recover CKB from this pool?"}
    description={force ? "Review who will be affected before you continue."
      : pools.length > 1 ? "All rewards in these pools have been claimed. Only the CKB used for storage will return to your wallet."
      : "All " + assetName[pool.asset] + " rewards have been claimed. Recover the CKB used to store this pool."}
    busy={false} onClose={onClose} returnFocus={opener}>
    <div className={styles.review}>
      {force && <Contributors pool={pool} labels={labels}/>}
      <div className={styles.line}><span>Receiving wallet</span><Reference value={address}/></div>
      <div className={styles.breakdown}>
        <div className={styles.line}>
          <strong>{force && pool.asset === "ckb" ? "Total CKB returned" : "Total capacity returned"}</strong>
          <strong>{ckb(returnedCkb)}</strong>
        </div>
        {pools.map(item => <div key={item.id} className={styles.line}>
          <PoolSource pool={item}/>{!force && <span>{ckb(item.storage)}</span>}
        </div>)}
        {force && <>
          <div className={styles.line}><span>Storage capacity</span><span>{ckb(pool.storage)}</span></div>
          <div className={styles.line}><span>Unclaimed rewards</span><span>{reward(pool.asset, pool.remaining)}</span></div>
          {tokenStorage > 0n && <div className={styles.line}><span>Reserved for returned tokens</span><span>−{ckb(tokenStorage)}</span></div>}
        </>}
      </div>
    </div>
    <div className={ui.modalActions + " " + styles.footer}>
      <span>Network fee {ckb(fee)} included</span>
      <RevampButton danger={force} onClick={onSign}>Continue in wallet</RevampButton>
    </div>
  </RewardActionDialog>;
}

export function RecoveryStatus({receipt, busy, onCheck, onResume}: {
  receipt: PoolReceipt;
  busy: boolean;
  onCheck: () => void;
  onResume: () => void;
}) {
  const signed = receipt.status === "signed";
  return <div className={styles.status}>
    <strong>{receipt.mode === "force" ? "Force recycle" : "Recover CKB"} · {signed ? "Signature saved" : "Waiting for confirmation"}</strong>
    {signed && receipt.mode === "force" && <p className={styles.warning} role="alert">
      Submitting this transaction will permanently prevent contributors from claiming the remaining {reward(receipt.pools[0].asset, receipt.pools[0].remaining)}.
    </p>}
    {receipt.pools.map(pool => <PoolSource pool={pool} key={pool.id}/>)}
    <p>Expected return {ckb(receipt.returnedCkb)} · Network fee {ckb(receipt.fee)} included</p>
    <Reference value={receipt.txHash} transaction/>
    <p role="status">{signed ? "Submit the saved transaction to finish. No further signature is needed."
      : "Waiting for CKB confirmation. No further signature is needed."}</p>
    <div className={styles.line}>{signed && <RevampButton size="small" disabled={busy}
      onClick={onResume}>Submit saved transaction</RevampButton>}
      <RevampButton size="small" variant="secondary" disabled={busy} onClick={onCheck}>Check confirmation</RevampButton>
    </div>
  </div>;
}

export function RecoveryHistory({history, loading, retry}: {history: PoolReceipt[]; loading?: boolean; retry?: () => void}) {
  return <section className={styles.panel} aria-label="Recovery history">
    <h2>Recovery history</h2>
    {loading && <p role="status">Checking past recoveries on CKB…</p>}
    {retry && <div className={styles.line}>
      <p role="status">On-chain history is unavailable. Saved records may be incomplete.</p>
      <RevampButton variant="secondary" size="small" onClick={retry}>Retry history</RevampButton>
    </div>}
    {!history.length ? !loading && !retry && <p>No recoveries yet.</p> :
      <table className={styles.pools} aria-label="Recovery history">
        <thead><tr><th scope="col">Campaign / Pool ID</th><th scope="col">Recovered</th><th scope="col">Transaction ID</th></tr></thead>
        <tbody>{history.map(row => {
          const single = row.pools[0];
          const tokens = row.mode === "force" && single.asset !== "ckb";
          return <tr key={row.txHash}>
            <td>{row.pools.length === 1 ? <PoolSource pool={single} link/>
              : <details><summary>{row.pools.length} fully claimed pools</summary>
                {row.pools.map(pool => <PoolSource key={pool.id} pool={pool} link/>)}</details>}</td>
            <td data-field="Recovered">{row.status === "rejected" ? <span className={styles.failed}>Recovery failed</span> : <div className={styles.source}>
              <strong>{ckb(row.returnedCkb)}{tokens && " + " + reward(single.asset, single.remaining)}</strong>
              <span>{row.mode === "force" ? "Force recycled" : "Capacity recovered"}</span>
            </div>}</td>
            <td data-field="Transaction ID"><Reference value={row.txHash} transaction/></td>
          </tr>;
        })}</tbody>
      </table>}
  </section>;
}
