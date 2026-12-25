"use client";

import {useEffect,useMemo,useRef,useState} from "react";
import {ccc} from "@ckb-ccc/connector-react";
import {useProtocol} from "@/lib/providers/protocol-provider";
import {currentDeployment} from "@/lib/ckb/current-deployment";
import {poolCodesFor} from "./reward-pool-deployment";
import {getIsolatedRuntime} from "@/lib/ckb/isolated-runtime.mjs";
import {getDiscoveryReadClient} from "./discovery-read-client";
import {readDiscoveryProtocol} from "./discovery-cells";
import {makeProfileReadScope,withProfileDeadline,type ProfileReadScope} from "./profile-model";
import {assertRewardsAdmin,type AdminRewardPeriod} from "./admin-rewards-model";
import {readAdminRegistry} from "./admin-registry-service";
import {findRewardPool,rewardPeriodPools} from "./reward-period-pools";
import {registryCanonical} from "./admin-registry-model";
import {buildRewardSettlementPreview,rewardSettlementConfigDigest,type RewardSettlementPreview} from "./reward-settlement-model";
import {getLeaderboardClaimPin,readPublicLeaderboardSettlement} from "./leaderboard-claims";
import {readRewardSettlementSnapshot,type RewardSettlementClaimablePoolIdentity} from "./reward-settlement-history";
import {getRewardSettlementBinding,readRewardSettlementBinding} from "./reward-settlement-binding";
import {prepareRewardSettlementTransaction,sendPreparedRewardSettlement,submitSignedRewardSettlement,readRewardSettlementLedger,readRewardSettlementReceipt,confirmRewardSettlement} from "./reward-settlement-transactions";
import type {RewardPeriodSettlementProps} from "@/components/revamp/reward-period-settlement";

type Binding=NonNullable<ReturnType<typeof getRewardSettlementBinding>>;
type Prepared=Awaited<ReturnType<typeof prepareRewardSettlementTransaction>>;
type Receipt=NonNullable<ReturnType<typeof readRewardSettlementReceipt>>;
type Ledger=Awaited<ReturnType<typeof readRewardSettlementLedger>>;
type PoolNotices={pendingPoolIds?:readonly string[]};
type State=Pick<RewardPeriodSettlementProps,"phase"|"error"|"confirmationNotice"|"transactionHash"|"preview"|"setupReady"|"setupUnavailableReason"|"settledRecord"|"storageCkbShannons"|"ledgerIncreaseShannons"|"feeShannons">&PoolNotices&{key:string;recoverable?:boolean};
const objects=new WeakMap<object,number>();let next=1;
function objectId(value:object|undefined|null){if(!value)return 0;const old=objects.get(value);if(old)return old;objects.set(value,next);return next++;}
function message(error: unknown, stage = "the reward settlement") {
  if (error instanceof Error && error.name === "DiscoveryTimeoutError") {
    return "The request timed out while checking " + stage + ".";
  }
  return error instanceof Error ? error.message : "The reward settlement could not be completed.";
}

// A full QA review includes a bounded 60 s history scan plus independent
// configuration and transaction checks. Keep setup and individual RPC limits.
function reviewDeadline(network: string | null, cell: ccc.Cell | null | undefined, fallback = 45_000) {
  const runtime = getIsolatedRuntime();
  return network === "testnet" && runtime?.network === network &&
    runtime.protocol.typeHash === cell?.cellOutput.type?.hash() ? 120_000 : fallback;
}
const digest=(value:RewardSettlementPreview)=>ccc.hashCkb(ccc.bytesFrom(registryCanonical(value),"utf8"));
const point=(cell:ccc.Cell)=>`${cell.outPoint.txHash}:${cell.outPoint.index}`;
function empty(key:string):State{return{key,phase:"idle",error:null,transactionHash:null,preview:null,setupReady:false,setupUnavailableReason:"Checking settlement setup…",settledRecord:null,storageCkbShannons:null,ledgerIncreaseShannons:null,feeShannons:null};}

/** Reviewed dependency metadata is only a pin. The history reader independently
 * proves its complete live code Cell and canonical parent before pool parsing. */
