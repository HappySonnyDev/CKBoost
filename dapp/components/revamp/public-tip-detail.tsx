"use client";
import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import {Breadcrumb} from "./breadcrumb";
import {useEffect, useMemo, useRef, useState} from "react";
import {useQuery} from "@tanstack/react-query";
import Link from "next/link";
import type {PublicContributor} from "@/lib/revamp/public-leaderboard-model";
import {ccc} from "@ckb-ccc/connector-react";
import {usePublicTipping} from "@/lib/revamp/use-public-tipping";
import {useAdminTipping} from "@/lib/revamp/use-admin-tipping";
import {formatRewardAmount} from "@/lib/revamp/admin-rewards-model";
import {readProfileTipGrants} from "@/lib/revamp/profile-tip-grants";
import {readSavedPersonalTip} from "@/lib/revamp/personal-tip-transactions";
import {withProfileDeadline} from "@/lib/revamp/profile-model";
import {ProposalHistory, ProposalRewards} from "./proposal-receipt";
import {useTipSocial, tipSocialEnabled} from "@/lib/revamp/use-tip-social";
import {isPublicTip} from "@/lib/revamp/tip-review-queue";
import {ProposalLikes, ProposalDiscussion} from "./tip-social";
import socialStyles from "./tip-social.module.css";
import detail from "./proposal-receipt.module.css";
import {CommunityModal, ContributorIdentity} from "./community-shared";
import {ContributorRichText} from "./contributor-rich-text";
import {ProposalText} from "./proposal-text";
import {RevampSiteShell} from "./site-shell";
import {RevampButton, RevampTag} from "./ui";
import {communityContributionTypes} from "@/lib/revamp/community-tip-fields";
import {CommunityTipStatus, TipRewardAmounts} from "./public-tipping";
import {CheckSavedRejection, TipRejectionModal} from "./tip-rejection";
import {DirectTipModal} from "./personal-tip";
import {TipWriteProgress} from "./tip-write-progress";
import common from "./public-community.module.css";
import styles from "./public-tipping.module.css";

type State = ReturnType<typeof usePublicTipping>;
type ApprovalReview = {key: string; terms: string | null; request?: symbol; error?: string};

function useProposalGrant({selected: row, scope}: State, recipient: PublicContributor | null) {
  const active = row?.status === "granted" && !!recipient && !!scope;
  const query = useQuery({
    queryKey: [
      "revamp-public-tipping",
      scope?.network,
      scope?.protocolHash,
      scope?.protocolCell.outPoint.txHash,
      "proposal-grant",
      row?.id,
      row?.cell.outPoint.txHash,
      row?.cell.outPoint.index.toString(),
      recipient?.lockHash,
    ],
    enabled: active,
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: 60_000,
    queryFn: async ({signal}) => {
      if (!scope || !row || !recipient) throw new Error("Missing proposal recipient.");
      const target = {...scope, walletLock: recipient.lock, lockHash: recipient.lockHash, address: recipient.address};
      const {grants} = await withProfileDeadline(
        (active) => readProfileTipGrants(target, [row], active, {includePointsOnly: true}),
        signal,
        60_000
      );
      const grant = grants.find((g) => g.transactionHash === row.cell.outPoint.txHash);
      if (!grant) throw new Error("The recorded grant could not be verified.");
      return grant;
    },
  });
  return {grant: active && query.isSuccess ? query.data : null, error: active && query.isError, retry: query.refetch};
}

