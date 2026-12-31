"use client";
import { useRewardSigning } from "./use-reward-signing";
import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import {useCallback,useEffect,useRef,useState} from "react";
import Link from "next/link";
import {ccc} from "@ckb-ccc/connector-react";
import {COMPLETION_ACCEPTANCE_ACCOUNT,readCompletionClaims,prepareCompletionClaim,describeCompletionClaim,readCompletionClaimReceipt,signCompletionClaim,broadcastCompletionClaim,checkCompletionClaim,type CompletionClaimAsset,type CompletionClaimPrepared,type CompletionClaimReceipt} from "@/lib/revamp/completion-claims";
import {RevampSiteShell} from "./site-shell";
import {RevampButton,RevampTag} from "./ui";
import { FigmaIcon } from "./figma-icon";
import styles from "./reward-qa-workspace.module.css";
type Loaded=Awaited<ReturnType<typeof readCompletionClaims>>;
type View={scope:object;confirmed?:boolean;data?:Loaded;prepared?:CompletionClaimPrepared;receipt?:CompletionClaimReceipt;error?:string;notice?:string};
const message=(e:unknown)=>e instanceof Error?e.message:"The original task reward claim failed.";
function assertSelfClient(signer: ccc.Signer, client: ccc.Client) {
  if (typeof window === "undefined" || !["http://localhost:9004", "http://127.0.0.1:9004"].includes(window.location.origin)) {
    throw Error("Open this page in the local QA workspace on port 9004.");
  }
  if (signer.client !== client || client.addressPrefix !== "ckt") throw Error("Connect the current QA Testnet wallet.");
}

function assertSelfPoints(value: CompletionClaimPrepared | CompletionClaimReceipt, actor: ccc.Hex) {
  if (value.asset !== "points") throw Error("Another asset has a saved claim. Check that receipt first.");
  if (value.actorLockHash !== actor) throw Error("The claimant changed. Refresh task rewards.");
}

function savedFor(actor: ccc.Hex, selfPoints: boolean) {
  const receipt = readCompletionClaimReceipt(actor);
  if (receipt?.asset === "ckb") throw Error("Open My profile → Rewards to check your saved tCKB claim.");
  if (selfPoints && receipt) assertSelfPoints(receipt, actor);
  return receipt;
}

function checkOwner(data: Loaded, signer: ccc.Signer, actor: ccc.Hex) {
  if (data.snapshot.signer !== signer || data.snapshot.client !== signer.client ||
      data.snapshot.lockHash !== actor || data.actor.hash() !== actor || data.points.claimantLockHash !== actor) {
    throw Error("The claimant changed. Refresh task rewards.");
  }
}

