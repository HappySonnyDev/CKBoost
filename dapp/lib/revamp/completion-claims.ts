import {ccc} from "@ckb-ccc/connector-react";
import {ProtocolData} from "ssri-ckboost/types";
import {decodeClaimablePoolData,encodeClaimablePoolData,removeClaimablePoolEntriesForClaimant} from "ckb-claimable-pool-lock";
import {UserService} from "@/lib/services/user-service";
import {queryClaimablePools,queryClaimableCkbPools,addClaimablePoolAssetCellDep} from "@/lib/ckb/claimable-pool";
import {readCreationAuthorization} from "./creation-authorization";
import {assertRewardQaRuntime,assertRewardQaScope,REWARD_QA_PROFILE,REWARD_QA_PROTOCOL} from "./reward-qa-scope";
import {poolCodesFor} from "./reward-pool-deployment";
import {verifyOriginalClaimPins} from "./completion-claim-code";
import {QA_UDT_CODE_PIN,QA_UDT_TYPE_SCRIPT} from "./qa-udt-setup";
import {workflowRewardActor} from "./reward-workflow-funding";
import {workflowWalletDeps,workflowCellJson,sameWorkflowCell,workflowCheck as check,workflowCurrent as current} from "./reward-workflow-code";
import {createWorkflowSignedAction} from "./reward-workflow-signed-action";
import type {WorkflowDeploymentCell,WorkflowDeploymentStorage} from "./reward-workflow-deployment";

export type CompletionClaimAsset="points"|"qaudt"|"ckb";
export const COMPLETION_ACCEPTANCE_ACCOUNT="0x36495d2ce662042a50ff73e1be89227fa05ea044d84b954041e119d4a11e338b";
const FEE=100_000n,MAX=(1n<<128n)-1n,MAX_CAPACITY=(1n<<64n)-1n,MAX_POOLS=16;
type Guard=()=>boolean;
export interface CompletionClaimPrepared{
 schema:"ckboost-completion-claim-prepared/v1";profileHash:string;
 // The shared transport's context identifier is the QA Protocol, since a claim
 // may include original rewards from several campaigns of the same asset.
 campaignTypeId:string;asset:CompletionClaimAsset;actorLockHash:ccc.Hex;actorLock:ccc.Hex;
 // CKB amounts are shannons. Wallet balances cover only the reviewed wallet
 // cells. For CKB, newStorage is any top-up needed for a minimum-sized output.
 amountUnits:string;walletBeforeUnits:string;walletAfterUnits:string;newStorageShannons:string;feeShannons:string;
 protocol:WorkflowDeploymentCell;pools:WorkflowDeploymentCell[];wallet:WorkflowDeploymentCell|null;funds:WorkflowDeploymentCell;
 transactionHash:ccc.Hex;transactionHex:ccc.Hex;
}
export interface CompletionClaimReceipt extends Omit<CompletionClaimPrepared,"schema">{schema:"ckboost-completion-claim-receipt/v1";phase:"signed"|"broadcast-attempted"}
type Review=CompletionClaimPrepared|CompletionClaimReceipt;
const point=(c:ccc.Cell)=>ccc.hexFrom(c.outPoint.toBytes());
function tokenAmount(c:ccc.Cell){check(ccc.bytesFrom(c.outputData).length===16,"A recipient token cell must have an exact sixteen-byte amount.");return ccc.numFromBytes(c.outputData);}
function context(protocol:ccc.Cell,asset:CompletionClaimAsset,lockCode?:ccc.Hex){
 const r=assertRewardQaRuntime(),data=ProtocolData.decode(protocol.outputData),codes=data.protocol_config.script_code_hashes;
 check(protocol.cellOutput.type?.eq(r.protocol.typeScript)&&protocol.cellOutput.lock.eq(r.sources.protocolManifest.protocolLockScript as ccc.ScriptLike)&&ccc.hexFrom(ProtocolData.encode(data))===protocol.outputData,"The claim Protocol is outside the exact QA scope.");
 for(const [name,hash]of [["ckboostProtocolType",codes.ckb_boost_protocol_type_code_hash],["ckboostProtocolLock",codes.ckb_boost_protocol_lock_code_hash],["ckboostCampaignType",codes.ckb_boost_campaign_type_code_hash],["ckboostUserType",codes.ckb_boost_user_type_code_hash],["ckboostPointsUdt",codes.ckb_boost_points_udt_type_code_hash]]as const)check(r.current.testnet[name]?.typeHash===ccc.hexFrom(hash),"The current QA executable identities changed.");
 check(asset==="points"||asset==="qaudt"||asset==="ckb","Choose Points, tCKB or the exact QAUDT asset.");
 const type=asset==="points"?ccc.Script.from({codeHash:codes.ckb_boost_points_udt_type_code_hash,hashType:"type",args:REWARD_QA_PROTOCOL}):asset==="qaudt"?ccc.Script.from(QA_UDT_TYPE_SCRIPT):undefined;
 const configured=poolCodesFor(r);
 const pool=lockCode ? configured.find(pin=>pin.typeHash===lockCode) : configured[0];
 check(pool,"Unrecognized reward pool lock for this QA deployment.");
 const code=asset==="points"?r.current.testnet.ckboostPointsUdt!:null;
 const assetPin=code?{outPoint:{txHash:code.transactionHash as ccc.Hex,index:code.index},typeHash:code.typeHash,dataHash:code.dataHash,byteLength:code.contractSize}:asset==="qaudt"?QA_UDT_CODE_PIN:null;
 const poolPin={outPoint:{txHash:pool.transactionHash as ccc.Hex,index:pool.index},typeHash:pool.typeHash,dataHash:pool.dataHash,byteLength:pool.contractSize};
 return{r,data,type,poolPin,assetPin,pins:assetPin?[poolPin,assetPin]:[poolPin]};
}

