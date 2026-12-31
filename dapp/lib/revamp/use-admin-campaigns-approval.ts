"use client";
import {useContext} from "react";
import {QueryClientContext} from "@tanstack/react-query";
import {invalidateCampaignReads} from "@/lib/revamp/campaign-read-cache";
import {useEffect,useRef,useState} from "react";
import {ccc} from "@ckb-ccc/connector-react";
import {CampaignData} from "ssri-ckboost/types";
import {usePendingTransactions} from "@/lib/providers/pending-transaction-provider";
import {readDiscoveryProtocol,readDiscoveryCampaignExact} from "./discovery-cells";
import {makeProfileReadScope,withProfileDeadline,type ProfileReadScope} from "./profile-model";
import {isOverviewAdmin,type AdminCampaignRecord} from "./admin-overview-model";
import {readCampaignReviewRegistry} from "./admin-campaigns-model";
import {campaignRejectionFor,pendingRejectionFor} from "./admin-registry-model";
import {assertQaApprovalTransaction, isQaCampaignDecision, readQaDecisionCell} from "./qa-campaign-decision";
import {assertRecordedQaApproval, isFailedQaAttempt, verifyFailedAttempt} from "./qa-approval-compat";
import {makeAdminCampaignApprovalPlan,assertAdminCampaignApprovalPlan,assertAdminQaScope,adminCampaignPoint,parseAdminCampaignApprovals,readAdminCampaignApprovalEvidence,type AdminCampaignApprovalPlan,type PendingAdminCampaignApproval} from "./admin-campaigns-approval";
import type {useAdminCampaigns} from "./use-admin-campaigns";
const STORAGE="ckboost-revamp:admin-campaign-approvals:v1";
export type AdminCampaignApprovalOperation={phase:"checking"|"preparing"|"signing"|"verifying"|"broadcasting"|"confirming"|"waiting"|"confirmed"|"error";campaignId:string;transactionHash?:string;error?:string;detail?:string};
function saved(){try{return parseAdminCampaignApprovals(localStorage.getItem(STORAGE));}catch{return[];}}
type CampaignSource = ReturnType<typeof useAdminCampaigns>;

