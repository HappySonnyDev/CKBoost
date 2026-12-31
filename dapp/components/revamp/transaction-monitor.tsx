"use client";

import {useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type Ref} from "react";
import {usePendingTransactions, type PendingTransactionRecord} from "@/lib/providers/pending-transaction-provider";
import {useSigningRows, type LiveProgress} from "./signing-tray";
import {ThemeIcon} from "./theme-icon";
import styles from "./transaction-monitor.module.css";

type Row = {
  key: string;
  title: string;
  createdAt: number;
  tx?: PendingTransactionRecord;
  live?: LiveProgress;
};

const RECENT_LIMIT = 10;
const defaultSteps = ["Sign in your wallet", "Submit transaction to CKB", "Confirm on CKB"];
const hashOf = (value?: string) => value && /^0x[0-9a-f]{64}$/i.test(value) ? value.toLowerCase() : undefined;
const complete = (live: LiveProgress) => live.count === live.steps.length;
const submitted = (live: LiveProgress) => live.submitted ?? (complete(live) || live.count === live.steps.length - 1);
// An unsigned or partially signed step can already know the final hash.
// Only combine its status with a ledger entry after the submission boundary.
const chainStatus = ({live, tx}: Row) => !live || submitted(live) ? tx?.status : undefined;
const failed = (row: Row) => chainStatus(row) === "rejected" ||
  Boolean(row.live?.error && !row.live.unverified && !row.live.txHash);
const finished = (row: Row) => !failed(row) && (chainStatus(row) === "finalized" ||
  Boolean(row.live && submitted(row.live) && complete(row.live) && !row.live.error && !row.live.unverified));

export function monitorRows(history: PendingTransactionRecord[], active: LiveProgress[], scope: string) {
  const rows = new Map<string, Row>();
  for (const tx of history) {
    const hash = hashOf(tx.txHash);
    if (!hash) continue;
    // A resumed creation can be registered by the live flow first. Older
    // "Community tip proposal" records have no action, so keep those as-is.
    const label = tx.metadata?.label;
    const title = label === "Submit tip proposal" ? "Create proposal" : label || "CKB transaction";
    rows.set(hash, {key:hash, tx, createdAt:tx.createdAt, title});
  }
  for (const live of [...active].reverse()) {
    if (live.scope !== scope) continue;
    const hash = hashOf(live.txHash);
    const key = live.flowId || live.id;
    const existing = hash ? rows.get(hash) : undefined;
    rows.set(hash || key, {live, key, title:live.title, tx:existing?.tx, createdAt:existing?.createdAt ?? live.createdAt});
  }
  return [...rows.values()].sort((a,b) => b.createdAt - a.createdAt);
}