function claimPool(pool:ccc.Cell, claimant:ccc.Hex, facts:ReturnType<typeof context>){
 const {lock,type,capacity}=pool.cellOutput;
 check(lock.codeHash===facts.poolPin.typeHash&&lock.hashType==="type"&&ccc.bytesFrom(lock.args).length===32&&
   (facts.type?type?.eq(facts.type):!type)&&ccc.bytesFrom(pool.outputData).length<=64_000,
 "A reward pool belongs to another asset, protocol or lock.");
 const before=decodeClaimablePoolData(pool.outputData);
 check(encodeClaimablePoolData(before)===pool.outputData,"The original pool data is not canonical or its amount differs from its entries.");
 // Native rewards sit on top of the protected pool storage. Other claimants'
 // entire remaining allocation must still be backed after removing our entries.
 const occupied=ccc.CellOutput.from({lock,type},pool.outputData).capacity;
 check(capacity>=occupied+(type?0n:before.remainingAmount),"The original reward-pool storage or native backing is insufficient.");
 const {data,claimedAmount}=removeClaimablePoolEntriesForClaimant(before,claimant);
 const output=type?pool.cellOutput:ccc.CellOutput.from({lock,capacity:capacity-claimedAmount});
 return {claimedAmount,output,data:encodeClaimablePoolData(data)};
}

