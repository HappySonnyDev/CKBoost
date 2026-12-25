"use client";

import {useEffect, useRef, useState} from "react";
import type {ccc} from "@ckb-ccc/connector-react";
import {formatCampaignDeadline} from "@/lib/revamp/campaign-discovery";
import {assertCampaignCanReopen, CampaignConcludedError} from "@/lib/revamp/campaign-reopen-check";
import {readCreationAuthorization, type CreationAuthorizationSnapshot} from "@/lib/revamp/creation-authorization";
import {creationDateInput, creationUnixTime, decodeCreationDescription} from "@/lib/revamp/creation-content";
import {REVIEW_AUTH_TIMEOUT_MS, withReviewDeadline} from "@/lib/revamp/review-request";
import {reviewRewardQaDeadline, rewardQaOutPoint} from "@/lib/revamp/reward-qa-deadline";
import {readRewardQaDeadlineReceipt} from "@/lib/revamp/reward-qa-receipt";
import {CreationDeadlineReview, type DeadlineAction} from "./creation-deadline-review";
import {CreationModal} from "./creation-modal";
import {CreationDateTimeField} from "./creation-schedule";
import {RevampButton} from "./ui";
import styles from "./contributor.module.css";

type Props = {
  id: string;
  actor: string;
  signer: ccc.Signer;
  cell: ccc.Cell;
  expired: boolean;
  timeZone?: string;
  onRefresh: () => void;
  onResolved: (confirmed: boolean, endSeconds: string) => void;
};
type Access = {snapshot: CreationAuthorizationSnapshot; saved: DeadlineAction | null};

/** Mount only inside the independent test campaign, keyed by actor and campaign cell. */
export default function CampaignReopen({id, actor, signer, cell, expired, timeZone, onRefresh, onResolved}: Props) {
  const [access, setAccess] = useState<Access | null>(null);
  const [issue, setIssue] = useState("");
  const [open, setOpen] = useState(false);
  const [action, setAction] = useState<DeadlineAction | null>(null);
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pendingReview = useRef<symbol | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let active = true;
    const current = () => active;
    async function check() {
      setAccess(null);
      setIssue("");
      setAction(null);
      setOpen(false);
      setBusy(false);
      const saved = readRewardQaDeadlineReceipt(actor, id, localStorage);
      if (!expired && !saved) return;
      const snapshot = await withReviewDeadline(
        valid => readCreationAuthorization(signer, id, valid), REVIEW_AUTH_TIMEOUT_MS,
        "Checking the deadline timed out.", current);
      if (!active) return;
      if (snapshot.lockHash !== actor || snapshot.campaignTypeId !== id || !snapshot.campaignCell)
        throw Error("The campaign or wallet changed. Reload this page.");
      // Receipt recovery is read-only and can follow a replacement of the displayed cell.
      if (!saved) {
        if (rewardQaOutPoint(snapshot.campaignCell) !== rewardQaOutPoint(cell) || snapshot.campaignCell.outputData !== cell.outputData)
          throw Error("The campaign changed. Refresh the campaign to check the latest deadline.");
        await assertCampaignCanReopen(snapshot, current);
      }
      if (active) setAccess({snapshot, saved});
    }
    void check().catch(failure => {
      if (active && !(failure instanceof CampaignConcludedError))
        setIssue(failure instanceof Error ? failure.message : "The campaign could not be verified.");
    });
    return () => {active = false; pendingReview.current = null;};
  }, [actor, cell, expired, id, signer]);

  // An accepted invitation can replace the campaign cell while this page is open.
  // A retry must fetch a new parent snapshot as well as a new authorization.
  if (issue) return <span><span role="alert">{issue}</span>{" "}
    <button type="button" className={styles.extend} onClick={onRefresh}>Retry check</button></span>;
  if (!access) return null;
  const {snapshot, saved} = access;
  const zone = timeZone ?? decodeCreationDescription(snapshot.campaignData?.metadata?.long_description ?? "").timeZone
    ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const start = Number(snapshot.campaignData!.starting_time);
  const end = Number(snapshot.campaignData!.ending_time);
  function show() {
    if (saved) {setAction(saved); return;}
    const week = 7 * 86400;
    const now = Math.floor(Date.now() / 1000);
    setValue(creationDateInput(end + week > now + 60 ? end + week : now + week, zone));
    setError("");
    setOpen(true);
  }
  async function review() {
    if (pendingReview.current) return;
    setError("");
    let draft;
    try {
      draft = reviewRewardQaDeadline(snapshot, String(creationUnixTime(value, zone)));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Check the new deadline.");
      return;
    }
    // Guard synchronously, including clicks before React commits the disabled state.
    const request = Symbol();
    pendingReview.current = request;
    const current = () => pendingReview.current === request;
    setBusy(true);
    try {
      await assertCampaignCanReopen(snapshot, current);
      if (!current()) return;
      setAction(readRewardQaDeadlineReceipt(actor, id, localStorage) ?? draft);
      setOpen(false);
    } catch (failure) {
      if (current()) {
        setOpen(false);
        setIssue(failure instanceof Error ? failure.message : "The campaign could not be verified.");
      }
    } finally {
      if (current()) {
        pendingReview.current = null;
        setBusy(false);
      }
    }
  }
  return <>
    <button ref={trigger} type="button" className={styles.extend} onClick={show} disabled={!!action}>{saved ? "Check confirmation" : "Extend deadline"}</button>
    {open && <CreationModal open kind="deadline" title="Extend deadline"
      description="Extending the deadline reopens submissions. Approved submissions and draft awards are kept."
      onClose={() => {pendingReview.current = null; setOpen(false); setBusy(false);}}>
      <dl className={styles.deadlineDates}>
        <div><dt>Current start time</dt><dd>{formatCampaignDeadline(start * 1000, zone)}</dd></div>
        <div><dt>Current end time</dt><dd>{formatCampaignDeadline(end * 1000, zone)}</dd></div>
      </dl>
      <div className={styles.deadlineField}>
        <span>New deadline</span>
        <CreationDateTimeField deadline label="New deadline" timeZone={zone} value={value}
          disabled={busy} onChange={next => {setError(""); setValue(next);}}/>
        {error && <span role="alert" className={styles.deadlineIssue}>{error}</span>}
      </div>
      <div className={styles.deadlineReview}><RevampButton disabled={!value} loading={busy} onClick={review}>Extend &amp; reopen</RevampButton></div>
    </CreationModal>}
    {action && <CreationDeadlineReview snapshot={snapshot} action={action} zone={zone}
      onClose={() => {
        setAction(null);
        try {
          setAccess({snapshot, saved:readRewardQaDeadlineReceipt(actor, id, localStorage)});
          requestAnimationFrame(() => trigger.current?.focus({preventScroll:true}));
        } catch { onRefresh(); }
      }}
      onResolved={(confirmed, seconds) => {setAction(null); onResolved(confirmed, seconds);}}/>}
  </>;
}
