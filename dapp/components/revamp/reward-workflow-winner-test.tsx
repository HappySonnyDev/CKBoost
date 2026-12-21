"use client";
import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import {useEffect,useRef,useState} from "react";
import Link from "next/link";
import {ccc} from "@ckb-ccc/connector-react";
import {WORKFLOW_WINNER_TEST,readWorkflowWinnerTest,prepareWorkflowWinnerTest,readWorkflowWinnerTestReceipt,signWorkflowWinnerTest,broadcastWorkflowWinnerTest,checkWorkflowWinnerTest,type WorkflowWinnerTestPrepared,type WorkflowWinnerTestReceipt} from "@/lib/revamp/reward-workflow-winner-test";
import {RevampSiteShell} from "./site-shell";
import {RevampButton,RevampTag} from "./ui";
import styles from "./reward-qa-workspace.module.css";
type Loaded=Awaited<ReturnType<typeof readWorkflowWinnerTest>>;
const message=(e:unknown)=>e instanceof Error?e.message:"The QA winner test could not be prepared.";
const amount=(n:string)=>ccc.fixedPointToString(BigInt(n));
export function RewardWorkflowWinnerTest(){
  const signer=ccc.useSigner(),{client,open}=ccc.useCcc();
  const [attempt,setAttempt]=useState(0),[state,setState]=useState<{scope:object;data?:Loaded;prepared?:WorkflowWinnerTestPrepared;receipt?:WorkflowWinnerTestReceipt;error?:string;progress?:string;confirmed?:boolean}|null>(null),[busy,setBusy]=useState(false),[loading,setLoading]=useState(false);
  const active=useRef({signer,client,attempt}),mounted=useRef(true),running=useRef(false);
  if(active.current.signer!==signer||active.current.client!==client||active.current.attempt!==attempt)active.current={signer,client,attempt};
  const scope=active.current,current=()=>mounted.current&&active.current===scope,view=state?.scope===scope?state:null,data=view?.data,receipt=view?.receipt,preview=receipt??view?.prepared;
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  useEffect(()=>{
    setState({scope});setLoading(Boolean(signer));let stopped=false;const guard=()=>!stopped&&current();
    async function load(){try{if(!signer)return;const receipt=readWorkflowWinnerTestReceipt();if(guard())setState({scope,receipt:receipt??undefined});const data=await readWorkflowWinnerTest(signer,guard);if(guard())setState(previous=>({...previous,scope,data}));}catch(e){if(guard())setState(previous=>({...previous,scope,error:message(e)}));}finally{if(guard())setLoading(false);}}
    void load();return()=>{stopped=true;};
  },[scope,signer]);
  async function review(){
    if(!signer||!data?.canInitialize||running.current)return;running.current=true;setBusy(true);setState({scope,data,progress:"Preparing a separate empty QA reward pool…"});
    try{const saved=readWorkflowWinnerTestReceipt();if(saved){if(current())setState({scope,data,receipt:saved,error:"A test-pool signature is saved. Check its confirmation before continuing."});return;}const prepared=await prepareWorkflowWinnerTest(signer,current);if(current())setState({scope,data,prepared,progress:"Review this empty pool's storage and network fee before signing."});}catch(e){if(current())setState({scope,data,error:message(e)});}finally{running.current=false;if(mounted.current)setBusy(false);}
  }
  async function initialize(){
    if(!signer||!preview||running.current)return;running.current=true;setBusy(true);setState(previous=>({...previous,scope,error:undefined}));
    try{let saved=readWorkflowWinnerTestReceipt();if(saved&&(!receipt||saved.transactionHash!==receipt.transactionHash)){if(current())setState({scope,data,receipt:saved,error:"A saved initialization appeared after this preview. Review its receipt first."});return;}
      if(!saved){if(!view?.prepared||!data?.canInitialize)throw Error("Review the current empty-pool initialization first.");if(current())setState(previous=>({...previous,scope,progress:"Confirm the empty QA test pool in Account 1's wallet…"}));saved=await signWorkflowWinnerTest(signer,view.prepared,current);if(current())setState({scope,data,receipt:saved});}
      if(saved.phase==="signed")saved=await broadcastWorkflowWinnerTest(signer,current);
      if(current())setState({scope,data,receipt:saved,progress:"Test pool submitted. Check confirmation before funding rewards."});
    }catch(e){if(current()){let saved:WorkflowWinnerTestReceipt|null=null;try{saved=readWorkflowWinnerTestReceipt();}catch{/* Keep the original recovery error. */}setState({scope,data,prepared:saved?undefined:view?.prepared,receipt:saved??receipt,error:message(e)});}}finally{running.current=false;if(mounted.current)setBusy(false);}
  }
  async function check(){
    if(!receipt||running.current)return;running.current=true;setBusy(true);setState(previous=>({...previous,scope,error:undefined}));
    try{const result=await checkWorkflowWinnerTest(client,receipt,current);if(!current())return;const confirmed=result.status==="confirmed",progress=confirmed?"Empty test pool confirmed. Initialization is complete; reward funding is the next separate transaction.":result.status==="rejected"?"The transaction was rejected. Keep the public receipt for recovery.":result.status==="unknown"?"Confirmation is not available. Keep the receipt and check again.":`Pending · ${result.confirmations}/6 confirmations.`;setState({scope,data,receipt,confirmed,progress});if(confirmed){const next=await readWorkflowWinnerTest(signer!,current);if(current())setState({scope,data:next,receipt,confirmed,progress});}}catch(e){if(current())setState(previous=>({...previous,scope,error:message(e)}));}finally{running.current=false;if(mounted.current)setBusy(false);}
  }
  function exportReceipt(){if(!receipt)return;const url=URL.createObjectURL(new Blob([JSON.stringify(receipt,null,2)],{type:"application/json"})),a=document.createElement("a");a.href=url;a.download="qa-winner-test-pool.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  const id=WORKFLOW_WINNER_TEST.campaignTypeId;
  return <RevampSiteShell><main id="revamp-main" className={styles.main}>
    <Link className={styles.back} href="/revamp/rewards/qa">← QA reward workspace</Link><RevampTag tone="teal">Independent Testnet QA</RevampTag>
    <div className={styles.heading}><div><h1>Test QAUDT winner results</h1><p>Step 1 of 3 · Initialize a separate empty reward pool.</p></div><RevampButton variant="secondary" disabled={busy||loading} onClick={()=>setAttempt(n=>n+1)}>Refresh test pool</RevampButton></div>
    <section className={styles.panel}><h2>Acceptance steps</h2><ol><li>Initialize the empty test pool using the already deployed QA code.</li><li>Fund 10 QAUDT in a separate transaction.</li><li>Publish Account 1 as first place with a 5 QAUDT bonus, leaving 5 QAUDT unused.</li></ol><p>Each step is reviewed and signed separately. Account 1 already has an accepted submission in this QA campaign. Winner claiming and returning unused funds are separate steps.</p></section>
    {!signer&&<section className={styles.panel}><h2>Connect Account 1</h2><RevampButton onClick={()=>open()}>Connect wallet</RevampButton></section>}
    {loading&&<LoadingSkeleton label="Verifying the QA code, campaign owner and test pool…" lines={3} />}
    {view?.error&&<p role="alert" className={styles.error}>{view.error}</p>}
    {data&&<section className={styles.panel}><h2>{data.title}</h2><p>Owner and fee payer: Account 1</p><p>Test pool: {data.pool?"Initialized":"Not initialized"}</p><p>QA state identity <code>{data.stateTypeHash}</code></p>{!data.canInitialize&&!data.pool&&<p>Switch to Account 1, the original campaign owner and current QA admin.</p>}{data.canInitialize&&!preview&&<RevampButton disabled={busy||loading} onClick={review}>Review empty test pool</RevampButton>}{data.pool&&<div className={styles.actions}><RevampButton asChild variant="secondary"><Link href={`/revamp/rewards/qa/${id}/tokens`}>Open QAUDT reward actions</Link></RevampButton><Link href={`/revamp/rewards/qa/${id}/token-results`}>Open QAUDT winner results</Link></div>}</section>}
    {preview&&<section className={styles.panel}><h2>{receipt?"Saved test-pool initialization":"Review empty test pool"}</h2><dl className={styles.details}><dt>Network</dt><dd>CKB Testnet</dd><dt>Campaign</dt><dd>{preview.campaignTitle}</dd><dt>New pool storage</dt><dd>{amount(preview.storageShannons)} tCKB</dd><dt>Network fee</dt><dd>{amount(preview.feeShannons)} tCKB</dd><dt>Total wallet cost</dt><dd>{amount((BigInt(preview.storageShannons)+BigInt(preview.feeShannons)).toString())} tCKB</dd><dt>Rewards funded now</dt><dd>0 QAUDT</dd><dt>Paid by</dt><dd>Account 1</dd></dl><p>This creates only the empty test pool. It uses the existing QA code deployment.</p>
      {receipt?<><p>Transaction <code>{receipt.transactionHash}</code></p><div className={styles.actions}>{receipt.phase==="signed"&&!view?.confirmed&&<RevampButton disabled={busy||loading} onClick={initialize}>Submit saved test pool</RevampButton>}<RevampButton variant="secondary" disabled={busy} onClick={check}>Check test pool confirmation</RevampButton><a href={`https://testnet.explorer.nervos.org/transaction/${receipt.transactionHash}`} target="_blank" rel="noreferrer">View initialization transaction</a><RevampButton variant="secondary" onClick={exportReceipt}>Export public test pool receipt</RevampButton></div></>:<RevampButton disabled={busy||loading||!data?.canInitialize} onClick={initialize}>Sign &amp; initialize test pool</RevampButton>}
    </section>}
    {view?.progress&&<p role="status" className={view.confirmed?styles.success:undefined}>{view.progress}</p>}
  </main></RevampSiteShell>;
}
