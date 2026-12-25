"use client";

import {useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode} from "react";
import {REWARD_QA_PROTOCOL} from "@/lib/revamp/reward-qa-scope";
import {withReviewDeadline} from "@/lib/revamp/review-request";
import {poolReadInterrupted, withPoolRead} from "@/lib/revamp/reward-pool-read-request";
import type {
  ManagedPool, PoolReceipt, PoolScope, PoolStage, RecoveryMode, RecoveryPreview,
} from "@/lib/revamp/reward-pool-model";
import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import {PoolTable, RecoveryHistory, RecoveryReview, RecoveryStatus} from "./reward-pool-views";
import {SigningProgress} from "./signing-progress";
import {RevampButton} from "./ui";
import profile from "./profile-workspace.module.css";
import campaign from "./contributor.module.css";
import styles from "./reward-pool-management.module.css";

type Props = PoolScope & {protocolHash?: string; standalone?: boolean; children?: ReactNode};
type View = {
  scope: PoolScope;
  pools: ManagedPool[];
  receipts: PoolReceipt[];
  chainHistory?: PoolReceipt[];
  historyError?: boolean;
  loading?: boolean;
  error?: string;
  busy?: boolean;
  preview?: {quote: RecoveryPreview; opener: HTMLElement | null};
  progress?: {mode: RecoveryMode; stage: PoolStage; hash?: string};
};

const title = {all: "Recover all CKB", recover: "Recover CKB", force: "Force recycle"};
const isActive = (row: PoolReceipt) => row.status === "pending" || row.status === "signed";
const explain = (e: unknown) => poolReadInterrupted(e)
  ? "The Testnet connection was interrupted. Check the recovery status before trying again."
  : e instanceof Error ? e.message : "Couldn’t verify these reward pools.";
const initial = (scope: PoolScope): View => ({scope, pools: [], receipts: [], loading: true});

export function RewardPoolManagement(props: Props) {
  if (process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA !== "1" || props.protocolHash !== REWARD_QA_PROTOCOL ||
      props.signer.client?.addressPrefix !== "ckt") return <>{props.children}</>;
  return <ScopedPools key={props.actor + ":" + (props.campaignId ?? "profile")} {...props}/>;
}

