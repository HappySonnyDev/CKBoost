"use client";

import { ThemeIcon } from "./theme-icon";
import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import {Breadcrumb} from "./breadcrumb";
import {useEffect,useEffectEvent,useId,useRef,useState,useSyncExternalStore,type ReactNode} from "react";
import {CopyGroup, useCopyField} from "./copy-feedback";
import {formatCampaignSchedule} from "@/lib/revamp/campaign-discovery";
import {tipExpirationOptions} from "@/lib/revamp/tip-expiration-options";
import Link from "next/link";
import {useRouter,useSearchParams} from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import {useTippingDescription} from "@/lib/revamp/use-tipping-description";
import {formattedProposalBody, visibleContributionTags} from "@/lib/revamp/community-tip-fields";
import {ProposalTags, ProposalText} from "./proposal-text";
import {ContributorRichText} from "./contributor-rich-text";
import {CheckSavedRejection, TipRejectionModal} from "./tip-rejection";
import {TippingPoolChart} from "./tipping-pool-chart";
import {useAdminTipping} from "@/lib/revamp/use-admin-tipping";
import {needsTipReview} from "@/lib/revamp/tip-review-queue";
import {minimumTipDeposit,tipRewardLabel,tipShortfalls,validateAdminTipDraft,validateTipSettingsDraft,type AdminTipDraft,type AdminTipPerson,type AdminTipRow,type AdminTipSettingsDraft} from "@/lib/revamp/admin-tipping-model";
import {formatRewardAmount,parseRewardAmount,type AdminRewardsAsset} from "@/lib/revamp/admin-rewards-model";
import {AdminSectionShell} from "./admin-section-shell";
import {RevampSiteShell} from "./site-shell";
import {TipConfirmationPending} from "@/lib/revamp/admin-tipping-confirmation";
import {TipWriteProgress} from "./tip-write-progress";
import {useRevampTheme} from "./theme";
import {FigmaIcon} from "./figma-icon";
import {RevampButton,RevampIcon,RevampInput,RevampSelect,RevampTextarea} from "./ui";
import {CommunityTipStatus as TipStatus} from "./community-tip-status";
import styles from "./admin-tipping.module.css";

export type AdminTippingState=ReturnType<typeof useAdminTipping>;
const displayAmount=(value:bigint|string,decimals:number)=>{const [whole,fraction]=formatRewardAmount(value,decimals).split(".");return whole.replace(/\B(?=(\d{3})+(?!\d))/g,",")+(fraction?"."+fraction:"");};
const short=(value:string)=>value.length>23?`${value.slice(0,14)}…${value.slice(-6)}`:value;
const errorText=(error:unknown)=>error instanceof Error?error.message:"The tipping request could not be completed.";
function downloadDiagnostic(value:unknown,hash:string){const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:"application/json"})),revoke=URL.revokeObjectURL.bind(URL),link=document.createElement("a");link.href=url;link.download=`ckboost-tip-${hash}-public-diagnostic.json`;link.click();setTimeout(()=>revoke(url),1000);}
function Glyph({name,size=16}:{name:"plus"|"separator"|"copy"|"settings"|"close"|"edit"|"external";size?:number}) {const file=name==="external"?"tip-receipt-external":name==="settings"?"admin-rewards-settings":name==="close"?"admin-users-close":`admin-tip-${name}`;return <span aria-hidden="true" className={styles.glyph} style={{width:size,height:size,maskImage:`url('/assets/revamp/${file}.svg')`}}/>;}
function Copy({value,label}:{value:string;label:string}){
  const {current, copy} = useCopyField(value);
  return <span className={styles.copyWrapper}>
    <button className={styles.iconLink} type="button" data-copied={current?.copied}
      aria-label={current?.copied?`${label} copied`:`Copy ${label}`} onClick={copy}>
      {current?.copied ? <span className={styles.copied} aria-hidden="true"/> : <Glyph name="copy" size={16}/>}
    </button>
    {current?.copied&&<span className={styles.srOnly} role="status">{label} copied.</span>}
    {current&&!current.copied&&<span role="alert">Copy unavailable.</span>}
  </span>;
}
const expiredReview = "This proposal expired before submission.";
function Alert({children,onRetry}:{children:ReactNode;onRetry?:()=>void}){
  const notice = useRef<HTMLDivElement>(null);
  useEffect(()=>{
    // The trigger disappears at expiry, so the dialog cannot restore its focus.
    if(children===expiredReview && document.activeElement===document.body) notice.current?.focus();
  },[children]);
  return <div ref={notice} tabIndex={children===expiredReview?-1:undefined} className={styles.alert} role="alert"><span>{children}</span>{onRetry&&<button type="button" onClick={onRetry}>Retry</button>}</div>;
}
function Access({state,children}:{state:AdminTippingState;children:ReactNode}){if(state.access==="allowed")return children;return <section className={styles.access}><h2>{state.detailMode?(state.access==="disconnected"?"Connect your review wallet":state.access==="checking"?<LoadingSkeleton label="Checking proposal review access…"/>:state.access==="error"?"Proposal review access unavailable":"Tip review access required"):(state.access==="disconnected"?"Connect your administrator wallet":state.access==="checking"?<LoadingSkeleton label="Checking administrator access…"/>:state.access==="error"?"Administrator access unavailable":"Platform administrator access required")}</h2><p>{state.error??(state.detailMode?"A current platform Admin or an approver in this protocol’s verified tip registry can review this proposal. The first approval requires an Admin.":"This workspace reads the current protocol permissions before showing administrative records.")}</p><RevampButton disabled={state.access==="checking"} onClick={state.access==="disconnected"?state.onConnect:state.onRetry}>{state.access==="disconnected"?"Connect wallet":"Retry access"}</RevampButton></section>;}
function Person({person, compact = false}:{person:AdminTipPerson; compact?:boolean}) {
  const identity = person.address ?? person.lockHash;
  const title = person.name ?? short(identity);
  const initials = (person.name ?? "").split(/\s+/).map(word => word[0]).slice(0,2).join("").toUpperCase() || "?";
  const address = compact && identity.length > 10
    ? `${identity.slice(0,4)}…${identity.slice(-4)}`
    : person.address && identity.length > 18 ? `${identity.slice(0,8)}…${identity.slice(-9)}` : short(identity);
  return <span className={styles.person}>
    <span className={styles.avatar} aria-hidden="true">{initials}</span>
    <span><strong data-person-name title={title}>{title}</strong><small title={identity}>{address}</small></span>
  </span>;
}
function Reward({reward}:{reward:AdminTipRow["rewards"][number]}){return <span className={styles.reward}><FigmaIcon name={reward.asset.kind==="points"?"trophy":reward.asset.kind==="ckb"?"ckb":"udt"} size={16}/>{reward.asset.kind==="points" ? tipRewardLabel(reward).toLowerCase() : tipRewardLabel(reward)}</span>;}
const reviewTipMessage = "Check the recipient and rewards before signing.";
function Modal({title,description,children,onClose,busy=false,interactive=false}:{interactive?:boolean;title:string;description:string;children:ReactNode;onClose:()=>void;busy?:boolean}){const {portalContainer}=useRevampTheme();
  const invoker=useRef<HTMLElement|null>(null);
  return <Dialog.Root open onOpenChange={value=>{if(!value&&!busy)onClose();}}><Dialog.Portal container={portalContainer??undefined}><Dialog.Overlay className={styles.overlay}/><Dialog.Content className={styles.dialog} data-interactive={interactive || undefined}
    onOpenAutoFocus={()=>{invoker.current=document.activeElement instanceof HTMLElement ? document.activeElement : null;}}
    onCloseAutoFocus={event=>{
      event.preventDefault();
      if(invoker.current?.isConnected && document.activeElement===document.body)invoker.current.focus({preventScroll:true});
    }}
    onEscapeKeyDown={event=>{if(busy)event.preventDefault();}} onPointerDownOutside={event=>{if(busy)event.preventDefault();}}><div className={styles.dialogTitle}><Dialog.Title>{title}</Dialog.Title><Dialog.Close disabled={busy} aria-label="Close dialog" className={styles.close}><Glyph name="close" size={24}/></Dialog.Close></div><Dialog.Description>{description}</Dialog.Description>{children}</Dialog.Content></Dialog.Portal></Dialog.Root>;}
