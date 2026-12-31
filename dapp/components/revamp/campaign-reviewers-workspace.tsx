"use client";
import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import {useCampaignMutationBlock} from "@/lib/revamp/use-campaign-mutation";
import {hasFixedCampaignSettings} from "@/lib/revamp/campaign-mutation";
import {useEffect,useRef,useState}from"react";
import Link from"next/link";
import {ccc}from"@ckb-ccc/connector-react";
import {readCreationAuthorization,type CreationAuthorizationSnapshot}from"@/lib/revamp/creation-authorization";
import {assertRewardQaScope}from"@/lib/revamp/reward-qa-scope";
import {reviewerDraft,acceptCampaignReviewer,decodeCampaignReviewers,REVIEWER_QA_PROTOCOL}from"@/lib/revamp/reviewer-access";
import {reviewerPermissionsEnabled}from"@/lib/revamp/reviewer-access-code";
import {prepareCampaignReviewers,campaignReviewerAction,type CampaignReviewerPrepared,type CampaignReviewerReceipt}from"@/lib/revamp/campaign-reviewer-actions";
import {CampaignReviewersEditor}from"./campaign-reviewers-editor";
import {SigningProgress} from "./signing-progress";
import {RevampSiteShell}from"./site-shell";
import {RevampButton,RevampTag}from"./ui";
import styles from"./reward-qa-workspace.module.css";
const message=(e:unknown)=>e instanceof Error?e.message:"Unable to load current reviewer permissions.";
type Activity = "prepare" | "submit" | "check";
export function CampaignReviewersWorkspace({campaignTypeId}:{campaignTypeId:string}){
 const signer=ccc.useSigner(),{open}=ccc.useCcc();const [snapshot,setSnapshot]=useState<CreationAuthorizationSnapshot|null>(null),[words,setWords]=useState<string[]>([]),[prepared,setPrepared]=useState<CampaignReviewerPrepared|null>(null),[receipt,setReceipt]=useState<CampaignReviewerReceipt|null>(null),[error,setError]=useState<string|null>(null),[notice,setNotice]=useState(""),[activity,setActivity]=useState<Activity|null>(null),[attempt,setAttempt]=useState(0);
 const busy=activity!==null;
 const [walletRequested, setWalletRequested] = useState(false);
 const [confirmed, setConfirmed] = useState<CampaignReviewerReceipt | null>(null);
 const state=useRef({signer,campaignTypeId,version:0});if(state.current.signer!==signer||state.current.campaignTypeId!==campaignTypeId)state.current={signer,campaignTypeId,version:state.current.version+1};const mounted=useRef(true),running=useRef(false);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;state.current.version++;};},[]);
 const reviewPanel=useRef<HTMLElement>(null),receiptPanel=useRef<HTMLElement>(null);
 const previewButton=useRef<HTMLButtonElement>(null),returnToPreview=useRef(false);
 useEffect(()=>{setNotice("");setConfirmed(null);},[signer,campaignTypeId]);
 useEffect(()=>{
  if(receipt?.transactionHash) receiptPanel.current?.focus();
  else if(prepared) reviewPanel.current?.focus();
  else if(returnToPreview.current) previewButton.current?.focus();
  returnToPreview.current=false;
 },[prepared,receipt?.transactionHash]);
 const currentSnapshot=snapshot&&snapshot.signer===signer&&snapshot.campaignTypeId===campaignTypeId?snapshot:null;
 const original=currentSnapshot?.campaignData?.staff_lock_hash_vec.map(v=>ccc.hexFrom(v))??[];
 const fixedSettings=hasFixedCampaignSettings(campaignTypeId,currentSnapshot?.protocolCell?.cellOutput?.type?.hash());
 const activated=reviewerPermissionsEnabled(),canManage=Boolean(!fixedSettings&&currentSnapshot?.capabilities.canManageStaff),actor=currentSnapshot?.lockHash;
 const policy=currentSnapshot?decodeCampaignReviewers(original,REVIEWER_QA_PROTOCOL):null,mine=policy?.version===2?policy.reviewers.find(r=>r.lock===actor):undefined;
 const pendingInvitation=activated&&!canManage&&mine&&!mine.accepted;
 const mutationBlock=useCampaignMutationBlock(currentSnapshot,pendingInvitation?"accept":"mutate");
 const heading=canManage?"Manage reviewers":pendingInvitation?"Reviewer invitation":"Campaign reviewers";
 useEffect(()=>{let cancelled=false;setSnapshot(null);setPrepared(null);setReceipt(null);setError(null);if(!signer)return;const captured=state.current;const guard=()=>!cancelled&&mounted.current&&state.current===captured;
  void readCreationAuthorization(signer,campaignTypeId,guard).then(value=>{if(!guard())return;assertRewardQaScope(value);if(!value.campaignData)throw Error("Campaign not found.");decodeCampaignReviewers(value.campaignData.staff_lock_hash_vec.map(v=>ccc.hexFrom(v)),REVIEWER_QA_PROTOCOL);setSnapshot(value);setWords(value.campaignData.staff_lock_hash_vec.map(v=>ccc.hexFrom(v)));setReceipt(campaignReviewerAction.read(campaignTypeId,value.lockHash as ccc.Hex));}).catch(e=>{if(guard())setError(message(e));});return()=>{cancelled=true;};
 },[signer,campaignTypeId,attempt]);
 async function run(action:Activity,work:(guard:()=>boolean)=>Promise<void>){
  if(running.current)return;
  running.current=true;
  setWalletRequested(false);
  setConfirmed(null);
  setActivity(action);
  setError(null);
  setNotice("");
  const captured=state.current,guard=()=>mounted.current&&state.current===captured;
  try{await work(guard);}
  catch(e){if(guard())setError(message(e));}
  finally{
   running.current=false;
   if(mounted.current)setActivity(null);
   if(guard()&&actor){
    try{
     const saved=campaignReviewerAction.read(campaignTypeId,actor as ccc.Hex);
     setReceipt(saved);
     if(saved)setPrepared(null);
    }catch(e){setError(message(e));}
   }
  }
 }
 const review=(operation:"manage"|"accept")=>run("prepare",async guard=>{
  if(!signer || !actor || !currentSnapshot?.campaignCell)return;
  const displayed=currentSnapshot.campaignCell.outPoint;
  const next=operation==="accept"?acceptCampaignReviewer(original,actor):words;
  const value=await prepareCampaignReviewers(signer,campaignTypeId,next,operation,guard);
  if(!guard())return;
  // The form contains a complete list. A stale list could silently undo another manager's change.
  const input=value.campaign.outPoint;
  if(value.actorLockHash!==actor || input.txHash!==displayed.txHash || input.index!==displayed.index.toString()){
    throw Error("The wallet or campaign changed. Refresh permissions and review the current list before signing.");
  }
  setPrepared(value);
 });
 const submit=()=>run("submit",async guard=>{
  if(!signer||!actor)return;
  let saved=campaignReviewerAction.read(campaignTypeId,actor as ccc.Hex);
  // A different tab can save a signature while this tab still shows a preview.
  if(saved?.transactionHash!==receipt?.transactionHash || saved?.transactionHex!==receipt?.transactionHex){
   throw Error("The saved transaction changed. Review the current receipt before continuing.");
  }
  if(!saved){
   if(!prepared||prepared.operation==="manage"&&JSON.stringify(prepared.nextWords)!==JSON.stringify(words))throw Error("Review the current permission changes first.");
   saved=await campaignReviewerAction.sign(signer,prepared,guard,localStorage,()=>{
    if(guard())setWalletRequested(true);
   });
   if(!guard())return;
   setReceipt(saved);
   setPrepared(null);
  }
  if(saved.phase!=="signed")return;
  const submitted=await campaignReviewerAction.broadcast(signer,campaignTypeId,actor as ccc.Hex,guard);
  if(guard()){
   setReceipt(submitted);
   setNotice("Transaction submitted. Check confirmation without signing again.");
  }
 });
 const confirm=()=>run("check",async guard=>{
  if(!signer||!receipt)return;
  const result=await campaignReviewerAction.confirmation(signer.client,receipt,guard);
  if(!guard())return;
  if(result.status==="confirmed"){
   await campaignReviewerAction.archiveConfirmed(signer.client,receipt,guard);
   if(!guard())return;
   setReceipt(null);
   setPrepared(null);
   setConfirmed(receipt);
   setNotice(receipt.operation==="accept"?"Invitation acceptance confirmed.":"Reviewer permissions confirmed.");
   setAttempt(n=>n+1);
  }else if(result.status==="rejected"){
   setError("The transaction was rejected. Keep the saved receipt for recovery.");
  }else if(result.status==="unknown"){
   setNotice(receipt.phase==="signed"
     ?"The signature is saved on this device. No submission is recorded. You can submit the saved signature without signing again."
     :"The transaction could not be verified yet. Keep the receipt and check again without signing.");
  }else setNotice(`Confirmation pending · ${result.confirmations}/6. Check again without signing.`);
 });
 const alert=error&&<p role="alert" className={styles.error}>{error}</p>;
 function exportReceipt(){if(!receipt)return;const url=URL.createObjectURL(new Blob([JSON.stringify(receipt,null,2)],{type:"application/json"})),a=document.createElement("a");a.href=url;a.download="campaign-reviewer-receipt.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 const transaction = receipt ?? prepared ?? confirmed;
 const progressTitle = (transaction?.operation === "accept" || pendingInvitation) ? "Invitation acceptance" : "Reviewer permissions";
 return <RevampSiteShell><main id="revamp-main" className={styles.main} data-reviewers>
  {currentSnapshot && (!transaction || actor===transaction.actorLockHash) && (
   confirmed ? <SigningProgress title={progressTitle} stage="confirmed" txHash={confirmed.transactionHash} onClose={()=>setConfirmed(null)}/> :
   receipt ? <SigningProgress title={progressTitle} txHash={receipt.transactionHash}
     stage={activity==="submit" || receipt.phase==="signed" ? "submitting" : "confirming"}
     paused={!busy && !!receipt}
     detail={activity==="check" ? "Checking the saved transaction…"
       : activity==="submit" ? undefined : error ? "Check the saved receipt before continuing."
       : receipt.phase==="signed" ? "Signature saved. Submit it without signing again." : "Check confirmation below. No new signature needed."}/> :
   activity==="submit" || activity==="prepare" ? <SigningProgress title={progressTitle}
     stage={walletRequested ? "wallet" : "preparing"}/> : null
  )}
  <Link className={styles.back} href={`/revamp/campaign/${campaignTypeId}`}>← Campaign</Link><RevampTag tone="green">Independent Testnet QA</RevampTag><div className={styles.heading}><div><h1>{heading}</h1>{currentSnapshot?.campaignData&&<p>{currentSnapshot.campaignData.metadata.title}</p>}</div><RevampButton variant="secondary" disabled={busy} onClick={()=>setAttempt(n=>n+1)}>Refresh permissions</RevampButton></div>
  {!signer&&<RevampButton onClick={()=>open()}>Connect wallet</RevampButton>}{signer&&!currentSnapshot&&!error&&<p><LoadingSkeleton label="Loading current campaign permissions…" lines={3}/></p>}{!prepared&&!receipt&&alert}{notice&&!receipt&&<p role="status">{notice}</p>}
  {currentSnapshot&&<>
   {mutationBlock&&<p role="status">{mutationBlock}</p>}
   {!activated&&<p>Permission updates are not available in this environment yet.</p>}
   <CampaignReviewersEditor snapshot={currentSnapshot}
    changeLabel={receipt ? receipt.phase==="signed" ? "Signature saved" : "Unconfirmed" : "Draft"} key={actor+":"+currentSnapshot.campaignCell?.outPoint.txHash} client={currentSnapshot.client} words={words} original={original} disabled={!activated||!!mutationBlock||!canManage||busy||Boolean(receipt)||Boolean(prepared)} onChange={next=>{setWords(next);setNotice("");setError(null);setPrepared(null);}}/>
   {activity==="prepare"&&!prepared&&!receipt&&<p role="status">Preparing the Testnet transaction for review… No signature requested yet.</p>}
   {!mutationBlock&&canManage&&activated&&!receipt&&!prepared&&<div className={styles.actions}>
    <RevampButton ref={previewButton} disabled={busy||JSON.stringify(words)===JSON.stringify(original)} onClick={()=>void review("manage")}>Review permission changes</RevampButton>
   </div>}
   {!mutationBlock&&pendingInvitation&&!receipt&&!prepared&&<section className={styles.panel} aria-label="Accept reviewer invitation">
    <h2>Accept reviewer invitation</h2>
    <p>Only this wallet can accept the <strong>{mine.permission==="edit"?"Edit":"View"}</strong> invitation.</p>
    <p>{mine.permission==="edit" ? fixedSettings
      ? "After both reviewers accept and the organizer initializes the QA pool, you can conclude this campaign without winners."
      : "After confirmation, you can review submissions, edit this campaign and manage rewards. Only the owner and platform admins can manage reviewers."
      : "After confirmation, you can view this campaign, its quests and submissions, and export submissions. You cannot edit or approve."}</p>
    <div className={styles.actions}><RevampButton ref={previewButton} disabled={busy} onClick={()=>void review("accept")}>Review acceptance</RevampButton></div></section>}
   {mine?.accepted&&<p>Your {mine.permission==="edit"?"Edit":"View"} permission is accepted.</p>}
   {(currentSnapshot.capabilities.canViewSubmissions||currentSnapshot.capabilities.canEditCampaign)&&<div className={styles.actions}>
   {currentSnapshot.capabilities.canViewSubmissions&&<Link href={`/revamp/campaign/${campaignTypeId}/review`}>View submissions and export →</Link>}
   {!fixedSettings&&!mutationBlock&&currentSnapshot.capabilities.canEditCampaign&&<p><Link href={`/revamp/campaign/${campaignTypeId}/edit`}>Edit campaign →</Link></p>}
   </div>}
  </>}
  {currentSnapshot&&prepared&&prepared.actorLockHash===actor&&!receipt&&<section className={styles.panel} ref={reviewPanel} tabIndex={-1} aria-label="Reviewer transaction review">
    <h2>{prepared.operation==="accept"?"Review invitation acceptance":"Review permission changes"}</h2>
    <p>{currentSnapshot.campaignData?.metadata.title} · CKB Testnet</p>
    {prepared.operation==="manage" && <ul aria-label="Permission changes">
      {reviewerDraft(prepared.nextWords).map(row=>{
        const old=reviewerDraft(original).find(prior=>prior.lock===row.lock);
        if(old && old.permission===row.permission && old.accepted===row.accepted && policy?.version===2)return null;
        const change=old && policy?.version===2;
        return <li key={row.lock}>
          {change?"Change permission":"Invite reviewer"} · <strong>{change && `${old.permission==="edit"?"Edit":"View"} → `}{row.permission==="edit"?"Edit":"View"}</strong> · Acceptance required
          <br/><code>{row.lock}</code>
          {change && old.accepted && <p>Once confirmed, reviewer access pauses until they accept the new permission.</p>}
        </li>;
      })}
      {reviewerDraft(original).filter(row=>!reviewerDraft(prepared.nextWords).some(next=>next.lock===row.lock)).map(row=>
        <li key={row.lock}>Remove reviewer<br/><code>{row.lock}</code></li>)}
    </ul>}
    {prepared.operation==="accept" && mine && <p>Accept {mine.permission==="edit"?"Edit":"View"} permission for <code>{mine.lock}</code>.</p>}
    <p>Additional storage: {ccc.fixedPointToString(BigInt(prepared.addedStorageShannons))} tCKB<br/>Network fee: {ccc.fixedPointToString(BigInt(prepared.feeShannons))} tCKB</p>
    <p>Campaign rewards, submissions and existing funding remain unchanged.</p>
    {alert}
    <div className={styles.actions}>
      <RevampButton loading={busy} disabled={busy||!!mutationBlock} onClick={()=>void submit()}>Confirm &amp; sign</RevampButton>
      <RevampButton variant="secondary" disabled={busy} onClick={()=>{returnToPreview.current=true;setError(null);setPrepared(null);}}>Back</RevampButton>
    </div>
  </section>}
  {currentSnapshot&&receipt&&receipt.actorLockHash===actor&&(
    <section ref={receiptPanel} tabIndex={-1} className={styles.panel} aria-label="Reviewer transaction receipt">
      <h2>{receipt.operation==="accept" ? "Invitation acceptance" : "Reviewer permissions"}</h2>
      <p>Transaction <code>{receipt.transactionHash}</code></p>
      {alert}
      <p role="status">{activity==="submit"
        ? "Signature saved. Submitting to CKB Testnet… Keep this page open. No new signature is needed."
        : activity==="check"
        ? "Checking this transaction on CKB Testnet…"
        : notice || (receipt.phase==="signed"
          ? "Your signature is saved. No submission is recorded. Use the saved signature without signing again."
          : "Check the transaction status before making another change. No new signature is needed.")}</p>
      <div className={styles.actions}>
        {receipt.phase==="signed"&&<RevampButton disabled={busy||!!mutationBlock} loading={activity==="submit"} onClick={()=>void submit()}>Submit saved signature</RevampButton>}
        <RevampButton disabled={busy} loading={activity==="check"} variant="secondary" onClick={()=>void confirm()}>Check confirmation</RevampButton>
        <RevampButton variant="secondary" onClick={exportReceipt}>Save transaction receipt</RevampButton>
        {receipt.phase==="broadcast-attempted"&&<a href={`https://pudge.explorer.nervos.org/transaction/${receipt.transactionHash}`} target="_blank" rel="noopener noreferrer">View transaction</a>}
      </div>
    </section>
  )}
 </main></RevampSiteShell>;
}