// The list and the detail route share the same authoritative records. A
// replacement cell, changed account, or lost access invalidates the dialog
// even if the campaign ID in the route stays the same.
function matchesCurrentReview(data: CampaignSource, plan: AdminCampaignApprovalPlan) {
 const row = data.campaigns.data?.find(candidate => candidate.id === plan.campaignId);
 if (!data.scope || !data.signer || data.access !== "allowed" || data.campaigns.error || row?.status !== "under-review" || row.pendingRejection) return false;
 try {
  assertAdminCampaignApprovalPlan(plan, data.scope, row.record);
  return true;
 } catch {
  return false;
 }
}
export function useAdminCampaignsApproval(data:ReturnType<typeof useAdminCampaigns>){
  const campaignCache = useContext(QueryClientContext);
 const[plan,setPlan]=useState<AdminCampaignApprovalPlan|null>(null),[active,setOperation]=useState<AdminCampaignApprovalOperation|null>(null),[receipts,setReceipts]=useState<PendingAdminCampaignApproval[]>(saved);
 const {confirmationTarget, scopeKey, pendingTransactions} = usePendingTransactions();
 const busy=useRef(false),current=useRef(data);current.current=data;
 // The ref excludes concurrent clicks immediately. The state also wakes the
 // new protocol session when the previous session finishes an in-flight read.
 const [requestBusy, setRequestBusy] = useState(false);
 const restoredHash = useRef<ccc.Hex|null>(null);
 const checkedFinality = useRef<ccc.Hex|null>(null);
 function setBusy(value:boolean) {
  busy.current = value;
  setRequestBusy(value);
 }
 // Refreshing after confirmation rotates the query session and briefly removes
 // the scope. Only a verified receipt can survive that transition, never a plan.
 const [confirmed, setConfirmed] = useState<{receipt:PendingAdminCampaignApproval; viewer:ccc.Hex} | null>(null);
 // Keep one live preview. Even an old event handler cannot confirm a
 // cancelled, superseded or previously consumed review.
 const reviewed = useRef<{plan: AdminCampaignApprovalPlan; session: string; registry?: ccc.OutPoint; decision?: ccc.Cell} | null>(null);
 function clearReview() {
  reviewed.current = null;
  setPlan(null);
 }
 useEffect(()=>{clearReview();setOperation(null);},[data.session]);
 const stale = !!plan && !matchesCurrentReview(data, plan);
 useEffect(() => {
  if (!stale || !plan || reviewed.current?.plan !== plan) return;
  clearReview();
  setOperation({phase:"error", campaignId:plan.campaignId, error:"The campaign or administrator changed. Review the current campaign again."});
 }, [plan, stale]);
 const scope=data.scope;let writeUnavailableReason:string|null=null;try{if(scope)assertAdminQaScope(scope);}catch(e){writeUnavailableReason=e instanceof Error?e.message:"This environment is read-only.";}
 const sameViewer = !!confirmed && !!scope && confirmed.viewer === scope.lockHash &&
  confirmed.receipt.network === scope.network && confirmed.receipt.protocolHash === scope.protocolHash;
 useEffect(() => {
  if (confirmed && (data.access === "disconnected" || data.access === "denied" || (scope && !sameViewer))) {
   setConfirmed(null);
  }
 }, [confirmed, data.access, scope, sameViewer]);
 const operation:AdminCampaignApprovalOperation|null = active ?? (
  confirmed && sameViewer && data.access === "allowed" && !writeUnavailableReason
   ? {phase:"confirmed", campaignId:confirmed.receipt.campaignId, transactionHash:confirmed.receipt.transactionHash}
   : null
 );
 const pending=scope?receipts.filter(r=>r.network===scope.network&&r.protocolHash===scope.protocolHash):[];
 function remember(receipt:PendingAdminCampaignApproval){const previous=saved();if(previous.some(r=>r.network===receipt.network&&r.protocolHash===receipt.protocolHash))throw Error("Another approval requires confirmation. Nothing new was broadcast.");const all=[...previous,receipt].slice(-50),encoded=JSON.stringify(all);localStorage.setItem(STORAGE,encoded);if(localStorage.getItem(STORAGE)!==encoded)throw Error("The approval receipt could not be durably verified. Nothing was broadcast.");setReceipts(all);}
 function forget(hash:string){const all=saved().filter(r=>r.transactionHash!==hash);try{localStorage.setItem(STORAGE,JSON.stringify(all));}catch{}setReceipts(all);}
 function sameSession(captured:CampaignSource) {
  const live=current.current;
  return captured.isCurrent() && live.session===captured.session && live.access==="allowed" &&
   live.signer===captured.signer && live.scope?.lockHash===captured.scope?.lockHash &&
   live.scope?.protocolHash===captured.scope?.protocolHash && live.scope?.network===captured.scope?.network;
 }
 async function guard(captured=current.current) {
  if(!captured.scope||!captured.signer||!sameSession(captured)||!isOverviewAdmin(captured.scope))throw Error("The Admin wallet or protocol changed. Reopen this review.");
  assertAdminQaScope(captured.scope);
  const signer=captured.signer;
  const actual=(await withProfileDeadline(()=>signer.getRecommendedAddressObj(),undefined,12_000,
   "The wallet account lookup timed out. Check your wallet connection and retry access.")).script.hash();
  if(!sameSession(captured)||actual!==captured.scope.lockHash)throw Error("The wallet account changed. Reopen this review.");
 }
 async function fresh(id:string,captured=current.current){await guard(captured);const initial=captured.scope!;return withProfileDeadline(async signal=>{const protocolCell=await readDiscoveryProtocol(initial.client,initial.protocolCell.cellOutput.type!,signal);await guard(captured);const address=await captured.signer!.getRecommendedAddressObj(),scope=makeProfileReadScope(initial.client,protocolCell,address,initial.network);if(!isOverviewAdmin(scope)||scope.protocolHash!==initial.protocolHash)throw Error("Current platform Admin access is no longer granted.");const cell=await readDiscoveryCampaignExact(scope.client,{protocolTypeHash:scope.protocolHash,campaignCodeHash:ccc.hexFrom(scope.protocol.protocol_config.script_code_hashes.ckb_boost_campaign_type_code_hash)},id,signal);if(!cell)throw Error("The campaign is unavailable. Reload before signing.");await guard(captured);const campaign:AdminCampaignRecord={id:id as ccc.Hex,cell,data:CampaignData.decode(cell.outputData)};return{scope,campaign};},undefined,20_000,"Checking the campaign and protocol timed out. Please retry.");}
 async function reviewRegistry(facts:Awaited<ReturnType<typeof fresh>>) {
  const registry = await withProfileDeadline(signal => readCampaignReviewRegistry(facts.scope, signal,true),undefined,20_000,"Checking the campaign review registry timed out. Please retry.");
  if (campaignRejectionFor(registry?.rejections, facts.campaign)) throw Error("This campaign version was rejected. Reload its current status.");
  if (pendingRejectionFor(registry?.pending,facts.campaign,facts.scope.lockHash))
    throw Error("A rejection of this campaign version is awaiting confirmation. Open the campaign to check it.");
  return registry?.outPoint;
 }
 async function preview(record: AdminCampaignRecord) {
  if (busy.current) return;
  setBusy(true);
  clearReview();
  setConfirmed(null);
  const captured = current.current;
  setOperation({phase:"checking", campaignId:record.id});
  try {
   if (saved().some(r=>r.protocolHash===captured.scope?.protocolHash && r.network===captured.scope?.network)) {
    throw Error("An approval transaction is awaiting confirmation. Check it before sending another.");
   }
   const latest = await fresh(record.id, captured);
   if (adminCampaignPoint(latest.campaign.cell)!==adminCampaignPoint(record.cell) || latest.campaign.cell.outputData!==record.cell.outputData) {
    throw Error("This campaign changed. Reload its latest details before approving.");
   }
   const registry = await reviewRegistry(latest);
   let decision: ccc.Cell | undefined;
   if (isQaCampaignDecision(latest.scope)) {
    if (!registry) throw Error("The QA decision registry is unavailable.");
    decision = await readQaDecisionCell(latest.scope,registry);
   }
   const next = makeAdminCampaignApprovalPlan(latest.scope, latest.campaign);
   await guard(captured);
   if (current.current.session !== captured.session || !matchesCurrentReview(current.current, next)) {
    throw Error("The campaign or administrator changed. Reload before reviewing.");
   }
   reviewed.current = {plan:next, session:captured.session, registry, decision};
   setPlan(next);
   setOperation(null);
   return next;
  } catch (e) {
   if (captured.isCurrent() && current.current.session===captured.session) {
    setOperation({phase:"error", campaignId:record.id, error:e instanceof Error?e.message:"Approval could not be prepared."});
   }
  } finally {
   setBusy(false);
  }
 }
 async function confirmReceipt(receipt:PendingAdminCampaignApproval, captured=current.current, restoring=false) {
  const {campaignId, transactionHash} = receipt;
  await guard(captured);
  setConfirmed(null);
  setOperation({phase:"confirming", campaignId, transactionHash});
  const client = captured.signer!.client;
  const recovering = !restoring && isFailedQaAttempt(receipt);
  const result = await withProfileDeadline(() => recovering ? client.getTransactionNoCache(transactionHash) : client.getTransaction(transactionHash), undefined, 12_000, "Checking approval confirmation timed out. Check the saved transaction again.");
  await guard(captured);
  if (recovering && (!result || result.status === "unknown" || result.status === "rejected")) {
   const latest = await fresh(campaignId,captured);
   const review = makeAdminCampaignApprovalPlan(latest.scope,latest.campaign);
   await verifyFailedAttempt(latest.scope,review,receipt,await reviewRegistry(latest));
   await guard(captured);
   const all = saved();
   if (all.filter(isFailedQaAttempt).length!==1) throw Error("The saved approval changed. Reload before continuing.");
   const key = STORAGE + ":rejected:" + transactionHash;
   const entry = JSON.stringify({receipt,reason:"UnidentifiedCells (66)",protocol:review.protocolOutPoint,campaign:review.campaignOutPoint});
   localStorage.setItem(key,entry);
   if (localStorage.getItem(key)!==entry) throw Error("Could not archive the original approval. Keep the receipt.");
   const remaining = all.filter(item => !isFailedQaAttempt(item));
   const value = JSON.stringify(remaining);
   localStorage.setItem(STORAGE,value);
   if (localStorage.getItem(STORAGE)!==value) throw Error("Could not verify the saved approvals. Reload before continuing.");
   setReceipts(remaining);
   setOperation({phase:"error",campaignId,transactionHash,error:"The previous approval failed protocol validation (66). Its receipt was archived. Review the corrected approval before signing."});
   return;
  }
  if (result?.status === "rejected") {
   if (restoring) throw Error("The node reports a rejection. Check the saved approval manually before another action.");
   forget(transactionHash);
   throw Error("The network rejected this approval transaction. Reload and review again before signing.");
  }
  // Only an active request is busy. Waiting for blocks keeps the receipt
  // locked against signing again but lets the user check the same hash.
  const wait = (detail:string) => setOperation({phase:"waiting", campaignId, transactionHash, detail});
  if (result?.status !== "committed") {
   return wait(!result || result.status === "unknown"
    ? "The network has not reported the transaction status yet."
    : "The transaction is waiting to be included in a block.");
  }
  if (result.transaction.hash() !== transactionHash) {
   throw Error("The confirmation response does not match the saved transaction body.");
  }
  if (confirmationTarget > 1) {
   let block = result.blockNumber;
   if (block == null && result.blockHash) {
    const header = await withProfileDeadline(() => client.getHeaderByHash(result.blockHash!), undefined, 12_000, "Checking approval confirmation timed out. Check the saved transaction again.");
    await guard(captured);
    if (header?.hash && header.hash !== result.blockHash) throw Error("The approval block does not match the transaction.");
    block = header?.number;
   }
   if (block == null) return wait("The transaction is in a block. Its height is not available yet.");
   const tip = await withProfileDeadline(() => client.getTipHeader(), undefined, 12_000, "Checking approval confirmation timed out. Check the saved transaction again.");
   await guard(captured);
   const confirmations = tip.number - BigInt(block) + 1n;
   if (confirmations < 1n) return wait("Waiting for the latest block height.");
   if (confirmations < BigInt(confirmationTarget)) {
    return wait(`${confirmations} of ${confirmationTarget} confirmations.`);
   }
  }
  await readAdminCampaignApprovalEvidence(captured.scope!, receipt, result);
  assertRecordedQaApproval(result.transaction, receipt);
  await guard(captured);
  const latest = await fresh(campaignId, captured);
  if (!latest.scope.protocol.campaigns_approved.some(id => ccc.hexFrom(id).toLowerCase() === campaignId)) {
   throw Error("The transaction is committed but the current protocol does not confirm this campaign's approval.");
  }
  await guard(captured);
  forget(transactionHash);
  setPlan(null);
  setOperation(null);
  setConfirmed({receipt, viewer:captured.scope!.lockHash});
  invalidateCampaignReads(campaignCache, receipt.protocolHash, {id: campaignId, membership: true});
  captured.reload();
 }
 async function approve(selected?:AdminCampaignApprovalPlan){
 const chosen=selected??plan, captured=current.current;
 if (busy.current || !chosen || reviewed.current?.plan !== chosen || reviewed.current.session !== captured.session || !captured.isCurrent()) return;
 const {registry:reviewedRegistry,decision}=reviewed.current;
 setBusy(true);
 clearReview();
 setOperation({phase:"checking",campaignId:chosen.campaignId});
 let known:PendingAdminCampaignApproval|undefined;
 try{
 if (!matchesCurrentReview(captured, chosen)) throw Error("The campaign or administrator changed. Review the current campaign again.");
 if(saved().some(r=>r.protocolHash===chosen.protocolHash&&r.network===captured.scope?.network))throw Error("A saved approval still needs confirmation. Check it before sending another.");const latest=await fresh(chosen.campaignId,captured);assertAdminCampaignApprovalPlan(chosen,latest.scope,latest.campaign);
 const registry = await reviewRegistry(latest);
 if (registry ? !reviewedRegistry?.eq(registry) : reviewedRegistry) throw Error("Campaign decisions changed. Reload before approving.");
 if (isQaCampaignDecision(latest.scope) !== !!decision || (decision && !registry))
  throw Error("The QA review scope changed. Reload before approving.");
 const target=latest.campaign.cell.outPoint;
 const dependencies=decision ? [decision.outPoint,target] : registry ? [registry,target] : [];
 const checkDecision=async(scope:ProfileReadScope)=>{
  if (decision && !(await readQaDecisionCell(scope,registry!)).outPoint.eq(decision.outPoint))
   throw Error("Another campaign decision was made. Reload before approving.");
 };
 let reviewedHash: ccc.Hex | undefined;
 const checkBody=async(tx:ccc.Transaction)=>{
  if (!decision) return;
  const hash=tx.hash();
  if (reviewedHash && hash!==reviewedHash) throw Error("The approval changed after wallet preparation. Nothing was sent.");
  await assertQaApprovalTransaction(tx,latest.scope,registry!,decision,target,chosen);
  if (tx.hash()!==hash) throw Error("The approval changed during validation. Nothing was sent.");
  reviewedHash=hash;
 };
 const check=async()=>{
  const facts=await fresh(chosen.campaignId,captured);
  assertAdminCampaignApprovalPlan(chosen,facts.scope,facts.campaign);
  if (decision) {
   await checkDecision(facts.scope);
  } else if (registry && !(await withProfileDeadline(() => facts.scope.client.getCellLive(registry),undefined,20_000,"Checking the review registry timed out."))) throw Error("Campaign decisions changed. Reload before approving.");
  if (registry) {
   const {readPendingCampaignRejection}=await import("./admin-registry-service");
   if (pendingRejectionFor(await readPendingCampaignRejection(facts.scope),facts.campaign,facts.scope.lockHash))
    throw Error("A rejection of this campaign version is awaiting confirmation. Open the campaign to check it.");
  }
  if (!matchesCurrentReview(current.current, chosen)) throw Error("The campaign or administrator changed. Review the current campaign again.");
 };
 const original=captured.signer!;
 const walletClient=original.client;let signedBytes:ccc.Hex|undefined,broadcastStarted=false;
 const assertSession=()=>{if(original.client!==walletClient||current.current.signer!==original||current.current.session!==captured.session||!captured.isCurrent())throw Error("The Admin wallet or protocol changed before broadcast. Nothing was sent.");};
 const client=new Proxy(walletClient,{get(target,key,receiver){
  const value=Reflect.get(target,key,target);
  // Keep CCC's fee validation and cache writes, but retain this proxy as its
  // receiver so the no-cache call below is checked after asynchronous fees.
  if(key==="sendTransaction")return async(...args:Parameters<ccc.Client["sendTransaction"]>)=>{
   assertSession();if(signedBytes!==undefined)throw Error("This approval already entered submission. Check its receipt; do not resend.");
   signedBytes=ccc.hexFrom(ccc.Transaction.from(args[0]).toBytes());
   setOperation({phase:"verifying",campaignId:chosen.campaignId});
   await check();assertSession();return value.apply(receiver,args);
  };
  if(key==="sendTransactionNoCache")return async(...args:Parameters<ccc.Client["sendTransactionNoCache"]>)=>{
   assertSession();if(signedBytes===undefined||broadcastStarted)throw Error("No unique fee-validated signed approval is available. Nothing was sent.");
   const actual=ccc.Transaction.fromBytes(ccc.hexFrom(ccc.Transaction.from(args[0]).toBytes()));
   if (dependencies.some(point => !actual.cellDeps.some(dep => dep.depType === "code" && dep.outPoint.eq(point)) || actual.inputs.some(input => input.previousOutput.eq(point))))
    throw Error("The campaign approval dependencies changed before submission.");
   if(ccc.hexFrom(actual.toBytes())!==signedBytes)throw Error("The signed approval body changed before broadcast. Nothing was sent.");
   await check();const{assertActorNetCapacitySpend}=await import("ssri-ckboost");
   await assertActorNetCapacitySpend(original,actual,chosen.actorLockHash);
   if (decision) {
    await checkBody(actual);
    const cycles=await withProfileDeadline(()=>walletClient.estimateCycles(actual.clone()),undefined,20_000,"Checking the signed approval timed out. Nothing was broadcast.");
    if (!(cycles>0n)) throw Error("The signed QA approval did not pass validation. Nothing was broadcast.");
    await checkDecision(latest.scope);
   }
   await guard(captured);assertSession();
   if(ccc.hexFrom(ccc.Transaction.from(args[0]).toBytes())!==signedBytes||ccc.hexFrom(actual.toBytes())!==signedBytes)throw Error("The signed approval body changed during broadcast verification. Nothing was sent.");
   const receipt:PendingAdminCampaignApproval={schema:"ckboost-admin-campaign-approval/v1",network:latest.scope.network,protocolHash:chosen.protocolHash,campaignId:chosen.campaignId,actorLockHash:chosen.actorLockHash,transactionHash:actual.hash()};
   remember(receipt);known=receipt;assertSession();broadcastStarted=true;
   setOperation({phase:"broadcasting",campaignId:chosen.campaignId,transactionHash:receipt.transactionHash});
   // Broadcast the exact copied bytes that were validated and recorded, never
   // a mutable transaction object retained by the wallet or fee calculation.
   return value.apply(target,[actual,...args.slice(1)]);
  };
  return typeof value==="function"?value.bind(target):value;
 }});
 const scopedSigner=new Proxy(original,{get(target,key,receiver){
  if(key==="client")return client;
  const value=Reflect.get(target,key,target);
  // CCC prepares the transaction asynchronously. Keep its signer implementation
  // and observe the actual signing step, even through the privileged actor guard.
  if(key==="signTransaction")return target.signTransaction.bind(receiver);
  if(key==="signOnlyTransaction")return async(...args:Parameters<ccc.Signer["signOnlyTransaction"]>)=>{
   await guard(captured);
   assertSession();
   await checkBody(ccc.Transaction.from(args[0]));
   assertSession();
   setOperation({phase:"signing",campaignId:chosen.campaignId});
   const signed=await target.signOnlyTransaction(...args);
   assertSession();
   setOperation({phase:"verifying",campaignId:chosen.campaignId});
   return signed;
  };
  if(key==="sendTransaction")return async(...args:Parameters<ccc.Signer["sendTransaction"]>)=>{
   await check();
   await checkBody(ccc.Transaction.from(args[0]));
   assertSession();
   return target.sendTransaction.apply(receiver,args);
  };
  return typeof value==="function"?value.bind(target):value;
 }});
 const{ProtocolService}=await import("@/lib/services/protocol-service");await check();const service=new ProtocolService(scopedSigner,{allowFeeRetry:false});const serviceCell=await service.getProtocolCell();if(!serviceCell.cellOutput.type?.eq(latest.scope.protocolCell.cellOutput.type!)||adminCampaignPoint(serviceCell)!==chosen.protocolOutPoint||ccc.hashCkb(serviceCell.outputData)!==chosen.protocolDataHash)throw Error("The write service resolved a different protocol. Reload before signing.");
 assertSession();
 setOperation({phase:"preparing",campaignId:chosen.campaignId});
 const txHash=dependencies.length ? await service.updateProtocol(chosen.updated, dependencies) : await service.updateProtocol(chosen.updated);
 if(!known||known.transactionHash!==txHash)throw Error("The node acknowledgement has no matching saved approval body. Inspect the existing receipt before another wallet action.");
 // The updated cell can reach the query before the original RPC acknowledges.
 if(!sameSession(captured))return;
 setPlan(null);
 setOperation({phase:"confirming",campaignId:chosen.campaignId,transactionHash:txHash});
 // CCC counts blocks after inclusion. Both the ledger and confirmReceipt count the inclusion block.
 try{await withProfileDeadline(()=>original.client.waitTransaction(txHash,Math.max(0,confirmationTarget-1),60_000,2_000),undefined,65_000);}catch{/* A read timeout never implies failure or permits an automatic resend. */}
 await confirmReceipt(known,captured);
 }catch(e){if(captured.isCurrent()&&current.current.session===captured.session)setOperation({phase:"error",campaignId:chosen.campaignId,transactionHash:known?.transactionHash,error:e instanceof Error?e.message:"Campaign approval failed."});}finally{setBusy(false);}}
 async function check(receipt:PendingAdminCampaignApproval, restoring=false) {
  if(busy.current) return;
  const captured=current.current;
  setBusy(true);
  try {
   await confirmReceipt(receipt,captured,restoring);
  } catch(e) {
   if(sameSession(captured)) setOperation({phase:"error",campaignId:receipt.campaignId,transactionHash:receipt.transactionHash,error:e instanceof Error?e.message:"Confirmation is unavailable."});
  } finally {
   setBusy(false);
  }
 }
 // The ledger can reach finality after the page's bounded wait, even if the
 // protocol query is stale. Use it only to wake a read, never as proof.
 useEffect(()=>{
  if(pending.length!==1 || plan || busy.current || !scope || !data.signer ||
     !sameSession(data) || writeUnavailableReason || !isOverviewAdmin(scope)) return;
  const [receipt]=pending;
  if(receipt.actorLockHash!==scope.lockHash ||
     (active && (active.phase!=="waiting" || active.transactionHash!==receipt.transactionHash))) return;
  const finalized = scopeKey === [scope.network,scope.protocolHash,scope.lockHash].join(":") &&
   pendingTransactions.some(tx => tx.txHash===receipt.transactionHash &&
    tx.status==="finalized" && tx.confirmations>=confirmationTarget);
  if (finalized) {
   if (checkedFinality.current===receipt.transactionHash) return;
   checkedFinality.current=receipt.transactionHash;
  } else if (active || restoredHash.current===receipt.transactionHash ||
    !scope.protocol.campaigns_approved.some(id=>ccc.hexFrom(id).toLowerCase()===receipt.campaignId)) return;
  restoredHash.current=receipt.transactionHash;
  void check(receipt,true);
 });
 return{plan:stale?null:plan,operation,pending,writeUnavailableReason,preview,approve,check,cancel:()=>{if(!busy.current)clearReview();},busy:requestBusy};
}