function recipient(actor:ccc.Script,type:ccc.Script|undefined,wallet:ccc.Cell|null,funds:ccc.Cell,amount:bigint){
 if(!type){
  check(!wallet&&amount<=MAX_CAPACITY,"A native tCKB claim requires an untyped payout within uint64.");
  const payout=ccc.CellOutput.from({lock:actor},"0x");
  if(amount>payout.capacity)payout.capacity=amount;
  const walletBefore=funds.cellOutput.capacity;
  return {payout,data:"0x" as const,storage:payout.capacity-amount,walletBefore,walletAfter:walletBefore+amount-FEE};
 }
 if(wallet)check(wallet.cellOutput.lock.eq(actor)&&wallet.cellOutput.type?.eq(type),"The selected recipient token input belongs to another wallet or asset.");
 const walletBefore=wallet?tokenAmount(wallet):0n,walletAfter=walletBefore+amount;
 check(walletAfter<=MAX,"The recipient token balance exceeds uint128.");
 const data=ccc.hexFrom(ccc.numToBytes(walletAfter,16)),payout=ccc.CellOutput.from({lock:actor,type,...(wallet?{capacity:wallet.cellOutput.capacity}:{})},data);
 check(payout.capacity>=ccc.CellOutput.from({lock:actor,type},data).capacity,"The selected token cell has insufficient protected storage.");
 return {payout,data,storage:wallet?0n:payout.capacity,walletBefore,walletAfter};
}
function expected(value:Review){
 check(value.profileHash===REWARD_QA_PROFILE&&value.campaignTypeId===REWARD_QA_PROTOCOL&&Array.isArray(value.pools)&&value.pools.length>0&&value.pools.length<=MAX_POOLS&&JSON.stringify(value).length<380_000,"Invalid original reward-claim scope or size.");
 const protocol=ccc.Cell.from(value.protocol),actor=workflowRewardActor(value.actorLock),pools=value.pools.map(c=>ccc.Cell.from(c)),wallet=value.wallet?ccc.Cell.from(value.wallet):null,funds=ccc.Cell.from(value.funds),facts=context(protocol,value.asset,pools[0].cellOutput.lock.codeHash);
 check(actor.hash()===value.actorLockHash,"The reviewed claimant changed.");
 // Each pool lock group independently checks the exact recipient token delta.
 if(facts.type)check(pools.every(pool=>pool.cellOutput.lock.eq(pools[0].cellOutput.lock)),"Claim token pools from different approvers separately.");
 const claims=pools.map(pool=>claimPool(pool,value.actorLockHash,facts));
 const poolData=claims.map(claim=>claim.data),amount=claims.reduce((sum,c)=>sum+c.claimedAmount,0n);
 check(amount>0n&&amount<=MAX,"The original claim amount exceeds uint128.");
 check(funds.cellOutput.lock.eq(actor)&&!funds.cellOutput.type&&funds.outputData==="0x","Claim fees and storage require the claimant's plain input.");
 const {data,payout,storage,walletBefore,walletAfter}=recipient(actor,facts.type,wallet,funds,amount);
 const change=funds.cellOutput.capacity-storage-FEE;check(change>=ccc.CellOutput.from({lock:actor},"0x").capacity,"The plain input cannot cover storage, fee and wallet change.");
 const inputs=[...pools,...(wallet?[wallet]:[]),funds],walletIndex=pools.length;check(new Set(inputs.map(point)).size===inputs.length,"Duplicate original claim inputs.");
 const deps:ccc.CellDepLike[]=[...facts.pins.map(pin=>({outPoint:pin.outPoint,depType:"code" as const})),{outPoint:protocol.outPoint,depType:"code"},...workflowWalletDeps()];check(new Set(deps.map(d=>ccc.hexFrom(ccc.OutPoint.from(d.outPoint).toBytes()))).size===deps.length,"Duplicate original claim dependencies.");
 const tx=ccc.Transaction.from({cellDeps:deps,inputs:inputs.map(c=>({previousOutput:c.outPoint,since:0})),outputs:[...claims.map(c=>c.output),payout,{capacity:change,lock:actor}],outputsData:[...poolData,data,"0x"],witnesses:inputs.map((_c,i)=>i===walletIndex?ccc.hexFrom(ccc.WitnessArgs.from({lock:ccc.hexFrom(new Uint8Array(85))}).toBytes()):"0x")});
 check(inputs.reduce((sum,c)=>sum+c.cellOutput.capacity,0n)-tx.getOutputsCapacity()===FEE,"The original reward-claim fee is not exact.");
 return{...facts,protocol,actor,pools,wallet,funds,inputs,walletIndex,poolData,payout,amount,walletBefore,walletAfter,storage,tx};
}
export function validateCompletionClaim(value:Review){
 const v=expected(value),tx=ccc.Transaction.fromBytes(value.transactionHex);
 check(tx.hash()===value.transactionHash&&tx.hash()===v.tx.hash()&&ccc.hexFrom(tx.toBytes())===value.transactionHex&&tx.witnesses.length===v.tx.witnesses.length,"The original claim inputs, pools, recipients, change or dependencies changed.");
 check(value.amountUnits===v.amount.toString()&&value.walletBeforeUnits===v.walletBefore.toString()&&value.walletAfterUnits===v.walletAfter.toString()&&value.newStorageShannons===v.storage.toString()&&value.feeShannons===FEE.toString(),"The reviewed claim amount, recipient balance, storage or fee changed.");
 tx.witnesses.forEach((raw,i)=>{if(i!==v.walletIndex)check(raw==="0x","Unexpected claim witness.");else{const w=ccc.WitnessArgs.fromBytes(raw);check(w.lock&&ccc.bytesFrom(w.lock).length===85&&(!w.inputType||w.inputType==="0x")&&(!w.outputType||w.outputType==="0x"),"Unexpected claimant wallet witness.");}});return{...v,tx};
}
export function describeCompletionClaim(value:Review){
 const v=validateCompletionClaim(value);
 return {address:ccc.Address.from({script:v.actor,prefix:"ckt"}).toString(),
   asset:value.asset==="points"?"Points":value.asset==="qaudt"?"QAUDT":"tCKB",
   amount:value.asset==="ckb"?ccc.fixedPointToString(v.amount):v.amount.toString(),poolCount:v.pools.length};
}
function assertClaimClient(client:ccc.Client){
 const runtime=assertRewardQaRuntime();
 check(client.addressPrefix==="ckt"&&client.url.replace(/\/$/,"")===runtime.rpcUrl.replace(/\/$/,""),"Use the configured independent QA Testnet client.");
}
export async function verifyCompletionClaimCodes(client:ccc.Client,protocol:ccc.Cell,asset:CompletionClaimAsset,guard:Guard=()=>true){
 assertClaimClient(client);
 await verifyOriginalClaimPins(client,context(protocol,asset).pins,guard);
}
function boundedPoolClient(client:ccc.Client,guard:Guard,native=false){
 return new Proxy(client,{get(target,key){
  if(key==="findCells")return async function*(query:Parameters<ccc.Client["findCells"]>[0]){
   // Native pools share a lock prefix with all token pools. Limit the opposite
   // script length at the indexer, before applying the bounded scan. A pool
   // without entries (16-byte amount + 4-byte vector length) cannot pay anyone.
   const filter={...query.filter,...(native?{scriptLenRange:[0,1] as [number,number]}:{}),
    outputDataLenRange:[16+4+48,0xffffffff] as [number,number]};
   let count=0;
   for await(const cell of target.findCells({...query,filter})){
    current(guard);check(++count<=128,"Original reward query exceeds the QA scan limit.");yield cell;
   }
  };
  const fn=Reflect.get(target,key,target);return typeof fn==="function"?fn.bind(target):fn;
 }});
}
export async function readCompletionClaims(signer:ccc.Signer,guard:Guard=()=>true){
 current(guard);assertClaimClient(signer.client);
 const snapshot=await readCreationAuthorization(signer,undefined,guard);assertRewardQaScope(snapshot);
 const actor=workflowRewardActor(ccc.hexFrom((await signer.getRecommendedAddressObj()).script.toBytes()));
 current(guard);
 check(snapshot.signer===signer&&snapshot.client===signer.client&&snapshot.lockHash===actor.hash(),"The original reward claimant changed.");
 const points=context(snapshot.protocolCell,"points"),qaudt=context(snapshot.protocolCell,"qaudt"),ckb=context(snapshot.protocolCell,"ckb");
 const client=boundedPoolClient(snapshot.client,guard);
 const [p,q,c]=await Promise.all([
  queryClaimablePools({client,claimantLock:actor,type:points.type}),
  queryClaimablePools({client,claimantLock:actor,type:qaudt.type}),
  queryClaimableCkbPools({client:boundedPoolClient(snapshot.client,guard,true),claimantLock:actor})
 ]);
 current(guard);
 const seen=new Set<string>();
 for(const [group,facts] of [[p,points],[q,qaudt],[c,ckb]] as const){
  check(group.claimantLockHash===actor.hash(),"The original reward claimant changed.");
  for(let offset=0;offset<group.cells.length;offset+=MAX_POOLS){
   const batch=group.cells.slice(offset,offset+MAX_POOLS);
   const live=await Promise.all(batch.map(v=>snapshot.client.getCellLiveNoCache(v.cell.outPoint,true,true)));
   current(guard);
   batch.forEach(({cell,amount},i)=>{
    const key=point(cell);
    check(!seen.has(key)&&sameWorkflowCell(live[i],cell),"The original reward index is stale. Refresh before claiming.");
    seen.add(key);
    const verified=cell.cellOutput.lock.codeHash===facts.poolPin.typeHash ? facts :
      context(snapshot.protocolCell,group===p?"points":group===q?"qaudt":"ckb",cell.cellOutput.lock.codeHash);
    check(claimPool(cell,actor.hash(),verified).claimedAmount===amount,"The indexed reward amount changed.");
   });
  }
 }
 const wallets:{points:ccc.Cell|null;qaudt:ccc.Cell|null;ckb:null}={points:null,qaudt:null,ckb:null};
 let funds:ccc.Cell|null=null,count=0;
 for await(const cell of snapshot.client.findCells({script:actor,scriptType:"lock",scriptSearchMode:"exact",withData:true})){
  current(guard);check(++count<=64,"The claimant wallet exceeds the QA scan limit.");
  check(cell.cellOutput.lock.eq(actor),"A wallet input belongs to a different claimant.");
  if(!cell.cellOutput.type&&cell.outputData==="0x"&&(!funds||cell.cellOutput.capacity>funds.cellOutput.capacity))funds=cell;
  for(const [asset,type]of [["points",points.type],["qaudt",qaudt.type]]as const)
   if(type&&cell.cellOutput.type?.eq(type)&&!wallets[asset]){tokenAmount(cell);wallets[asset]=cell;}
 }
 check((await signer.getRecommendedAddressObj()).script.eq(actor)&&snapshot.client===signer.client,"The original reward claimant changed.");
 current(guard);
 return{snapshot,actor,funds,points:p,qaudt:q,ckb:c,wallets};
}
async function fresh(signer:ccc.Signer,value:Review,guard:Guard){
 current(guard);assertClaimClient(signer.client);
 const v=validateCompletionClaim(value),snapshot=await readCreationAuthorization(signer,undefined,guard);
 assertRewardQaScope(snapshot);current(guard);
 check(snapshot.signer===signer&&snapshot.client===signer.client&&snapshot.lockHash===value.actorLockHash&&sameWorkflowCell(snapshot.protocolCell,v.protocol),"Claimant, QA scope or current Protocol changed. Review again.");
 const cells=[v.protocol,...v.inputs], [lives,known]=await Promise.all([Promise.all(cells.map(c=>snapshot.client.getCellLiveNoCache(c.outPoint,true,true))),snapshot.client.getTransactionNoCache(value.transactionHash),verifyOriginalClaimPins(snapshot.client,v.pins,guard)]);
 current(guard);check(!known,"This original claim transaction is already known. Check its saved receipt.");
 cells.forEach((c,i)=>check(sameWorkflowCell(lives[i],c),"A reviewed original reward, recipient input or Protocol changed or was spent."));
 check((await signer.getRecommendedAddressObj()).script.eq(v.actor)&&snapshot.client===signer.client,"The original reward claimant changed.");
 current(guard);return v.tx;
}
function selectedPools(outPoints:readonly ccc.OutPointLike[]|undefined){
 if(outPoints===undefined)return null;
 check(Array.isArray(outPoints)&&outPoints.length>0&&outPoints.length<=MAX_POOLS,"Select between one and sixteen original reward pools.");
 const selected=new Set(outPoints.map(value=>{
  const outPoint=ccc.OutPoint.from(value);
  check(outPoint.index>=0n&&outPoint.index<=0xffffffffn,"Invalid original reward pool index.");
  return ccc.hexFrom(outPoint.toBytes());
 }));
 check(selected.size===outPoints.length,"Duplicate original reward pool selection.");
 return selected;
}
export async function prepareCompletionClaim(signer:ccc.Signer,asset:CompletionClaimAsset,guard:Guard=()=>true,poolOutPoints?:readonly ccc.OutPointLike[]):Promise<CompletionClaimPrepared>{
 // Freeze the selection before the asynchronous refresh. Never fall back to
 // claiming all pools if a specific selection is empty or no longer available.
 const selected=selectedPools(poolOutPoints);
 const loaded=await readCompletionClaims(signer,guard),group=loaded[asset];check(group?.cells.length&&loaded.funds,"No original rewards or plain fee input are available for this asset.");
 const entries=selected?group.cells.filter(v=>selected.has(point(v.cell))):group.cells;
 check(!selected||entries.length===selected.size,"A selected reward pool changed or is unavailable for this asset and wallet.");
 check(entries.length<=MAX_POOLS,"Claim at most sixteen original pools per transaction.");
 if(typeof localStorage!=="undefined")check(!readCompletionClaimReceipt(loaded.actor.hash()),"Confirm the saved original reward claim before another asset.");
 const draft={schema:"ckboost-completion-claim-prepared/v1"as const,profileHash:REWARD_QA_PROFILE,campaignTypeId:REWARD_QA_PROTOCOL,asset,actorLockHash:loaded.actor.hash(),actorLock:ccc.hexFrom(loaded.actor.toBytes()),amountUnits:"",walletBeforeUnits:"",walletAfterUnits:"",newStorageShannons:"",feeShannons:FEE.toString(),protocol:workflowCellJson(loaded.snapshot.protocolCell),pools:entries.map(v=>workflowCellJson(v.cell)),wallet:loaded.wallets[asset]?workflowCellJson(loaded.wallets[asset]!):null,funds:workflowCellJson(loaded.funds),transactionHash:"0x"as ccc.Hex,transactionHex:"0x"as ccc.Hex},v=expected(draft);
 // Reuse the original service's asset-specific claim builder. It never sends,
 // signs, uploads content or updates UserData on this path.
 const service=new UserService(signer,ccc.hexFrom(v.data.protocol_config.script_code_hashes.ckb_boost_user_type_code_hash),REWARD_QA_PROTOCOL,false);
 const original=asset==="points"?await service.buildClaimPointsBatchTransaction(v.pools,{pointsInputCell:v.wallet??undefined}):await service.buildClaimablePoolBatchTransaction(v.pools,{udtInputCell:v.wallet??undefined,addUdtCellDeps:async(tx,type)=>{await addClaimablePoolAssetCellDep(signer.client,tx,type);}});current(guard);
 const count=v.pools.length+(v.wallet?1:0);
 check(original.inputs.length===count&&original.inputs.every((i,n)=>i.previousOutput.eq(v.inputs[n].outPoint)&&i.since===0n)&&
  original.outputs.length===v.pools.length+1&&original.outputsData.length===original.outputs.length&&
  original.outputs.every((o,i)=>o.eq(v.tx.outputs[i])&&original.outputsData[i]===v.tx.outputsData[i])&&
  original.cellDeps.length===v.pins.length&&v.pins.every(pin=>original.cellDeps.some(d=>d.outPoint.eq(pin.outPoint)&&d.depType==="code")),
 "The original claim builder differs from the reviewed exact pool removal and recipient payout.");
 const prepared={...draft,amountUnits:v.amount.toString(),walletBeforeUnits:v.walletBefore.toString(),walletAfterUnits:v.walletAfter.toString(),newStorageShannons:v.storage.toString(),transactionHash:v.tx.hash(),transactionHex:ccc.hexFrom(v.tx.toBytes())};await fresh(signer,prepared,guard);return prepared;
}
const key=(_id:string,actor:ccc.Hex)=>`ckboost:completion-claim:${REWARD_QA_PROFILE}:${REWARD_QA_PROTOCOL}:${actor}`;
const action=createWorkflowSignedAction<CompletionClaimPrepared,CompletionClaimReceipt>({receiptSchema:"ckboost-completion-claim-receipt/v1",key,label:"Claim original QA task rewards",validate:validateCompletionClaim,fresh,receipt:(v,transactionHex)=>({...v,schema:"ckboost-completion-claim-receipt/v1",phase:"signed",transactionHex})});
export const readCompletionClaimReceipt=(actor:ccc.Hex,storage?:WorkflowDeploymentStorage)=>action.read(REWARD_QA_PROTOCOL,actor,storage);
// This only restores a review shortcut. A new claim still needs fresh chain checks.
export function hasArchivedCompletionClaim(actor: ccc.Hex, hash: string, storage: Pick<Storage, "getItem"> = localStorage) {
  if (!/^0x[0-9a-f]{64}$/.test(hash)) return false;
  const archived = action.read(REWARD_QA_PROTOCOL, actor, {
    getItem: key => storage.getItem(key + ":confirmed:" + hash),
  });
  return archived?.transactionHash === hash;
}
export const signCompletionClaim=action.sign;
export const broadcastCompletionClaim=(signer:ccc.Signer,actor:ccc.Hex,guard:Guard=()=>true,storage?:WorkflowDeploymentStorage)=>action.broadcast(signer,REWARD_QA_PROTOCOL,actor,guard,storage);
export async function checkCompletionClaim(client:ccc.Client,receipt:CompletionClaimReceipt,guard:Guard=()=>true,storage?:WorkflowDeploymentStorage){assertClaimClient(client);const result=await action.confirmation(client,receipt,guard);if(result.status==="confirmed"&&storage&&readCompletionClaimReceipt(receipt.actorLockHash,storage))await action.archiveConfirmed(client,receipt,guard,storage);return result;}
