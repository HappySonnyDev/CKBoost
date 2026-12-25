"use client";
import {useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore} from "react";
import {useQuery} from "@tanstack/react-query";
import {ccc} from "@ckb-ccc/connector-react";
import type {ProfileReadScope} from "@/lib/revamp/profile-model";
import type {AdminTipRow} from "@/lib/revamp/admin-tipping-model";
import {useTipDeadline} from "@/lib/revamp/use-tip-deadline";
import {
  readCommunityTipCapability,
  prepareCommunityTipAction,
  communityTipTransport,
  confirmCommunityTipAction,
  type CommunityTipPrepared,
  type CommunityTipReceipt,
} from "@/lib/revamp/community-tipping-transactions";
import {formatRewardAmount} from "@/lib/revamp/admin-rewards-model";
import {CommunityModal} from "./community-shared";
import {SigningProgress, type SigningStage} from "./signing-progress";
import {RevampButton, RevampTextarea} from "./ui";
import common from "./public-community.module.css";

type RejectionProps = {scope: ProfileReadScope; row: AdminTipRow; onClose: () => void; onConfirmed: () => void};
type Rejection = CommunityTipPrepared | CommunityTipReceipt;

function matches(value: Rejection, id: ccc.Hex, actor: ccc.Hex) {
  return value.action === "reject" && value.campaignTypeId === id && value.actorLockHash === actor;
}

function targetsCurrentProposal(value: Rejection, row: AdminTipRow) {
  const previous = value.previous;
  return previous?.outPoint.txHash === row.cell.outPoint.txHash &&
    previous.outPoint.index === row.cell.outPoint.index.toString() && previous.outputData === row.cell.outputData;
}

function sameSignature(a: CommunityTipReceipt, b: CommunityTipReceipt) {
  return a.transactionHash === b.transactionHash && a.transactionHex === b.transactionHex;
}

// A storage event only reaches other documents. A late wallet response can
// persist the receipt after this page replaced its modal with the recovery link.
const localReceiptListeners = new Set<() => void>();
function watchStorage(notify: () => void) {
  localReceiptListeners.add(notify);
  window.addEventListener("storage", notify);
  return () => {
    localReceiptListeners.delete(notify);
    window.removeEventListener("storage", notify);
  };
}

// Reopen an existing receipt after a reload without exposing a new reject action.
export function CheckSavedRejection({id, actor, onOpen}: {id: ccc.Hex; actor: ccc.Hex; onOpen: () => void}) {
  const available = useSyncExternalStore(watchStorage, () => {
    try {
      const saved = communityTipTransport.read(id, actor);
      return !!saved && matches(saved, id, actor);
    } catch {return false;}
  }, () => false);
  return available ? <RevampButton variant="secondary" onClick={onOpen}>Check saved rejection</RevampButton> : null;
}

export function TipRejectionModal(props: RejectionProps) {
  const {scope, row} = props;
  const protocol = scope.protocolCell.outPoint, proposal = row.cell.outPoint;
  // A resubmission retains the proposal ID but spends the reviewed cell.
  const key = [scope.network, scope.protocolHash, protocol.txHash, protocol.index, scope.lockHash,
    row.id, proposal.txHash, proposal.index, row.expiresAt].join(":");
  return <RejectionSession key={key} {...props} />;
}

