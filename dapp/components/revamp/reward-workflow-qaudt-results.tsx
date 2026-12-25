"use client";
import { useRewardSigning } from "./use-reward-signing";
import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ccc } from "@ckb-ccc/connector-react";
import {
  readWorkflowQaudtResults,
  prepareWorkflowQaudtResults,
  describeWorkflowQaudtResults,
  signWorkflowQaudtResults,
  broadcastWorkflowQaudtResults,
  checkWorkflowQaudtResults,
  type WorkflowQaudtResultsPrepared,
  type WorkflowTokenWinner,
} from "@/lib/revamp/reward-workflow-qaudt-results";
import { prizeAmount } from "@/lib/revamp/campaign-conclusion";
import { workflowTokenLabel, type WorkflowTokenKind } from "@/lib/revamp/reward-workflow-token";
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

type Loaded = Awaited<ReturnType<typeof readWorkflowQaudtResults>>;
type Draft = { key: number; quest: string; user: ccc.Hex | ""; rank: string; amount: string; external: string | null };
const message = (e: unknown) => (e instanceof Error ? e.message : "The reward results could not be published.");
const amount = (value: string | bigint) => ccc.fixedPointToString(BigInt(value));

function OrganizerDeclaration({ shannons }: { shannons: string | bigint }) {
  if (!BigInt(shannons)) return null;
  return <p>Organizer declaration · {amount(shannons)} CKB on Mainnet. Payment is separate and not verified by CKBoost.</p>;
}

