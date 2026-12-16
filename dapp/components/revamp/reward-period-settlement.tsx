"use client";

import {useEffect, useId, useRef, useState} from "react";
import {ccc} from "@ckb-ccc/connector-react";
import {formatRewardAmount, type AdminRewardPeriod} from "@/lib/revamp/admin-rewards-model";
import {rewardSettlementConfigDigest, type RewardSettlementPreview, type RewardSettlementRank} from "@/lib/revamp/reward-settlement-model";
import {RevampButton} from "./ui";
import styles from "./reward-period-settlement.module.css";

export type RewardPeriodSettlementPhase = "idle"|"preparing"|"review"|"validating"|"signing"|"signed"|"broadcasting"|"confirming"|"awaiting"|"confirmed"|"error";
export interface RewardPeriodSettlementProps {
  period: AdminRewardPeriod|null;
  network?: "mainnet"|"testnet";
  setupReady: boolean;
  setupUnavailableReason?: string|null;
  preview: RewardSettlementPreview|null;
  phase: RewardPeriodSettlementPhase;
  error: string|null;
  transactionHash: string|null;
  confirmationNotice?: string|null;
  settledRecord?: {periodId:string;awardedAmount:string;remainderAmount:string;txHash?:string}|null;
  storageCkbShannons: string|null;
  ledgerIncreaseShannons: string|null;
  feeShannons?: string|null;
  onPrepare: ()=>void|Promise<void>;
  onConfirm: ()=>void|Promise<void>;
  onCheckConfirmation: ()=>void|Promise<void>;
  onReset: ()=>void;
}

function timestamp(value:number,timeZone:string):string {
  try {return new Intl.DateTimeFormat("en-GB",{dateStyle:"medium",timeStyle:"long",timeZone}).format(value);}
  catch {return "Time unavailable";}
}
function amount(value:string|null|undefined,decimals:number):string {
  if(value==null)return "—";
  try {return formatRewardAmount(value,decimals);}catch {return "Unavailable";}
}
function Recipient({row,network}:{row:RewardSettlementRank;network?:"mainnet"|"testnet"}) {
  let address:string|null=null;
  try {if(network)address=ccc.Address.from({script:row.lockScript,prefix:network==="testnet"?"ckt":"ckb"}).toString();}catch {/* Keep the exact identity visible if a supplied script is invalid. */}
  return <div className={styles.recipient}>{address?<code>{address}</code>:<span>Address unavailable</span>}<details><summary>Wallet identity</summary><code>{row.lockHash}</code>{row.userTypeId&&<><span>User Type ID</span><code>{row.userTypeId}</code></>}</details></div>;
}

