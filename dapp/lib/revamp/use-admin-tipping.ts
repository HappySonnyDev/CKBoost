"use client";

import {useEffect,useMemo,useRef,useState} from "react";
import {useTipDeadline} from "./use-tip-deadline";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {useAdminTabSession} from "./admin-tab-session";
import {ccc,ssri} from "@ckb-ccc/connector-react";
import {ConnectedTypeID,TippingData} from "ssri-ckboost/types";
import {useProtocol} from "@/lib/providers/protocol-provider";
import {usePendingTransactions} from "@/lib/providers/pending-transaction-provider";
import {currentDeployment} from "@/lib/ckb/current-deployment";
import {deploymentManager} from "@/lib/ckb/deployment-manager";
import {getDiscoveryReadClient} from "./discovery-read-client";
import {readAdminTipProtocolFresh} from "./admin-tipping-protocol";
import {makeProfileReadScope,withProfileDeadline,type ProfileReadScope} from "./profile-model";
import {isOverviewAdmin} from "./admin-overview-model";
import {assertAdminQaScope} from "./admin-campaigns-approval";
import {createContributorSigner} from "./contributor-transaction";
import {observeAdminTransactionAttempt} from "./admin-pending-transaction";
import {checkAdminTipSettings,readAdminRegistry,readPendingAdminTipSettings,readProtocolAdminRegistry,saveAdminTipSettings} from "./admin-registry-service";
import {readAdminUsers} from "./admin-users-model";
import {readAdminTipCapability,makeAdminTipExecutionPolicy} from "./admin-tipping-capability";
import type {AdminTippingExecutionPolicy} from "@/lib/services/tipping-service";
import {resolveProtocolTipRecipient,TipRecipientUserNotFoundError} from "./admin-tip-recipient";
import {adminTipAssets,assertTippingAdmin,assertTippingProtocolScope,assertProtocolTipSupport,isProtocolTipApprover,buildProtocolTipRows,buildAdminTipRows,canonicalAdminTipAsset,readAdminTipDepositDelta,legacyTipSettings,makeAdminTipData,canChooseAdminTipExpiration,adminTipExpirationTag,type AdminTipAuthorization,readAdminTipHistory,readAdminTipPool,readAdminTips,readProtocolTip,readProtocolTipPool,readProtocolTipHistory,tipShortfalls,tipRewardLabel,minimumTipDeposit,validateTipSettingsDraft,type AdminTipDraft,type AdminTipRow,type AdminTipSettingsDraft} from "./admin-tipping-model";
import {parseRewardAmount,formatRewardAmount,type AdminRewardsAsset} from "./admin-rewards-model";
import {confirmAdminTipReceipt,TipConfirmationPending,type TipReadStage,parseAdminTipReceipt,makeAdminTipReceipt,inspectInvalidAdminTipReceipt,type AdminTipPendingReceipt,type AdminTipInvalidCapacityProof} from "./admin-tipping-confirmation";

const ids=new WeakMap<object,number>();let next=0;
function identity(value:object|null|undefined){if(!value)return 0;const old=ids.get(value);if(old)return old;const id=++next;ids.set(value,id);return id;}
const message=(error:unknown)=>error instanceof Error?error.message:"The tipping operation could not be completed.";
type Receipt=AdminTipPendingReceipt;
type ExpirationReview={seconds:string;createdAt:bigint;registry:ccc.Cell;dataHex:ccc.Hex};
type TipWriteReview={purpose:"manage";expiry?:ExpirationReview}|{purpose:"support";expiresAt:number|null};
function assertReviewedExpiration(scope:ProfileReadScope,review:ExpirationReview,authorization:AdminTipAuthorization,at=BigInt(Date.now())){
  adminTipExpirationTag(scope,review.seconds,authorization);
  const cell=authorization.registry.cell!;
  if(!cell.outPoint.eq(review.registry.outPoint)||cell.outputData!==review.registry.outputData)throw new Error("The proposal expiration policy changed. Review it again.");
  const seconds=BigInt(review.seconds);
  if(at<review.createdAt||seconds>0n&&at>=review.createdAt+seconds*1000n)throw new Error("The reviewed proposal expired or has an invalid creation time. Review it again.");
}
// Compare the complete reviewed metadata (including the unique tag) both at
// wallet entry and on the actual transaction returned for broadcast.
function assertExpirationOutput(scope:ProfileReadScope,review:ExpirationReview,tx:ccc.Transaction){
  const codeHash=ccc.hexFrom(scope.protocol.protocol_config.script_code_hashes.ckb_boost_tipping_type_code_hash);
  const indices=tx.outputs.flatMap((output,i)=>output.type?.codeHash===codeHash?[i]:[]);
  if(indices.length!==1||tx.outputsData[indices[0]]!==review.dataHex||!tx.cellDeps.some(dep=>dep.depType==="code"&&dep.outPoint.eq(review.registry.outPoint)))
    throw new Error("The reviewed proposal, expiration or policy dependency changed. Review it again.");
}
type TipWriteStage="Current protocol verification"|"Registry verification"|"Contract code verification"|"Transaction construction"|"Wallet preparation, signing or submission"|"Saving the public transaction receipt"|"Transaction broadcast"|"Transaction confirmation"|"Confirmed transaction verification";
type TipWriteStep=<T>(stage:TipWriteStage,read:()=>Promise<T>)=>Promise<T>;
const directWriteStep:TipWriteStep=(_stage,read)=>read();
function writeError(stage:TipWriteStage,error:unknown):Error {
  const detail=message(error),cancelled=error instanceof Error&&["AbortError","TimeoutError","DiscoveryTimeoutError"].includes(error.name)||/signal is aborted|operation was aborted|timed out/i.test(detail);
  return new Error(cancelled?`${stage} did not finish because a request timed out or was cancelled. No transaction was automatically resent.`:`${stage}: ${detail}`,{cause:error});
}
const pendingInMemory=new Map<string,Receipt>();
const tipLabel=(action:string)=>action.startsWith("fund:")?"Add funds":
  action.startsWith("create:")?"Submit tip proposal":"Proposal approval";
