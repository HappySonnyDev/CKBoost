"use client";
import { useRewardSigning } from "./use-reward-signing";
import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import {useCampaignMutationBlock} from "@/lib/revamp/use-campaign-mutation";
import {REWARD_QA_PROFILE} from "@/lib/revamp/reward-qa-scope";
import {useEffect,useRef,useState} from "react";
import Link from "next/link";
import {ccc} from "@ckb-ccc/connector-react";
import {readCompletionFunding,prepareCompletionFunding,completionFundingAction,fundingBalanceIssue,type CompletionFundingPrepared,type CompletionFundingReceipt,type FundingReviewState} from "@/lib/revamp/completion-funding";
import {currentReviewFunding, FundingBalanceError, markReviewedDeposit, returnAfterConfirmedDeposit, walletRequestCanceled} from "@/lib/revamp/submission-review-feedback";
import {completionFundingRequirement} from "@/lib/revamp/completion-approval-funding";
import {reviewDepositAmounts, plainCkb} from "@/lib/revamp/review-funding-amounts";
import {CREATION_CKB, CREATION_TOKEN_MAX, creationRewardUnits} from "@/lib/revamp/creation-rewards";
import {useRevampSnackbar} from "./snackbar";
import {RevampSiteShell} from "./site-shell";
import {RevampButton,RevampInput,RevampTag} from "./ui";
import styles from "./reward-qa-workspace.module.css";
const message=(e:unknown)=>e instanceof Error?e.message:"Unable to add campaign rewards.";
const ckb=(n:string|bigint)=>ccc.fixedPointToString(BigInt(n));
// A wallet request is not a receipt. Keep only a public lookup hint in this
// tab if navigation interrupts the wallet response. Never use it to submit.
function walletRequestHint(campaign:string,actor:string){
 const key=`ckboost:funding-request:${REWARD_QA_PROFILE}:${campaign}:${actor}`;
 function read(){
  try{
   const hash=sessionStorage.getItem(key);
   return hash&&/^0x[0-9a-f]{64}$/.test(hash)?hash:null;
  }catch{return null;}
 }
 return {
  read,
  remember(hash:string){
   try{sessionStorage.setItem(key,hash);}catch{/* The signed receipt has its own durable store. */}
  },
  clear(hash:string){
   try{if(read()===hash)sessionStorage.removeItem(key);}catch{/* Best effort for this tab only. */}
  }
 };
}
// Validate the text before waiting for a network balance check. The transaction
// builder still verifies the actual asset scripts, amounts and wallet inputs.
function amountError(text:string,asset:"tCKB"|"QAUDT"){
 if(!text||text==="0")return "";
 try{
  creationRewardUnits(text,asset==="tCKB"?CREATION_CKB:{id:"QAUDT",symbol:asset,decimals:0,max:CREATION_TOKEN_MAX});
  return "";
 }catch(e){
  return asset==="QAUDT"&&!/^(0|[1-9]\d*)$/.test(text)?"Enter a whole number of QAUDT.":message(e);
 }
}
type Loaded=Awaited<ReturnType<typeof readCompletionFunding>>;
type ReviewSelection=NonNullable<ReturnType<typeof currentReviewFunding>>;
function selectedPlan(signer:ccc.Signer,selection:ReviewSelection,data:FundingReviewState){
 const current=currentReviewFunding(signer,selection.campaignTypeId,data.snapshot.lockHash);
 const ids=new Set(selection.userTypeIds);
 const quest=data.campaignData.quests.find(q=>Number(q.quest_id)===selection.questId);
 if(!current||current.actorLockHash!==selection.actorLockHash||current.questId!==selection.questId||!quest||
    !ids.size||current.userTypeIds.length!==ids.size||current.userTypeIds.some(id=>!ids.has(id))){
  throw Error("The review selection changed or expired. Return to review submissions.");
 }
 if(quest.accepted_submission_user_type_ids.some(id=>ids.has(ccc.hexFrom(id)))){
  throw Error("A selected submission has already been approved. Return to review submissions.");
 }
 const quote=completionFundingRequirement(selection.campaignTypeId,quest,ids.size,
  {native:data.nativeBalance,token:data.tokenBalance},ccc.CellOutput.from({lock:data.lock},"0x").capacity);
 if(!quote.needsFunding||!quote.plan)throw Error("The selected submissions already have enough funding. Return to review submissions.");
 return quote.plan;
}
export function CompletionFundingWorkspace({campaignTypeId,initialNative="",initialToken=""}:{campaignTypeId:string;initialNative?:string;initialToken?:string}){
 const signer=ccc.useSigner(),{open}=ccc.useCcc();const [attempt,setAttempt]=useState(0),[loaded,setLoaded]=useState<{scope:object;data:Loaded}|null>(null),[prepared,setPrepared]=useState<CompletionFundingPrepared|null>(null),[receipt,setReceipt]=useState<CompletionFundingReceipt|null>(null),[native,setNative]=useState(""),[token,setToken]=useState(""),[error,setError]=useState(""),[notice,setNotice]=useState(""),[loading,setLoading]=useState(false),[busy,setBusy]=useState(false);
 const active=useRef({signer,campaignTypeId,attempt,initialNative,initialToken}),mounted=useRef(true),running=useRef(false);if(active.current.signer!==signer||active.current.campaignTypeId!==campaignTypeId||active.current.attempt!==attempt||active.current.initialNative!==initialNative||active.current.initialToken!==initialToken)active.current={signer,campaignTypeId,attempt,initialNative,initialToken};const scope=active.current,current=()=>mounted.current&&active.current===scope,view=loaded?.scope===scope?loaded.data:null;
 const signing = useRewardSigning(scope);
 const actionScope=useRef(scope);
 const suggestions=useRef(true);
 const [selection,setSelection]=useState<ReviewSelection>();
 const [confirmed,setConfirmed]=useState(false);
 const [progress,setProgress]=useState("");
 const [interrupted,setInterrupted]=useState<string|null>(null);
 const reportedRejection=useRef<string | null>(null);
 const saveButton=useRef<HTMLButtonElement>(null);
 const {show,clear,snackbar}=useRevampSnackbar();
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useEffect(()=>{setSelection(undefined);},[campaignTypeId,initialNative,initialToken]);
 useEffect(()=>{setNotice("");suggestions.current=true;setConfirmed(false);reportedRejection.current=null;clear();},[signer,campaignTypeId,initialNative,initialToken,clear]);
 useEffect(()=>{let stopped=false;const guard=()=>!stopped&&mounted.current&&active.current===scope;actionScope.current=scope;setLoaded(null);setPrepared(null);setReceipt(null);setNative("");setToken("");setError("");setLoading(Boolean(signer));if(!signer)return;
  setProgress("");setInterrupted(null);
  void(async()=>{try{const address=await signer.getRecommendedAddressObj();if(!guard())return;
   const actor=address.script.hash(),hint=currentReviewFunding(signer,campaignTypeId,actor);
   // Keep the original scope on refresh or wallet change. An expired review
   // must never silently become an unrestricted campaign deposit.
   setSelection(previous=>previous??hint);
   const saved=completionFundingAction.read(campaignTypeId,actor);
   setReceipt(saved);
   const request=walletRequestHint(campaignTypeId,actor);
   if(saved)request.clear(saved.transactionHash);
   const previous=saved?null:request.read();
   setInterrupted(previous);
   const data=await readCompletionFunding(signer,campaignTypeId,guard);
   if(guard()){
    setLoaded({scope,data});
    // A copied URL or hard reload has no bound review selection. Leave the
    // amount empty so a stale quote cannot become an ordinary manual top-up.
    if(!suggestions.current||saved||previous||(!initialNative&&!initialToken))return;
    if(!hint){
     setNotice("The original review selection is unavailable. Return to review submissions or enter a new deposit manually.");
     return;
    }
    try{selectedPlan(signer,hint,data);}catch{return;} // The form shows the selection error below.
    setNative(data.native?initialNative:"");setToken(data.udt?initialToken:"");
   }
  }catch(e){if(guard())setError(message(e));}finally{if(guard())setLoading(false);}})();return()=>{stopped=true;};
 },[scope,signer,campaignTypeId,initialNative,initialToken]);
 async function run(work:()=>Promise<void>){
  if(running.current)return;
  running.current=true;setBusy(true);signing.show("preparing");setError("");clear();
  try{await work();}
  catch(e){
   if(current()){
    setError(message(e));
    if(e instanceof FundingBalanceError)show("error",e.reason==="fee"?"Not enough CKB for fees.":"Insufficient funds in wallet.");
    if(signer)try{
     const actor=(await signer.getRecommendedAddressObj()).script.hash();
     if(current())setReceipt(completionFundingAction.read(campaignTypeId,actor));
    }catch{/* Preserve the original error. */}
   }
  }finally{running.current=false;if(mounted.current){setBusy(false);setProgress("");}}
 }

 function checkSelection(latest:FundingReviewState){
  if(!signer||!selection||!view||selection.campaignTypeId!==campaignTypeId||confirmed)throw Error("Return to review submissions.");
  const plan=selectedPlan(signer,selection,latest);
  if(view.nativeBalance!==latest.nativeBalance||view.tokenBalance!==latest.tokenBalance||
     view.snapshot.campaignCell?.outputData!==latest.snapshot.campaignCell?.outputData){
   throw Error("The campaign or its funding changed. Return to review submissions.");
  }
  reviewDepositAmounts(plan,native,token);
 }
 function review(){void run(async()=>{
  if(!signer||!view||receipt)return;
  const value=selection?await prepareCompletionFunding(signer,campaignTypeId,native,token,current,checkSelection):
    await prepareCompletionFunding(signer,campaignTypeId,native,token,current);
  if(current()){markReviewedDeposit(signer,value);setPrepared(value);setNotice("");}
 });}
 function submit(){void run(async()=>{
  if(!signer)return;
  setNotice("");
  setProgress("Checking permissions and balances before submission…");
  const actor=(await signer.getRecommendedAddressObj()).script.hash();
  if(!current())return;
  let saved=completionFundingAction.read(campaignTypeId,actor);
  if(saved&&saved.transactionHash!==receipt?.transactionHash){
   setReceipt(saved);setPrepared(null);setNotice("A saved deposit was found. Check its status before continuing.");return;
  }
  if(!saved){
   if(!prepared||receipt)throw Error("Review the deposit first.");
   if(selection&&view)checkSelection(view);
   const request=walletRequestHint(campaignTypeId,actor);
   let requested=false;
   try{
    saved=await completionFundingAction.sign(signer,prepared,current,localStorage,()=>{
     requested=true;
     signing.wallet();
     request.remember(prepared.transactionHash);
     setProgress("Waiting for your wallet. Keep this tab open while you respond.");
    });
    request.clear(saved.transactionHash);
   }
   catch(error){
    if(walletRequestCanceled(error)){
     if(requested)request.clear(prepared.transactionHash);
     if(current())show("warning","Funding canceled in wallet.");
    }else if(requested&&current()){
     setInterrupted(prepared.transactionHash);
     setPrepared(null);
    }
    throw error;
   }
   if(!current())return;
   setReceipt(saved);setPrepared(null);setInterrupted(null);
  }
  if(saved.phase==="signed"){
   setProgress("Signature saved. Checking and submitting the deposit. Do not sign again.");
   signing.show("submitting");
   saved=await completionFundingAction.broadcast(signer,campaignTypeId,actor,current);
  }
  if(current()){setReceipt(saved);setNotice("Deposit submitted. Check confirmation before adding more rewards.");}
 });}
 function confirm(){void run(async()=>{
  if(!signer||!receipt)return;
  signing.show("confirming");
  setNotice("");
  setProgress("Checking deposit confirmation…");
  const result=await completionFundingAction.confirmation(signer.client,receipt,current);
  if(!current())return;
  if(result.status==="confirmed"){
   await completionFundingAction.archiveConfirmed(signer.client,receipt,current);
   if(!current())return;
   setReceipt(null);setPrepared(null);suggestions.current=false;
   returnAfterConfirmedDeposit(signer,receipt);
   setConfirmed(true);
   setNotice("Reward deposit confirmed. Current campaign balances are refreshed below.");setAttempt(n=>n+1);
  }else{
   if(result.status==="rejected"&&reportedRejection.current!==receipt.transactionHash){
    reportedRejection.current=receipt.transactionHash;
    show("error","Funding transaction failed.");
    // On phones this button wraps below Check confirmation, behind the notice.
    if(window.innerWidth<=700)saveButton.current?.scrollIntoView?.({block:"nearest"});
   }
   setNotice(`Deposit ${result.status} · ${result.confirmations}/6 confirmations. Keep the saved receipt; do not sign again.`);
  }
 });}
 function save(){if(!receipt)return;const url=URL.createObjectURL(new Blob([JSON.stringify(receipt,null,2)],{type:"application/json"})),a=document.createElement("a");a.href=url;a.download="qa-completion-funding-receipt.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 const nativeError=amountError(native,"tCKB"),tokenError=amountError(token,"QAUDT");
 const zeroOnly=(native==="0"||token==="0")&&!nativeError&&!tokenError&&[native,token].every(value=>!value||value==="0");
 let selectionError="",minimum="";
 if(signer&&selection&&view&&!confirmed&&!receipt&&!prepared){
  try{
   const plan=selectedPlan(signer,selection,view);
   minimum=[plan.minimum.native&&`${plainCkb(plan.minimum.native)} tCKB`,plan.minimum.token&&`${plan.minimum.token} QAUDT`].filter(Boolean).join(" + ");
   if(!nativeError&&!tokenError&&!zeroOnly&&(native||token))reviewDepositAmounts(plan,native,token);
  }catch(e){selectionError=message(e);}
 }
 function changeAmount(setAmount:(value:string)=>void,value:string){
  setAmount(value);
  setError("");
  clear();
 }
 const preview=actionScope.current===scope?receipt??prepared:null;
 const mutationBlock=useCampaignMutationBlock(view?.snapshot);
 const savedIssue=receipt?.phase==="signed"&&view?fundingBalanceIssue(receipt,view):"";
 return <RevampSiteShell><main id="revamp-main" className={styles.main} data-deposit="">
  {signing.progress("Reward deposit", busy, receipt, confirmed, error)}
  {snackbar}
  <Link className={styles.back} href={`/revamp/campaign/${campaignTypeId}/review`}>← Review submissions</Link><RevampTag tone="teal">Independent Testnet QA</RevampTag>
  <div className={styles.heading}><div><h1>Top up campaign rewards</h1><p>{view?.campaignData.metadata.title??"Add rewards to the current QA campaign."}</p></div><RevampButton variant="secondary" disabled={busy||loading} onClick={()=>setAttempt(n=>n+1)}>Refresh balances</RevampButton></div>
  {!signer&&<RevampButton onClick={()=>open()}>Connect wallet</RevampButton>}{loading&&<p><LoadingSkeleton label="Checking current permissions and reward balances…" lines={3}/></p>}{error&&<p role="alert" className={styles.error}>{error}</p>}{!busy&&notice&&<p role="status">{notice}</p>}
  {confirmed&&<RevampButton asChild><Link href={`/revamp/campaign/${campaignTypeId}/review`}>Return to review submissions</Link></RevampButton>}
  {view&&<section className={styles.panel}><h2>Available campaign funding</h2><p>These balances are shared across this campaign’s quests. Existing earned rewards are held separately for their recipients.</p>{view.native&&<p>{ckb(view.nativeBalance)} tCKB</p>}{view.udt&&<p>{view.tokenBalance.toString()} QAUDT</p>}{!view.native&&!view.udt&&<p>This campaign uses Points only. Points are created when submissions are approved.</p>}</section>}
  {mutationBlock&&<p role="status">{mutationBlock}</p>}
  {actionScope.current===scope&&interrupted&&!receipt&&<section className={styles.panel} aria-label="Previous wallet request">
   <h2>Check your previous wallet request</h2>
   <p>No signed receipt was found for this request. Check your wallet and the Testnet transaction before starting another deposit.</p>
   <p><a className={styles.back} href={`https://pudge.explorer.nervos.org/transaction/${interrupted}`} target="_blank" rel="noopener noreferrer"><code>{interrupted}</code> ↗</a></p>
  </section>}
  {view&&!mutationBlock&&(view.native||view.udt)&&!receipt&&!prepared&&!(selection&&confirmed)&&<section className={styles.panel}>
   <h2>Add rewards</h2>
   {minimum&&<p>The selected submissions require a top-up of at least {minimum}.</p>}
   {selectionError&&<p className={styles.amountError} role="alert">{selectionError}</p>}
   {view.native&&<label className={styles.label}>Add tCKB
    <RevampInput aria-label="Add tCKB" inputMode="decimal" value={native} disabled={busy}
     aria-invalid={Boolean(nativeError)} aria-describedby={nativeError?"native-amount-error":undefined}
     onChange={e=>changeAmount(setNative,e.target.value)}/>
    {nativeError&&<span role="alert" id="native-amount-error" className={styles.amountError}>{nativeError}</span>}
   </label>}
   {view.udt&&<label className={styles.label}>Add QAUDT
    <RevampInput aria-label="Add QAUDT" inputMode="numeric" value={token} disabled={busy}
     aria-invalid={Boolean(tokenError)} aria-describedby={tokenError?"token-amount-error":undefined}
     onChange={e=>changeAmount(setToken,e.target.value)}/>
    {tokenError&&<span role="alert" id="token-amount-error" className={styles.amountError}>{tokenError}</span>}
   </label>}
   {zeroOnly&&<p role="alert" className={styles.amountError}>Enter a positive amount for at least one asset.</p>}
   <p>This deposit adds future reward funding. Submission approval is a separate action after confirmation.</p>
   <div className={styles.actions}>
    <RevampButton disabled={busy||(!native&&!token)||zeroOnly||Boolean(nativeError||tokenError||selectionError)} onClick={review}>Review reward deposit</RevampButton>
    {busy&&<span role="status">Checking balances and preparing the deposit…</span>}
   </div>
  </section>}
  {preview&&<section className={styles.panel} aria-label="Reward deposit review"><h2>{receipt?"Saved reward deposit":"Review reward deposit"}</h2><dl className={styles.details}><dt>Campaign</dt><dd>{preview.campaignTitle}</dd>{BigInt(preview.nativeShannons)>0n&&<><dt>Deposit</dt><dd>{ckb(preview.nativeShannons)} tCKB</dd></>}{BigInt(preview.tokenUnits)>0n&&<><dt>Deposit</dt><dd>{preview.tokenUnits} QAUDT</dd></>}<dt>Additional storage</dt><dd>{ckb(preview.storageShannons)} tCKB</dd><dt>Network fee</dt><dd>{ckb(preview.feeShannons)} tCKB</dd></dl><p>Campaign details, existing funding and earned rewards are preserved.</p>
   {!receipt&&<details><summary>Prepared transaction ID</summary><code>{preview.transactionHash}</code></details>}
   {progress&&<p role="status">{progress}</p>}
   <div className={styles.actions}>{!receipt&&<><RevampButton disabled={busy||!!mutationBlock} onClick={submit}>Confirm &amp; sign</RevampButton><RevampButton variant="secondary" disabled={busy} onClick={()=>setPrepared(null)}>Back</RevampButton></>}{receipt&&<><p>Transaction <code>{receipt.transactionHash}</code></p>{receipt.phase==="signed"&&<>
    {savedIssue&&savedIssue!==error&&<p role="alert" className={styles.error}>{savedIssue}</p>}
    <RevampButton disabled={busy||!!mutationBlock||!view||!!savedIssue||!!error} onClick={submit}>Submit saved signature</RevampButton>
   </>}<RevampButton variant="secondary" disabled={busy} onClick={confirm}>Check confirmation</RevampButton><RevampButton ref={saveButton} variant="secondary" onClick={save}>Save transaction receipt</RevampButton></>}</div></section>}
 </main></RevampSiteShell>;
}