function claimablePool(scope:ProfileReadScope) {
  const runtime=getIsolatedRuntime();
  if(!runtime||runtime.network!==scope.network||runtime.protocol.typeHash!==scope.protocolHash)return undefined;
  const pins=poolCodesFor(runtime).map((pin):RewardSettlementClaimablePoolIdentity=>({
    codeHash:pin.typeHash,codeOutPoint:{txHash:pin.transactionHash,index:pin.index},codeDataHash:pin.dataHash,codeBytes:pin.contractSize,
  }));
  return pins.length===1 ? pins[0] : pins;
}
function qaWriteReason(scope:ProfileReadScope):string|null {
  const runtime=getIsolatedRuntime();
  return runtime&&scope.network==="testnet"&&runtime.protocol.typeHash===scope.protocolHash?null:"Settlement signing is limited to the explicitly configured isolated Testnet protocol.";
}

// A reload selects the first asset. Surface other receipts only by pool ID
// within the verified wallet and registry. Never start a check or a submission.
function otherReceipts(scope:ProfileReadScope,binding:Binding,root:AdminRewardPeriod,selected:string){
  return rewardPeriodPools(root).filter(pool=>{
    if(pool.id===selected)return false;
    try {
      const saved=readRewardSettlementReceipt(scope,binding,pool.id);
      return saved?.preview.configDigest===rewardSettlementConfigDigest(pool);
    } catch {
      // An unreadable sibling must not block this asset. Selecting it reports its own error.
      return false;
    }
  }).map(pool=>pool.id);
}

