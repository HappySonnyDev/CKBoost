"use client";
import { SigningProgress, type SigningStage } from "./signing-progress";

import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import {useEffect,useRef,useState} from "react";
import Link from "next/link";
import {useRouter} from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import {ccc} from "@ckb-ccc/connector-react";
import mixedTest from "@/config/reward-workflow-mixed-test.json";
import reviewerTest from "@/config/reward-workflow-reviewer-test.json";
import {useCreationAuthorization} from "@/lib/revamp/creation-access";
import {creationUnixTime} from "@/lib/revamp/creation-content";
import {formatCampaignSchedule} from "@/lib/revamp/campaign-discovery";
import {assertRewardQaScope,REWARD_QA_PROTOCOL} from "@/lib/revamp/reward-qa-scope";
import {reviewRewardQaDeadline,submitRewardQaDeadline,type RewardQaDeadlineReview} from "@/lib/revamp/reward-qa-deadline";
import {checkRewardQaDeadlineReceipt,clearRewardQaDeadlineReceipt,readRewardQaDeadlineReceipt,type RewardQaDeadlineReceipt} from "@/lib/revamp/reward-qa-receipt";
import {RevampSiteShell} from "./site-shell";
import {RevampButton,RevampInput,RevampTag} from "./ui";
import {CreationTimeZoneSelect} from "./creation-schedule";
import {useRevampTheme} from "./theme";
import styles from "./reward-qa-workspace.module.css";

const message=(error:unknown)=>error instanceof Error?error.message:"The QA action could not be completed.";
const date=(seconds:string|number|bigint,zone:string)=>formatCampaignSchedule(Number(seconds)*1000,zone);
type Scope={signer:ReturnType<typeof ccc.useSigner>;client:ccc.Client;campaignTypeId?:string};
type ActionState={scope:Scope;stage?:SigningStage;review?:RewardQaDeadlineReview;receipt?:RewardQaDeadlineReceipt;progress?:string;error?:string;confirmed?:boolean};

