import {ccc} from '@ckb-ccc/connector-react';
import type {ProfileReadScope} from './profile-model';
import type {PublicContributor} from './public-leaderboard-model';
/** Recover a Script preimage, never trust an explorer's label or address. A
 * recipient without a registered User still has an exact full wallet lock. */
export async function resolvePublicWallet(scope:ProfileReadScope,lockHash:ccc.Hex,signal?:AbortSignal):Promise<PublicContributor>{
 if(!/^0x[0-9a-f]{64}$/.test(lockHash))throw new Error('Invalid contributor wallet identity.');
 const response=await fetch(`/api/resolve-lock-script?hash=${encodeURIComponent(lockHash)}`,{headers:{accept:'application/json'},signal:signal?AbortSignal.any([signal,AbortSignal.timeout(15000)]):AbortSignal.timeout(15000)});
 if(!response.ok)throw new Error('This wallet address could not be resolved. Please retry.');
 const raw=await response.json(),lock=ccc.Script.from({codeHash:raw.code_hash,hashType:raw.hash_type,args:raw.args});if(lock.hash()!==lockHash)throw new Error('The returned wallet Script does not match this recipient.');
 return {lockHash,lock,address:ccc.Address.fromScript(lock,scope.client).toString(),name:null,userTypeId:null,telegram:false,submissions:[]};
}
