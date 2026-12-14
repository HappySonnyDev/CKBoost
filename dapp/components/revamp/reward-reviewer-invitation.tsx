"use client";

import {useId, useState} from "react";
import * as Select from "@radix-ui/react-select";
import type {RewardPreviewReviewer} from "@/lib/revamp/reward-creation";
import {useRevampTheme} from "./theme";
import {RevampButton, RevampIcon, RevampInput, RevampSelect} from "./ui";
import styles from "./reward-reviewer-invitation.module.css";

const permissions = [
  {value:"view",label:"View",description:"View campaign details, quests, and export submissions."},
  {value:"edit",label:"Edit",description:"Extend deadlines, approve submissions, fund rewards, select winners, and conclude this campaign."},
] as const;

function PermissionSelect({label,value,onChange,defaultOpen=false}: {label:string;value:RewardPreviewReviewer["permission"];onChange:(value:RewardPreviewReviewer["permission"])=>void;defaultOpen?:boolean}) {
  const {portalContainer} = useRevampTheme();
  return <Select.Root defaultOpen={defaultOpen} value={value} onValueChange={next => onChange(next as RewardPreviewReviewer["permission"])}>
    <Select.Trigger aria-label={label} className={styles.selectTrigger}><Select.Value/><Select.Icon asChild><RevampIcon name="caret-down"/></Select.Icon></Select.Trigger>
    <Select.Portal container={portalContainer ?? undefined}><Select.Content position="popper" sideOffset={4} align="start" collisionPadding={16} className={styles.options}>
      <Select.Viewport>{permissions.map(permission => <Select.Item className={styles.option} key={permission.value} value={permission.value} textValue={permission.label}>
        <div><Select.ItemText>{permission.label}</Select.ItemText><p>{permission.description}</p></div><Select.ItemIndicator className={styles.selected} aria-hidden="true"/>
      </Select.Item>)}</Select.Viewport>
    </Select.Content></Select.Portal>
  </Select.Root>;
}

/** UI simulation only: invitation identifiers are not resolved or published. */
export function RewardReviewerInvitation({reviewers,onChange,openOptions=false}: {reviewers:RewardPreviewReviewer[];onChange:(reviewers:RewardPreviewReviewer[])=>void;openOptions?:boolean}) {
  const id = useId();
  const [method,setMethod] = useState<RewardPreviewReviewer["method"]>("address");
  const [identifier,setIdentifier] = useState("");
  const [permission,setPermission] = useState<RewardPreviewReviewer["permission"]>("view");
  const [error,setError] = useState("");
  const [notice,setNotice] = useState("");
  const [removed,setRemoved] = useState<{reviewer:RewardPreviewReviewer;index:number}|null>(null);
  const invite = () => {
    const value = identifier.trim();
    // Only basic input shape is checked in this offline UI. No address-to-lock lookup.
    if (method === "hash" ? !/^0x[0-9a-f]{64}$/i.test(value) : !/^(ckb|ckt)1[023456789acdefghjklmnpqrstuvwxyz]{45,190}$/.test(value)) {setError(method === "hash" ? "Enter a complete 32-byte lock hash, starting with 0x." : "Enter a full CKB address. Abbreviated addresses cannot be invited.");return;}
    if (reviewers.some(reviewer => reviewer.identifier.toLowerCase() === value.toLowerCase())) {setError("This reviewer is already in the list.");return;}
    if (reviewers.length >= 100) {setError("This preview supports up to 100 reviewers.");return;}
    const nextId = Math.max(0,...reviewers.map(reviewer => reviewer.id)) + 1;
    onChange([...reviewers,{id:nextId,name:`Reviewer ${nextId}`,identifier:value,method,permission}]);
    setIdentifier("");setPermission("view");setError("");setRemoved(null);setNotice("Reviewer added to this local draft.");
  };
  return <section className={styles.panel} aria-label="Campaign permissions">
    <div className={styles.heading}><h2>Campaign permissions</h2><p>Invite reviewers and choose what they can do in this campaign.</p></div>
    <form className={styles.invitation} onSubmit={event => {event.preventDefault();invite();}} noValidate>
      <div className={styles.field}><span>Input method</span><RevampSelect label="Reviewer input method" value={method} options={[{value:"address",label:"CKB address"},{value:"hash",label:"Lock hash"}]} onValueChange={value => {setMethod(value as RewardPreviewReviewer["method"]);setIdentifier("");setError("");}}/></div>
      <div className={styles.field}><label htmlFor={`${id}-identifier`}>Reviewer {method === "address" ? "CKB address" : "lock hash"}</label><RevampInput id={`${id}-identifier`} placeholder={method === "address" ? "ckt1q…m8x2" : "0x…"} autoComplete="off" spellCheck={false} aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : undefined} value={identifier} onChange={event => {setIdentifier(event.target.value);setError("");}}/></div>
      <div className={styles.field}><span>Permission</span><PermissionSelect label="Invitation permission" value={permission} onChange={setPermission} defaultOpen={openOptions}/></div>
      <RevampButton type="submit" className={styles.invite}>Invite reviewer</RevampButton>
    </form>
    {error && <p id={`${id}-error`} className={styles.error} role="alert">{error}</p>}
    <h3>Current reviewers</h3>
    <div className={styles.list}>{reviewers.length ? reviewers.map((reviewer,index) => <div className={styles.reviewer} key={reviewer.id} role="group" aria-label={`Reviewer ${reviewer.name}`}>
      <div className={styles.identity}><span className={styles.avatar} aria-hidden="true">{reviewer.name.split(" ").map(part => part[0]).join("").slice(0,2)}</span><div><strong>{reviewer.name}</strong><p title={reviewer.identifier}>{reviewer.identifier.length > 24 ? `${reviewer.identifier.slice(0,7)}…${reviewer.identifier.slice(-4)}` : reviewer.identifier}</p></div></div>
      <div className={styles.reviewerPermission}><PermissionSelect label={`Permission for ${reviewer.name}`} value={reviewer.permission} onChange={value => {onChange(reviewers.map(current => current.id === reviewer.id ? {...current,permission:value} : current));setNotice(`${reviewer.name} now has ${value === "view" ? "View" : "Edit"} access in this local draft.`);setRemoved(null);}}/></div>
      <RevampButton variant="secondary" className={styles.remove} aria-label={`Remove ${reviewer.name}`} onClick={() => {onChange(reviewers.filter(current => current.id !== reviewer.id));setRemoved({reviewer,index});setNotice(`${reviewer.name} removed from this local draft.`);}}><span className={styles.trash} aria-hidden="true"/>Remove</RevampButton>
    </div>) : <div className={styles.empty}><strong>No reviewers yet</strong><p>Invite a reviewer above to help manage this campaign.</p></div>}</div>
    {notice && <p className={styles.notice} role="status">{notice}{removed && <button type="button" onClick={() => {if(reviewers.some(reviewer => reviewer.id === removed.reviewer.id || reviewer.identifier.toLowerCase() === removed.reviewer.identifier.toLowerCase()))return;const next=[...reviewers];next.splice(removed.index,0,removed.reviewer);onChange(next);setNotice(`${removed.reviewer.name} restored.`);setRemoved(null);}}>Undo</button>}</p>}
  </section>;
}