/** Real QA data and original service flows. The offline design preview remains separate. */
export function RewardQaWorkspace({campaignTypeId}:{campaignTypeId?:string}) {
 const signer=ccc.useSigner(),{client,open}=ccc.useCcc(),router=useRouter();
 const [attempt,setAttempt]=useState(0),[id,setId]=useState(""),[newEnd,setNewEnd]=useState(""),[zone,setZone]=useState("Asia/Shanghai");
 const authorization=useCreationAuthorization(campaignTypeId,attempt),snapshot=authorization.snapshot;
 const [state,setState]=useState<ActionState|null>(null),[busy,setBusy]=useState(false);
 const active=useRef<Scope>({signer,client,campaignTypeId}),mounted=useRef(true),running=useRef(false);
 if(active.current.signer!==signer||active.current.client!==client||active.current.campaignTypeId!==campaignTypeId)active.current={signer,client,campaignTypeId};
 const scope=active.current,view=state?.scope===scope?state:null;
 const {portalContainer}=useRevampTheme();
 const matches=()=>mounted.current&&active.current===scope;
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useEffect(()=>{
  setNewEnd("");setState(previous=>previous?.scope===scope&&previous.confirmed?previous:null);
  if(!snapshot||!campaignTypeId)return;
  try{const receipt=readRewardQaDeadlineReceipt(snapshot.lockHash,campaignTypeId,localStorage);if(receipt)setState({scope,receipt,progress:"A deadline submission is saved. Check its confirmation before starting another update."});}
  catch(error){setState({scope,error:message(error)});}
 },[scope,snapshot,campaignTypeId]);
 let scopeError:string|undefined;
 try{if(snapshot)assertRewardQaScope(snapshot);}catch(error){scopeError=message(error);}
 const data=scopeError?undefined:snapshot?.campaignData,capabilities=scopeError?undefined:snapshot?.capabilities;
 const reviewerCase=campaignTypeId?.toLowerCase()===reviewerTest.campaignTypeId;
 const mixedCase=campaignTypeId?.toLowerCase()===mixedTest.campaignTypeId;
 const canExtend=Boolean(!reviewerCase&&!mixedCase&&data&&capabilities?.canEditCampaign&&ccc.numFrom(data.status)<5n);
 const roles=capabilities?.roles;
 const roleLabel=roles?.admin?"Platform admin":roles?.owner&&roles.organizer?"Campaign Organizer":
   reviewerCase&&roles?.reviewerPending?"Reviewer invitation pending":reviewerCase&&roles?.reviewerEdit?"Reviewer · Edit":
   reviewerCase&&roles?.reviewerView?"Reviewer · View":roles?.staff?"Assigned reviewer":"Contributor / read only";
 const explorer="https://testnet.explorer.nervos.org/transaction/";

 function review(){
  if(!snapshot||busy||running.current||view?.receipt)return;
  try{const value=reviewRewardQaDeadline(snapshot,String(creationUnixTime(newEnd,zone)));setState({scope,review:value});}
  catch(error){setState({scope,error:message(error)});}
 }
 async function submit(){
  const reviewed=view?.review;if(!signer||!reviewed||running.current)return;
  running.current=true;setBusy(true);setState({scope,review:reviewed,progress:"Checking current QA permissions…"});
  try{
   await submitRewardQaDeadline(signer,reviewed,matches,(phase,progress)=>{
    if(matches())setState({scope,review:reviewed,progress,stage:phase==="signing"?"wallet":phase==="broadcasting"?"submitting":"preparing"});
   });
   if(matches()){const receipt=readRewardQaDeadlineReceipt(reviewed.signerLockHash,reviewed.campaignTypeId,localStorage);if(!receipt)throw Error("The broadcast receipt is unavailable. Check the wallet transaction history.");setState({scope,receipt,progress:"Transaction submitted. Check confirmation to refresh the current deadline."});}
  }catch(error){
   if(matches()){
    let receipt:RewardQaDeadlineReceipt|null=null;try{receipt=readRewardQaDeadlineReceipt(reviewed.signerLockHash,reviewed.campaignTypeId,localStorage);}catch{/* Keep the storage error visible from the action. */}
    setState({scope,receipt:receipt??undefined,error:message(error),progress:receipt?"The submission result is not confirmed. Check this saved transaction; do not sign again.":undefined});
   }
  }finally{running.current=false;if(mounted.current)setBusy(false);}
 }
 async function check(){
  const receipt=view?.receipt;if(!receipt||running.current)return;
  running.current=true;setBusy(true);
  try{
   const result=await checkRewardQaDeadlineReceipt(client,receipt,matches);if(!matches())return;
   if(result.status==="confirmed"||result.status==="rejected"){
    clearRewardQaDeadlineReceipt(receipt,localStorage);
    setState({scope,confirmed:result.status==="confirmed",error:result.status==="rejected"?"The transaction was rejected. Refresh the current campaign before reviewing another update.":undefined,progress:result.status==="confirmed"?"Deadline update confirmed with at least six confirmations.":undefined});
    setAttempt(value=>value+1);setNewEnd("");
   }else setState({scope,receipt,progress:result.status==="unknown"?"The node has not confirmed this transaction. Keep the saved receipt and check again.":`Transaction pending · ${result.confirmations}/6 confirmations.`});
  }catch(error){if(matches())setState({scope,receipt,error:message(error)});}
  finally{running.current=false;if(mounted.current)setBusy(false);}
 }
 function openCampaign(){if(!/^0x[0-9a-f]{64}$/i.test(id.trim())){setState({scope,error:"Enter a complete campaign type ID (0x followed by 64 hex characters)."});return;}router.push(`/revamp/rewards/qa/${id.trim().toLowerCase()}`);}

 return <RevampSiteShell><main id="revamp-main" className={styles.main}>
  <Link className={styles.back} href={campaignTypeId?"/revamp/rewards/qa":"/revamp"}>{campaignTypeId?"← QA reward workspace":"← Campaigns"}</Link>
  <RevampTag tone="teal">Independent Testnet QA</RevampTag>
  <div className={styles.heading}><div><h1>{data?.metadata.title??"Reward workspace"}</h1><p>{campaignTypeId?"Manage the current QA campaign and review changes before signing.":"Open a QA campaign to edit settings, review submissions or extend its deadline."}</p></div><RevampButton variant="secondary" disabled={busy||authorization.loading} onClick={()=>setAttempt(value=>value+1)}>Refresh current data</RevampButton></div>
  {!signer&&<div className={styles.panel}><h2>Connect your Testnet wallet</h2><p>Your current on-chain role determines which campaign actions are available.</p><RevampButton onClick={()=>open()}>Connect wallet</RevampButton></div>}
  {authorization.loading&&<LoadingSkeleton label="Loading current QA campaign and permissions…" lines={3} />}
  {(authorization.error||scopeError||view?.error)&&<p className={styles.error} role="alert">{scopeError??authorization.error??view?.error}</p>}
  {snapshot&&!scopeError&&!campaignTypeId&&<>
   <section className={styles.panel}><h2>Open a campaign</h2><label className={styles.label}>Campaign type ID<RevampInput value={id} onChange={event=>setId(event.target.value)} placeholder="0x…"/></label><RevampButton onClick={openCampaign}>Open campaign</RevampButton><div className={styles.actions}>{capabilities?.canCreateCampaign&&<RevampButton asChild variant="secondary"><Link href="/revamp/campaigns/new">Create campaign</Link></RevampButton>}<RevampButton asChild variant="secondary"><Link href="/revamp/profile">My rewards &amp; claims</Link></RevampButton></div></section>
   {capabilities?.roles.admin&&<section className={styles.panel}><h2>New reward workflow</h2><p>Set up the separate QA contract for reviewer access, winner results and funded bonuses.</p><RevampButton asChild variant="secondary"><Link href="/revamp/rewards/qa/setup">Set up campaign rewards</Link></RevampButton><RevampButton asChild variant="secondary"><Link href="/revamp/rewards/qa/refund-test">Test unused reward refunds</Link></RevampButton></section>}
   <section className={styles.panel}><h2>Approved QA campaigns</h2>{snapshot.protocolData.campaigns_approved.length?<ul className={styles.list}>{snapshot.protocolData.campaigns_approved.map(value=>{const full=ccc.hexFrom(value);return <li key={full}><Link href={`/revamp/rewards/qa/${full}`}><code>{full}</code></Link></li>;})}</ul>:<p>No campaigns are approved in this QA protocol yet.</p>}</section>
  </>}
  {data&&capabilities&&<>
   <div className={styles.grid}><div className={styles.stat}><span>Quests</span><strong>{data.quests.length}</strong></div><div className={styles.stat}><span>Participants</span><strong>{ccc.numFrom(data.participants_count).toString()}</strong></div><div className={styles.stat}><span>Completed submissions</span><strong>{ccc.numFrom(data.total_completions).toString()}</strong></div></div>
   <section className={styles.panel}><h2>Campaign actions</h2><p>{roleLabel}</p><div className={styles.actions}>
    <RevampButton asChild variant="secondary"><Link href={`/revamp/campaign/${campaignTypeId}`}>View campaign</Link></RevampButton>
    {mixedCase ? <>
      {roles?.owner&&capabilities.canEditCampaign&&<>
        <RevampButton asChild variant="secondary"><Link href={`/revamp/rewards/qa/${campaignTypeId}/funding`}>Fund quest rewards</Link></RevampButton>
        <RevampButton asChild variant="secondary"><Link href={`/revamp/rewards/qa/${campaignTypeId}/tokens?asset=points`}>Fund bonus points</Link></RevampButton>
      </>}
      <RevampButton asChild variant="secondary"><Link href={`/revamp/rewards/qa/${campaignTypeId}/token-results?asset=points`}>Reward results</Link></RevampButton>
      <RevampButton asChild variant="secondary"><Link href={`/revamp/rewards/qa/${campaignTypeId}/token-claims?asset=points`}>Claim winner bonus</Link></RevampButton>
      {capabilities.canViewSubmissions&&<RevampButton asChild><Link href={`/revamp/campaign/${campaignTypeId}/review`}>{capabilities.canReviewSubmissions?"Review & export submissions":"View & export submissions"}</Link></RevampButton>}
    </> : reviewerCase ? <>
      {(capabilities.canManageStaff||roles?.reviewerView||roles?.reviewerPending)&&<RevampButton asChild variant="secondary"><Link href={`/revamp/campaign/${campaignTypeId}/reviewers`}>{roles?.reviewerPending?"View invitation":"Campaign permissions"}</Link></RevampButton>}
      <RevampButton asChild variant="secondary"><Link href={`/revamp/rewards/qa/${campaignTypeId}/results`}>Reward results</Link></RevampButton>
      {capabilities.canViewSubmissions&&<RevampButton asChild><Link href={`/revamp/campaign/${campaignTypeId}/review`}>{capabilities.canReviewSubmissions?"Review & export submissions":"View & export submissions"}</Link></RevampButton>}
    </> : <>
    <RevampButton asChild variant="secondary"><Link href={`/revamp/rewards/qa/${campaignTypeId}/reviewers`}>Reward reviewers</Link></RevampButton>
    <RevampButton asChild variant="secondary"><Link href={`/revamp/rewards/qa/${campaignTypeId}/funding`}>Fund quest rewards</Link></RevampButton>
    {capabilities.canEditCampaign&&<RevampButton asChild variant="secondary"><Link href={`/revamp/rewards/qa/${campaignTypeId}/tokens?asset=points`}>Fund bonus points</Link></RevampButton>}
    <RevampButton asChild variant="secondary"><Link href={`/revamp/rewards/qa/${campaignTypeId}/results`}>Reward results</Link></RevampButton>
    <RevampButton asChild variant="secondary"><Link href={`/revamp/rewards/qa/${campaignTypeId}/claims`}>Claim reward bonuses</Link></RevampButton>
    <RevampButton asChild variant="secondary"><Link href={`/revamp/rewards/qa/${campaignTypeId}/token-claims?asset=points`}>Claim bonus points</Link></RevampButton>
    <RevampButton asChild variant="secondary"><Link href={`/revamp/rewards/qa/${campaignTypeId}/refunds`}>Return unused rewards</Link></RevampButton>
    {capabilities.canEditCampaign&&<RevampButton asChild variant="secondary"><Link href={`/revamp/campaign/${campaignTypeId}/edit`}>Edit campaign &amp; reviewers</Link></RevampButton>}
    {capabilities.canReviewSubmissions&&<RevampButton asChild><Link href={`/revamp/campaign/${campaignTypeId}/review`}>Review &amp; export submissions</Link></RevampButton>}
    </>}
   </div></section>
   <section className={styles.panel}><h2>{reviewerCase||mixedCase?"Campaign deadline":"Extend deadline"}</h2><p>Current deadline: <strong>{date(ccc.numFrom(data.ending_time),zone)}</strong></p>
    {!reviewerCase&&!mixedCase&&<>
    <CreationTimeZoneSelect value={zone} disabled={busy||Boolean(view?.review)} onChange={next=>{setZone(next);setNewEnd("");}} dateValue={newEnd}/>
    {canExtend?<><label className={styles.label}>New deadline<RevampInput aria-label="New deadline" type="datetime-local" value={newEnd} onChange={event=>setNewEnd(event.target.value)} disabled={busy||Boolean(view?.receipt)}/></label><p>Quest deadlines that exactly match the current campaign deadline will move with it. Separate quest deadlines stay as configured.</p><RevampButton disabled={busy||Boolean(view?.receipt)||!newEnd} onClick={review}>Review deadline change</RevampButton></>:<p>{ccc.numFrom(data.status)>=5n?"This campaign is concluded. Its deadline cannot be reopened here.":"A current platform admin or the authorized campaign Organizer can extend this deadline. Assigned reviewers can review submissions."}</p>}
    </>}
    {!busy&&view?.progress&&<p role="status" className={view.confirmed?styles.success:undefined}>{view.progress}</p>}
    {view?.receipt&&<div className={styles.actions}><a href={`${explorer}${view.receipt.transactionHash}`} target="_blank" rel="noreferrer">View transaction</a><RevampButton loading={busy} variant="secondary" onClick={check}>Check confirmation</RevampButton></div>}
   </section>
  </>}
  <section className={styles.panel}><h2>QA scope</h2><p>Protocol <code>{REWARD_QA_PROTOCOL}</code></p>{mixedCase?
    <p>The organizer publishes tCKB and Points together after the campaign ends. Each winner collects their own allocation in one claim.</p>:reviewerCase?
    <p>This campaign uses its own reviewer permissions. Only the accepted Edit reviewer can close it without winners. There are no rewards to fund, claim or return.</p>:
    <p>Reward reviewer invitations use the separate QA reward pool. Campaign editing and submission review keep their current permissions. Native bonus funding, result publication and winner claims use the separate QA reward pool. Non-native reward integration remains separate.</p>}</section>
  {busy && view && <SigningProgress title="Extend campaign deadline" txHash={view.receipt?.transactionHash} stage={view.receipt ? "confirming" : view.stage ?? "preparing"}
    detail={view.receipt ? undefined : view.progress}/>}
  <Dialog.Root open={!busy && Boolean(view?.review)} onOpenChange={value=>{if(!value&&!busy)setState(null);}}><Dialog.Portal container={portalContainer??undefined}><Dialog.Overlay className={styles.overlay}/><Dialog.Content className={styles.modal} onEscapeKeyDown={event=>{if(busy)event.preventDefault();}} onInteractOutside={event=>{if(busy)event.preventDefault();}}>
   <Dialog.Title>Extend campaign deadline</Dialog.Title><Dialog.Description>This updates the current QA campaign. Your wallet will confirm the transaction.</Dialog.Description>
   {view?.review&&<><dl className={styles.details}><dt>Campaign</dt><dd>{view.review.title}</dd><dt>Current deadline</dt><dd>{date(view.review.oldEndSeconds,zone)}</dd><dt>New deadline</dt><dd>{date(view.review.newEndSeconds,zone)}</dd><dt>Time zone</dt><dd>{zone}</dd><dt>Linked quest deadlines</dt><dd>{view.review.followingQuestIds.length?view.review.followingQuestIds.map(id=>`Quest ${id}`).join(", "):"None"}</dd><dt>Maximum network fee</dt><dd>1 tCKB</dd></dl><p>Rewards, reviewer assignments and submission records remain as configured.</p><div className={styles.actions}><RevampButton variant="secondary" disabled={busy} onClick={()=>setState(null)}>Cancel</RevampButton><RevampButton loading={busy} onClick={submit}>Confirm &amp; sign</RevampButton></div>{view.progress&&<p role="status">{view.progress}</p>}</>}
  </Dialog.Content></Dialog.Portal></Dialog.Root>
 </main></RevampSiteShell>;
}
