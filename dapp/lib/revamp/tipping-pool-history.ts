import {ccc} from "@ckb-ccc/connector-react";
import {readProtocolTipPool,readProtocolTipTransactionInputs} from "./admin-tipping-model";
import {personalTipAssets} from "./personal-tip-transactions";
import type {ProfileReadScope} from "./profile-model";
export interface TipPoolHistoryPoint{at:number;balances:Record<string,bigint>}
/** Reconstruct the exact pool's native/UDT deltas from its complete indexed
 * input/output history. No sample chart or invented historical balance. */
export async function readTipPoolHistory(scope:ProfileReadScope,signal?:AbortSignal):Promise<TipPoolHistoryPoint[]>{
 const client=scope.client,lock=ccc.Script.from({codeHash:ccc.hexFrom(scope.protocol.protocol_config.script_code_hashes.ckb_boost_funding_lock_code_hash),hashType:"type",args:scope.protocolHash}),assets=personalTipAssets(scope),tip=await client.getTipHeader();
 const indexed=new Map<ccc.Hex,{height:bigint;index:bigint}>();let cursor:string|undefined,complete=false;
 for(let p=0;p<30;p++){
  if(signal?.aborted)throw new DOMException("Read cancelled","AbortError");const page=await client.findTransactionsPaged({script:lock,scriptType:"lock",scriptSearchMode:"exact",groupByTransaction:true,filter:{blockRange:[0,tip.number+1n]}},"asc",100,cursor);
  for(const tx of page.transactions)indexed.set(tx.txHash,{height:ccc.numFrom(tx.blockNumber),index:ccc.numFrom(tx.txIndex)});if(indexed.size>3000)throw new Error("Pool history exceeds the complete-read limit.");
  if(page.transactions.length<100){complete=true;break;}if(!page.lastCursor||page.lastCursor===cursor)throw new Error("Pool history pagination is incomplete.");cursor=page.lastCursor;
 }if(!complete)throw new Error("Pool history is incomplete.");
 const balances:Record<string,bigint>=Object.fromEntries(assets.map(a=>[a.id,0n])),series:TipPoolHistoryPoint[]=[];
 for(const [hash,position] of [...indexed].sort((a,b)=>a[1].height===b[1].height?Number(a[1].index-b[1].index):a[1].height<b[1].height?-1:1)){
  if(signal?.aborted)throw new DOMException("Read cancelled","AbortError");const parent=await client.getTransactionNoCache(hash);if(parent?.status!=="committed"||parent.blockNumber!==position.height||parent.transaction.hash()!==hash)throw new Error("Pool history parent is not canonical.");const header=await client.getHeaderByNumberNoCache(position.height);if(!header||!parent.blockHash||header.hash!==parent.blockHash)throw new Error("Pool history block is not canonical.");const inputs=await readProtocolTipTransactionInputs(scope,parent.transaction);
  const add=(output:ccc.CellOutput,data:ccc.Hex,sign:bigint)=>{if(!output.lock.eq(lock))return;for(const asset of assets){if(asset.kind==="ckb"){if(!output.type&&data==="0x")balances[asset.id]+=output.capacity*sign;}else if(output.type?.eq(asset.typeScript!)){if(ccc.bytesFrom(data).length!==16)throw new Error("Malformed pool asset history.");balances[asset.id]+=ccc.numLeFromBytes(data)*sign;}}};
  for(const c of inputs)add(c.cellOutput,c.outputData,-1n);parent.transaction.outputs.forEach((o,i)=>add(o,parent.transaction.outputsData[i],1n));if(Object.values(balances).some(v=>v<0n))throw new Error("Pool history is missing earlier funding.");series.push({at:Number(header.timestamp),balances:{...balances}});
 }
 const current=await readProtocolTipPool(scope,signal);if(balances.ckb!==current.ckb||current.udts.some(u=>u.precisionKnown&&u.amount!==(balances[u.asset.id]??0n)))throw new Error("The pool changed during its history read. Refresh the chart.");if((await client.getHeaderByNumberNoCache(tip.number))?.hash!==tip.hash)throw new Error("Pool history reorganized during the read.");
 if(series.length&&series.at(-1)!.at<Number(tip.timestamp))series.push({at:Number(tip.timestamp),balances:{...balances}});return series;
}
