"use client";
import {useEffect,useRef,useState} from "react";
import Link from "next/link";
import {ccc} from "@ckb-ccc/connector-react";
import {readWorkflowQaudtResults,prepareWorkflowQaudtResults,describeWorkflowQaudtResults,readWorkflowQaudtResultsReceipt,signWorkflowQaudtResults,broadcastWorkflowQaudtResults,checkWorkflowQaudtResults,type WorkflowQaudtResultsPrepared,type WorkflowQaudtResultsReceipt,type WorkflowTokenWinner} from "@/lib/revamp/reward-workflow-qaudt-results";
import {parseWorkflowCkbAmount} from "@/lib/revamp/reward-workflow-funding";
import {RevampSiteShell} from "./site-shell";
import {RevampButton,RevampInput,RevampSelect,RevampTag} from "./ui";
import styles from "./reward-qa-workspace.module.css";

type Loaded=Awaited<ReturnType<typeof readWorkflowQaudtResults>>;
type Draft={key:number;quest:string;user:ccc.Hex|"";rank:string;amount:string;external:string};
const message=(e:unknown)=>e instanceof Error?e.message:"The reward results could not be published.";
const amount=(value:string|bigint)=>ccc.fixedPointToString(BigInt(value));
export function RewardWorkflowQaudtResults({campaignTypeId}:{campaignTypeId:string}){
  const signer=ccc.useSigner(),{client,open}=ccc.useCcc();
  const [viewScope,setViewScope]=useState<object|null>(null);
  const [attempt,setAttempt]=useState(0),[loaded,setLoaded]=useState<{scope:object;data:Loaded}|null>(null),[drafts,setDrafts]=useState<Draft[]>([]),[mode,setMode]=useState<"winners"|"no-winners">("winners"),[acknowledged,setAcknowledged]=useState(false);
  const [prepared,setPrepared]=useState<WorkflowQaudtResultsPrepared|null>(null),[receipt,setReceipt]=useState<WorkflowQaudtResultsReceipt|null>(null),[busy,setBusy]=useState(false),[loading,setLoading]=useState(false),[error,setError]=useState<string|null>(null),[progress,setProgress]=useState(""),[confirmed,setConfirmed]=useState(false);
  const mounted=useRef(true),running=useRef(false),counter=useRef(0),active=useRef({signer,client,campaignTypeId,attempt});
  if(active.current.signer!==signer||active.current.client!==client||active.current.campaignTypeId!==campaignTypeId||active.current.attempt!==attempt)active.current={signer,client,campaignTypeId,attempt};
  const scope=active.current,current=()=>mounted.current&&active.current===scope,view=loaded?.scope===scope?loaded.data:null,allowed=Boolean(view?.canPublish&&signer);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  function blank(data:Loaded):Draft{
    const q=data.snapshot.campaignData?.quests.find(q=>data.state.quotas.some(value=>value.quest===Number(q.quest_id))),user=data.candidates.find(c=>c.quests.includes(Number(q?.quest_id)));
    return {key:++counter.current,quest:q?String(q.quest_id):"",user:user?.user??"",rank:"1",amount:"5",external:"0"};
  }
  useEffect(()=>{
    setViewScope(scope);setLoaded(null);setPrepared(null);setReceipt(null);setDrafts([]);setMode("winners");setAcknowledged(false);setError(null);setProgress("");setConfirmed(false);setLoading(Boolean(signer));
    let stopped=false;const guard=()=>!stopped&&current();
    async function load(){
      try{
        if(!signer)return;
        const wallet=await signer.getRecommendedAddressObj();if(!guard())return;
        const saved=readWorkflowQaudtResultsReceipt(campaignTypeId,wallet.script.hash());if(guard())setReceipt(saved);
        const data=await readWorkflowQaudtResults(signer,campaignTypeId,guard);if(guard()){setLoaded({scope,data});setDrafts([blank(data)]);}
      }catch(e){if(guard())setError(message(e));}finally{if(guard())setLoading(false);}
    }
    void load();return()=>{stopped=true;};
  },[scope,signer,campaignTypeId]);
  function changeDraft(key:number,patch:Partial<Draft>){setPrepared(null);setAcknowledged(false);setDrafts(values=>values.map(value=>value.key===key?{...value,...patch}:value));}
  function selection():WorkflowTokenWinner[]{return mode==="no-winners"?[]:drafts.map(d=>{if(!d.user)throw Error("Choose an eligible accepted contributor for every winner row.");return {quest:Number(d.quest),user:d.user,rank:Number(d.rank),amountUnits:d.amount,mainnetCkbShannons:(d.external==="0"?0n:parseWorkflowCkbAmount(d.external)).toString()};});}
  async function review(){
    if(!signer||!allowed||running.current)return;running.current=true;setBusy(true);setPrepared(null);setAcknowledged(false);setError(null);setProgress("Preparing the unsigned result publication…");
    try{
      const saved=readWorkflowQaudtResultsReceipt(campaignTypeId,view!.snapshot.lockHash as ccc.Hex);if(saved){setReceipt(saved);throw Error("A result transaction is already saved. Check the restored receipt first.");}
      const value=await prepareWorkflowQaudtResults(signer,campaignTypeId,mode,selection(),current);if(current()){setPrepared(value);setProgress("Review the locked recipients, bonuses and storage cost before publishing.");}
    }catch(e){if(current()){setError(message(e));setProgress("");}}finally{running.current=false;if(mounted.current)setBusy(false);}
  }
  async function publish(){
    if(!signer||!allowed||running.current)return;running.current=true;setBusy(true);setError(null);
    try{
      let saved=readWorkflowQaudtResultsReceipt(campaignTypeId,view!.snapshot.lockHash as ccc.Hex);
      if(saved&&(!receipt||saved.transactionHash!==receipt.transactionHash)){setReceipt(saved);setPrepared(null);throw Error("A saved result transaction appeared after this preview. Review its restored receipt first.");}
      if(!saved){
        if(!prepared||!acknowledged||prepared.mode!==mode||JSON.stringify(selection())!==JSON.stringify(prepared.winners))throw Error("Review and confirm the current winner selection before publishing.");
        setProgress("Confirm publishing and concluding this QA reward pool in your wallet…");saved=await signWorkflowQaudtResults(signer,prepared,current);if(current())setReceipt(saved);
      }
      if(saved.phase==="signed"){setProgress("Verifying and submitting the signed results…");saved=await broadcastWorkflowQaudtResults(signer,campaignTypeId,saved.actorLockHash,current);}
      if(current()){setReceipt(saved);setPrepared(null);setProgress("Results submitted. Check confirmation to load the published result state.");}
    }catch(e){if(current()){setError(message(e));setProgress("");try{setReceipt(readWorkflowQaudtResultsReceipt(campaignTypeId,view!.snapshot.lockHash as ccc.Hex));}catch{/* Keep the primary recovery error. */}}}
    finally{running.current=false;if(mounted.current)setBusy(false);}
  }
  async function checkConfirmation(){
    if(!receipt||running.current)return;running.current=true;setBusy(true);setError(null);
    try{
      const result=await checkWorkflowQaudtResults(client,receipt,current,localStorage);if(!current())return;
      setConfirmed(result.status==="confirmed");setProgress(result.status==="confirmed"?(receipt.mode==="no-winners"?"The QA reward pool is concluded without winners. Unused rewards remain in the pool.":"Results confirmed. The QA reward pool is concluded and winner bonuses are reserved."):result.status==="rejected"?"The transaction was rejected. Keep its public receipt for recovery.":result.status==="unknown"?"Confirmation is not yet available. Keep the receipt and check again.":`Pending · ${result.confirmations}/6 confirmations.`);
      if(result.status==="confirmed"&&signer){const data=await readWorkflowQaudtResults(signer,campaignTypeId,current);if(current())setLoaded({scope,data});}
    }catch(e){if(current())setError(message(e));}finally{running.current=false;if(mounted.current)setBusy(false);}
  }
  function exportReceipt(){if(!receipt)return;const url=URL.createObjectURL(new Blob([JSON.stringify(receipt,null,2)],{type:"application/json"})),a=document.createElement("a");a.href=url;a.download="qa-qaudt-results.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  const preview=viewScope===scope?(receipt??prepared):null;
  let summaries:ReturnType<typeof describeWorkflowQaudtResults>=[],previewError:string|null=null;
  try{if(preview)summaries=describeWorkflowQaudtResults(preview);}catch(e){previewError=message(e);}
  const quests=view?.snapshot.campaignData?.quests.filter(q=>view.state.quotas.some(value=>value.quest===Number(q.quest_id))).map(q=>({value:String(q.quest_id),label:q.metadata.title}))??[];
  return <RevampSiteShell><main id="revamp-main" className={styles.main}>
    <Link className={styles.back} href={`/revamp/rewards/qa/${campaignTypeId}`}>← QA campaign workspace</Link><RevampTag tone="teal">Independent Testnet QA</RevampTag>
    <div className={styles.heading}><div><h1>Publish QAUDT winner results</h1><p>{view?.snapshot.campaignData?.metadata.title??"Select accepted contributors and reserve funded quest bonuses."}</p></div><RevampButton variant="secondary" disabled={busy||loading} onClick={()=>setAttempt(n=>n+1)}>Refresh reward results</RevampButton></div>
    {!signer&&<section className={styles.panel}><h2>Connect your Testnet wallet</h2><p>Use Account 1 for this QA result publication. View reviewers can inspect current results.</p><RevampButton onClick={()=>open()}>Connect wallet</RevampButton></section>}
    {loading&&<p role="status">Loading the confirmed pool, accepted submissions and winner profiles…</p>}
    {(error||previewError)&&<p role="alert" className={styles.error}>{error??previewError}</p>}
    {view&&<><div className={styles.grid}><div className={styles.stat}><span>Reward pool</span><strong>{view.state.concluded?"Concluded":"Open"}</strong></div><div className={styles.stat}><span>QAUDT reward balance</span><strong>{view.total.toString()} QAUDT</strong></div><div className={styles.stat}><span>Protected storage</span><strong>{amount(view.storage)} tCKB</strong></div></div>
      {view.state.concluded&&<section className={styles.panel}><h2>Published winners</h2><RevampButton asChild variant="secondary"><Link href={`/revamp/rewards/qa/${campaignTypeId}/token-claims`}>Claim QAUDT winner bonus →</Link></RevampButton><RevampButton asChild variant="secondary"><Link href={`/revamp/rewards/qa/${campaignTypeId}/tokens`}>Return unused rewards →</Link></RevampButton>{view.state.awards.length?<ul className={styles.list}>{view.state.awards.map(w=><li key={`${w.quest}:${w.user}`}><strong>Quest {w.quest} · {w.rank?`Place ${w.rank}`:"Bonus"}</strong><p><code>{w.user}</code></p><p>{w.amounts[view.tokenIndex].toString()} QAUDT · {w.claimed?"Claimed":"Unclaimed"}</p><p>Organizer-paid Mainnet CKB declaration: {amount(w.mainnetCkb)} CKB</p></li>)}</ul>:<p>This QA reward pool was concluded without winners.</p>}</section>}
      {!view.canPublish&&!view.state.concluded&&<p>Your current permission is read only. Switch to Account 1 to publish this QA pool’s results.</p>}
    </>}
    {allowed&&!receipt&&<section className={styles.panel}><h2>Choose the final results</h2><p>Publishing closes this QA reward pool, stops new funding and locks its winner records. Selected QAUDT bonuses are reserved from existing quest balances. Optional Mainnet CKB prizes are declarations paid separately by the organizer; publishing does not send Mainnet funds.</p>
      <RevampSelect label="Conclusion mode" value={mode} onValueChange={value=>{setMode(value as typeof mode);setPrepared(null);setAcknowledged(false);}} disabled={busy} options={[{value:"winners",label:"Select winners"},{value:"no-winners",label:"Conclude without winners"}]}/>
      {mode==="winners"?<><div className={styles.list}>{drafts.map((d,i)=><div key={d.key}><h3>Winner {i+1}</h3><RevampSelect label={`Winner ${i+1} quest`} value={d.quest} options={quests} disabled={busy} onValueChange={value=>{const candidate=view!.candidates.find(c=>c.quests.includes(Number(value)));changeDraft(d.key,{quest:value,user:candidate?.user??""});}}/>
        <RevampSelect label={`Winner ${i+1} contributor`} value={d.user} placeholder="Choose an accepted contributor" options={view!.candidates.filter(c=>c.quests.includes(Number(d.quest))).map(c=>({value:c.user,label:c.name}))} disabled={busy} onValueChange={value=>changeDraft(d.key,{user:value as ccc.Hex})}/>
        <RevampSelect label={`Winner ${i+1} placement`} value={d.rank} options={[{value:"1",label:"1st place"},{value:"2",label:"2nd place"},{value:"3",label:"3rd place"},{value:"0",label:"Bonus only"}]} disabled={busy} onValueChange={value=>changeDraft(d.key,{rank:value})}/>
        <label className={styles.label}>Winner {i+1} bonus (QAUDT)<RevampInput aria-label={`Winner ${i+1} bonus (QAUDT)`} inputMode="numeric" value={d.amount} disabled={busy} onChange={e=>changeDraft(d.key,{amount:e.target.value})}/></label><label className={styles.label}>Winner {i+1} organizer-paid Mainnet CKB<RevampInput aria-label={`Winner ${i+1} organizer-paid Mainnet CKB`} inputMode="decimal" value={d.external} disabled={busy} onChange={e=>changeDraft(d.key,{external:e.target.value})}/></label><RevampButton variant="secondary" disabled={busy} onClick={()=>{setPrepared(null);setAcknowledged(false);setDrafts(rows=>rows.filter(row=>row.key!==d.key));}}>Remove winner {i+1}</RevampButton>
      </div>)}</div><div className={styles.actions}><RevampButton variant="secondary" disabled={busy||drafts.length>=64} onClick={()=>{setPrepared(null);setAcknowledged(false);setDrafts(rows=>[...rows,blank(view!)]);}}>Add winner</RevampButton></div></>:<p>No winner bonuses will be reserved. Existing unused funds stay in the pool for the campaign owner to reclaim after conclusion.</p>}
      <div className={styles.actions}><RevampButton disabled={busy||(mode==="winners"&&(!drafts.length||drafts.some(d=>!d.user||!d.quest)))} onClick={review}>Review final results</RevampButton></div>
    </section>}
    {preview&&!previewError&&<section className={styles.panel}><h2>{receipt?"Saved result publication":"Review final reward results"}</h2>
      {summaries.length?<ul className={styles.list}>{summaries.map(w=><li key={`${w.quest}:${w.user}`}><strong>Quest {w.quest} · {w.name} · {w.rank?`Place ${w.rank}`:"Bonus"}</strong><p>{w.amountUnits} QAUDT</p><p>Organizer-paid Mainnet CKB declaration: {amount(w.mainnetCkbShannons)} CKB</p><code>{w.address}</code></li>)}</ul>:<p>Conclude this QA reward pool without winners.</p>}
      <dl className={styles.details}><dt>Bonuses reserved</dt><dd>{preview.reservedUnits} QAUDT</dd><dt>Unused pool rewards</dt><dd>{preview.unusedUnits} QAUDT</dd><dt>Added result storage</dt><dd>{amount(preview.addedStorageShannons)} tCKB</dd><dt>Network fee</dt><dd>{amount(preview.feeShannons)} tCKB</dd><dt>New wallet cost</dt><dd>{amount(BigInt(preview.addedStorageShannons)+BigInt(preview.feeShannons))} tCKB</dd></dl>
      {!receipt&&allowed&&<><label className={styles.label}><span><input type="checkbox" checked={acknowledged} disabled={busy} onChange={e=>setAcknowledged(e.target.checked)}/> I confirm closing this QA reward pool and locking these final results.</span></label><RevampButton disabled={busy||!acknowledged} onClick={publish}>Sign &amp; publish results</RevampButton></>}
      {receipt&&<><p>Transaction <code>{receipt.transactionHash}</code></p><div className={styles.actions}>{receipt.phase==="signed"&&allowed&&<RevampButton disabled={busy} onClick={publish}>Submit saved results</RevampButton>}<RevampButton variant="secondary" disabled={busy} onClick={checkConfirmation}>Check results confirmation</RevampButton><a href={`https://testnet.explorer.nervos.org/transaction/${receipt.transactionHash}`} target="_blank" rel="noreferrer">View result transaction</a><RevampButton variant="secondary" disabled={busy} onClick={exportReceipt}>Export public result receipt</RevampButton></div></>}
    </section>}
    {progress&&<p role="status" className={confirmed?styles.success:undefined}>{progress}</p>}
  </main></RevampSiteShell>;
}
