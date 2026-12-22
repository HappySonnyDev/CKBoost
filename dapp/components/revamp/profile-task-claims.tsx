"use client";
import { useRewardSigning } from "./use-reward-signing";

import {useEffect, useId, useMemo, useRef, useState, type ReactNode} from "react";
import Link from "next/link";
import {ccc} from "@ckb-ccc/connector-react";
import {
  broadcastCompletionClaim, checkCompletionClaim, describeCompletionClaim, hasArchivedCompletionClaim, prepareCompletionClaim,
  readCompletionClaimReceipt, signCompletionClaim, type CompletionClaimPrepared, type CompletionClaimReceipt,
} from "@/lib/revamp/completion-claims";
import {claimSteps, readProfileMixedWinner, readTaskRewards, rewardLabel, type ClaimStep, type TaskReward} from "@/lib/revamp/profile-task-rewards";
import type {ProfileReadScope} from "@/lib/revamp/profile-model";
import {FigmaIcon} from "./figma-icon";
import {RevampButton} from "./ui";
import styles from "./profile-task-claims.module.css";

type Wallet = {signer: ccc.Signer; scope: ProfileReadScope; userId: string | null};
type View = {
  account: Wallet;
  rows?: TaskReward[];
  plan?: ClaimStep[];
  preview?: CompletionClaimPrepared;
  receipt?: CompletionClaimReceipt;
  lastHash?: ccc.Hex;
  status?: string;
  error?: string;
};
type Props = {
  scope: ProfileReadScope;
  userId: string | null;
  mixedParticipant?: boolean;
  onCount: (count: number) => void;
  onConfirmed: (receipt: CompletionClaimReceipt) => void;
};
const explain = (e: unknown) => e instanceof Error ? e.message : "Could not check the task rewards. Please try again.";
const explorer = (hash: string) => "https://pudge.explorer.nervos.org/transaction/" + hash;

// Returning from the wallet can remount Rewards. Keep only the selected pool
// identities in this tab. The signed receipt remains the sole transaction record.
const nextKey = (scope: ProfileReadScope) =>
  ["ckboost:task-claim-next:v1", scope.protocolHash, scope.lockHash].join(":");
// A remount in the same tab must wait for the wallet before reading the receipt.
// The promise carries no signature or transaction data.
const signing = new Map<string, Promise<void>>();
const poolKey = (p: ClaimStep["pools"][number]) =>
  [p.outPoint.txHash, p.outPoint.index, p.asset, p.amount, p.recycler].join(":");
const selection = (steps: ClaimStep[]) => steps.flatMap(step => step.pools.map(poolKey));

function rememberNext(scope: ProfileReadScope, preview?: CompletionClaimPrepared, plan?: ClaimStep[]) {
  try {
    const key = nextKey(scope);
    if (!preview || !plan || plan.length < 2) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify({hash:preview.transactionHash, pools:selection(plan.slice(1))}));
  } catch { /* Optional. The user can always select the remaining row again. */ }
}

function nextClaims(scope: ProfileReadScope, rows: TaskReward[], receipt?: CompletionClaimReceipt, plan?: ClaimStep[]) {
  let keys = plan && selection(plan.slice(1));
  if (!keys) {
    try {
      const hint = JSON.parse(sessionStorage.getItem(nextKey(scope)) ?? "null");
      if (typeof hint?.hash !== "string" || !Array.isArray(hint.pools)) return;
      if (receipt ? hint.hash !== receipt.transactionHash : !hasArchivedCompletionClaim(scope.lockHash, hint.hash)) return;
      keys = hint.pools;
    } catch { return; }
  }
  // Only fresh, unchanged pools can be offered for another explicit review.
  if (!keys?.length) return;
  const live = new Map(rows.flatMap(row => row.pools.map(pool => [poolKey(pool), pool] as const)));
  if (keys.length > live.size || new Set(keys).size !== keys.length) {
    rememberNext(scope);
    return;
  }
  const pools = keys.flatMap(key => live.get(key) ?? []);
  if (pools.length !== keys.length) {
    rememberNext(scope);
    return;
  }
  return claimSteps([{pools}]);
}

