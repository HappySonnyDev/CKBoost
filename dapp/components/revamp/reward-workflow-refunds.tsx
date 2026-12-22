"use client";
import { useRewardSigning } from "./use-reward-signing";
import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import {useEffect,useRef,useState} from "react";
import Link from "next/link";
import {ccc} from "@ckb-ccc/connector-react";
import {readWorkflowRefunds,prepareWorkflowRefund,describeWorkflowRefund,readLatestWorkflowRefundReceipt,signWorkflowRefund,broadcastWorkflowRefund,checkWorkflowRefund,type WorkflowRefundPrepared,type WorkflowRefundReceipt} from "@/lib/revamp/reward-workflow-refunds";
import {RevampSiteShell} from "./site-shell";
import {RevampButton,RevampTag} from "./ui";
import styles from "./reward-qa-workspace.module.css";

type Loaded=Awaited<ReturnType<typeof readWorkflowRefunds>>;
const message=(e:unknown)=>e instanceof Error?e.message:"The unused reward refund could not be completed.";
const amount=(n:string|bigint)=>ccc.fixedPointToString(BigInt(n));
export function RewardWorkflowRefunds({campaignTypeId}:{campaignTypeId:string}){
  const signer=ccc.useSigner(),{client,open}=ccc.useCcc();
  const [attempt,setAttempt]=useState(0),[state,setState]=useState<{scope:object;data?:Loaded;prepared?:WorkflowRefundPrepared;receipt?:WorkflowRefundReceipt;error?:string;progress?:string;confirmed?:boolean}|null>(null),[busy,setBusy]=useState(false),[loading,setLoading]=useState(false);
  const mounted=useRef(true),running=useRef(false),active=useRef({signer,client,campaignTypeId,attempt});
  if(active.current.signer!==signer||active.current.client!==client||active.current.campaignTypeId!==campaignTypeId||active.current.attempt!==attempt)active.current={signer,client,campaignTypeId,attempt};
  const scope=active.current,current=()=>mounted.current&&active.current===scope,view=state?.scope===scope?state:null,data=view?.data,receipt=view?.receipt,preview=receipt??view?.prepared;
  const signing = useRewardSigning(scope);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  useEffect(()=>{
    setState({scope});setLoading(Boolean(signer));let stopped=false;const guard=()=>!stopped&&current();
    async function load(){
      try{
        if(!signer)return;
        const wallet=await signer.getRecommendedAddressObj();if(!guard())return;
        const saved=readLatestWorkflowRefundReceipt(campaignTypeId,wallet.script.hash());if(guard())setState({scope,receipt:saved??undefined});
        const data=await readWorkflowRefunds(signer,campaignTypeId,guard);if(guard())setState(previous=>({...previous,scope,data}));
      }catch(e){if(guard())setState(previous=>({...previous,scope,error:message(e)}));}finally{if(guard())setLoading(false);}
    }
    void load();return()=>{stopped=true;};
  },[scope,signer,campaignTypeId]);
  async function review(){
    if(!signer||!data?.canRefund||running.current)return;running.current=true;setBusy(true);signing.show("preparing");setState({scope,data,progress:"Preparing the unsigned refund to the campaign owner…"});
    try{
      const saved=readLatestWorkflowRefundReceipt(campaignTypeId,data.snapshot.lockHash as ccc.Hex);
      if(saved){if(current())setState({scope,data,receipt:saved,error:"A refund transaction is already saved. Check the restored receipt first."});return;}
      const prepared=await prepareWorkflowRefund(signer,campaignTypeId,current);if(current())setState({scope,data,prepared,progress:"Review the unused amount, owner wallet and exact network fee before signing."});
    }catch(e){if(current())setState({scope,data,error:message(e)});}finally{running.current=false;if(mounted.current)setBusy(false);}
  }
  async function refund(){
    if(!signer||!preview||view?.confirmed||running.current)return;running.current=true;setBusy(true);signing.show("preparing");setState(previous=>({...previous,scope,error:undefined}));
    try{
      let saved=readLatestWorkflowRefundReceipt(campaignTypeId,preview.actorLockHash);
      if(saved&&(!receipt||saved.transactionHash!==receipt.transactionHash)){if(current())setState({scope,data,receipt:saved,error:"A saved refund appeared after this preview. Review its restored receipt before submitting."});return;}
      if(!saved){if(!view?.prepared||!data?.canRefund)throw Error("Refresh and review the current unused reward balance before signing.");setState(previous=>({...previous,scope,progress:"Confirm returning unused rewards to the Organizer wallet…"}));saved=await signWorkflowRefund(signer,view.prepared,current,undefined,signing.wallet);if(current())setState({scope,data,receipt:saved});}
      if(saved.phase==="signed"){if(current())setState({scope,data,receipt:saved,progress:"Verifying and submitting the signed refund…"});signing.show("submitting");saved=await broadcastWorkflowRefund(signer,campaignTypeId,saved.actorLockHash,saved.sourceOutPoint,current);}
      if(current())setState({scope,data,receipt:saved,progress:"Refund submitted. Check confirmation to refresh unused rewards."});
    }catch(e){if(current()){let saved:WorkflowRefundReceipt|null=null;try{saved=readLatestWorkflowRefundReceipt(campaignTypeId,preview.actorLockHash);}catch{/* Keep the primary recovery error. */}setState({scope,data,prepared:saved?undefined:view?.prepared,receipt:saved??receipt,error:message(e)});}}
    finally{running.current=false;if(mounted.current)setBusy(false);}
  }
  async function checkConfirmation(){
    if(!receipt||running.current)return;running.current=true;setBusy(true);signing.show("preparing");setState(previous=>({...previous,scope,error:undefined}));
    try{
      signing.show("confirming");
      const result=await checkWorkflowRefund(client,receipt,current,localStorage);if(!current())return;
      const confirmed=result.status==="confirmed",progress=confirmed?"Unused reward refund confirmed. Reserved winner bonuses remain in the pool.":result.status==="rejected"?"The refund was rejected. Keep its public receipt for recovery.":result.status==="unknown"?"Confirmation is not available yet. Keep the saved receipt and check again.":`Pending · ${result.confirmations}/6 confirmations.`;
      setState({scope,data,receipt,confirmed,progress});
      if(confirmed&&signer){const next=await readWorkflowRefunds(signer,campaignTypeId,current);if(current())setState({scope,data:next,receipt,confirmed,progress});}
    }catch(e){if(current())setState(previous=>({...previous,scope,error:message(e)}));}finally{running.current=false;if(mounted.current)setBusy(false);}
  }
  function exportReceipt(){if(!receipt)return;const url=URL.createObjectURL(new Blob([JSON.stringify(receipt,null,2)],{type:"application/json"})),a=document.createElement("a");a.href=url;a.download="qa-reward-refund.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  let awards:ReturnType<typeof describeWorkflowRefund>=[],previewError:string|undefined;
  try{if(preview)awards=describeWorkflowRefund(preview);}catch(e){previewError=message(e);}
  return <RevampSiteShell><main id="revamp-main" className={styles.main}>
    {signing.progress("Reclaim unused rewards", busy, receipt, view?.confirmed, view?.error)}
    <Link className={styles.back} href={`/revamp/rewards/qa/${campaignTypeId}/results`}>← Published reward results</Link><RevampTag tone="teal">Independent Testnet QA</RevampTag>
    <div className={styles.heading}><div><h1>Return unused rewards</h1><p>{data?.snapshot.campaignData?.metadata.title??"Return unused native rewards to the original campaign Organizer."}</p></div><RevampButton variant="secondary" disabled={busy||loading} onClick={()=>setAttempt(n=>n+1)}>Refresh unused rewards</RevampButton></div>
    {!signer&&<section className={styles.panel}><h2>Connect your Organizer wallet</h2><p>Connect the original campaign owner wallet to return unused rewards.</p><RevampButton onClick={()=>open()}>Connect wallet</RevampButton></section>}
    {loading&&<LoadingSkeleton label="Loading confirmed reward balances and reserved winner bonuses…" lines={3} />}
    {(view?.error||previewError)&&<p role="alert" className={styles.error}>{view?.error??previewError}</p>}
    {data&&<><div className={styles.grid}><div className={styles.stat}><span>Unused rewards</span><strong>{amount(data.unused)} tCKB</strong></div><div className={styles.stat}><span>Reserved for winners</span><strong>{amount(data.liability)} tCKB</strong></div><div className={styles.stat}><span>Protected pool storage</span><strong>{amount(data.storage)} tCKB</strong></div></div>
      <section className={styles.panel}><h2>Return unused rewards</h2><p>Unused rewards return to the original campaign Organizer. Unclaimed winner bonuses and pool storage remain protected.</p>
        {!data.state.concluded?<p>Conclude the reward pool before returning unused rewards.</p>:data.unused===0n?<p>No unused rewards to return.</p>:<p>{amount(data.unused)} tCKB can be returned after the owner reviews the refund.</p>}
        {!data.isOwner&&<p>Switch to the campaign Organizer owner or original admin owner to return unused rewards.</p>}
        <p>Campaign owner <code>{data.state.owner}</code></p>
        {data.canRefund&&!receipt&&!preview&&<RevampButton disabled={busy||loading} onClick={review}>Review unused reward refund</RevampButton>}
      </section></>}
    {preview&&!previewError&&<section className={styles.panel}><h2>{receipt?"Saved unused reward refund":"Review unused reward refund"}</h2><ul className={styles.list}>{awards.map(a=><li key={a.quest}><strong>{a.questTitle}</strong><p>{amount(a.amountShannons)} tCKB</p></li>)}</ul>
      <dl className={styles.details}><dt>Return unused rewards</dt><dd>{amount(preview.amountShannons)} tCKB</dd><dt>Receiving wallet</dt><dd><code>{preview.address}</code></dd><dt>Additional storage</dt><dd>0 tCKB</dd><dt>Network fee</dt><dd>{amount(preview.feeShannons)} tCKB</dd><dt>Net owner wallet increase</dt><dd>{amount(BigInt(preview.amountShannons)-BigInt(preview.feeShannons))} tCKB</dd></dl>
      <p>The refund is added to the Organizer wallet change. Unclaimed winner bonuses, records and pool storage remain protected.</p>
      {receipt?<><p>Transaction <code>{receipt.transactionHash}</code></p><div className={styles.actions}>{receipt.phase==="signed"&&!view?.confirmed&&<RevampButton disabled={busy||loading} onClick={refund}>Submit saved refund</RevampButton>}<RevampButton variant="secondary" disabled={busy} onClick={checkConfirmation}>Check refund confirmation</RevampButton><a href={`https://testnet.explorer.nervos.org/transaction/${receipt.transactionHash}`} target="_blank" rel="noreferrer">View refund transaction</a><RevampButton variant="secondary" onClick={exportReceipt}>Export public refund receipt</RevampButton></div></>:<RevampButton disabled={busy||loading||!data?.canRefund} onClick={refund}>Sign &amp; return unused rewards</RevampButton>}
    </section>}
    {!busy&&view?.progress&&<p role="status" className={view.confirmed?styles.success:undefined}>{view.progress}</p>}
  </main></RevampSiteShell>;
}
