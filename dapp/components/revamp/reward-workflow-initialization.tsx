"use client";
import { useRewardSigning } from "./use-reward-signing";
import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import {useEffect,useRef,useState} from "react";
import Link from "next/link";
import {ccc} from "@ckb-ccc/connector-react";
import {CampaignData} from "ssri-ckboost/types";
import {fetchCampaignByTypeId} from "@/lib/ckb/campaign-cells";
import {useCreationAuthorization} from "@/lib/revamp/creation-access";
import {assertRewardQaScope} from "@/lib/revamp/reward-qa-scope";
import {REWARD_WORKFLOW_OWNER} from "@/lib/revamp/reward-workflow-deployment";
import {prepareWorkflowInitialization,signWorkflowInitialization,broadcastWorkflowInitialization,checkWorkflowInitialization,readWorkflowInitializationReceipt,readWorkflowPool,type WorkflowInitializationPrepared,type WorkflowInitializationReceipt} from "@/lib/revamp/reward-workflow-initialization";
import {RevampButton,RevampSelect} from "./ui";
import styles from "./reward-qa-workspace.module.css";
const message=(error:unknown)=>error instanceof Error?error.message:"The QA reward pool could not be prepared.";
const amount=(value:string)=>ccc.fixedPointToString(BigInt(value));