function RewardRows({rows, disabled, select, children}: {
  rows: TaskReward[];
  disabled: boolean;
  select: (row: TaskReward) => void;
  children?: ReactNode;
}) {
  const hintId = useId();
  const [tip, setTip] = useState<"closed" | "peek" | "pinned">("closed");
  const info = tip !== "closed";
  return <div className={styles.table} role="table" aria-label="Available rewards">
    <div role="row" className={styles.head}>
      <span role="columnheader">Source</span>
      <span role="columnheader">Rewards
        <button type="button" className={styles.info} aria-label="About claimable rewards" aria-expanded={info} aria-describedby={info ? hintId : undefined}
          onMouseEnter={() => setTip(value => value === "closed" ? "peek" : value)}
          onMouseLeave={() => setTip(value => value === "peek" ? "closed" : value)}
          onFocus={event => {if (event.currentTarget.matches(":focus-visible")) setTip("peek");}}
          onBlur={() => setTip("closed")}
          onClick={() => setTip(value => value === "pinned" ? "closed" : "pinned")}
          onKeyDown={event => {if (event.key === "Escape") setTip("closed");}} />
        <span id={hintId} className={styles.hint} role="tooltip" data-open={info}>
          The organizer pays Mainnet CKB bonuses separately. Only the Testnet rewards listed here are claimable.
        </span>
      </span>
      <span role="columnheader" className="sr-only">Action</span>
    </div>
    {children}
    {rows.map(row => <div role="row" key={row.hash} className={styles.row}>
      <div role="cell" className={styles.source}>
        {row.campaignId ? <Link prefetch={false} href={"/revamp/campaign/" + row.campaignId}>{row.title}</Link>
          : <a href={explorer(row.hash)} target="_blank" rel="noopener noreferrer">{row.title}</a>}
        <span>{row.subtitle}</span>
      </div>
      <div role="cell"><div className={styles.amounts}>
        {row.pools.map(pool => <span key={String(pool.outPoint.index)}>
          <FigmaIcon name={pool.asset === "points" ? "trophy" : pool.asset === "ckb" ? "ckb" : "udt"} size={16} />
          {rewardLabel(pool.asset, pool.amount)}
        </span>)}
      </div></div>
      <div role="cell"><button type="button" className={styles.claim} disabled={disabled} data-claim-focus={row.hash} onClick={() => select(row)}
        aria-label={`Claim rewards for ${row.title} · ${row.subtitle}`}>
        Claim
      </button></div>
    </div>)}
  </div>;
}