export function CompletionClaims({ selfPoints = false }: { selfPoints?: boolean } = {}) {
 const signer=ccc.useSigner(),{client,open}=ccc.useCcc(),[attempt,setAttempt]=useState(0),[state,setState]=useState<View|null>(null),[busy,setBusy]=useState(false),[loading,setLoading]=useState(false);
 const active=useRef({signer,client,attempt,selfPoints}),mounted=useRef(true),running=useRef(false);
 if(active.current.signer!==signer||active.current.client!==client||active.current.attempt!==attempt||active.current.selfPoints!==selfPoints)active.current={signer,client,attempt,selfPoints};
 const scope=active.current,current=useCallback(()=>mounted.current&&active.current===scope,[scope]),view=state?.scope===scope?state:null,data=view?.data,receipt=view?.receipt,preview=receipt??view?.prepared;
 const signing = useRewardSigning(scope);
 const allowed = !!data && (selfPoints ? data.actor.hash() === data.points.claimantLockHash : data.actor.hash() === COMPLETION_ACCEPTANCE_ACCOUNT);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useEffect(() => {
   let stopped = false;
   const guard = () => !stopped && current();
   setState({scope});
   setLoading(Boolean(signer));
   void (async () => {
     try {
       if (!signer) return;
       if (selfPoints) assertSelfClient(signer, client);
       const actor = (await signer.getRecommendedAddressObj()).script.hash();
       if (!guard()) return;
       const saved = savedFor(actor, selfPoints);
       setState({scope, receipt:saved ?? undefined});
       const data = await readCompletionClaims(signer, guard);
       if (selfPoints) checkOwner(data, signer, actor);
       if (guard()) setState(previous => ({...previous, scope, data}));
     } catch (e) {
       if (guard()) setState(previous => ({...previous, scope, error:message(e)}));
     } finally {
       if (guard()) setLoading(false);
     }
   })();
   return () => { stopped = true; };
 }, [scope, signer, selfPoints, client, current]);

 async function run(fn: () => Promise<void>) {
   if (running.current || !current()) return;
   running.current = true;
   setBusy(true);
   signing.show("preparing");
   setState(previous => ({...previous, scope, error:undefined}));
   try {
     if (selfPoints) {
       if (!signer) throw Error("Connect the current QA Testnet wallet.");
       assertSelfClient(signer, client);
       const actor = (await signer.getRecommendedAddressObj()).script.hash();
       if (!current()) return;
       if (actor !== (data?.actor.hash() ?? receipt?.actorLockHash)) {
         setState({scope, error:"The claimant changed. Refresh task rewards."});
         return;
       }
       if (data) checkOwner(data, signer, actor);
       if (preview) assertSelfPoints(preview, actor);
     }
     await fn();
   } catch (e) {
     if (current()) {
       let saved: CompletionClaimReceipt | null = null;
       try {
         if (signer) {
           const actor = (await signer.getRecommendedAddressObj()).script.hash();
           if (!selfPoints || actor === data?.actor.hash()) saved = savedFor(actor, selfPoints);
         }
       } catch { /* Preserve the primary recovery error. */ }
       if (current()) setState(previous => ({...previous, scope, receipt:saved ?? previous?.receipt, error:message(e), notice:undefined}));
     }
   } finally {
     running.current = false;
     if (mounted.current) setBusy(false);
   }
 }

 function review(asset: CompletionClaimAsset) {
   void run(async () => {
     if (!signer || !data || !allowed || (selfPoints && asset !== "points")) return;
     const actor = data.actor.hash();
     const saved = savedFor(actor, selfPoints);
     if (saved) {
       setState({scope,data,receipt:saved,error:"Check the saved original claim before another asset."});
       return;
     }
     setState({scope,data,notice:"Preparing the original reward claim without signing…"});
     const prepared = await prepareCompletionClaim(signer, asset, current);
     if (selfPoints) {
       assertSelfPoints(prepared, actor);
       if (prepared.amountUnits !== data.points.totalAmount.toString()) throw Error("Your available points changed. Refresh task rewards.");
     }
     if (current()) setState({scope,data,prepared,notice:"Review the exact reward, recipient and storage cost before signing."});
   });
 }

 function submit() {
   void run(async () => {
     if (!signer || !allowed || !preview) return;
     const actor = (await signer.getRecommendedAddressObj()).script.hash();
     if (!current()) return;
     if (selfPoints) assertSelfPoints(preview, actor);
     let saved = savedFor(actor, selfPoints);
     if (saved && (!receipt || saved.transactionHash !== receipt.transactionHash)) {
       setState({scope,data,receipt:saved});
       throw Error("A saved claim appeared after review. Check its receipt first.");
     }
     if (!saved) {
       if (!view?.prepared) throw Error("Review this original task reward claim first.");
       if (selfPoints) setState({scope,data,prepared:view.prepared,notice:"Confirm your task points claim in your wallet."});
       saved = await signCompletionClaim(signer, view.prepared, current, undefined, signing.wallet);
       if (!current()) return;
       if (selfPoints) assertSelfPoints(saved, actor);
       setState({scope,data,receipt:saved});
     }
     if (saved.phase === "signed") {
       if (selfPoints) setState({scope,data,receipt:saved,notice:"Your signature is saved. Submitting the claim…"});
       signing.show("submitting");
       saved = await broadcastCompletionClaim(signer, actor, current);
     }
     if (current()) setState({scope,data,receipt:saved,notice:selfPoints
       ? "Claim submitted. Check confirmation to refresh your points."
       : "Claim submitted. Check confirmation before claiming the other asset."});
   });
 }

 function confirm() {
   void run(async () => {
     if (!receipt) return;
     if (selfPoints) setState({scope,data,receipt,notice:"Checking confirmation…"});
     signing.show("confirming");
     const result = await checkCompletionClaim(client, receipt, current, localStorage);
     if (!current()) return;
     if (result.status !== "confirmed" || !(result.confirmations >= 6)) {
       const status = result.status === "confirmed" ? "pending" : result.status;
       setState(previous=>({...previous,scope,notice:`${status} · ${result.confirmations}/6 confirmations. Keep the saved claim receipt.`}));
       return;
     }
     // Confirmation archived this receipt. A failed balance read must not restore it.
     setState({scope,notice:"Claim confirmed. Refreshing task rewards…"});
     const next = signer ? await readCompletionClaims(signer, current) : data;
     if (selfPoints && next && signer) checkOwner(next, signer, receipt.actorLockHash);
     if (current()) setState({scope,data:next,confirmed:true,notice:selfPoints
       ? `Claim confirmed. Received ${pointLabel(receipt.amountUnits)}.`
       : `${receipt.amountUnits} ${receipt.asset==="points"?"Points":"QAUDT"} claim confirmed. The recipient balances are refreshed.`});
   });
 }

 function pointLabel(amount: string) { return amount + (amount === "1" ? " point" : " points"); }
 function save(){if(!receipt)return;const url=URL.createObjectURL(new Blob([JSON.stringify(receipt,null,2)],{type:"application/json"})),a=document.createElement("a");a.href=url;a.download="original-task-claim.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 let description:ReturnType<typeof describeCompletionClaim>|null=null,previewError:string|undefined;try{if(preview)description=describeCompletionClaim(preview);}catch(e){previewError=message(e);}
 return <RevampSiteShell><main id="revamp-main" className={styles.main} data-personal-points={selfPoints || undefined}>
  {signing.progress("Claim task rewards", busy, receipt, view?.confirmed, view?.error)}
  <Link className={styles.back} href="/revamp/rewards/qa">← QA reward workspace</Link><RevampTag tone="teal">Independent Testnet QA</RevampTag>
  <div className={styles.heading}>
    <div><h1>{selfPoints ? "Claim your task points" : "Claim original task rewards"}</h1>
      <p>{selfPoints ? "Collect approved task points for your connected Testnet wallet." : "Account 2 acceptance · Approved task rewards, paid separately by asset."}</p>
    </div>
    <RevampButton variant="secondary" disabled={busy||loading} onClick={()=>setAttempt(n=>n+1)}>Refresh task rewards</RevampButton>
  </div>
  <p>{selfPoints ? "This claim includes your available task points across all QA campaigns. Winner bonuses are separate." : "These are the original fixed completion rewards. Claim Points first, confirm it, then claim QAUDT. Already tested winner bonuses use their separate reward pool."}</p>
  {!signer&&<RevampButton onClick={()=>open()}>Connect wallet</RevampButton>}{loading&&<p><LoadingSkeleton label="Loading current original reward pools and recipient token cells…" lines={3}/></p>}
  {(view?.error||previewError)&&<p role="alert" className={styles.error}>{view?.error??previewError}</p>}{!busy&&view?.notice&&<p role="status">{view.notice}</p>}
  {data && selfPoints && !preview && <section className={styles.panel}>
    <h2>Available to claim</h2>
    <span className={styles.points}><FigmaIcon name="trophy" size={20} />{pointLabel(data.points.totalAmount.toString())}</span>
    {data.points.totalAmount > 0n ? <div className={styles.actions}>
      <RevampButton disabled={busy||loading||!allowed} onClick={()=>review("points")}>Review Points claim</RevampButton>
    </div> : <p>No unclaimed task points for this wallet.</p>}
  </section>}
  {!selfPoints&&data&&<>{!allowed&&<p>Switch to Account 2, the contributor wallet ending gp89, for this acceptance case.</p>}<div className={styles.grid}>{(["points","qaudt"]as const).map(asset=><section className={styles.panel} key={asset}><h2>{asset==="points"?"Points":"QAUDT"} task rewards</h2><p>Available: {data[asset].totalAmount.toString()} {asset==="points"?"Points":"QAUDT"}</p><p>Original pools: {data[asset].cells.length}</p>{data[asset].totalAmount>0n?(!preview&&<RevampButton disabled={busy||loading||!allowed} onClick={()=>review(asset)}>Review {asset==="points"?"Points":"QAUDT"} claim</RevampButton>):<p>No unclaimed {asset==="points"?"Points":"QAUDT"} task rewards for this wallet.</p>}</section>)}</div></>}
  {preview&&description&&!previewError&&<section className={styles.panel} aria-label="Original task claim review"><h2>{receipt?"Saved original task claim":`Review ${description.asset} claim`}</h2><dl className={styles.details}><dt>Reward</dt><dd>{selfPoints ? pointLabel(preview.amountUnits) : `${preview.amountUnits} ${description.asset}`}</dd><dt>Recipient</dt><dd><code>{description.address}</code></dd><dt>Reward pools</dt><dd>{description.poolCount}</dd><dt>New token storage</dt><dd>{ccc.fixedPointToString(BigInt(preview.newStorageShannons))} tCKB</dd><dt>Network fee</dt><dd>{ccc.fixedPointToString(BigInt(preview.feeShannons))} tCKB</dd><dt>New wallet cost</dt><dd>{ccc.fixedPointToString(BigInt(preview.newStorageShannons)+BigInt(preview.feeShannons))} tCKB</dd></dl><p>Original pool storage and other contributors’ allocations are preserved. This transfers already earned tokens; it does not award the task again.</p>{receipt?<><p>Transaction <code>{receipt.transactionHash}</code></p><div className={styles.actions}>{receipt.phase==="signed"&&allowed&&<RevampButton disabled={busy} onClick={submit}>Submit saved original claim</RevampButton>}<RevampButton disabled={busy} variant="secondary" onClick={confirm}>Check task claim confirmation</RevampButton><RevampButton variant="secondary" onClick={save}>Save public claim receipt</RevampButton><a href={`https://testnet.explorer.nervos.org/transaction/${receipt.transactionHash}`} target="_blank" rel="noreferrer">View claim transaction</a></div></>:<div className={styles.actions}><RevampButton disabled={busy||loading||!allowed} onClick={submit}>Confirm &amp; sign {description.asset} claim</RevampButton><RevampButton disabled={busy} variant="secondary" onClick={()=>setState({scope,data})}>Back</RevampButton></div>}</section>}
 </main></RevampSiteShell>;
}
