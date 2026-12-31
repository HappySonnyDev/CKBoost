"use client";
import { useRewardSigning } from "./use-reward-signing";
import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import {useEffect,useRef,useState} from "react";
import Link from "next/link";
import {ccc} from "@ckb-ccc/connector-react";
import pools from "@/config/reward-workflow-pools.json";
import {REWARD_WORKFLOW_OWNER} from "@/lib/revamp/reward-workflow-deployment";
import {readWorkflowReviewers,prepareWorkflowReviewer,signWorkflowReviewer,broadcastWorkflowReviewer,checkWorkflowReviewer,readWorkflowReviewerReceipt,type WorkflowReviewerPrepared,type WorkflowReviewerReceipt} from "@/lib/revamp/reward-workflow-reviewers";
import {RevampSiteShell} from "./site-shell";
import {RewardWorkflowAcceptance} from "./reward-workflow-acceptance";
import {RevampButton,RevampInput,RevampSelect,RevampTag} from "./ui";
import styles from "./reward-qa-workspace.module.css";

const message=(e:unknown)=>e instanceof Error?e.message:"The reviewer invitation could not be completed.";
const amount=(value:string)=>ccc.fixedPointToString(BigInt(value));
type Loaded=Awaited<ReturnType<typeof readWorkflowReviewers>>;
export function RewardWorkflowReviewers({campaignTypeId}:{campaignTypeId:string}){
  const signer=ccc.useSigner(),{client,open}=ccc.useCcc();
  const defaultAddress=pools.pools.some(p=>p.campaignTypeId===campaignTypeId)?pools.testReviewer.address:"";
  const [address,setAddress]=useState(defaultAddress),[edit,setEdit]=useState(false),[attempt,setAttempt]=useState(0);
  const [loaded,setLoaded]=useState<{scope:object;data:Loaded}|null>(null),[prepared,setPrepared]=useState<WorkflowReviewerPrepared|null>(null),[receipt,setReceipt]=useState<WorkflowReviewerReceipt|null>(null);
  const [loading,setLoading]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[progress,setProgress]=useState(""),[confirmed,setConfirmed]=useState(false);
  const mounted=useRef(true),running=useRef(false),active=useRef({signer,client,campaignTypeId,attempt});
  if(active.current.signer!==signer||active.current.client!==client||active.current.campaignTypeId!==campaignTypeId||active.current.attempt!==attempt)active.current={signer,client,campaignTypeId,attempt};
  const scope=active.current,current=()=>mounted.current&&active.current===scope,view=loaded?.scope===scope?loaded.data:null;
  const signing = useRewardSigning(scope);
  const allowed=Boolean(signer&&view?.snapshot.lockHash===REWARD_WORKFLOW_OWNER&&view.snapshot.capabilities.roles.admin);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  useEffect(()=>{setAddress(defaultAddress);setEdit(false);},[campaignTypeId,defaultAddress]);
  useEffect(()=>{
    setPrepared(null);setLoaded(null);setConfirmed(false);setError(null);setProgress("");setLoading(Boolean(signer));
    let stopped=false;const guard=()=>!stopped&&current();
    try{const saved=readWorkflowReviewerReceipt(campaignTypeId);setReceipt(saved);}catch(e){setError(message(e));setLoading(false);return;}
    if(!signer)return;
    readWorkflowReviewers(signer,campaignTypeId,guard).then(data=>{if(guard())setLoaded({scope,data});}).catch(e=>{if(guard())setError(message(e));}).finally(()=>{if(guard())setLoading(false);});
    return()=>{stopped=true;};
  },[scope,signer,campaignTypeId]);
  async function review(){
    if(!signer||!allowed||running.current)return;running.current=true;setBusy(true);signing.show("preparing");setPrepared(null);setError(null);setProgress("Preparing the unsigned invitation preview…");
    try{
      if(readWorkflowReviewerReceipt(campaignTypeId))throw Error("A reviewer transaction is already saved. Check that transaction first.");
      const value=await prepareWorkflowReviewer(signer,campaignTypeId,address,edit,current);if(current()){setPrepared(value);setProgress("Review the address, permission and cost below before signing.");}
    }catch(e){if(current()){setError(message(e));setProgress("");}}finally{running.current=false;if(mounted.current)setBusy(false);}
  }
  async function invite(){
    if(!signer||!allowed||running.current)return;running.current=true;setBusy(true);signing.show("preparing");setError(null);
    try{
      let saved=readWorkflowReviewerReceipt(campaignTypeId);
      if(!saved){
        if(!prepared||prepared.address!==address.trim()||prepared.edit!==edit)throw Error("Review the current reviewer address and permission first.");
        setProgress("Confirm this reviewer invitation in Account 1’s wallet…");saved=await signWorkflowReviewer(signer,prepared,current,undefined,signing.wallet);if(current())setReceipt(saved);
      }
      if(saved.phase==="signed"){setProgress("Checking the saved signature and submitting the reviewer invitation…");signing.show("submitting");saved=await broadcastWorkflowReviewer(signer,campaignTypeId,current);}
      if(current()){setReceipt(saved);setPrepared(null);setProgress("Invitation submitted. Check confirmation below; the reviewer must then accept it.");}
    }catch(e){if(current()){setError(message(e));setProgress("");try{setReceipt(readWorkflowReviewerReceipt(campaignTypeId));}catch{/* Keep the primary error. */}}}
    finally{running.current=false;if(mounted.current)setBusy(false);}
  }
  async function checkConfirmation(){
    if(!receipt||running.current)return;running.current=true;setBusy(true);signing.show("preparing");setError(null);
    try{
      signing.show("confirming");
      const result=await checkWorkflowReviewer(client,receipt,current);if(!current())return;
      setConfirmed(result.status==="confirmed");setProgress(result.status==="confirmed"?"Invitation confirmed. Current reviewer permissions are shown above.":result.status==="rejected"?"The transaction was rejected. Keep its public receipt for recovery.":result.status==="unknown"?"Confirmation is not yet available. Keep the receipt and check again.":`Pending · ${result.confirmations}/6 confirmations.`);
      if(result.status==="confirmed"&&signer){const data=await readWorkflowReviewers(signer,campaignTypeId,current);if(current())setLoaded({scope,data});}
    }catch(e){if(current())setError(message(e));}finally{running.current=false;if(mounted.current)setBusy(false);}
  }
  function exportReceipt(){if(!receipt)return;const url=URL.createObjectURL(new Blob([JSON.stringify(receipt,null,2)],{type:"application/json"})),a=document.createElement("a");a.href=url;a.download="qa-reward-reviewer-invitation.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  const preview=receipt??prepared;
  const myReviewer=view?.state.reviewers.find(r=>r.lock===view.snapshot.lockHash);
  const savedReviewer=receipt&&allowed?view?.state.reviewers.find(r=>r.lock===ccc.Script.fromBytes(receipt.recipientLock).hash()):undefined;
  return <RevampSiteShell><main id="revamp-main" className={styles.main}>
    {signing.progress("Reviewer invitation", busy, receipt, confirmed, error)}
    <Link className={styles.back} href={`/revamp/rewards/qa/${campaignTypeId}`}>← QA campaign workspace</Link><RevampTag tone="teal">Independent Testnet QA</RevampTag>
    <div className={styles.heading}><div><h1>Reward reviewers</h1><p>{view?.snapshot.campaignData?.metadata.title??"Manage reward reviewer invitations for this QA campaign."}</p></div><RevampButton variant="secondary" disabled={busy||loading} onClick={()=>setAttempt(n=>n+1)}>Refresh reviewers</RevampButton></div>
    {view&&<Link href={`/revamp/rewards/qa/${campaignTypeId}/funding`}>Quest reward balances &amp; funding →</Link>}
    {!signer&&<section className={styles.panel}><h2>Connect your Testnet wallet</h2><p>Connect Account 1 to invite a reviewer, or connect the invited wallet to accept its invitation.</p><RevampButton onClick={()=>open()}>Connect wallet</RevampButton></section>}
    {loading&&<LoadingSkeleton label="Loading current reward pool and reviewer permissions…" lines={3} />}
    {error&&<p role="alert" className={styles.error}>{error}</p>}
    {view&&<section className={styles.panel}><h2>Current reward reviewers</h2>{view.state.reviewers.length?<ul className={styles.list}>{view.state.reviewers.map(r=><li key={r.lock}><code>{r.lock}</code><p>{r.edit?"Edit":"View"} · {r.accepted?"Accepted":"Pending acceptance"}</p></li>)}</ul>:<p>No reward reviewers yet.</p>}<p>View lets reviewers view the reward pool and results. Edit also lets accepted reviewers fund rewards and publish results. Existing campaign settings and submission review keep their current permissions.</p></section>}
    {myReviewer&&!myReviewer.accepted&&!view?.snapshot.capabilities.roles.admin&&<RewardWorkflowAcceptance campaignTypeId={campaignTypeId} actorLockHash={myReviewer.lock} edit={myReviewer.edit} onAccepted={()=>setAttempt(n=>n+1)}/>}
    {myReviewer?.accepted&&<p className={styles.success}>Your {myReviewer.edit?"Edit":"View"} reviewer permission is accepted.</p>}
    {view&&!allowed&&!myReviewer&&<p>Switch to Account 1 to invite reward reviewers.</p>}
    {allowed&&!receipt&&<section className={styles.panel}><h2>Invite a reward reviewer</h2>
      {defaultAddress&&<p>The address below is the QA Contributor wallet (Account 2). Review it before continuing.</p>}
      <label className={styles.label}>Reviewer Testnet address<RevampInput aria-label="Reviewer Testnet address" value={address} onChange={e=>{setPrepared(null);setAddress(e.target.value);}} disabled={busy} placeholder="ckt1…"/></label>
      <RevampSelect label="Reviewer permission" value={edit?"edit":"view"} options={[{value:"view",label:"View"},{value:"edit",label:"Edit"}]} disabled={busy} onValueChange={value=>{setPrepared(null);setEdit(value==="edit");}}/>
      <p>The invitation stays pending until this wallet accepts it.</p><RevampButton variant="secondary" disabled={busy||!address.trim()} onClick={review}>Review invitation</RevampButton>
    </section>}
    {preview&&allowed&&<section className={styles.panel}><h2>{receipt?"Saved reviewer invitation":"Review invitation"}</h2><dl className={styles.details}><dt>Reviewer wallet</dt><dd><code>{preview.address}</code></dd><dt>Permission</dt><dd>{preview.edit?"Edit":"View"} · {savedReviewer?.accepted?"accepted":"pending acceptance"}</dd><dt>Added pool storage</dt><dd>{amount(preview.addedStorageShannons)} tCKB</dd><dt>Network fee</dt><dd>{amount(preview.feeShannons)} tCKB</dd><dt>Paid by</dt><dd>Account 1</dd></dl>
      {!receipt&&allowed&&<RevampButton disabled={busy} onClick={invite}>Sign &amp; invite reviewer</RevampButton>}
      {receipt&&<><p>Transaction <code>{receipt.transactionHash}</code></p><div className={styles.actions}>{receipt.phase==="signed"&&allowed&&<RevampButton disabled={busy} onClick={invite}>Submit saved invitation</RevampButton>}<RevampButton variant="secondary" disabled={busy} onClick={checkConfirmation}>Check invitation confirmation</RevampButton><a href={`https://testnet.explorer.nervos.org/transaction/${receipt.transactionHash}`} target="_blank" rel="noreferrer">View invitation transaction</a><RevampButton variant="secondary" onClick={exportReceipt}>Export public invitation receipt</RevampButton></div></>}
    </section>}
    {!busy&&progress&&<p role="status" className={confirmed?styles.success:undefined}>{progress}</p>}
  </main></RevampSiteShell>;
}
