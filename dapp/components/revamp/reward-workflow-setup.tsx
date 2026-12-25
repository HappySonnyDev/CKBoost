"use client";
import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import {useEffect,useState} from "react";
import Link from "next/link";
import {ccc} from "@ckb-ccc/connector-react";
import {REWARD_WORKFLOW_RELEASE} from "@/lib/revamp/reward-workflow-deployment";
import {WORKFLOW_CODE,readConfirmedRewardWorkflowCode} from "@/lib/revamp/reward-workflow-code";
import {RewardWorkflowInitialization} from "./reward-workflow-initialization";
import {RevampSiteShell} from "./site-shell";
import {RevampButton,RevampTag} from "./ui";
import styles from "./reward-qa-workspace.module.css";

export function RewardWorkflowSetup(){
  const {client}=ccc.useCcc(),[attempt,setAttempt]=useState(0);
  const [proof,setProof]=useState<{client:ccc.Client;confirmations:number}|null>(null),[error,setError]=useState<string|null>(null),[loading,setLoading]=useState(true);
  useEffect(()=>{
    let stopped=false;setLoading(true);setError(null);setProof(null);
    readConfirmedRewardWorkflowCode(client,()=>!stopped).then(result=>{if(!stopped)setProof({client,confirmations:result.confirmations});}).catch(e=>{if(!stopped)setError(e instanceof Error?e.message:"The deployed QA code could not be checked.");}).finally(()=>{if(!stopped)setLoading(false);});
    return()=>{stopped=true;};
  },[client,attempt]);
  const confirmed=proof?.client===client;
  return <RevampSiteShell><main id="revamp-main" className={styles.main}>
    <Link href="/revamp/rewards/qa" className={styles.back}>← QA reward workspace</Link><RevampTag tone="teal">Independent Testnet QA</RevampTag>
    <div className={styles.heading}><div><h1>Set up campaign rewards</h1><p>Initialize the reward pool for reviewer access, winner results and funded bonus claims.</p></div></div>
    <section className={styles.panel}><h2>1. QA contract deployed {confirmed?"✓":""}</h2>
      <p>The code deployment has already been submitted. No further deployment signature is needed.</p>
      <p>Transaction <code>{WORKFLOW_CODE.transactionHash}</code></p>
      {loading&&<LoadingSkeleton label="Verifying deployed QA code and canonical confirmations…" lines={3} />}
      {error&&<p role="alert" className={styles.error}>{error}</p>}
      {confirmed&&<p className={styles.success}>Completed · {proof.confirmations} confirmations. Continue with step 2 below.</p>}
      <div className={styles.actions}><a href={`https://testnet.explorer.nervos.org/transaction/${WORKFLOW_CODE.transactionHash}`} target="_blank" rel="noreferrer">View code deployment</a><RevampButton variant="secondary" disabled={loading} onClick={()=>setAttempt(n=>n+1)}>Recheck deployed code</RevampButton></div>
    </section>
    {confirmed?<RewardWorkflowInitialization/>:<section className={styles.panel}><h2>2. Initialize a campaign reward pool</h2><p>The initialization action becomes available after the deployed code is verified.</p></section>}
    <details className={styles.panel}><summary>Verified release details</summary><p>Contract hash <code>{REWARD_WORKFLOW_RELEASE.code.dataHash}</code></p><p>{REWARD_WORKFLOW_RELEASE.verified.nativeGroups} state checks · {REWARD_WORKFLOW_RELEASE.verified.vmGroups} CKB VM groups · {REWARD_WORKFLOW_RELEASE.verified.codecTests} codec tests</p><p>All actions use the independent Testnet QA deployment. Mainnet CKB prizes are separate organizer payments.</p></details>
  </main></RevampSiteShell>;
}
