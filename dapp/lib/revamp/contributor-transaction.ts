import type { ccc } from "@ckb-ccc/connector-react";

/** Preserve the wallet's send implementation (including multisig checks), while
 * observing its actual client broadcast. No signer/client object is mutated. */
export function createContributorSigner(signer:ccc.Signer,check:()=>Promise<unknown>,onBroadcast:(transaction:ccc.TransactionLike)=>void,checkWalletBoundaries=false,writer?:Pick<ccc.Client,"sendTransactionNoCache">,onWallet?:()=>void):ccc.Signer {
  const client=new Proxy(signer.client,{get(target,key,receiver){
    const value=Reflect.get(target,key,target);
    if(key==="sendTransaction")return async(...args:Parameters<ccc.Client["sendTransaction"]>)=>{await check();if(!checkWalletBoundaries)onBroadcast(args[0]);return target.sendTransaction.apply(checkWalletBoundaries?receiver:target,args);};
    if(checkWalletBoundaries&&key==="sendTransactionNoCache")return async(...args:Parameters<ccc.Client["sendTransactionNoCache"]>)=>{await check();onBroadcast(args[0]);return (writer??target).sendTransactionNoCache(...args);};
    return typeof value==="function"?value.bind(target):value;
  }});
  return new Proxy(signer,{get(target,key,receiver){
    if(key==="client")return client;
    if(key==="sendTransaction")return async(...args:Parameters<ccc.Signer["sendTransaction"]>)=>{await check();onWallet?.();return target.sendTransaction.apply(receiver,args);};
    const value=Reflect.get(target,key,target);
    if(checkWalletBoundaries&&["prepareTransaction","signTransaction","signOnlyTransaction"].includes(String(key)))return async(...args:unknown[])=>{await check();return value.apply(receiver,args);};
    return typeof value==="function"?value.bind(target):value;
  }});
}
