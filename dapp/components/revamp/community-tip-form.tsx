"use client";
import {useEffect, useMemo, useRef, useState} from "react";
import Link from "next/link";
import {useRouter} from "next/navigation";
import {useQuery, useQueryClient} from "@tanstack/react-query";
import {ccc} from "@ckb-ccc/connector-react";
import {usePublicTipping} from "@/lib/revamp/use-public-tipping";
import {getIsolatedRuntime} from "@/lib/ckb/isolated-runtime.mjs";
import release from "@/config/community-tipping-release.json";
import {formatRewardAmount} from "@/lib/revamp/admin-rewards-model";
import {validateAdminTipDraft} from "@/lib/revamp/admin-tipping-model";
import {
  readCommunityTipCapability,
  prepareCommunityTipAction,
  communityTipTransport,
  confirmCommunityTipAction,
  type CommunityTipDraft,
  type CommunityTipPrepared,
  type CommunityTipReceipt,
} from "@/lib/revamp/community-tipping-transactions";
import {RevampSiteShell} from "./site-shell";
import {CommunityModal} from "./community-shared";
import {RevampButton, RevampInput, RevampSelect, RevampTextarea} from "./ui";
import common from "./public-community.module.css";
import styles from "./public-tipping.module.css";

type PublicTipping = ReturnType<typeof usePublicTipping>;
type Draft = Omit<CommunityTipDraft, "descriptionNevent">;

function isCommunityQa() {
  try {
    const runtime = getIsolatedRuntime();
    return (
      release.verified &&
      runtime?.schema === "ckboost-isolated-testnet-runtime/v6" &&
      runtime.network === "testnet" &&
      runtime.protocol.typeHash === release.protocolHash &&
      runtime.profileHash === release.profileHash &&
      runtime.communityAuthorization?.releaseId === release.releaseId
    );
  } catch {
    return false;
  }
}

export function CommunityTipFormPage({tipId}: {tipId?: string}) {
  const state = usePublicTipping(tipId);
  const key = [state.scope?.network, state.scope?.protocolHash, state.account.lockHash, tipId ?? "new"].join(":");
  return <ProposalForm key={key} state={state} tipId={tipId} />;
}

