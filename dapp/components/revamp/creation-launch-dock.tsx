"use client";

import { useId, useState } from "react";
import Link from "next/link";
import type { CreationPublishStage } from "@/lib/revamp/creation-publish";
import { CreationAsset } from "./creation-quest-editor";
import { RevampButton } from "./ui";
import { ProgressWheel, LaunchSteps } from "./publication-steps";
import styles from "./creation-launch-dock.module.css";

type Reference = {label: string; id: string};

export type Launch = {
  stage: CreationPublishStage;
  detail: string;
  txHash?: string;
  campaignId?: string;
  draftId?: string;
  scope?: string;
  references?: Reference[];
  error?: string;
  minimized: boolean;
  localContent?: boolean;
};

type Props = {
  launch: Launch;
  editing: boolean;
  explorer: string;
  onMinimize: () => void;
  onCheck: () => void;
  onRetry?: () => void;
  onContinue: () => void;
  onCancel?: () => void;
};

const defaultSteps = [
  "Upload and verify Nostr content",
  "Sign in your wallet",
  "Submit transaction to CKB",
  "Confirm on CKB",
] as const;
const completed: Record<CreationPublishStage, number> = {
  storage: 0, wallet: 1, broadcast: 2, confirming: 3, confirmed: 4,
};

function compactId(id: string, isTransaction: boolean) {
  if (isTransaction) return id.length > 33 ? `${id.slice(0, 12)}...${id.slice(-18)}` : id;
  return id.length > 12 ? `${id.slice(0, 7)}…${id.slice(-4)}` : id;
}

function ReferenceRow({label, id, explorer, local, compact = true}: Reference & {
  explorer?: string; local?: boolean; compact?: boolean;
}) {
  const fullId = useId();
  const [expanded, setExpanded] = useState(false);
  const [feedback, setFeedback] = useState("");
  const isTransaction = explorer !== undefined;
  const shortId = compact ? compactId(id, isTransaction) : id;
  const toggleLabel = `${expanded ? "Hide" : "Show"} full ${label}`;
  const href = isTransaction ? explorer : local ? undefined : "https://njump.me/";
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(id);
      setFeedback("Copied.");
    } catch {
      setExpanded(true);
      setFeedback("Unable to copy. Select the ID to copy it manually.");
    }
  };
  const fullValue = <code id={fullId} tabIndex={0} className={styles.fullId}
    onFocus={event => window.getSelection()?.selectAllChildren(event.currentTarget)}>{id}</code>;

  return <div className={styles.reference}>
    <span>{label}</span>
    <div className={styles.value}>
      {shortId === id ? fullValue : <button type="button" className={styles.disclosure}
        aria-expanded={expanded} aria-controls={expanded ? fullId : undefined} aria-label={toggleLabel} title={toggleLabel}
        onClick={() => { setExpanded(!expanded); setFeedback(""); }}>
        <code>{shortId}</code>
      </button>}
      <button type="button" className={styles.copy} onClick={copy} aria-label={`Copy ${label}`}><CreationAsset name="copy"/></button>
      {href && <a href={`${href}${encodeURIComponent(id)}`} target="_blank" rel="noopener noreferrer">
        {isTransaction ? "View on Explorer" : "View on Nostr"}
      </a>}
    </div>
    {shortId !== id && expanded && fullValue}
    {feedback && <span role="status">{feedback}</span>}
  </div>;
}