function RejectionSession({scope, row, onClose, onConfirmed}: RejectionProps) {
  const signer = ccc.useSigner();
  const [actor, setActor] = useState<ccc.Hex | null>(null);
  const [reason, setReason] = useState("");
  const [prepared, setPrepared] = useState<CommunityTipPrepared | null>(null);
  const [receipt, setReceipt] = useState<CommunityTipReceipt | null>(null);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState<SigningStage>("preparing");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [now, setNow] = useState(Date.now);
  useTipDeadline([row], setNow);
  const expired = row.status === "expired" || (row.expiresAt != null && now >= row.expiresAt);
  const closed = expired || row.status !== "pending";
  const session = useRef<{operation: symbol | null} | null>(null);
  const knownReceipt = useRef<CommunityTipReceipt | null>(null);
  const qa = scope.network === "testnet" && scope.client.addressPrefix === "ckt";
  const capability = useQuery({
    queryKey: ["community-tip-capability", scope.protocolHash, scope.protocolCell.outPoint.txHash],
    enabled: qa,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: ({signal}) => readCommunityTipCapability(scope, signal),
  });

  function refreshWallet() {
    session.current = null;
    setRevision((n) => n + 1);
  }

  const recover = useCallback((hash: ccc.Hex) => {
    // All three actions share a storage key. An admin may also be the original proposer.
    const saved = communityTipTransport.read(row.id, hash);
    if (saved && !matches(saved, row.id, hash))
      throw new Error("A different proposal action is saved. Check it in its original workflow before rejecting this proposal.");
    // A retry must not turn a missing or rolled-back receipt into permission to sign or send again.
    const previous = knownReceipt.current;
    if (previous?.actorLockHash === hash && (!saved || !sameSignature(saved, previous) ||
        (previous.phase === "broadcast-attempted" && saved.phase !== previous.phase)))
      throw new Error("The saved rejection is missing or changed. Keep its original receipt.");
    if (saved) knownReceipt.current = saved;
    return saved;
  }, [row.id]);

  useLayoutEffect(() => {
    const current: {operation: symbol | null} = {operation: null};
    session.current = current;
    setActor(null);
    setReason("");
    setPrepared(null);
    setReceipt(null);
    setError(null);
    setNotice(null);
    setRecoveryError(null);
    setBusy(false);
    // Some wallets switch accounts without replacing the connector object.
    const unsubscribe = signer?.onReplaced?.(() => {
      if (session.current === current) refreshWallet();
    });
    if (qa && signer) {
      void signer.getRecommendedAddressObj().then((address) => {
        if (session.current !== current) return;
        const hash = address.script.hash();
        const saved = recover(hash);
        setActor(hash);
        setReceipt(saved);
      }).catch((e) => {
        if (session.current === current)
          setRecoveryError(e instanceof Error ? e.message : "The wallet or saved rejection could not be checked.");
      });
    }
    return () => {
      if (session.current === current) session.current = null;
      unsubscribe?.();
    };
  }, [qa, signer, scope.client, revision, recover]);

  const available = qa && !capability.isError && capability.data?.available;
  // Public detail pages use the protocol lock as an inert read identity.
  const walletMatches = actor && (scope.lockHash === actor || scope.walletLock.eq(scope.protocolCell.cellOutput.lock));
  const isAdmin = actor && scope.protocol.protocol_config.admin_lock_hash_vec.some((h) => ccc.hexFrom(h) === actor);
  const canWrite = available && walletMatches && isAdmin && !closed && !recoveryError &&
    (!receipt || (receipt.phase === "signed" && targetsCurrentProposal(receipt, row)));

  function close() {
    session.current = null;
    onClose();
  }

  async function run(checkOnly = false) {
    const current = session.current;
    if (!current || current.operation || !actor || !signer || !qa || recoveryError) return;
    if (checkOnly ? !receipt : !canWrite || (!receipt && !reason.trim())) return;
    const operation = Symbol("rejection");
    const guard = () => session.current === current && current.operation === operation;
    // Background tabs can defer timers. Check the clock at each handoff,
    // while still allowing recovery of a signature that returned too late.
    const writeGuard = () => guard() && (row.expiresAt == null || Date.now() < row.expiresAt);
    const sameWallet = async () => {
      const connected = (await signer.getRecommendedAddressObj()).script.hash();
      if (!guard()) return false;
      if (connected === actor) return true;
      refreshWallet();
      return false;
    };
    current.operation = operation;
    setStage(checkOnly ? "confirming" : receipt ? "submitting" : "preparing");
    setBusy(true);
    setError(null);
    setNotice(null);
    let signed = receipt;
    try {
      if (!(await sameWallet()) || !guard()) return;
      const saved = recover(actor);
      // A receipt may appear in another tab while the reason or fee is being reviewed.
      if (saved && saved.phase !== signed?.phase) {
        setPrepared(null);
        setReceipt(saved);
        return;
      }
      if (checkOnly && signed) {
        const confirmed = await confirmCommunityTipAction(scope, signed);
        if (!guard()) return;
        if (!confirmed) {
          // Another tab may have submitted this exact signature during the check.
          const latest = recover(actor);
          if (!latest) throw new Error("The saved rejection is missing. Keep its original receipt.");
          setReceipt(latest);
          setNotice(latest.phase === "signed"
            ? "No broadcast attempt is recorded for this signed rejection. Keep the receipt and do not sign a replacement."
            : "Awaiting six canonical confirmations. No further signature is needed.");
          return;
        }
        if (!(await sameWallet()) || !guard()) return;
        recover(actor);
        await communityTipTransport.archiveConfirmed(scope.client, signed, guard);
        if (guard()) {
          onConfirmed();
          close();
        }
        return;
      }
      if (!writeGuard()) {setNow(Date.now()); return;}
      if (!signed) {
        if (!prepared) {
          const preview = await prepareCommunityTipAction(scope, signer, "reject", {row, reason, expectedActor: actor});
          if (!guard() || !(await sameWallet()) || !guard()) return;
          if (!writeGuard()) {setNow(Date.now()); return;}
          if (!matches(preview, row.id, actor) || !targetsCurrentProposal(preview, row) || preview.expiresAt !== row.expiresAt)
            throw new Error("The wallet or proposal changed. Review it again.");
          setPrepared(preview);
          return;
        }
        try {
          signed = await communityTipTransport.sign(signer, prepared, writeGuard, undefined, () => {
            if (writeGuard()) setStage("wallet");
          });
        } finally {
          // sign() may save before its final guard throws. Observers independently
          // check the stored action, proposal and actor, even on a failed request.
          for (const notify of localReceiptListeners) notify();
        }
        if (!guard()) return;
        if (!matches(signed, row.id, actor) || signed.transactionHash !== prepared.transactionHash)
          throw new Error("The saved signature differs from the reviewed rejection. Check its receipt.");
        knownReceipt.current = signed;
        setStage("submitting");
        setReceipt(signed);
        setPrepared(null);
        if (!(await sameWallet()) || !guard()) return;
      }
      // broadcast() looks up the active signature by ID and actor. Verify the exact
      // stored action and signed bytes again immediately before handing it that key.
      const active = recover(actor);
      if (!active || active.phase !== "signed" || !sameSignature(active, signed) || !targetsCurrentProposal(active, row))
        throw new Error("The saved rejection changed. Check its receipt before continuing.");
      if (!writeGuard()) {setNow(Date.now()); return;}
      const submitted = await communityTipTransport.broadcast(signer, row.id, actor, writeGuard);
      if (!guard()) return;
      if (!matches(submitted, row.id, actor) || !sameSignature(submitted, signed) || submitted.phase !== "broadcast-attempted")
        throw new Error("The submission could not be verified. Check the saved receipt.");
      knownReceipt.current = submitted;
      setReceipt(submitted);
      setNotice("Submitted. Check confirmation to continue.");
    } catch (e) {
      if (!guard()) return;
      if (!checkOnly && !writeGuard()) setNow(Date.now());
      else setError(e instanceof Error ? e.message : "The rejection could not be completed.");
      try {
        // A timeout may follow a durable broadcast attempt. Never offer to sign again.
        const recovered = recover(actor);
        if (recovered) {
          setReceipt(recovered);
          setPrepared(null);
        }
      } catch (readError) {
        setRecoveryError(readError instanceof Error ? readError.message : "The saved rejection could not be checked.");
      }
    } finally {
      if (guard()) {
        current.operation = null;
        setBusy(false);
      }
    }
  }

  if ((busy || receipt) && !recoveryError) {
    const needsSubmit = receipt?.phase === "signed";
    const checkingUnsent = needsSubmit && busy && stage === "confirming";
    return <SigningProgress title="Reject proposal" stage={busy && !checkingUnsent ? stage : needsSubmit ? "submitting" : "confirming"}
      detail={closed && busy && stage === "wallet" ? "Proposal closed. Reject any open request in your wallet."
        : checkingUnsent ? "Checking the saved rejection. No further signature is needed."
        : notice ?? (!busy && needsSubmit ? "Signature saved. Check the rejection before submission." : undefined)}
      error={error} paused={needsSubmit && (!busy || checkingUnsent)} txHash={receipt?.transactionHash} onClose={busy ? undefined : close}>
      {expired && <p className={common.note}>This proposal has expired. No rejection can be submitted.</p>}
      {receipt && !busy && <>
        <p className={common.note}>The signed rejection is saved. Check confirmation before another action.</p>
        <div className={common.modalActions}>
          {needsSubmit && !closed && (
            <RevampButton disabled={!canWrite} onClick={() => void run()}>Submit saved signature</RevampButton>
          )}
          <RevampButton onClick={() => void run(true)}>Check confirmation</RevampButton>
        </div>
      </>}
    </SigningProgress>;
  }
  return (
    <CommunityModal interactive={!closed} title={closed ? (receipt ? "Saved rejection" : "Proposal closed") : "Reject proposal?"} busy={busy} onClose={close}>
      {expired && <p className={common.note}>This proposal has expired. No rejection can be submitted.</p>}
      {recoveryError ? (
        <p role="alert" className={common.error}>{recoveryError}</p>
      ) : closed ? (!expired && <p className={common.note}>This proposal is no longer pending.</p>) : (
        <label className={common.formField}>
          <span style={{fontWeight:500, color:"var(--ckb-text-primary)"}}>Reason for rejection <span aria-hidden="true" style={{color:"var(--ckb-status-error-text)"}}>*</span></span>
          <RevampTextarea
            aria-label="Reason for rejection" required maxLength={1000} value={reason} disabled={busy}
            onChange={(e) => {setReason(e.target.value); setPrepared(null); setError(null);}}
            style={{height:78, resize:"none", paddingInline:16, fontSize:14, fontWeight:400, lineHeight:"20px"}}
          />
        </label>
      )}
      {prepared && !receipt && !recoveryError && !closed && (
        <div className={common.modalText}>
          <p>Additional proposal storage: {formatRewardAmount(prepared.storageShannons,8)} tCKB</p>
          <p>Network fee: {formatRewardAmount(prepared.feeShannons,8)} tCKB</p>
          <p>Paid by: Signing admin wallet</p>
        </div>
      )}
      {error && !recoveryError && <p role="alert" className={common.error}>{error}</p>}
      {notice && <p role="status" className={common.note}>{notice}</p>}
      {!qa ? <p className={common.note}>Rejections require the independent QA Testnet deployment.</p>
        : !signer ? <p className={common.note}>Connect the admin wallet to continue.</p>
        : !available ? (
          <div className={common.note}>
            {capability.isError ? "The QA contract could not be checked." : capability.data?.reason ?? "Checking QA contract…"}
            {capability.isError && (
              <RevampButton variant="secondary" loading={capability.isFetching} onClick={() => void capability.refetch()}>
                Retry contract check
              </RevampButton>
            )}
          </div>
        ) : actor && (!walletMatches || !isAdmin) && !receipt ? (
          <p className={common.note}>Connect the current platform admin wallet to reject this proposal.</p>
        ) : null}
      <div className={common.modalActions}>
        {recoveryError ? (
          <RevampButton onClick={refreshWallet}>Retry recovery</RevampButton>
        ) : !closed && (
          <RevampButton
            loading={busy} disabled={!reason.trim() || !canWrite}
            intent="danger"
            onClick={() => void run()}
          >
            {prepared ? "Continue to wallet" : "Reject proposal"}
          </RevampButton>
        )}
      </div>
    </CommunityModal>
  );
}
