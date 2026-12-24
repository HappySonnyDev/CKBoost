import {ccc} from "@ckb-ccc/connector-react";
import type {WorkflowDeploymentStorage} from "./reward-workflow-deployment";
import {workflowCheck as check,workflowCurrent as current} from "./reward-workflow-code";
import {registerPendingTransaction} from "@/lib/pending-transactions";

export interface WorkflowActionIdentity {
  campaignTypeId:string;actorLockHash:ccc.Hex;transactionHash:ccc.Hex;transactionHex:ccc.Hex;
}
export type WorkflowActionPhase="signed"|"broadcast-attempted";
type Guard=()=>boolean;
type StorageChange=readonly [string,string|null];
export interface WorkflowSignedStorage extends WorkflowDeploymentStorage {
  commit?(changes:readonly StorageChange[]):Promise<void>;
}

function commitStorage(storage:WorkflowSignedStorage,changes:readonly StorageChange[]){
  if(storage.commit)return storage.commit(changes);
  for(const [key,value] of changes){
    if(value===null)storage.removeItem(key);
    else storage.setItem(key,value);
  }
}

/** Shared transport for guarded QA actions. Each action supplies a closed body
 * validator and fresh chain checks; this layer never chooses state changes. */
export function createWorkflowSignedAction<P extends WorkflowActionIdentity,R extends WorkflowActionIdentity&{schema:string;phase:WorkflowActionPhase}>(definition:{
  receiptSchema:R["schema"];key:(id:string,actor:ccc.Hex)=>string;label:string | ((receipt:R)=>string);
  maxReceiptChars?:number;storageProbeChars?:number;
  validate:(value:P|R)=>{tx:ccc.Transaction};
  fresh:(signer:ccc.Signer,value:P|R,guard:Guard)=>Promise<ccc.Transaction>;
  proveInvalidated?:(signer:ccc.Signer,value:R,guard:Guard)=>Promise<void>;
  receipt:(value:P,signedHex:ccc.Hex)=>R;
}){
  const memories=new WeakMap<object,Map<string,R>>(),busy=new WeakSet<object>();
  function read(id:string,actor:ccc.Hex,storage:Pick<WorkflowDeploymentStorage,"getItem">=localStorage):R|null{
    const key=definition.key(id,actor),memory=memories.get(storage)?.get(key);let raw:string|null;
    try{raw=storage.getItem(key);}catch(error){if(memory)return memory;throw error;}
    if(raw===null)return memory??null;
    check(raw.length<(definition.maxReceiptChars??400_000),"The saved QA action receipt is too large.");const value=JSON.parse(raw)as R;
    check(value.schema===definition.receiptSchema&&value.campaignTypeId===id&&value.actorLockHash===actor&&["signed","broadcast-attempted"].includes(value.phase),"Invalid saved QA action receipt. Keep it for recovery.");definition.validate(value);
    if(memory){check(memory.transactionHash===value.transactionHash&&memory.transactionHex===value.transactionHex,"Conflicting QA action receipts require recovery.");if(memory.phase==="broadcast-attempted")return memory;}
    if(!memories.has(storage))memories.set(storage,new Map());memories.get(storage)!.set(key,value);return value;
  }
  async function save(value:R,storage:WorkflowSignedStorage){
    definition.validate(value);const key=definition.key(value.campaignTypeId,value.actorLockHash);
    if(!memories.has(storage))memories.set(storage,new Map());memories.get(storage)!.set(key,value);
    const raw=JSON.stringify(value);await commitStorage(storage,[[key,raw]]);check(storage.getItem(key)===raw,"The signature could not be saved durably. No broadcast is permitted.");
  }
  async function exclusive<T>(signer:ccc.Signer,fn:()=>Promise<T>){check(!busy.has(signer),"A QA reward action is already running.");busy.add(signer);try{return await fn();}finally{busy.delete(signer);}}
  async function sign(signer:ccc.Signer,value:P,guard:Guard=()=>true,storage:WorkflowSignedStorage=localStorage,onWalletRequest?:()=>void){return exclusive(signer,async()=>{
    check(!read(value.campaignTypeId,value.actorLockHash,storage),"A signature is already saved. Recover that transaction first.");
    const key=definition.key(value.campaignTypeId,value.actorLockHash)+":probe";
    const probe=definition.storageProbeChars??200_000;
    await commitStorage(storage,[[key,"0".repeat(probe)]]);
    try{check(storage.getItem(key)?.length===probe,"Durable receipt storage is unavailable.");}finally{await commitStorage(storage,[[key,null]]);}
    const tx=await definition.fresh(signer,value,guard),prepared=await signer.prepareTransaction(tx);
    check(prepared.hash()===value.transactionHash,"Wallet preparation changed the reviewed action. Nothing was signed.");await definition.fresh(signer,value,guard);
    // Report dispatch only after the storage probe and both chain checks.
    // The signer controls whether a wallet window actually appears.
    current(guard);
    onWalletRequest?.();
    const signed=ccc.Transaction.fromBytes((await signer.signTransaction(prepared)).toBytes());
    check(signed.hash()===value.transactionHash,"Wallet signing changed the reviewed transaction body. Nothing was submitted.");
    const receipt=definition.receipt(value,ccc.hexFrom(signed.toBytes()));await save(receipt,storage);current(guard);return receipt;
  });}
  async function broadcast(signer:ccc.Signer,id:string,actor:ccc.Hex,guard:Guard=()=>true,storage:WorkflowSignedStorage=localStorage){return exclusive(signer,async()=>{
    const receipt=read(id,actor,storage);check(receipt?.phase==="signed","There is no unsubmitted signature. Check confirmation instead.");
    const label=typeof definition.label==="function"?definition.label(receipt):definition.label;
    const tx=await definition.fresh(signer,receipt,guard);await signer.client.estimateCycles(tx);current(guard);await definition.fresh(signer,receipt,guard);
    let attempted:R|undefined;const client=signer.client;
    const proxy=new Proxy(client,{get(target,key,receiver){const fn=Reflect.get(target,key,target);
      if(key==="sendTransactionNoCache")return async(...args:Parameters<ccc.Client["sendTransactionNoCache"]>)=>{
        check(!attempted,"No automatic repeat broadcast is permitted.");await definition.fresh(signer,receipt,guard);
        check(signer.client===client&&ccc.hexFrom(ccc.Transaction.from(args[0]).toBytes())===receipt.transactionHex,"The signed transaction or wallet client changed.");current(guard);
        attempted={...receipt,phase:"broadcast-attempted"};await save(attempted,storage);current(guard);return fn.apply(target,args);
      };
      return typeof fn==="function"?fn.bind(key==="sendTransaction"?receiver:target):fn;
    }});
    const result=await proxy.sendTransaction(tx);check(attempted&&result===receipt.transactionHash,"The node returned a different hash or bypassed the final submission check. Keep the receipt.");
    registerPendingTransaction(result,{actorLockHash:receipt.actorLockHash,label,context:"revamp-reward-workflow"});return attempted;
  });}
  async function confirmation(client:ccc.Client,receipt:R,guard:Guard=()=>true){
    const {tx}=definition.validate(receipt);current(guard);check(client.addressPrefix==="ckt","Use the independent QA Testnet client.");
    const result=await client.getTransactionNoCache(receipt.transactionHash);current(guard);
    if(!result)return {status:"unknown"as const,confirmations:0};
    if(result.status!=="committed"&&result.status!=="rejected")return {status:"pending"as const,confirmations:0};
    // The transaction hash excludes witnesses. A rejection of another signed
    // version cannot establish that the saved transaction failed.
    const exact=result.transaction?.hash()===receipt.transactionHash&&ccc.hexFrom(result.transaction.toBytes())===receipt.transactionHex;
    if(result.status==="rejected")return {status:exact?"rejected"as const:"unknown"as const,confirmations:0};
    check(exact&&result.blockNumber!=null&&result.blockHash,"The canonical QA reward transaction or exact signed bytes are unavailable.");
    const [header,tip,live]=await Promise.all([client.getHeaderByNumberNoCache(result.blockNumber),client.getTipHeader(),client.getCellLiveNoCache({txHash:receipt.transactionHash,index:0},true,true)]);current(guard);
    if(header?.hash!==result.blockHash)return {status:"unknown"as const,confirmations:0};
    check(!live||(live.cellOutput.eq(tx.outputs[0])&&live.outputData===tx.outputsData[0]),"The reviewed reward output has changed. Refresh its current state before continuing.");
    const confirmations=Math.max(0,Number(tip.number-result.blockNumber+1n));return {status:confirmations>=6?"confirmed"as const:"pending"as const,confirmations};
  }
  async function archiveReceipt(receipt:R,reason:"confirmed"|"invalidated",storage:WorkflowSignedStorage){
    const key=definition.key(receipt.campaignTypeId,receipt.actorLockHash),active=read(receipt.campaignTypeId,receipt.actorLockHash,storage);
    check(active?.transactionHash===receipt.transactionHash&&active.transactionHex===receipt.transactionHex,"The saved signature changed. Nothing was archived.");
    const archive=key+":"+reason+":"+receipt.transactionHash,raw=JSON.stringify(active),old=storage.getItem(archive);check(old===null||old===raw,"A different archived receipt already exists.");
    if(storage.commit){
      await commitStorage(storage,[[archive,raw],[key,null]]);
    }else{
      storage.setItem(archive,raw);check(storage.getItem(archive)===raw,"The receipt could not be archived.");storage.removeItem(key);
    }
    check(storage.getItem(archive)===raw&&storage.getItem(key)===null,"The receipt could not be archived. Keep it for recovery.");memories.get(storage)?.delete(key);
  }
  async function archiveConfirmed(client:ccc.Client,receipt:R,guard:Guard=()=>true,storage:WorkflowSignedStorage=localStorage,beforeArchive?:()=>Promise<void>){
    check((await confirmation(client,receipt,guard)).status==="confirmed","Keep the saved signature until six canonical confirmations.");current(guard);
    if(beforeArchive)await beforeArchive();
    current(guard);
    await archiveReceipt(receipt,"confirmed",storage);
  }
  async function archiveInvalidated(signer:ccc.Signer,receipt:R,guard:Guard=()=>true,storage:WorkflowSignedStorage=localStorage){
    return exclusive(signer,async()=>{
      check(definition.proveInvalidated,"This action does not support invalidated receipt recovery.");
      current(guard);
      await definition.proveInvalidated(signer,receipt,guard);
      current(guard);
      await archiveReceipt(receipt,"invalidated",storage);
    });
  }
  return {read,sign,broadcast,confirmation,archiveConfirmed,archiveInvalidated};
}
