"use client";
import { useRewardSigning } from "./use-reward-signing";
import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import {useEffect,useRef,useState} from "react";
import Link from "next/link";
import {ccc} from "@ckb-ccc/connector-react";
import {readWorkflowFunding,prepareWorkflowFunding,parseWorkflowCkbAmount,readLatestWorkflowFundingReceipt,signWorkflowFunding,broadcastWorkflowFunding,checkWorkflowFunding,type WorkflowFundingPrepared,type WorkflowFundingReceipt} from "@/lib/revamp/reward-workflow-funding";
import {RevampSiteShell} from "./site-shell";
import {RevampButton,RevampInput,RevampSelect,RevampTag} from "./ui";
import styles from "./reward-qa-workspace.module.css";

const message=(e:unknown)=>e instanceof Error?e.message:"The quest reward pool could not be funded.";
const amount=(n:string|bigint)=>ccc.fixedPointToString(BigInt(n));
type Loaded=Awaited<ReturnType<typeof readWorkflowFunding>>;
export function RewardWorkflowFunding({campaignTypeId}:{campaignTypeId:string}){
  const signer=ccc.useSigner(),{client,open}=ccc.useCcc();
  const [attempt,setAttempt]=useState(0),[quest,setQuest]=useState(""),[deposit,setDeposit]=useState("1");
  const [loaded,setLoaded]=useState<{scope:object;data:Loaded}|null>(null),[prepared,setPrepared]=useState<WorkflowFundingPrepared|null>(null),[receipt,setReceipt]=useState<WorkflowFundingReceipt|null>(null);
  const [loading,setLoading]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[progress,setProgress]=useState(""),[confirmed,setConfirmed]=useState(false);
  const mounted=useRef(true),running=useRef(false),active=useRef({signer,client,campaignTypeId,attempt});
  if(active.current.signer!==signer||active.current.client!==client||active.current.campaignTypeId!==campaignTypeId||active.current.attempt!==attempt)active.current={signer,client,campaignTypeId,attempt};
  const scope=active.current,current=()=>mounted.current&&active.current===scope,view=loaded?.scope===scope?loaded.data:null;
  const signing = useRewardSigning(scope);
  const allowed=Boolean(signer&&view?.canFund);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  useEffect(()=>{
    setPrepared(null);setReceipt(null);setLoaded(null);setQuest("");setDeposit("1");setError(null);setProgress("");setConfirmed(false);setLoading(Boolean(signer));
    let stopped=false;const guard=()=>!stopped&&current();
    async function load(){
      try{
        if(!signer)return;
        const wallet=await signer.getRecommendedAddressObj();if(!guard())return;
        const saved=readLatestWorkflowFundingReceipt(campaignTypeId,wallet.script.hash());if(guard())setReceipt(saved);
        const data=await readWorkflowFunding(signer,campaignTypeId,guard);if(!guard())return;
        setLoaded({scope,data});const first=data.snapshot.campaignData?.quests.find(q=>data.state.quotas.some(quota=>quota.quest===Number(q.quest_id)));setQuest(first?String(first.quest_id):"");
      }catch(e){if(guard())setError(message(e));}finally{if(guard())setLoading(false);}
    }
    void load();return()=>{stopped=true;};
  },[scope,signer,campaignTypeId]);
  async function review(){
    if(!signer||!allowed||running.current)return;running.current=true;setBusy(true);signing.show("preparing");setPrepared(null);setError(null);setProgress("Preparing the unsigned CKB reward deposit…");
    try{
      const saved=readLatestWorkflowFundingReceipt(campaignTypeId,view!.snapshot.lockHash as ccc.Hex);
      if(saved){setReceipt(saved);throw Error("A funding transaction is already saved. Check the restored receipt first.");}
      const value=await prepareWorkflowFunding(signer,campaignTypeId,Number(quest),deposit,current);
      if(current()){setPrepared(value);setProgress("Review the quest, deposit and exact fee below before signing.");}
    }catch(e){if(current()){setError(message(e));setProgress("");}}finally{running.current=false;if(mounted.current)setBusy(false);}
  }
  async function fund(){
    if(!signer||!allowed||running.current)return;running.current=true;setBusy(true);signing.show("preparing");setError(null);
    try{
      let saved=readLatestWorkflowFundingReceipt(campaignTypeId,view!.snapshot.lockHash as ccc.Hex);
      if(saved&&(!receipt||receipt.transactionHash!==saved.transactionHash)){setReceipt(saved);setPrepared(null);throw Error("A saved deposit appeared after this preview. Review the restored receipt before submitting it.");}
      if(!saved){
        if(!prepared||prepared.quest!==Number(quest)||BigInt(prepared.amountShannons)!==parseWorkflowCkbAmount(deposit))throw Error("Review the current quest and amount first.");
        setProgress("Confirm the CKB reward deposit in your wallet…");saved=await signWorkflowFunding(signer,prepared,current,undefined,signing.wallet);if(current())setReceipt(saved);
      }
      if(saved.phase==="signed"){setProgress("Verifying and submitting the signed reward deposit…");signing.show("submitting");saved=await broadcastWorkflowFunding(signer,campaignTypeId,saved.actorLockHash,saved.sourceOutPoint,current);}
      if(current()){setReceipt(saved);setPrepared(null);setProgress("Reward deposit submitted. Check confirmation to update the pool balance.");}
    }catch(e){if(current()){setError(message(e));setProgress("");try{setReceipt(readLatestWorkflowFundingReceipt(campaignTypeId,view!.snapshot.lockHash as ccc.Hex));}catch{/* Preserve the original recovery error. */}}}
    finally{running.current=false;if(mounted.current)setBusy(false);}
  }
  async function checkConfirmation(){
    if(!receipt||running.current)return;running.current=true;setBusy(true);signing.show("preparing");setError(null);
    try{
      signing.show("confirming");
      const result=await checkWorkflowFunding(client,receipt,current,localStorage);if(!current())return;
      setConfirmed(result.status==="confirmed");setProgress(result.status==="confirmed"?"CKB reward deposit confirmed. Current balances are shown above.":result.status==="rejected"?"The deposit was rejected. Keep its receipt for recovery.":result.status==="unknown"?"Confirmation is not available yet. Keep the receipt and check again.":`Pending · ${result.confirmations}/6 confirmations.`);
      if(result.status==="confirmed"&&signer){const data=await readWorkflowFunding(signer,campaignTypeId,current);if(current())setLoaded({scope,data});}
    }catch(e){if(current())setError(message(e));}finally{running.current=false;if(mounted.current)setBusy(false);}
  }
  function exportReceipt(){if(!receipt)return;const url=URL.createObjectURL(new Blob([JSON.stringify(receipt,null,2)],{type:"application/json"})),a=document.createElement("a");a.href=url;a.download="qa-quest-native-funding.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  const options=view?.snapshot.campaignData?.quests.filter(q=>view.state.quotas.some(quota=>quota.quest===Number(q.quest_id))).map(q=>({value:String(q.quest_id),label:q.metadata.title}))??[],preview=receipt??prepared;
  return <RevampSiteShell><main id="revamp-main" className={styles.main}>
    {signing.progress("Reward deposit", busy, receipt, confirmed, error)}
    <Link className={styles.back} href={`/revamp/rewards/qa/${campaignTypeId}`}>← QA campaign workspace</Link><RevampTag tone="teal">Independent Testnet QA</RevampTag>
    <div className={styles.heading}><div><h1>Fund quest rewards</h1><p>{view?.snapshot.campaignData?.metadata.title??"Deposit Testnet CKB into this campaign’s quest reward pool."}</p></div><RevampButton variant="secondary" disabled={busy||loading} onClick={()=>setAttempt(n=>n+1)}>Refresh reward balances</RevampButton></div>
    {view&&<Link href={`/revamp/rewards/qa/${campaignTypeId}/results`}>Review &amp; publish reward results →</Link>}
    {!signer&&<section className={styles.panel}><h2>Connect your Testnet wallet</h2><p>Connect an authorized wallet to fund this QA pool. An accepted View reviewer can inspect balances.</p><RevampButton onClick={()=>open()}>Connect wallet</RevampButton></section>}
    {loading&&<p><LoadingSkeleton label="Loading the current pool, balances and funding permissions…" lines={3}/></p>}
    {error&&<p role="alert" className={styles.error}>{error}</p>}
    {view&&<><div className={styles.grid}><div className={styles.stat}><span>CKB reward balance</span><strong>{amount(view.nativeTotal)} tCKB</strong></div><div className={styles.stat}><span>Protected pool storage</span><strong>{amount(view.storage)} tCKB</strong></div><div className={styles.stat}><span>Funding access</span><strong>{allowed?"Can fund":"Read only"}</strong></div></div>
      <section className={styles.panel}><h2>Quest CKB balances</h2><ul className={styles.list}>{view.state.quotas.map(q=><li key={q.quest}><strong>{view.snapshot.campaignData?.quests.find(value=>Number(value.quest_id)===q.quest)?.metadata.title??`Quest ${q.quest}`}</strong><p>{amount(q.balances[0])} tCKB</p></li>)}</ul></section>
      {!allowed&&<p>{view.state.concluded?"This reward pool is concluded and cannot accept new deposits.":"Your current permission is read only. An authorized organizer, administrator or accepted Edit reviewer can fund this pool."}</p>}
    </>}
    {allowed&&!receipt&&<section className={styles.panel}><h2>Add CKB rewards</h2><RevampSelect label="Quest" value={quest} options={options} disabled={busy} onValueChange={value=>{setPrepared(null);setQuest(value);}}/>
      <label className={styles.label}>Deposit amount (tCKB)<RevampInput aria-label="Deposit amount (tCKB)" inputMode="decimal" value={deposit} onChange={e=>{setPrepared(null);setDeposit(e.target.value);}} disabled={busy}/></label>
      <p>This deposit funds the selected quest. It does not pay a participant yet.</p><RevampButton variant="secondary" onClick={review} disabled={busy||!quest||!deposit}>Review CKB deposit</RevampButton>
    </section>}
    {preview&&<section className={styles.panel}><h2>{receipt?"Saved CKB reward deposit":"Review CKB reward deposit"}</h2><dl className={styles.details}><dt>Quest</dt><dd>{preview.questTitle}</dd><dt>Deposit</dt><dd>{amount(preview.amountShannons)} tCKB</dd><dt>Quest balance</dt><dd>{amount(preview.questBalanceBeforeShannons)} → {amount(preview.questBalanceAfterShannons)} tCKB</dd><dt>Additional storage</dt><dd>0 tCKB</dd><dt>Network fee</dt><dd>{amount(preview.feeShannons)} tCKB</dd><dt>Total wallet cost</dt><dd>{amount(BigInt(preview.amountShannons)+BigInt(preview.feeShannons))} tCKB</dd><dt>Funding wallet</dt><dd><code>{preview.address}</code></dd></dl>
      {!receipt&&allowed&&<RevampButton onClick={fund} disabled={busy}>Sign &amp; fund quest</RevampButton>}
      {receipt&&<><p>Transaction <code>{receipt.transactionHash}</code></p><div className={styles.actions}>{receipt.phase==="signed"&&allowed&&<RevampButton onClick={fund} disabled={busy}>Submit saved CKB deposit</RevampButton>}<RevampButton variant="secondary" disabled={busy} onClick={checkConfirmation}>Check deposit confirmation</RevampButton><a href={`https://testnet.explorer.nervos.org/transaction/${receipt.transactionHash}`} target="_blank" rel="noreferrer">View deposit transaction</a><RevampButton variant="secondary" disabled={busy} onClick={exportReceipt}>Export public deposit receipt</RevampButton>{confirmed&&allowed&&<RevampButton variant="secondary" disabled={busy} onClick={()=>setAttempt(n=>n+1)}>Make another deposit</RevampButton>}</div></>}
    </section>}
    {!busy&&progress&&<p role="status" className={confirmed?styles.success:undefined}>{progress}</p>}
  </main></RevampSiteShell>;
}
