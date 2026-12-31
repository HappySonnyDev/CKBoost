"use client";
import { useRewardSigning } from "./use-reward-signing";
import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import {useEffect,useRef,useState} from "react";
import {ccc} from "@ckb-ccc/connector-react";
import {prepareWorkflowAcceptance,readWorkflowAcceptanceReceipt,signWorkflowAcceptance,broadcastWorkflowAcceptance,checkWorkflowAcceptance,type WorkflowAcceptancePrepared,type WorkflowAcceptanceReceipt} from "@/lib/revamp/reward-workflow-acceptance";
import {RevampButton} from "./ui";
import styles from "./reward-qa-workspace.module.css";

const message=(e:unknown)=>e instanceof Error?e.message:"The invitation could not be accepted.";
export function RewardWorkflowAcceptance({campaignTypeId,actorLockHash,edit,onAccepted}:{campaignTypeId:string;actorLockHash:ccc.Hex;edit:boolean;onAccepted:()=>void}){
  const signer=ccc.useSigner(),{client}=ccc.useCcc();
  const [attempt,setAttempt]=useState(0),[prepared,setPrepared]=useState<WorkflowAcceptancePrepared|null>(null),[receipt,setReceipt]=useState<WorkflowAcceptanceReceipt|null>(null);
  const [confirmed,setConfirmed]=useState(false);
  const [loading,setLoading]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[progress,setProgress]=useState("");
  const mounted=useRef(true),running=useRef(false),active=useRef({signer,client,campaignTypeId,actorLockHash,edit,attempt});
  if(active.current.signer!==signer||active.current.client!==client||active.current.campaignTypeId!==campaignTypeId||active.current.actorLockHash!==actorLockHash||active.current.edit!==edit||active.current.attempt!==attempt)active.current={signer,client,campaignTypeId,actorLockHash,edit,attempt};
  const scope=active.current,current=()=>mounted.current&&active.current===scope;
  const signing = useRewardSigning(scope);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  useEffect(()=>{
    setConfirmed(false);setPrepared(null);setReceipt(null);setError(null);setProgress("");setLoading(Boolean(signer));
    let stopped=false;const guard=()=>!stopped&&current();
    async function prepare(){
      try{
        const saved=readWorkflowAcceptanceReceipt(campaignTypeId,actorLockHash);if(saved){if(guard())setReceipt(saved);return;}
        if(!signer)return;
        const value=await prepareWorkflowAcceptance(signer,campaignTypeId,guard);
        if(value.actorLockHash!==actorLockHash||value.edit!==edit)throw Error("The invited wallet or permission changed. Refresh reviewers.");
        if(guard()){setPrepared(value);setProgress("Ready. Click “Sign & accept invitation” to confirm in the invited wallet.");}
      }catch(e){if(guard())setError(message(e));}finally{if(guard())setLoading(false);}
    }
    void prepare();return()=>{stopped=true;};
  },[scope,signer,campaignTypeId,actorLockHash,edit]);
  async function accept(){
    if(!signer||running.current)return;running.current=true;setBusy(true);signing.show("preparing");setError(null);
    try{
      let saved=readWorkflowAcceptanceReceipt(campaignTypeId,actorLockHash);
      if(!saved){if(!prepared)throw Error("Refresh the acceptance preview first.");setProgress("Confirm acceptance in the invited wallet…");saved=await signWorkflowAcceptance(signer,prepared,current,undefined,signing.wallet);if(current())setReceipt(saved);}
      if(saved.phase==="signed"){setProgress("Verifying and submitting your signed acceptance…");signing.show("submitting");saved=await broadcastWorkflowAcceptance(signer,campaignTypeId,actorLockHash,current);}
      if(current()){setReceipt(saved);setPrepared(null);setProgress("Acceptance submitted. Check confirmation below.");}
    }catch(e){if(current()){setError(message(e));setProgress("");try{setReceipt(readWorkflowAcceptanceReceipt(campaignTypeId,actorLockHash));}catch{/* Preserve the primary error. */}}}
    finally{running.current=false;if(mounted.current)setBusy(false);}
  }
  async function checkConfirmation(){
    if(!receipt||running.current)return;running.current=true;setBusy(true);signing.show("preparing");setError(null);
    try{
      signing.show("confirming");
      const result=await checkWorkflowAcceptance(client,receipt,current);if(!current())return;
      if(result.status==="confirmed"){setConfirmed(true);setProgress("Invitation acceptance confirmed.");onAccepted();}
      else setProgress(result.status==="rejected"?"The transaction was rejected. Keep the public receipt for recovery.":result.status==="unknown"?"Confirmation is not yet available. Keep the receipt and check again.":`Pending · ${result.confirmations}/6 confirmations.`);
    }catch(e){if(current())setError(message(e));}finally{running.current=false;if(mounted.current)setBusy(false);}
  }
  function exportReceipt(){if(!receipt)return;const url=URL.createObjectURL(new Blob([JSON.stringify(receipt,null,2)],{type:"application/json"})),a=document.createElement("a");a.href=url;a.download="qa-reviewer-acceptance.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  const preview=receipt??prepared;
  return <section className={styles.panel} aria-labelledby="accept-reviewer-title">
    {signing.progress("Accept reviewer invitation", busy, receipt, confirmed, error)}
    <h2 id="accept-reviewer-title">Accept your reviewer invitation</h2>
    <p>You were invited with <strong>{edit?"Edit":"View"}</strong> permission. Only your connected wallet can accept this invitation.</p>
    <dl className={styles.details}><dt>Additional storage</dt><dd>0 tCKB</dd><dt>Network fee</dt><dd>{preview?ccc.fixedPointToString(BigInt(preview.feeShannons)):"0.001"} tCKB</dd><dt>Paid by</dt><dd>Your invited wallet</dd>{preview&&<><dt>Wallet address</dt><dd><code>{preview.address}</code></dd></>}</dl>
    {loading&&<LoadingSkeleton label="Checking your pending invitation and preparing the unsigned acceptance…" lines={3} />}
    {error&&<p role="alert" className={styles.error}>{error}</p>}
    {!receipt&&<div className={styles.actions}><RevampButton disabled={!prepared||loading||busy} onClick={accept}>Sign &amp; accept invitation</RevampButton><RevampButton variant="secondary" disabled={busy||loading} onClick={()=>setAttempt(n=>n+1)}>Refresh acceptance preview</RevampButton></div>}
    {receipt&&<><p>Transaction <code>{receipt.transactionHash}</code></p><div className={styles.actions}>{receipt.phase==="signed"&&<RevampButton disabled={busy} onClick={accept}>Submit saved acceptance</RevampButton>}<RevampButton variant="secondary" disabled={busy} onClick={checkConfirmation}>Check acceptance confirmation</RevampButton><a href={`https://testnet.explorer.nervos.org/transaction/${receipt.transactionHash}`} target="_blank" rel="noreferrer">View acceptance transaction</a><RevampButton variant="secondary" disabled={busy} onClick={exportReceipt}>Export public acceptance receipt</RevampButton></div></>}
    {!busy&&progress&&<p role="status">{progress}</p>}
  </section>;
}