export function useRewardPeriodSettlement({period,enabled,sessionKey}:{period:AdminRewardPeriod|null;enabled:boolean;sessionKey:string}):RewardPeriodSettlementProps & PoolNotices {
  const signer=ccc.useSigner(),{client:walletClient,signerInfo}=ccc.useCcc(),protocol=useProtocol();
  const [revision,setRevision]=useState(0);
  const configuration=useMemo(()=>{try{const network=currentDeployment.getCurrentNetwork();return{network,client:getDiscoveryReadClient(network),error:null};}catch(error){return{network:null,client:null,error:message(error)};}},[walletClient]);
  const cell=protocol.protocolCell,cellKey=cell?`${point(cell)}:${cell.cellOutput.type?.hash()}:${ccc.hashCkb(cell.outputData)}`:"pending";
  const key=[sessionKey,objectId(signer),objectId(signer?.client),objectId(signerInfo),objectId(walletClient),objectId(configuration.client),revision,cellKey,period?.id,period?rewardSettlementConfigDigest(period):null].join(":");
  const epoch=useMemo(()=>({}),[key]),current=useRef({epoch,signer,signerClient:signer?.client,walletClient,enabled,cell,period,configuration});
  current.current={epoch,signer,signerClient:signer?.client,walletClient,enabled,cell,period,configuration};
  const [stored,setStored]=useState<State>(()=>empty(key)),state=stored.key===key?stored:empty(key);
  const busy=useRef<symbol|null>(null),review=useRef<{key:string;scope:ProfileReadScope;registryCell:ccc.Cell;binding:Binding;prepared:Prepared;saved?:Receipt;preview:RewardSettlementPreview}|null>(null);
  const unsubmitted=useRef<Receipt|null>(null);
  const controllers=useRef(new Set<AbortController>());
  const mounted=useRef(false);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;for(const controller of controllers.current)controller.abort();};},[]);
  useEffect(()=>signer?.onReplaced?.(()=>setRevision(value=>value+1)),[signer,revision]);
  const publish=(captured:typeof current.current,patch:Partial<State>)=>{if(mounted.current&&current.current.epoch===captured.epoch)setStored(previous=>({...((previous.key===key)?previous:empty(key)),...patch,key}));};
  const assertSession=(captured:typeof current.current)=>{
    if(!mounted.current||!captured.enabled||!captured.signer||!captured.cell||!captured.period||!captured.configuration.client||!captured.configuration.network||current.current.epoch!==captured.epoch||current.current.signer!==captured.signer||captured.signer.client!==captured.signerClient||current.current.walletClient!==captured.walletClient)throw new Error("The administrator wallet, protocol or reward period changed.");
  };
  async function guard(captured:typeof current.current,scope?:ProfileReadScope,signal?:AbortSignal){
    assertSession(captured);if(signal?.aborted)throw new Error("The settlement read was cancelled or expired.");const address=await withProfileDeadline(()=>captured.signer!.getRecommendedAddressObj(),signal,12_000);assertSession(captured);if(signal?.aborted)throw new Error("The settlement read was cancelled or expired.");
    if(captured.signer!.client.addressPrefix!==(captured.configuration.network==="testnet"?"ckt":"ckb")||scope&&address.script.hash()!==scope.lockHash){setRevision(value=>value+1);throw new Error("The connected wallet account or network changed. Prepare a new review.");}
    return address;
  }
  async function freshScope(captured:typeof current.current,signal:AbortSignal,expected?:ProfileReadScope){
    const address=await guard(captured,expected,signal),fresh=await readDiscoveryProtocol(captured.configuration.client!,captured.cell!.cellOutput.type!,signal);
    assertSession(captured);if(signal.aborted)throw new Error("The settlement read was cancelled or expired.");const scope=makeProfileReadScope(captured.configuration.client!,fresh,address,captured.configuration.network!);assertRewardsAdmin(scope);await guard(captured,scope,signal);return scope;
  }
  async function context(captured:typeof current.current,signal:AbortSignal,expected?:ProfileReadScope){
    const scope=await freshScope(captured,signal,expected),registry=await readAdminRegistry(scope,signal);await guard(captured,scope,signal);
    if(!registry.available||!registry.cell||!registry.data)throw new Error(registry.unavailableReason??"The reward-period Registry is unavailable.");
    const selected=findRewardPool(registry.data.periods,captured.period!.id);
    if(!selected||rewardSettlementConfigDigest(selected.period)!==rewardSettlementConfigDigest(captured.period!))throw new Error("The reward period changed. Reload its current configuration before preparing settlement.");
    const {root,period:actualPeriod}=selected;
    const binding=getRewardSettlementBinding(scope),ready=await readRewardSettlementBinding(scope);await guard(captured,scope,signal);
    let ledger:Ledger|null=null,reason=ready.unavailableReason??null;
    if(binding){try{ledger=await readRewardSettlementLedger(scope,binding,signal);await guard(captured,scope,signal);}catch(error){assertSession(captured);if(signal.aborted)throw error;reason=message(error);}}
    const writeReason=qaWriteReason(scope),claimPin=getLeaderboardClaimPin(scope),available=!!(binding&&ready.available&&ledger&&claimPin&&!writeReason);
    const receipt=binding?readRewardSettlementReceipt(scope,binding,captured.period!.id):null;
    const record=ledger?.data.records.find(row=>row.periodId===captured.period!.id);
    // A matching period alone does not prove that the local receipt was committed.
    // The verified live ledger's creator appended only the last record.
    const matchesConfig=record?.configHash===rewardSettlementConfigDigest(actualPeriod);
    const txHash=matchesConfig && ledger?.data.records.at(-1)===record ? ledger?.cell.outPoint.txHash : undefined;
    const settledRecord=record&&!receipt?{periodId:record.periodId,awardedAmount:record.awardedAmount.toString(),remainderAmount:record.remainderAmount.toString(),txHash}:null;
    const historicalRecord=settledRecord && matchesConfig && !txHash ? record : null;
    const unavailable=writeReason??reason??(!claimPin?"The independent QA leaderboard claim contract must be deployed and confirmed before publishing new rewards.":"The reviewed settlement ledger is not deployed. Configure it before signing.");
    return{scope,root,registryCell:registry.cell,binding,ledger,receipt,settledRecord,historicalRecord,setupReady:available,setupUnavailableReason:available?null:!binding?`${unavailable} This is a preview only: prior settlement mints cannot be excluded until the canonical Ledger identity is configured.`:unavailable};
  }
  function awaiting(receipt:Receipt, confirmationNotice = receipt.phase==="signed"
    ? "Signature saved. No submission attempt is recorded. Check the transaction status before continuing. Do not sign again."
    : "Submission was attempted. Check confirmation for the saved transaction. Do not sign a replacement.") {
    return {phase:"awaiting" as const, transactionHash:receipt.transactionHash, settledRecord:null, error:null, confirmationNotice,recoverable:false};
  }
  async function bounded<T>(read:(signal:AbortSignal)=>Promise<T>,milliseconds=45_000){const controller=new AbortController();controllers.current.add(controller);try{return await withProfileDeadline(read,controller.signal,milliseconds);}finally{controllers.current.delete(controller);}}
  function restoreHistoricalHash({scope,historicalRecord:record,settledRecord}:Awaited<ReturnType<typeof context>>) {
    if(!record || !settledRecord)return;
    // Show totals immediately. The optional lookup walks back to this period's
    // own append transaction and must never reopen a settled period on failure.
    void bounded(async signal=>{
      const source=await readPublicLeaderboardSettlement(scope,record.periodId,signal);
      if(signal.aborted || !source || source.record.periodId!==record.periodId ||
        source.record.configHash!==record.configHash || source.record.evidenceHash!==record.evidenceHash ||
        source.record.awardedAmount!==record.awardedAmount || source.record.remainderAmount!==record.remainderAmount)return;
      const txHash=source.transactionHash;
      setStored(previous=>previous.key===key && previous.settledRecord===settledRecord
        ? {...previous,transactionHash:txHash,settledRecord:{...settledRecord,txHash}}
        : previous);
    }).catch(()=>{/* Keep the independently verified totals if history is unavailable. */});
  }
  useEffect(()=>{
    review.current=null;unsubmitted.current=null;busy.current=null;for(const controller of controllers.current)controller.abort();controllers.current.clear();setStored(empty(key));
    const captured=current.current;
    if(!enabled||!period||!signer||!cell||protocol.isLoading||protocol.error||configuration.error)return;
    const token=Symbol();busy.current=token;publish(captured,{phase:"preparing"});
    void bounded(async signal=>{
      const latest=await context(captured,signal);
      if (busy.current !== token || signal.aborted) return;
      publish(captured,{
        pendingPoolIds:latest.setupReady && latest.binding ? otherReceipts(latest.scope,latest.binding,latest.root,period.id) : [],
        setupReady:latest.setupReady,setupUnavailableReason:latest.setupUnavailableReason,
        settledRecord:latest.settledRecord,transactionHash:latest.settledRecord?.txHash??null,phase:latest.settledRecord?"confirmed":"idle",
        ...(latest.receipt ? awaiting(latest.receipt) : {})
      });
      restoreHistoricalHash(latest);
    }).catch(error=>{
      // An interrupted setup read may finish after a replacement with the same key.
      if(busy.current===token)publish(captured,{phase:"error",setupUnavailableReason:message(error),error:message(error)});
    }).finally(()=>{if(busy.current===token)busy.current=null;});
    return()=>{
      if(busy.current===token)busy.current=null;
      for(const controller of controllers.current)controller.abort();
    };
  },[key,enabled,protocol.isLoading,protocol.error]);

  async function onPrepare(saved?:Receipt){
    if(saved && (saved!==unsubmitted.current || !state.recoverable || saved.transactionHash!==state.transactionHash))return;
    if(busy.current)return;const token=Symbol(),captured=current.current;busy.current=token;review.current=null;publish(captured,{phase:"preparing",error:null,preview:null,storageCkbShannons:null,ledgerIncreaseShannons:null,feeShannons:null});
    let stage = "the reward period and ledger";
    try{await bounded(async signal=>{
      const latest=await context(captured,signal);
      if(saved && (!latest.setupReady || !latest.binding || !latest.ledger ||
          latest.receipt?.phase!=="signed" || registryCanonical(latest.receipt)!==registryCanonical(saved) ||
          latest.ledger.data.records.some(r=>r.periodId===saved.periodId))){
        throw new Error("The saved settlement or ledger changed. Check confirmation before continuing.");
      }
      publish(captured,{setupReady:latest.setupReady,setupUnavailableReason:latest.setupUnavailableReason,settledRecord:latest.settledRecord,transactionHash:latest.receipt?.transactionHash??null});
      if(latest.settledRecord){publish(captured,{phase:"confirmed",transactionHash:latest.settledRecord.txHash??null});restoreHistoricalHash(latest);return;}
      if(latest.receipt&&!saved){publish(captured,awaiting(latest.receipt));return;}
      stage = "Points history and eligibility";
      const snapshot=await readRewardSettlementSnapshot({rankAllWallets:true,scope:latest.scope,registryCell:latest.registryCell,periodId:captured.period!.id,ledgerType:latest.binding?.ledgerTypeScript,claimablePool:claimablePool(latest.scope),...(saved?{anchor:saved.preview.anchor}:{}),signal,isCurrent:()=>{assertSession(captured);return true;}}),preview=buildRewardSettlementPreview(snapshot);
      await guard(captured,latest.scope,signal);
      stage = "the allocation, funding and network fee";
      let prepared:Prepared|null=null;
      if(latest.setupReady&&latest.binding){
        prepared=await prepareRewardSettlementTransaction({claimable:true,scope:latest.scope,signer:captured.signer!,registryCell:latest.registryCell,preview,binding:latest.binding,isCurrent:()=>{assertSession(captured);return true;},signal});
        await guard(captured,latest.scope,signal);
        if(saved && (digest(preview)!==digest(saved.preview) || prepared.transaction.hash()!==saved.transactionHash)){
          throw new Error("The current allocation, inputs or fees differ from the saved transaction. Nothing was submitted.");
        }
        review.current={key,scope:latest.scope,registryCell:latest.registryCell,binding:latest.binding,prepared,preview,saved};
      }
      publish(captured,{phase:"review",recoverable:false,preview,storageCkbShannons:prepared?.storageCkbShannons.toString()??null,ledgerIncreaseShannons:prepared?.ledgerIncreaseShannons.toString()??null,feeShannons:prepared?.feeShannons.toString()??null});
    }, reviewDeadline(captured.configuration.network, captured.cell));}
    catch(error) {
      const timeout = error instanceof Error && error.name === "DiscoveryTimeoutError";
      publish(captured, {phase:"error", error: message(error, stage) +
        (timeout ? " Retry the read-only review. No signature was requested." : "")});
    } finally {if(busy.current===token)busy.current=null;}
  }
  async function onConfirm(submitSaved=false){
    if(busy.current)return;
    const chosen=review.current;
    if(!chosen||chosen.key!==key||Boolean(chosen.saved)!==submitSaved)return;
    const token=Symbol(),captured=current.current;busy.current=token;review.current=null;
    let receipt:Receipt|null=null;
    const isCurrent=()=>{assertSession(captured);return true;};
    try{
      await guard(captured,chosen.scope);if(qaWriteReason(chosen.scope))throw new Error(qaWriteReason(chosen.scope)!);
      const existing=readRewardSettlementReceipt(chosen.scope,chosen.binding,captured.period!.id);
      if(chosen.saved){
        if(existing?.phase!=="signed" || registryCanonical(existing)!==registryCanonical(chosen.saved)){
          throw new Error("The saved signature changed. Check confirmation before continuing.");
        }
      }else if(existing){publish(captured,awaiting(existing));return;}
      const revalidate=()=>bounded(async signal=>{
        const latest=await context(captured,signal,chosen.scope);
        if(!latest.setupReady||!latest.binding||!latest.ledger||latest.settledRecord)throw new Error(latest.settledRecord?"This reward period has already been settled.":latest.setupUnavailableReason??"Settlement setup changed.");
        if(latest.binding.ledgerTypeScript.hash()!==chosen.binding.ledgerTypeScript.hash()||!latest.ledger.cell.outPoint.eq(chosen.prepared.beforeLedger.outPoint))throw new Error("The settlement ledger changed. Prepare a new review.");
        const snapshot=await readRewardSettlementSnapshot({rankAllWallets:true,scope:latest.scope,registryCell:latest.registryCell,periodId:captured.period!.id,ledgerType:latest.binding.ledgerTypeScript,claimablePool:claimablePool(latest.scope),anchor:chosen.preview.anchor,signal,isCurrent}),fresh=buildRewardSettlementPreview(snapshot);
        if(digest(fresh)!==digest(chosen.preview))throw new Error("The ranking, eligibility or reward configuration changed. Prepare a new review before signing.");
        await guard(captured,chosen.scope,signal);
      }, reviewDeadline(captured.configuration.network, captured.cell));
      publish(captured,{phase:"validating",error:null});
      const options={
        scope:chosen.scope,signer:captured.signer!,registryCell:chosen.registryCell,
        preview:chosen.preview,binding:chosen.binding,prepared:chosen.prepared,isCurrent,revalidate,
        onSigning:()=>publish(captured,{phase:"signing"}),
        onSigned:(transactionHash:ccc.Hex)=>publish(captured,{phase:"signed",transactionHash}),
        onBroadcast:(saved:Receipt)=>{receipt=saved;publish(captured,{phase:"broadcasting",transactionHash:saved.transactionHash});}
      };
      receipt=chosen.saved
        ? await submitSignedRewardSettlement({...options,receipt:chosen.saved})
        : await sendPreparedRewardSettlement(options);
      await guard(captured,chosen.scope);review.current=null;publish(captured,{phase:"confirming",transactionHash:receipt.transactionHash});
      await checkReceipt(captured,chosen.scope,chosen.binding,receipt);
    }catch(error){try{receipt=receipt??readRewardSettlementReceipt(chosen.scope,chosen.binding,captured.period!.id);}catch{/* Preserve the original receipt in its owning storage. */}publish(captured,{phase:"error",error:message(error),transactionHash:receipt?.transactionHash??chosen.saved?.transactionHash??null});}finally{if(busy.current===token)busy.current=null;}
  }
  async function checkReceipt(captured:typeof current.current,scope:ProfileReadScope,binding:Binding,receipt:Receipt){
    // Confirmation verifies the original inputs, code, frozen ranking and ledger descendants.
    // Its read budget is independent of the initial wallet and protocol lookup.
    let result:Awaited<ReturnType<typeof confirmRewardSettlement>>;
    try {
      result=await bounded(signal=>confirmRewardSettlement({
        scope,binding,receipt,signal,
        isCurrent:async()=>{
          await guard(captured,scope,signal);
          return !signal.aborted;
        },
      }),reviewDeadline(captured.configuration.network,captured.cell,30_000));
    } catch (error) {
      if (!(error instanceof Error && error.name==="DiscoveryTimeoutError")) throw error;
      publish(captured,awaiting(receipt,"Verification timed out. Your transaction is saved. Check confirmation again. No new signature is needed."));
      return;
    }
    await guard(captured,scope);
    if(result.status==="pending"||result.status==="unknown"){
      const notice = result.status==="unknown" && receipt.phase==="signed"
        ? "Signature saved. No submission attempt is recorded and the node cannot find this transaction. Keep the receipt. Do not sign again."
        : result.message;
      const recoverable=result.status==="unknown" && receipt.phase==="signed" && !qaWriteReason(scope);
      unsubmitted.current=recoverable?receipt:null;
      publish(captured,{...awaiting(receipt,notice),recoverable});
      return;
    }
    if(result.status==="rejected"){publish(captured,{phase:"error",transactionHash:receipt.transactionHash,error:result.message});return;}
    if(!result.record||result.record.periodId!==captured.period!.id)throw new Error("The confirmed transaction has no matching settlement record.");
    publish(captured,{phase:"confirmed",error:null,transactionHash:receipt.transactionHash,settledRecord:{periodId:result.record.periodId,awardedAmount:result.record.awardedAmount.toString(),remainderAmount:result.record.remainderAmount.toString(),txHash:receipt.transactionHash}});
  }
  async function onCheckConfirmation(){
    if(busy.current)return;const token=Symbol(),captured=current.current;busy.current=token;
    review.current=null;
    unsubmitted.current=null;
    publish(captured,{phase:"confirming",error:null,recoverable:false});
    try {
      const scope=await bounded(signal=>freshScope(captured,signal));
      assertSession(captured);
      const binding=getRewardSettlementBinding(scope);
      if(!binding)throw new Error("The original settlement deployment identity is unavailable.");
      const receipt=readRewardSettlementReceipt(scope,binding,captured.period!.id);
      if(!receipt)throw new Error("No saved settlement transaction is available for this wallet and period.");
      publish(captured,{phase:"confirming",error:null,transactionHash:receipt.transactionHash});
      await checkReceipt(captured,scope,binding,receipt);
    }catch(error){publish(captured,{phase:"error",error:message(error)});}finally{if(busy.current===token)busy.current=null;}
  }
  function onReset(){if(busy.current||state.transactionHash||state.settledRecord)return;review.current=null;setStored(previous=>previous.key===key?{...previous,phase:"idle",error:null,preview:null,storageCkbShannons:null,ledgerIncreaseShannons:null,feeShannons:null}:previous);}
  const saved=unsubmitted.current;
  const onReviewSigned=state.phase==="awaiting" && state.recoverable && saved ? ()=>onPrepare(saved) : undefined;
  const onSubmitSigned=state.phase==="review" && review.current?.saved ? ()=>onConfirm(true) : undefined;
  const pendingPoolIds=enabled&&state.setupReady&&!protocol.isLoading&&!protocol.error?state.pendingPoolIds:undefined;
  return{period,pendingPoolIds,network:configuration.network??undefined,phase:state.phase,error:state.error,confirmationNotice:state.phase==="awaiting"?state.confirmationNotice:null,transactionHash:state.transactionHash,preview:state.preview,setupReady:state.setupReady,setupUnavailableReason:state.setupUnavailableReason,settledRecord:state.settledRecord,storageCkbShannons:state.storageCkbShannons,ledgerIncreaseShannons:state.ledgerIncreaseShannons,feeShannons:state.feeShannons,onPrepare:()=>onPrepare(),onConfirm:()=>onConfirm(),onReviewSigned,onSubmitSigned,onCheckConfirmation,onReset};
}
