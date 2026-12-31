import {ccc} from '@ckb-ccc/connector-react';
import type {ProfileReadScope} from './profile-model';
import type {PublicContributor} from './public-leaderboard-model';
/** Recover a Script preimage, never trust an explorer's label or address. A
 * recipient without a registered User still has an exact full wallet lock. */
export async function resolvePublicWallet(scope:Pick<ProfileReadScope,"client">,lockHash:ccc.Hex,signal?:AbortSignal,transactionHash?:ccc.Hex):Promise<PublicContributor>{
 if(!/^0x[0-9a-f]{64}$/.test(lockHash))throw new Error('Invalid contributor wallet identity.');
 // Campaign transactions often return change directly to the creator.
 // Only accept an output whose full wallet script matches the recorded hash.
 const transaction = transactionHash && await scope.client.getTransaction(transactionHash).catch(() => undefined);
 signal?.throwIfAborted();
 const matching = transaction && transaction.transaction.outputs.find(output => output.lock.hash() === lockHash);
 if (matching) return publicWallet(scope.client,lockHash,matching.lock);
 const response=await fetch(`/api/resolve-lock-script?hash=${encodeURIComponent(lockHash)}`,{headers:{accept:'application/json'},signal:signal?AbortSignal.any([signal,AbortSignal.timeout(15000)]):AbortSignal.timeout(15000)});
 if(!response.ok)throw new Error('This wallet address could not be resolved. Please retry.');
 const raw=await response.json(),lock=ccc.Script.from({codeHash:raw.code_hash,hashType:raw.hash_type,args:raw.args});if(lock.hash()!==lockHash)throw new Error('The returned wallet Script does not match this recipient.');
 return publicWallet(scope.client,lockHash,lock);
}

function publicWallet(client:ccc.Client,lockHash:ccc.Hex,lock:ccc.Script):PublicContributor {
 return {lockHash,lock,address:ccc.Address.fromScript(lock,client).toString(),name:null,userTypeId:null,telegram:false,submissions:[]};
}
