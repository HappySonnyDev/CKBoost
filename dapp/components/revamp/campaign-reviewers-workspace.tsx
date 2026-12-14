"use client";
import {useEffect,useRef,useState}from"react";
import Link from"next/link";
import {ccc}from"@ckb-ccc/connector-react";
import {readCreationAuthorization,type CreationAuthorizationSnapshot}from"@/lib/revamp/creation-authorization";
import {assertRewardQaScope}from"@/lib/revamp/reward-qa-scope";
import {acceptCampaignReviewer,decodeCampaignReviewers,REVIEWER_QA_PROTOCOL}from"@/lib/revamp/reviewer-access";
import {reviewerPermissionsEnabled}from"@/lib/revamp/reviewer-access-code";
import {prepareCampaignReviewers,campaignReviewerAction,type CampaignReviewerPrepared,type CampaignReviewerReceipt}from"@/lib/revamp/campaign-reviewer-actions";
import {CampaignReviewersEditor}from"./campaign-reviewers-editor";
import {RevampSiteShell}from"./site-shell";
import {RevampButton,RevampTag}from"./ui";
import styles from"./reward-qa-workspace.module.css";
const message=(e:unknown)=>e instanceof Error?e.message:"Unable to load current reviewer permissions.";
export function CampaignReviewersWorkspace({campaignTypeId}:{campaignTypeId:string}){
 const signer=ccc.useSigner(),{open}=ccc.useCcc();const [snapshot,setSnapshot]=useState<CreationAuthorizationSnapshot|null>(null),[words,setWords]=useState<string[]>([]),[prepared,setPrepared]=useState<CampaignReviewerPrepared|null>(null),[receipt,setReceipt]=useState<CampaignReviewerReceipt|null>(null),[error,setError]=useState<string|null>(null),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false),[attempt,setAttempt]=useState(0);
 const state=useRef({signer,campaignTypeId,version:0});if(state.current.signer!==signer||state.current.campaignTypeId!==campaignTypeId)state.current={signer,campaignTypeId,version:state.current.version+1};const mounted=useRef(true),running=useRef(false);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;state.current.version++;};},[]);
 const currentSnapshot=snapshot&&snapshot.signer===signer&&snapshot.campaignTypeId===campaignTypeId?snapshot:null;
 const original=currentSnapshot?.campaignData?.staff_lock_hash_vec.map(v=>ccc.hexFrom(v))??[];
 const activated=reviewerPermissionsEnabled(),canManage=Boolean(currentSnapshot?.capabilities.canManageStaff),actor=currentSnapshot?.lockHash;
 const policy=currentSnapshot?decodeCampaignReviewers(original,REVIEWER_QA_PROTOCOL):null,mine=policy?.version===2?policy.reviewers.find(r=>r.lock===actor):undefined;
 useEffect(()=>{let cancelled=false;setSnapshot(null);setPrepared(null);setReceipt(null);setError(null);if(!signer)return;const captured=state.current;const guard=()=>!cancelled&&mounted.current&&state.current===captured;
  void readCreationAuthorization(signer,campaignTypeId,guard).then(value=>{if(!guard())return;assertRewardQaScope(value);if(!value.campaignData)throw Error("Campaign not found.");decodeCampaignReviewers(value.campaignData.staff_lock_hash_vec.map(v=>ccc.hexFrom(v)),REVIEWER_QA_PROTOCOL);setSnapshot(value);setWords(value.campaignData.staff_lock_hash_vec.map(v=>ccc.hexFrom(v)));setReceipt(campaignReviewerAction.read(campaignTypeId,value.lockHash as ccc.Hex));}).catch(e=>{if(guard())setError(message(e));});return()=>{cancelled=true;};
 },[signer,campaignTypeId,attempt]);
 async function run(work:(guard:()=>boolean)=>Promise<void>){if(running.current)return;running.current=true;setBusy(true);setError(null);const captured=state.current,guard=()=>mounted.current&&state.current===captured;try{await work(guard);}catch(e){if(guard())setError(message(e));}finally{running.current=false;if(mounted.current)setBusy(false);if(guard()){if(actor)try{setReceipt(campaignReviewerAction.read(campaignTypeId,actor as ccc.Hex));}catch(e){setError(message(e));}}}}
 const review=(operation:"manage"|"accept")=>run(async guard=>{if(!signer)return;const next=operation==="accept"?acceptCampaignReviewer(original,actor!):words;const value=await prepareCampaignReviewers(signer,campaignTypeId,next,operation,guard);if(guard())setPrepared(value);});
 const submit=()=>run(async guard=>{if(!signer||!actor)return;let saved=campaignReviewerAction.read(campaignTypeId,actor as ccc.Hex);if(!saved){if(!prepared||prepared.operation==="manage"&&JSON.stringify(prepared.nextWords)!==JSON.stringify(words))throw Error("Review the current permission changes first.");saved=await campaignReviewerAction.sign(signer,prepared,guard);if(!guard())return;setReceipt(saved);setPrepared(null);}if(saved.phase==="signed")saved=await campaignReviewerAction.broadcast(signer,campaignTypeId,actor as ccc.Hex,guard);if(guard()){setReceipt(saved);setNotice("Permissions submitted. Check confirmation; no further signature is needed.");}});
 const confirm=()=>run(async guard=>{if(!signer||!receipt)return;const result=await campaignReviewerAction.confirmation(signer.client,receipt,guard);if(!guard())return;if(result.status==="confirmed"){await campaignReviewerAction.archiveConfirmed(signer.client,receipt,guard);if(!guard())return;setReceipt(null);setPrepared(null);setNotice("Reviewer permissions confirmed. The latest campaign permissions are shown below.");setAttempt(n=>n+1);}else setNotice(result.status==="rejected"?"The transaction was rejected. Keep the saved receipt for recovery.":`Confirmation ${result.status} · ${result.confirmations}/6. Keep the saved signature.`);});
 function exportReceipt(){if(!receipt)return;const url=URL.createObjectURL(new Blob([JSON.stringify(receipt,null,2)],{type:"application/json"})),a=document.createElement("a");a.href=url;a.download="campaign-reviewer-receipt.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 return <RevampSiteShell><main id="revamp-main" className={styles.main}>
  <Link className={styles.back} href={`/revamp/campaign/${campaignTypeId}`}>← Campaign</Link><RevampTag tone="green">Independent Testnet QA</RevampTag><div className={styles.heading}><div><h1>Campaign permissions</h1><p>{currentSnapshot?.campaignData?.metadata.title??"Manage reviewers and their access."}</p></div><RevampButton variant="secondary" disabled={busy} onClick={()=>setAttempt(n=>n+1)}>Refresh permissions</RevampButton></div>
  {!signer&&<RevampButton onClick={()=>open()}>Connect wallet</RevampButton>}{signer&&!currentSnapshot&&!error&&<p role="status">Loading current campaign permissions…</p>}{error&&<p role="alert" className={styles.error}>{error}</p>}{notice&&<p role="status">{notice}</p>}
  {currentSnapshot&&<>
   {!activated&&<p>Permission updates are not available in this environment yet.</p>}
   <CampaignReviewersEditor key={actor+":"+currentSnapshot.campaignCell?.outPoint.txHash} client={currentSnapshot.client} words={words} original={original} disabled={!activated||!canManage||busy||Boolean(receipt)} onChange={next=>{setWords(next);setPrepared(null);}}/>
   {canManage&&activated&&!receipt&&!prepared&&<RevampButton disabled={busy||JSON.stringify(words)===JSON.stringify(original)} onClick={()=>void review("manage")}>Review permission changes</RevampButton>}
   {mine&&!mine.accepted&&!canManage&&activated&&!receipt&&!prepared&&<section className={styles.panel}><h2>Accept reviewer invitation</h2><p>You were invited with {mine.permission==="edit"?"Edit":"View"} permission. Only this wallet can accept.</p><RevampButton disabled={busy} onClick={()=>void review("accept")}>Review acceptance</RevampButton></section>}
   {mine?.accepted&&<p>Your {mine.permission==="edit"?"Edit":"View"} permission is accepted.</p>}
   {currentSnapshot.capabilities.canViewSubmissions&&<Link href={`/revamp/campaign/${campaignTypeId}/review`}>View submissions and export →</Link>}
   {currentSnapshot.capabilities.canEditCampaign&&<p><Link href={`/revamp/campaign/${campaignTypeId}/edit`}>Edit campaign →</Link></p>}
  </>}
  {currentSnapshot&&prepared&&prepared.actorLockHash===actor&&!receipt&&<section className={styles.panel} aria-label="Reviewer transaction review"><h2>{prepared.operation==="accept"?"Review invitation acceptance":"Review permission changes"}</h2><p>Additional storage: {ccc.fixedPointToString(BigInt(prepared.addedStorageShannons))} tCKB<br/>Network fee: {ccc.fixedPointToString(BigInt(prepared.feeShannons))} tCKB</p><p>Campaign rewards, submissions and existing funding remain unchanged.</p><RevampButton disabled={busy} onClick={()=>void submit()}>Confirm &amp; sign</RevampButton><RevampButton variant="secondary" disabled={busy} onClick={()=>setPrepared(null)}>Back</RevampButton></section>}
  {currentSnapshot&&receipt&&receipt.actorLockHash===actor&&<section className={styles.panel}><p>Transaction <code>{receipt.transactionHash}</code></p><p>{receipt.phase==="signed"?"Your signature is saved and has not been submitted.":"Submission was attempted. Check confirmation before another change."}</p>{receipt.phase==="signed"&&<RevampButton disabled={busy} onClick={()=>void submit()}>Submit saved signature</RevampButton>}<RevampButton disabled={busy} variant="secondary" onClick={()=>void confirm()}>Check confirmation</RevampButton><RevampButton variant="secondary" onClick={exportReceipt}>Save transaction receipt</RevampButton></section>}
 </main></RevampSiteShell>;
}
