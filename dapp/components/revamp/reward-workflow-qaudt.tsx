"use client";
import { useRewardSigning } from "./use-reward-signing";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ccc } from "@ckb-ccc/connector-react";
import {
  readWorkflowQaudt,
  prepareWorkflowQaudt,
  describeWorkflowQaudtClaim,
  workflowQaudtAction,
  type WorkflowQaudtPrepared,
  type WorkflowQaudtOperation,
} from "@/lib/revamp/reward-workflow-qaudt";
import { workflowTokenLabel, type WorkflowTokenKind } from "@/lib/revamp/reward-workflow-token";
import { workflowReserved, workflowTotals } from "@/lib/revamp/reward-workflow-codec";
import { REVIEW_SCAN_TIMEOUT_MS, withReviewDeadline } from "@/lib/revamp/review-request";
import {
  TokenFeedback,
  WorkflowTokenNav,
  requireToken,
  sameTokenReceipt,
  tokenAddress,
  tokenAmount,
  tokenHref,
  useTokenReceipts,
} from "./reward-workflow-token-ui";
import { RevampSiteShell } from "./site-shell";
import { RevampButton, RevampInput, RevampSelect } from "./ui";
import styles from "./reward-qa-workspace.module.css";

const message = (e: unknown) => (e instanceof Error ? e.message : "The reward action could not be completed.");
type Loaded = Awaited<ReturnType<typeof readWorkflowQaudt>>;
const nativeAmount = (value: string | bigint) => `${ccc.fixedPointToString(BigInt(value))} tCKB`;
function bonusAmount(points: string | bigint, kind: WorkflowTokenKind, native?: string | bigint) {
  const units = tokenAmount(points, kind);
  return native === undefined ? units : `${nativeAmount(native)} · ${units}`;
}
function winnerAmount(points: string | bigint, kind: WorkflowTokenKind, native?: string | bigint) {
  if (native !== undefined && BigInt(native) > 0n && BigInt(points) === 0n) return nativeAmount(native);
  return bonusAmount(points, kind, native);
}
export function RewardWorkflowQaudt({
  campaignTypeId,
  mode = "actions",
  tokenKind = "qaudt",
}: {
  campaignTypeId: string;
  mode?: "actions" | "claims";
  tokenKind?: WorkflowTokenKind;
}) {
  const signer = ccc.useSigner(),
    { client, open } = ccc.useCcc();
  const asset = workflowTokenLabel(tokenKind),
    claims = mode === "claims";
  const [attempt, setAttempt] = useState(0),
    [loaded, setLoaded] = useState<{ scope: object; data: Loaded } | null>(null),
    [prepared, setPrepared] = useState<WorkflowQaudtPrepared | null>(null);
  const [quest, setQuest] = useState(""),
    [deposit, setDeposit] = useState("10"),
    [loading, setLoading] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState<{ confirmed: boolean; text: string } | null>(null);
  const active = useRef({ signer, client, campaignTypeId, attempt, mode, tokenKind }),
    mounted = useRef(true),
    running = useRef(false);
  if (
    active.current.signer !== signer ||
    active.current.client !== client ||
    active.current.campaignTypeId !== campaignTypeId ||
    active.current.attempt !== attempt ||
    active.current.mode !== mode ||
    active.current.tokenKind !== tokenKind
  )
    active.current = { signer, client, campaignTypeId, attempt, mode, tokenKind };
  const scope = active.current,
    current = useCallback(() => mounted.current && active.current === scope, [scope]);
  const page = claims ? "token-claims" : "tokens";
  const signing = useRewardSigning(scope);
  const { action: receipt, recovery, restore } = useTokenReceipts(campaignTypeId, tokenKind, page, scope);
  const view = !recovery && loaded?.scope === scope ? loaded.data : null,
    preview = receipt ?? (view ? prepared : null);
  const mixed = tokenKind === "points" && (view?.mixed || preview?.nativeClaimShannons !== undefined);
  const nativeTotal = view?.mixed ? workflowTotals(view.state)[0] : 0n;
  const nativeReserved = view?.mixed ? workflowReserved(view.state).reduce((sum, row) => sum + row[0], 0n) : 0n;
  const title = (op: WorkflowQaudtOperation) =>
    op === "fund"
      ? `Deposit ${asset}`
      : op === "conclude"
      ? "Conclude without winners"
      : op === "claim"
      ? mixed ? "Claim winner bonus" : `Claim ${asset} winner bonus`
      : `Return unused ${asset}`;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    setNotice(null);
    setDeposit("10");
  }, [signer, campaignTypeId, tokenKind, mode]);
  useEffect(() => {
    let stopped = false;
    const guard = () => !stopped && current();
    setLoaded(null);
    setPrepared(null);
    setError("");
    setLoading(Boolean(signer));
    void (async () => {
      try {
        if (!signer) return;
        await withReviewDeadline(async (activeRead) => {
          const actor = (await signer.getRecommendedAddressObj()).script.hash();
          if (!activeRead() || restore(actor).blocked) return;
          const data = await readWorkflowQaudt(signer, campaignTypeId, activeRead, tokenKind);
          if (!activeRead()) return;
          requireToken(data, tokenKind);
          if (data.actor.hash() !== actor) throw Error("Wallet changed. Refresh token balances.");
          setLoaded({ scope, data });
          if (data.mixed) setDeposit("1");
          setQuest(String(data.state.quotas[0]?.quest ?? ""));
        }, REVIEW_SCAN_TIMEOUT_MS, "The balance check timed out. Refresh token balances.", guard);
      } catch (e) {
        if (guard()) setError(message(e));
      } finally {
        if (guard()) setLoading(false);
      }
    })();
    return () => {
      stopped = true;
    };
  }, [scope, signer, campaignTypeId, tokenKind, restore, current]);
  async function run(fn: () => Promise<void>, recoverSignature = false) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    signing.show("preparing");
    setError("");
    setNotice(null);
    try {
      await fn();
    } catch (e) {
      if (current()) {
        setPrepared(null);
        setError(message(e));
        if (signer && recoverSignature)
          try {
            const actor = (await signer.getRecommendedAddressObj()).script.hash();
            if (current()) restore(actor);
          } catch {
            /* Preserve the original recovery error. */
          }
      }
    } finally {
      running.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  function review(operation: WorkflowQaudtOperation) {
    void run(async () => {
      if (!signer || !view || preview || claims !== (operation === "claim")) return;
      const actor = view.actor.hash();
      const pending = restore(actor);
      if (pending.action || pending.results) throw Error("A saved action must be confirmed before another action.");
      const p = await withReviewDeadline((guard) => prepareWorkflowQaudt(
        signer,
        campaignTypeId,
        operation,
        operation === "fund" ? Number(quest) : 0,
        operation === "fund" ? deposit : "0",
        guard,
        ...(tokenKind === "points" ? ([tokenKind] as const) : ([] as const))
      ), REVIEW_SCAN_TIMEOUT_MS, "The review timed out. Check balances before trying again.", current);
      if (!current()) return;
      requireToken(p, tokenKind);
      if (p.actorLockHash !== actor || p.campaignTypeId !== campaignTypeId || p.operation !== operation)
        throw Error("The reviewed action changed. Refresh and review again.");
      if (operation === "claim" && view.mixed && (p.nativeClaimShannons !== String(view.nativeClaimable) ||
          p.amountUnits !== String(view.claimable)))
        throw Error("Your winner bonuses changed. Refresh and review again.");
      setPrepared(p);
    });
  }
  const samePage = preview && claims === (preview.operation === "claim");
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const reviewClaimButton = useRef<HTMLButtonElement>(null);
  const returnToClaim = useRef(false);
  const savedClaim = claims && receipt?.operation === "claim" ? receipt.transactionHash : undefined;
  useEffect(() => {
    // Balances inserted above a recovered claim change its scroll position.
    // A status update for the same receipt must not reset the reader to the top.
    const restored = savedClaim && !loading && document.activeElement === document.body;
    if ((prepared && !savedClaim) || restored) {
      reviewHeading.current?.focus({ preventScroll: true });
      reviewHeading.current?.scrollIntoView?.({ block: "start" });
    } else if (returnToClaim.current) {
      returnToClaim.current = false;
      reviewClaimButton.current?.focus();
    }
  }, [prepared, savedClaim, loading]);
  function submit() {
    void run(async () => {
      if (!signer || !preview || !samePage) return;
      const actor = (await signer.getRecommendedAddressObj()).script.hash();
      if (!current()) return;
      requireToken(preview, tokenKind);
      if (preview.actorLockHash !== actor) throw Error("Wallet changed. Refresh and review again.");
      const pending = restore(actor);
      if (pending.results || !sameTokenReceipt(pending.action, receipt))
        throw Error("A saved action appeared or changed after review. Reload its receipt.");
      let saved = pending.action;
      if (!saved) {
        if (!prepared || !view) throw Error("Review the action first.");
        saved = await workflowQaudtAction.sign(signer, prepared, current, undefined, signing.wallet);
        if (!current()) return;
        setPrepared(null);
      }
      requireToken(saved, tokenKind);
      const latest = restore(actor);
      if (
        saved.transactionHash !== preview.transactionHash ||
        latest.results ||
        !sameTokenReceipt(latest.action, saved)
      )
        throw Error("The saved action changed. Review its receipt before continuing.");
      if (saved.phase === "signed") {
        signing.show("submitting");
        await workflowQaudtAction.broadcast(signer, campaignTypeId, actor, current);
      }
      if (current()) {
        restore(actor);
        setNotice({ confirmed: false, text: "Transaction submitted. Check confirmation before the next step." });
      }
    }, true);
  }
  function confirm() {
    void run(async () => {
      if (!signer || !receipt) return;
      signing.show("confirming");
      const checkReceipt = () => {
        const latest = workflowQaudtAction.read(campaignTypeId, receipt.actorLockHash);
        if (!sameTokenReceipt(latest, receipt)) {
          setLoaded(null);
          restore(receipt.actorLockHash);
          throw Error("The saved action changed. Refresh balances and check the latest receipt.");
        }
      };
      const result = await withReviewDeadline(async (guard) => {
        checkReceipt();
        const status = await workflowQaudtAction.confirmation(signer.client, receipt, guard);
        if (!guard()) return;
        checkReceipt();
        if (status.status === "confirmed") {
          if (status.confirmations < 6) throw Error("Awaiting six confirmations. Keep the saved receipt.");
          await workflowQaudtAction.archiveConfirmed(signer.client, receipt, guard);
        }
        return status;
      }, REVIEW_SCAN_TIMEOUT_MS, "The confirmation check timed out. Keep the saved receipt and check again.", current);
      if (!current() || !result) return;
      if (result.status === "confirmed") {
        setNotice({ confirmed: true, text: `${title(receipt.operation)} confirmed.` });
        setPrepared(null);
        setAttempt((n) => n + 1);
      } else setNotice({
        confirmed: false,
        text: `${result.status} · ${result.confirmations}/6 confirmations. Keep the saved receipt.`,
      });
    });
  }
  function save() {
    if (!receipt) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(receipt, null, 2)], { type: "application/json" })),
      a = document.createElement("a");
    a.href = url;
    a.download = `${tokenKind}-reward-action.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const options =
    view?.snapshot
      .campaignData!.quests.filter((q) => view.state.quotas.some((v) => v.quest === Number(q.quest_id)))
      .map((q) => ({ value: String(q.quest_id), label: q.metadata.title })) ?? [];
  const claim = preview?.operation === "claim" ? describeWorkflowQaudtClaim(preview) : null;
  return (
    <RevampSiteShell>
      <main id="revamp-main" className={styles.main} data-deposit="">
        {signing.progress(preview ? title(preview.operation) : "Reward transaction", busy, receipt, notice?.confirmed, error)}
        <WorkflowTokenNav id={campaignTypeId} kind={tokenKind} page={page} mixed={mixed} />
        <div className={styles.heading}>
          <div>
            <h1>{claims ? title("claim") : `${asset} deposits and refunds`}</h1>
            <p>{view?.snapshot.campaignData!.metadata.title ?? "Separate quest reward pool"}</p>
          </div>
          <RevampButton variant="secondary" disabled={busy || loading} onClick={() => setAttempt((n) => n + 1)}>
            Refresh token balances
          </RevampButton>
        </div>
        {!signer && <RevampButton onClick={() => open()}>Connect wallet</RevampButton>}
        {loading && <p role="status">Loading current {asset} balances and permissions…</p>}
        {recovery || (error && <TokenFeedback error focus={claims}>{error}</TokenFeedback>)}
        {notice?.confirmed && (
          <TokenFeedback success focus={claims}>
            {view ? `${notice.text} Current balances are refreshed below.` : notice.text}
          </TokenFeedback>
        )}
        {view && (
          <section className={styles.panel}>
            <h2>Current quest reward balances</h2>
            <p>Total: {bonusAmount(view.total, tokenKind, mixed ? nativeTotal : undefined)}</p>
            <p>Reserved for unclaimed winners: {bonusAmount(view.reserved, tokenKind, mixed ? nativeReserved : undefined)}</p>
            <p>Unused: {bonusAmount(view.unused, tokenKind, mixed ? nativeTotal - nativeReserved : undefined)}</p>
            <p>Results: {view.state.concluded ? "Concluded" : "Open"}</p>
            <p>State storage: {nativeAmount(view.pool.cellOutput.capacity - nativeTotal)}</p>
            <p>
              Token escrow storage: {view.escrow ? ccc.fixedPointToString(view.escrow.cellOutput.capacity) : "0"} tCKB
            </p>
            <p>
              Storage is retained separately from rewards. These balances are independent of already-earned completion
              claim pools.
            </p>
          </section>
        )}
        {view && claims && (
          <section className={styles.panel}>
            <h2>Your frozen winner bonuses</h2>
            <p>Claimable now: {winnerAmount(view.claimable, tokenKind, view.mixed ? view.nativeClaimable : undefined)}</p>
            <p>
              Only the wallet locked in the published winner record can receive this bonus. Claims do not depend on
              current profile edits or reviewer rights. Up to 16 bonuses are included per claim.
            </p>
            {view.canClaim && !preview && (
              <div className={styles.actions}>
                <RevampButton ref={reviewClaimButton} disabled={busy} onClick={() => review("claim")}>
                  {mixed ? "Review winner claim" : `Review ${asset} winner claim`}
                </RevampButton>
              </div>
            )}
            {!view.canClaim && (
              <p>
                {view.state.concluded
                  ? mixed ? "No unclaimed winner bonus remains for this wallet." : `No unclaimed ${asset} winner bonus remains for this wallet.`
                  : "Publish and confirm the QA winner results before claiming."}
              </p>
            )}
          </section>
        )}
        {view && !claims && !preview && (
          <section className={styles.panel}>
            <h2>Next explicit action</h2>
            {view.canDeposit && (
              <>
                <label className={styles.label}>
                  Quest
                  <RevampSelect
                    label={`${asset} quest`}
                    value={quest}
                    options={options}
                    onValueChange={setQuest}
                    disabled={busy}
                  />
                </label>
                <label className={styles.label}>
                  Deposit {asset}
                  <RevampInput
                    aria-label={`${asset} deposit amount`}
                    value={deposit}
                    inputMode="numeric"
                    disabled={busy || view.mixed}
                    onChange={(e) => setDeposit(e.target.value)}
                  />
                </label>
              </>
            )}
            <div className={styles.actions}>
              {view.canDeposit && (
                <RevampButton disabled={busy || !quest} onClick={() => review("fund")}>
                  Review {asset} deposit
                </RevampButton>
              )}
              {view.canConclude && view.mixed && <Link href={`/revamp/campaign/${campaignTypeId}/review`}>Review submissions to publish winner bonuses →</Link>}
              {view.canConclude && !view.mixed && (
                <RevampButton variant="secondary" disabled={busy} onClick={() => review("conclude")}>
                  Review conclusion without winners
                </RevampButton>
              )}
              {view.canReclaim && (
                <RevampButton disabled={busy} onClick={() => review("reclaim")}>
                  Review unused {asset} return
                </RevampButton>
              )}
              {view.state.concluded && !view.canReclaim && (
                <p>
                  {view.unused === 0n
                    ? `No unused ${asset} remains. No refund signature is needed.`
                    : `Only the original owner with current Organizer/admin permission may return unused ${asset}.`}
                </p>
              )}
              {!view.state.concluded && !view.canDeposit && !view.canConclude && (
                <p>Your current permission is read only.</p>
              )}
            </div>
          </section>
        )}
        {preview && (
          <section className={styles.panel} aria-label={mixed && claim ? "Winner claim review" : `${asset} action review`}>
            <h2 ref={reviewHeading} tabIndex={-1} style={{scrollMarginTop:"6rem"}}>
              {receipt ? "Saved action" : title(preview.operation)}
            </h2>
            <dl className={styles.details}>
              <dt>Campaign</dt>
              <dd>{preview.campaignTitle}</dd>
              <dt>Action</dt>
              <dd>{title(preview.operation)}</dd>
              {preview.operation === "fund" && (
                <>
                  <dt>Recipient</dt>
                  <dd>
                    Quest {preview.quest} reward pool <code>{preview.campaignTypeId}</code>
                  </dd>
                </>
              )}
              {preview.operation === "reclaim" && (
                <>
                  <dt>Recipient</dt>
                  <dd>
                    Original owner <code>{tokenAddress(preview.actorLock)}</code>
                  </dd>
                </>
              )}
              <dt>Amount</dt>
              <dd>{winnerAmount(preview.amountUnits, tokenKind, preview.nativeClaimShannons)}</dd>
              <dt>{mixed ? "Points balance after" : "Balance after"}</dt>
              <dd>{tokenAmount(preview.balanceAfter, tokenKind)}</dd>
              <dt>{preview.operation === "claim" ? mixed ? "Points reserved before claim" : "Winner reserve before claim" : "Unclaimed winner reserve"}</dt>
              <dd>{tokenAmount(preview.reservedUnits, tokenKind)}</dd>
              <dt>New storage</dt>
              <dd>{ccc.fixedPointToString(BigInt(preview.newStorageShannons))} tCKB</dd>
              <dt>Network fee</dt>
              <dd>{ccc.fixedPointToString(BigInt(preview.feeShannons))} tCKB</dd>
            </dl>
            {claim && (
              <>
                <p>
                  These fixed winner bonuses will be marked claimed and paid to your locked recipient wallet. Unused
                  funds and other winners’ allocations remain in the pool.
                </p>
                <p>
                  Recipient <code>{claim.address}</code>
                </p>
                <ul className={styles.list}>
                  {claim.awards.map((w) => (
                    <li key={`${w.quest}:${w.user}`}>
                      Quest {w.quest} · {w.rank ? `Place ${w.rank}` : "Bonus"} · {winnerAmount(w.amountUnits, tokenKind, w.nativeShannons)}{" "}
                      <code>{w.user}</code>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {preview.operation === "conclude" && (
              <p>This publishes no winners. Funded balances remain unused for later owner reclaim.</p>
            )}
            {preview.operation === "reclaim" && (
              <p>
                Unused {asset} returns to the original owner. Winner allocations and the complete state/token storage
                remain reserved.
              </p>
            )}
            {receipt && (
              <p>
                Transaction <code>{receipt.transactionHash}</code>
              </p>
            )}
            {receipt && notice && !notice.confirmed && <TokenFeedback focus={claims}>{notice.text}</TokenFeedback>}
            <div className={styles.actions}>
              {receipt ? (
                <>
                  {receipt.phase === "signed" && samePage && !recovery && (
                    <RevampButton disabled={busy} onClick={submit}>
                      Submit saved signature
                    </RevampButton>
                  )}
                  {!samePage && (
                    <Link href={tokenHref(campaignTypeId, claims ? "tokens" : "token-claims", tokenKind)}>
                      Open saved {asset} action →
                    </Link>
                  )}
                  <RevampButton disabled={busy} variant="secondary" onClick={confirm}>
                    Check action confirmation
                  </RevampButton>
                  <RevampButton variant="secondary" onClick={save}>
                    Save public receipt
                  </RevampButton>
                </>
              ) : (
                <>
                  <RevampButton disabled={busy} onClick={submit}>
                    {mixed && claim ? "Confirm & sign winner claim" : `Confirm & sign ${asset} action`}
                  </RevampButton>
                  <RevampButton disabled={busy} variant="secondary" onClick={() => {
                    returnToClaim.current = claims;
                    setPrepared(null);
                  }}>
                    Back
                  </RevampButton>
                </>
              )}
            </div>
          </section>
        )}
      </main>
    </RevampSiteShell>
  );
}