export function RewardWorkflowInitialization(){
  const signer=ccc.useSigner(),{client,open}=ccc.useCcc();
  const [selected,setSelected]=useState(""),[options,setOptions]=useState<{value:string;label:string}[]>([]),[attempt,setAttempt]=useState(0);
  const [prepared,setPrepared]=useState<WorkflowInitializationPrepared|null>(null),[receipt,setReceipt]=useState<WorkflowInitializationReceipt|null>(null);
  const [loading,setLoading]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[progress,setProgress]=useState(""),[confirmed,setConfirmed]=useState(false),[existing,setExisting]=useState(false);
  const authorization=useCreationAuthorization(selected||undefined,attempt),snapshot=authorization.snapshot;
  const mounted=useRef(true),running=useRef(false),active=useRef({signer,client,selected,attempt});
  if(active.current.signer!==signer||active.current.client!==client||active.current.selected!==selected||active.current.attempt!==attempt)active.current={signer,client,selected,attempt};
  const scope=active.current,current=()=>mounted.current&&active.current===scope;
  const signing = useRewardSigning(scope);
  const allowed=Boolean(signer&&snapshot?.lockHash===REWARD_WORKFLOW_OWNER&&snapshot.capabilities.roles.admin);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  useEffect(()=>{try{const saved=readWorkflowInitializationReceipt();setReceipt(saved);if(saved)setSelected(saved.campaignTypeId);}catch(e){setError(message(e));}},[]);
  useEffect(()=>{
    if(!allowed||!snapshot)return;
    let stopped=false;const guard=()=>!stopped&&current();
    async function load(){
      try{
        assertRewardQaScope(snapshot!);
        const codes=snapshot!.protocolData.protocol_config.script_code_hashes;
        const values=await Promise.all(snapshot!.protocolData.campaigns_approved.map(async raw=>{
          const id=ccc.hexFrom(raw),cell=await fetchCampaignByTypeId(id,ccc.hexFrom(codes.ckb_boost_campaign_type_code_hash),client,snapshot!.protocolCell);
          if(!cell)throw Error("An approved QA campaign could not be loaded. Refresh the access check.");
          return {value:id,label:CampaignData.decode(cell.outputData).metadata.title};
        }));
        if(!guard())return;
        values.sort((a,b)=>Number(b.label.includes("QA Organizer"))-Number(a.label.includes("QA Organizer"))||a.label.localeCompare(b.label));setOptions(values);
        if(!selected&&!readWorkflowInitializationReceipt())setSelected(values[0]?.value??"");
      }catch(e){if(guard())setError(message(e));}
    }
    void load();return()=>{stopped=true;};
  },[scope,snapshot,allowed,client,selected]);
  useEffect(()=>{
    setPrepared(null);setExisting(false);setConfirmed(false);
    if(!allowed||!signer||!selected||!snapshot?.campaignCell||running.current)return;
    let stopped=false;const guard=()=>!stopped&&current();
    async function prepare(){
      setLoading(true);setError(null);setProgress("");
      try{
        if(readWorkflowInitializationReceipt())return;
        const pool=await readWorkflowPool(client,snapshot!.campaignCell!,guard);
        if(pool){if(guard()){setExisting(true);setProgress("This campaign’s QA reward pool already exists. No new signature is needed.");}return;}
        const value=await prepareWorkflowInitialization(signer!,selected,guard);
        if(guard()){setPrepared(value);setProgress("Ready. Click “Sign & initialize reward pool” below to open your wallet.");}
      }catch(e){if(guard())setError(message(e));}finally{if(guard())setLoading(false);}
    }
    void prepare();return()=>{stopped=true;};
  },[scope,snapshot,signer,selected,allowed,client]);
  async function initialize(){
    if(!signer||running.current)return;running.current=true;setBusy(true);signing.show("preparing");setError(null);
    try{
      let saved=readWorkflowInitializationReceipt();
      if(!saved){
        if(!prepared||prepared.campaignTypeId!==selected)throw Error("Refresh and review the reward pool preview first.");
        setProgress("Confirm the reward pool initialization in Account 1’s wallet…");
        saved=await signWorkflowInitialization(signer,prepared,current,undefined,signing.wallet);if(current())setReceipt(saved);
      }
      if(saved.phase==="signed"){
        setProgress("Verifying the signed transaction and submitting it to CKB Testnet…");
        signing.show("submitting");saved=await broadcastWorkflowInitialization(signer,current);
      }
      if(current()){setReceipt(saved);setPrepared(null);setProgress("Reward pool initialization submitted. Check confirmation below.");}
    }catch(e){if(current()){setError(message(e));setProgress("");try{setReceipt(readWorkflowInitializationReceipt());}catch{/* Keep the original recovery error. */}}}
    finally{running.current=false;if(mounted.current)setBusy(false);}
  }
  async function checkConfirmation(){
    if(!receipt||running.current)return;running.current=true;setBusy(true);signing.show("preparing");setError(null);
    try{
      signing.show("confirming");
      const result=await checkWorkflowInitialization(client,receipt,current);if(!current())return;
      setConfirmed(result.status==="confirmed");
      setProgress(result.status==="confirmed"?"Reward pool initialized and confirmed. This step is complete.":result.status==="rejected"?"The transaction was rejected. Keep the receipt for recovery.":result.status==="unknown"?"Confirmation is not yet available. Keep the receipt and check again.":`Pending · ${result.confirmations}/6 confirmations.`);
    }catch(e){if(current())setError(message(e));}finally{running.current=false;if(mounted.current)setBusy(false);}
  }
  function exportReceipt(){
    if(!receipt)return;const url=URL.createObjectURL(new Blob([JSON.stringify(receipt,null,2)],{type:"application/json"})),a=document.createElement("a");
    a.href=url;a.download="reward-workflow-qa-initialization.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  const preview=receipt??prepared;
  return <section className={styles.panel} aria-labelledby="initialize-pool-title">
    {signing.progress("Initialize reward pool", busy, receipt, confirmed, error)}
    <h2 id="initialize-pool-title">2. Initialize a campaign reward pool</h2>
    <p>Create an empty reward pool for one QA campaign. This is a separate wallet signature; it does not deploy the code again or fund rewards.</p>
    {!signer?<RevampButton onClick={()=>open()}>Connect Account 1 to continue</RevampButton>:!authorization.loading&&!allowed?<p>Switch to Account 1, the QA platform admin, to continue.</p>:null}
    {allowed&&!receipt&&options.length>0&&<RevampSelect label="QA campaign" value={selected} onValueChange={value=>{setPrepared(null);setSelected(value);}} disabled={busy||loading||existing} options={options}/>}
    {preview&&<dl className={styles.details}><dt>Campaign</dt><dd>{preview.campaignTitle}</dd><dt>Network</dt><dd>CKB Testnet</dd><dt>New pool storage</dt><dd>{amount(preview.storageShannons)} tCKB</dd><dt>Network fee</dt><dd>{amount(preview.feeShannons)} tCKB</dd><dt>Rewards funded now</dt><dd>0</dd><dt>Paid by</dt><dd>Account 1</dd></dl>}
    {(authorization.loading||loading)&&<LoadingSkeleton label="Checking current QA permissions and preparing the unsigned pool preview…" lines={3} />}
    {(error||authorization.error)&&<p role="alert" className={styles.error}>{error??authorization.error}</p>}
    {allowed&&!receipt&&!existing&&<div className={styles.actions}><RevampButton onClick={initialize} disabled={!prepared||busy||loading}>Sign &amp; initialize reward pool</RevampButton><RevampButton variant="secondary" disabled={busy||loading} onClick={()=>setAttempt(n=>n+1)}>Refresh pool preview</RevampButton></div>}
    {receipt&&<><p>Transaction <code>{receipt.transactionHash}</code></p><div className={styles.actions}>
      {receipt.phase==="signed"&&allowed&&<RevampButton disabled={busy} onClick={initialize}>Submit saved initialization</RevampButton>}
      <RevampButton variant="secondary" onClick={checkConfirmation} loading={busy} disabled={busy}>Check pool confirmation</RevampButton>
      <a href={`https://testnet.explorer.nervos.org/transaction/${receipt.transactionHash}`} target="_blank" rel="noreferrer">View initialization transaction</a>
      <RevampButton variant="secondary" onClick={exportReceipt} disabled={busy}>Export public pool receipt</RevampButton>
    </div></>}
    {!busy&&progress&&<p role="status" className={confirmed||existing?styles.success:undefined}>{progress}</p>}
    {(confirmed||existing)&&<Link href={`/revamp/rewards/qa/${receipt?.campaignTypeId??selected}`}>Open QA campaign workspace →</Link>}
  </section>;
}
