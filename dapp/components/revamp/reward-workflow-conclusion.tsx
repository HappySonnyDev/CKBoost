"use client";
import { useRewardSigning } from "./use-reward-signing";
import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import {ReviewerPoolPendingError} from "@/lib/revamp/campaign-mutation";
import {REVIEW_SCAN_TIMEOUT_MS, withReviewDeadline} from "@/lib/revamp/review-request";
import {useCallback,useEffect,useRef,useState} from "react";
import Link from "next/link";
import {ccc} from "@ckb-ccc/connector-react";
import reviewerTest from "@/config/reward-workflow-reviewer-test.json";
import {readWorkflowConclusion,prepareWorkflowConclusion,describeWorkflowConclusion,readWorkflowConclusionReceipt,signWorkflowConclusion,broadcastWorkflowConclusion,checkWorkflowConclusion,type WorkflowConclusionPrepared,type WorkflowConclusionReceipt,type WorkflowNativeWinner} from "@/lib/revamp/reward-workflow-conclusion";
import {parseWorkflowCkbAmount} from "@/lib/revamp/reward-workflow-funding";
import {RevampSiteShell} from "./site-shell";
import {RevampButton,RevampInput,RevampSelect,RevampTag} from "./ui";
import styles from "./reward-qa-workspace.module.css";