export function ProfileTaskClaims({scope, userId, mixedParticipant, onCount, onConfirmed}: Props) {
  const signer = ccc.useSigner();
  const {client} = ccc.useCcc();
  const account = useMemo(() => signer && signer.client === client ? {signer, scope, userId} : null, [signer, client, scope, userId]);
  const claimSigning = useRewardSigning(account);
  const active = useRef(account);
  active.current = account;
  const running = useRef<Wallet | null>(null);
  const [view, setView] = useState<View>();
  const [busy, setBusy] = useState<Wallet | null>(null);
  const [attempt, setAttempt] = useState(0);
  const state = view?.account === account ? view : undefined;
  const {rows, receipt, preview, plan, lastHash, error, status} = state ?? {};
  const review = receipt ?? preview;
  const current = () => active.current === account;
  const panel = useRef<HTMLElement>(null);
  const reviewOrigin = useRef("all");
  const focusRequest = useRef<{account: Wallet; trigger: Element | null; restore?: boolean} | null>(null);

  // The initiating button becomes disabled or disappears during each step. Follow
  // explicit actions only, without stealing focus from someone who moved away.
  useEffect(() => {
    const request = focusRequest.current;
    if (!request || busy === account) return;
    if (request.account !== account) { focusRequest.current = null; return; }
    if (!rows && !receipt && !error) return;
    focusRequest.current = null;
    if (document.activeElement !== document.body && document.activeElement !== request.trigger) return;
    const target = receipt ? "check" : error ? "error" : preview ? "review"
      : request.restore ? reviewOrigin.current : plan?.length ? "next" : status ? "status" : "all";
    const options = panel.current?.querySelectorAll<HTMLElement>("[data-claim-focus]");
    const candidate = Array.from(options ?? []).find(el => el.dataset.claimFocus === target);
    (candidate ?? panel.current?.querySelector("h2"))?.focus();
  }, [account, busy, error, plan, preview, receipt, rows, status]);

  useEffect(() => {
    active.current = account;
    let stopped = false;
    const valid = () => !stopped && active.current === account;
    if (account) {
      setView({account});
      void (async () => {
        try {
          const pending = signing.get(nextKey(scope));
          if (pending) {
            await pending;
            if (!valid()) return;
          }
          const saved = readCompletionClaimReceipt(scope.lockHash);
          if (saved) {
            setView({account, receipt: saved});
            return;
          }
          const data = await readTaskRewards(account.signer, scope, userId, valid);
          if (valid()) setView({account, rows: data, plan: nextClaims(scope, data)});
        } catch (e) {
          if (valid()) setView({account, error: explain(e)});
        }
      })();
    }
    return () => { stopped = true; active.current = null; };
  }, [account, attempt, scope, userId]);
  const [winner, setWinner] = useState<{account: Wallet; data?: Awaited<ReturnType<typeof readProfileMixedWinner>>; error?: boolean}>();
  const bonus = mixedParticipant && winner?.account === account ? winner : undefined;
  const checkingBonus = !!(mixedParticipant && userId && !bonus);
  const prize = bonus?.data;
  useEffect(() => {
    setWinner(undefined);
    if (!account || !mixedParticipant || !userId) return;
    let stopped = false;
    const valid = () => !stopped && active.current === account;
    void readProfileMixedWinner(account.signer, scope, userId, valid).then(data => {
      if (valid()) setWinner({account, data});
    }, () => {
      if (valid()) setWinner({account, error:true});
    });
    return () => { stopped = true; };
  }, [account, mixedParticipant, scope, userId, attempt]);
  // A saved transaction blocks further claims even before the next page load.
  useEffect(() => { onCount(receipt ? 0 : (rows?.length ?? 0) + (prize && !prize.pending ? 1 : 0)); }, [onCount, rows, prize, receipt]);

  async function run(action: (signer: ccc.Signer, wallet: Wallet) => Promise<void>) {
    if (!account || !current() || running.current) return;
    running.current = account;
    focusRequest.current = {account, trigger: document.activeElement};
    setBusy(account);
    claimSigning.show("preparing");
    setView(prev => ({...prev, account, error: undefined, status: undefined}));
    try {
      const address = await account.signer.getRecommendedAddressObj();
      if (!current()) return;
      if (!address.script.eq(scope.walletLock) || address.script.hash() !== scope.lockHash) {
        setView({account, error: "The wallet changed. Reopen this profile."});
        return;
      }
      await action(account.signer, account);
    } catch (e) {
      if (!current()) return;
      let saved: CompletionClaimReceipt | null;
      try { saved = readCompletionClaimReceipt(scope.lockHash); }
      catch (recovery) { setView({account, error: explain(recovery)}); return; }
      // A failure after signing must never re-enable another signing request.
      setView(prev => ({...prev, account, status: undefined, error: explain(e), preview: undefined,
        plan: saved && saved.transactionHash !== (prev?.receipt ?? prev?.preview)?.transactionHash ? undefined : prev?.plan,
        receipt: saved ?? prev?.receipt}));
    } finally {
      running.current = null;
      if (current()) setBusy(null);
    }
  }

  function prepare(steps: ClaimStep[], origin: string) {
    void run(async (wallet, account) => {
      reviewOrigin.current = origin;
      const first = steps[0];
      if (!first || !rows) return;
      const saved = readCompletionClaimReceipt(scope.lockHash);
      if (saved) { setView({account, receipt: saved}); return; }
      setView({account, rows, plan: steps, status: "Preparing your claim…"});
      const selected = first.pools.map(p => p.outPoint);
      const prepared = await prepareCompletionClaim(wallet, first.asset, current, selected);
      if (!current()) return;
      if (prepared.actorLockHash !== scope.lockHash || prepared.asset !== first.asset || prepared.amountUnits !== String(first.amount) ||
          prepared.pools.length !== selected.length || !selected.every(point => prepared.pools.some(p => point.eq(p.outPoint)))) {
        throw Error("The selected rewards changed. Refresh your rewards before signing.");
      }
      setView({account, rows, plan: steps, preview: prepared});
    });
  }

  function submit() {
    void run(async (wallet, account) => {
      let saved = readCompletionClaimReceipt(scope.lockHash);
      if (saved && (!receipt || receipt.transactionHex !== saved.transactionHex || receipt.phase !== saved.phase)) {
        setView({account, receipt: saved});
        return;
      }
      if (!saved) {
        if (!preview || receipt || preview.actorLockHash !== scope.lockHash) throw Error("Review your claim before signing.");
        setView({account, rows, plan, preview, status: "Confirm the claim in your wallet."});
        const key = nextKey(scope);
        if (signing.has(key)) throw Error("A claim is already waiting for this wallet.");
        const request = signCompletionClaim(wallet, preview, current, undefined, claimSigning.wallet);
        signing.set(key, request.then(() => undefined, () => undefined));
        try {
          saved = await request;
        } finally {
          signing.delete(key);
          // A wallet rejection must leave the previous confirmed selection intact.
          // A scope change can throw after the new signature was already saved.
          const recorded = saved ?? readCompletionClaimReceipt(scope.lockHash);
          if (recorded?.actorLockHash === scope.lockHash && recorded.transactionHash === preview.transactionHash) {
            rememberNext(scope, preview, plan);
          }
        }
      }
      if (!current()) return;
      if (saved.phase === "signed") {
        setView({account, rows, plan, receipt: saved, status: "Submitting your signed claim…"});
        claimSigning.show("submitting");
        saved = await broadcastCompletionClaim(wallet, scope.lockHash, current);
      }
      if (current()) setView({account, rows, plan, receipt: saved, status: "Claim submitted. Check for six confirmations."});
    });
  }

  function confirm() {
    void run(async (wallet, account) => {
      if (!receipt) return;
      claimSigning.show("confirming");
      const result = await checkCompletionClaim(wallet.client, receipt, current, localStorage);
      if (!current()) return;
      if (result.status !== "confirmed" || !(result.confirmations >= 6)) {
        const status = result.status === "rejected" ? "The node rejected this transaction. Keep the receipt for review."
          : "Awaiting confirmation (" + result.confirmations + "/6). No new signature is needed.";
        setView({account, rows, plan, receipt, status});
        return;
      }
      const lastHash = receipt.transactionHash;
      setView({account, lastHash, status: "Claim confirmed. Refreshing rewards…"});
      onConfirmed(receipt);
      const data = await readTaskRewards(wallet, scope, userId, current);
      if (!current()) return;
      const remaining = nextClaims(scope, data, receipt, plan);
      setView({account, rows: data, lastHash, plan: remaining,
        status: !remaining && data.length ? "Claim confirmed. Select a remaining reward to review it." : "Claim confirmed."});
    });
  }

  if (!account) return <p role="status">Connect your current Testnet wallet to check available rewards.</p>;
  const refresh = (restore = false) => {
    focusRequest.current = {account, trigger: document.activeElement, restore};
    setAttempt(n => n + 1);
  };
  const pending = busy === account;
  const details = review && describeCompletionClaim(review);
  const inProgress = Boolean(review || pending);
  // The winner pool has its own receipt. Keep both recovery paths available
  // without opening a new claim while a task transaction is outstanding.
  const recoverWinner = receipt && prize?.pending && !pending;
  const tx = receipt?.transactionHash ?? lastHash;
  const next = plan?.length && !review && !pending && !error ? plan[0] : null;
  if (rows?.length === 0 && !tx && !error && !prize && !bonus?.error && !checkingBonus) return <section ref={panel} className={styles.panel} aria-label="Available to claim">
    <div className={styles.empty}>
      <h2 tabIndex={-1}>Available to claim</h2>
      <p>You’re caught up with your task rewards{bonus?.data === null ? " and winner bonuses" : ""}.</p>
    </div>
  </section>;
  return <section ref={panel} className={styles.panel} aria-label="Available to claim" aria-busy={pending || checkingBonus}>
    {claimSigning.progress("Claim task rewards", pending, receipt, !!lastHash, error)}
    <div className={styles.heading}>
      <h2 tabIndex={-1}>Available to claim</h2>
      {!!rows?.length && <RevampButton size="small" data-claim-focus="all" disabled={inProgress} onClick={() => prepare(claimSteps(rows), "all")}>{prize || checkingBonus || bonus?.error ? "Claim all task rewards" : "Claim all"}</RevampButton>}
    </div>
    {(prize || !!rows?.length) && <RewardRows rows={rows ?? []} disabled={inProgress}
      select={row => prepare(claimSteps([row]), row.hash)}>
      {prize && <div role="row" className={styles.row}>
        <div role="cell" className={styles.source}>
          <Link prefetch={false} href={"/revamp/campaign/" + prize.id}>{prize.title}</Link>
          <span>Winner bonus · Place {prize.rank}</span>
        </div>
        <div role="cell"><div className={styles.amounts}>
          {prize.points > 0n && <span><FigmaIcon name="trophy" size={16}/>{rewardLabel("points", prize.points)}</span>}
          <span><FigmaIcon name="ckb" size={16}/>{rewardLabel("ckb", prize.native)}</span>
        </div></div>
        <div role="cell">
          {((!inProgress && (rows || prize.pending)) || recoverWinner) && <Link prefetch={false} className={styles.claim} href={`/revamp/rewards/qa/${prize.id}/token-claims?asset=points`}>
            {recoverWinner ? "Check winner confirmation" : prize.pending ? "Check confirmation" : "Claim winner bonus"}
          </Link>}
        </div>
      </div>}
    </RewardRows>}
    {bonus?.error && !inProgress && <div className={styles.actions}>
      <span role="alert">Could not verify the winner bonus.</span>
      <RevampButton size="small" variant="secondary" onClick={() => setAttempt(n => n + 1)}>Refresh winner bonus</RevampButton>
    </div>}
    {!review && (!rows || checkingBonus) && !status && !error && <p role="status">Checking your rewards…</p>}
    {review && details && <div className={styles.review} aria-label="Review reward claim" role="group">
      <strong data-claim-focus="review" tabIndex={-1}>{receipt ? "Claim transaction" : "Review claim"} · {rewardLabel(review.asset, BigInt(review.amountUnits))}</strong>
      {(plan?.length ?? 0) > 1 && <p>Each transaction needs a separate signature. Remaining after this one · {plan!.slice(1).map(s => rewardLabel(s.asset, s.amount)).join(", ")}</p>}
      <p>Recipient · <code>{details.address}</code></p>
      <p>Additional storage · {ccc.fixedPointToString(BigInt(review.newStorageShannons))} tCKB</p>
      <p>Network fee · {ccc.fixedPointToString(BigInt(review.feeShannons))} tCKB</p>
      <div className={styles.actions}>
        {!receipt && <RevampButton variant="secondary" size="small" disabled={pending} onClick={() => refresh(true)}>Cancel</RevampButton>}
        {receipt?.phase !== "broadcast-attempted" && <RevampButton loading={pending} size="small" onClick={submit}>{receipt ? "Submit saved signature" : "Continue to wallet"}</RevampButton>}
        {receipt && <RevampButton variant="secondary" size="small" disabled={pending} data-claim-focus="check" onClick={confirm}>Check confirmation</RevampButton>}
      </div>
    </div>}
    {!pending && status && <p role="status" data-claim-focus="status" tabIndex={-1}>{status}</p>}
    {tx && <a className={styles.tx} target="_blank" rel="noopener noreferrer" href={explorer(tx)}>View transaction · {tx}</a>}
    {error && <p data-claim-focus="error" tabIndex={-1} className={styles.error} role="alert">{error}</p>}
    {error && !receipt && <RevampButton variant="secondary" disabled={pending} size="small" onClick={() => refresh()}>Refresh rewards</RevampButton>}
    {next && <RevampButton size="small" data-claim-focus="next" onClick={() => prepare(plan!, "next")}>Review next claim · {rewardLabel(next.asset, next.amount)}</RevampButton>}
  </section>;
}