function relativeTime(timestamp: number, now: number) {
  const mins = Math.floor((now - timestamp) / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return mins + "m ago";
  // Use the same calendar as the expanded UTC receipt.
  const days = Math.floor(now / 86_400_000) - Math.floor(timestamp / 86_400_000);
  if (days === 0) return Math.floor(mins / 60) + "h ago";
  if (days === 1) return "Yesterday";
  return new Date(timestamp).toLocaleDateString("en-US", {month:"short",day:"numeric",timeZone:"UTC"});
}

function Receipt({hash, time, base, network}: {hash:string; time?:number; base:string; network:string}) {
  const [notice,setNotice] = useState("");
  useEffect(() => {
    if (!notice) return;
    const timer=setTimeout(()=>setNotice(""),2500);
    return ()=>clearTimeout(timer);
  },[notice]);
  return <div className={styles.receipt}>
    <dl>
      {time != null && <div><dt>Submitted</dt><dd>{new Date(time).toLocaleString("en-US",{
        timeZone:"UTC", month:"short",day:"numeric",hour:"2-digit",minute:"2-digit",hourCycle:"h23"
      })} UTC</dd></div>}
      <div><dt>Network</dt><dd>{network}</dd></div>
      <div><dt>Transaction hash</dt><dd>
        <button type="button" className={styles.copy} aria-label="Copy transaction hash" title={hash} onClick={async()=>{
          try {await navigator.clipboard.writeText(hash);setNotice("Copied");}
          catch {setNotice(hash);}
        }}>{hash.slice(0,8)}…{hash.slice(-6)} <ThemeIcon name="icon-copy" size={14}/></button>
      </dd></div>
    </dl>
    {notice && <span role="status">{notice}</span>}
    {time != null && <a href={base+hash} target="_blank" rel="noopener noreferrer">View in Explorer <ThemeIcon name="transaction-explorer" size={14}/></a>}
  </div>;
}

function Stages({row}: {row:Row}) {
  const {live,tx}=row;
  const skipPrepare = live && /tip/i.test(live.title) && live.steps[0] === "Prepare transaction" && live.count > 0;
  const steps = live ? (skipPrepare ? live.steps.slice(1) : live.steps) : defaultSteps;
  const count = live ? live.count - (skipPrepare ? 1 : 0) : tx ? 2 : 0;
  const state = (index:number) => index < count ? "Done" : index > count ? "Queued" :
    failed(row) ? "Failed" : live?.unverified ? "Unverified" : live?.paused ? "Waiting" : "In progress";
  return <>
    <div className={styles.bar} role="progressbar" aria-label={row.title} aria-valuemax={steps.length} aria-valuenow={count}>
      {steps.map((s,i)=><span key={s} data-step={state(i)}/>)}
    </div>
    <ol className={styles.steps}>{steps.map((s,i)=>
      <li key={s} data-step={state(i)} aria-current={i===count?"step":undefined}>
        <span aria-hidden="true">{i<count ? <ThemeIcon name="transaction-step-done" size={14}/> :
          state(i)==="In progress" ? <ThemeIcon name="transaction-step-spinner" size={14}/> :
          state(i)==="Failed" ? "!" : null}</span>{s}<small>{state(i)}</small>
      </li>
    )}</ol>
  </>;
}

type Ledger = ReturnType<typeof usePendingTransactions>;
function Activity({row, expanded, toggle, ledger, now, reviewRef}: {
  row:Row; expanded:boolean; toggle:()=>void; ledger:Ledger; now:number;
  reviewRef?:Ref<HTMLDivElement>;
}) {
  const {tx,live}=row;
  const hash=hashOf(live?.txHash ?? tx?.txHash);
  const done=finished(row);
  const error=failed(row);
  const state=error?"Failed":done?"Confirmed":live?"In progress":"Submitted";
  const contentId=useId();
  const [hint,setHint]=useState(false);
  useEffect(()=>{setHint(false);},[live?.wallet,live?.error]);
  const canRetry=error && !hash && live?.onRetry;
  const canCancel=!done && !error && !live?.paused && (live?.wallet || live?.onCancel);
  const summary=!live ? relativeTime(row.createdAt,now) :
    chainStatus(row)==="rejected" ? "Transaction rejected by the network." :
    done && (!complete(live) || live.error || live.unverified) ? "Confirmed on CKB. Check the result on the original page." :
    hint ? "Reject the signature request in your wallet to cancel." : live.status;
  return <section className={styles.row} data-state={state} data-signing-progress={live?"":undefined}
    aria-label={row.title+" progress"} ref={live?.panelRef} tabIndex={-1}>
    <div className={styles.summary}>
      <button className={styles.toggle} type="button" onClick={toggle} aria-expanded={expanded} aria-controls={contentId}>
        <span className={styles.icon} aria-hidden="true">{error?"!":
          <ThemeIcon name={done?"transaction-confirmed":live?"transaction-spinner":"transaction-submitted"} size={16}/>}</span>
        <span className={styles.info}><span>{row.title}</span><small role={live?"status":undefined}>{summary}</small></span>
        {!live && <span className={styles.badge}>{state}</span>}
      </button>
      {canRetry && <button type="button" className={styles.link} onClick={canRetry}>Retry</button>}
      {canCancel && <button type="button" className={styles.link} onClick={live?.wallet?()=>setHint(!hint):live?.onCancel}>{hint?"Back":"Cancel"}</button>}
      {live?.onClose && <button type="button" ref={live.closeRef} className={styles.link} onClick={live.onClose}
        aria-label={"Close "+live.controlsLabel+" progress"}>Close</button>}
      <button type="button" tabIndex={-1} aria-label={expanded?"Collapse details":"Expand details"} className={styles.arrow} onClick={toggle} data-expanded={expanded}>
        <ThemeIcon name={expanded?"transaction-collapse":"transaction-expand"} size={16}/>
      </button>
    </div>
    <div ref={reviewRef} id={contentId} className={styles.details} hidden={!expanded}>
      {!done && !(error && live && complete(live)) && <Stages row={row}/>}
      {live?.error && <p role="alert">{live.error}</p>}
      {live?.children}
      {hash && !live?.hasReceipt &&
        <Receipt key={hash} time={!live || submitted(live) ? row.createdAt : undefined} hash={hash} base={ledger.explorerBaseUrl}
          network={ledger.scopeKey?.startsWith("testnet:")?"CKB Testnet":"CKB Mainnet"}/>}
      {live && submitted(live) && tx && !done && !error && <small role="status">{
        tx.lastError ? "Unable to verify right now. Check the original transaction." :
        tx.confirmations+" / "+ledger.confirmationTarget+" confirmations"}</small>}
      {tx && !done && !live && (error ? <p role="alert">Transaction rejected by the network.</p> :
        <p>{tx.lastError ? "Unable to verify right now. " : tx.confirmations+" / "+ledger.confirmationTarget+" confirmations · "}
          <button type="button" className={styles.link} onClick={()=>void ledger.refresh()}>Check confirmation</button>
        </p>)}
    </div>
  </section>;
}

export function TransactionMonitor({lockHash}:{lockHash:string|null|undefined}) {
  const ledger=usePendingTransactions();
  const scope=lockHash && ledger.scopeKey?.endsWith(":"+lockHash.toLowerCase()) ? ledger.scopeKey : null;
  const live=useSigningRows(scope);
  if (!scope) return null;
  return <Monitor key={scope} scope={scope} ledger={ledger} live={live}/>;
}

function Monitor({scope,ledger,live}:{scope:string;ledger:Ledger;live:LiveProgress[]}) {
  const [open,setOpen]=useState(false);
  const [onlyActive,setOnlyActive]=useState(false);
  const [expanded,setExpanded]=useState<string|null>(null);
  const [now,setNow]=useState(Date.now);
  const [toast,setToast]=useState(false);
  const trigger=useRef<HTMLButtonElement>(null);
  const root=useRef<HTMLDivElement>(null);
  const list=useRef<HTMLDivElement>(null);
  const reviewDetails=useRef<HTMLDivElement>(null);
  const id=useId();
  const previous=useRef(new Map<string,LiveProgress>());
  const registered=useRef(new Set<string>());
  const olderReceipts=useRef(new Set<string>());
  const openedFlow=useRef<string | undefined>(undefined);
  // Both filters and the count share the same ten most recent entries.
  // The ledger continues checking older pending receipts for their own pages.
  const rows=useMemo(()=>monitorRows(ledger.pendingTransactions,live,scope).slice(0,RECENT_LIMIT),[ledger.pendingTransactions,live,scope]);
  const active=rows.filter(row=>!failed(row) && !finished(row));
  const shown=onlyActive?active:rows;
  const reviewKey=shown.find(row=>row.key===expanded && row.live?.paused && row.live.children)?.key;
  useLayoutEffect(()=>{
    const activity=list.current;
    const panel=activity?.parentElement;
    if (!open || !activity || !panel) return;
    // Keep the history compact, but make room for a pending review (including
    // its summary and actions). The sticky header can sit below a wrapped banner.
    const review=reviewDetails.current?.parentElement;
    const fitPanel=()=>panel.style.setProperty("--panel-top", Math.ceil(panel.getBoundingClientRect().top)+"px");
    const fitReview=()=>{
      if (review) activity.style.setProperty("--review-height", Math.ceil(review.getBoundingClientRect().height)+"px");
    };
    const fit=()=>{fitReview();fitPanel();};
    fit();
    const observer=review && typeof ResizeObserver!=="undefined" ? new ResizeObserver(fitReview) : null;
    if (review) observer?.observe(review);
    window.addEventListener("resize",fit);
    window.addEventListener("scroll",fitPanel,{passive:true});
    return ()=>{
      observer?.disconnect();
      window.removeEventListener("resize",fit);
      window.removeEventListener("scroll",fitPanel);
      activity.style.removeProperty("--review-height");
    };
  },[open,reviewKey]);
  const uploadFailure=live.find(r=>r.scope===scope && r.onRetry && r.error && !r.txHash && r.count===0);
  useEffect(()=>{
    if (!uploadFailure) {setToast(false);return;}
    setToast(true);
    const timer=setTimeout(()=>setToast(false),5000);
    return ()=>clearTimeout(timer);
  },[uploadFailure?.id,uploadFailure?.error]);
  useLayoutEffect(()=>{
    const current=new Map<string,LiveProgress>();
    // The ledger retires older confirmed hashes. Remember them for this wallet
    // session so returning to their source page does not create new history.
    for (const tx of ledger.pendingTransactions.slice(RECENT_LIMIT)) olderReceipts.current.add(tx.txHash.toLowerCase());
    for (const flow of [...live].reverse()) {
      if (flow.scope!==scope) continue;
      const key=flow.flowId || flow.id;
      const hash=hashOf(flow.txHash);
      const recorded=hash && ledger.pendingTransactions.some(t=>t.txHash.toLowerCase()===hash);
      if (hash && (recorded ? !rows.some(row=>row.tx?.txHash.toLowerCase()===hash) : olderReceipts.current.has(hash))) {
        // An older receipt must not reopen the dropdown or be registered anew.
        flow.showInline(hash);
        continue;
      }
      const last=previous.current.get(key);
      current.set(key,flow);
      if (hash && submitted(flow) && !registered.current.has(hash)) {
        registered.current.add(hash);
        ledger.register(hash,{label:flow.title,context:"revamp-monitor"});
      }
      // Restoring a saved receipt or advancing to the next signature must
      // not undo a user's explicit dismissal of the dropdown.
      const retry=last && (last.error || complete(last)) && !flow.error && !hash;
      if (!retry && (last || openedFlow.current===key || complete(flow) || flow.minimized ||
          (recorded && !flow.children))) continue;
      openedFlow.current=key;
      setOnlyActive(false);
      setExpanded(key);
      setOpen(true);
      if (list.current) list.current.scrollTop=0;
    }
    // Review temporarily unmounts progress and moves focus outside the panel.
    // Only resume a flow that the user left open and expanded before review.
    if (open && expanded && openedFlow.current===expanded && !current.has(expanded)) {
      const prior=previous.current.get(expanded);
      if (prior?.flowId && !prior.txHash && !submitted(prior) && !prior.error) {
        openedFlow.current=undefined;
      }
    }
    previous.current=current;
  },[live,scope,ledger.register,ledger.pendingTransactions,rows,open,expanded]);
  useEffect(()=>{
    if (!open) return;
    setNow(Date.now());
    const clock=setInterval(()=>setNow(Date.now()),30000);
    function outside(e:Event) {
      if (e.target instanceof Node && !root.current?.contains(e.target)) setOpen(false);
    }
    function key(e:KeyboardEvent) {
      if (e.key==="Escape") {e.preventDefault();setOpen(false);trigger.current?.focus();}
    }
    document.addEventListener("pointerdown",outside);
    document.addEventListener("focusin",outside);
    document.addEventListener("keydown",key);
    return ()=>{
      clearInterval(clock);
      document.removeEventListener("pointerdown",outside);
      document.removeEventListener("focusin",outside);
      document.removeEventListener("keydown",key);
    };
  },[open]);
  function select(filter:boolean) {
    setOnlyActive(filter);
    setExpanded(null);
    if(list.current) list.current.scrollTop=0;
  }
  return <div className={styles.anchor} ref={root}>
    <button className={styles.trigger} ref={trigger} aria-label="Transactions" aria-expanded={open} aria-controls={id}
      aria-describedby={active.length ? id+"-count" : undefined}
      aria-haspopup="dialog" type="button" onClick={()=>{setOpen(!open);setToast(false);}}>
      <ThemeIcon name="transaction-receipt" size={20}/>
      {active.length>0 && <span className={styles.count} aria-hidden="true">{active.length}</span>}
    </button>
    {!open && <span className={styles.tooltip} role="tooltip">Transactions</span>}
    {active.length>0 && <span hidden id={id+"-count"}>{active.length} {active.length===1?"transaction":"transactions"} in progress</span>}
    {open && <div role="dialog" aria-label="Transactions" id={id} className={styles.panel}>
      <h2><ThemeIcon name="transaction-receipt" size={18}/>Transactions</h2>
      <div className={styles.filter} role="group" aria-label="Filter transactions">
        <button type="button" aria-pressed={!onlyActive} onClick={()=>select(false)}>All</button>
        <button type="button" aria-pressed={onlyActive} onClick={()=>select(true)}>In progress
          {active.length>0 && <span>{active.length}</span>}</button>
      </div>
      <div className={styles.activity} ref={list} data-scroll-inset>
        {shown.length===0 && <div className={styles.empty}>
          <ThemeIcon name="transaction-history" size={24}/>
          <strong>{onlyActive ? "No transactions in progress" : "No recent transactions"}</strong>
          <p>Your CKBoost transactions will appear here.</p>
        </div>}
        {shown.map(row=><Activity key={row.key} row={row} expanded={expanded===row.key}
          reviewRef={row.key===reviewKey?reviewDetails:undefined}
          toggle={()=>setExpanded(expanded===row.key?null:row.key)} ledger={ledger} now={now}/>)}
      </div>
      <div className={styles.footer}>{ledger.storageUnavailable
        ? "Browser storage is unavailable. History may be lost on refresh."
        : "Only the last 10 transactions in this browser are shown."}</div>
    </div>}
    {toast && uploadFailure && <button type="button" className={styles.toast} onClick={()=>{
      select(false);setExpanded(uploadFailure.flowId||uploadFailure.id);setOpen(true);setToast(false);
    }}>Campaign upload failed. Open Transactions to retry.</button>}
  </div>;
}
