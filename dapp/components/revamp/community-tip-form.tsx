"use client";
import { FigmaIcon } from "./figma-icon";
import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import {Breadcrumb} from "./breadcrumb";
import {type ReactNode, useEffect, useId, useLayoutEffect, useMemo, useRef, useState} from "react";
import {tipExpirationOptions} from "@/lib/revamp/tip-expiration-options";
import Link from "next/link";
import {useRouter} from "next/navigation";
import {useQuery, useQueryClient} from "@tanstack/react-query";
import {ccc} from "@ckb-ccc/connector-react";
import {usePublicTipping} from "@/lib/revamp/use-public-tipping";
import {walletRequestCanceled} from "@/lib/revamp/submission-review-feedback";
import {getIsolatedRuntime} from "@/lib/ckb/isolated-runtime.mjs";
import release from "@/config/community-tipping-release.json";
import {formatRewardAmount, parseRewardAmount} from "@/lib/revamp/admin-rewards-model";
import {tipRewardLabel, validateAdminTipDraft} from "@/lib/revamp/admin-tipping-model";
import {
  readCommunityTipCapability,
  prepareCommunityTipAction,
  communityTipTransport,
  confirmCommunityTipAction,
  validateCommunityTipAction,
  type CommunityTipDraft,
  type CommunityTipPrepared,
  type CommunityTipReceipt,
} from "@/lib/revamp/community-tipping-transactions";
import {RevampSiteShell} from "./site-shell";
import {CommunityModal} from "./community-shared";
import {ContributorRichText} from "./contributor-rich-text";
import {TippingVerification} from "./tipping-verification";
import {ProposalContributionFields} from "./proposal-contribution-fields";
import {readSessionDraft, storeSessionDraft} from "./proposal-session-draft";
import {communityContributionTypes, validateCommunityFields, visibleContributionTags} from "@/lib/revamp/community-tip-fields";
import {ProposalProgress} from "./proposal-progress";
import {SigningProgress} from "./signing-progress";
import {
  ProposalDraftMismatch,
  ProposalPublicationError,
  ProposalPublicationMissing,
  authorizeProposalComments,
  findSavedProposalDescription,
  localProposalEventId,
  qaProposalStorageEnabled,
  storeProposalDescription,
  readProposalDescription,
  retryProposalPublication,
  verifyPublishedProposalDescription,
} from "@/lib/revamp/qa-proposal-description";
import {RevampButton, RevampInput, RevampSelect, RevampTextarea} from "./ui";
import common from "./public-community.module.css";
import styles from "./public-tipping.module.css";
import form from "./community-tip-form.module.css";

type PublicTipping = ReturnType<typeof usePublicTipping>;
type Draft = Omit<CommunityTipDraft, "descriptionNevent">;

