import type { ccc } from "@ckb-ccc/connector-react";

/** Preserve the wallet's send implementation (including multisig checks), while
 * observing its actual client broadcast. No signer/client object is mutated. */
export function createContributorSigner(
  signer: ccc.Signer, check: () => Promise<unknown>, onBroadcast: (transaction: ccc.TransactionLike) => void,
  checkWalletBoundaries = false, writer?: Pick<ccc.Client, "sendTransactionNoCache">,
  progress?: (() => void) | {onSigning: () => void; onSigned: () => void},
): ccc.Signer {
  // Existing approval callers observe the start of sendTransaction. A quest
  // submission tracks the actual wallet request after CCC's async preparation.
  const submission=typeof progress==="object" ? progress : undefined;
  const client=new Proxy(signer.client,{get(target,key,receiver){
    const value=Reflect.get(target,key,target);
    if(key==="sendTransaction")return async(...args:Parameters<ccc.Client["sendTransaction"]>)=>{
      // The signer has returned a signed transaction. The permissions, fee
      // and final no-cache boundary still have to pass before any RPC write.
      submission?.onSigned();
      await check();
      if(!checkWalletBoundaries)onBroadcast(args[0]);
      return target.sendTransaction.apply(checkWalletBoundaries?receiver:target,args);
    };
    if(checkWalletBoundaries&&key==="sendTransactionNoCache")return async(...args:Parameters<ccc.Client["sendTransactionNoCache"]>)=>{await check();onBroadcast(args[0]);return (writer??target).sendTransactionNoCache(...args);};
    return typeof value==="function"?value.bind(target):value;
  }});
  return new Proxy(signer,{get(target,key,receiver){
    if(key==="client")return client;
    if(key==="sendTransaction")return async(...args:Parameters<ccc.Signer["sendTransaction"]>)=>{
      await check();
      if(typeof progress==="function")progress();
      return target.sendTransaction.apply(receiver,args);
    };
    const value=Reflect.get(target,key,target);
    if(checkWalletBoundaries&&["prepareTransaction","signTransaction","signOnlyTransaction"].includes(String(key)))return async(...args:unknown[])=>{
      await check();
      if(key==="signOnlyTransaction")submission?.onSigning();
      return value.apply(receiver,args);
    };
    return typeof value==="function"?value.bind(target):value;
  }});
}
