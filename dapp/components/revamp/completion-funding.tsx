"use client";
import {useEffect,useRef,useState} from "react";
import Link from "next/link";
import {ccc} from "@ckb-ccc/connector-react";
import {readCompletionFunding,prepareCompletionFunding,completionFundingAction,type CompletionFundingPrepared,type CompletionFundingReceipt} from "@/lib/revamp/completion-funding";
import {RevampSiteShell} from "./site-shell";
import {RevampButton,RevampInput,RevampTag} from "./ui";
import styles from "./reward-qa-workspace.module.css";
const message=(e:unknown)=>e instanceof Error?e.message:"Unable to add campaign rewards.";
const ckb=(n:string|bigint)=>ccc.fixedPointToString(BigInt(n));
type Loaded=Awaited<ReturnType<typeof readCompletionFunding>>;
export function CompletionFundingWorkspace({campaignTypeId,initialNative="",initialToken=""}:{campaignTypeId:string;initialNative?:string;initialToken?:string}){
 const signer=ccc.useSigner(),{open}=ccc.useCcc();const [attempt,setAttempt]=useState(0),[loaded,setLoaded]=useState<{scope:object;data:Loaded}|null>(null),[prepared,setPrepared]=useState<CompletionFundingPrepared|null>(null),[receipt,setReceipt]=useState<CompletionFundingReceipt|null>(null),[native,setNative]=useState(""),[token,setToken]=useState(""),[error,setError]=useState(""),[notice,setNotice]=useState(""),[loading,setLoading]=useState(false),[busy,setBusy]=useState(false);
 const active=useRef({signer,campaignTypeId,attempt,initialNative,initialToken}),mounted=useRef(true),running=useRef(false);if(active.current.signer!==signer||active.current.campaignTypeId!==campaignTypeId||active.current.attempt!==attempt||active.current.initialNative!==initialNative||active.current.initialToken!==initialToken)active.current={signer,campaignTypeId,attempt,initialNative,initialToken};const scope=active.current,current=()=>mounted.current&&active.current===scope,view=loaded?.scope===scope?loaded.data:null;
 const actionScope=useRef(scope);
 const suggestions=useRef(true);const [confirmed,setConfirmed]=useState(false);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useEffect(()=>{setNotice("");suggestions.current=true;setConfirmed(false);},[signer,campaignTypeId,initialNative,initialToken]);
 useEffect(()=>{let stopped=false;const guard=()=>!stopped&&current();actionScope.current=scope;setLoaded(null);setPrepared(null);setReceipt(null);setNative("");setToken("");setError("");setLoading(Boolean(signer));if(!signer)return;
  void(async()=>{try{const address=await signer.getRecommendedAddressObj();if(!guard())return;setReceipt(completionFundingAction.read(campaignTypeId,address.script.hash()));const data=await readCompletionFunding(signer,campaignTypeId,guard);if(guard()){setLoaded({scope,data});setNative(suggestions.current&&data.native?initialNative:"");setToken(suggestions.current&&data.udt?initialToken:"");}}catch(e){if(guard())setError(message(e));}finally{if(guard())setLoading(false);}})();return()=>{stopped=true;};
 },[scope,signer,campaignTypeId]);
 async function run(work:()=>Promise<void>){
  if(running.current)return;
  running.current=true;setBusy(true);setError("");
  try{await work();}
  catch(e){
   if(current()){
    setError(message(e));
    if(signer)try{
     const actor=(await signer.getRecommendedAddressObj()).script.hash();
     if(current())setReceipt(completionFundingAction.read(campaignTypeId,actor));
    }catch{/* Preserve the original error. */}
   }
  }finally{running.current=false;if(mounted.current)setBusy(false);}
 }

 function review(){void run(async()=>{if(!signer||!view||receipt)return;const value=await prepareCompletionFunding(signer,campaignTypeId,native,token,current);if(current()){setPrepared(value);setNotice("");}});}
 function submit(){void run(async()=>{if(!signer)return;const actor=(await signer.getRecommendedAddressObj()).script.hash();let saved=completionFundingAction.read(campaignTypeId,actor);if(!saved){if(!prepared)throw Error("Review the deposit first.");saved=await completionFundingAction.sign(signer,prepared,current);if(!current())return;setReceipt(saved);setPrepared(null);}if(saved.phase==="signed")saved=await completionFundingAction.broadcast(signer,campaignTypeId,actor,current);if(current()){setReceipt(saved);setNotice("Deposit submitted. Check confirmation before adding more rewards.");}});}
 function confirm(){void run(async()=>{if(!signer||!receipt)return;const result=await completionFundingAction.confirmation(signer.client,receipt,current);if(!current())return;if(result.status==="confirmed"){await completionFundingAction.archiveConfirmed(signer.client,receipt,current);if(!current())return;setReceipt(null);setPrepared(null);suggestions.current=false;setConfirmed(true);setNotice("Reward deposit confirmed. Current campaign balances are refreshed below.");setAttempt(n=>n+1);}else setNotice(`Deposit ${result.status} · ${result.confirmations}/6 confirmations. Keep the saved receipt; do not sign again.`);});}
 function save(){if(!receipt)return;const url=URL.createObjectURL(new Blob([JSON.stringify(receipt,null,2)],{type:"application/json"})),a=document.createElement("a");a.href=url;a.download="qa-completion-funding-receipt.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 const preview=actionScope.current===scope?receipt??prepared:null;
 return <RevampSiteShell><main id="revamp-main" className={styles.main}>
  <Link className={styles.back} href={`/revamp/campaign/${campaignTypeId}/review`}>← Review submissions</Link><RevampTag tone="teal">Independent Testnet QA</RevampTag>
  <div className={styles.heading}><div><h1>Top up campaign rewards</h1><p>{view?.campaignData.metadata.title??"Add rewards to the current QA campaign."}</p></div><RevampButton variant="secondary" disabled={busy||loading} onClick={()=>setAttempt(n=>n+1)}>Refresh balances</RevampButton></div>
  {!signer&&<RevampButton onClick={()=>open()}>Connect wallet</RevampButton>}{loading&&<p role="status">Checking current permissions and reward balances…</p>}{error&&<p role="alert" className={styles.error}>{error}</p>}{notice&&<p role="status">{notice}</p>}
  {confirmed&&<RevampButton asChild><Link href={`/revamp/campaign/${campaignTypeId}/review`}>Return to review submissions</Link></RevampButton>}
  {view&&<section className={styles.panel}><h2>Available campaign funding</h2><p>These balances are shared across this campaign's quests. Existing earned rewards are held separately for their recipients.</p>{view.native&&<p>{ckb(view.nativeBalance)} tCKB</p>}{view.udt&&<p>{view.tokenBalance.toString()} QAUDT</p>}{!view.native&&!view.udt&&<p>This campaign uses Points only. Points are created when submissions are approved.</p>}</section>}
  {view&&(view.native||view.udt)&&!receipt&&!prepared&&<section className={styles.panel}><h2>Add rewards</h2>{view.native&&<label className={styles.label}>Add tCKB<RevampInput aria-label="Add tCKB" inputMode="decimal" value={native} disabled={busy} onChange={e=>setNative(e.target.value)}/></label>}{view.udt&&<label className={styles.label}>Add QAUDT<RevampInput aria-label="Add QAUDT" inputMode="numeric" value={token} disabled={busy} onChange={e=>setToken(e.target.value)}/></label>}<p>This deposit adds future reward funding. Submission approval is a separate action after confirmation.</p><RevampButton disabled={busy||(!native&&!token)} onClick={review}>Review reward deposit</RevampButton></section>}
  {preview&&<section className={styles.panel} aria-label="Reward deposit review"><h2>{receipt?"Saved reward deposit":"Review reward deposit"}</h2><dl className={styles.details}><dt>Campaign</dt><dd>{preview.campaignTitle}</dd>{BigInt(preview.nativeShannons)>0n&&<><dt>Deposit</dt><dd>{ckb(preview.nativeShannons)} tCKB</dd></>}{BigInt(preview.tokenUnits)>0n&&<><dt>Deposit</dt><dd>{preview.tokenUnits} QAUDT</dd></>}<dt>Additional storage</dt><dd>{ckb(preview.storageShannons)} tCKB</dd><dt>Network fee</dt><dd>{ckb(preview.feeShannons)} tCKB</dd></dl><p>Campaign details, existing funding and earned rewards are preserved.</p>{!receipt&&<><RevampButton disabled={busy} onClick={submit}>Confirm &amp; sign</RevampButton><RevampButton variant="secondary" disabled={busy} onClick={()=>setPrepared(null)}>Back</RevampButton></>}{receipt&&<><p>Transaction <code>{receipt.transactionHash}</code></p>{receipt.phase==="signed"&&<RevampButton disabled={busy} onClick={submit}>Submit saved signature</RevampButton>}<RevampButton variant="secondary" disabled={busy} onClick={confirm}>Check confirmation</RevampButton><RevampButton variant="secondary" onClick={save}>Save transaction receipt</RevampButton></>}</section>}
 </main></RevampSiteShell>;
}