/** Presentation only. Every chain read, signature and broadcast is an explicit parent callback. */
export function RewardPeriodSettlement(props:RewardPeriodSettlementProps) {
  const {period,preview,phase}=props,id=useId();
  const scopeKey=`${props.network}:${period?.id??""}:${preview?.periodKey??""}:${preview?.configDigest??""}:${preview?.anchor.hash??""}`;
  const currentScope=useRef(scopeKey),busyRef=useRef(false),attempted=useRef(false);
  const [localBusy,setLocalBusy]=useState(false),[localError,setLocalError]=useState<string|null>(null),[confirmAttempted,setConfirmAttempted]=useState(false),[rankPage,setRankPage]=useState(0);
  currentScope.current=scopeKey;
  useEffect(()=>{busyRef.current=false;attempted.current=false;setLocalBusy(false);setLocalError(null);setConfirmAttempted(false);setRankPage(0);},[scopeKey]);
  const inProgress=["preparing","validating","signing","signed","broadcasting","confirming"].includes(phase),busy=inProgress||localBusy;
  const settled=period&&props.settledRecord?.periodId===period.id?props.settledRecord:null;
  const prepareLabel = phase === "preparing" ? "Preparing review…" : "Prepare read-only review";
  const matching=!!(period&&preview&&preview.period.id===period.id&&preview.configDigest===rewardSettlementConfigDigest(period));
  const completed=!!settled||(phase==="confirmed"&&matching);
  const hash=props.transactionHash??settled?.txHash??null;
  const error=props.error??localError;
  const canConfirm=!!period&&matching&&props.setupReady&&phase==="review"&&!busy&&!hash&&!completed&&!confirmAttempted&&!error;
  const displayed=matching?preview:null;
  const zeroAwards=displayed?.payouts.length===0;
  const unallocatedLabel=period?.asset.kind==="points"?"Unallocated · not minted":"Unallocated · stays in Admin wallet";
  const rows=displayed?.ranking.slice(rankPage*20,(rankPage+1)*20)??[];
  const payoutMap=new Map(displayed?.payouts.map(row=>[row.lockHash,row.amount])??[]);
  const lastBucket=displayed?.period.tiers.find(tier=>tier.fromRank===4&&tier.toRank===10);
  const bucketCount=displayed?.ranking.filter(row=>row.rank>=4&&row.rank<=10).length??0;

  async function act(kind:"prepare"|"confirm"|"check") {
    if(busyRef.current||busy||!period)return;
    if(kind==="confirm"&&(!canConfirm||attempted.current))return;
    if(kind==="prepare"&&(hash||completed))return;
    if(kind==="check"&&!hash)return;
    const captured=scopeKey;
    busyRef.current=true;setLocalBusy(true);setLocalError(null);
    if(kind==="confirm"){attempted.current=true;setConfirmAttempted(true);}
    try {await (kind==="prepare"?props.onPrepare:kind==="confirm"?props.onConfirm:props.onCheckConfirmation)();}
    catch(cause){if(currentScope.current===captured)setLocalError(cause instanceof Error?cause.message:"The settlement action could not be completed.");}
    finally {if(currentScope.current===captured){busyRef.current=false;setLocalBusy(false);}}
  }
  function reset(){if(busy||hash||completed)return;attempted.current=false;setConfirmAttempted(false);setLocalError(null);props.onReset();}

  return <section className={styles.panel} aria-labelledby={`${id}-heading`} aria-busy={busy||undefined}>
    <div className={styles.heading}><div><h3 id={`${id}-heading`}>Settle reward period</h3><p>Review the ranking and publish reward allocations for up to 10 eligible wallets.</p></div>{completed&&<span className={styles.complete}>Settled</span>}</div>
    {!period?<p className={styles.notice}>Select a reward period to review its settlement.</p>:<>
      {!props.setupReady&&<p className={styles.notice} role="status">{props.setupUnavailableReason??"Settlement is not available in this environment yet."} Read-only review is available; signing is disabled.</p>}
      {completed&&<div className={styles.notice} role="status"><strong>This period has been settled on chain.</strong><p>Duplicate settlement is disabled.</p>{settled&&<dl className={styles.totals}><div><dt>Awarded</dt><dd>{amount(settled.awardedAmount,period.asset.decimals)} {period.asset.symbol}</dd></div><div><dt>Unallocated</dt><dd>{amount(settled.remainderAmount,period.asset.decimals)} {period.asset.symbol}</dd></div></dl>}</div>}
      {preview&&!matching&&!completed&&<p className={styles.error} role="alert">This preview belongs to a different period or configuration. Prepare a fresh review.</p>}
      {displayed&&<>
        <dl className={styles.snapshot}><div><dt>Reward period ({period.timeZone})</dt><dd>{timestamp(period.startAtMs,period.timeZone)} – {timestamp(period.endAtMs,period.timeZone)}</dd></div><div><dt>Confirmed snapshot</dt><dd>Block {displayed.anchor.number} · {timestamp(displayed.anchor.timestampMs,"UTC")} · {displayed.anchor.confirmationTarget} confirmations required<code>{displayed.anchor.hash}</code></dd></div></dl>
        <dl className={styles.totals}><div><dt>Qualified wallets</dt><dd>{displayed.ranking.length}</dd></div><div><dt>Batch recipients</dt><dd>{displayed.payouts.length} / 10</dd></div><div><dt>Awarded</dt><dd>{amount(displayed.distributedAmount,period.asset.decimals)} {period.asset.symbol}</dd></div><div><dt>{unallocatedLabel}</dt><dd>{amount(displayed.unallocatedAmount,period.asset.decimals)} {period.asset.symbol}</dd></div></dl>
        {zeroAwards&&<p className={styles.notice}>{displayed.ranking.length===0?"No wallets qualify.":"The configured allocation gives no qualified wallet a positive award."} This settlement awards 0 {period.asset.symbol}. {period.asset.kind==="points"?`The full ${amount(period.totalAmount,period.asset.decimals)} Points will not be minted.`:`The full ${amount(period.totalAmount,period.asset.decimals)} ${period.asset.symbol} remains in the Admin wallet.`} You may explicitly record this period as finished without sending rewards.</p>}
        {displayed.ranking.length>0&&<>
          <div className={styles.tableHeading}><h4>Qualified period ranking</h4><p>Points mint score, descending; ties use the full wallet lock hash, ascending.</p></div>
          <div className={styles.tableScroll} role="region" aria-label="Qualified ranking and batch awards" tabIndex={0}><table className={styles.table}><thead><tr><th scope="col">Rank</th><th scope="col">Recipient wallet</th><th scope="col">Period score</th><th scope="col">Approved quests</th><th scope="col">Award ({period.asset.symbol})</th></tr></thead><tbody>{rows.map(row=><tr key={row.lockHash}><td>{row.rank}</td><td><Recipient row={row} network={props.network}/></td><td>{row.points}</td><td>{row.approvedQuests}</td><td>{amount(payoutMap.get(row.lockHash)??"0",period.asset.decimals)}</td></tr>)}</tbody></table></div>
          {displayed.ranking.length>20&&<nav className={styles.pagination} aria-label="Qualified ranking pages"><RevampButton size="small" variant="secondary" disabled={rankPage===0} onClick={()=>setRankPage(page=>Math.max(0,page-1))}>Previous</RevampButton><span>Page {rankPage+1} of {Math.ceil(displayed.ranking.length/20)}</span><RevampButton size="small" variant="secondary" disabled={(rankPage+1)*20>=displayed.ranking.length} onClick={()=>setRankPage(page=>page+1)}>Next</RevampButton></nav>}
          {lastBucket&&<p className={styles.caption}>Ranks 4–10 share {lastBucket.shareBps/100}% among {bucketCount} actual qualified {bucketCount===1?"wallet":"wallets"}. Missing rank allocations remain unallocated; indivisible base-unit remainders go to higher ranks.</p>}
        </>}
        <details className={styles.coverage}><summary>Snapshot eligibility and coverage</summary><p>Qualification uses the current retained identity, approval and verification records at the confirmed anchor. It does not prove that approval or verification happened during this period. Scores use Points mint block times, rather than wallet balances. Approved quest counts use retained submissions dated within this period and their current accepted status.</p><p>Minimum {period.eligibility.minimumPoints} Points · {period.eligibility.minimumApprovedQuests} approved quests · {period.eligibility.verification==="none"?"No verification requirement":`${period.eligibility.verification} verification`}</p><ul>{displayed.coverage.limitations.map((limitation,index)=><li key={index}>{limitation}</li>)}</ul><p>{displayed.excluded.length} {displayed.excluded.length===1?"wallet excluded":"wallets excluded"} by the snapshot eligibility rules.</p><p>The administrator attests this ranking. New allocations are funded in separate recipient claim cells. Contributors claim them from the public leaderboard. Previously settled direct payments remain unchanged.</p></details>
        <div className={styles.costs}><h4>Transaction costs</h4><dl className={styles.snapshot}><div><dt>Recipient storage capacity</dt><dd>{amount(props.storageCkbShannons,8)} CKB</dd></div><div><dt>Settlement record capacity increase</dt><dd>{amount(props.ledgerIncreaseShannons,8)} CKB</dd></div><div><dt>Prepared network fee</dt><dd>{props.feeShannons==null?"Calculated in wallet":`${amount(props.feeShannons,8)} CKB`}</dd></div></dl><p>Storage and record capacity are separate from reward amounts. The connected Admin wallet funds this transaction; review its final fee in your wallet.</p></div>
      </>}
      {error&&<p className={styles.error} role="alert">{error}</p>}
      {hash&&<div className={styles.transaction}><span>Settlement transaction</span><code>{hash}</code>{!completed&&!inProgress&&
        <p role="status" className={styles.notice}>{phase==="awaiting"&&props.confirmationNotice
          ? props.confirmationNotice
          : "A transaction is already recorded. Check its status before taking any further action. Do not sign a replacement."}</p>}</div>}
      {phase==="preparing"&&<p role="status" className={styles.caption}>Reading confirmed history, current eligibility and available funds. No wallet signature is requested.</p>}
      {phase==="validating"&&<p role="status" className={styles.caption}>Checking rankings and available funds before requesting a signature…</p>}
      {phase==="signing"&&<p role="status" className={styles.caption}>Waiting for your wallet to return the signature. If you already signed, keep this page open and do not sign again.</p>}
      {phase==="signed"&&<p role="status" className={styles.caption}>Signature saved. Checking the settlement before submission. No further signature is needed.</p>}
      {phase==="broadcasting"&&<p role="status" className={styles.caption}>Submitting the signed transaction once.</p>}
      {phase==="confirming"&&<p role="status" className={styles.caption}>Checking the recorded transaction. No new signature or broadcast.</p>}
      {!completed&&<div className={styles.actions}>{hash?<RevampButton variant="secondary" disabled={busy} onClick={()=>void act("check")}>Check confirmation</RevampButton>:<>
        {displayed&&<RevampButton variant="secondary" disabled={busy} onClick={reset}>Review again</RevampButton>}
        {displayed?<RevampButton disabled={!canConfirm} onClick={()=>void act("confirm")}>{zeroAwards?"Record zero awards & sign":"Confirm & sign"}</RevampButton>:<RevampButton disabled={busy} aria-label={prepareLabel} onClick={()=>void act("prepare")}>{prepareLabel}</RevampButton>}
      </>}</div>}
    </>}
  </section>;
}