type Loaded=Awaited<ReturnType<typeof readWorkflowConclusion>>;
type Draft={key:number;quest:string;user:ccc.Hex|"";rank:string;amount:string};
const message=(e:unknown)=>e instanceof Error?e.message:"The reward results could not be published.";
const amount=(value:string|bigint)=>ccc.fixedPointToString(BigInt(value));
export function RewardWorkflowConclusion({campaignTypeId}:{campaignTypeId:string}){
  const signer=ccc.useSigner(),{client,open}=ccc.useCcc();
  const [attempt,setAttempt]=useState(0),[loaded,setLoaded]=useState<{scope:object;data:Loaded}|null>(null),[drafts,setDrafts]=useState<Draft[]>([]),[selectedMode,setMode]=useState<"winners"|"no-winners">("winners"),[acknowledged,setAcknowledged]=useState(false);
  const reviewerCase=campaignTypeId.toLowerCase()===reviewerTest.campaignTypeId;
  const mode=reviewerCase?"no-winners":selectedMode;
  const [prepared,setPrepared]=useState<WorkflowConclusionPrepared|null>(null),[receipt,setReceipt]=useState<WorkflowConclusionReceipt|null>(null),[busy,setBusy]=useState(false),[loading,setLoading]=useState(false),[error,setError]=useState<string|null>(null),[progress,setProgress]=useState(""),[confirmed,setConfirmed]=useState(false);
  const mounted=useRef(true),running=useRef(false),counter=useRef(0),active=useRef({signer,client,campaignTypeId,attempt});
  if(active.current.signer!==signer||active.current.client!==client||active.current.campaignTypeId!==campaignTypeId||active.current.attempt!==attempt)active.current={signer,client,campaignTypeId,attempt};
  const scope=active.current,view=loaded?.scope===scope?loaded.data:null,allowed=Boolean(view?.canPublish&&signer);
  const signing = useRewardSigning(scope);
  const current=useCallback(()=>mounted.current&&active.current===scope,[scope]);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  useEffect(() => signer?.onReplaced?.(() => {
    // A wallet switch need not change the connector's signer or client.
    active.current = {...active.current};
    setAttempt(value => value + 1);
  }), [signer, attempt]);
  function blank(data:Loaded):Draft{
    const q=data.snapshot.campaignData?.quests.find(q=>data.state.quotas.some(value=>value.quest===Number(q.quest_id))),user=data.candidates.find(c=>c.quests.includes(Number(q?.quest_id)));
    return {key:++counter.current,quest:q?String(q.quest_id):"",user:user?.user??"",rank:"1",amount:"1"};
  }
  useEffect(()=>{
    setLoaded(null);setPrepared(null);setReceipt(null);setDrafts([]);setMode("winners");setAcknowledged(false);setError(null);setProgress("");setConfirmed(false);setLoading(Boolean(signer));
    let stopped=false;const guard=()=>!stopped&&current();
    async function load(){
      try{
        if(!signer)return;
        const data = await withReviewDeadline(async activeRead => {
          const wallet = await signer.getRecommendedAddressObj();
          if (!activeRead()) return;
          setReceipt(readWorkflowConclusionReceipt(campaignTypeId,wallet.script.hash()));
          return readWorkflowConclusion(signer,campaignTypeId,activeRead);
        }, REVIEW_SCAN_TIMEOUT_MS, "Loading reward results timed out. Refresh reward results.", guard);
        if (guard() && data) {setLoaded({scope,data});setDrafts([blank(data)]);}
      }catch(e){
        if(guard()){
          if(e instanceof ReviewerPoolPendingError)setProgress(e.message);
          else setError(message(e));
        }
      }finally{if(guard())setLoading(false);}
    }
    void load();return()=>{stopped=true;};
  },[scope,signer,campaignTypeId,current]);
  function changeDraft(key:number,patch:Partial<Draft>){setPrepared(null);setAcknowledged(false);setDrafts(values=>values.map(value=>value.key===key?{...value,...patch}:value));}
  function selection():WorkflowNativeWinner[]{return mode==="no-winners"?[]:drafts.map(d=>{if(!d.user)throw Error("Choose an eligible accepted contributor for every winner row.");return {quest:Number(d.quest),user:d.user,rank:Number(d.rank),amountShannons:(d.amount==="0"?0n:parseWorkflowCkbAmount(d.amount)).toString()};});}
  async function review(){
    if(!signer||!allowed||running.current)return;running.current=true;setBusy(true);signing.show("preparing");setPrepared(null);setAcknowledged(false);setError(null);setProgress("Preparing the unsigned result publication…");
    try{
      const saved=readWorkflowConclusionReceipt(campaignTypeId,view!.snapshot.lockHash as ccc.Hex);if(saved){setReceipt(saved);throw Error("A result transaction is already saved. Check the restored receipt first.");}
      const value = await withReviewDeadline(
        guard => prepareWorkflowConclusion(signer,campaignTypeId,mode,selection(),guard),
        REVIEW_SCAN_TIMEOUT_MS, "Preparing reward results timed out. Review your selection again.", current
      );
      if(current()){setPrepared(value);setProgress(reviewerCase?"Review the network fee and confirm that there are no winners.":"Review the locked recipients, bonuses and storage cost before publishing.");}
    }catch(e){if(current()){setError(message(e));setProgress("");}}finally{running.current=false;if(mounted.current)setBusy(false);}
  }
  async function publish(){
    if(!signer||!allowed||running.current)return;running.current=true;setBusy(true);signing.show("preparing");setError(null);
    try{
      let saved=readWorkflowConclusionReceipt(campaignTypeId,view!.snapshot.lockHash as ccc.Hex);
      if(saved&&(!receipt||saved.transactionHash!==receipt.transactionHash)){setReceipt(saved);setPrepared(null);throw Error("A saved result transaction appeared after this preview. Review its restored receipt first.");}
      if(!saved){
        if(!prepared||!acknowledged||prepared.mode!==mode||JSON.stringify(selection())!==JSON.stringify(prepared.winners))throw Error("Review and confirm the current winner selection before publishing.");
        setProgress("Confirm publishing and concluding this QA reward pool in your wallet…");saved=await signWorkflowConclusion(signer,prepared,current,undefined,signing.wallet);if(current())setReceipt(saved);
      }
      if (!current()) return;
      if(saved.phase==="signed"){setProgress("Verifying and submitting the signed results…");signing.show("submitting");saved=await broadcastWorkflowConclusion(signer,campaignTypeId,saved.actorLockHash,current);}
      if(current()){setReceipt(saved);setPrepared(null);setProgress("Results submitted. Check confirmation to load the published result state.");}
    }catch(e){if(current()){setError(message(e));setProgress("");try{setReceipt(readWorkflowConclusionReceipt(campaignTypeId,view!.snapshot.lockHash as ccc.Hex));}catch{/* Keep the primary recovery error. */}}}
    finally{running.current=false;if(mounted.current)setBusy(false);}
  }
  async function checkConfirmation(){
    if(!receipt||running.current)return;running.current=true;setBusy(true);signing.show("preparing");setError(null);
    try{
      signing.show("confirming");
      const result = await withReviewDeadline(
        guard => checkWorkflowConclusion(client,receipt,guard),
        REVIEW_SCAN_TIMEOUT_MS, "Checking results timed out. Your receipt is saved. Check confirmation again.", current
      );
      if (!current()) return;
      const success=reviewerCase?"Results confirmed. No winners or rewards were recorded.":receipt.mode==="no-winners"?
        "The QA reward pool is concluded without winners. Unused rewards remain in the pool.":"Results confirmed. The QA reward pool is concluded and winner bonuses are reserved.";
      setConfirmed(result.status==="confirmed");setProgress(result.status==="confirmed"?success:result.status==="rejected"?"The transaction was rejected. Keep its public receipt for recovery.":result.status==="unknown"?"Confirmation is not yet available. Keep the receipt and check again.":`Pending · ${result.confirmations}/6 confirmations.`);
      if (result.status === "confirmed" && signer) {
        const data = await withReviewDeadline(
          guard => readWorkflowConclusion(signer,campaignTypeId,guard),
          REVIEW_SCAN_TIMEOUT_MS, "Results confirmed. Refresh to reload the winners.", current
        );
        if(current())setLoaded({scope,data});
      }
    }catch(e){if(current())setError(message(e));}finally{running.current=false;if(mounted.current)setBusy(false);}
  }
  function exportReceipt(){if(!receipt)return;const url=URL.createObjectURL(new Blob([JSON.stringify(receipt,null,2)],{type:"application/json"})),a=document.createElement("a");a.href=url;a.download="qa-reward-results.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  const preview=receipt??prepared;
  let summaries:ReturnType<typeof describeWorkflowConclusion>=[],previewError:string|null=null;
  try{if(preview)summaries=describeWorkflowConclusion(preview);}catch(e){previewError=message(e);}
  const heading=view?.state.concluded?"Published reward results"
    :!reviewerCase&&allowed&&!receipt?"Publish reward results":"Reward results";
  const quests=view?.snapshot.campaignData?.quests.filter(q=>view.state.quotas.some(value=>value.quest===Number(q.quest_id))).map(q=>({value:String(q.quest_id),label:q.metadata.title}))??[];
  return <RevampSiteShell><main id="revamp-main" className={styles.main}>
    {signing.progress("Publish reward results", busy, receipt, confirmed, error)}
    <Link className={styles.back} href={`/revamp/rewards/qa/${campaignTypeId}`}>← QA campaign workspace</Link><RevampTag tone="teal">Independent Testnet QA</RevampTag>
    <div className={styles.heading}>
      <div>
        <h1>{heading}</h1>
        <p>{view?.snapshot.campaignData?.metadata.title??"Check this campaign’s reward results."}</p>
        {view?.state.concluded&&<p>These results are read only.</p>}
      </div>
      <RevampButton variant="secondary" disabled={busy||loading} onClick={()=>setAttempt(n=>n+1)}>Refresh reward results</RevampButton>
    </div>
    {!signer&&<section className={styles.panel}><h2>Connect your Testnet wallet</h2><p>Connect an authorized wallet to publish results. View reviewers can inspect current results.</p><RevampButton onClick={()=>open()}>Connect wallet</RevampButton></section>}
    {loading&&<p><LoadingSkeleton label="Loading the confirmed pool, accepted submissions and winner profiles…" lines={3}/></p>}
    {(error||previewError)&&<p role="alert" className={styles.error}>{error??previewError}</p>}
    {view&&<><div className={styles.grid}><div className={styles.stat}><span>Reward pool</span><strong>{view.state.concluded?"Concluded":"Open"}</strong></div><div className={styles.stat}><span>Native reward balance</span><strong>{amount(view.nativeTotal)} tCKB</strong></div><div className={styles.stat}><span>Protected storage</span><strong>{amount(view.storage)} tCKB</strong></div></div>
      {view.state.concluded&&reviewerCase&&<section className={styles.panel}><h2>Published results</h2><p>This QA reward pool was concluded without winners.</p></section>}
      {view.state.concluded&&!reviewerCase&&<section className={styles.panel}>
        <h2>{view.state.awards.length?"Published winners":"No winners"}</h2>
        <RevampButton asChild variant="secondary"><Link href={`/revamp/rewards/qa/${campaignTypeId}/claims`}>Check reward eligibility →</Link></RevampButton>
        <RevampButton asChild variant="secondary"><Link href={`/revamp/rewards/qa/${campaignTypeId}/refunds`}>View unused rewards →</Link></RevampButton>
        {view.state.awards.length?<ul className={styles.list}>{view.state.awards.map(w=><li key={`${w.quest}:${w.user}`}>
          <strong>Quest {w.quest} · {w.rank?`Place ${w.rank}`:"Bonus"}</strong>
          <p><code>{w.user}</code></p>
          {w.amounts[0]>0n&&<p>{amount(w.amounts[0])} tCKB · {w.claimed?"Claimed":"Unclaimed"}</p>}
          {w.mainnetCkb>0n&&<p>Organizer declaration · {amount(w.mainnetCkb)} CKB on Mainnet. Payment is separate and not verified by CKBoost.</p>}
        </li>)}</ul>:<p>This QA reward pool was concluded without winners.</p>}
      </section>}
      {!view.canPublish&&!view.state.concluded&&<p>Your current permission is read only. {reviewerCase?"Only the accepted Edit reviewer can close this campaign without winners.":"An authorized organizer, administrator or accepted Edit reviewer can publish results."}</p>}
    </>}
    {allowed&&!receipt&&reviewerCase&&<section className={styles.panel}>
      <h2>Conclude without winners</h2>
      <p>There are no approved submissions or reward balances. Publishing closes this pool and records the final result.</p>
      <RevampButton disabled={busy} onClick={review}>Review conclusion without winners</RevampButton>
    </section>}
    {allowed&&!receipt&&!reviewerCase&&<section className={styles.panel}><h2>Choose the final results</h2><p>Publishing closes this QA reward pool, stops new funding and locks its winner records. Selected bonuses are reserved from the existing quest balances.</p>
      <RevampSelect label="Conclusion mode" value={mode} onValueChange={value=>{setMode(value as typeof mode);setPrepared(null);setAcknowledged(false);}} disabled={busy} options={[{value:"winners",label:"Select winners"},{value:"no-winners",label:"Conclude without winners"}]}/>
      {mode==="winners"?<><div className={styles.list}>{drafts.map((d,i)=><div key={d.key}><h3>Winner {i+1}</h3><RevampSelect label={`Winner ${i+1} quest`} value={d.quest} options={quests} disabled={busy} onValueChange={value=>{const candidate=view!.candidates.find(c=>c.quests.includes(Number(value)));changeDraft(d.key,{quest:value,user:candidate?.user??""});}}/>
        <RevampSelect label={`Winner ${i+1} contributor`} value={d.user} placeholder="Choose an accepted contributor" options={view!.candidates.filter(c=>c.quests.includes(Number(d.quest))).map(c=>({value:c.user,label:c.name}))} disabled={busy} onValueChange={value=>changeDraft(d.key,{user:value as ccc.Hex})}/>
        <RevampSelect label={`Winner ${i+1} placement`} value={d.rank} options={[{value:"1",label:"1st place"},{value:"2",label:"2nd place"},{value:"3",label:"3rd place"},{value:"0",label:"Bonus only"}]} disabled={busy} onValueChange={value=>changeDraft(d.key,{rank:value})}/>
        <label className={styles.label}>Winner {i+1} bonus (tCKB)<RevampInput aria-label={`Winner ${i+1} bonus (tCKB)`} inputMode="decimal" value={d.amount} disabled={busy} onChange={e=>changeDraft(d.key,{amount:e.target.value})}/></label><RevampButton variant="secondary" disabled={busy} onClick={()=>{setPrepared(null);setAcknowledged(false);setDrafts(rows=>rows.filter(row=>row.key!==d.key));}}>Remove winner {i+1}</RevampButton>
      </div>)}</div><div className={styles.actions}><RevampButton variant="secondary" disabled={busy||drafts.length>=64} onClick={()=>{setPrepared(null);setAcknowledged(false);setDrafts(rows=>[...rows,blank(view!)]);}}>Add winner</RevampButton></div></>:<p>No winner bonuses will be reserved. Existing unused funds stay in the pool for the campaign owner to reclaim after conclusion.</p>}
      <div className={styles.actions}><RevampButton disabled={busy||(mode==="winners"&&(!drafts.length||drafts.some(d=>!d.user||!d.quest)))} onClick={review}>Review final results</RevampButton></div>
    </section>}
    {preview&&!previewError&&<section className={styles.panel}><h2>{receipt?"Saved result publication":"Review final reward results"}</h2>
      {summaries.length?<ul className={styles.list}>{summaries.map(w=><li key={`${w.quest}:${w.user}`}><strong>{w.questTitle} · {w.name} · {w.rank?`Place ${w.rank}`:"Bonus"}</strong><p>{amount(w.amountShannons)} tCKB{BigInt(w.mainnetCkbShannons??"0")>0n&&<> · {amount(w.mainnetCkbShannons)} CKB (Mainnet) paid separately by the organizer</>}</p><code>{w.address}</code></li>)}</ul>:<p>Conclude this QA reward pool without winners.</p>}
      <dl className={styles.details}><dt>Bonuses reserved</dt><dd>{amount(preview.reservedShannons)} tCKB</dd><dt>Unused pool rewards</dt><dd>{amount(preview.unusedShannons)} tCKB</dd><dt>Added result storage</dt><dd>{amount(preview.addedStorageShannons)} tCKB</dd><dt>Network fee</dt><dd>{amount(preview.feeShannons)} tCKB</dd><dt>New wallet cost</dt><dd>{amount(BigInt(preview.addedStorageShannons)+BigInt(preview.feeShannons))} tCKB</dd></dl>
      {!receipt&&allowed&&<><label className={styles.label}><span><input type="checkbox" checked={acknowledged} disabled={busy} onChange={e=>setAcknowledged(e.target.checked)}/> I confirm closing this QA reward pool and locking these final results.</span></label><RevampButton disabled={busy||!acknowledged} onClick={publish}>Sign &amp; publish results</RevampButton></>}
      {receipt&&<><p>Transaction <code>{receipt.transactionHash}</code></p><div className={styles.actions}>{receipt.phase==="signed"&&allowed&&<RevampButton disabled={busy} onClick={publish}>Submit saved results</RevampButton>}<RevampButton variant="secondary" disabled={busy} onClick={checkConfirmation}>Check results confirmation</RevampButton><a href={`https://testnet.explorer.nervos.org/transaction/${receipt.transactionHash}`} target="_blank" rel="noreferrer">View result transaction</a><RevampButton variant="secondary" disabled={busy} onClick={exportReceipt}>Export public result receipt</RevampButton></div></>}
    </section>}
    {!busy&&progress&&<p role="status" className={confirmed?styles.success:undefined}>{progress}</p>}
  </main></RevampSiteShell>;
}
