import {ccc} from "@ckb-ccc/connector-react";
import {ProtocolData} from "ssri-ckboost/types";
import {decodeClaimablePoolData,encodeClaimablePoolData,removeClaimablePoolEntriesForClaimant} from "ckb-claimable-pool-lock";
import {UserService} from "@/lib/services/user-service";
import {queryClaimablePools,addClaimablePoolAssetCellDep} from "@/lib/ckb/claimable-pool";
import {readCreationAuthorization} from "./creation-authorization";
import {assertRewardQaRuntime,assertRewardQaScope,REWARD_QA_PROFILE,REWARD_QA_PROTOCOL} from "./reward-qa-scope";
import {verifyOriginalClaimPins} from "./completion-claim-code";
import {QA_UDT_CODE_PIN,QA_UDT_TYPE_SCRIPT} from "./qa-udt-setup";
import {workflowRewardActor} from "./reward-workflow-funding";
import {workflowWalletDeps,workflowCellJson,sameWorkflowCell,workflowCheck as check,workflowCurrent as current} from "./reward-workflow-code";
import {createWorkflowSignedAction} from "./reward-workflow-signed-action";
import type {WorkflowDeploymentCell,WorkflowDeploymentStorage} from "./reward-workflow-deployment";

export type CompletionClaimAsset="points"|"qaudt";
export const COMPLETION_ACCEPTANCE_ACCOUNT="0x36495d2ce662042a50ff73e1be89227fa05ea044d84b954041e119d4a11e338b";
const FEE=100_000n,MAX=(1n<<128n)-1n;
type Guard=()=>boolean;
export interface CompletionClaimPrepared{
 schema:"ckboost-completion-claim-prepared/v1";profileHash:string;
 // The shared transport's context identifier is the QA Protocol, since a claim
 // may include original rewards from several campaigns of the same asset.
 campaignTypeId:string;asset:CompletionClaimAsset;actorLockHash:ccc.Hex;actorLock:ccc.Hex;
 amountUnits:string;walletBeforeUnits:string;walletAfterUnits:string;newStorageShannons:string;feeShannons:string;
 protocol:WorkflowDeploymentCell;pools:WorkflowDeploymentCell[];wallet:WorkflowDeploymentCell|null;funds:WorkflowDeploymentCell;
 transactionHash:ccc.Hex;transactionHex:ccc.Hex;
}
export interface CompletionClaimReceipt extends Omit<CompletionClaimPrepared,"schema">{schema:"ckboost-completion-claim-receipt/v1";phase:"signed"|"broadcast-attempted"}
type Review=CompletionClaimPrepared|CompletionClaimReceipt;
const point=(c:ccc.Cell)=>ccc.hexFrom(c.outPoint.toBytes());
function tokenAmount(c:ccc.Cell){check(ccc.bytesFrom(c.outputData).length===16,"A recipient token cell must have an exact sixteen-byte amount.");return ccc.numFromBytes(c.outputData);}
function context(protocol:ccc.Cell,asset:CompletionClaimAsset){
 const r=assertRewardQaRuntime(),data=ProtocolData.decode(protocol.outputData),codes=data.protocol_config.script_code_hashes;
 check(protocol.cellOutput.type?.eq(r.protocol.typeScript)&&protocol.cellOutput.lock.eq(r.sources.protocolManifest.protocolLockScript as ccc.ScriptLike)&&ccc.hexFrom(ProtocolData.encode(data))===protocol.outputData,"The claim Protocol is outside the exact QA scope.");
 for(const [name,hash]of [["ckboostProtocolType",codes.ckb_boost_protocol_type_code_hash],["ckboostProtocolLock",codes.ckb_boost_protocol_lock_code_hash],["ckboostCampaignType",codes.ckb_boost_campaign_type_code_hash],["ckboostUserType",codes.ckb_boost_user_type_code_hash],["ckboostPointsUdt",codes.ckb_boost_points_udt_type_code_hash]]as const)check(r.current.testnet[name]?.typeHash===ccc.hexFrom(hash),"The current QA executable identities changed.");
 check(asset==="points"||asset==="qaudt","Choose Points or the exact QAUDT asset.");
 const type=asset==="points"?ccc.Script.from({codeHash:codes.ckb_boost_points_udt_type_code_hash,hashType:"type",args:REWARD_QA_PROTOCOL}):ccc.Script.from(QA_UDT_TYPE_SCRIPT),pool=r.claimablePool,code=asset==="points"?r.current.testnet.ckboostPointsUdt!:null;
 const assetPin=code?{outPoint:{txHash:code.transactionHash as ccc.Hex,index:code.index},typeHash:code.typeHash,dataHash:code.dataHash,byteLength:code.contractSize}:QA_UDT_CODE_PIN;
 const poolPin={outPoint:{txHash:pool.transactionHash as ccc.Hex,index:pool.index},typeHash:pool.typeHash,dataHash:pool.dataHash,byteLength:pool.contractSize};
 return{r,data,type,poolPin,assetPin};
}
function expected(value:Review){
 check(value.profileHash===REWARD_QA_PROFILE&&value.campaignTypeId===REWARD_QA_PROTOCOL&&Array.isArray(value.pools)&&value.pools.length>0&&value.pools.length<=16&&JSON.stringify(value).length<380_000,"Invalid original reward-claim scope or size.");
 const protocol=ccc.Cell.from(value.protocol),actor=workflowRewardActor(value.actorLock),pools=value.pools.map(c=>ccc.Cell.from(c)),wallet=value.wallet?ccc.Cell.from(value.wallet):null,funds=ccc.Cell.from(value.funds),facts=context(protocol,value.asset);
 check(actor.hash()===value.actorLockHash,"The reviewed claimant changed.");let amount=0n;
 const poolData=pools.map(pool=>{
  check(pool.cellOutput.lock.codeHash===facts.poolPin.typeHash&&pool.cellOutput.lock.hashType==="type"&&ccc.bytesFrom(pool.cellOutput.lock.args).length===32&&pool.cellOutput.type?.eq(facts.type)&&ccc.bytesFrom(pool.outputData).length<=64_000,"A reward pool belongs to another asset, protocol or lock.");
  const before=decodeClaimablePoolData(pool.outputData);check(encodeClaimablePoolData(before)===pool.outputData,"The original pool data is not canonical or its amount differs from its entries.");
  check(pool.cellOutput.capacity>=ccc.CellOutput.from({lock:pool.cellOutput.lock,type:facts.type},pool.outputData).capacity,"The original reward-pool storage is invalid.");
  const next=removeClaimablePoolEntriesForClaimant(before,actor.hash());amount+=next.claimedAmount;return encodeClaimablePoolData(next.data);
 });
 check(amount>0n&&amount<=MAX,"The original claim amount exceeds uint128.");
 if(wallet)check(wallet.cellOutput.lock.eq(actor)&&wallet.cellOutput.type?.eq(facts.type),"The selected recipient token input belongs to another wallet or asset.");
 const walletBefore=wallet?tokenAmount(wallet):0n,walletAfter=walletBefore+amount;check(walletAfter<=MAX,"The recipient token balance exceeds uint128.");
 const data=ccc.hexFrom(ccc.numToBytes(walletAfter,16)),payout=ccc.CellOutput.from({lock:actor,type:facts.type,...(wallet?{capacity:wallet.cellOutput.capacity}:{})},data),storage=wallet?0n:payout.capacity;
 check(payout.capacity>=ccc.CellOutput.from({lock:actor,type:facts.type},data).capacity,"The selected token cell has insufficient protected storage.");
 check(funds.cellOutput.lock.eq(actor)&&!funds.cellOutput.type&&funds.outputData==="0x","Claim fees and new token storage require the claimant's plain input.");
 const change=funds.cellOutput.capacity-storage-FEE;check(change>=ccc.CellOutput.from({lock:actor},"0x").capacity,"The plain input cannot cover new token storage, fee and wallet change.");
 const inputs=[...pools,...(wallet?[wallet]:[]),funds],walletIndex=pools.length;check(new Set(inputs.map(point)).size===inputs.length,"Duplicate original claim inputs.");
 const deps:ccc.CellDepLike[]=[{outPoint:facts.poolPin.outPoint,depType:"code"},{outPoint:facts.assetPin.outPoint,depType:"code"},{outPoint:protocol.outPoint,depType:"code"},...workflowWalletDeps()];check(new Set(deps.map(d=>ccc.hexFrom(ccc.OutPoint.from(d.outPoint).toBytes()))).size===deps.length,"Duplicate original claim dependencies.");
 const tx=ccc.Transaction.from({cellDeps:deps,inputs:inputs.map(c=>({previousOutput:c.outPoint,since:0})),outputs:[...pools.map(c=>c.cellOutput),payout,{capacity:change,lock:actor}],outputsData:[...poolData,data,"0x"],witnesses:inputs.map((_c,i)=>i===walletIndex?ccc.hexFrom(ccc.WitnessArgs.from({lock:ccc.hexFrom(new Uint8Array(85))}).toBytes()):"0x")});
 check(inputs.reduce((sum,c)=>sum+c.cellOutput.capacity,0n)-tx.getOutputsCapacity()===FEE,"The original reward-claim fee is not exact.");
 return{...facts,protocol,actor,pools,wallet,funds,inputs,walletIndex,poolData,payout,amount,walletBefore,walletAfter,storage,tx};
}
export function validateCompletionClaim(value:Review){
 const v=expected(value),tx=ccc.Transaction.fromBytes(value.transactionHex);
 check(tx.hash()===value.transactionHash&&tx.hash()===v.tx.hash()&&ccc.hexFrom(tx.toBytes())===value.transactionHex&&tx.witnesses.length===v.tx.witnesses.length,"The original claim inputs, pools, recipients, change or dependencies changed.");
 check(value.amountUnits===v.amount.toString()&&value.walletBeforeUnits===v.walletBefore.toString()&&value.walletAfterUnits===v.walletAfter.toString()&&value.newStorageShannons===v.storage.toString()&&value.feeShannons===FEE.toString(),"The reviewed claim amount, recipient balance, storage or fee changed.");
 tx.witnesses.forEach((raw,i)=>{if(i!==v.walletIndex)check(raw==="0x","Unexpected claim witness.");else{const w=ccc.WitnessArgs.fromBytes(raw);check(w.lock&&ccc.bytesFrom(w.lock).length===85&&(!w.inputType||w.inputType==="0x")&&(!w.outputType||w.outputType==="0x"),"Unexpected claimant wallet witness.");}});return{...v,tx};
}
export function describeCompletionClaim(value:Review){const v=validateCompletionClaim(value);return{address:ccc.Address.from({script:v.actor,prefix:"ckt"}).toString(),asset:value.asset==="points"?"Points":"QAUDT",amount:v.amount.toString(),poolCount:v.pools.length};}
export async function verifyCompletionClaimCodes(client:ccc.Client,protocol:ccc.Cell,asset:CompletionClaimAsset,guard:Guard=()=>true){
 const facts=context(protocol,asset);check(client.addressPrefix==="ckt"&&client.url.replace(/\/$/,"")===facts.r.rpcUrl.replace(/\/$/,""),"Use the configured independent QA Testnet client.");
 await verifyOriginalClaimPins(client,[facts.poolPin,facts.assetPin],guard);
}
function boundedClient(client:ccc.Client,guard:Guard){return new Proxy(client,{get(target,key){const fn=Reflect.get(target,key,target);if(key==="findCells")return async function*(...args:Parameters<ccc.Client["findCells"]>){let count=0;for await(const cell of target.findCells(...args)){current(guard);check(++count<=128,"Original reward query exceeds the QA scan limit.");yield cell;}};return typeof fn==="function"?fn.bind(target):fn;}});}
export async function readCompletionClaims(signer:ccc.Signer,guard:Guard=()=>true){
 const snapshot=await readCreationAuthorization(signer,undefined,guard);assertRewardQaScope(snapshot);const actor=workflowRewardActor(ccc.hexFrom((await signer.getRecommendedAddressObj()).script.toBytes()));current(guard);check(snapshot.lockHash===actor.hash(),"The original reward claimant changed.");
 const points=context(snapshot.protocolCell,"points").type,qaudt=context(snapshot.protocolCell,"qaudt").type,client=boundedClient(signer.client,guard);
 const [p,q]=await Promise.all([queryClaimablePools({client,claimantLock:actor,type:points}),queryClaimablePools({client,claimantLock:actor,type:qaudt})]);current(guard);
 for(const group of [p,q]){check(group.cells.length<=16,"Claim at most sixteen original pools per asset.");const live=await Promise.all(group.cells.map(v=>signer.client.getCellLiveNoCache(v.cell.outPoint,true,true)));current(guard);group.cells.forEach((v,i)=>check(sameWorkflowCell(live[i],v.cell),"The original reward index is stale. Refresh before claiming."));}
 const wallets:{points:ccc.Cell|null;qaudt:ccc.Cell|null}={points:null,qaudt:null};let funds:ccc.Cell|null=null,count=0;
 for await(const cell of client.findCells({script:actor,scriptType:"lock",scriptSearchMode:"exact",withData:true})){current(guard);check(++count<=64,"The claimant wallet exceeds the QA scan limit.");if(!cell.cellOutput.type&&cell.outputData==="0x"&&(!funds||cell.cellOutput.capacity>funds.cellOutput.capacity))funds=cell;for(const [asset,type]of [["points",points],["qaudt",qaudt]]as const)if(cell.cellOutput.type?.eq(type)&&!wallets[asset]){tokenAmount(cell);wallets[asset]=cell;}}
 return{snapshot,actor,funds,points:p,qaudt:q,wallets};
}
async function fresh(signer:ccc.Signer,value:Review,guard:Guard){
 const v=validateCompletionClaim(value),snapshot=await readCreationAuthorization(signer,undefined,guard);assertRewardQaScope(snapshot);current(guard);check(snapshot.lockHash===value.actorLockHash&&(await signer.getRecommendedAddressObj()).script.eq(v.actor)&&sameWorkflowCell(snapshot.protocolCell,v.protocol),"Claimant, QA scope or current Protocol changed. Review again.");
 const cells=[v.protocol,...v.inputs], [lives,known]=await Promise.all([Promise.all(cells.map(c=>signer.client.getCellLiveNoCache(c.outPoint,true,true))),signer.client.getTransactionNoCache(value.transactionHash),verifyCompletionClaimCodes(signer.client,v.protocol,value.asset,guard)]);current(guard);check(!known,"This original claim transaction is already known. Check its saved receipt.");cells.forEach((c,i)=>check(sameWorkflowCell(lives[i],c),"A reviewed original reward, recipient input or Protocol changed or was spent."));return v.tx;
}
export async function prepareCompletionClaim(signer:ccc.Signer,asset:CompletionClaimAsset,guard:Guard=()=>true):Promise<CompletionClaimPrepared>{
 const loaded=await readCompletionClaims(signer,guard),group=loaded[asset];check(group?.cells.length&&loaded.funds,"No original rewards or plain fee input are available for this asset.");
 if(typeof localStorage!=="undefined")check(!readCompletionClaimReceipt(loaded.actor.hash()),"Confirm the saved original reward claim before another asset.");
 const draft={schema:"ckboost-completion-claim-prepared/v1"as const,profileHash:REWARD_QA_PROFILE,campaignTypeId:REWARD_QA_PROTOCOL,asset,actorLockHash:loaded.actor.hash(),actorLock:ccc.hexFrom(loaded.actor.toBytes()),amountUnits:"",walletBeforeUnits:"",walletAfterUnits:"",newStorageShannons:"",feeShannons:FEE.toString(),protocol:workflowCellJson(loaded.snapshot.protocolCell),pools:group.cells.map(v=>workflowCellJson(v.cell)),wallet:loaded.wallets[asset]?workflowCellJson(loaded.wallets[asset]!):null,funds:workflowCellJson(loaded.funds),transactionHash:"0x"as ccc.Hex,transactionHex:"0x"as ccc.Hex},v=expected(draft);
 // Reuse the original service's asset-specific claim builder. It never sends,
 // signs, uploads content or updates UserData on this path.
 const service=new UserService(signer,ccc.hexFrom(v.data.protocol_config.script_code_hashes.ckb_boost_user_type_code_hash),REWARD_QA_PROTOCOL,false);
 const original=asset==="points"?await service.buildClaimPointsBatchTransaction(v.pools,{pointsInputCell:v.wallet??undefined}):await service.buildClaimablePoolBatchTransaction(v.pools,{udtInputCell:v.wallet??undefined,addUdtCellDeps:async(tx,type)=>{await addClaimablePoolAssetCellDep(signer.client,tx,type);}});current(guard);
 const count=v.pools.length+(v.wallet?1:0);check(original.inputs.length===count&&original.inputs.every((i,n)=>i.previousOutput.eq(v.inputs[n].outPoint)&&i.since===0n)&&original.outputs.length===v.pools.length+1&&original.outputs.every((o,i)=>o.eq(v.tx.outputs[i])&&original.outputsData[i]===v.tx.outputsData[i])&&original.cellDeps.length===2&&original.cellDeps.every(d=>[v.poolPin.outPoint,v.assetPin.outPoint].some(p=>d.outPoint.eq(p)&&d.depType==="code")),"The original claim builder differs from the reviewed exact pool removal and recipient payout.");
 const prepared={...draft,amountUnits:v.amount.toString(),walletBeforeUnits:v.walletBefore.toString(),walletAfterUnits:v.walletAfter.toString(),newStorageShannons:v.storage.toString(),transactionHash:v.tx.hash(),transactionHex:ccc.hexFrom(v.tx.toBytes())};await fresh(signer,prepared,guard);return prepared;
}
const key=(_id:string,actor:ccc.Hex)=>`ckboost:completion-claim:${REWARD_QA_PROFILE}:${REWARD_QA_PROTOCOL}:${actor}`;
const action=createWorkflowSignedAction<CompletionClaimPrepared,CompletionClaimReceipt>({receiptSchema:"ckboost-completion-claim-receipt/v1",key,label:"Claim original QA task rewards",validate:validateCompletionClaim,fresh,receipt:(v,transactionHex)=>({...v,schema:"ckboost-completion-claim-receipt/v1",phase:"signed",transactionHex})});
export const readCompletionClaimReceipt=(actor:ccc.Hex,storage?:WorkflowDeploymentStorage)=>action.read(REWARD_QA_PROTOCOL,actor,storage);
export const signCompletionClaim=action.sign;
export const broadcastCompletionClaim=(signer:ccc.Signer,actor:ccc.Hex,guard:Guard=()=>true,storage?:WorkflowDeploymentStorage)=>action.broadcast(signer,REWARD_QA_PROTOCOL,actor,guard,storage);
export async function checkCompletionClaim(client:ccc.Client,receipt:CompletionClaimReceipt,guard:Guard=()=>true,storage?:WorkflowDeploymentStorage){const result=await action.confirmation(client,receipt,guard);if(result.status==="confirmed"&&storage&&readCompletionClaimReceipt(receipt.actorLockHash,storage))await action.archiveConfirmed(client,receipt,guard,storage);return result;}