function useExpiredPreview(deadline: number | null) {
  const [expiredAt, setExpiredAt] = useState<number | null>(null);
  useEffect(() => {
    if (deadline === null) return;
    let timer: number | undefined;
    const check = () => {
      window.clearTimeout(timer);
      const remaining = deadline - Date.now();
      if (remaining <= 0) setExpiredAt(deadline);
      else timer = window.setTimeout(check, Math.min(remaining, 2_147_483_647));
    };
    check();
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [deadline]);
  return [deadline !== null && deadline === expiredAt, () => setExpiredAt(deadline)] as const;
}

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
    {open, isOpen} = ccc.useCcc(),
    router = useRouter(),
    queries = useQueryClient();
  const {scope, selected: row} = state,
    actor = state.account.lockHash;
  const [connectorOpened, setConnectorOpened] = useState(false);
  const connectorOpener = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (isOpen) {
      if (!state.account.isConnected) setConnectorOpened(true);
      return;
    }
    // The header shares this connector. Restore only our own invocation.
    const opener = connectorOpener.current;
    connectorOpener.current = null;
    if (!opener?.isConnected || state.account.isConnected) return;
    const active = document.activeElement;
    // CCC hides its shadow host on close, which may still hold focus until paint.
    if (active === document.body || active?.matches("ccc-connector")) opener.focus();
  }, [isOpen, state.account.isConnected]);
  const qa = useMemo(isCommunityQa, []) && scope?.network === "testnet" && scope.protocolHash === release.protocolHash;
  const capability = useQuery({
    queryKey: ["community-tip-capability", scope?.protocolHash, scope?.protocolCell.outPoint.txHash],
    enabled: qa,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: ({signal}) => readCommunityTipCapability(scope!, signal),
  });
  const assets = [{id: "points", kind: "points" as const, symbol: "Points", decimals: 0}, ...state.assets];
  const mayEdit = !tipId || Boolean(
    !state.error && !state.loading && row && row.id === tipId &&
    row.status === "rejected" && actor && row.proposer.lockHash === actor
  );
  const previous = qa && tipId && row?.id === tipId ? row.data.metadata.long_description : null;
  const priorReference = previous && localProposalEventId(previous) ? previous : null;
  // Only sites with the isolated signed-description store can save a
  // separate full description. Do not silently drop it on a fallback path.
  const detailed = Boolean(qa && qaProposalStorageEnabled());
  const title = tipId ? "Edit tip proposal" : "Add a tip proposal";
  // The keyed form remounts while CCC re-resolves a wallet. Restore once, only
  // for the original tab and wallet. Never turn a snapshot into a signed state.
  const draftKey = detailed && actor ? `ckboost:qa:tip-draft:v1:${release.protocolHash}:${actor}:${tipId ?? "new"}` : null;
  const [restored, setRestored] = useState(() => readSessionDraft(draftKey));
  const hasSnapshot = useRef(Boolean(restored));
  const [fields, setFields] = useState<Draft>(restored ?? {
    title: "",
    ...(detailed ? {contributionType: "", additionalTags: [], fullDescription: "", recipientMode: "address" as const} : {}),
    recipient: "",
    summary: "",
    rewards: [{assetId: "ckb", amount: ""}],
    expirationSeconds: "2592000",
  });
  // Keep the text editable, but review and sign the same strings that the
  // transaction builder stores. Preserve line breaks inside a contribution.
  const draft = {
    ...fields,
    title: fields.title.trim(),
    recipient: fields.recipient.trim(),
    summary: fields.summary.trim(),
    ...(detailed ? {
      fullDescription: fields.fullDescription?.trim() ?? "",
      contributionType: fields.contributionType ?? "",
      recipientMode: fields.recipientMode ?? "address" as const,
      additionalTags: (fields.additionalTags ?? []).map(tag => tag.trim()),
    } : {}),
  };
  const [errors, setErrors] = useState<Record<string, string>>({});
  const missingAmount = Boolean(errors.rewards && !Object.keys(errors).some(key => key.startsWith("reward-")));
  const [review, setReview] = useState(false);
  const formId = useId();
  const [attempt, setAttempt] = useState(0);
  const flowId = `${formId}-${attempt}`;
  const transactionTitle = tipId ? "Resubmit proposal" : "Submit tip proposal";
  const [progress, setProgress] = useState<0 | 1 | 2 | 3 | "preparing" | null>(null);
  const [reviewComments, setReviewComments] = useState(false);
  const [verified, setVerified] = useState<string | null>(null);
  const [localReference, setLocalReference] = useState("");
  const [matchedReference, setMatchedReference] = useState<string | null>(null);
  const [unpublished, setUnpublished] = useState<ProposalPublicationMissing | null>(null);
  const [prepared, setPrepared] = useState<CommunityTipPrepared | null>(null);
  const [receipt, setReceipt] = useState<CommunityTipReceipt | null>(null);
  const [unresolvedId, setUnresolvedId] = useState<string | null>(null);
  // A restored signature may predate the cached deadline field. Verify the
  // signed proposal itself, without restricting checks on previous attempts.
  const deadline = useMemo(() => {
    if (!receipt) return prepared?.expiresAt ?? null;
    if (receipt.phase !== "signed") return null;
    try { return validateCommunityTipAction(receipt).expiresAt; }
    catch { return undefined; }
  }, [prepared, receipt]);
  const [expired, markExpired] = useExpiredPreview(deadline ?? null);
  const checkOnly = deadline === undefined || expired;
  const [confirmedHref, setConfirmedHref] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [recoveryAttempt, setRecoveryAttempt] = useState(0);
  const reviewButton = useRef<HTMLButtonElement>(null);
  const focusInvalid = useRef(false);
  useEffect(() => {
    if (!focusInvalid.current) return;
    focusInvalid.current = false;
    reviewButton.current?.form?.querySelector<HTMLElement>('[aria-invalid="true"],button[aria-describedby="proposal-rewards-error"]')?.focus();
  }, [errors]);
  const confirmedLink = useRef<HTMLAnchorElement>(null);
  const restoreFocus = useRef(false);
  useEffect(() => {
    if (confirmedHref && document.activeElement === document.body) confirmedLink.current?.focus();
  }, [confirmedHref]);
  useEffect(() => {
    // Preparing can disable the submit button before the dialog records
    // its opener. The progress panel can also replace the whole dialog.
    if (review || !restoreFocus.current) return;
    restoreFocus.current = false;
    if (document.activeElement === document.body) reviewButton.current?.focus();
  }, [review]);
  const current = useRef(0),
    running = useRef(false),
    loaded = useRef<string | null>(restored && tipId ? tipId : null),
    descriptionEdited = useRef(Boolean(restored)),
    recipientEdited = useRef(Boolean(restored));
  const lastKey = `ckboost:community-tip:last:${scope?.protocolHash}:${actor}`;
  const available = qa && !capability.isError && capability.data?.available === true;
  const canWrite = available && Boolean(actor && signer) && state.verificationStatus === "verified" && !recoveryError && !confirmedHref;
  const previousProposal = unresolvedId && state.rows?.find(r => r.id === unresolvedId && r.proposer.lockHash === actor);

  // A tab can lose a wallet reply during either signature, or while saving
  // the approved description before the transaction has been prepared.
  const awaitingReceipt = qa && review && busy && !receipt &&
    (!!prepared || progress === 0 || progress === 1);
  useEffect(() => {
    if (!awaitingReceipt) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [awaitingReceipt]);

  // A resubmission reuses the proposal ID. Recover it directly even when a
  // different proposal has become the wallet's most recent creation.
  useEffect(() => {
    const generation = current;
    generation.current++;
    running.current = false;
    setProgress(null);
    setReviewComments(false);
    setVerified(null);
    setReview(false);
    setPrepared(null);
    setReceipt(null);
    setUnresolvedId(null);
    setBusy(false);
    setNotice(null);
    setError(null);
    setRecoveryError(null);
    if (qa && actor && !confirmedHref) {
      try {
        const id = tipId ?? localStorage.getItem(lastKey);
        const saved = id ? communityTipTransport.read(id, actor) : null;
        if (saved && saved.action !== "reject") {
          setReceipt(saved);
          setReview(true);
        } else if (!tipId && !saved && id && /^0x[0-9a-f]{64}$/.test(id)) {
          // A reservation survives a closed tab even if the wallet never replied.
          setUnresolvedId(id);
        }
      } catch (e) {
        setRecoveryError(e instanceof Error ? e.message : "The saved proposal could not be read.");
      }
    }
    return () => {
      generation.current++;
    };
  }, [qa, actor, signer, tipId, lastKey, recoveryAttempt, confirmedHref]);

  const address = row?.recipient.address || (row && state.people.get(row.recipient.lockHash)?.address) || "";
  useEffect(() => {
    if (!row || row.id !== tipId || !mayEdit) return;
    if (loaded.current === row.id) {
      if (address && !recipientEdited.current) setFields(d => d.recipient ? d : {...d, recipient: address});
      if (detailed && !descriptionEdited.current && state.description && !state.descriptionError && !state.descriptionLoading) {
        setFields(d => d.fullDescription === state.description ? d : {...d, fullDescription: state.description!});
      }
      return;
    }
    loaded.current = row.id;
    const tags = visibleContributionTags(row.data.metadata.contribution_type_tags);
    const type = communityContributionTypes.find(value => value.toLowerCase() === tags[0]?.toLowerCase());
    const byHash = detailed && !address;
    setFields({
      ...(detailed ? {
        contributionType: type ?? "",
        additionalTags: type ? tags.slice(1) : tags,
        fullDescription: state.description || (previous ? "" : row.summary),
        recipientMode: byHash ? "lockHash" as const : "address" as const,
      } : {}),
      title: row.title,
      recipient: byHash ? row.recipient.lockHash : address,
      summary: row.summary,
      rewards: row.rewards.map((r) => ({assetId: r.asset.id, amount: formatRewardAmount(r.amount, r.asset.decimals)})),
      expirationSeconds:
        row.data.metadata.contribution_type_tags
          .find((t) => t.startsWith("ckboost:expiration-seconds:"))
          ?.slice("ckboost:expiration-seconds:".length) ??
        state.registry?.data?.tipping.expirationSeconds ??
        "2592000",
    });
  }, [row, tipId, mayEdit, address, state.registry, detailed, previous, state.description, state.descriptionError, state.descriptionLoading]);

  const [editingReward, setEditingReward] = useState<number | null>(null);
  // Removing group separators can collapse the browser's selection at the
  // end of the field. Restore it before the first keystroke can append a digit.
  const ungrouping = useRef<HTMLInputElement | null>(null);
  useLayoutEffect(() => {
    const input = ungrouping.current;
    ungrouping.current = null;
    if (input && input === document.activeElement) input.select();
  }, [editingReward]);
  const addRewardButton = useRef<HTMLButtonElement>(null);
  const lastRewardAmount = useRef<HTMLInputElement>(null);
  const rewardFocus = useRef<"add" | "amount" | null>(null);
  useEffect(() => {
    // The Add button becomes disabled at the limit. Move focus only after
    // the new input is mounted or removing a row has re-enabled the button.
    const target = rewardFocus.current;
    rewardFocus.current = null;
    if (target === "amount") lastRewardAmount.current?.focus();
    if (target === "add") addRewardButton.current?.focus();
  }, [draft.rewards.length]);
  const max = BigInt(state.registry?.data?.tipping.expirationSeconds ?? "0");
  const savedDuration = row?.data.metadata.contribution_type_tags
    .find((tag) => tag.startsWith("ckboost:expiration-seconds:"))
    ?.slice("ckboost:expiration-seconds:".length);
  // Keep the short expiry local to new proposals on the verified community
  // deployment. Edits continue to use their original duration and policy.
  const qaHour = !tipId && available && !state.settingsError && state.registry?.available &&
    state.registry.data?.protocolTypeHash === release.protocolHash &&
    state.registry.cell?.cellOutput.type?.hash() === release.registryTypeHash && (max === 0n || max > 3_600n);
  const expirationOptions = tipExpirationOptions(max, savedDuration, draft.expirationSeconds, qaHour ? "3600" : undefined)
    .map(option => qaHour && option.value === "3600" ? {...option, label: "1 hour · QA"} : option);
  useEffect(() => {
    if (!review && max > 0n) {
      // Prefill can be queued in the same render. Clamp the loaded duration, not the initial default.
      setFields((d) => {
        const duration = BigInt(d.expirationSeconds);
        return duration === 0n || duration > max ? {...d, expirationSeconds: max.toString()} : d;
      });
    }
  }, [max, draft.expirationSeconds, review]);

  function validate(next: Draft) {
    return {...validateAdminTipDraft(next, assets), ...(detailed ? validateCommunityFields(next) : {})};
  }

  function discardSnapshot() {
    if (!hasSnapshot.current) return;
    storeSessionDraft(draftKey, null);
    hasSnapshot.current = false;
    setRestored(null);
  }

  function update<K extends keyof Draft>(key: K, value: Draft[K]) {
    if (busy || receipt || review) return;
    // Never resurrect an earlier review over subsequent edits or save new
    // typing until the user explicitly requests another message signature.
    discardSnapshot();
    if (key === "recipient" || key === "recipientMode") recipientEdited.current = true;
    if (key === "fullDescription") descriptionEdited.current = true;
    const patch = key === "recipientMode" ? {[key]: value, recipient: ""}
      : key === "contributionType" && typeof value === "string" ? {
        [key]: value, additionalTags: fields.additionalTags?.filter(tag =>
          tag.trim().normalize("NFKC").toLowerCase() !== value.toLowerCase()),
      } : {[key]: value};
    setLocalReference("");
    setMatchedReference(null);
    setUnpublished(null);
    setFields(d => ({...d, ...patch}));
    setPrepared(null);
    // Keep outstanding errors visible and re-index reward errors after removing a row.
    if (Object.keys(errors).length) setErrors(validate({...draft, ...patch}));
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
      setNotice(null);
      setError(e instanceof Error ? e.message : "The proposal could not be submitted.");
      // Publication is separate from transaction signing. In particular a
      // timeout isn't evidence that the first public write failed.
      if (e instanceof ProposalPublicationError && !receipt) {
        setLocalReference(e.reference);
        setUnpublished(e instanceof ProposalPublicationMissing ? e : null);
        setPrepared(null);
        setVerified(null);
        setReviewComments(true);
        return;
      }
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
        setProgress(null);
        setBusy(false);
      }
    }
  }

  function closeReview() {
    if (busy && progress !== 0 && progress !== 1) return;
    restoreFocus.current = true;
    // Cancelling a message request cannot dismiss the wallet itself. Invalidate
    // its result before re-enabling this form, even if it resolves much later.
    current.current++;
    running.current = false;
    setBusy(false);
    setReview(false);
    setProgress(null);
    setReviewComments(false);
    setVerified(null);
    setPrepared(null);
    setError(null);
    setNotice(null);
  }

  function initializeComments() {
    if (!canWrite || !signer || !actor || busy || receipt || !mayEdit || !scope || !qaProposalStorageEnabled()) return;
    void run(async (guard) => {
      if (resumePendingTransaction()) return;
      storeSessionDraft(draftKey, draft);
      hasSnapshot.current = true;
      setProgress(0);
      const request = draft.recipientMode === "lockHash"
        ? authorizeProposalComments(signer, actor, draft, guard, scope)
        : authorizeProposalComments(signer, actor, draft, guard);
      const authorization = await request.catch(reason => {
        if (!walletRequestCanceled(reason)) throw reason;
        if (guard()) setNotice("You canceled the message in your wallet. No new description was published.");
        return null;
      });
      if (!guard() || !authorization) return;
      setProgress(1);
      const result = await storeProposalDescription(authorization, guard);
      if (!guard()) return;
      if (result.text !== (draft.fullDescription ?? draft.summary)) throw new Error("The verified description does not match your proposal.");
      setLocalReference(result.reference);
      await prepareUnsigned(guard, result.reference, "just-published");
    });
  }

  // A different tab may have signed while this review was open. A lastKey
  // alone is only a reservation, so look for a validated receipt as well.
  function resumePendingTransaction() {
    if (!actor || (tipId && !priorReference)) return false;
    const id = tipId ?? localStorage.getItem(lastKey);
    const saved = id ? communityTipTransport.read(id, actor) : null;
    if (!saved || saved.action === "reject") return false;
    setPrepared(null);
    setVerified(null);
    setReviewComments(false);
    setReceipt(saved);
    return true;
  }

  function checkDescription(reference: string) {
    if (!actor || readProposalDescription(reference, {actor, draft}) !== (draft.fullDescription ?? draft.summary))
      throw new Error("The local description has changed. Close this review and check the draft.");
    if (state.rows?.some(r => (!tipId || r.id !== tipId) && r.proposer.lockHash === actor && r.data.metadata.long_description === reference))
      throw new Error("This description is already attached to a proposal. Check your proposals before continuing.");
  }

  function resumeDescription(republish = false) {
    if (!canWrite || !actor || busy || receipt || !reviewComments || !qaProposalStorageEnabled()) return;
    void run(async (guard) => {
      if (resumePendingTransaction()) return;
      if (!state.rows || state.error || state.loading) throw new Error("Wait for existing proposals to load before resuming.");
      const reference = localReference.trim();
      if (republish) {
        if (!unpublished?.canRetry || reference !== unpublished.reference) return;
        checkDescription(reference);
        await retryProposalPublication(reference, {actor, draft}, guard);
        if (!guard() || resumePendingTransaction()) return;
      }
      await prepareUnsigned(guard, reference, republish ? "just-published" : "saved");
    });
  }

  // Verification only prepares an unsigned preview. Include the verified
  // event alongside actual fees and expiry, then require a separate wallet
  // action and re-read the event once more before requesting a signature.
  async function prepareUnsigned(guard: () => boolean, reference: string | null, source: "saved" | "just-published" = "saved") {
    if (!guard() || !scope || !signer || !actor || !canWrite || !mayEdit || receipt) return;
    if (reference !== null) {
      if (resumePendingTransaction()) return;
      checkDescription(reference);
      // Both publication paths have just read back the signed pair. A
      // restored ID or a refreshed preview still needs its own readback.
      if (source === "saved") {
        await verifyPublishedProposalDescription(reference, {actor, draft});
        if (!guard() || resumePendingTransaction()) return;
      }
      setUnpublished(null);
    }
    setVerified(reference);
    setReviewComments(false);
    const action = tipId ? "resubmit" : "create";
    const payload = reference !== null ? {...draft, descriptionNevent: reference} : draft;
    const next = await prepareCommunityTipAction(scope, signer, action, {draft: payload, row: tipId ? row ?? undefined : undefined, expectedActor: actor});
    if (!guard()) return;
    if (next.actorLockHash !== actor || next.action !== action || (tipId && next.campaignTypeId !== tipId))
      throw new Error("The wallet or proposal changed. Review it again.");
    setPrepared(next);
  }

  function prepare() {
    if (!canWrite || !mayEdit || !scope || !signer || !actor || receipt || busy) return;
    const found = validate(draft);
    focusInvalid.current = Object.keys(found).length > 0;
    setErrors(found);
    if (focusInvalid.current) return;
    if (!review) setAttempt(value => value + 1);
    setReview(true);
    setPrepared(null);
    // Resubmissions do not inherit the new form's query string. A previous QA
    // reference must be verified or explicitly replaced, never silently dropped.
    if (priorReference && !verified) {
      setReviewComments(true);
      void run(async (guard) => {
        if (resumePendingTransaction()) return;
        if (!qaProposalStorageEnabled()) throw new Error("Local proposal storage is unavailable on this site.");
        const reference = localReference || (restored && findSavedProposalDescription(actor, draft)) || priorReference;
        try {
          checkDescription(reference);
        } catch (error) {
          // A normal edit needs a new message. Keep the old event intact and
          // never reuse it to prepare or sign a modified proposal.
          if (reference === priorReference && error instanceof ProposalDraftMismatch) return;
          throw error;
        }
        await prepareUnsigned(guard, reference);
      });
      return;
    }
    if (!verified && (detailed || (!tipId && new URLSearchParams(window.location.search).get("qaComments") === "local"))) {
      if (detailed && (!tipId || restored) && !localReference.trim()) {
        // A re-opened tab has no in-memory event ID. Offer a matching signed
        // description, but require an explicit check before preparing a tx.
        try {
          const match = findSavedProposalDescription(actor, draft);
          setMatchedReference(match);
          if (match) setLocalReference(match);
        } catch {
          setReview(false);
          setRecoveryError("Cannot check for saved descriptions. Check browser storage and retry before signing again.");
          return;
        }
      }
      setReviewComments(true);
      if (!qaProposalStorageEnabled()) setError("Local proposal storage is unavailable on this site.");
      return;
    }
    void run(guard => prepareUnsigned(guard, verified));
  }

  function submit() {
    if (!canWrite || !signer || !actor || checkOnly || (!receipt && (!prepared || !mayEdit)) || (receipt && receipt.phase !== "signed"))
      return;
    void run(async (guard) => {
      let saved = receipt;
      if (!saved && prepared) {
        if (resumePendingTransaction()) return;
        if (deadline !== null && Date.now() >= deadline) {
          markExpired();
          return;
        }
        if (verified) {
          checkDescription(verified);
          await verifyPublishedProposalDescription(verified, {actor, draft});
          if (!guard() || resumePendingTransaction()) return;
          if (deadline !== null && Date.now() >= deadline) {
            markExpired();
            return;
          }
        }
        if (!tipId) localStorage.setItem(lastKey, prepared.campaignTypeId);
        setProgress("preparing");
        setNotice("Checking the transaction before requesting a signature…");
        let requested = false;
        try {
          saved = await communityTipTransport.sign(signer, prepared, guard, undefined, () => {
            if (!guard()) return;
            requested = true;
            setProgress(2);
            setNotice("Waiting for your wallet. Keep this tab open. If no window appears, open your wallet extension to check for a signature request.");
          });
        } catch (reason) {
          // MetaMask can reject with a plain provider object. Never interpret a
          // preflight failure, an existing receipt or a send error as a refusal.
          if (!guard() || !requested) throw reason;
          if (!walletRequestCanceled(reason)) {
            if (reason instanceof Error) throw reason;
            throw new Error("The wallet request did not complete. Check your wallet before trying again.");
          }
          if (communityTipTransport.read(prepared.campaignTypeId, actor)) throw reason;
          if (!tipId && localStorage.getItem(lastKey) === prepared.campaignTypeId) {
            localStorage.removeItem(lastKey);
            setUnresolvedId(null);
          }
          setNotice(verified
            ? "You canceled the transaction in your wallet. No transaction was sent. Your signed description is still available."
            : "You canceled the transaction in your wallet. No transaction was sent.");
          return;
        }
        if (!guard()) return;
        setNotice(null);
        setReceipt(saved);
      }
      if (!saved || !guard()) return;
      if (deadline !== null && Date.now() >= deadline) {
        markExpired();
        return;
      }
      setProgress(3);
      setNotice("Submitting the saved transaction…");
      const sent = await communityTipTransport.broadcast(signer, saved.campaignTypeId, actor, guard);
      if (guard()) {
        setNotice(null);
        setReceipt(sent);
      }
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
      discardSnapshot();
      const href = `/revamp/tipping/${receipt.campaignTypeId}`;
      setConfirmedHref(href);
      setReceipt(null);
      setReview(false);
      setPrepared(null);
      if (localStorage.getItem(lastKey) === receipt.campaignTypeId) localStorage.removeItem(lastKey);
      void queries.invalidateQueries({queryKey: ["revamp-public-tipping", scope.network, scope.protocolHash]});
      router.push(href);
    });
  }

  const transaction = receipt ?? prepared;
  const proposalContent = review && !receipt && (
    <>
      <h3>{draft.title}</h3>
      {detailed && <p>Contribution type · {draft.contributionType}</p>}
      {!!draft.additionalTags?.length && <p>Additional tags · {draft.additionalTags.join(", ")}</p>}
      <p>{draft.recipientMode === "lockHash" ? "Recipient lock hash" : "Recipient"} {draft.recipient}</p>
      <p style={{whiteSpace: "pre-wrap"}}>{draft.summary}</p>
      {detailed && draft.fullDescription && (
        <div>
          <strong>Full description</strong>
          <ContributorRichText content={draft.fullDescription} imagesAsLinks />
          <details className={common.claimDetails}>
            <summary>Original text</summary>
            <p style={{whiteSpace: "pre-wrap", overflowWrap: "anywhere"}}>{draft.fullDescription}</p>
          </details>
        </div>
      )}
    </>
  );
  const proposalTerms = review && !receipt && (
    <>
      {draft.rewards.map(({assetId, amount}) => {
        const asset = assets.find(a => a.id === assetId);
        const label = asset
          ? tipRewardLabel({asset, amount: parseRewardAmount(amount, asset.decimals, true), precisionKnown: true})
          : `${amount} ${assetId}`;
        return <p key={assetId}>Requested reward · {label}</p>;
      })}
      <p>Proposal expiration · {expirationOptions.find(o => o.value === draft.expirationSeconds)?.label
        ?? (draft.expirationSeconds === "0" ? "No expiration" : draft.expirationSeconds + " seconds")}</p>
    </>
  );
  const verification = state.verificationStatus === "checking" ? (
    <p role="status" className={common.note}>Checking Telegram verification…</p>
  ) : state.verificationStatus === "error" ? (
    <div role="alert" className={common.error}>
      We couldn’t check your Telegram verification.{" "}
      <button type="button" className={common.textLink} onClick={() => void state.retryVerification()}>Retry verification</button>
    </div>
  ) : state.verificationStatus === "unverified" ? (
    <TippingVerification state={state} inline />
  ) : null;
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
    <p className={common.note}><LoadingSkeleton label="Checking QA contract…" lines={3}/></p>
  ) : null;

  return (
    <RevampSiteShell>
      <main id="revamp-main" className={`${common.main} ${styles.formPage} ${form.page}`}>
        <Breadcrumb parents={[{label:"Tipping", href:"/revamp/tipping"}]} current={title} className={styles.breadcrumb} />
        <header className={styles.detailHeading}>
          <h1>{title}</h1>
          <p>
            {tipId
              ? "Update your proposal and resubmit it for review."
              : "Submit a contribution for platform admin review. Approved proposals appear on the public Tipping page."}
          </p>
        </header>

        {confirmedHref ? (
          <div className={common.notice}>
            <p role="status">Proposal confirmed. Opening proposal details…</p>
            <RevampButton asChild>
              <a ref={confirmedLink} href={confirmedHref}>View proposal</a>
            </RevampButton>
          </div>
        ) : !state.account.isConnected ? (
          <div className={common.notice}>
            {connectorOpened && !isOpen ? (
              <p role="status">No account connected. Unlock your wallet and allow this site to access an account, then try again.</p>
            ) : <p>Connect your wallet to submit a proposal.</p>}
            <RevampButton
              disabled={isOpen}
              onClick={(event) => {
                connectorOpener.current = event.currentTarget;
                open();
              }}
            >
              Connect wallet
            </RevampButton>
          </div>
        ) : !actor ? (
          state.account.error && !state.account.isLoading ? (
            <div role="alert" className={common.error}>
              We couldn’t read your wallet account.{" "}
              <button type="button" className={common.textLink} onClick={state.account.refresh}>Retry wallet</button>
            </div>
          ) : <p role="status" className={common.note}>Checking your wallet account…</p>
        ) : recoveryError ? (
          <div role="alert" className={common.error}>
            <p>{recoveryError}</p>
            <RevampButton onClick={() => setRecoveryAttempt((n) => n + 1)}>Retry recovery</RevampButton>
          </div>
        ) : receipt && progress === null ? (
          <div className={common.notice}>
            <p>This wallet has a saved proposal transaction.</p>
            <RevampButton ref={reviewButton} onClick={() => setReview(true)}>Review saved transaction</RevampButton>
          </div>
        ) : state.loading ? (
          <p role="status" className={common.notice}>
            Loading proposal…
          </p>
        ) : tipId && (state.error || !row || row.id !== tipId) ? (
          <div role="alert" className={common.error}>
            <p>{state.error ? "Could not load the proposal." : "This proposal is unavailable in the current protocol."}</p>
            <RevampButton variant="secondary" onClick={() => void state.refresh()}>Retry</RevampButton>
          </div>
        ) : !mayEdit ? (
          <p role="alert" className={common.error}>
            Only the original proposer can edit and resubmit a rejected proposal.
          </p>
        ) : (
          <form
            inert={progress !== null}
            className={`${styles.form} ${form.proposal}`}
            onSubmit={(e) => {
              e.preventDefault();
              prepare();
            }}
          >
            {restored && !review && (
              <p role="status" className={common.notice}>
                Restored this tab’s proposal draft. Check your wallet for pending requests before signing again.
              </p>
            )}
            {unresolvedId && !review && (
              <div role="status" className={common.notice}>
                {previousProposal ? (
                  <Link prefetch={false} href={`/revamp/tipping/${unresolvedId}`}>View previous proposal · {previousProposal.title}</Link>
                ) : (
                  <p>No receipt was saved for a previous request. Check My proposals and any pending wallet requests before signing again.</p>
                )}
                <details><summary>Previous proposal ID</summary><code style={{overflowWrap: "anywhere"}}>{unresolvedId}</code></details>
              </div>
            )}
            {row?.rejectionReason && (
              <div className={form.reason}>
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
                aria-required="true"
                aria-describedby={errors.title ? "proposal-title-error" : undefined}
                maxLength={200}
                value={fields.title}
                onChange={(e) => update("title", e.target.value)}
                disabled={busy}
                aria-invalid={Boolean(errors.title)}
              />
              {errors.title && <small id="proposal-title-error" role="alert">{errors.title}</small>}
            </label>
            {detailed ? <>
              {previous && state.descriptionError && (
                <p className={common.error} role="alert">
                  Could not load the previous full description. Retry or enter a replacement.{" "}
                  <button type="button" className={common.textLink} onClick={() => void state.retryDescription()}>Retry</button>
                </p>
              )}
              <ProposalContributionFields fields={fields} busy={busy} errors={errors} update={update} />
            </> : <>
              <label className={styles.field}>
                <span>
                  Recipient <b>*</b>
                </span>
                <RevampTextarea
                  rows={1}
                  className={form.recipient}
                  aria-label="Recipient CKB address"
                  aria-required="true"
                  aria-describedby={errors.recipient ? "proposal-recipient-error" : undefined}
                  spellCheck={false}
                  autoCapitalize="none"
                  placeholder="Enter recipient’s CKB address"
                  value={fields.recipient}
                  onChange={(e) => update("recipient", e.target.value)}
                  disabled={busy}
                  aria-invalid={Boolean(errors.recipient)}
                />
                {errors.recipient && <small id="proposal-recipient-error" role="alert">{errors.recipient}</small>}
              </label>
              <label className={styles.field}>
                <span>
                  Contribution summary <b>*</b>
                </span>
                <RevampTextarea
                  aria-label="Contribution summary"
                  rows={3}
                  className={form.summary}
                  aria-required="true"
                  aria-describedby={errors.summary ? "proposal-summary-error" : undefined}
                  maxLength={4000}
                  value={fields.summary}
                  onChange={(e) => update("summary", e.target.value)}
                  disabled={busy}
                  aria-invalid={Boolean(errors.summary)}
                />
                {errors.summary && <small id="proposal-summary-error" role="alert">{errors.summary}</small>}
              </label>
            </>}
            <section className={form.rewards} aria-labelledby="proposal-rewards">
              <div>
                <h2 id="proposal-rewards">Requested reward</h2>
                <p className={styles.formHint}>If approved and endorsed, this reward is paid from the community pool.</p>
              </div>
              <div className={form.rewardGrid} aria-hidden="true">
                <span>Type</span>
                <span>Amount</span>
                <span />
              </div>
              {draft.rewards.map((reward, i) => (
                <div key={i} className={form.rewardGrid}>
                  <RevampSelect
                    label={`Reward ${i + 1} asset`}
                    triggerClassName={form.select}
                    contentClassName={form.assetOptions}
                    value={reward.assetId}
                    disabled={busy}
                    onValueChange={(id) => {
                      // Radix can emit an empty native change while mounting options during prefill.
                      if (!id || !assets.some(a => a.id === id) || draft.rewards.some(r => r.assetId === id)) return;
                      update(
                        "rewards",
                        draft.rewards.map((r, n) => (n === i ? {assetId: id, amount: ""} : r))
                      );
                    }}
                    options={assets.map((a) => ({
                      value: a.id,
                      label: a.symbol,
                      disabled: a.id !== reward.assetId && draft.rewards.some((r) => r.assetId === a.id),
                    }))}
                  />
                  <RevampInput
                    ref={i === draft.rewards.length - 1 ? lastRewardAmount : undefined}
                    aria-label={`Reward ${i + 1} amount`}
                    aria-invalid={Boolean(errors[`reward-${i}`]) || (i === 0 && missingAmount)}
                    aria-describedby={errors[`reward-${i}`] ? `proposal-reward-${i}-error` : i === 0 && missingAmount ? "proposal-rewards-error" : undefined}
                    inputMode="decimal"
                    value={editingReward === i ? reward.amount : reward.amount.replace(/^\d{1,39}(?=\.|$)/,
                      digits => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ","))}
                    onFocus={event => {
                      if (event.currentTarget.value !== reward.amount) ungrouping.current = event.currentTarget;
                      setEditingReward(i);
                    }}
                    onBlur={() => setEditingReward(null)}
                    onChange={(e) => {
                      // Keep the draft ungrouped and exact. Never reinterpret malformed separators as larger amounts.
                      const input = e.target.value;
                      const amount = /^\d{1,3}(,\d{3})+(\.\d*)?$/.test(input) ? input.replaceAll(",", "") : input;
                      update("rewards", draft.rewards.map((r, n) => (n === i ? {...r, amount} : r)));
                    }}
                    disabled={busy}
                  />
                  <button
                    type="button"
                    className={form.trash}
                    disabled={busy}
                    aria-label={`Remove reward ${i + 1}`}
                    onClick={() => {
                      if (i === draft.rewards.length - 1) rewardFocus.current = "add";
                      update("rewards", draft.rewards.filter((_, n) => n !== i));
                    }}
                  >
<FigmaIcon name="trash" size={16}/>
                  </button>
                  {errors[`reward-${i}`] && (
                    <small role="alert" id={`proposal-reward-${i}-error`}>
                      {errors[`reward-${i}`]}
                    </small>
                  )}
                </div>
              ))}
              <button
                ref={addRewardButton}
                type="button"
                className={form.add}
                aria-describedby={errors.rewards && !draft.rewards.length ? "proposal-rewards-error" : undefined}
                data-exhausted={draft.rewards.length >= assets.length || undefined}
                disabled={busy || draft.rewards.length >= assets.length}
                onClick={() => {
                  const next = assets.find((a) => !draft.rewards.some((r) => r.assetId === a.id));
                  if (!next) return;
                  rewardFocus.current = "amount";
                  update("rewards", [...draft.rewards, {assetId: next.id, amount: ""}]);
                }}
              >
                Add reward
              </button>
              {errors.rewards && (
                <p role="alert" id="proposal-rewards-error">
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
                triggerClassName={form.select}
                value={draft.expirationSeconds}
                disabled={busy}
                onValueChange={(v) => {
                  if (expirationOptions.some(o => o.value === v)) update("expirationSeconds", v);
                }}
                options={expirationOptions}
              />
            </label>
            {!review && verification}
            {!review && availability}
            {error && !review && (
              <p role="alert" className={common.error}>
                {error}
              </p>
            )}
            <div className={`${styles.formActions} ${form.actions}`}>
              <RevampButton variant="secondary" asChild>
                <Link prefetch={false} href={tipId ? `/revamp/tipping/${tipId}` : "/revamp/tipping"}
                  onClick={event => {
                    if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) discardSnapshot();
                  }}>
                  Cancel
                </Link>
              </RevampButton>
              <RevampButton ref={reviewButton} type="submit" disabled={busy || !canWrite}>
                {tipId ? "Resubmit for review" : "Submit for review"}
              </RevampButton>
            </div>
          </form>
        )}
        {progress === 0 || progress === 1 || (verified && progress !== null) ? (
          <ProposalProgress step={progress} onCancel={closeReview} flowId={flowId} title={transactionTitle}
            txHash={receipt?.transactionHash}/>
        ) : progress !== null ? (
          <SigningProgress title={transactionTitle} flowId={flowId}
            stage={progress === 2 ? "wallet" : progress === 3 ? "submitting" : progress}
            detail={notice ?? undefined} txHash={receipt?.transactionHash}/>
        ) : review && reviewComments ? (
          <CommunityModal title="Review proposal" onClose={closeReview}>
            <div className={common.modalText}>
              {proposalContent}
              {proposalTerms}
              {priorReference && !localReference.trim() ? (
                <>
                  <p>{error
                    ? "Check the original draft and browser before signing a new version."
                    : "This draft has changed. Sign a new version to update the contribution."}</p>
                  <p>A new version creates a separate local comments list and replaces the reference on resubmission. This message does not send a transaction or incur a fee.</p>
                  <details><summary>Previous Nostr event</summary><code>{priorReference}</code></details>
                </>
              ) : (
                <>
                  {!error && matchedReference && localReference.trim() === matchedReference && (
                    <p role="status">Found a signed description for this wallet and draft. Verify it to continue without signing the message again.</p>
                  )}
                  {!localReference.trim() && <p>Sign a message to initialize comments for this proposal on this device. No transaction or fee is involved in this step.</p>}
                  {qaProposalStorageEnabled() && (
                    <details open={Boolean(localReference)}>
                      <summary>Resume with a saved description</summary>
                      <div className={form.resume}>
                        <label className={styles.field}>
                          <span>Local Nostr event ID</span>
                          <RevampTextarea aria-label="Local Nostr event ID" rows={2} maxLength={207} placeholder="nevent1…" spellCheck={false}
                            value={localReference} disabled={busy} onChange={e => {setLocalReference(e.target.value); setUnpublished(null); setError(null);}} />
                        </label>
                        <p>Use the same wallet, browser and unchanged draft. Clear the ID to start a new comments list.</p>
                      </div>
                    </details>
                  )}
                </>
              )}
              <p>Comments and the signed description stay in this browser. Submitting the proposal later makes the summary and event ID public on CKB Testnet.</p>
            </div>
            {error && <p role="alert" className={common.error}>{error}</p>}
            {notice && <p role="status" className={common.note}>{notice}</p>}
            {verification}{availability}
            <div className={common.modalActions}>
              <RevampButton variant="secondary" onClick={closeReview}>Cancel</RevampButton>
              {unpublished?.canRetry && unpublished.reference === localReference.trim() && (
                <RevampButton variant="secondary" disabled={busy || !canWrite || !mayEdit} onClick={() => resumeDescription(true)}>
                  Publish saved description
                </RevampButton>
              )}
              {unpublished && !unpublished.canRetry && unpublished.reference === localReference.trim() && (
                <RevampButton variant="secondary" disabled={busy} onClick={() => {
                  setLocalReference("");
                  setMatchedReference(null);
                  setUnpublished(null);
                  setError(null);
                }}>
                  Review a new message
                </RevampButton>
              )}
              <RevampButton loading={busy} disabled={busy || !canWrite || !mayEdit || !qaProposalStorageEnabled()}
                onClick={localReference.trim() ? () => resumeDescription() : initializeComments}>
                {localReference.trim() ? "Verify saved description" : priorReference ? "Sign new version" : "Sign comments request"}
              </RevampButton>
            </div>
          </CommunityModal>
        ) : review && (
          <ProposalTransactionPanel receipt={receipt} busy={busy} notice={notice} error={error} onClose={closeReview}
            flowId={flowId} title={transactionTitle}>
            <div className={common.modalText}>
              {receipt ? (
                <>
                  <p>
                    {receipt.phase === "signed"
                      ? "Your signature is saved."
                      : "Submission was attempted. Check confirmation before continuing."}
                  </p>
                </>
              ) : (
                <>
                  {proposalContent}
                  {proposalTerms}
                  {deadline != null && (
                    <p>
                      Expires <time dateTime={new Date(deadline).toISOString()}>
                        {new Date(deadline).toISOString().slice(0, 19).replace("T", " ")} UTC
                      </time>. The duration starts when you prepare the transaction.
                    </p>
                  )}
                  {verified && <details><summary>Verified local Nostr event</summary><code>{verified}</code></details>}
                  {prepared && (
                    <details style={{overflowWrap: "anywhere"}}>
                      <summary>Transaction details</summary>
                      <p>Proposal ID <code>{prepared.campaignTypeId}</code></p>
                      <p>Transaction hash <code>{prepared.transactionHash}</code></p>
                    </details>
                  )}
                  <p>{verified
                    ? "Your proposal, summary and event ID will be public on CKB Testnet. The signed description stays in this browser."
                    : "Your proposal and summary will be public on CKB Testnet."}</p>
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
            {checkOnly && !error && !busy && <p role="alert" className={common.error}>
              {deadline === undefined ? "Could not verify the saved proposal deadline. Check confirmation only."
                : receipt ? "This signed proposal has expired. You can still check confirmation."
                : "This proposal preview has expired. Refresh the preview before signing."}
            </p>}
            {!receipt && error && (
              <p role="alert" className={common.error}>
                {error}
              </p>
            )}
            {!receipt && notice && (
              <p role="status" className={common.note}>
                {notice}
              </p>
            )}
            {(!receipt || (receipt.phase === "signed" && !checkOnly)) && <>{verification}{availability}</>}
            <div className={common.modalActions}>
              {receipt ? (
                <>
                  {receipt.phase === "signed" && !checkOnly && (
                    <RevampButton loading={busy} disabled={!canWrite} onClick={submit}>
                      Submit saved signature
                    </RevampButton>
                  )}
                  <RevampButton variant="secondary" loading={busy} onClick={checkConfirmation}>
                    Check confirmation
                  </RevampButton>
                </>
              ) : prepared ? (
                <>
                  {verified && <RevampButton variant="secondary" disabled={busy} onClick={closeReview}>Cancel</RevampButton>}
                  {deadline !== null && (
                    <RevampButton variant="secondary" disabled={busy || !canWrite || !mayEdit} onClick={prepare}>
                      Refresh preview
                    </RevampButton>
                  )}
                  <RevampButton loading={busy} disabled={expired || !canWrite || !mayEdit} onClick={submit}>
                    Continue to wallet
                  </RevampButton>
                </>
              ) : (
                !busy && (
                  <RevampButton disabled={!canWrite || !mayEdit} onClick={prepare}>
                    Retry review
                  </RevampButton>
                )
              )}
            </div>
          </ProposalTransactionPanel>
        )}
      </main>
    </RevampSiteShell>
  );
}

function ProposalTransactionPanel({receipt, busy, notice, error, onClose, children, flowId, title}: {
  flowId: string; title: string;
  receipt: CommunityTipReceipt | null; busy: boolean; onClose: () => void; children: ReactNode;
  notice: string | null; error: string | null;
}) {
  if (!receipt) return <CommunityModal title="Review proposal transaction" busy={busy} onClose={onClose}>
    {children}
  </CommunityModal>;
  const signed = receipt.phase === "signed";
  return <SigningProgress title={title} flowId={flowId} txHash={receipt.transactionHash} stage={signed ? "submitting" : "confirming"}
    paused={signed} error={error} onClose={busy ? undefined : onClose}
    detail={notice ?? (signed ? busy ? "Checking the saved transaction…" : "Signature saved. Check the proposal before submission." : undefined)}>
    {children}
  </SigningProgress>;
}