const sameReceipt=(a:Receipt,b:Receipt)=>JSON.stringify(a)===JSON.stringify(b);
function readPendingTip(key:string):Receipt|null {
  const memory=pendingInMemory.get(key);let raw:string|null=null;
  try{raw=typeof localStorage!=="undefined"?localStorage.getItem(key):null;}catch(error){if(memory)return memory;throw error;}
  const saved=raw?parseAdminTipReceipt(raw):null;
  if(memory&&saved&&!sameReceipt(memory,saved))throw new Error("Conflicting tipping receipts exist. Inspect both before signing again.");
  return memory??saved;
}
function clearPendingTip(key:string,saved:Receipt){
  const latest=readPendingTip(key);if(!latest||!sameReceipt(latest,saved))throw new Error("The saved tipping receipt changed. Nothing was cleared.");
  if(typeof localStorage==="undefined")throw new Error("Receipt storage is unavailable. The pending receipt is retained.");
  const raw=localStorage.getItem(key);if(raw&&!sameReceipt(parseAdminTipReceipt(raw),saved))throw new Error("The stored tipping receipt changed. Nothing was cleared.");
  localStorage.removeItem(key);if(localStorage.getItem(key)!==null)throw new Error("The pending receipt could not be removed. Inspect the saved diagnostic before another action.");
  pendingInMemory.delete(key);
}