function ProposalForm({state, tipId}: {state: PublicTipping; tipId?: string}) {
  const signer = ccc.useSigner(),
    {open} = ccc.useCcc(),
    router = useRouter(),
    queries = useQueryClient();
  const {scope, selected: row} = state,
    actor = state.account.lockHash;
  const qa = useMemo(isCommunityQa, []) && scope?.network === "testnet" && scope.protocolHash === release.protocolHash;
  const capability = useQuery({
    queryKey: ["community-tip-capability", scope?.protocolHash, scope?.protocolCell.outPoint.txHash],
    enabled: qa,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: ({signal}) => readCommunityTipCapability(scope!, signal),
  });
  const assets = [{id: "points", kind: "points" as const, symbol: "Points", decimals: 0}, ...state.assets];
  const mayEdit =
    !tipId || Boolean(row && row.id === tipId && row.status === "rejected" && actor && row.proposer.lockHash === actor);
  const title = tipId ? "Edit and resubmit proposal" : "Add a tip proposal";
  const [draft, setDraft] = useState<Draft>({
    title: "",
    recipient: "",
    summary: "",
    rewards: [{assetId: "ckb", amount: ""}],
    expirationSeconds: "2592000",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [review, setReview] = useState(false);
  const [prepared, setPrepared] = useState<CommunityTipPrepared | null>(null);
  const [receipt, setReceipt] = useState<CommunityTipReceipt | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [recoveryAttempt, setRecoveryAttempt] = useState(0);
  const current = useRef(0),
    running = useRef(false),
    loaded = useRef<string | null>(null),
    recipientEdited = useRef(false);
  const lastKey = `ckboost:community-tip:last:${scope?.protocolHash}:${actor}`;
  const available = qa && !capability.isError && capability.data?.available === true;
  const canWrite = available && Boolean(actor && signer && state.verifiedTelegram) && !recoveryError;

  // A resubmission reuses the proposal ID. Recover it directly even when a
  // different proposal has become the wallet's most recent creation.
  useEffect(() => {
    current.current++;
    running.current = false;
    setReview(false);
    setPrepared(null);
    setReceipt(null);
    setBusy(false);
    setNotice(null);
    setError(null);
    setRecoveryError(null);
    if (qa && actor) {
      try {
        const id = tipId ?? localStorage.getItem(lastKey);
        const saved = id ? communityTipTransport.read(id, actor) : null;
        if (saved && saved.action !== "reject") {
          setReceipt(saved);
          setReview(true);
        }
      } catch (e) {
        setRecoveryError(e instanceof Error ? e.message : "The saved proposal could not be read.");
      }
    }
    return () => {
      current.current++;
    };
  }, [qa, actor, signer, tipId, lastKey, recoveryAttempt]);

  const address = row?.recipient.address || (row && state.people.get(row.recipient.lockHash)?.address) || "";
  useEffect(() => {
    if (!row || row.id !== tipId || !mayEdit) return;
    if (loaded.current === row.id) {
      if (address && !recipientEdited.current) setDraft((d) => (d.recipient ? d : {...d, recipient: address}));
      return;
    }
    loaded.current = row.id;
    setDraft({
      title: row.title,
      recipient: address,
      summary: row.summary,
      rewards: row.rewards.map((r) => ({assetId: r.asset.id, amount: formatRewardAmount(r.amount, r.asset.decimals)})),
      expirationSeconds:
        row.data.metadata.contribution_type_tags
          .find((t) => t.startsWith("ckboost:expiration-seconds:"))
          ?.slice("ckboost:expiration-seconds:".length) ??
        state.registry?.data?.tipping.expirationSeconds ??
        "2592000",
    });
  }, [row, tipId, mayEdit, address, state.registry]);

  const max = BigInt(state.registry?.data?.tipping.expirationSeconds ?? "0");
  const expirationOptions = [
    {value: "259200", label: "3 days"},
    {value: "604800", label: "1 week"},
    {value: "1209600", label: "2 weeks"},
    {value: "2592000", label: "1 month"},
    {value: "0", label: "No expiration"},
  ].filter((o) => max === 0n || (BigInt(o.value) > 0n && BigInt(o.value) <= max));
  useEffect(() => {
    if (!review && max > 0n) {
      // Prefill can be queued in the same render. Clamp the loaded duration, not the initial default.
      setDraft((d) => {
        const duration = BigInt(d.expirationSeconds);
        return duration === 0n || duration > max ? {...d, expirationSeconds: max.toString()} : d;
      });
    }
  }, [max, draft.expirationSeconds, review]);

  function update<K extends keyof Draft>(key: K, value: Draft[K]) {
    if (busy || receipt || review) return;
    if (key === "recipient") recipientEdited.current = true;
    setDraft((d) => ({...d, [key]: value}));
    setPrepared(null);
    setErrors({});
    setError(null);
  }

  async function run(action: (guard: () => boolean) => Promise<void>) {
    if (running.current || !qa || !actor || !scope) return;
    running.current = true;
    const token = current.current,
      guard = () => current.current === token;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action(guard);
    } catch (e) {
      if (!guard()) return;
      setError(e instanceof Error ? e.message : "The proposal could not be submitted.");
      const id = receipt?.campaignTypeId ?? prepared?.campaignTypeId;
      if (id) {
        try {
          // A send may time out after the transport has durably marked it attempted.
          const saved = communityTipTransport.read(id, actor);
          if (saved && saved.action !== "reject") setReceipt(saved);
        } catch {
          setReview(false);
          setRecoveryError("The saved transaction could not be verified. Keep its receipt and retry recovery.");
        }
      }
    } finally {
      if (guard()) {
        running.current = false;
        setBusy(false);
      }
    }
  }

  function prepare() {
    if (!canWrite || !mayEdit || !scope || !signer || !actor || receipt || busy) return;
    const found = validateAdminTipDraft(draft, assets);
    setErrors(found);
    if (Object.keys(found).length) return;
    setReview(true);
    setPrepared(null);
    void run(async (guard) => {
      // QA stores the summary in the on-chain short_description. Do not
      // initialize an external comment thread or publish to shared relays.
      const action = tipId ? "resubmit" : "create";
      const next = await prepareCommunityTipAction(scope, signer, action, {draft, row: tipId ? row ?? undefined : undefined, expectedActor: actor});
      if (!guard()) return;
      if (next.actorLockHash !== actor || next.action !== action || (tipId && next.campaignTypeId !== tipId))
        throw new Error("The wallet or proposal changed. Review it again.");
      setPrepared(next);
    });
  }

  function submit() {
    if (!canWrite || !signer || !actor || (!receipt && (!prepared || !mayEdit)) || (receipt && receipt.phase !== "signed"))
      return;
    void run(async (guard) => {
      let saved = receipt;
      if (!saved && prepared) {
        if (!tipId) localStorage.setItem(lastKey, prepared.campaignTypeId);
        saved = await communityTipTransport.sign(signer, prepared, guard);
        if (!guard()) return;
        setReceipt(saved);
      }
      if (!saved || !guard()) return;
      const sent = await communityTipTransport.broadcast(signer, saved.campaignTypeId, actor, guard);
      if (guard()) setReceipt(sent);
    });
  }

  function checkConfirmation() {
    if (!receipt || !scope) return;
    void run(async (guard) => {
      const confirmed = await confirmCommunityTipAction(scope, receipt);
      if (!guard()) return;
      if (!confirmed) {
        setNotice("Awaiting six confirmations. No further signature is needed.");
        return;
      }
      await communityTipTransport.archiveConfirmed(scope.client, receipt, guard);
      if (!guard()) return;
      if (localStorage.getItem(lastKey) === receipt.campaignTypeId) localStorage.removeItem(lastKey);
      setReceipt(null);
      setReview(false);
      setPrepared(null);
      void queries.invalidateQueries({queryKey: ["revamp-public-tipping", scope.network, scope.protocolHash]});
      router.push(`/revamp/tipping/${receipt.campaignTypeId}`);
    });
  }

  const transaction = receipt ?? prepared;
  const availability = !qa ? (
    <p className={common.note}>Community proposals require the independent QA Testnet deployment.</p>
  ) : capability.isError || capability.data?.available === false ? (
    <div role="alert" className={common.error}>
      <p>{capability.data?.reason ?? "The QA contract could not be checked."}</p>
      <RevampButton type="button" variant="secondary" loading={capability.isFetching} onClick={() => void capability.refetch()}>
        Retry contract check
      </RevampButton>
    </div>
  ) : !available ? (
    <p className={common.note}>Checking QA contract…</p>
  ) : null;

  return (
    <RevampSiteShell>
      <main id="revamp-main" className={`${common.main} ${styles.formPage}`}>
        <nav className={styles.breadcrumb} aria-label="Breadcrumb">
          <Link prefetch={false} href="/revamp/tipping">
            Tipping
          </Link>
          <span>›</span>
          <span>{title}</span>
        </nav>
        <header className={styles.detailHeading}>
          <h1>{title}</h1>
          <p>
            {tipId
              ? "Update your contribution and submit it for platform admin review again."
              : "Submit a contribution for platform admin review. Approved proposals appear on the public Tipping page."}
          </p>
        </header>

        {!state.account.isConnected ? (
          <div className={common.notice}>
            <p>Connect your wallet to submit a proposal.</p>
            <RevampButton onClick={open}>Connect wallet</RevampButton>
          </div>
        ) : recoveryError ? (
          <div role="alert" className={common.error}>
            <p>{recoveryError}</p>
            <RevampButton onClick={() => setRecoveryAttempt((n) => n + 1)}>Retry recovery</RevampButton>
          </div>
        ) : receipt ? (
          <div className={common.notice}>
            <p>This wallet has a saved proposal transaction.</p>
            <RevampButton onClick={() => setReview(true)}>Review saved transaction</RevampButton>
          </div>
        ) : state.loading ? (
          <p role="status" className={common.notice}>
            Loading proposal…
          </p>
        ) : !mayEdit ? (
          <p role="alert" className={common.error}>
            Only the original proposer can edit and resubmit a rejected proposal.
          </p>
        ) : (
          <form
            className={styles.form}
            onSubmit={(e) => {
              e.preventDefault();
              prepare();
            }}
          >
            {row?.rejectionReason && (
              <div className={styles.reason}>
                <strong>Reason for rejection</strong>
                {row.rejectionReason}
              </div>
            )}
            <label className={styles.field}>
              <span>
                Title <b>*</b>
              </span>
              <RevampInput
                aria-label="Proposal title"
                maxLength={200}
                value={draft.title}
                onChange={(e) => update("title", e.target.value)}
                disabled={busy}
                aria-invalid={Boolean(errors.title)}
              />
              {errors.title && <small role="alert">{errors.title}</small>}
            </label>
            <label className={styles.field}>
              <span>
                Recipient <b>*</b>
              </span>
              <RevampInput
                aria-label="Recipient CKB address"
                placeholder="Enter recipient’s CKB address"
                value={draft.recipient}
                onChange={(e) => update("recipient", e.target.value)}
                disabled={busy}
                aria-invalid={Boolean(errors.recipient)}
              />
              {errors.recipient && <small role="alert">{errors.recipient}</small>}
            </label>
            <label className={styles.field}>
              <span>
                Contribution summary <b>*</b>
              </span>
              <RevampTextarea
                aria-label="Contribution summary"
                maxLength={4000}
                value={draft.summary}
                onChange={(e) => update("summary", e.target.value)}
                disabled={busy}
                aria-invalid={Boolean(errors.summary)}
              />
              {errors.summary && <small role="alert">{errors.summary}</small>}
            </label>
            <section>
              <h2>Requested reward</h2>
              <p className={styles.formHint}>If approved and endorsed, this reward is paid from the community pool.</p>
              <div className={styles.rewardGrid}>
                <span>Type</span>
                <span>Amount</span>
                <span />
              </div>
              {draft.rewards.map((reward, i) => (
                <div key={i} className={styles.rewardGrid}>
                  <RevampSelect
                    label={`Reward ${i + 1} asset`}
                    value={reward.assetId}
                    disabled={busy}
                    onValueChange={(id) => {
                      // Radix can emit an empty native change while mounting options during prefill.
                      if (!id) return;
                      update(
                        "rewards",
                        draft.rewards.map((r, n) => (n === i ? {...r, assetId: id} : r))
                      );
                    }}
                    options={assets.map((a) => ({
                      value: a.id,
                      label: a.symbol,
                      disabled: a.id !== reward.assetId && draft.rewards.some((r) => r.assetId === a.id),
                    }))}
                  />
                  <RevampInput
                    aria-label={`Reward ${i + 1} amount`}
                    inputMode="decimal"
                    value={reward.amount}
                    onChange={(e) =>
                      update(
                        "rewards",
                        draft.rewards.map((r, n) => (n === i ? {...r, amount: e.target.value} : r))
                      )
                    }
                    disabled={busy}
                  />
                  <button
                    type="button"
                    className={styles.trash}
                    disabled={busy}
                    aria-label={`Remove reward ${i + 1}`}
                    onClick={() =>
                      update(
                        "rewards",
                        draft.rewards.filter((_, n) => n !== i)
                      )
                    }
                  >
                    <img src="/assets/revamp/admin-tip-trash.svg" width="16" height="16" alt="" />
                  </button>
                  {errors[`reward-${i}`] && (
                    <small role="alert" className={common.error}>
                      {errors[`reward-${i}`]}
                    </small>
                  )}
                </div>
              ))}
              <button
                type="button"
                className={common.textLink}
                disabled={busy || draft.rewards.length >= assets.length}
                onClick={() => {
                  const next = assets.find((a) => !draft.rewards.some((r) => r.assetId === a.id));
                  if (next) update("rewards", [...draft.rewards, {assetId: next.id, amount: ""}]);
                }}
              >
                ＋ Add reward
              </button>
              {errors.rewards && (
                <p role="alert" className={common.error}>
                  {errors.rewards}
                </p>
              )}
            </section>
            <label className={styles.field}>
              <span>
                Proposal expiration <b>*</b>
              </span>
              <RevampSelect
                label="Proposal expiration"
                value={draft.expirationSeconds}
                disabled={busy}
                onValueChange={(v) => {
                  if (v !== "") update("expirationSeconds", v);
                }}
                options={
                  !draft.expirationSeconds || expirationOptions.some((o) => o.value === draft.expirationSeconds)
                    ? expirationOptions
                    : [
                        ...expirationOptions,
                        {value: draft.expirationSeconds, label: `${Number(draft.expirationSeconds) / 86400} days`},
                      ]
                }
              />
            </label>
            {!state.verifiedTelegram && (
              <p className={common.note}>
                Telegram verification is required.{" "}
                <Link prefetch={false} href={state.verificationHref ?? "/revamp/profile/badges"}>
                  Verify identity →
                </Link>
              </p>
            )}
            {!review && availability}
            {error && !review && (
              <p role="alert" className={common.error}>
                {error}
              </p>
            )}
            <div className={styles.formActions}>
              <RevampButton variant="secondary" asChild>
                <Link prefetch={false} href="/revamp/tipping">
                  Cancel
                </Link>
              </RevampButton>
              <RevampButton type="submit" disabled={busy || !canWrite}>
                Submit for review
              </RevampButton>
            </div>
          </form>
        )}
        {review && (
          <CommunityModal
            title={
              receipt ? (receipt.phase === "signed" ? "Proposal signed" : "Proposal transaction") : "Review proposal transaction"
            }
            busy={busy}
            onClose={() => setReview(false)}
          >
            <div className={common.modalText}>
              {receipt ? (
                <>
                  <p>
                    Transaction <code>{receipt.transactionHash}</code>
                  </p>
                  <p>
                    {receipt.phase === "signed"
                      ? "Your signature is saved."
                      : "Submission was attempted. Check confirmation before continuing."}
                  </p>
                </>
              ) : (
                <>
                  <h3>{draft.title}</h3>
                  <p>Recipient {draft.recipient}</p>
                  <p>{draft.summary}</p>
                  {draft.rewards.map((r, i) => (
                    <p key={i}>
                      {r.amount} {assets.find((a) => a.id === r.assetId)?.symbol}
                    </p>
                  ))}
                  <p>Your proposal and summary will be public on CKB Testnet.</p>
                  {!prepared && busy && <p role="status">Checking proposal and storage cost…</p>}
                </>
              )}
              {transaction && (
                <>
                  <p>New storage {formatRewardAmount(transaction.storageShannons, 8)} tCKB</p>
                  <p>Network fee {formatRewardAmount(transaction.feeShannons, 8)} tCKB</p>
                </>
              )}
            </div>
            {error && (
              <p role="alert" className={common.error}>
                {error}
              </p>
            )}
            {notice && (
              <p role="status" className={common.note}>
                {notice}
              </p>
            )}
            {(!receipt || receipt.phase === "signed") && availability}
            <div className={common.modalActions}>
              {receipt ? (
                <>
                  {receipt.phase === "signed" && (
                    <RevampButton loading={busy} disabled={!canWrite} onClick={submit}>
                      Submit saved signature
                    </RevampButton>
                  )}
                  <RevampButton variant="secondary" loading={busy} onClick={checkConfirmation}>
                    Check confirmation
                  </RevampButton>
                </>
              ) : prepared ? (
                <RevampButton loading={busy} disabled={!canWrite || !mayEdit} onClick={submit}>
                  Continue to wallet
                </RevampButton>
              ) : (
                !busy && (
                  <RevampButton disabled={!canWrite || !mayEdit} onClick={prepare}>
                    Retry review
                  </RevampButton>
                )
              )}
            </div>
          </CommunityModal>
        )}
      </main>
    </RevampSiteShell>
  );
}