export function LaunchDock({launch, editing, explorer, onMinimize, onCheck, onRetry, onContinue, onCancel}: Props) {
  const {stage, minimized, txHash, campaignId, references} = launch;
  const steps = launch.localContent
    ? ["Verify local QA content", defaultSteps[1], defaultSteps[2], defaultSteps[3]] as const
    : defaultSteps;
  const confirmed = stage === "confirmed";
  const canCancel = onCancel && stage === "storage" && !txHash && !launch.error;
  const [cancelHint, setCancelHint] = useState(false);
  const [closedReceipt, setClosedReceipt] = useState<string>();
  const receipt = txHash ?? campaignId ?? "confirmed";
  const closed = confirmed && closedReceipt === receipt;
  const waitingForWallet = stage === "wallet" && !txHash && !launch.error;
  const icon = confirmed ? "close" : minimized ? "expand-progress" : "minimize";
  const count = completed[stage];
  const title = editing ? "Campaign update" : confirmed && minimized ? "Campaign created" : "Campaign launch";
  const status = confirmed ? (editing ? "Changes confirmed" : "Campaign created · Under review")
    : launch.error ? (txHash ? "Check transaction status" : "Publishing stopped")
    : launch.detail;

  return <>
    {!closed && <section className={styles.dock} aria-label="Campaign publishing progress">
    <div className={styles.header}>
      <ProgressWheel count={count} steps={steps} label="Campaign publishing steps"/>
      <div className={styles.heading}>
        <strong>{title}</strong>
        <p role="status" data-review={confirmed && !editing}>
          {waitingForWallet && cancelHint ? "Reject the signature request in your wallet to cancel." : status}
        </p>
      </div>
      {canCancel && <button type="button" className={styles.cancel} onClick={onCancel}>Cancel</button>}
      {waitingForWallet && <button type="button" className={styles.cancel}
        title="Cancel in your wallet" onClick={()=>setCancelHint(!cancelHint)}>{cancelHint ? "Back" : "Cancel"}</button>}
      <button type="button" className={styles.toggle} onClick={confirmed ? ()=>setClosedReceipt(receipt) : onMinimize}
        aria-expanded={confirmed ? undefined : !minimized}
        aria-label={confirmed ? "Close publishing progress" : minimized ? "Expand publishing progress" : "Minimize publishing progress"}>
        <img src={`/assets/revamp/creation-${icon}.svg`} alt=""/>
      </button>
    </div>
    {!minimized && <div className={styles.body} data-confirmed={confirmed}>
      {!confirmed && <LaunchSteps steps={steps} count={count} failed={Boolean(launch.error)}/>}
      {!confirmed && launch.error && <p role="alert" className={styles.error}>{launch.error}</p>}
      {!confirmed && txHash && <div className={styles.transaction}>
        <ReferenceRow key={txHash} label="CKB transaction ID" id={txHash} explorer={explorer} compact={false}/>
        <button type="button" className={styles.cancel} onClick={onCheck}>{launch.error ? "Retry confirmation" : "Check confirmation"}</button>
      </div>}
      {(launch.stage==="storage" || launch.stage==="wallet") && launch.error && !txHash && onRetry &&
        <button type="button" className={styles.cancel} onClick={onRetry}>Retry</button>}
      {confirmed && references && references.length > 0 && <div className={styles.events}>
        <strong>{launch.localContent?"Local QA event IDs":"Nostr event IDs"}</strong>
        {references.map(({label, id}) => <ReferenceRow key={`${label}:${id}`} label={label} id={id} local={launch.localContent}/>)}
      </div>}
      {txHash && confirmed && <div className={styles.transaction}>
        <ReferenceRow key={txHash} label="CKB transaction ID" id={txHash} explorer={explorer}/>
      </div>}
    </div>}
    </section>}
    {confirmed && <div className={styles.footer}>
        {!editing && <p className={styles.note}>Public listing depends on platform approval.</p>}
        <div className={styles.actions}>
          {(closed || minimized) && <RevampButton variant="secondary" size="small" onClick={()=>{
            setClosedReceipt(undefined);
            if (minimized) onMinimize();
          }}>Show receipt</RevampButton>}
          {campaignId && <RevampButton asChild size="small">
            <Link prefetch={false} href={`/revamp/campaign/${encodeURIComponent(campaignId)}`}>View campaign</Link>
          </RevampButton>}
          <RevampButton variant="secondary" size="small" onClick={onContinue}>
            {editing ? "Reload campaign" : "Create another campaign"}
          </RevampButton>
        </div>
    </div>}
  </>;
}
