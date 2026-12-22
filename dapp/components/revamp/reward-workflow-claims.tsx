"use client";
import { useRewardSigning } from "./use-reward-signing";
import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import {useEffect,useRef,useState} from "react";
import Link from "next/link";
import {ccc} from "@ckb-ccc/connector-react";
import {readWorkflowClaims,prepareWorkflowClaim,describeWorkflowClaim,readLatestWorkflowClaimReceipt,signWorkflowClaim,broadcastWorkflowClaim,checkWorkflowClaim,type WorkflowClaimPrepared,type WorkflowClaimReceipt} from "@/lib/revamp/reward-workflow-claims";
import {RevampSiteShell} from "./site-shell";
import {RevampButton,RevampTag} from "./ui";
import styles from "./reward-qa-workspace.module.css";

type Loaded=Awaited<ReturnType<typeof readWorkflowClaims>>;
const message=(e:unknown)=>e instanceof Error?e.message:"The reward claim could not be completed.";
const amount=(n:string|bigint)=>ccc.fixedPointToString(BigInt(n));
export function RewardWorkflowClaims({campaignTypeId}:{campaignTypeId:string}){
  const signer=ccc.useSigner(),{client,open}=ccc.useCcc();
  const [attempt,setAttempt]=useState(0),[state,setState]=useState<{scope:object;data?:Loaded;prepared?:WorkflowClaimPrepared;receipt?:WorkflowClaimReceipt;error?:string;progress?:string;confirmed?:boolean}|null>(null),[busy,setBusy]=useState(false),[loading,setLoading]=useState(false);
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
        const saved=readLatestWorkflowClaimReceipt(campaignTypeId,wallet.script.hash());if(guard())setState({scope,receipt:saved??undefined});
        const data=await readWorkflowClaims(signer,campaignTypeId,guard);if(guard())setState(previous=>({...previous,scope,data}));
      }catch(e){if(guard())setState(previous=>({...previous,scope,error:message(e)}));}finally{if(guard())setLoading(false);}
    }
    void load();return()=>{stopped=true;};
  },[scope,signer,campaignTypeId]);
  async function review(){
    if(!signer||!data?.canClaim||running.current)return;running.current=true;setBusy(true);signing.show("preparing");setState({scope,data,progress:"Preparing the unsigned claim and fixed wallet payout…"});
    try{
      const saved=readLatestWorkflowClaimReceipt(campaignTypeId,data.snapshot.lockHash as ccc.Hex);
      if(saved){if(current())setState({scope,data,receipt:saved,error:"A claim transaction is already saved. Check the restored receipt first."});return;}
      const prepared=await prepareWorkflowClaim(signer,campaignTypeId,current);if(current())setState({scope,data,prepared,progress:"Review the bonus, receiving wallet and exact network fee before signing."});
    }catch(e){if(current())setState({scope,data,error:message(e)});}finally{running.current=false;if(mounted.current)setBusy(false);}
  }
  async function claim(){
    if(!signer||!preview||view?.confirmed||running.current)return;running.current=true;setBusy(true);signing.show("preparing");setState(previous=>({...previous,scope,error:undefined}));
    try{
      let saved=readLatestWorkflowClaimReceipt(campaignTypeId,preview.actorLockHash);
      if(saved&&(!receipt||saved.transactionHash!==receipt.transactionHash)){if(current())setState({scope,data,receipt:saved,error:"A saved claim appeared after this preview. Review its restored receipt before submitting."});return;}
      if(!saved){if(!view?.prepared||!data?.canClaim)throw Error("Refresh and review the current claim before signing.");setState(previous=>({...previous,scope,progress:"Confirm receiving this QA bonus in your winner wallet…"}));saved=await signWorkflowClaim(signer,view.prepared,current,undefined,signing.wallet);if(current())setState({scope,data,receipt:saved});}
      if(saved.phase==="signed"){if(current())setState({scope,data,receipt:saved,progress:"Verifying and submitting the signed claim…"});signing.show("submitting");saved=await broadcastWorkflowClaim(signer,campaignTypeId,saved.actorLockHash,saved.sourceOutPoint,current);}
      if(current())setState({scope,data,receipt:saved,progress:"Claim submitted. Check confirmation to refresh your reward status."});
    }catch(e){if(current()){let saved:WorkflowClaimReceipt|null=null;try{saved=readLatestWorkflowClaimReceipt(campaignTypeId,preview.actorLockHash);}catch{/* Keep the primary recovery error. */}setState({scope,data,prepared:saved?undefined:view?.prepared,receipt:saved??receipt,error:message(e)});}}
    finally{running.current=false;if(mounted.current)setBusy(false);}
  }
  async function checkConfirmation(){
    if(!receipt||running.current)return;running.current=true;setBusy(true);signing.show("preparing");setState(previous=>({...previous,scope,error:undefined}));
    try{
      signing.show("confirming");
      const result=await checkWorkflowClaim(client,receipt,current,localStorage);if(!current())return;
      const confirmed=result.status==="confirmed",progress=confirmed?"Reward claim confirmed. The bonus was paid to the fixed winner wallet.":result.status==="rejected"?"The claim was rejected. Keep its public receipt for recovery.":result.status==="unknown"?"Confirmation is not available yet. Keep the saved receipt and check again.":`Pending · ${result.confirmations}/6 confirmations.`;
      setState({scope,data,receipt,confirmed,progress});
      if(confirmed&&signer){const next=await readWorkflowClaims(signer,campaignTypeId,current);if(current())setState({scope,data:next,receipt,confirmed,progress});}
    }catch(e){if(current())setState(previous=>({...previous,scope,error:message(e)}));}finally{running.current=false;if(mounted.current)setBusy(false);}
  }
  function exportReceipt(){if(!receipt)return;const url=URL.createObjectURL(new Blob([JSON.stringify(receipt,null,2)],{type:"application/json"})),a=document.createElement("a");a.href=url;a.download="qa-reward-claim.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  let awards:ReturnType<typeof describeWorkflowClaim>=[],previewError:string|undefined;
  try{if(preview)awards=describeWorkflowClaim(preview);}catch(e){previewError=message(e);}
  return <RevampSiteShell><main id="revamp-main" className={styles.main}>
    {signing.progress("Claim winner bonus", busy, receipt, view?.confirmed, view?.error)}
    <Link className={styles.back} href={`/revamp/rewards/qa/${campaignTypeId}/results`}>← Published reward results</Link><RevampTag tone="teal">Independent Testnet QA</RevampTag>
    <div className={styles.heading}><div><h1>Claim your rewards</h1><p>{data?.snapshot.campaignData?.metadata.title??"Receive funded bonuses in your fixed winner wallet."}</p></div><RevampButton variant="secondary" disabled={busy||loading} onClick={()=>setAttempt(n=>n+1)}>Refresh reward claims</RevampButton></div>
    {!signer&&<section className={styles.panel}><h2>Connect your winner wallet</h2><p>Connect the Testnet wallet that received the winner award.</p><RevampButton onClick={()=>open()}>Connect wallet</RevampButton></section>}
    {loading&&<p><LoadingSkeleton label="Loading confirmed winner results and current reward balances…" lines={3}/></p>}
    {(view?.error||previewError)&&<p role="alert" className={styles.error}>{view?.error??previewError}</p>}
    {data&&<><div className={styles.grid}><div className={styles.stat}><span>Available in this claim</span><strong>{amount(data.amount)} tCKB</strong></div><div className={styles.stat}><span>Native pool balance</span><strong>{amount(data.nativeTotal)} tCKB</strong></div><div className={styles.stat}><span>Protected pool storage</span><strong>{amount(data.storage)} tCKB</strong></div></div>
      <section className={styles.panel}><h2>Your published rewards</h2><p>Receiving wallet <code>{data.address}</code></p>
        {!data.state.concluded?<p>Results are not published yet.</p>:data.own.length?<ul className={styles.list}>{data.own.map(a=><li key={`${a.quest}:${a.user}`}><strong>Quest {a.quest} · {a.rank?`Place ${a.rank}`:"Bonus"}</strong><p>{amount(a.amounts[0])} tCKB · {a.claimed?"Claimed":a.amounts[0]>0n?"Unclaimed":"No native bonus"}</p></li>)}</ul>:<p>This wallet has no published rewards. Check that you connected the winning wallet.</p>}
        {data.available.length>16&&<p>Each transaction claims up to 16 bonuses. Confirm this transaction before reviewing the next batch.</p>}
        {data.canClaim&&!receipt&&!preview&&<RevampButton disabled={busy||loading} onClick={review}>Review reward claim</RevampButton>}
      </section></>}
    {preview&&!previewError&&<section className={styles.panel}><h2>{receipt?"Saved reward claim":"Review reward claim"}</h2><ul className={styles.list}>{awards.map(a=><li key={`${a.quest}:${a.user}`}><strong>{a.questTitle} · {a.rank?`Place ${a.rank}`:"Bonus"}</strong><p>{amount(a.amountShannons)} tCKB</p></li>)}</ul>
      <dl className={styles.details}><dt>Receive bonus</dt><dd>{amount(preview.amountShannons)} tCKB</dd><dt>Receiving wallet</dt><dd><code>{preview.address}</code></dd><dt>Additional storage</dt><dd>0 tCKB</dd><dt>Network fee</dt><dd>{amount(preview.feeShannons)} tCKB</dd><dt>Net wallet increase</dt><dd>{amount(BigInt(preview.amountShannons)-BigInt(preview.feeShannons))} tCKB</dd></dl>
      <p>The bonus is added to your wallet change. Pool storage remains protected. Mainnet prizes paid separately by an organizer are outside this claim.</p>
      {receipt?<><p>Transaction <code>{receipt.transactionHash}</code></p><div className={styles.actions}>{receipt.phase==="signed"&&!view?.confirmed&&<RevampButton disabled={busy||loading} onClick={claim}>Submit saved claim</RevampButton>}<RevampButton variant="secondary" disabled={busy} onClick={checkConfirmation}>Check claim confirmation</RevampButton><a href={`https://testnet.explorer.nervos.org/transaction/${receipt.transactionHash}`} target="_blank" rel="noreferrer">View claim transaction</a><RevampButton variant="secondary" onClick={exportReceipt}>Export public claim receipt</RevampButton></div></>:<RevampButton disabled={busy||loading||!data?.canClaim} onClick={claim}>Sign &amp; claim rewards</RevampButton>}
    </section>}
    {!busy&&view?.progress&&<p role="status" className={view.confirmed?styles.success:undefined}>{view.progress}</p>}
  </main></RevampSiteShell>;
}