function Operation({state}:{state:AdminTippingState}) {
  const operation=state.operation;
  if(!operation)return null;
  if(operation.phase==="waiting")return <p role="status">{operation.notice}</p>;
  if(operation.phase==="error")return <Alert>{operation.error}</Alert>;
  if(operation.phase!=="confirmed"&&operation.phase!=="invalid")
    return <TipWriteProgress title="Tip transaction" operation={operation}/>;
  return <p className={styles.note} role="status">
    {operation.phase==="invalid"?"Invalid transaction archived locally. No new transaction was signed or submitted.":"Transaction confirmed. Current records refreshed."}
    {operation.transactionHash&&<> <a href={`https://pudge.explorer.nervos.org/transaction/${operation.transactionHash}`} target="_blank" rel="noopener noreferrer">View transaction</a></>}
  </p>;
}
function OperationFeedback({state,error}:{state:AdminTippingState;error:string|null}) {
  const operation=state.operation;
  if (state.pendingReceipt?.action.startsWith("create:") || operation?.proposalId ||
      (state.archivedCapacityDiagnostic && operation?.phase==="invalid")) return error ? <Alert>{error}</Alert> : null;
  return <>{error&&!(operation?.phase==="error"&&operation.error===error)&&<Alert>{error}</Alert>}<Operation state={state}/></>;
}

export function TipPendingConfirmation({state}:{state:AdminTippingState}) {
  if (!state.pendingReceipt && !state.pendingReceiptError && state.operation?.proposalId) {
    return <section className={styles.receipt} role="status">
      <strong>Proposal confirmed.</strong>
      {state.access==="allowed" && <Link href={`/revamp/admin/tipping/${state.operation.proposalId}`}>View proposal</Link>}
    </section>;
  }
  if(!state.pendingReceipt&&!state.pendingReceiptError&&!state.archivedCapacityDiagnostic)return state.access!=="allowed"&&state.operation?.phase==="confirmed"?<Operation state={state}/>:null;
  // Keep the parent proposal draft intact, but never reuse a pasted body for another wallet or transaction.
  return <PendingReceiptPanel key={`${state.scopeKey}:${state.pendingReceipt?.transactionHash ?? ""}`} state={state}/>;
}

function PendingReceiptPanel({state}:{state:AdminTippingState}) {
  const [checking,setChecking]=useState(false),[publicRaw,setPublicRaw]=useState(""),[error,setError]=useState<string|null>(null),run=useRef(0);
  const saved=state.pendingReceipt,archive=state.archivedCapacityDiagnostic,legacy=saved?.schema==="ckboost-admin-tip-pending/v1",canInspect=saved?.action.startsWith("create:");
  const operation=canInspect ? state.operation : null;
  const waiting=operation?.waiting;
  const failure=error ?? state.pendingReceiptError ?? operation?.error;
  const status=checking
    ? waiting==="proposal" ? "Transaction confirmed. Waiting for the proposal to appear in the review queue…"
      : waiting==="block" ? "Checking the confirmation block on CKB…" : "Checking the saved transaction…"
    : operation?.notice ?? "A saved tipping transaction needs confirmation.";

  async function check() {
    if(checking || !saved) return;
    const id=++run.current;
    setChecking(true);
    setError(null);
    try {
      await state.checkPendingConfirmation(saved);
    } catch (reason) {
      if(run.current===id && !(canInspect && reason instanceof TipConfirmationPending)) setError(errorText(reason));
    } finally {
      if(run.current===id) setChecking(false);
    }
  }
  // Resume only a previously saved creation. A new send already owns its verification.
  const resume=useEffectEvent(()=>{
    if (!run.current && !state.operation && !state.pendingReceiptError && canInspect) void check();
  });
  const resumable=Boolean(canInspect && state.access==="allowed" && !state.operation && !state.pendingReceiptError);
  useEffect(()=>{
    if (!resumable) return;
    const timer=setTimeout(()=>resume(),350);
    return ()=>clearTimeout(timer);
  },[resumable]);
  useEffect(()=>()=>{run.current=0;},[]);

  function exportValue(value:unknown,hash:string){try{downloadDiagnostic(value,hash);setError(null);}catch{setError("The public diagnostic could not be downloaded. Its local archive and pending state were kept.");}}
  return <section className={styles.receipt} aria-label="Saved tipping transaction">
    {saved&&<>
      <div className={styles.receiptSummary}>
        <div>
          {!failure&&<p role="status">{status}</p>}
          <span className={styles.note}>Checking never signs or sends again. <a href={`https://pudge.explorer.nervos.org/transaction/${saved.transactionHash}`} target="_blank" rel="noopener noreferrer">View transaction</a></span>
        </div>
        <RevampButton variant="secondary" loading={checking} onClick={()=>void check()}>Check pending confirmation</RevampButton>
      </div>
      <details>
        <summary>Transaction details</summary>
        <div className={styles.diagnostics}>
          <RevampButton variant="secondary" disabled={checking} onClick={()=>exportValue(saved,saved.transactionHash)}>Download saved public receipt</RevampButton>
          {canInspect&&<>
            <p className={styles.note}>Archive only if the saved transaction has insufficient storage capacity and the node finds no pending or committed transaction. A missing result alone cannot clear the receipt.</p>
            {legacy&&<label className={styles.field}>
              <span>Public transaction JSON or canonical hex</span>
              <RevampTextarea aria-label="Public transaction JSON or canonical hex" value={publicRaw} maxLength={1100000} disabled={checking} onChange={event=>setPublicRaw(event.target.value)} placeholder="Paste only the public transaction for this saved hash. Do not paste wallet keys or private exports."/>
              <small>This legacy receipt has no body. The exact public transaction is required; a hash or error message is insufficient.</small>
            </label>}
            <RevampButton variant="secondary" loading={checking} disabled={legacy&&!publicRaw.trim()} onClick={()=>{
              if(checking)return;
              const id=++run.current;
              setChecking(true);
              setError(null);
              void state.archiveInvalidPending(publicRaw||undefined).then(()=>{
                if(run.current===id)setPublicRaw("");
              },reason=>{if(run.current===id)setError(errorText(reason));}).finally(()=>{if(run.current===id)setChecking(false);});
            }}>Verify capacity &amp; archive · no signing</RevampButton>
          </>}
        </div>
      </details>
    </>}
    {archive&&<><p role="status">This invalid transaction was archived locally. No new signature, send or approval occurred. Submit a new proposal only through a separate explicit review.</p><ul>{archive.deficits.map(value=><li key={value.outputIndex}>Output {value.outputIndex}: {displayAmount(value.providedCapacityShannons,8)} CKB provided; {displayAmount(value.requiredCapacityShannons,8)} CKB required ({displayAmount(value.deficitShannons,8)} CKB short).</li>)}</ul><RevampButton variant="secondary" disabled={checking} onClick={()=>exportValue(archive,archive.transactionHash)}>Download archived public diagnostic</RevampButton></>}
    {failure&&<Alert>{failure}</Alert>}
  </section>;
}
function fundingAmountError(amount: string, asset: AdminRewardsAsset, minimum: bigint | null, balance: bigint | null) {
  if (!amount.trim()) return null;
  let raw: bigint;
  try {
    raw = parseRewardAmount(amount, asset.decimals, true);
  } catch {
    return asset.decimals === 0
      ? `Enter a whole number of ${asset.symbol}.`
      : `Enter a valid ${asset.symbol} amount with up to ${asset.decimals} decimal places.`;
  }
  if (raw === 0n) return "Enter an amount greater than zero.";
  if (minimum !== null && raw < minimum) return `Enter at least ${displayAmount(minimum, 8)} CKB.`;
  if (balance !== null && raw > balance) return `Insufficient ${asset.symbol} balance.`;
  return null;
}