function ScopedPools({actor, signer, campaignId, children, standalone}: Props) {
  const scope = useMemo(() => ({actor, signer, campaignId}), [actor, signer, campaignId]);
  const [snapshot, setSnapshot] = useState<View>(() => initial(scope));
  const view = snapshot.scope === scope ? snapshot : initial(scope);
  const [showPools, switchView] = useState(false);
  const [reload, refresh] = useState(0);
  const mounted = useRef<PoolScope | null>(null);
  const running = useRef<PoolScope | null>(null);
  const current = () => mounted.current === scope;
  const patch = (change: Partial<View>) => {
    if (current()) setSnapshot(old => old.scope === scope ? {...old, ...change} : old);
  };

  useEffect(() => {
    mounted.current = scope;
    return () => { mounted.current = null; };
  }, [scope]);

  useEffect(() => {
    let active = true;
    const valid = () => active && mounted.current === scope;
    setSnapshot(old => old.scope !== scope ? initial(scope) : {...old, loading: true, error: undefined});
    // A saved, unconfirmed submission must stay checkable even if a pool is
    // already spent or its indexer is lagging. Read the receipt independently.
    const load = async () => {
      const {listRecoveries} = await import("@/lib/revamp/reward-pool-action");
      if (!valid()) return;
      const receipts = listRecoveries(scope).filter(row => row.actor === scope.actor &&
        (!scope.campaignId || row.pools.some(p => p.campaignId === scope.campaignId)));
      setSnapshot(old => old.scope === scope ? {...old, receipts} : old);
      const {readManagedPools} = await import("@/lib/revamp/reward-pool-reader");
      const pools = await withPoolRead(scope, valid, guard => readManagedPools(scope, guard));
      if (!valid()) return;
      const scoped = pools.filter(pool => !scope.campaignId || scope.campaignId === pool.campaignId);
      setSnapshot(old => old.scope === scope ? {...old, pools: scoped, loading: false} : old);
    };
    void load().catch(error => {
      if (valid()) setSnapshot(old => old.scope === scope ? {...old, loading: false, error: explain(error)} : old);
    });
    return () => { active = false; };
  }, [scope, reload]);

  const {pools, receipts, loading, busy, error, progress, preview} = view;
  const pending = receipts.find(isActive);
  // Cross-browser history is independent of the live pool list. A slow
  // indexer must never disable a valid review or auto-submit a saved draft.
  const [historyAttempt, retryHistory] = useState(0);
  useEffect(() => {
    if (scope.campaignId) return;
    let active = true;
    const valid = () => active && mounted.current === scope;
    const load = async () => {
      const {readRecoveryHistory} = await import("@/lib/revamp/reward-pool-history");
      if (!valid()) return;
      const rows = await withReviewDeadline(
        guard => readRecoveryHistory(scope, guard), 60_000, "Recovery history timed out.", valid
      );
      if (!valid()) return;
      setSnapshot(old => old.scope === scope ? {...old, historyError:false,
        chainHistory:rows.filter(row => row.actor === scope.actor && row.status === "confirmed")} : old);
    };
    void load().catch(() => {
      if (valid()) setSnapshot(old => old.scope === scope ? {...old, historyError:true} : old);
    });
    return () => {active = false;};
  }, [scope, reload, historyAttempt]);
  const history = Array.from(new Map([
    ...receipts.filter(row => !isActive(row)), ...(view.chainHistory ?? []),
  ].map(row => [row.txHash, row])).values()).sort((a,b) => b.createdAt - a.createdAt);
  const retryHistoryRead = () => {
    patch({historyError:false, chainHistory:undefined});
    retryHistory(n => n + 1);
  };
  const compact = !!campaignId;
  const disabled = !!(busy || loading || error || preview || pending);

  async function review(selected: ManagedPool[], mode: RecoveryMode) {
    if (disabled || running.current === scope || !current()) return;
    running.current = scope;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    patch({busy: true, progress: {mode, stage: "preparing"}});
    try {
      const {prepareRecovery} = await import("@/lib/revamp/reward-pool-action");
      if (!current()) return;
      const quote = await withPoolRead(scope, current, guard => prepareRecovery(scope, selected, mode, guard));
      if (quote.mode !== mode || !selected.length || quote.pools.length !== selected.length ||
          selected.some((item, index) => !item.concluded || item.id !== quote.pools[index]?.id)) {
        throw Error("The selected pools changed. Refresh them and review again.");
      }
      patch({preview: {quote, opener}, progress: undefined});
    } catch (e) {
      patch({error: explain(e), progress: undefined});
    } finally {
      if (running.current === scope) running.current = null;
      patch({busy: false});
    }
  }

  async function transact(action: "submit" | "resume" | "check", quiet = false) {
    const mode = action === "submit" ? preview?.quote.mode : pending?.mode;
    if (!mode || busy || running.current === scope || !current()) return;
    running.current = scope;
    const update = (stage: PoolStage) => patch({progress: {mode, stage, hash: pending?.txHash}});
    if (!quiet) {
      patch({busy: true, error: undefined, preview: undefined});
      update(action === "submit" ? "preparing" : action === "resume" ? "submitting" : "confirming");
    }
    try {
      const api = await import("@/lib/revamp/reward-pool-action");
      if (!current()) return;
      const result = action === "submit" ? await api.submitRecovery(scope, preview!.quote, current, update)
        : action === "resume" ? await api.resumeRecovery(scope, pending!, current, update)
        : await withReviewDeadline(guard => api.checkRecovery(scope, pending!, guard), 30_000,
            "The confirmation check timed out. Your transaction is saved.", current);
      if (result.actor !== actor || (pending && result.txHash !== pending.txHash)) {
        throw Error("Your recovery record changed. Refresh to check the saved transaction.");
      }
      const confirmed = result.status === "confirmed";
      const rejected = result.status === "rejected";
      patch({
        receipts: [result, ...receipts.filter(row => row.txHash !== result.txHash)],
        ...(quiet && !confirmed && !rejected ? {} : {progress: rejected || result.status === "signed" ? undefined
          : {mode, stage: confirmed ? "confirmed" : "confirming", hash: result.txHash}}),
        error: rejected ? "Recovery failed. Refresh the pools before trying again." : undefined,
        loading: confirmed,
        pools: confirmed ? pools.filter(item => !result.pools.some(p => p.id === item.id)) : pools,
      });
      if (confirmed && current()) refresh(n => n + 1);
    } catch (e) {
      // A failure can occur *after* signing. Re-read persisted receipts before
      // allowing another review. Never retry a signature or broadcast on mount.
      let saved = receipts;
      if (current()) {
        try {
          const api = await import("@/lib/revamp/reward-pool-action");
          const latest = api.listRecoveries(scope).filter(row => row.actor === actor);
          if (latest.some(isActive)) saved = latest;
        } catch { /* The explicit refresh re-checks storage before enabling actions. */ }
      }
      patch({receipts: saved, error: explain(e), progress: undefined});
    } finally {
      if (running.current === scope) running.current = null;
      patch({busy: false});
    }
  }

  // Only watch submitted transactions. Signed drafts require an explicit
  // decision to submit, even after a reload or a lost wallet connection.
  const poll = useEffectEvent(() => {
    if (!busy && !loading && !error && !document.hidden) void transact("check", true);
  });
  useEffect(() => {
    if (pending?.status !== "pending" || (!compact && !showPools)) return;
    let remaining = 20;
    const timer = setInterval(() => {
      poll();
      if (--remaining === 0) clearInterval(timer);
    }, 6_000);
    return () => clearInterval(timer);
  }, [scope, pending?.txHash, pending?.status, compact, showPools]);

  const retry = error && <div className={styles.issue}>
    <p role="alert">{error}</p>
    <RevampButton variant="secondary" size="small" disabled={busy || loading}
      onClick={() => refresh(n => n + 1)}>Refresh reward pools</RevampButton>
  </div>;
  const available = !!(pools.length || receipts.length || history.length);
  const loadingPools = loading && <LoadingSkeleton label="Checking reward pools…"/>;
  // Keep the existing funding and personal claim controls mounted while the
  // recycler check resolves. An in-progress wallet prompt must stay attached.
  const table = <section className={available ? styles.panel : styles.contents}
      aria-label={available ? compact ? "Reward management" : "Available to recover" : undefined}>
    {compact && available && <h2>Reward management</h2>}
    {compact && children && <div className={available ? styles.funding : styles.contents}>{children}</div>}
    {pending && <RecoveryStatus receipt={pending} busy={!!busy}
      onCheck={() => transact("check")} onResume={() => transact("resume")}/>}
    {retry}
    {loadingPools}
    {available && <PoolTable compact={compact} pools={pools} disabled={disabled} onReview={review}/>}
  </section>;
  if (standalone && !available && !error) return null;
  return <>
    {compact ? standalone ? <aside className={campaign.summaryColumn} aria-label="Campaign details">{table}</aside> : table
      : <>
        {available && <div className={profile.segmented} role="group" aria-label="Reward views">
          <button type="button" aria-pressed={!showPools} disabled={busy} onClick={() => switchView(false)}>My rewards</button>
          <button type="button" aria-pressed={showPools} disabled={busy} onClick={() => switchView(true)}>Reward pools</button>
        </div>}
        <div className={styles.personal} hidden={showPools && available}>{children}</div>
        {!available && (retry || loadingPools)}
        {!available && !loading && !error && view.historyError &&
          <RevampButton variant="secondary" size="small" onClick={retryHistoryRead}>Retry recovery history</RevampButton>}
        {showPools && available && <>{table}<RecoveryHistory history={history}
          loading={!view.chainHistory && !view.historyError} retry={view.historyError ? retryHistoryRead : undefined}/></>}
      </>}
    {preview && <RecoveryReview preview={preview.quote} opener={preview.opener}
      labels={pools.find(p => p.id === preview.quote.pools[0].id)}
      onClose={() => patch({preview: undefined})}
      onSign={() => transact("submit")}/>}
    {progress && <SigningProgress title={title[progress.mode]} stage={progress.stage}
      txHash={progress.hash} paused={!busy && !!pending} hasReceipt={!!progress.hash}
      detail={!busy && pending ? "Check confirmation on this page. No further signature needed." : undefined}
      onClose={busy ? undefined : () => patch({progress: undefined})}/>}
  </>;
}