export function RewardWorkflowQaudtResults({
  campaignTypeId,
  tokenKind = "qaudt",
}: {
  campaignTypeId: string;
  tokenKind?: WorkflowTokenKind;
}) {
  const signer = ccc.useSigner(),
    { client, open } = ccc.useCcc();
  const asset = workflowTokenLabel(tokenKind),
    points = tokenKind === "points";
  const [attempt, setAttempt] = useState(0),
    [loaded, setLoaded] = useState<{ scope: object; data: Loaded } | null>(null),
    [drafts, setDrafts] = useState<Draft[]>([]),
    [mode, setMode] = useState<"winners" | "no-winners">("winners"),
    [acknowledged, setAcknowledged] = useState(false);
  const [prepared, setPrepared] = useState<WorkflowQaudtResultsPrepared | null>(null),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(false),
    [error, setError] = useState<string | null>(null),
    [progress, setProgress] = useState(""),
    [confirmed, setConfirmed] = useState(false);
  const mounted = useRef(true),
    running = useRef(false),
    counter = useRef(0),
    active = useRef({ signer, client, campaignTypeId, attempt, tokenKind });
  if (
    active.current.signer !== signer ||
    active.current.client !== client ||
    active.current.campaignTypeId !== campaignTypeId ||
    active.current.attempt !== attempt ||
    active.current.tokenKind !== tokenKind
  )
    active.current = { signer, client, campaignTypeId, attempt, tokenKind };
  const scope = active.current,
    current = useCallback(() => mounted.current && active.current === scope, [scope]);
  const signing = useRewardSigning(scope);
  const { results: receipt, recovery, restore } = useTokenReceipts(campaignTypeId, tokenKind, "token-results", scope);
  const view = !recovery && loaded?.scope === scope ? loaded.data : null,
    allowed = Boolean(view?.canPublish && !view.mixed && signer && !confirmed);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const blank = useCallback((data: Loaded): Draft => {
    const q = data.snapshot.campaignData?.quests.find((q) =>
        data.state.quotas.some((value) => value.quest === Number(q.quest_id))
      ),
      user = data.candidates.find((c) => c.quests.includes(Number(q?.quest_id)));
    return {
      key: ++counter.current,
      quest: q ? String(q.quest_id) : "",
      user: user?.user ?? "",
      rank: "1",
      amount: "5",
      external: points ? null : "0",
    };
  }, [points]);
  useEffect(() => {
    setLoaded(null);
    setPrepared(null);
    setDrafts([]);
    setMode("winners");
    setAcknowledged(false);
    setError(null);
    setProgress("");
    setConfirmed(false);
    setLoading(Boolean(signer));
    let stopped = false;
    const guard = () => !stopped && current();
    async function load() {
      try {
        if (!signer) return;
        const wallet = await signer.getRecommendedAddressObj();
        if (!guard()) return;
        const actor = wallet.script.hash();
        if (restore(actor).blocked) return;
        const data = await readWorkflowQaudtResults(signer, campaignTypeId, guard, tokenKind);
        if (guard()) {
          requireToken(data, tokenKind);
          if (data.snapshot.lockHash !== actor) throw Error("Wallet changed. Refresh reward results.");
          setLoaded({ scope, data });
          setDrafts([blank(data)]);
        }
      } catch (e) {
        if (guard()) setError(message(e));
      } finally {
        if (guard()) setLoading(false);
      }
    }
    void load();
    return () => {
      stopped = true;
    };
  }, [scope, signer, campaignTypeId, tokenKind, restore, current, blank]);
  function changeDraft(key: number, patch: Partial<Draft>) {
    setPrepared(null);
    setAcknowledged(false);
    setDrafts((values) => values.map((value) => (value.key === key ? { ...value, ...patch } : value)));
  }
  function selection(): WorkflowTokenWinner[] {
    return mode === "no-winners"
      ? []
      : drafts.map((d) => {
          if (!d.user) throw Error("Choose an eligible accepted contributor for every winner row.");
          return {
            quest: Number(d.quest),
            user: d.user,
            rank: Number(d.rank),
            amountUnits: d.amount,
            mainnetCkbShannons: d.external === null ? "0" : prizeAmount(d.external).toString(),
          };
        });
  }
  async function review() {
    if (!signer || !allowed || running.current) return;
    running.current = true;
    setBusy(true);
    signing.show("preparing");
    setPrepared(null);
    setAcknowledged(false);
    setError(null);
    setProgress("Preparing the unsigned result publication…");
    try {
      const actor = view!.snapshot.lockHash as ccc.Hex,
        pending = restore(actor);
      if (pending.action || pending.results)
        throw Error("A transaction is already saved. Check the restored receipt first.");
      const value = await prepareWorkflowQaudtResults(
        signer,
        campaignTypeId,
        mode,
        selection(),
        current,
        ...(points ? (["points"] as const) : ([] as const))
      );
      if (current()) {
        requireToken(value, tokenKind);
        if (value.actorLockHash !== actor || value.campaignTypeId !== campaignTypeId || value.mode !== mode)
          throw Error("The publisher or result selection changed. Refresh and review again.");
        setPrepared(value);
        setProgress("Review the locked recipients, bonuses and storage cost before publishing.");
      }
    } catch (e) {
      if (current()) {
        setError(message(e));
        setProgress("");
      }
    } finally {
      running.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  async function publish() {
    if (!signer || !allowed || !preview || running.current) return;
    running.current = true;
    setBusy(true);
    signing.show("preparing");
    setError(null);
    const actor = view!.snapshot.lockHash as ccc.Hex;
    try {
      requireToken(preview, tokenKind);
      if (preview.actorLockHash !== actor) throw Error("Wallet changed. Refresh and review again.");
      const pending = restore(actor);
      if (pending.action || !sameTokenReceipt(pending.results, receipt))
        throw Error(
          "A saved result transaction appeared or changed after this preview. Review its restored receipt first."
        );
      let saved = pending.results;
      if (!saved) {
        if (
          !prepared ||
          !acknowledged ||
          prepared.mode !== mode ||
          JSON.stringify(selection()) !== JSON.stringify(prepared.winners)
        )
          throw Error("Review and confirm the current winner selection before publishing.");
        setProgress("Confirm publishing and concluding this QA reward pool in your wallet…");
        saved = await signWorkflowQaudtResults(signer, prepared, current, undefined, signing.wallet);
        if (!current()) return;
        setPrepared(null);
      }
      requireToken(saved, tokenKind);
      const latest = restore(actor);
      if (
        saved.transactionHash !== preview.transactionHash ||
        latest.action ||
        !sameTokenReceipt(latest.results, saved)
      )
        throw Error("The saved results changed. Review the receipt before continuing.");
      if (saved.phase === "signed") {
        setProgress("Verifying and submitting the signed results…");
        signing.show("submitting");
        await broadcastWorkflowQaudtResults(signer, campaignTypeId, actor, current);
      }
      if (current()) {
        restore(actor);
        setProgress("Results submitted. Check confirmation to load the published result state.");
      }
    } catch (e) {
      if (current()) {
        setPrepared(null);
        setAcknowledged(false);
        setError(message(e));
        setProgress("");
        try {
          restore(actor);
        } catch {
          /* Keep the primary recovery error. */
        }
      }
    } finally {
      running.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  async function checkConfirmation() {
    if (!receipt || running.current) return;
    running.current = true;
    setBusy(true);
    signing.show("preparing");
    setError(null);
    try {
      signing.show("confirming");
      const result = await checkWorkflowQaudtResults(client, receipt, current, localStorage);
      if (!current()) return;
      setConfirmed(result.status === "confirmed");
      setProgress(
        result.status === "confirmed"
          ? receipt.mode === "no-winners"
            ? "The QA reward pool is concluded without winners. Unused rewards remain in the pool."
            : "Results confirmed. The QA reward pool is concluded and winner bonuses are reserved."
          : result.status === "rejected"
          ? "The transaction was rejected. Keep its public receipt for recovery."
          : result.status === "unknown"
          ? "Confirmation is not yet available. Keep the receipt and check again."
          : `Pending · ${result.confirmations}/6 confirmations.`
      );
      if (result.status === "confirmed" && signer) {
        const data = await readWorkflowQaudtResults(signer, campaignTypeId, current, tokenKind);
        if (current()) {
          requireToken(data, tokenKind);
          setLoaded({ scope, data });
        }
      }
    } catch (e) {
      if (current()) setError(message(e));
    } finally {
      running.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  function exportReceipt() {
    if (!receipt) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(receipt, null, 2)], { type: "application/json" })),
      a = document.createElement("a");
    a.href = url;
    a.download = `qa-${tokenKind}-results.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const preview = receipt ?? (view ? prepared : null);
  let summaries: ReturnType<typeof describeWorkflowQaudtResults> = [],
    previewError: string | null = null;
  try {
    if (preview) summaries = describeWorkflowQaudtResults(preview);
  } catch (e) {
    previewError = message(e);
  }
  const feedbackError = error || previewError;
  const poolName = view?.mixed ? "CKB and Points" : asset;
  const heading = view?.state.concluded
    ? `Published ${poolName} results`
    : allowed && !receipt ? `Publish ${asset} winner results` : `${poolName} winner results`;
  const quests =
    view?.snapshot.campaignData?.quests
      .filter((q) => view.state.quotas.some((value) => value.quest === Number(q.quest_id)))
      .map((q) => ({ value: String(q.quest_id), label: q.metadata.title })) ?? [];
  return (
    <RevampSiteShell>
      <main id="revamp-main" className={styles.main} data-deposit="">
        {signing.progress("Publish reward results", busy, receipt, confirmed, error)}
        <WorkflowTokenNav id={campaignTypeId} kind={tokenKind} page="token-results" />
        <div className={styles.heading}>
          <div>
            <h1>{heading}</h1>
            <p>{view?.snapshot.campaignData?.metadata.title ?? "Check this campaign’s reward results."}</p>
            {view?.state.concluded && (
              <p>These results are read only. The claims page checks whether this wallet has an unclaimed bonus.</p>
            )}
          </div>
          <RevampButton variant="secondary" disabled={busy || loading} onClick={() => setAttempt((n) => n + 1)}>
            Refresh reward results
          </RevampButton>
        </div>
        {!signer && (
          <section className={styles.panel}>
            <h2>Connect your Testnet wallet</h2>
            <p>Connect an authorized editor to publish. View reviewers can inspect current results.</p>
            <RevampButton onClick={() => open()}>Connect wallet</RevampButton>
          </section>
        )}
        {loading && <p><LoadingSkeleton label="Loading the confirmed pool, accepted submissions and winner profiles…" lines={3}/></p>}
        {recovery || (feedbackError && <TokenFeedback error>{feedbackError}</TokenFeedback>)}
        {view && (
          <>
            <div className={styles.grid}>
              <div className={styles.stat}>
                <span>Reward pool</span>
                <strong>{view.state.concluded ? "Concluded" : "Open"}</strong>
              </div>
              <div className={styles.stat}>
                <span>{view.mixed ? "Reward balance" : `${asset} reward balance`}</span>
                <strong>{view.mixed && `${amount(view.nativeTotal)} tCKB · `}{tokenAmount(view.total, tokenKind)}</strong>
              </div>
              <div className={styles.stat}>
                <span>Protected storage</span>
                <strong>{amount(view.storage)} tCKB</strong>
              </div>
            </div>
            {view.state.concluded && (
              <section className={styles.panel}>
                <h2>{view.state.awards.length ? "Published winners" : "No winners"}</h2>
                <div className={styles.actions}>
                  {view.mixed
                    ? <Link href={`/revamp/campaign/${campaignTypeId}`}>View campaign →</Link>
                    : <Link href={tokenHref(campaignTypeId, "tokens", tokenKind)}>View unused rewards →</Link>}
                </div>
                {view.state.awards.length ? (
                  <ul className={styles.list}>
                    {view.state.awards.map((w) => (
                      <li key={`${w.quest}:${w.user}`}>
                        <strong>
                          Quest {w.quest} · {w.rank ? `Place ${w.rank}` : "Bonus"}
                        </strong>
                        <p>
                          <code>{w.user}</code>
                        </p>
                        <p>
                          Recipient <code>{tokenAddress(w.lock)}</code>
                        </p>
                        {view.mixed && w.amounts[0] > 0n && (
                          <p>{amount(w.amounts[0])} tCKB · {w.claimed ? "Claimed" : "Unclaimed"}</p>
                        )}
                        {w.amounts[view.tokenIndex] > 0n && (
                          <p>
                            {tokenAmount(w.amounts[view.tokenIndex], tokenKind)} · {w.claimed ? "Claimed" : "Unclaimed"}
                          </p>
                        )}
                        <OrganizerDeclaration shannons={w.mainnetCkb} />
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>This QA reward pool was concluded without winners.</p>
                )}
              </section>
            )}
            {view.canManageMixed && !view.state.concluded && (
              <p>After the campaign ends, <Link href={`/revamp/campaign/${campaignTypeId}/review`}>review submissions</Link> to publish CKB and Points together.</p>
            )}
            {!view.canPublish && !view.state.concluded && !view.canManageMixed && (
              <p>
                Your current permission is read only. Switch to an authorized editor to publish this QA pool’s results.
              </p>
            )}
          </>
        )}
        {allowed && !receipt && (
          <section className={styles.panel}>
            <h2>Choose the final results</h2>
            <p>
              Publishing closes this QA reward pool, stops new funding and locks its winner records. Selected {asset}{" "}
              bonuses are reserved from existing quest balances. Winners claim their bonuses separately.{" "}
              {(!points || drafts.some(d => d.external !== null)) &&
                "Optional Mainnet CKB prizes are paid separately by the organizer. Publishing does not send Mainnet funds."}
            </p>
            <RevampSelect
              label="Conclusion mode"
              value={mode}
              onValueChange={(value) => {
                setMode(value as typeof mode);
                setPrepared(null);
                setAcknowledged(false);
              }}
              disabled={busy}
              options={[
                { value: "winners", label: "Select winners" },
                { value: "no-winners", label: "Conclude without winners" },
              ]}
            />
            {mode === "winners" ? (
              <>
                <div className={styles.list}>
                  {drafts.map((d, i) => (
                    <div key={d.key}>
                      <h3>Winner {i + 1}</h3>
                      <RevampSelect
                        label={`Winner ${i + 1} quest`}
                        value={d.quest}
                        options={quests}
                        disabled={busy}
                        onValueChange={(value) => {
                          const candidate = view!.candidates.find((c) => c.quests.includes(Number(value)));
                          changeDraft(d.key, { quest: value, user: candidate?.user ?? "" });
                        }}
                      />
                      <RevampSelect
                        label={`Winner ${i + 1} contributor`}
                        value={d.user}
                        placeholder="Choose an accepted contributor"
                        options={view!.candidates
                          .filter((c) => c.quests.includes(Number(d.quest)))
                          .map((c) => ({ value: c.user, label: c.name }))}
                        disabled={busy}
                        onValueChange={(value) => changeDraft(d.key, { user: value as ccc.Hex })}
                      />
                      <RevampSelect
                        label={`Winner ${i + 1} placement`}
                        value={d.rank}
                        options={[
                          { value: "1", label: "1st place" },
                          { value: "2", label: "2nd place" },
                          { value: "3", label: "3rd place" },
                          { value: "0", label: "Bonus only" },
                        ]}
                        disabled={busy}
                        onValueChange={(value) => changeDraft(d.key, { rank: value })}
                      />
                      <label className={styles.label}>
                        Winner {i + 1} bonus ({asset})
                        <RevampInput
                          aria-label={`Winner ${i + 1} bonus (${asset})`}
                          inputMode="numeric"
                          value={d.amount}
                          disabled={busy}
                          onChange={(e) => changeDraft(d.key, { amount: e.target.value })}
                        />
                      </label>
                      {d.external !== null && (
                        <label className={styles.label}>
                          Winner {i + 1} organizer-paid Mainnet CKB
                          <RevampInput
                            aria-label={`Winner ${i + 1} organizer-paid Mainnet CKB`}
                            inputMode="decimal"
                            value={d.external}
                            disabled={busy}
                            onChange={(e) => changeDraft(d.key, { external: e.target.value })}
                          />
                        </label>
                      )}
                      <div className={styles.actions}>
                        {points && (
                          <RevampButton
                            variant="secondary"
                            disabled={busy}
                            aria-label={`${d.external === null ? "Add" : "Remove"} organizer declaration for winner ${i + 1}`}
                            onClick={() => changeDraft(d.key, { external: d.external === null ? "" : null })}
                          >
                            {d.external === null ? "Add" : "Remove"} organizer declaration
                          </RevampButton>
                        )}
                        <RevampButton
                          variant="secondary"
                          disabled={busy}
                          onClick={() => {
                            setPrepared(null);
                            setAcknowledged(false);
                            setDrafts((rows) => rows.filter((row) => row.key !== d.key));
                          }}
                        >
                          Remove winner {i + 1}
                        </RevampButton>
                      </div>
                    </div>
                  ))}
                </div>
                <div className={styles.actions}>
                  <RevampButton
                    variant="secondary"
                    disabled={busy || drafts.length >= 64}
                    onClick={() => {
                      setPrepared(null);
                      setAcknowledged(false);
                      setDrafts((rows) => [...rows, blank(view!)]);
                    }}
                  >
                    Add winner
                  </RevampButton>
                </div>
              </>
            ) : (
              <p>
                No winner bonuses will be reserved. Existing unused funds stay in the pool for the campaign owner to
                reclaim after conclusion.
              </p>
            )}
            <div className={styles.actions}>
              <RevampButton
                disabled={busy || (mode === "winners" && (!drafts.length || drafts.some((d) => !d.user || !d.quest)))}
                onClick={review}
              >
                Review final results
              </RevampButton>
            </div>
          </section>
        )}
        {preview && !previewError && (
          <section className={styles.panel}>
            <h2>{receipt ? "Saved result publication" : "Review final reward results"}</h2>
            {summaries.length ? (
              <ul className={styles.list}>
                {summaries.map((w) => (
                  <li key={`${w.quest}:${w.user}`}>
                    <strong>
                      Quest {w.quest} · {w.name} · {w.rank ? `Place ${w.rank}` : "Bonus"}
                    </strong>
                    {w.nativeShannons && <p>{amount(w.nativeShannons)} tCKB</p>}
                    {w.amountUnits !== "0" && <p>{tokenAmount(w.amountUnits, tokenKind)}</p>}
                    <OrganizerDeclaration shannons={w.mainnetCkbShannons} />
                    <p>
                      Recipient <code>{w.address}</code>
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p>Conclude this QA reward pool without winners.</p>
            )}
            <dl className={styles.details}>
              <dt>Bonuses reserved</dt>
              <dd>
                {summaries.some(w => w.nativeShannons) &&
                  `${amount(summaries.reduce((sum, w) => sum + BigInt(w.nativeShannons ?? 0), 0n))} tCKB · `}
                {tokenAmount(preview.reservedUnits, tokenKind)}
              </dd>
              <dt>Unused pool rewards</dt>
              <dd>{tokenAmount(preview.unusedUnits, tokenKind)}</dd>
              <dt>Added result storage</dt>
              <dd>{amount(preview.addedStorageShannons)} tCKB</dd>
              <dt>Network fee</dt>
              <dd>{amount(preview.feeShannons)} tCKB</dd>
              <dt>New wallet cost</dt>
              <dd>{amount(BigInt(preview.addedStorageShannons) + BigInt(preview.feeShannons))} tCKB</dd>
            </dl>
            {!receipt && allowed && (
              <>
                <label className={styles.label}>
                  <span>
                    <input
                      type="checkbox"
                      checked={acknowledged}
                      disabled={busy}
                      onChange={(e) => setAcknowledged(e.target.checked)}
                    />{" "}
                    I confirm closing this QA reward pool and locking these final results.
                  </span>
                </label>
                <div className={styles.actions}>
                  <RevampButton disabled={busy || !acknowledged} onClick={publish}>
                    Sign &amp; publish results
                  </RevampButton>
                </div>
              </>
            )}
            {receipt && (
              <>
                <p>
                  Transaction <code>{receipt.transactionHash}</code>
                </p>
                <div className={styles.actions}>
                  {receipt.phase === "signed" && allowed && (
                    <RevampButton disabled={busy} onClick={publish}>
                      Submit saved results
                    </RevampButton>
                  )}
                  <RevampButton variant="secondary" disabled={busy} onClick={checkConfirmation}>
                    Check results confirmation
                  </RevampButton>
                  <a
                    href={`https://testnet.explorer.nervos.org/transaction/${receipt.transactionHash}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    View result transaction
                  </a>
                  <RevampButton variant="secondary" disabled={busy} onClick={exportReceipt}>
                    Export public result receipt
                  </RevampButton>
                </div>
              </>
            )}
          </section>
        )}
        {!busy && progress && (receipt
          ? <TokenFeedback success={confirmed}>{progress}</TokenFeedback>
          : <p role="status">{progress}</p>)}
      </main>
    </RevampSiteShell>
  );
}