export function TipFundingModal({state, onClose}: {state: AdminTippingState; onClose: () => void}) {
  const assets = state.assets.filter(asset => asset.kind !== "points");
  const [assetId, setAssetId] = useState("ckb");
  const [amount, setAmount] = useState("");
  const [wallet, setWallet] = useState<{balance: bigint} | {error: string} | null>(null);
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const amountErrorId = useId();
  const run = useRef(0);
  const asset = assets.find(item => item.id === assetId);
  const readBalance = useEffectEvent(() => asset && state.walletBalance(asset));
  useEffect(() => {
    let active = true;
    void readBalance()?.then(
      balance => { if (active) setWallet({balance}); },
      reason => { if (active) setWallet({error: reason instanceof Error && (reason.name === "AbortError" || /signal is aborted/i.test(reason.message)) ? "Balance check interrupted. Try again." : errorText(reason)}); },
    );
    return () => { active = false; };
  }, [asset?.id, state.scopeKey, retry]);
  useEffect(() => () => { run.current++; }, []);

  const balance = wallet && "balance" in wallet ? wallet.balance : null;
  const minimum = asset?.kind === "ckb" && state.scope ? minimumTipDeposit(state.scope) : null;
  const reward = state.selected?.rewards.find(item => item.asset.kind === "ckb");
  const gap = reward && state.pool ? reward.amount - state.pool.ckb : 0n;
  const invalid = asset && fundingAmountError(amount, asset, minimum, balance);
  const blocked = busy || !asset || !amount.trim() || Boolean(invalid) || balance === null ||
    Boolean(state.pendingReceipt || state.pendingReceiptError);

  function changeAsset(value: string) {
    if (busy || value === assetId || !assets.some(item => item.id === value)) return;
    setAssetId(value);
    setWallet(null);
    setAmount("");
    setError(null);
  }

  if (busy) return <TipWriteProgress title="Add funds" operation={state.operation}/>;
  return <Modal interactive title="Add funds" description="Funds are added to the shared community tip pool." onClose={onClose} busy={busy}>
    <form onSubmit={event => {
      event.preventDefault();
      if (!asset || blocked) return;
      const id = ++run.current;
      setBusy(true);
      setError(null);
      void state.fund(asset, amount).then(
        () => { if (run.current === id) onClose(); },
        reason => { if (run.current === id) setError(errorText(reason)); },
      ).finally(() => { if (run.current === id) setBusy(false); });
    }}>
      <label className={styles.field}>
        <span>Asset</span>
        <RevampSelect label="Funding asset" value={assetId} onValueChange={changeAsset} disabled={busy}
          contentClassName={styles.fundingMenu} options={assets.map(item => ({value: item.id, label: item.symbol}))}/>
      </label>
      <label className={styles.field}>
        <span>Amount</span>
        <span className={styles.balanceLine}>
          <small>{balance !== null && asset ? `Wallet balance: ${displayAmount(balance, asset.decimals)} ${asset.symbol}` : wallet ? "Wallet balance unavailable." : <LoadingSkeleton label="Loading wallet balance…"/>}</small>
          {minimum !== null && <small>Minimum deposit: {displayAmount(minimum, 8)} CKB.</small>}
        </span>
        <RevampInput aria-label="Funding amount" inputMode={asset?.decimals === 0 ? "numeric" : "decimal"} value={amount}
          aria-invalid={Boolean(invalid)} aria-describedby={invalid ? amountErrorId : undefined}
          onChange={event => { setAmount(event.target.value); setError(null); }} placeholder="Enter amount" disabled={busy}/>
        {invalid && <small id={amountErrorId} role="alert">{invalid}</small>}
      </label>
      {minimum !== null && gap > 0n && gap < minimum && <p className={styles.note}>
        This proposal is short {displayAmount(gap, 8)} CKB. Add at least {displayAmount(gap + minimum, 8)} CKB to leave enough for pool change.
      </p>}
      {wallet && "error" in wallet && <Alert onRetry={() => { setWallet(null); setRetry(value => value + 1); }}>{wallet.error}</Alert>}
      {state.pendingReceipt && <p className={styles.note}>Close this form and check the saved transaction before adding funds.</p>}
      <OperationFeedback state={state} error={error}/>
      <div className={styles.formActions}><RevampButton type="submit" loading={busy} disabled={blocked}>Add funds</RevampButton></div>
    </form>
  </Modal>;
}
export function AdminTippingWorkspace({state,initialView="queue"}:{state:AdminTippingState;initialView?:"queue"|"mine"}){
  const [view,setView]=useState(initialView==="mine"?"mine":"needs"),[search,setSearch]=useState(""),[funding,setFunding]=useState(false),[token,setToken]=useState(""),[sort,setSort]=useState<{column:"recipient"|"title";ascending:boolean}|null>(null);
  const all=state.rows,own=all?.filter(row=>row.proposer.lockHash===state.viewerLockHash)??null;
  const needs=all?.filter(row=>needsTipReview(row,state.viewerLockHash))??[];
  const query=search.trim().toLocaleLowerCase();const rows=[...(view==="mine"?own??[]:view==="needs"?needs:view==="all"?all??[]:(all??[]).filter(row=>row.status===view))].filter(row=>!query||[row.title,row.recipient.name,row.recipient.address,row.recipient.lockHash].some(v=>v?.toLocaleLowerCase().includes(query)));if(sort)rows.sort((a,b)=>{const left=sort.column==="title"?a.title:a.recipient.name??a.recipient.address??a.recipient.lockHash,right=sort.column==="title"?b.title:b.recipient.name??b.recipient.address??b.recipient.lockHash;return left.localeCompare(right)*(sort.ascending?1:-1);});
  const poolAsset=state.pool?.udts.find(value=>value.asset.id===token)??state.pool?.udts[0];
  return <><TipPendingConfirmation state={state}/><Access state={state}><div className={styles.columns}><section className={styles.workspace}><h2>Tip proposals</h2><div className={styles.toolbar}><div className={styles.proposalSearch}><RevampIcon name="search"/><RevampInput aria-label="Search proposals" placeholder="Search proposals…" value={search} onChange={event=>setSearch(event.target.value)}/></div><RevampSelect contentClassName={styles.viewMenu} label="Proposal view" value={view} onValueChange={setView} displayValue={`Show: ${view==="needs"?`Needs my review (${needs.length})`:view==="all"?"All proposals":view==="mine"?"Proposed by me":({pending:"Pending review",endorsing:"Endorsing",granted:"Granted",rejected:"Rejected",expired:"Expired"} as Record<string,string>)[view]}`} options={[{value:"needs",label:`Needs my review (${needs.length})`},{value:"all",label:"All proposals"},{value:"pending",label:"Pending review"},{value:"endorsing",label:"Endorsing"},{value:"granted",label:"Granted"},{value:"rejected",label:"Rejected"},{value:"expired",label:"Expired"},...(initialView==="mine"?[{value:"mine",label:"Proposed by me"}]:[])]}/><div className={styles.proposalActions}><RevampButton asChild><Link href="/revamp/admin/tipping/new" prefetch={false}>Add proposal</Link></RevampButton><RevampButton asChild variant="secondary" size="icon" aria-label="Tip proposal settings"><Link href="/revamp/admin/tipping/settings" prefetch={false}><Glyph name="settings"/></Link></RevampButton></div></div>
    {state.recordsLoading&&<p className={styles.note}><LoadingSkeleton label="Loading proposals…" lines={3}/></p>}{state.recordsError&&<Alert onRetry={state.onRefresh}>{state.recordsError}</Alert>}
    <div className={styles.tableScroll}><table className={styles.proposalTable} aria-label="Tip proposals"><colgroup><col style={{width:160}}/><col style={{width:192}}/><col/><col style={{width:160}}/></colgroup><thead><tr>{([['recipient','Recipient'],['title','Proposal']] as const).map(([column,label])=><th key={column} aria-sort={sort?.column===column?sort.ascending?"ascending":"descending":"none"}><button type="button" onClick={()=>setSort({column,ascending:sort?.column===column?!sort.ascending:true})}>{label}<ThemeIcon name={sort?.column === column ? "admin-campaign-sort-ascending" : "admin-campaign-sort-default"} size={14}/></button></th>)}<th>Rewards</th><th>Status</th></tr></thead><tbody>{rows.map(row=><tr key={row.id}><td><Person compact person={row.recipient}/></td><td><Link href={`/revamp/admin/tipping/${row.id}`} prefetch={false}><span>{row.title||"Untitled proposal"}</span></Link></td><td data-label="Rewards"><span className={styles.rewards}>{row.rewards.map((reward,index)=><Reward key={`${reward.asset.id}:${index}`} reward={reward}/>)}</span></td><td data-label="Status"><TipStatus row={row}/></td></tr>)}</tbody></table></div>
    {all&&!state.recordsLoading&&!state.recordsError&&!rows.length&&<p className={styles.empty}>{search?"No proposals match your search.":view==="mine"?"No proposals created by this wallet.":view==="needs"?"No proposals need your review.":"No proposals match this status."}</p>}
  </section><aside className={styles.pool}><div className={styles.poolTitle}><h2>Community tip pool</h2><button type="button" className={styles.textLink} onClick={()=>setFunding(true)}><Glyph name="plus"/>Add funds</button></div>{state.poolError&&<Alert onRetry={state.onRefresh}>{state.poolError}</Alert>}
    <div className={styles.poolMetric}><p>CKB tipping pool</p><div><strong>{state.pool?displayAmount(state.pool.ckb,8):"—"}</strong><small>CKB available</small></div>{state.scope?<TippingPoolChart scope={state.scope} asset={{id:"ckb",kind:"ckb",symbol:"CKB",decimals:8}}/>:<div className={styles.historyUnavailable}><LoadingSkeleton label="Loading history…" lines={3}/></div>}</div>
    <div className={styles.poolMetric}><div className={styles.poolToken}><p>UDT tipping pool</p>{state.pool&&state.pool.udts.length>0&&<RevampSelect label="Pool token" value={poolAsset?.asset.id} onValueChange={setToken} options={state.pool.udts.map(value=>({value:value.asset.id,label:value.asset.symbol}))}/>}</div><div><strong>{poolAsset?displayAmount(poolAsset.amount,poolAsset.asset.decimals):state.pool?"0":"—"}</strong><small>{poolAsset?.precisionKnown?poolAsset.asset.symbol:poolAsset?"base units":"UDT"} available</small></div>{state.scope&&poolAsset?<TippingPoolChart scope={state.scope} asset={poolAsset.asset}/>:<div className={styles.historyUnavailable}>No supported UDT deposits.</div>}</div>{state.poolLoading&&<p className={styles.note} role="status">Refreshing balances…</p>}
  </aside></div>{funding&&<TipFundingModal key={state.scopeKey} state={state} onClose={()=>setFunding(false)}/>}</Access></>;
}
export function TipFocusedLayout({title,description,children,administrative=true}:{title:string;description:string;children:ReactNode;administrative?:boolean}){return <RevampSiteShell><main id="revamp-main" className={styles.focused}><Breadcrumb parents={administrative ? [{label:"Platform admin",href:"/revamp/admin"},{label:"Tipping",href:"/revamp/admin/tipping"}] : [{label:"Home",href:"/revamp"},{label:"Tipping",href:"/revamp/tipping"}]} current={title} /><header className={styles.focusedHeading}><h1>{title}</h1><p>{description}</p></header>{children}</main></RevampSiteShell>;}
export function TipProposalForm({state, recipient = ""}: {state: AdminTippingState; recipient?: string}) {
  const router = useRouter();
  const [draft, setDraft] = useState<AdminTipDraft>({
    title: "", recipient, summary: "", rewards: [{assetId: "ckb", amount: ""}],
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [snapshot, setReview] = useState<{proposal: AdminTipDraft; max: bigint; durationLabel?: string} | null>(null);
  const [submittedDraft,setSubmittedDraft]=useState<AdminTipDraft|null>(null);
  const review = snapshot?.proposal;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useRef(0);
  useEffect(() => () => { run.current++; }, []);

  const canChoose = Boolean(state.canChooseExpiration && state.settings);
  const max = canChoose ? BigInt(state.settings!.expirationSeconds) : 0n;
  const options = canChoose ? tipExpirationOptions(max) : [];
  const expiration = draft.expirationSeconds ?? (max > 0n && max < 2592000n ? max.toString() : "2592000");
  const expirationLabel = options.find(o => o.value === expiration)?.label;
  const expiredChoice = Boolean((canChoose || draft.expirationSeconds !== undefined) && !expirationLabel);
  const policyPending = Boolean(state.settingsChecking || state.settingsReadError);
  const pendingWrite = Boolean(state.pendingReceipt || state.pendingReceiptError);
  if (pendingWrite && review && !busy) setReview(null);
  if (pendingWrite && error && !busy) setError(null);
  const alreadyConfirmed = Boolean(state.operation?.proposalId && submittedDraft === draft);
  const available = state.assets.filter(asset => !draft.rewards.some(reward => reward.assetId === asset.id));
  const incomplete = !draft.title.trim() || !draft.recipient.trim() || !draft.summary.trim() ||
    !draft.rewards.length || draft.rewards.some(item => !item.amount.trim());
  const reviewChanged = snapshot && (snapshot.max !== max || (snapshot.proposal.expirationSeconds !== undefined) !== canChoose);

  function update<K extends keyof AdminTipDraft>(key: K, value: AdminTipDraft[K]) {
    if (busy || review) return;
    setDraft(previous => ({...previous, [key]: value}));
    setErrors({});
    setError(null);
  }

  return <>{!busy && <TipPendingConfirmation state={state}/>}<Access state={state}>
    <form className={styles.proposalForm} onSubmit={event => {
      event.preventDefault();
      if (busy || review || expiredChoice || policyPending || pendingWrite || alreadyConfirmed) return;
      const validation = validateAdminTipDraft(draft, state.assets);
      setErrors(validation);
      if (incomplete || Object.keys(validation).length) return;
      setReview({proposal: canChoose ? {...draft, expirationSeconds: expiration} : draft, max, durationLabel: expirationLabel});
    }}>
      <label className={styles.field}>
        <span>Title <b>*</b></span>
        <RevampInput aria-label="Proposal title" placeholder="e.g. Campaign creation improvements" value={draft.title}
          onChange={event => update("title",event.target.value)} maxLength={200} disabled={busy} aria-invalid={Boolean(errors.title)}/>
        {errors.title && <small role="alert">{errors.title}</small>}
      </label>
      <label className={styles.field}>
        <span>Recipient <b>*</b></span>
        <RevampInput aria-label="Recipient CKB address" placeholder="Enter recipient's CKB wallet address" value={draft.recipient}
          onChange={event => update("recipient",event.target.value)} disabled={busy} aria-invalid={Boolean(errors.recipient)}/>
        {errors.recipient && <small role="alert">{errors.recipient}</small>}
      </label>
      <label className={styles.field}>
        <span>Contribution summary <b>*</b></span>
        <RevampTextarea aria-label="Contribution summary" placeholder="Describe what they contributed and why it deserves a tip. Include relevant links."
          value={draft.summary} onChange={event => update("summary",event.target.value)} maxLength={4000} disabled={busy} aria-invalid={Boolean(errors.summary)}/>
        {errors.summary && <small role="alert">{errors.summary}</small>}
      </label>
      <section className={styles.rewardFields}>
        <header><h2>Requested reward</h2><p className={styles.note}>If approved and endorsed, this reward is paid from the community pool.</p></header>
        <div className={styles.rewardLabels}><span>Type</span><span>Amount</span><span/></div>
        {draft.rewards.map((reward, index) => <div key={index} className={styles.rewardField}>
          <RevampSelect label={`Reward ${index+1} type`} value={reward.assetId} disabled={busy}
            onValueChange={value => {
              // The native select can emit an empty value when rows are removed.
              if (!available.some(asset => asset.id === value)) return;
              update("rewards", draft.rewards.map((item, i) => i === index ? {assetId: value, amount: ""} : item));
            }}
            options={state.assets.filter(asset => asset.id === reward.assetId || available.includes(asset))
              .map(asset => ({value: asset.id, label: asset.symbol}))}/>
          <RevampInput aria-label={`Reward ${index+1} amount`} value={reward.amount} placeholder="Enter amount" inputMode="decimal"
            onChange={event => update("rewards",draft.rewards.map((item,i) => i === index ? {...item,amount:event.target.value} : item))}
            disabled={busy} aria-invalid={Boolean(errors[`reward-${index}`])}/>
          {(draft.rewards.length > 1 || reward.amount) && <button className={styles.remove} type="button" aria-label={`Remove reward ${index+1}`}
            disabled={busy} onClick={() => update("rewards", draft.rewards.length === 1
              ? [{assetId: "ckb", amount: ""}] : draft.rewards.filter((_,i) => i !== index))}><FigmaIcon name="trash" size={16}/></button>}
          {errors[`reward-${index}`] && <small className={styles.fieldError} role="alert">{errors[`reward-${index}`]}</small>}
        </div>)}
        <button type="button" className={styles.textLink} disabled={busy || !available.length}
          onClick={() => {if (available[0]) update("rewards", [...draft.rewards, {assetId:available[0].id,amount:""}]);}}>
          <Glyph name="plus"/>Add reward
        </button>
        {errors.rewards && <Alert>{errors.rewards}</Alert>}
      </section>
      {canChoose && <label className={styles.field}>
        <span>Proposal expiration <b>*</b></span>
        <RevampSelect label="Proposal expiration" value={expirationLabel ? expiration : ""} disabled={busy || policyPending}
          options={options} onValueChange={value => {
            if (options.some(option => option.value === value)) update("expirationSeconds", value);
          }}/>
      </label>}
      {state.settingsChecking && <p role="status" className={styles.note}>Checking proposal expiration…</p>}
      {state.settingsReadError && <Alert onRetry={state.onRetry}>Unable to verify the current proposal policy.</Alert>}
      {expiredChoice && <Alert>Proposal expiration changed. {canChoose ? "Choose an available duration." : "Refresh the current proposal policy."}</Alert>}
      {!review && !busy && <OperationFeedback state={state} error={error}/>}
      <div className={styles.formActions}>
        <RevampButton asChild variant="secondary" disabled={busy}>
          <Link href="/revamp/admin/tipping" prefetch={false} aria-disabled={busy || undefined} onClick={event => {if (busy) event.preventDefault();}}>Cancel</Link>
        </RevampButton>
        <RevampButton type="submit" disabled={busy || incomplete || policyPending || expiredChoice || pendingWrite || alreadyConfirmed}>Submit for review</RevampButton>
      </div>
      {busy && <TipWriteProgress title="Submit tip proposal" operation={state.operation}/>}
      {review && !busy && <Modal title="Review tip proposal" description={reviewTipMessage}
        busy={busy} onClose={() => setReview(null)}>
        <dl className={styles.preview}>
          <dt>Title</dt><dd>{review.title}</dd>
          <dt>Recipient</dt><dd>{review.recipient}</dd>
          <dt>Rewards</dt><dd>{review.rewards.map(reward => <p key={reward.assetId}>{reward.amount} {reward.assetId === "points" && /^0*1$/.test(reward.amount) ? "point" : state.assets.find(asset => asset.id === reward.assetId)?.symbol}</p>)}</dd>
          {review.expirationSeconds !== undefined && <><dt>Proposal expiration</dt><dd>{snapshot?.durationLabel ?? "Unavailable"}</dd></>}
        </dl>
        {(expiredChoice || reviewChanged || policyPending) && <Alert>Go back and check the current proposal policy before signing.</Alert>}
        <OperationFeedback state={state} error={error}/>
        <div className={styles.formActions}>
          <RevampButton variant="secondary" disabled={busy} onClick={() => setReview(null)}>Back</RevampButton>
          <RevampButton loading={busy} disabled={expiredChoice || Boolean(reviewChanged) || policyPending} onClick={() => {
            if (busy || expiredChoice || reviewChanged || policyPending) return;
            const id = ++run.current;
            setBusy(true);
            setError(null);
            setSubmittedDraft(draft);
            void state.createProposal(review).then(created => {
              if (run.current !== id) return;
              setReview(null);
              router.push(`/revamp/admin/tipping/${created}`);
            }, reason => {
              if (run.current === id) setError(errorText(reason));
            }).finally(() => { if (run.current === id) setBusy(false); });
          }}>Confirm &amp; sign</RevampButton>
        </div>
      </Modal>}
    </form>
  </Access></>;
}
function approvalProgress(row:AdminTipRow){
  const count=row.supporters.length;
  if(row.status==="pending"||row.status==="endorsing"){
    return `${count} / ${row.requiredApprovals} ${row.requiredApprovals===1?"approval":"approvals"}`;
  }
  return `${count} ${count===1?"approval":"approvals"} recorded`;
}
const progressLabels: Record<AdminTipRow["status"], string> = {
  pending: "Pending admin review",
  endorsing: "Awaiting endorsements",
  granted: "Rewards granted",
  rejected: "Proposal rejected",
  expired: "Proposal expired",
};
function TipProgress({row}:{row:AdminTipRow}) {
  const {status} = row;
  return <div className={styles.progress} data-status={status}>
    {status === "rejected" || status === "expired" ? (
      <span aria-hidden="true" className={styles.glyph} style={{
        width: 32, height: 32,
        maskImage: `url('/assets/revamp/${status === "rejected" ? "snackbar-error" : "schedule-calendar"}.svg')`,
      }}/>
    ) : (
      <img src={`/assets/revamp/admin-tip-ring-${status}.svg`} width="32" height="32" alt=""/>
    )}
    <div><p>{progressLabels[status]}</p><small>{approvalProgress(row)}</small></div>
    {row.expiresAt != null && (status==="pending" || status==="endorsing" || status==="expired") &&
      <small className={styles.tipDeadline}>{status==="expired" ? "Expired" : "Expires"}{" "}
        <time dateTime={new Date(row.expiresAt).toISOString()}>{utcDate(row.expiresAt)}</time>
      </small>}
  </div>;
}
function utcDate(at:number) {
  return new Date(at).toISOString().slice(0,19).replace("T"," ") + " UTC";
}

function ApprovalSummary({row}:{row:AdminTipRow}) {
  const finalVote = row.supporters.length + 1 >= row.requiredApprovals;
  const expiration = row.expiresAt == null
    ? (row.createdAt == null ? "Unavailable" : "No expiration")
    : <time dateTime={new Date(row.expiresAt).toISOString()}>{utcDate(row.expiresAt)}</time>;
  return <>
    <dl className={styles.preview}>
      <dt>Proposal</dt><dd>{row.title}</dd>
      <dt>Recipient</dt><dd>{row.recipient.address??row.recipient.lockHash}</dd>
      <dt>Rewards</dt><dd>{row.rewards.map((reward,index)=><p key={index}>{tipRewardLabel(reward)}</p>)}</dd>
      <dt>Progress</dt><dd>{approvalProgress(row)}</dd>
      <dt>Expires</dt><dd>{expiration}</dd>
    </dl>
    <p>{finalVote
      ? "This is the final approval. The transaction will pay the listed rewards if all checks pass."
      : "This vote will be recorded. No rewards will be paid until all required approvals and funding checks pass."}</p>
  </>;
}

function ProposalReceipt({state,payout,mounted}:{state:AdminTippingState;payout:boolean;mounted:boolean}) {
  // Both the ID and the local time come from the same confirmed event as the timeline.
  // Never substitute a different reviewer's vote, the creation ID or a pending receipt.
  const events = state.history?.filter(event => payout
    ? event.kind === "granted"
    : state.viewerLockHash && event.actorLockHash === state.viewerLockHash &&
      (event.kind === "approved" || event.kind === "endorsed"));
  const event = !state.historyLoading && !state.historyError && events?.length === 1 ? events[0] : null;
  const tx = event && /^0x[0-9a-f]{64}$/i.test(event.transactionHash) ? event.transactionHash : null;
  const name = payout ? "Payout" : "Approval";
  const label = name.toLowerCase();
  return <div className={styles.proposalReceipt}>
    <div>
      <small>{payout ? "Granted at" : "Approved at"}</small>
      <p className={styles.available}>{event && tx
        ? <time dateTime={new Date(event.at).toISOString()}>{mounted ? formatCampaignSchedule(event.at) : <LoadingSkeleton label="Loading local time…"/>}</time>
        : state.historyLoading ? <LoadingSkeleton label="Loading…"/> : "Unavailable"}</p>
    </div>
    <div>
      <small>{name} transaction ID</small>
      <p>{tx ? <>
        <code title={tx}>{tx.slice(0,8)}…{tx.slice(-4)}</code>
        <Copy key={tx} value={tx} label={label+" transaction ID"}/>
        <a className={styles.iconLink} href={`https://pudge.explorer.nervos.org/transaction/${tx}`}
          target="_blank" rel="noopener noreferrer" aria-label={"View "+label+" transaction"}>
          <Glyph name="external" size={14}/>
        </a>
      </> : state.historyLoading ? `Checking ${label}…` : `${name} transaction unavailable`}</p>
    </div>
  </div>;
}

const subscribeToClient = () => () => {};
export function TipProposalDetail({state}:{state:AdminTippingState}){
  return <>
    <TipPendingConfirmation state={state}/>
    <CopyGroup key={`${state.scopeKey}:${state.viewerLockHash}:${state.selected?.id}`}>
      <ProposalDetailSession state={state}/>
    </CopyGroup>
  </>;
}
function reviewDeadlineReached(row:AdminTipRow, at=Date.now()){
  return (row.status==="pending" || row.status==="endorsing") && row.expiresAt!=null && at>=row.expiresAt;
}
function ProposalDetailSession({state}:{state:AdminTippingState}){
  const approving=useRef(false);
  const mounted=useSyncExternalStore(subscribeToClient,()=>true,()=>false);
  const [funding,setFunding]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null);
  // A background tab can resume on a click before the deadline timer runs.
  // Keep the progress, review controls and receipt access on the same status.
  const [expiredDeadline,setExpiredDeadline]=useState<number|null>(null);
  const selected=state.selected;
  const row=selected && (selected.status==="pending" || selected.status==="endorsing") &&
    selected.expiresAt!=null && expiredDeadline===selected.expiresAt ? {...selected,status:"expired" as const} : selected;
  const [dialog,setDialog]=useState<{action:"approve"|"reject"|"receipt";version:string}|null>(null);
  const shortages=row&&state.pool?tipShortfalls(row,state.pool):null,already=Boolean(row?.supporters.includes(state.viewerLockHash as `0x${string}`));
  const description=useTippingDescription(row?.data.metadata.long_description);
  // Match public detail, including older HTML bodies with custom tags.
  const tags = visibleContributionTags(row?.data.metadata.contribution_type_tags);
  const formatted = description.local && !description.isPending && !description.error &&
    formattedProposalBody(tags, description.data) ? description.data : null;
  const sameText = description.data?.trim() === row?.summary.trim();
  // A proposal keeps its ID across votes and resubmissions. A focus refresh
  // must never turn an open first-vote review into a final payout review.
  const proposal = row?.cell.outPoint, protocol = state.scope?.protocolCell.outPoint;
  const version = [protocol?.txHash,protocol?.index,proposal?.txHash,proposal?.index,
    row?.status,row?.supporters.length,row?.requiredApprovals,row?.expiresAt].join(":");
  const validating = state.operation?.phase==="validating";
  const processing = state.operation?.phase==="preparing" || state.operation?.phase==="signing" || validating || state.operation?.phase==="submitting" || state.operation?.phase==="confirming";
  const blocked = busy || processing || Boolean(state.pendingReceipt || state.pendingReceiptError);
  const refreshing = state.recordsLoading || state.poolLoading || state.settingsChecking;
  const allowRejection = state.canManage && row?.status === "pending";
  const canCheckRejection = state.canManage && row && row.status!=="pending" && state.scope?.network==="testnet" &&
    state.scope.client.addressPrefix==="ckt" && state.scope.lockHash===state.viewerLockHash;
  const showApproval = row && ["pending", "endorsing"].includes(row.status) && !already;
  const current = state.access==="allowed" && dialog?.version===version;
  const reviewOpen = current && dialog.action==="approve" && showApproval && state.canApprove && state.pool && !state.pendingReceipt && !state.pendingReceiptError;
  const rejectionOpen = current && ((dialog.action==="reject" && allowRejection && !blocked) ||
    (dialog.action==="receipt" && canCheckRejection));
  // An expired review or a saved receipt moves feedback back to the page.
  // Clearing the receipt later must not reopen an old confirmation.
  if (dialog && !reviewOpen && !rejectionOpen) {
    setDialog(null);
    if (dialog.action!=="receipt" && state.access==="allowed" && !blocked && !state.operation && !error) {
      if (row?.status==="expired") setError(expiredReview);
      else if (dialog.version!==version) setError("The proposal or its approval requirements changed. Review the current details before continuing.");
    }
  }
  function stopExpiredReview(){
    if (!row || !reviewDeadlineReached(row)) return false;
    setExpiredDeadline(row.expiresAt);
    setDialog(null);
    setError(expiredReview);
    return true;
  }
  function openDialog(action:"approve"|"reject"|"receipt"){
    if(action!=="receipt" && stopExpiredReview()) return;
    setError(null);
    setDialog({action,version});
  }
  function confirmApproval(){
    if (approving.current || !reviewOpen || !row || blocked || refreshing) return;
    if (stopExpiredReview()) return;
    approving.current=true;
    setBusy(true);
    setError(null);
    void state.approve(row).then(()=>setDialog(null),error=>setError(errorText(error))).finally(()=>{approving.current=false;setBusy(false);});
  }
  return <Access state={state}>{state.recordsLoading&&<p><LoadingSkeleton label="Loading proposal…" lines={3}/></p>}{state.recordsError&&<Alert onRetry={state.onRefresh}>{state.recordsError}</Alert>}{!row&&!state.recordsLoading&&!state.recordsError&&<p className={styles.empty}>This proposal is unavailable in the current protocol.</p>}{row&&<div className={styles.columns}><article className={styles.detailCard}><TipProgress row={row}/><div className={styles.detailBody}>{row.rejectionReason&&<div className={styles.alert} role="status"><strong>Reason for rejection</strong><p>{row.rejectionReason}</p></div>}<p className={styles.typeId}>Proposal type ID: <span title={row.id}>{row.id.slice(0,6)}…{row.id.slice(-4)}</span><Copy value={row.id} label="Proposal type ID"/></p><div className={styles.people}><div><p>Proposer</p><span><Person person={row.proposer}/><Copy value={row.proposer.address??row.proposer.lockHash} label="Proposer identity"/></span></div><div><p>Recipient</p><span><Person person={row.recipient}/><Copy value={row.recipient.address??row.recipient.lockHash} label="Recipient identity"/></span></div></div>
    <section className={styles.contribution}>
      <h2>Contribution</h2>
      <ProposalTags tags={tags} />
      {(!formatted || !sameText) && <ProposalText text={row.summary}/>}
      {description.isPending ? (
        <p><LoadingSkeleton label="Loading full contribution…" lines={3}/></p>
      ) : description.error ? (
        <p role="alert">The full contribution is unavailable. <button type="button" className={styles.textLink} onClick={()=>void description.refetch()}>Retry</button></p>
      ) : formatted ? (
        <>
          <ContributorRichText content={formatted} imagesAsLinks />
          <details>
            <summary style={{cursor: "pointer", color: "var(--ckb-text-link)"}}>Original text</summary>
            <p>{formatted}</p>
          </details>
        </>
      ) : description.data && !sameText ? (
        description.local ? <ProposalText text={description.data}/> : <ContributorRichText content={description.data}/>
      ) : null}
    </section>
    <section className={styles.rewardSummary}><div className={styles.rewardTiles}>{row.rewards.map((reward,index)=><div key={`${reward.asset.id}:${index}`} data-points={reward.asset.kind==="points"}><span>{reward.asset.symbol}</span><strong>{reward.asset.kind==="points"&&<FigmaIcon name="trophy" size={24}/>} {displayAmount(reward.amount,reward.asset.decimals)}{!reward.precisionKnown&&<small>base units</small>}</strong></div>)}</div><div className={styles.rewardFooter}>
    {row.status==="granted" || (already && (row.status==="endorsing" || row.status==="expired")) ? <>
      <ProposalReceipt state={state} payout={row.status==="granted"} mounted={mounted}/>
      {row.status==="endorsing" && shortages && shortages.length>0 && <p className={styles.shortfall}>Shortfall: {shortages.map(tipRewardLabel).join(" | ")}</p>}
    </> : <>
    <div><small>Available pool</small><p className={styles.available}>{state.pool?`${displayAmount(state.pool.ckb,8)} CKB${state.pool.udts.map(value=>` | ${displayAmount(value.amount,value.asset.decimals)} ${value.precisionKnown?value.asset.symbol:"base units"}`).join("")}`:"Pool balance unavailable"}</p>{shortages&&shortages.length>0&&<p className={styles.shortfall}>Shortfall: {shortages.map(tipRewardLabel).join(" | ")}</p>}</div>
    {(showApproval || allowRejection) && (
      <div className={styles.reviewActions}>
        {allowRejection && (
          <RevampButton variant="secondary" intent="danger" disabled={blocked || funding || Boolean(rejectionOpen) || state.recordsLoading} onClick={()=>openDialog("reject")}>
            Reject proposal
          </RevampButton>
        )}
        {showApproval && (
          <RevampButton disabled={!state.pool || blocked || funding || Boolean(rejectionOpen) || refreshing || !state.canApprove} title={state.supportUnavailableReason??undefined} onClick={()=>openDialog("approve")}>
            {row.supporters.length ? "Endorse" : "Approve"}
          </RevampButton>
        )}
      </div>
    )}
    {already&&<small>Your approval is recorded.</small>}{state.supportUnavailableReason&&<small>{state.supportUnavailableReason}</small>}
    </>}
    {canCheckRejection && !rejectionOpen && state.viewerLockHash &&
      <CheckSavedRejection id={row.id} actor={state.viewerLockHash} onOpen={()=>openDialog("receipt")}/>}
    </div></section>{state.canManage&&shortages&&shortages.length>0&&["pending","endorsing"].includes(row.status)&&<button className={styles.textLink} type="button" disabled={blocked||funding||Boolean(rejectionOpen)} onClick={()=>setFunding(true)}><Glyph name="plus"/>Add funds</button>}{!reviewOpen&&!funding&&!busy&&!validating&&<OperationFeedback state={state} error={error}/>}</div></article><aside className={styles.proposalHistory}><h2>Proposal history</h2>{state.historyLoading&&<p className={styles.note}><LoadingSkeleton label="Loading confirmed history…" lines={3}/></p>}{state.historyError&&<Alert onRetry={state.onRefreshHistory}>{state.historyError}</Alert>}{state.history?.map(event=><div key={event.id} className={styles.historyEvent}><span className={styles.eventIcon} data-kind={event.kind} aria-hidden="true">
      {event.kind==="created" ? <Glyph name="plus"/> :
       event.kind==="rejected" ? <Glyph name="close" size={18}/> :
       event.kind==="resubmitted" ? <Glyph name="edit" size={18}/> :
       <FigmaIcon name={event.kind==="granted"?"trophy":"wallet"} size={16}/>}
    </span><span><strong>{event.kind==="created"?"Proposal created":event.kind==="approved"?"Approved by admin":event.kind==="endorsed"?"Endorsement recorded":event.kind==="rejected"?"Proposal rejected":event.kind==="resubmitted"?"Proposal resubmitted":"Rewards granted"}</strong><small title={event.actorLockHash??undefined}>{event.actorLockHash?state.people.get(event.actorLockHash)?.name??short(event.actorLockHash):"Actor unavailable"}</small></span><a href={`https://pudge.explorer.nervos.org/transaction/${event.transactionHash}`} target="_blank" rel="noopener noreferrer" title={event.transactionHash}>{mounted?<time dateTime={new Date(event.at).toISOString()} title={utcDate(event.at)}>
      {new Date(event.at).toLocaleString("en-US",{month:"short",day:"numeric",hour:"2-digit",minute:"2-digit",hour12:false})}
    </time>:<LoadingSkeleton label="Loading local time…"/>}</a></div>)}{state.history&&!state.history.length&&<p className={styles.note}>No confirmed proposal events are available.</p>}</aside></div>}
    {rejectionOpen&&row&&state.scope&&<TipRejectionModal scope={state.scope} row={row} onClose={()=>setDialog(null)} onConfirmed={state.onRefresh}/>} {funding&&state.canManage&&<TipFundingModal key={state.scopeKey} state={state} onClose={()=>setFunding(false)}/>}
    {(busy||validating)&&<TipWriteProgress title={row?.supporters.length?"Endorse proposal":"Approve proposal"}
      operation={state.operation} detail={!reviewOpen&&state.operation?.phase==="signing"?"Review conditions changed. Do not sign any open request.":undefined}/>}
    {reviewOpen&&row&&!busy&&!validating&&<Modal title={row.supporters.length?"Endorse proposal":"Approve proposal"} description={reviewTipMessage} busy={busy} onClose={()=>setDialog(null)}>
      <ApprovalSummary row={row}/>
      <OperationFeedback state={state} error={error}/>
      <div className={styles.formActions}>
        <RevampButton variant="secondary" disabled={busy} onClick={()=>setDialog(null)}>Cancel</RevampButton>
        <RevampButton loading={busy} disabled={blocked || refreshing} onClick={confirmApproval}>Confirm & sign</RevampButton>
      </div>
    </Modal>}
  </Access>;
}
function TipSettingsReceipt({hash,busy,onCheck}:{hash:string;busy?:boolean;onCheck?:()=>void}){
  const confirmed=!onCheck;
  const notice=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    // Saving removes both the review dialog and its trigger.
    if(document.activeElement===document.body)notice.current?.focus();
  },[hash,confirmed]);
  return <div ref={notice} tabIndex={-1} className={styles.settingsReceipt} data-confirmed={confirmed}>
    <p role="status">{confirmed?"Tip settings update confirmed.":busy?"Checking the saved transaction…":"Your signature is saved. Check confirmation before making another change."}</p>
    <a href={`https://pudge.explorer.nervos.org/transaction/${hash}`} title={hash} target="_blank" rel="noopener noreferrer">View transaction {short(hash)} <Glyph name="external"/></a>
    {onCheck&&!busy&&<RevampButton variant="secondary" onClick={onCheck}>Check confirmation</RevampButton>}
  </div>;
}
export function TipSettingsForm({state}:{state:AdminTippingState}){
  const [draft,setDraft]=useState<{value:AdminTipSettingsDraft;original:NonNullable<AdminTippingState["settings"]>}|null>(null);
  const [confirmedHash,setConfirmedHash]=useState<string|null>(null);
  const [method,setMethod]=useState("address"),[approver,setApprover]=useState(""),[addresses,setAddresses]=useState<Record<string,string>>({}),[editing,setEditing]=useState<number|null>(null),[rule,setRule]=useState(""),[error,setError]=useState<string|null>(null),[confirm,setConfirm]=useState(false),[busy,setBusy]=useState(false);
  // React may batch multiple activations before disabled reaches the DOM.
  const inFlight=useRef(false);
  const settings=draft?.original??state.settings;
  const disabled=busy||!state.settingsAvailable||!settings||!!state.settingsPendingHash||!!state.settingsReceiptError;
  const source:AdminTipSettingsDraft=settings?{expirationDays:BigInt(settings.expirationSeconds)===0n?"never":["259200","604800","1209600","2592000"].includes(settings.expirationSeconds)?String(BigInt(settings.expirationSeconds)/86400n):`current:${settings.expirationSeconds}`,approverLockHashes:settings.approverLockHashes,thresholdsCkb:settings.thresholdsShannons.map(value=>formatRewardAmount(value,8))}:{expirationDays:"30",approverLockHashes:[],thresholdsCkb:[]};
  const value=draft?.value??source;
  const removed=source.approverLockHashes.filter(hash=>!value.approverLockHashes.includes(hash));
  const addedRules=value.thresholdsCkb.filter(amount=>!source.thresholdsCkb.includes(amount));
  const removedRules=source.thresholdsCkb.filter(amount=>!value.thresholdsCkb.includes(amount));
  const signerCount=new Set([...state.adminLockHashes,...value.approverLockHashes]).size;
  // Rule 1 requires two distinct wallets. An admin named in both lists still
  // contributes only one vote.
  const firstBlockedRule=signerCount>0?value.thresholdsCkb[signerCount-1]:undefined;
  const sameValues=(a:readonly string[],b:readonly string[])=>a.length===b.length&&a.every((item,i)=>item===b[i]);
  const policyChanged=(next:AdminTipSettingsDraft)=>!sameValues(next.approverLockHashes,source.approverLockHashes)
    ||!sameValues(next.thresholdsCkb,source.thresholdsCkb);
  const expiryChanged=value.expirationDays!==source.expirationDays;
  const expiryOnly=expiryChanged&&!policyChanged(value)&&editing===null;
  const changed=policyChanged(value)||expiryChanged;
  const stale=draft&&(!state.settings || draft.original.expirationSeconds!==state.settings.expirationSeconds
    || !sameValues(draft.original.thresholdsShannons,state.settings.thresholdsShannons)
    || !sameValues(draft.original.approverLockHashes,state.settings.approverLockHashes));
  const refreshNotice=stale&&!busy&&<Alert>Tip settings changed. Cancel your changes and review the current settings before signing.</Alert>;
  async function addApprover(){
    if(inFlight.current||disabled||!approver.trim())return;
    inFlight.current=true;
    setBusy(true);
    try {
      const resolved=await state.resolveApprover(method as "address"|"hash",approver);
      if(value.approverLockHashes.includes(resolved.lockHash))throw new Error("This tip approver is already listed.");
      if(resolved.address)setAddresses(previous=>({...previous,[resolved.lockHash]:resolved.address!}));
      edit({approverLockHashes:[...value.approverLockHashes,resolved.lockHash]});
      setApprover("");
    } catch(error) {
      setError(errorText(error));
    } finally {
      inFlight.current=false;
      setBusy(false);
    }
  }
  function cancelChanges(){
    setDraft(null);
    setEditing(null);
    setError(null);
  }
  async function runSettings(request:()=>Promise<string>){
    if(inFlight.current)return;
    inFlight.current=true;
    setBusy(true);
    setError(null);
    try {
      const hash=await request();
      setConfirmedHash(hash);
      setConfirm(false);
      cancelChanges();
    }catch(cause){
      setError(errorText(cause));
    }finally{
      inFlight.current=false;
      setBusy(false);
    }
  }
  function reviewChanges(){
    if(disabled||stale||editing!==null||!changed)return;
    try{
      validateTipSettingsDraft(value,settings??undefined);
      setError(null);
      setConfirm(true);
    }catch(error){setError(errorText(error));}
  }
  function cancelRule(index:number){
    const thresholdsCkb=value.thresholdsCkb.filter((item,i)=>i!==index||item.trim());
    edit({thresholdsCkb},false);
    setEditing(null);
  }
  function saveRule(index:number){
    try{
      const thresholdsCkb=value.thresholdsCkb.map((old,i)=>i===index?rule:old);
      const validated=validateTipSettingsDraft({...value,thresholdsCkb},settings??undefined);
      edit({thresholdsCkb:validated.thresholdsShannons.map(amount=>formatRewardAmount(amount,8))},false);
      setEditing(null);
    }catch(error){setError(errorText(error));}
  }
  function edit(update:Partial<AdminTipSettingsDraft>,keepEditing=editing!==null){
    if(disabled||!settings)return;
    setConfirmedHash(null);
    const next={...value,...update};
    // Pin the reviewed policy only while there are edits to protect.
    setDraft(keepEditing||policyChanged(next)||next.expirationDays!==source.expirationDays
      ? {value:next,original:settings} : null);
    setError(null);
    setConfirm(false);
  }
  if(confirm&&busy)return <Access state={state}><TipWriteProgress title="Save tip settings" operation={state.operation}/></Access>;
  if(state.settingsReceiptError)return <Access state={state}><Alert onRetry={state.onRefresh}>{state.settingsReceiptError}</Alert></Access>;
  if(state.settingsPendingHash)return <Access state={state}><div className={styles.settings}>
    <TipSettingsReceipt hash={state.settingsPendingHash} busy={busy} onCheck={()=>void runSettings(state.checkSettingsConfirmation)}/>
    {error&&<Alert>{error}</Alert>}
  </div></Access>;
  const success=confirmedHash&&<TipSettingsReceipt hash={confirmedHash}/>;
  if(state.settingsChecking)return <Access state={state}>{success}<p><LoadingSkeleton label="Checking tip settings…" lines={3}/></p></Access>;
  if(state.settingsReadError)return <Access state={state}>{success}<Alert onRetry={state.onRefresh}>{state.settingsReadError}</Alert></Access>;
  return <Access state={state}><CopyGroup><div className={styles.settings} data-show-role={editing!==null||expiryChanged||!value.thresholdsCkb.length}>
    {success}
    {!state.settingsAvailable&&<p className={styles.note}>{state.settingsUnavailableReason} The values below describe the current legacy settings; tip approver edits do not change Organizer access.</p>}
    <div className={styles.expiry}>
      <label className={styles.field}><span>Proposal expires after</span><RevampSelect disabled={disabled} label="Proposal expires after" value={value.expirationDays} onValueChange={expirationDays=>{if(expirationDays)edit({expirationDays});}} options={[...(value.expirationDays.startsWith("current:")?[{value:value.expirationDays,label:`Current: ${settings?.expirationSeconds??"—"} seconds`,disabled:true}]:[]),{value:"3",label:"3 days"},{value:"7",label:"7 days"},{value:"14",label:"14 days"},{value:"30",label:"30 days"},{value:"never",label:"Never",disabled:!state.settingsAvailable}]}/></label>
      {expiryOnly&&<div className={styles.expiryActions}>
        <button type="button" className={styles.textLink} aria-label="Save changes" disabled={disabled||!!stale} onClick={reviewChanges}>Save</button>
        <button type="button" className={styles.textLink} aria-label="Cancel changes" disabled={busy} onClick={cancelChanges}>Cancel</button>
      </div>}
    </div>
    <section className={styles.settingsCard}><header><h2>Tip approvers</h2></header><div className={styles.approverList}>{value.approverLockHashes.map(hash=><div key={hash}><span title={addresses[hash]??hash}>{short(addresses[hash]??hash)}</span><Copy value={addresses[hash]??hash} label="Tip approver identity"/><span className={styles.flex}/><span className={styles.approverRole}>Tip approver</span><button type="button" className={styles.remove} aria-label={`Remove approver ${hash}`} disabled={disabled} onClick={()=>edit({approverLockHashes:value.approverLockHashes.filter(item=>item!==hash)})}><FigmaIcon name="trash" size={16}/></button></div>)}{!value.approverLockHashes.length&&<p className={styles.note}>No additional tip approvers are configured.</p>}</div><div className={styles.addApprover}><label className={styles.field}><span>Input method</span><RevampSelect disabled={disabled} label="Approver input method" value={method} onValueChange={setMethod} options={[{value:"address",label:"CKB address"},{value:"hash",label:"Lock hash"}]}/></label><label className={styles.field}><span>{method==="address"?"CKB address":"Lock hash"}</span><RevampInput aria-label="New tip approver" placeholder={method==="address"?"ckt1…":"0x…"} value={approver} onChange={event=>setApprover(event.target.value)} disabled={disabled}/></label><button type="button" className={styles.textLink} disabled={!approver.trim()||disabled} onClick={addApprover}>Add approver</button></div></section>
    <section className={styles.settingsCard}>
      {value.thresholdsCkb.length ? <>
        <header>
          <h2>Approval rules</h2>
          <p>Larger CKB tips need more people to approve them.</p>
        </header>
        <table className={styles.ruleTable} aria-label="Approval rules">
          <colgroup><col style={{width:"43.66%"}}/><col style={{width:"37.08%"}}/><col/></colgroup>
          <thead><tr>
            <th scope="col">Tip amount reaches (CKB)</th>
            <th scope="col">Approvals needed</th>
            <th scope="col">Actions</th>
          </tr></thead>
          <tbody>{value.thresholdsCkb.map((threshold,index)=><tr key={index}>
            <td>
              <span className={styles.ruleLabel} aria-hidden="true">Tip amount reaches (CKB)</span>
              {editing===index
                ? <RevampInput disabled={disabled} aria-label={`Rule ${index+1} threshold`} inputMode="decimal" value={rule} onChange={event=>setRule(event.target.value)}/>
                : threshold.replace(/^\d+/,whole=>whole.replace(/\B(?=(\d{3})+(?!\d))/g,","))}
            </td>
            <td><span className={styles.ruleLabel} aria-hidden="true">Approvals needed</span>{index+2} approvals</td>
            <td>{editing===index ? <>
              <button type="button" className={styles.textLink} disabled={busy} onClick={()=>cancelRule(index)}>Cancel</button>
              <button type="button" className={styles.textLink} aria-label="Save rule" disabled={disabled} onClick={()=>saveRule(index)}>Save</button>
            </> : <>
              <button type="button" className={styles.iconLink} aria-label={`Edit rule ${index+1}`} disabled={disabled||editing!==null} onClick={()=>{edit({},true);setEditing(index);setRule(threshold);}}><Glyph name="edit"/></button>
              <button type="button" className={`${styles.iconLink} ${styles.removeRule}`} aria-label={`Remove rule ${index+1}`} disabled={disabled||editing!==null} onClick={()=>edit({thresholdsCkb:value.thresholdsCkb.filter((_,i)=>i!==index)})}><FigmaIcon name="trash" size={16}/></button>
            </>}</td>
          </tr>)}</tbody>
        </table>
      </> : <h2 className={styles.emptyRules}>No approval rules yet</h2>}
      <button className={styles.textLink} type="button" disabled={editing!==null||disabled} onClick={()=>{setEditing(value.thresholdsCkb.length);setRule("");edit({thresholdsCkb:[...value.thresholdsCkb,""]});}}><Glyph name="plus"/>Add rule</button>
    </section>
    {error&&<Alert>{error}</Alert>}
    {!confirm&&refreshNotice}
    {draft&&changed&&!expiryOnly&&<div className={styles.formActions}>
      <RevampButton variant="secondary" disabled={busy} onClick={cancelChanges}>Cancel changes</RevampButton>
      <RevampButton disabled={disabled||!!stale||editing!==null} onClick={reviewChanges}>Save changes</RevampButton>
    </div>}
    {confirm&&draft&&!busy&&<Modal title="Confirm tip settings" description="Changes apply to open and new proposals in this protocol. Organizer and platform roles are unchanged." busy={busy} onClose={()=>setConfirm(false)}>
      <dl className={styles.preview}>
        <dt>Expiry</dt><dd>{value.expirationDays==="never"?"Never":value.expirationDays.startsWith("current:")?`Keep current ${settings?.expirationSeconds} seconds`:`${value.expirationDays} days`}</dd>
        {removed.length>0&&<><dt>Removing</dt><dd>{removed.map(hash=><p key={hash}>{hash}</p>)}</dd></>}
        <dt>Tip approvers</dt><dd>{value.approverLockHashes.length?value.approverLockHashes.map(hash=><p key={hash}>{hash}</p>):"None"}</dd>
        {removedRules.length>0&&<><dt>Rules removed</dt><dd>{removedRules.map(amount=><p key={amount}>{amount} CKB</p>)}</dd></>}
        {addedRules.length>0&&<><dt>Rules added</dt><dd>{addedRules.map(amount=><p key={amount}>{amount} CKB · {value.thresholdsCkb.indexOf(amount)+2} approvals</p>)}</dd></>}
        <dt>CKB thresholds</dt><dd>{value.thresholdsCkb.join(", ")||"None. Only the first platform admin approval is required when no thresholds apply."}</dd>
      </dl>
      {firstBlockedRule&&<p className={styles.note} role="status">New tips of {firstBlockedRule} CKB or more need at least {signerCount+1} approvals. Only {signerCount} {signerCount===1?"wallet can":"wallets can"} approve them with these settings.</p>}
      {error&&<Alert>{error}</Alert>}
      {refreshNotice}
      <div className={styles.formActions}><RevampButton disabled={disabled||!!stale} loading={busy} onClick={()=>{
        if(!disabled&&!stale)void runSettings(()=>state.saveSettings(value,draft.original));
      }}>Confirm & sign</RevampButton></div>
    </Modal>}
  </div></CopyGroup></Access>;
}
export function AdminTippingPage(){const params=useSearchParams(),recipient=params.get("recipient"),state=useAdminTipping();return recipient?<TipFocusedLayout title="Add a tip proposal" description="Submit a contribution for platform admin review. Approved proposals appear on the public Tipping page."><TipProposalForm key={`${state.scopeKey}:${recipient}`} state={state} recipient={recipient}/></TipFocusedLayout>:<AdminSectionShell activeTab="tipping"><AdminTippingWorkspace key={state.scopeKey} state={state} initialView={params.get("view")==="mine"?"mine":"queue"}/></AdminSectionShell>;}
export function AdminTipNewPage(){const params=useSearchParams(),state=useAdminTipping();return <TipFocusedLayout title="Add a tip proposal" description="Submit a contribution for platform admin review. Approved proposals appear on the public Tipping page."><TipProposalForm key={`${state.scopeKey}:${params.get("recipient")??""}`} state={state} recipient={params.get("recipient")??""}/></TipFocusedLayout>;}
export function AdminTipDetailPage({tipId,publicView=false}:{tipId:string;publicView?:boolean}){const state=useAdminTipping({tipId,historyRequested:true});return <TipFocusedLayout title={state.selected?.title??"Tip proposal"} description="Review the contribution, rewards and approval progress." administrative={state.isAdmin&&!publicView}><TipProposalDetail state={state}/></TipFocusedLayout>;}
export function AdminTipSettingsPage(){const state=useAdminTipping();return <TipFocusedLayout title="Tip proposal settings" description="Manage approval rules, tip approvers and proposal validity."><TipSettingsForm key={state.scopeKey} state={state}/></TipFocusedLayout>;}