export function useAdminTipping({tipId,historyRequested=false}:{tipId?:string;historyRequested?:boolean}={}) {
  const signer=ccc.useSigner(),{client:walletClient,signerInfo,open}=ccc.useCcc(),protocol=useProtocol(),queryClient=useQueryClient(),{confirmationTarget,register,remove,pendingTransactions}=usePendingTransactions();
  // A saved diagnostic may have failed before dispatch. Checking it must not
  // create a submitted entry in the shared monitor.
  const trackedHash=(hash:string)=>pendingTransactions?.find(tx=>tx.txHash===hash)?.txHash;
  const [revision,setRevision]=useState(0),[operation,setOperation]=useState<{
    key:string;
    phase:"preparing"|"signing"|"validating"|"submitting"|"confirming"|"waiting"|"confirmed"|"invalid"|"error";
    transactionHash?:string;
    error?:string;
    waiting?:TipReadStage;
    notice?:string;
    proposalId?:string;
  }|null>(null);
  const [pending,setPending]=useState<{key:string;receipt:Receipt|null;error:string|null}>({key:"",receipt:null,error:null});
  const [capacityArchive,setCapacityArchive]=useState<{key:string;proof:AdminTipInvalidCapacityProof}|null>(null);
  const busy=useRef(false);
  const configuration=useMemo(()=>{try{const network=currentDeployment.getCurrentNetwork();return {network,client:getDiscoveryReadClient(network),error:null};}catch(error){return {network:null,client:null,error:message(error)};}},[walletClient]);
  const protocolCell=protocol.protocolCell,protocolKey=protocolCell?`${protocolCell.cellOutput.type?.hash()}:${protocolCell.outPoint.txHash}:${protocolCell.outPoint.index}:${ccc.hashCkb(protocolCell.outputData)}`:"pending";
  // CCC can replace an account in place. Never reuse the previous account's
  // cached role or history, including after a remount with the same signer.
  const tabSession=useAdminTabSession();
  const connection=useMemo(()=>({signer,signerInfo,walletClient,revision}),[signer,signerInfo,walletClient,revision]);
  useEffect(()=>tabSession?undefined:signer?.onReplaced?.(()=>setRevision(value=>value+1)),[tabSession,signer,revision]);
  const session=[identity(tabSession??connection),revision,identity(configuration.client),configuration.network,protocolKey,tipId??"manage"].join(":"),currentSession=useRef(session);currentSession.current=session;
  const rootKey=["revamp-admin-tipping",session] as const,enabled=Boolean(signer&&protocolCell&&configuration.client&&configuration.network&&!protocol.isLoading&&!protocol.error);
  const scopeQuery=useQuery<ProfileReadScope,Error>({queryKey:[...rootKey,"scope"],enabled,retry:false,staleTime:30_000,queryFn:({signal})=>withProfileDeadline(async()=>{if(!signer||!protocolCell||!configuration.client||!configuration.network)throw new Error("Connect an Admin wallet.");const address=await signer.getRecommendedAddressObj();if(currentSession.current!==session)throw new Error("The wallet changed.");return makeProfileReadScope(configuration.client,protocolCell,address,configuration.network);},signal,12_000)});
  const scope=enabled?scopeQuery.data??null:null,isAdmin=Boolean(scope&&isOverviewAdmin(scope)),detailMode=Boolean(tipId),baseError=protocol.error??configuration.error??(scopeQuery.error?message(scopeQuery.error):null);
  const current=useRef({session,scope,signer});current.current={session,scope,signer};
  const receiptKey=scope?`ckboost:admin-tip-pending:${scope.network}:${scope.protocolHash}:${scope.lockHash}`:null;
  useEffect(()=>{if(!receiptKey)return;try{setPending({key:receiptKey,receipt:readPendingTip(receiptKey),error:null});}catch(error){setPending({key:receiptKey,receipt:null,error:message(error)});}},[receiptKey,session]);
  async function guard(captured=current.current,adminOnly=false){if(!captured.signer||!captured.scope||current.current.session!==captured.session||current.current.signer!==captured.signer)throw new Error("The wallet or protocol changed.");assertTippingProtocolScope(captured.scope);if(adminOnly)assertTippingAdmin(captured.scope);const address=await captured.signer.getRecommendedAddressObj();if(current.current.session!==captured.session||address.script.hash()!==captured.scope.lockHash){if(current.current.session===captured.session)setRevision(value=>value+1);throw new Error("The wallet account changed. Reload Tipping.");}return address;}
  async function freshScope(captured=current.current){await guard(captured);const {cell,client}=await readAdminTipProtocolFresh(captured.scope!);const address=await guard(captured);const fresh=makeProfileReadScope(client,cell,address,captured.scope!.network);if(fresh.protocolHash!==captured.scope!.protocolHash||fresh.lockHash!==captured.scope!.lockHash)throw new Error("The wallet or protocol changed.");return fresh;}
  async function guarded<T>(read:(signal:AbortSignal)=>Promise<T>,signal?:AbortSignal,milliseconds=20_000){const captured=current.current;return withProfileDeadline(async active=>{await guard(captured);const result=await read(active);await guard(captured);return result;},signal,milliseconds);}
  const key=[...rootKey,scope?.protocolHash,scope?.lockHash] as const;
  const mayReadPolicy=Boolean(scope&&(isAdmin||detailMode));
  const registryKey=[...key,"settings"] as const;
  const settingsReceiptKey=[...key,"settings-receipt"] as const;
  const canReadReceipt=Boolean(scope?.network==="testnet"&&isAdmin&&!detailMode);
  const settingsReceipt=useQuery({queryKey:settingsReceiptKey,enabled:canReadReceipt,retry:false,
    networkMode:"always",refetchOnWindowFocus:false,
    queryFn:({signal})=>readPendingAdminTipSettings(scope!,signal)});
  const settingsPendingHash=canReadReceipt?settingsReceipt.data??null:null;
  const settingsReceiptError=canReadReceipt&&settingsReceipt.error?message(settingsReceipt.error):null;
  const checkApproverOnReturn=detailMode&&!isAdmin;
  const registryQuery=useQuery({queryKey:registryKey,enabled:mayReadPolicy,retry:false,staleTime:30_000,
    refetchOnWindowFocus:checkApproverOnReturn?"always":false,
    refetchOnMount:checkApproverOnReturn?"always":true,
    queryFn:({signal})=>guarded(active=>isAdmin?readAdminRegistry(scope!,active):readProtocolAdminRegistry(scope!,active),signal)});
  const capabilityQuery=useQuery({queryKey:[...key,"paired-capability",registryQuery.dataUpdatedAt],enabled:Boolean(mayReadPolicy&&registryQuery.isSuccess),retry:false,staleTime:30_000,refetchOnWindowFocus:false,queryFn:({signal})=>guarded(active=>readAdminTipCapability(scope!,registryQuery.data!,active),signal)});
  const tipCapability=mayReadPolicy?capabilityQuery.data??null:null;
  const policyVerified=registryQuery.isSuccess&&capabilityQuery.isSuccess;
  const isApprover=Boolean(detailMode&&scope&&policyVerified&&tipCapability&&isProtocolTipApprover(scope,registryQuery.data,tipCapability));
  const allowed=isAdmin||isApprover,canManage=isAdmin;
  const error=baseError??(!isAdmin&&detailMode?(registryQuery.error?message(registryQuery.error):capabilityQuery.error?message(capabilityQuery.error):null):null);
  const roleChecking=Boolean(detailMode&&!isAdmin&&scope&&(registryQuery.isPending||registryQuery.isSuccess&&capabilityQuery.isPending));
  const access=!signer?"disconnected":error?"error":!scope||roleChecking?"checking":allowed?"allowed":"denied";
  const recordsQuery=useQuery({queryKey:[...key,"records",tipId??"all"],enabled:allowed,retry:false,staleTime:30_000,refetchOnWindowFocus:true,queryFn:({signal})=>guarded(active=>isAdmin?readAdminTips(scope!,tipId,active):readProtocolTip(scope!,tipId!,active),signal)});
  const poolQuery=useQuery({queryKey:[...key,"pool"],enabled:allowed,retry:false,staleTime:30_000,refetchOnWindowFocus:true,queryFn:({signal})=>guarded(active=>isAdmin?readAdminTipPool(scope!,active):readProtocolTipPool(scope!,active),signal)});
  const peopleQuery=useQuery({queryKey:[...key,"people"],enabled:allowed&&isAdmin,retry:false,staleTime:60_000,refetchOnWindowFocus:false,queryFn:({signal})=>guarded(async active=>new Map((await readAdminUsers(scope!,active)).map(user=>[user.lockHash,{lockHash:user.lockHash,name:user.displayName,address:user.address}])),signal)});
  const settings=scope?(registryQuery.data?.available&&tipCapability?.available?registryQuery.data.data!.tipping:legacyTipSettings(scope)):null;
  const expirationAuthorization=scope&&canManage&&policyVerified&&tipCapability&&
    canChooseAdminTipExpiration(scope,{registry:registryQuery.data,capability:tipCapability})
    ?{registry:registryQuery.data,capability:tipCapability}:undefined;
  let rows:AdminTipRow[]|null=null,recordsError=recordsQuery.error?message(recordsQuery.error):null;
  try{if(allowed&&scope&&recordsQuery.data&&!recordsError&&settings)rows=(isAdmin?buildAdminTipRows:buildProtocolTipRows)(scope,recordsQuery.data,settings,peopleQuery.data);}catch(error){recordsError=message(error);}
  const [, setNow] = useState(0);
  useTipDeadline(rows, setNow);
  const selected=tipId?rows?.find(row=>row.id===tipId.toLowerCase())??null:null;
  const historyQuery=useQuery({queryKey:[...key,"history",selected?.id,selected?.cell.outPoint.txHash],enabled:Boolean(allowed&&selected&&historyRequested),retry:false,staleTime:120_000,refetchOnWindowFocus:false,queryFn:({signal})=>guarded(active=>isAdmin?readAdminTipHistory(scope!,selected!,active):readProtocolTipHistory(scope!,selected!,active),signal,25_000)});
  async function supportAuthorization(fresh:ProfileReadScope,step:TipWriteStep=directWriteStep):Promise<AdminTipAuthorization>{
    const registry=await step("Registry verification",()=>withProfileDeadline(signal=>isOverviewAdmin(fresh)?readAdminRegistry(fresh,signal):readProtocolAdminRegistry(fresh,signal)));
    const capability=await step("Contract code verification",()=>withProfileDeadline(signal=>readAdminTipCapability(fresh,registry,signal)));
    if(!isOverviewAdmin(fresh)&&(!detailMode||!isProtocolTipApprover(fresh,registry,capability))){
      // The write checks the live policy independently of the visible page.
      // Discard the old approval controls too if access was withdrawn.
      if(current.current.session===session&&current.current.scope?.lockHash===fresh.lockHash){
        queryClient.setQueryData(registryKey,registry);
      }
      throw new Error("This wallet is not a current verified tip approver. Reload permissions before endorsing.");
    }
    return {registry,capability};
  }
  async function refreshConfirmedTip(scope:ProfileReadScope){
    await Promise.all([
      queryClient.invalidateQueries({queryKey:["revamp-admin-tipping"]}),
      queryClient.invalidateQueries({queryKey:["revamp-admin-overview"]}),
      queryClient.invalidateQueries({
        queryKey:["revamp-public-tipping",scope.network,scope.protocolHash],
        predicate:query=>["records","pool","history","proposal-grant"].includes(String(query.queryKey[4])),
      }),
    ]);
  }
  // Both the original submission and a saved receipt go through the same
  // read-only proof. Only this read is eligible for automatic retries.
  async function verifySaved(captured:typeof current.current, fresh:ProfileReadScope, key:string, saved:Receipt, afterConfirmation=false) {
    return withProfileDeadline(signal=>confirmAdminTipReceipt(fresh,saved,{
      confirmationTarget,signal,afterConfirmation,
      assertCurrent:async()=>{await guard(captured);},
      beforeAttempt:()=>{
        const latest=readPendingTip(key);
        if(!latest||!sameReceipt(latest,saved))throw new Error("The saved tipping receipt changed. Nothing was cleared.");
      },
      onWaiting:waiting=>{
        if(current.current.session===captured.session)
          setOperation(previous=>previous?.key===captured.session && previous.phase==="confirming" ? {...previous,waiting} : previous);
      },
    }),undefined,25_000,"Confirmation check timed out. Your receipt is saved. Check again without resubmitting.");
  }
  async function write(action:string,send:(fresh:ProfileReadScope,safe:ccc.Signer,authorization:AdminTipAuthorization|null,step:TipWriteStep)=>Promise<string>,verify:"create"|((fresh:ProfileReadScope,transaction:ccc.Transaction)=>Promise<ccc.Hex>),review:TipWriteReview={purpose:"manage"}):Promise<ccc.Hex>{
    const {purpose}=review,expiry=review.purpose==="manage"?review.expiry:undefined;
    function assertSupportOpen(){
      if(review.purpose==="support"&&review.expiresAt!==null&&Date.now()>=review.expiresAt)
        throw new Error("This proposal expired before submission. Reload the proposal to see its current status.");
    }
    const captured=current.current;await guard(captured,purpose==="manage");assertAdminQaScope(captured.scope!);if(busy.current)throw new Error("A tipping transaction is already in progress.");busy.current=true;
    const receiptKey=`ckboost:admin-tip-pending:${captured.scope!.network}:${captured.scope!.protocolHash}:${captured.scope!.lockHash}`;
    let stage:TipWriteStage="Current protocol verification";
    // Successful nested guards restore the surrounding stage. A rejected read
    // keeps its precise stage for the shared error and its original cause.
    const step:TipWriteStep=async(next,read)=>{const previous=stage;stage=next;const result=await read();stage=previous;return result;};
    try{
      let receipt:Receipt|null=readPendingTip(receiptKey);
      const recovering=Boolean(receipt);
      if(receipt&&receipt.action!==action)throw new Error(`Confirm the previous tipping transaction before another action: ${receipt.transactionHash}`);
      if(!receipt){assertSupportOpen();setOperation({key:captured.session,phase:"preparing"});const fresh=await step("Current protocol verification",()=>freshScope(captured));assertAdminQaScope(fresh);if(purpose==="manage")assertTippingAdmin(fresh);const authorization=purpose==="support"||expiry?await supportAuthorization(fresh,step):null;await guard(captured);stage="Transaction construction";const {guardPrivilegedActorSigner,assertActorNetCapacitySpend}=await import("ssri-ckboost");
        const check=()=>step("Current protocol verification",async()=>{const latest=await freshScope(captured);assertAdminQaScope(latest);if(purpose==="manage")assertTippingAdmin(latest);if(latest.protocolCell.outPoint.txHash!==fresh.protocolCell.outPoint.txHash||latest.protocolCell.outPoint.index!==fresh.protocolCell.outPoint.index||ccc.hashCkb(latest.protocolCell.outputData)!==ccc.hashCkb(fresh.protocolCell.outputData))throw new Error("The protocol changed during transaction preparation. Review again.");
          if(authorization){const current=await supportAuthorization(latest,step),before=authorization.registry.cell,after=current.registry.cell;if(expiry)assertReviewedExpiration(latest,expiry,current);if(Boolean(before)!==Boolean(after)||before&&after&&(!before.outPoint.eq(after.outPoint)||ccc.hashCkb(before.outputData)!==ccc.hashCkb(after.outputData)))throw new Error("The tip registry changed during transaction preparation. Review again.");}await guard(captured);assertSupportOpen();
        });
        const remember=(actual:ccc.Transaction)=>{
          const next=makeAdminTipReceipt(action,actual),existing=readPendingTip(receiptKey);
          if(existing&&!sameReceipt(existing,next)||receipt&&!sameReceipt(receipt,next))
            throw new Error("Another tipping body or receipt is already saved. Confirm it before another submission.");
          const first=!receipt;
          receipt=next;
          pendingInMemory.set(receiptKey,next);
          if(current.current.session===captured.session){
            setPending({key:receiptKey,receipt:next,error:null});
            setOperation({key:captured.session,phase:"submitting",transactionHash:next.transactionHash});
          }
          if(typeof localStorage==="undefined")throw new Error("Public receipt storage is unavailable. Submission was blocked; the actual body remains in memory.");
          localStorage.setItem(receiptKey,JSON.stringify(next));
          const stored=localStorage.getItem(receiptKey);
          if(!stored||!sameReceipt(parseAdminTipReceipt(stored),next))throw new Error("The actual public receipt could not be durably verified. Submission was blocked; inspect the retained body.");
          return first;
        };
        const observed=observeAdminTransactionAttempt(captured.signer!,async actual=>{
          // Wallet signing has returned. Leave the wallet step before the final
          // protocol checks, but only expose an ID once the receipt is retained.
          if(current.current.session===captured.session)setOperation({key:captured.session,phase:purpose==="support"?"validating":"submitting"});
          const exact=ccc.Transaction.fromBytes(actual.toBytes());await check();if(expiry)assertExpirationOutput(fresh,expiry,exact);await assertActorNetCapacitySpend(captured.signer!,exact,fresh.lockHash);await guard(captured);
          // Keep the last wallet/deadline check next to recording and dispatch.
          // An async wait after saving could strand a receipt for an expired vote.
          assertSupportOpen();
          stage="Saving the public transaction receipt";
          const first=remember(exact);
          exact.outputs.forEach((output,index)=>{
            const required=ccc.CellOutput.from({lock:output.lock,type:output.type},exact.outputsData[index]).capacity;
            if(output.capacity<required)throw new Error(`Actual signed output ${index} has ${output.capacity} shannons but requires ${required}. Submission stopped without changing the body; inspect and archive the saved diagnostic.`);
          });
          if(purpose==="manage")await guard(captured);
          // All preflight checks passed. The observer now dispatches this exact
          // body, so a lost node acknowledgement must retain its hash.
          stage="Transaction broadcast";
          if(first)register(exact.hash(),{label:tipLabel(action)});
        });
        const walletEntry=new Proxy(observed,{get(target,key,receiver){
          if(key==="sendTransaction")return async(...args:Parameters<ccc.Signer["sendTransaction"]>)=>{await guard(captured);assertSupportOpen();if(expiry)assertExpirationOutput(fresh,expiry,ccc.Transaction.from(args[0]));stage="Wallet preparation, signing or submission";if(current.current.session===captured.session)setOperation({key:captured.session,phase:"signing"});return target.sendTransaction.apply(receiver,args);};
          return Reflect.get(target,key,receiver);
        }});
        const safe=guardPrivilegedActorSigner(createContributorSigner(walletEntry,check,()=>{}),fresh.lockHash);
        const transactionHash=await send(fresh,safe,authorization,step),recorded=readPendingTip(receiptKey);if(!/^0x[0-9a-f]{64}$/.test(transactionHash)||!recorded||recorded.schema!=="ckboost-admin-tip-pending/v2"||recorded.transactionHash!==transactionHash)throw new Error("The node acknowledgement has no matching durably captured public transaction. Inspect the existing receipt before another wallet action.");receipt=recorded;
      }
      if(!receipt)throw new Error("The tipping submission receipt is unavailable. Inspect it before signing again.");
      stage="Transaction confirmation";await guard(captured);
      const monitored=recovering?trackedHash(receipt.transactionHash):receipt.transactionHash;
      setOperation({key:captured.session,phase:"confirming",transactionHash:monitored});
      const confirmation=await captured.signer!.client.waitTransaction(receipt.transactionHash,confirmationTarget,300_000,2000);if(!confirmation)throw new Error("The tipping transaction is awaiting confirmation. Retry confirmation before signing again.");
      stage="Confirmed transaction verification";
      await guard(captured);
      let result:ccc.Hex;
      let fresh:ProfileReadScope;
      if(verify==="create"){
        fresh=await freshScope(captured);
        assertTippingAdmin(fresh);
        result=(await verifySaved(captured,fresh,receiptKey,receipt,true)).result;
      }else{
        const response=await captured.scope!.client.getTransaction(receipt.transactionHash);
        if(!response||response.status!=="committed"||response.blockNumber==null||response.transaction.hash()!==receipt.transactionHash)
          throw new Error("The confirmed tipping transaction has not been independently verified yet.");
        fresh=await freshScope(captured);
        result=await verify(fresh,response.transaction);
      }
      await guard(captured);
      if(!monitored)register(receipt.transactionHash,{label:tipLabel(action)});
      clearPendingTip(receiptKey,receipt);setPending({key:receiptKey,receipt:null,error:null});setOperation({key:captured.session,phase:"confirmed",transactionHash:receipt.transactionHash});
      await refreshConfirmedTip(fresh);return result;
    }catch(error){
      if(error instanceof TipConfirmationPending && verify==="create"){
        if(current.current.session===captured.session)setOperation({key:captured.session,phase:"waiting",waiting:error.stage,transactionHash:pendingInMemory.get(receiptKey)?.transactionHash,notice:error.message});
        throw error;
      }
      const failure=writeError(stage,error),attempted=pendingInMemory.get(receiptKey);const detail=attempted?`${failure.message} Pending transaction: ${attempted.transactionHash}. Retry confirmation before signing again.`:failure.message;if(current.current.session===captured.session)setOperation(previous=>({key:captured.session,phase:"error",transactionHash:attempted?.transactionHash??previous?.transactionHash,error:detail}));throw new Error(detail,{cause:error});}finally{busy.current=false;}
  }
  async function checkPendingConfirmation(expected?:Receipt):Promise<string>{
    const captured=current.current;await guard(captured);if(busy.current)throw new Error("A tipping operation is already in progress.");busy.current=true;
    const key=`ckboost:admin-tip-pending:${captured.scope!.network}:${captured.scope!.protocolHash}:${captured.scope!.lockHash}`;let receipt:Receipt|null=null;
    try{
      receipt=readPendingTip(key);if(!receipt)throw new Error("No saved tipping transaction is awaiting confirmation.");
      if(expected&&!sameReceipt(receipt,expected))throw new Error("The saved tipping receipt changed. Nothing was cleared.");
      const monitored=trackedHash(receipt.transactionHash);
      setPending({key,receipt,error:null});setOperation({key:captured.session,phase:"confirming",transactionHash:monitored});
      const fresh=await freshScope(captured),saved=receipt;
      const confirmed=await verifySaved(captured,fresh,key,saved);
      await guard(captured);
      if(!monitored)register(saved.transactionHash,{label:tipLabel(saved.action)});
      clearPendingTip(key,saved);setPending({key,receipt:null,error:null});setOperation({key:captured.session,phase:"confirmed",transactionHash:saved.transactionHash,proposalId:confirmed.kind==="create"?confirmed.result:undefined});
      await refreshConfirmedTip(fresh);return confirmed.result;
    }catch(error){
      if(current.current.session===captured.session){
        const key=captured.session,transactionHash=receipt?.transactionHash;
        setOperation(error instanceof TipConfirmationPending && receipt?.action.startsWith("create:")
          ? {key,phase:"waiting",transactionHash,waiting:error.stage,notice:error.message}
          : {key,phase:"error",transactionHash,error:message(error)});
      }
      throw error;
    }finally{busy.current=false;}
  }
  async function archiveInvalidPending(publicTransactionText?:string):Promise<AdminTipInvalidCapacityProof>{
    const captured=current.current;await guard(captured);if(busy.current)throw new Error("A tipping operation is already in progress.");busy.current=true;
    const key=`ckboost:admin-tip-pending:${captured.scope!.network}:${captured.scope!.protocolHash}:${captured.scope!.lockHash}`;let saved:Receipt|null=null;
    try{
      saved=readPendingTip(key);if(!saved)throw new Error("No saved tipping transaction is available for inspection.");
      setOperation({key:captured.session,phase:"confirming",transactionHash:trackedHash(saved.transactionHash)});
      const fresh=await freshScope(captured),proof=await withProfileDeadline(signal=>inspectInvalidAdminTipReceipt(fresh,saved!,publicTransactionText,{signal,assertCurrent:async()=>{await guard(captured);}}),undefined,25_000);
      await guard(captured);const latest=readPendingTip(key);if(!latest||!sameReceipt(latest,saved))throw new Error("The saved tipping receipt changed during inspection. Nothing was cleared.");
      if(proof.schema!=="ckboost-admin-tip-invalid-capacity/v1"||proof.network!==fresh.network||proof.protocolTypeHash!==fresh.protocolHash||proof.walletLockHash!==fresh.lockHash||proof.action!==saved.action||proof.transactionHash!==saved.transactionHash||proof.diagnosticReceipt.action!==saved.action||proof.diagnosticReceipt.transactionHash!==saved.transactionHash)throw new Error("The diagnostic belongs to another wallet, protocol or saved body. Nothing was cleared.");
      if(typeof localStorage==="undefined")throw new Error("Diagnostic storage is unavailable. The pending receipt is retained.");
      const archiveKey=`ckboost:admin-tip-invalid-capacity:${fresh.network}:${fresh.protocolHash}:${fresh.lockHash}:${saved.transactionHash}`,encoded=JSON.stringify(proof),old=localStorage.getItem(archiveKey);
      if(old!==null&&old!==encoded){const previous:unknown=JSON.parse(old);if(!previous||typeof previous!=="object"||Array.isArray(previous)||!["unknown","rejected"].includes((previous as {nodeStatus?:string}).nodeStatus??"")||!["unknown","rejected"].includes(proof.nodeStatus)||JSON.stringify({...previous,nodeStatus:proof.nodeStatus})!==encoded)throw new Error("A different diagnostic already exists for this hash. The pending receipt is retained.");}
      // A retry may observe unknown→rejected after the archive succeeded but
      // receipt removal failed. Preserve the first archive byte-for-byte;
      // every field except those two permitted node statuses must be identical.
      const durable=old??encoded;if(old===null)localStorage.setItem(archiveKey,encoded);if(localStorage.getItem(archiveKey)!==durable)throw new Error("The public diagnostic could not be durably verified. The pending receipt is retained.");
      await guard(captured);clearPendingTip(key,saved);setPending({key,receipt:null,error:null});setCapacityArchive({key,proof});setOperation({key:captured.session,phase:"invalid",transactionHash:saved.transactionHash});remove(saved.transactionHash);return proof;
    }catch(error){if(current.current.session===captured.session)setOperation({key:captured.session,phase:"error",transactionHash:saved?.transactionHash,error:message(error)});throw error;}finally{busy.current=false;}
  }
  async function service(fresh:ProfileReadScope,safe:ccc.Signer,row?:AdminTipRow,policy?:AdminTippingExecutionPolicy|null){
    const names=[ ["ckboostTippingType","ckb_boost_tipping_type_code_hash"], ["ckboostProtocolLock","ckb_boost_protocol_lock_code_hash"], ["ckboostFundingLock","ckb_boost_funding_lock_code_hash"] ] as const;
    for(const [name,field] of names){const deployed=deploymentManager.getContractCodeHash(fresh.network,name);if(deployed!==ccc.hexFrom(fresh.protocol.protocol_config.script_code_hashes[field]))throw new Error("The local write deployment differs from this protocol. Writes are blocked.");}
    const outPoint=deploymentManager.getContractOutPoint(fresh.network,"ckboostTippingType");if(!outPoint)throw new Error("Tipping executable is unavailable.");
    const {Tipping}=await import("ssri-ckboost"),{TippingService}=await import("@/lib/services/tipping-service");
    const script=row?.cell.cellOutput.type??ccc.Script.from({codeHash:ccc.hexFrom(fresh.protocol.protocol_config.script_code_hashes.ckb_boost_tipping_type_code_hash),hashType:"type",args:ccc.hexFrom(ConnectedTypeID.encode({type_id:`0x${"00".repeat(32)}`,connected_key:fresh.protocolHash}))});
    return new TippingService(safe,new Tipping(outPoint,script,fresh.protocolCell,{executor:new ssri.ExecutorJsonRpc(process.env.NEXT_PUBLIC_SSRI_EXECUTOR_URL||"http://127.0.0.1:9091/")}),fresh.protocolCell,policy??undefined,{allowFeeRetry:false,...(policy?{resolveRecipientLock:async(hash:ccc.Hex)=>{try{return await resolveProtocolTipRecipient(fresh,hash);}catch(error){if(error instanceof TipRecipientUserNotFoundError)return null;throw error;}}}:{})});
  }
  async function approve(row:AdminTipRow){const expiresAt=row.expiresAt;if(!isAdmin&&(!detailMode||row.id!==tipId?.toLowerCase()))throw new Error("Tip approver access is limited to this exact proposal detail.");return write(`support:${row.id}:${row.cell.outPoint.txHash}:${row.cell.outPoint.index}`,async(fresh,safe,authorization,step)=>{
    if(!isOverviewAdmin(fresh)&&(!detailMode||row.id!==tipId?.toLowerCase()))throw new Error("Tip approver access is limited to this exact proposal detail.");
    const actual=(await (isOverviewAdmin(fresh)?readAdminTips(fresh,row.id):readProtocolTip(fresh,row.id)))[0];if(!actual||actual.cell.outPoint.txHash!==row.cell.outPoint.txHash||actual.cell.outPoint.index!==row.cell.outPoint.index||ccc.hashCkb(actual.cell.outputData)!==ccc.hashCkb(row.cell.outputData))throw new Error("The proposal changed after review. Reload it before approving.");
    const {registry,capability}=authorization!;assertProtocolTipSupport(fresh,actual,registry,capability);
    const policy=await step("Contract code verification",()=>makeAdminTipExecutionPolicy(fresh,registry));if(registry.available&&!policy)throw new Error("This registry requires its paired, verified tipping contract and SDK upgrade before approvals can resume.");
    const settings=policy?registry.data!.tipping:legacyTipSettings(fresh),latest=buildProtocolTipRows(fresh,[actual],settings)[0];
    if(!["pending","endorsing"].includes(latest.status)||latest.supporters.includes(fresh.lockHash))throw new Error("This proposal can no longer receive this wallet's approval.");
    if(latest.expiresAt!==expiresAt)throw new Error("The proposal expiration changed. Review the current deadline before signing.");
    if(latest.requiredApprovals!==row.requiredApprovals)throw new Error("Approval requirements changed. Refresh the proposal and review it again before signing.");
    if(!policy&&latest.rewards.some(reward=>reward.asset.kind==="udt"))throw new Error("UDT payouts require the reviewed tipping contract upgrade. Nothing was signed.");
    if(latest.supporters.length+1>=latest.requiredApprovals){const shortages=tipShortfalls(latest,await (isOverviewAdmin(fresh)?readAdminTipPool(fresh):readProtocolTipPool(fresh)));if(shortages.length)throw new Error(`Insufficient funding: ${shortages.map(tipRewardLabel).join(", ")}`);}
    const data=TippingData.decode(actual.cell.outputData);data.supporter_lock_hashes.push(fresh.lockHash);data.status=data.supporter_lock_hashes.length>=latest.requiredApprovals?"granted":"approved";if(data.status==="granted")data.granted_at=policy?.declaredAtMs??BigInt(Date.now());
    return (await service(fresh,safe,latest,policy)).updateTipping(data);
  },async(fresh,tx)=>{if(!tx.inputs.some(input=>input.previousOutput.eq(row.cell.outPoint)))throw new Error("The approval transaction did not consume the reviewed proposal.");const outputs=tx.outputs.flatMap((output,index)=>output.type?.eq(row.cell.cellOutput.type!)?[index]:[]);if(outputs.length!==1)throw new Error("The approval output is ambiguous.");const next=TippingData.decode(tx.outputsData[outputs[0]]),before=TippingData.decode(row.cell.outputData);if(next.supporter_lock_hashes.length!==before.supporter_lock_hashes.length+1||before.supporter_lock_hashes.some((value,index)=>ccc.hexFrom(value)!==ccc.hexFrom(next.supporter_lock_hashes[index]))||ccc.hexFrom(next.supporter_lock_hashes.at(-1)!)!==fresh.lockHash)throw new Error("The approval does not prove this wallet's single new endorsement.");const immutable={...next,supporter_lock_hashes:before.supporter_lock_hashes,status:before.status,granted_at:before.granted_at};if(ccc.hexFrom(TippingData.encode(immutable))!==row.cell.outputData)throw new Error("The approval changed unrelated proposal data.");const actual=(await (isOverviewAdmin(fresh)?readAdminTips(fresh,row.id):readProtocolTip(fresh,row.id)))[0];if(!actual||!actual.data.supporter_lock_hashes.some(value=>ccc.hexFrom(value)===fresh.lockHash))throw new Error("The approval is not yet confirmed and indexed. Retry confirmation.");return actual.id;},{purpose:"support",expiresAt});}
  async function createProposal(input:AdminTipDraft){
    const captured=current.current,draft={...input,rewards:input.rewards.map(reward=>({...reward}))},seconds=draft.expirationSeconds;
    await guard(captured,true);
    const data=await makeAdminTipData(captured.scope!,draft,Date.now(),expirationAuthorization);
    await guard(captured,true);
    const createdAt=ccc.numFrom(data.metadata.creation_timestamp);
    const expiry=seconds===undefined?undefined:{seconds,createdAt,registry:expirationAuthorization!.registry.cell!,dataHex:ccc.hexFrom(TippingData.encode(data))};
    const fingerprint=ccc.hashCkb(TippingData.encode({...data,metadata:{...data.metadata,creation_timestamp:0n}}));
    return write(`create:${fingerprint}`,async(fresh,safe,authorization,step)=>{
      const actual=await makeAdminTipData(fresh,draft,Number(createdAt),authorization??undefined);
      if(expiry&&ccc.hexFrom(TippingData.encode(actual))!==expiry.dataHex)throw new Error("The proposal changed after review.");
      const registry=authorization?.registry??await step("Registry verification",()=>readAdminRegistry(fresh));
      const policy=await step("Contract code verification",()=>makeAdminTipExecutionPolicy(fresh,registry));
      if(expiry){
        if(!policy||!authorization)throw new Error("The verified community expiration policy is unavailable. Review it again.");
        assertReviewedExpiration(fresh,expiry,authorization,policy.declaredAtMs);
      }
      if(actual.rewards.udt_assets.length&&!policy)throw new Error("UDT proposals require the reviewed tipping contract upgrade before publication.");
      return (await service(fresh,safe,undefined,policy)).updateTipping(actual);
    },"create",{purpose:"manage",expiry});}
  async function fund(inputAsset:AdminRewardsAsset,amount:string){
    const captured=current.current;
    await guard(captured,true);
    const asset=canonicalAdminTipAsset(captured.scope!,inputAsset),raw=parseRewardAmount(amount,asset.decimals);
    if(asset.kind==="points")throw new Error("Points are minted through approved rewards and cannot be deposited here.");
    return write(`fund:${asset.id}:${raw}`,async(fresh,safe)=>{
      const supported=canonicalAdminTipAsset(fresh,asset);
      if(supported.kind==="ckb"){
        const minimum=minimumTipDeposit(fresh);
        if(raw<minimum)throw new Error(`The minimum pool deposit is ${formatRewardAmount(minimum,8)} CKB. Enter a new amount.`);
      }
      const handler=await service(fresh,safe);
      return supported.kind==="ckb"?handler.fundProtocolWithCKB(raw):handler.fundProtocolWithUDT([{udt_script:supported.typeScript!,amount:raw}]);
    },async(fresh,tx)=>{
      const delta=await readAdminTipDepositDelta(fresh,tx,asset);
      if(delta!==raw)throw new Error("The confirmed pool deposit does not match the reviewed amount.");
      await readAdminTipPool(fresh);
      return tx.hash();
    });
  }
  async function runSettings(draft:AdminTipSettingsDraft|null,reviewed=settings):Promise<string>{
    const captured=current.current;
    await guard(captured,true);
    if(captured.session!==session||captured.scope?.lockHash!==scope?.lockHash)throw new Error("The wallet or protocol changed.");
    if(busy.current)throw new Error("A tipping operation is already in progress.");
    if(!canReadReceipt||settingsReceipt.isPending||settingsReceiptError)throw new Error(settingsReceiptError??"Reload the tip settings receipt first.");
    if(draft&&settingsPendingHash)throw new Error("Check the saved tip settings transaction before signing again.");
    if(!draft&&!settingsPendingHash)throw new Error("No saved tip settings transaction to check.");
    let progressHash:string|undefined=draft?undefined:settingsPendingHash??undefined;
    const progress=(phase:"preparing"|"wallet"|"submitting"|"confirming"|"confirmed")=>{
      if(current.current.session===captured.session)
        setOperation({key:captured.session,phase:phase==="wallet"?"signing":phase,transactionHash:progressHash});
    };
    busy.current=true;
    progress(draft?"preparing":"confirming");
    try {
      const fresh=await freshScope(captured);
      assertTippingAdmin(fresh);
      assertAdminQaScope(fresh);
      const checkCurrent=async()=>{await guard(captured,true);};
      let transactionHash:string;
      if(!draft){
        const result=await checkAdminTipSettings(fresh,captured.signer!,settingsPendingHash!,checkCurrent);
        if(result.transactionHash!==settingsPendingHash)throw new Error("The saved tip settings transaction changed. Reload the receipt.");
        transactionHash=result.transactionHash;
      }else{
        if(!reviewed)throw new Error("Reload tip settings before editing.");
        const registry=await readAdminRegistry(fresh),capability=await readAdminTipCapability(fresh,registry);
        if(!capability.available)throw new Error(capability.unavailableReason!);
        if(!registry.available)throw new Error(registry.unavailableReason!);
        const next=validateTipSettingsDraft(draft,reviewed);
        const result=await saveAdminTipSettings(fresh,captured.signer!,next,checkCurrent,reviewed,{
          onStage:progress,
          onPending:hash=>{
            progressHash=hash;
            // The registry has completed its final checks at this boundary.
            // A lost acknowledgement may never reach the confirming stage.
            register(hash,{label:"Save tip settings"});
            if(current.current.session===session)queryClient.setQueryData(settingsReceiptKey,hash);
          },
        });
        transactionHash=result.transactionHash;
      }
      await checkCurrent();
      queryClient.setQueryData<ccc.Hex|null>(settingsReceiptKey,hash=>hash===transactionHash?null:hash);
      await Promise.all([
        queryClient.invalidateQueries({queryKey:["revamp-admin-tipping"],predicate:query=>query.queryKey[2]===fresh.protocolHash&&query.queryKey.at(-1)==="settings"}),
        queryClient.invalidateQueries({queryKey:["revamp-public-tipping",fresh.network,fresh.protocolHash],predicate:query=>query.queryKey.at(-1)==="registry"}),
      ]);
      await checkCurrent();
      progress("confirmed");
      return transactionHash;
    } catch (error) {
      if(current.current.session===captured.session)
        setOperation({key:captured.session,phase:"error",error:message(error)});
      throw error;
    } finally {busy.current=false;}
  }
  const saveSettings=(draft:AdminTipSettingsDraft,reviewed=settings)=>runSettings(draft,reviewed);
  const checkSettingsConfirmation=()=>runSettings(null);
  async function walletBalance(asset:AdminRewardsAsset){const captured=current.current;await guard(captured,true);if(!captured.scope)throw new Error("Connect your wallet.");asset=canonicalAdminTipAsset(captured.scope,asset);const fresh=captured.scope;
    const cells=(await readProfilePagesLocal(fresh,asset)).filter(cell=>cell.cellOutput.lock.eq(fresh.walletLock));await guard(captured);return cells.reduce((sum,cell)=>asset.kind==="ckb"?sum+(!cell.cellOutput.type&&cell.outputData==="0x"?cell.cellOutput.capacity:0n):sum+(cell.cellOutput.type?.eq(asset.typeScript!)&&ccc.bytesFrom(cell.outputData).length===16?ccc.numLeFromBytes(cell.outputData):0n),0n);}
  const supportUnavailableReason=selected&&!isAdmin&&!selected.supporters.length?"The first approval must be given by a current platform Admin.":!allowed?"This wallet is not a current platform Admin or verified tip approver.":null;
  const canApprove=Boolean(allowed&&selected&&!supportUnavailableReason&&["pending","endorsing"].includes(selected.status)&&!selected.supporters.includes(scope!.lockHash));
  return {access,error,isAdmin,canManage,canApprove,detailMode,scope:allowed?scope:null,supportUnavailableReason,pendingReceipt:pending.key===receiptKey?pending.receipt:null,pendingReceiptError:pending.key===receiptKey?pending.error:null,archivedCapacityDiagnostic:capacityArchive?.key===receiptKey?capacityArchive.proof:null,checkPendingConfirmation,archiveInvalidPending,rows:allowed?rows:null,recordsLoading:allowed&&(recordsQuery.isPending||recordsQuery.isFetching),recordsError:allowed?recordsError:null,selected,
    pool:allowed&&!poolQuery.error?poolQuery.data??null:null,poolLoading:allowed&&(poolQuery.isPending||poolQuery.isFetching),poolError:allowed&&poolQuery.error?message(poolQuery.error):null,
    adminLockHashes:scope&&isAdmin?scope.protocol.protocol_config.admin_lock_hash_vec.map(hash=>ccc.hexFrom(hash)):[],
    canChooseExpiration:Boolean(expirationAuthorization),
    settingsPendingHash,settingsReceiptError,checkSettingsConfirmation,
    settingsChecking:canManage&&(registryQuery.isPending||registryQuery.isSuccess&&capabilityQuery.isPending||canReadReceipt&&settingsReceipt.isPending),
    settingsReadError:registryQuery.error?message(registryQuery.error):capabilityQuery.error?message(capabilityQuery.error):null,
    assets:scope?adminTipAssets(scope):[],settings,settingsAvailable:Boolean(canManage&&policyVerified&&registryQuery.data.available&&tipCapability?.available),settingsUnavailableReason:tipCapability?.unavailableReason??registryQuery.data?.unavailableReason??"Loading settings…",
    history:historyRequested&&!historyQuery.error?historyQuery.data??null:null,historyLoading:historyRequested&&(historyQuery.isPending||historyQuery.isFetching),historyError:historyQuery.error?message(historyQuery.error):null,
    scopeKey:`${scope?.network??"pending"}:${scope?.protocolHash??"pending"}:${scope?.lockHash??"disconnected"}:${tipId??"manage"}`,viewerLockHash:scope?.lockHash??null,people:allowed&&isAdmin?peopleQuery.data??new Map():new Map(),operation:operation?.key===session?operation:null,
    approve,createProposal,fund,saveSettings,walletBalance,resolveApprover:async(method:"address"|"hash",value:string)=>{const captured=current.current;await guard(captured,true);if(method==="hash"){if(!/^0x[0-9a-f]{64}$/i.test(value.trim())||/^0x0{64}$/i.test(value.trim()))throw new Error("Enter a complete nonzero 32-byte lock hash.");return {lockHash:value.trim().toLowerCase(),address:null as string|null};}const address=await ccc.Address.fromString(value.trim(),captured.scope!.client);await guard(captured,true);return {lockHash:address.script.hash(),address:address.toString() as string|null};},onConnect:open,onRetry:()=>{setRevision(value=>value+1);void protocol.refreshProtocolData().catch(()=>{});},onRefresh:()=>{if(allowed){void recordsQuery.refetch();void poolQuery.refetch();}if(mayReadPolicy)void registryQuery.refetch();if(canReadReceipt)void settingsReceipt.refetch();},onRefreshHistory:()=>{if(allowed&&selected)void historyQuery.refetch();}};
}
async function readProfilePagesLocal(scope:ProfileReadScope,asset:AdminRewardsAsset){const {readProfilePages}=await import("./profile-model");return readProfilePages(scope,{script:scope.walletLock,scriptType:"lock",scriptSearchMode:"exact",withData:true,...(asset.kind!=="ckb"?{filter:{script:asset.typeScript!}}:{})},`admin-tip-wallet:${scope.protocolHash}:${scope.lockHash}:${asset.id}`);}