function Expiration({at, now, exact = false, banner = false}: {at: number; now: number; exact?: boolean; banner?: boolean}) {
  const deadline = new Date(at);
  if (!Number.isFinite(deadline.getTime())) return null;
  const iso = deadline.toISOString();
  if (exact) return <p>Approval deadline · <time dateTime={iso}>{iso.slice(0, 19).replace("T", " ")} UTC</time></p>;
  const remaining = at - now;
  const day = 86_400_000;
  const days = Math.ceil(remaining / day);
  const underOneDay = remaining > 0 && remaining < day;
  const date = new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(at);
  const time = new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    hour: "2-digit",
    minute: "2-digit",
    second: remaining < day ? "2-digit" : undefined,
    hourCycle: "h23",
  }).format(at);
  const when = `${date} at ${time} UTC`;
  const label = days > 0 ? `Expires in ${days} ${days === 1 ? "day" : "days"}` : "Expired";
  if (banner) return (
    <div className={socialStyles.expiration} data-urgent={remaining <= 3 * day}>
      <span>{remaining <= 3 * day ? label : "Proposal expiration"}</span>
      <time dateTime={iso}>{when}</time>
    </div>
  );
  return (
    <time dateTime={iso} className={remaining <= 3 * day ? detail.urgent : undefined}>
      {underOneDay || remaining > 3 * day ? `Expires ${when}` : `${label} (${when})`}
    </time>
  );
}

function approvalProgress(review: ReturnType<typeof useAdminTipping>, expired: boolean) {
  const phase = review.operation?.phase;
  if (phase === "confirmed") return "Refreshing proposal details…";
  if (phase === "submitting") return "Submitting your signed approval to CKB…";
  if (phase === "confirming")
    return "Waiting for network confirmation. Stay on this page and do not sign again.";
  if (expired) return "The approval deadline has passed. Do not sign while the final check is in progress.";
  if (phase === "validating") return "Wallet response received. Checking the transaction before submission. Do not sign again.";
  if (phase === "signing") return "Stay on this page and check your wallet for a request.";
  return "Checking the proposal and your approval permissions…";
}

export function PublicTipDetail({tipId}: {tipId: string}) {
  const state = usePublicTipping(tipId),
    review = useAdminTipping({tipId}),
    {open} = ccc.useCcc(),
    [tipping, setTipping] = useState<{id:ccc.Hex; person:PublicContributor} | null>(null),
    [savedTip, setSavedTip] = useState<{key:string; id:ccc.Hex; person:PublicContributor} | null>(null),
    [direct, setDirect] = useState<PublicContributor | null>(null),
    [approve, setApprove] = useState<ApprovalReview | null>(null),
    [reject, setReject] = useState<string | null>(null);
  const row = state.selected;
  const candidate: PublicContributor | null | undefined = row && state.people.get(row.recipient.lockHash);
  const recipient =
    candidate?.address &&
    candidate.lockHash === row?.recipient.lockHash &&
    candidate.lock?.hash() === candidate.lockHash
      ? candidate
      : null;
  const proposer = row && state.people.get(row.proposer.lockHash);
  const own = !!row && row.proposer.lockHash === state.account.lockHash;
  const tags = row?.data.metadata.contribution_type_tags.filter(tag => !tag.toLowerCase().startsWith("ckboost:")) ?? [];
  const formatted = communityContributionTypes.some(type => type === tags[0]);
  // Older drafts stored the entire contribution as the on-chain fallback.
  // Show the lead paragraph only once we can render the matching full text below.
  const intro = row?.data.metadata.long_description && state.localDescription &&
    !state.descriptionLoading && !state.descriptionError && state.description?.trim() === row.summary.trim()
    ? row.summary.trim().split(/\r?\n[ \t]*\r?\n/, 1)[0]
    : row?.summary;
  const revised = state.history?.some(event => event.kind === "resubmitted");
  function detailSubtitle() {
    if (row?.status === "pending" && !expired) {
      if (!own) return "This proposal is awaiting platform admin review.";
      return revised
        ? "Your revised proposal is awaiting platform admin review."
        : "Your proposal is awaiting platform admin review.";
    }
    if (row?.status === "rejected") {
      if (own) return "You can update this proposal and submit it for review again.";
      return "This proposal was rejected after review.";
    }
    if (row?.status === "endorsing" && !expired && sameWallet && lockHash && row.supporters.includes(lockHash) &&
      !state.error && !review.pendingReceipt && !review.pendingReceiptError) {
      const count = row.requiredApprovals - row.supporters.length;
      const vote = row.supporters[0] === lockHash ? "You approved and published this proposal." : "Your endorsement is recorded.";
      if (count > 0) return `${vote} Waiting for ${count} more endorsement${count === 1 ? "" : "s"}.`;
    }
    return "Contribution, community reward and endorsement progress";
  }
  const {scope, account: {lockHash}} = state;
  const reviewKey = scope && row && state.account.isConnected && lockHash
    ? [scope.network, scope.protocolHash, lockHash, row.id, row.cell.outPoint.txHash, row.cell.outPoint.index].join(":") : null;
  const rejectionKey = state.isAdmin ? reviewKey : null;
  const rejecting = !!rejectionKey && reject === rejectionKey;
  useEffect(() => {setReject(null);}, [rejectionKey]);
  const active = approve?.key === reviewKey ? approve : null;
  if (approve && !active) setApprove(null);
  const busy = !!active?.request;
  const paymentOpen = Boolean(tipping || direct);
  const error = active?.error;
  // A refetch can replace the policy without spending this proposal cell.
  const policy = state.registry?.cell?.outPoint;
  const protocol = scope?.protocolCell.outPoint;
  const terms = [
    protocol?.txHash, protocol?.index, policy?.txHash, policy?.index, state.registry?.data?.revision,
    row?.requiredApprovals, row?.expiresAt,
  ].join(":");
  const sameWallet = !!reviewKey && review.viewerLockHash === lockHash;
  const savedVote = sameWallet && row && review.pendingReceipt?.action ===
    `support:${row.id}:${row.cell.outPoint.txHash}:${row.cell.outPoint.index}`;
  const hasRecord = savedVote || (sameWallet && (review.pendingReceiptError || review.operation?.transactionHash));
  // The write guard can detect expiry before a background tab's timer fires.
  const stopped = error?.includes("This proposal expired before submission.");
  const expired = row?.status === "expired" || (row?.expiresAt != null && state.now >= row.expiresAt) || !!stopped;
  const showDiscussion = Boolean(row && isPublicTip(row) && (row.status === "granted" || !expired) &&
    !state.error && tipSocialEnabled());
  const social = useTipSocial({id: row?.id ?? null, actor: lockHash ?? null, enabled: showDiscussion});
  const actionBusy = busy || rejecting || paymentOpen || social.busy;
  const socialProps = {state, social, disabled: !!active?.terms || busy || rejecting || paymentOpen, connect: open};
  const underReview = (row?.status === "pending" && !expired) || row?.status === "rejected";
  const canTip =
    !!recipient &&
    !!state.scope &&
    !state.peopleError &&
    !state.error &&
    !expired &&
    row?.status === "endorsing" &&
    recipient.lockHash !== lockHash;
  const canReview = sameWallet && review.canApprove && !expired && !review.pendingReceipt && !review.pendingReceiptError &&
    !state.error && (row?.status === "pending" || row?.status === "endorsing") && !row.supporters.includes(lockHash as ccc.Hex);
  const approvalOpen = canReview && active?.terms === terms;
  // Expiry removes the button that would normally receive focus on close.
  const approvalNotice = useRef<HTMLParagraphElement>(null);
  const detailTitle = useRef<HTMLHeadingElement>(null);
  const actionOpen = rejecting || !!tipping;
  const wasActionOpen = useRef(false);
  useEffect(() => {
    // Rejection and personal-tip dialogs stay open to explain expiry. Wait for
    // dismissal before moving focus if the original action has disappeared.
    if (wasActionOpen.current && !actionOpen && (!row || expired) && document.activeElement === document.body) {
      detailTitle.current?.focus();
    }
    wasActionOpen.current = actionOpen;
  }, [actionOpen, expired, row]);
  useEffect(() => {
    if (expired && !approvalOpen && document.activeElement === document.body) approvalNotice.current?.focus();
  }, [expired, approvalOpen]);
  // Retire the confirmation, preserving any pending operation or expiry notice.
  // Terminal rows report recorded votes in place of the old threshold.
  if (active?.terms && !approvalOpen) setApprove({...active, terms: null});
  const approvalAlert = expired && (!hasRecord || stopped || !error)
    ? hasRecord
      ? "This proposal has expired. Check the transaction status before taking any further action."
      : "This proposal has expired. Submission stopped. Do not sign any open request."
    : error ?? (savedVote ? "Check the saved approval before continuing." :
      active && !approvalOpen ? "Approval conditions changed. Review the proposal again." : null);
  const approvalFeedback = busy && (approvalOpen || hasRecord) ? (
    <TipWriteProgress title={row?.status === "pending" ? "Approve proposal" : "Endorse proposal"}
      operation={review.operation} detail={approvalProgress(review, expired)}/>
  ) : busy ? (
    <p ref={approvalNotice} tabIndex={expired ? -1 : undefined} className={common.modalText} role="status">
      {!approvalOpen && !expired && !hasRecord
        ? "Approval conditions changed. Do not sign any open request."
        : approvalProgress(review, expired)}
    </p>
  ) : approvalAlert && (
    <p ref={approvalNotice} tabIndex={expired ? -1 : undefined} className={common.error} role="alert">{approvalAlert}</p>
  );
  async function handleApproval(action: "check" | "approve") {
    const checkOnly = action === "check";
    if (!reviewKey || !row || busy || (checkOnly ? !savedVote : !approvalOpen)) return;
    if (!checkOnly && row.expiresAt != null && Date.now() >= row.expiresAt) {
      setApprove({key: reviewKey, terms: null, error: "This proposal expired before submission."});
      return;
    }
    // A previous wallet's delayed result must not close or update a new review.
    const request = Symbol();
    setApprove({key: reviewKey, terms: checkOnly ? null : terms, request});
    try {
      if (checkOnly) await review.checkPendingConfirmation();
      else await review.approve(row);
      setApprove(current => current?.request === request ? null : current);
      void state.refresh();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setApprove(current => current?.request === request ? {...current, request: undefined, error: message} : current);
    }
  }
  // Only restore the connected sender's personal-tip receipt.
  const recoveryKey = scope && lockHash && !tipping
    ? [scope.network, scope.protocolHash, lockHash, tipId].join(":") : null;
  useEffect(() => {
    if (!scope || !lockHash || !recoveryKey) {setSavedTip(null); return;}
    try {
      const previous = readSavedPersonalTip(scope, lockHash);
      const id = previous?.receipt.memo.proposalId;
      if (!previous || !id || id !== tipId) {setSavedTip(null); return;}
      // The signed transfer proves the original destination even if today's
      // proposal or contributor lookup is unavailable or has changed.
      const person:PublicContributor = {
        lock:previous.lock, lockHash:previous.receipt.memo.recipient, address:previous.address,
        name:null, userTypeId:null, telegram:false, submissions:[],
      };
      setSavedTip(old=>old?.key===recoveryKey && old.person.address===person.address ? old : {key:recoveryKey,id,person});
    } catch {setSavedTip(null);}
  }, [scope, lockHash, tipId, recoveryKey]);
  const payment = useProposalGrant(state, recipient);
  // Personal history contains both directions. Only incoming payments tied to
  // this exact proposal belong in its totals and transfer receipts.
  const tips = useMemo(
    () =>
      (state.personalTips ?? []).filter(
        (e) => e.memo.proposalId === row?.id && e.memo.recipient === row?.recipient.lockHash
      ),
    [state.personalTips, row?.id, row?.recipient.lockHash]
  );
  const personalTotals = useMemo(() => {
    const totals = new Map<string, bigint>();
    for (const e of tips)
      if (e.memo.sender === state.account.lockHash)
        totals.set(e.memo.assetId, (totals.get(e.memo.assetId) ?? 0n) + BigInt(e.memo.amount));
    return [...totals].map(([id, amount]) => {
      const asset = state.assets.find((a) => a.id === id);
      return asset ? `${formatRewardAmount(amount, asset.decimals)} ${asset.symbol}` : `${amount} base units`;
    });
  }, [tips, state.account.lockHash, state.assets]);
  // A background tab can resume with an enabled button before its timer runs.
  // Only gate new actions. Saved receipts must stay accessible after expiry.
  function deadlinePassed() {
    if (row?.expiresAt == null || Date.now() < row.expiresAt) return false;
    state.recheckDeadlines();
    return true;
  }
  function addTip() {
    if (!canTip || deadlinePassed()) return;
    if (!state.account.isConnected) {
      open();
      return;
    }
    setTipping({id:row.id,person:recipient});
  }
  function directTip(person:PublicContributor) {
    if (!state.account.isConnected) open();
    else setDirect(person);
  }
  return (
    <RevampSiteShell>
      <main id="revamp-main" className={common.main}>
        <div className={common.body + " " + detail.body}>
          <Breadcrumb parents={[{label:"Tipping", href:"/revamp/tipping"}]} current={row?.title??"Proposal"} className={styles.breadcrumb + " " + detail.breadcrumb} />
          <header className={styles.detailHeading}>
            <h1 ref={detailTitle} tabIndex={-1}>{row?.title ?? "Tip proposal"}</h1>
            <p aria-live="polite">{detailSubtitle()}</p>
          </header>
          {state.loading && (
            <p className={common.notice} role="status">
              Loading proposal…
            </p>
          )}
          {state.peopleError && (
            <p className={common.error} role="alert">
              {state.peopleError.message}{" "}
              <button type="button" onClick={() => void state.refresh()}>
                Retry contributor
              </button>
            </p>
          )}
          {state.error && (
            <p className={common.error} role="alert">
              {state.error.message}{" "}
              <button type="button" onClick={() => void state.refresh()}>
                Retry
              </button>
            </p>
          )}
          {!state.loading && !state.error && !row && (
            <p className={common.notice}>This proposal is unavailable in the current protocol.</p>
          )}
          {savedTip && savedTip.key === recoveryKey && (!canTip || recipient.lockHash !== savedTip.person.lockHash) && (
            <RevampButton variant="secondary" disabled={actionBusy} onClick={()=>setTipping(savedTip)}>
              Check saved tip
            </RevampButton>
          )}
          {row && (
            <div className={styles.detailColumns + " " + detail.detailPage}>
              <div className={socialStyles.mainColumn}>
                {showDiscussion && row.status !== "granted" && row.expiresAt != null && (
                  <Expiration at={row.expiresAt} now={state.now} banner />
                )}
                <article className={styles.proposal}>
                  <div className={styles.statusBar} data-social={showDiscussion || undefined}>
                    <CommunityTipStatus row={expired && (row.status === "pending" || row.status === "endorsing") ? {...row, status: "expired"} : row} />
                    {showDiscussion && <ProposalLikes key={row.id + lockHash} {...socialProps} />}
                    {!showDiscussion && !underReview && row.status !== "granted" && row.expiresAt != null && (
                      <Expiration at={row.expiresAt} now={expired ? Math.max(state.now, row.expiresAt) : state.now} />
                    )}
                  </div>
                  {row.status === "rejected" && (
                    <div className={detail.rejection}>
                      <div>
                        <strong>Reason for rejection</strong>
                        <p>{row.rejectionReason || "No reason provided."}</p>
                      </div>
                      {own && (
                        <RevampButton asChild>
                          <Link prefetch={false} href={`/revamp/tipping/${row.id}/edit`}>
                            Edit and resubmit
                          </Link>
                        </RevampButton>
                      )}
                    </div>
                  )}
                  <div className={styles.proposalBody}>
                    <section className={detail.intro}>
                      {underReview ? <h2>{row.title}</h2> : tags[0] && <h2>{tags[0]}</h2>}
                      {(tags.length > 1 || (underReview && formatted)) && (
                        <div className={detail.tags} aria-label="Contribution tags">
                          {tags.slice(underReview ? 0 : 1).map((tag, index) =>
                            <RevampTag key={index}>{tag}</RevampTag>)}
                        </div>
                      )}
                      <p>{intro}</p>
                    </section>
                    <div className={styles.people + " " + detail.people}>
                      <div>
                        <p>Proposed by</p>
                        {proposer ? (
                          <ContributorIdentity
                            person={proposer}
                            own={proposer.lockHash === state.account.lockHash}
                            onTip={actionBusy ? undefined : directTip}
                          />
                        ) : (
                          <span title={row.proposer.lockHash}>{row.proposer.name ?? "Anonymous"}</span>
                        )}
                      </div>
                      <div>
                        <p>Recipient</p>
                        {recipient ? (
                          <ContributorIdentity
                            person={recipient}
                            own={recipient.lockHash === state.account.lockHash}
                            onTip={actionBusy ? undefined : directTip}
                          />
                        ) : (
                          <span title={row.recipient.lockHash}>
                            {state.peopleError ? "Address unavailable" : "Resolving recipient…"}
                          </span>
                        )}
                      </div>
                    </div>
                    {row.data.metadata.long_description && (
                      <section>
                        <h2>Contribution</h2>
                        <div className={styles.contribution}>
                          {state.descriptionLoading ? (
                            <p><LoadingSkeleton label="Loading contribution…" lines={3}/></p>
                          ) : state.descriptionError ? (
                            <p className={common.error} role="alert">
                              {state.localDescription ? "This description is unavailable in this browser. The on-chain summary is shown above." : "The contribution could not be loaded."}{" "}
                              <button type="button" onClick={() => void state.retryDescription()}>
                                Retry
                              </button>
                            </p>
                          ) : state.localDescription && formatted ? (
                            <ContributorRichText content={state.description ?? ""} imagesAsLinks />
                          ) : state.localDescription ? (
                            <ProposalText text={state.description ?? ""} />
                          ) : (
                            <ContributorRichText content={state.description || "No full description provided."} />
                          )}
                        </div>
                      </section>
                    )}
                    <section className={styles.requested + " " + detail.requested}>
                      <h2>{payment.grant ? "Community tip paid" : "Requested community tip"}</h2>
                      <ProposalRewards rewards={payment.grant?.rewards ?? row.rewards} />
                      {row.status === "granted" &&
                        !payment.grant &&
                        (payment.error ? (
                          <p role="alert">
                            Payment could not be verified.{" "}
                            <button type="button" onClick={() => void payment.retry()}>
                              Retry payment
                            </button>
                          </p>
                        ) : (
                          <p role="status">
                            {state.peopleError
                              ? "Payment verification needs the recipient address."
                              : "Verifying community payment…"}
                          </p>
                        ))}
                    </section>
                    {canReview && reviewKey && (
                      <div className={styles.reviewActions}>
                        <RevampButton disabled={actionBusy} onClick={() => {
                          if (!deadlinePassed()) setApprove({key: reviewKey, terms});
                        }}>
                          {row.status === "pending" ? "Approve proposal" : "Endorse proposal"}
                        </RevampButton>
                        {rejectionKey && row.status === "pending" && (
                          <RevampButton variant="secondary" disabled={actionBusy} onClick={() => {
                            if (!deadlinePassed()) setReject(rejectionKey);
                          }}>
                            Reject proposal
                          </RevampButton>
                        )}
                      </div>
                    )}
                    {!actionBusy && rejectionKey && lockHash && scope?.network === "testnet" && scope.client.addressPrefix === "ckt" &&
                      (row.status === "expired" || row.status === "rejected") && (
                        <CheckSavedRejection id={row.id} actor={lockHash} onOpen={() => setReject(rejectionKey)} />
                      )}
                    {(active || savedVote) && (!approvalOpen || busy) && approvalFeedback}
                    {savedVote && (
                      <RevampButton variant="secondary" disabled={actionBusy} onClick={() => void handleApproval("check")}>
                        Check confirmation
                      </RevampButton>
                    )}
                  </div>
                </article>
                {showDiscussion && (
                  <ProposalDiscussion key={row.id + lockHash} {...socialProps}>
                    <ProposalHistory state={state} row={row} grant={payment.grant} tips={tips} social={social.data} />
                  </ProposalDiscussion>
                )}
              </div>
              <aside className={styles.detailAside} hidden={showDiscussion && row.status === "granted"}>
                {!underReview && row.status !== "granted" && (
                  <section className={styles.personal + " " + detail.personal}>
                    <div>
                      <h2>Personal tip</h2>
                      <p>
                        {expired
                          ? "This proposal has expired."
                          : state.peopleError
                          ? "The recipient address is unavailable."
                          : !recipient
                          ? "Checking the recipient address…"
                          : recipient.lockHash === state.account.lockHash
                          ? "You cannot send a tip to yourself."
                          : personalTotals.length
                          ? "You’ve tipped " +
                            (recipient.name || "this recipient") +
                            " " +
                            personalTotals.join(" and ") +
                            "."
                          : state.assets.some((a) => a.kind === "udt")
                          ? "Send CKB or a supported UDT from your wallet."
                          : "Send CKB to this recipient from your wallet."}
                      </p>
                    </div>
                    {canTip && (
                      <RevampButton variant="secondary" disabled={actionBusy} onClick={addTip}>
                        {personalTotals.length ? "Add another tip" : "Add personal tip"}
                      </RevampButton>
                    )}
                  </section>
                )}
                {!showDiscussion && <ProposalHistory key={row.id} state={state} row={row} grant={payment.grant} tips={tips} />}
              </aside>
            </div>
          )}
        </div>
      </main>
      {tipping && state.scope && (
        <DirectTipModal
          scope={state.scope}
          recipient={tipping.person}
          proposalId={tipping.id}
          proposalUnavailable={!canTip || row?.id !== tipping.id || recipient?.lockHash !== tipping.person.lockHash}
          onClose={() => setTipping(null)}
          onConfirmed={() => void state.refresh()}
        />
      )}{" "}
      {direct && state.scope && (
        <DirectTipModal
          scope={state.scope}
          recipient={direct}
          onClose={() => setDirect(null)}
          onConfirmed={() => void state.refresh()}
        />
      )}
      {rejecting && row && state.scope && (
        <TipRejectionModal
          scope={state.scope}
          row={row}
          onClose={() => setReject(null)}
          onConfirmed={() => void state.refresh()}
        />
      )}
      {approvalOpen && row && !busy && (
        <CommunityModal
          title={row.status === "pending" ? "Approve proposal" : "Endorse proposal"}
          onClose={() => setApprove(null)}
          busy={busy}
        >
          <div className={`${common.modalText} ${styles.approvalSummary}`}>
            <p>{row.title}</p>
            {row.expiresAt != null && <Expiration at={row.expiresAt} now={state.now} exact />}
            <p>
              Recipient:
              <br />
              {row.recipient.address ?? row.recipient.lockHash}
            </p>
            <TipRewardAmounts rewards={row.rewards} />
            <p>
              {row.supporters.length} / {row.requiredApprovals} recorded approvals.{" "}
              {row.supporters.length + 1 >= row.requiredApprovals
                ? "This is the final approval. The transaction will pay the listed rewards if all checks pass."
                : "This vote will be recorded. No rewards will be paid until all required approvals and funding checks pass."}
            </p>
          </div>
          {approvalFeedback}
          <div className={common.modalActions}>
            <RevampButton onClick={() => void handleApproval("approve")}>
              Continue to wallet
            </RevampButton>
          </div>
        </CommunityModal>
      )}
    </RevampSiteShell>
  );
}
