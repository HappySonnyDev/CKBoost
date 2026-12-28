import {readFinalLeaderboardEvidence} from "./leaderboard-final-evidence";
import {claimWalletDeclined,leaderboardClaimReceiptKey} from "./leaderboard-claim-key";
import type {RewardSettlementPreview} from "./reward-settlement-model";
import {ccc} from "@ckb-ccc/connector-react";
import configured from "@/config/leaderboard-claim.json";
import {getIsolatedRuntime} from "@/lib/ckb/isolated-runtime.mjs";
import {getRewardSettlementBinding,verifyRewardSettlementCode} from "./reward-settlement-binding";
import {assertRewardSettlementAppend,decodeRewardSettlementLedger,rewardSettlementPeriodKey,type RewardSettlementRecord} from "./reward-settlement-codec";
import {DiscoveryTimeoutError} from "./discovery-loader";
import {readProfilePages,withProfileDeadline,type ProfileReadScope} from "./profile-model";
import {personalTipScope} from "./personal-tip-transactions";
import {readProtocolTipTransactionInputs} from "./admin-tipping-model";
import {reviewedQaDeploymentReaders} from "./reviewed-qa-deployment";

export interface LeaderboardClaimPin {profileHash:string;protocolHash:ccc.Hex;typeScript:ccc.ScriptLike;outPoint:ccc.OutPointLike;dataHash:ccc.Hex;byteLength:number}
const MAGIC="CKBLBCLM",TYPE_ID="0x00000000000000000000000000000000000000000000000000545950455f4944";
const assert:(v:unknown,m:string)=>asserts v=(v,m)=>{if(!v)throw new Error(m);};
const point=(p:ccc.OutPointLike)=>{const a=ccc.OutPoint.from(p);return `${a.txHash}:${a.index}`;};
export function getLeaderboardClaimPin(scope:Pick<ProfileReadScope,"protocolHash"|"network">):LeaderboardClaimPin|null{
 const runtime=getIsolatedRuntime();if(!runtime||scope.network!=="testnet"||runtime.protocol.typeHash!==scope.protocolHash)return null;
 assert(configured.schema==="ckboost-leaderboard-claim-bindings/v1"&&Array.isArray(configured.bindings),"Invalid leaderboard claim catalogue.");
 const catalogue=runtime.leaderboardClaim?[runtime.leaderboardClaim as LeaderboardClaimPin]:configured.bindings as LeaderboardClaimPin[];
 const matches=catalogue.filter(p=>p.profileHash===runtime.profileHash&&p.protocolHash===scope.protocolHash);assert(matches.length<=1,"Ambiguous leaderboard claim deployment.");if(!matches.length)return null;
 const pin=matches[0],type=ccc.Script.from(pin.typeScript);assert(type.codeHash===TYPE_ID&&type.hashType==="type"&&ccc.bytesFrom(type.args).length===32&&/^0x[0-9a-f]{64}$/.test(pin.dataHash)&&Number.isSafeInteger(pin.byteLength)&&pin.byteLength>64,"Invalid leaderboard claim executable identity.");return pin;
}
export function makeLeaderboardClaimLock(pin:LeaderboardClaimPin,periodKey:ccc.Hex,recipient:ccc.ScriptLike):ccc.Script{
 const lock=ccc.Script.from(recipient);return ccc.Script.from({codeHash:ccc.Script.from(pin.typeScript).hash(),hashType:"type",args:ccc.hexFrom(ccc.bytesConcat(ccc.bytesFrom(MAGIC,"utf8"),pin.protocolHash,periodKey,lock.toBytes()))});
}
export function leaderboardClaimRecipient(pin:LeaderboardClaimPin,lock:ccc.Script,periodKey:ccc.Hex):ccc.Script|null{
 if(lock.codeHash!==ccc.Script.from(pin.typeScript).hash()||lock.hashType!=="type")return null;
 const bytes=ccc.bytesFrom(lock.args);assert(bytes.length>=125&&ccc.hexFrom(bytes.slice(0,8))===ccc.hexFrom(ccc.bytesFrom(MAGIC,"utf8"))&&ccc.hexFrom(bytes.slice(8,40))===pin.protocolHash&&ccc.hexFrom(bytes.slice(40,72))===periodKey,"The recorded claim lock belongs to another protocol or reward period.");
 const recipient=ccc.Script.fromBytes(bytes.slice(72));assert(ccc.hexFrom(recipient.toBytes())===ccc.hexFrom(bytes.slice(72)),"Noncanonical claim recipient.");return recipient;
}
export async function verifyLeaderboardClaimCode(scope:ProfileReadScope,pin=getLeaderboardClaimPin(scope),signal?:AbortSignal,tipRead?:Promise<ccc.ClientBlockHeader>){
 assert(pin,"Deploy and confirm the independent QA leaderboard claim contract before publishing claimable rewards.");
 const client=scope.client,type=ccc.Script.from(pin.typeScript),point=ccc.OutPoint.from(pin.outPoint);
 const reviewed=reviewedQaDeploymentReaders(scope,signal).get(point.txHash);
 const readParent=reviewed??(async()=>{
  const parent=await client.getTransactionNoCache(point.txHash);
  assert(parent?.status==="committed"&&parent.blockNumber!=null,"The claim executable has no matching committed deployment.");
  const header=await client.getHeaderByNumberNoCache(parent.blockNumber);
  assert(header?.hash===parent.blockHash,"The claim executable deployment is no longer canonical.");
  return {transaction:parent.transaction,blockNumber:parent.blockNumber};
 });
 const [cell,{transaction,blockNumber},tip]=await Promise.all([
   client.getCellLiveNoCache(pin.outPoint,true,true),readParent(),tipRead ?? client.getTipHeader(),
 ]);
 assert(cell&&cell.outPoint.eq(pin.outPoint)&&cell.cellOutput.type?.eq(type)&&ccc.hashCkb(cell.outputData)===pin.dataHash&&ccc.bytesFrom(cell.outputData).length===pin.byteLength,"The leaderboard claim executable does not match its reviewed live pin.");
 const index=Number(cell.outPoint.index);
 assert(transaction.hash()===cell.outPoint.txHash&&transaction.outputs[index]?.eq(cell.cellOutput)&&transaction.outputsData[index]===cell.outputData,"The claim executable has no matching committed deployment.");
 assert(tip.number-blockNumber+1n>=6n,"The claim executable needs six canonical confirmations.");
 return cell;
}
export interface PublicLeaderboardSettlement {record:RewardSettlementRecord;transactionHash:ccc.Hex;finalPreview:RewardSettlementPreview|null;claims:Array<{recipient:ccc.Script;payout:RewardSettlementRecord["payouts"][number];cell:ccc.Cell;claimed:boolean}>}
/** Read-only counterpart to the Admin settlement controller. Proves the exact
 * current ledger and walks its canonical immutable append chain to the payout.
 * Reading records never grants settlement or funding authority. */
export async function readPublicLeaderboardSettlement(scope:ProfileReadScope,periodId:string,signal?:AbortSignal):Promise<PublicLeaderboardSettlement|null>{
 const runtime=getIsolatedRuntime();if(!runtime||runtime.protocol.typeHash!==scope.protocolHash)return null;const binding=getRewardSettlementBinding(scope);if(!binding)return null;
 await verifyRewardSettlementCode(scope,binding,signal);const type=binding.ledgerTypeScript,cells=await readProfilePages(scope,{script:type,scriptType:"type",scriptSearchMode:"exact",withData:true},`public-ledger:${type.hash()}`,signal);assert(cells.length===1&&cells[0].cellOutput.lock.eq(type),"The canonical reward ledger is missing or ambiguous.");
 const liveState=await scope.client.getCellLiveNoCache(cells[0].outPoint,true,true);assert(liveState&&liveState.cellOutput.eq(cells[0].cellOutput)&&liveState.outputData===cells[0].outputData,"The current reward ledger changed during the read.");let cursor=cells[0],data=decodeRewardSettlementLedger(cursor.outputData);assert(data.protocolHash===scope.protocolHash&&data.registryTypeHash===binding.registryTypeScript.hash(),"The public ledger has a foreign scope.");
 if(!data.records.some(r=>r.periodId===periodId))return null;
 const pin=getLeaderboardClaimPin(scope);if(pin)await verifyLeaderboardClaimCode(scope,pin,signal);
 const seen=new Set<string>();
 for(let n=0;n<129;n++){
  if(signal?.aborted)throw new DOMException("Read cancelled","AbortError");assert(!seen.has(point(cursor.outPoint)),"Repeated reward ledger parent.");seen.add(point(cursor.outPoint));
  const parent=await scope.client.getTransactionNoCache(cursor.outPoint.txHash),index=Number(cursor.outPoint.index);assert(parent?.status==="committed"&&parent.blockNumber!=null&&parent.transaction.hash()===cursor.outPoint.txHash&&parent.transaction.outputs[index]?.eq(cursor.cellOutput)&&parent.transaction.outputsData[index]===cursor.outputData,"The reward ledger differs from its canonical parent.");
  const header=await scope.client.getHeaderByNumberNoCache(parent.blockNumber);assert(header?.hash===parent.blockHash,"The reward ledger parent is not canonical.");
  if(data.records.at(-1)?.periodId===periodId){const record=data.records.at(-1)!,key=rewardSettlementPeriodKey(scope.protocolHash,binding.registryTypeScript.hash(),periodId),claims:PublicLeaderboardSettlement["claims"]=[];
   for(const payout of record.payouts){const out=parent.transaction.outputs[payout.outIndex],raw=parent.transaction.outputsData[payout.outIndex];assert(out?.lock.eq(payout.fullLock),"The recorded payout output is inconsistent.");const recipient=pin?leaderboardClaimRecipient(pin,payout.fullLock,key):null;if(!recipient)continue;
    const cell=ccc.Cell.from({outPoint:{txHash:parent.transaction.hash(),index:payout.outIndex},cellOutput:out,outputData:raw});
    // A transaction in the pool may reserve the allocation before it spends it on chain.
    const live=await scope.client.getCellLiveNoCache(cell.outPoint,true,false);
    if(live)assert(live.cellOutput.eq(out)&&live.outputData===raw,"The claim cell changed.");
    claims.push({recipient,payout,cell,claimed:!live});}
   const finalPreview=readFinalLeaderboardEvidence(parent.transaction,record.evidenceHash);if(finalPreview)assert(finalPreview.protocolHash===scope.protocolHash&&finalPreview.periodKey===key&&finalPreview.period.id===record.periodId&&finalPreview.configDigest===record.configHash&&finalPreview.payouts.length===record.payouts.length&&finalPreview.payouts.every((p,i)=>{const paid=record.payouts[i],recipient=pin?leaderboardClaimRecipient(pin,paid.fullLock,key):paid.fullLock;return p.rank===paid.rank&&BigInt(p.amount)===paid.amount&&recipient?.eq(p.lockScript);}),"The published final standings belong to another period.");if(finalPreview){const period=finalPreview.period,kind=period.asset.kind==="ckb"?0:period.asset.kind==="points"?1:2;assert(record.assetKind===kind&&(kind===0?record.assetScript===null:record.assetScript?.eq(period.asset.typeScript!))&&record.totalAmount===BigInt(period.totalAmount)&&record.startAtMs===BigInt(period.startAtMs)&&record.endAtMs===BigInt(period.endAtMs)&&record.awardedAmount===BigInt(finalPreview.distributedAmount)&&record.remainderAmount===BigInt(finalPreview.unallocatedAmount),"The published reward asset or amounts differ from the final standings.");}
   return {record,transactionHash:parent.transaction.hash(),finalPreview,claims};
  }
  const previous=(await readProtocolTipTransactionInputs(scope,parent.transaction)).filter(c=>c.cellOutput.type?.eq(type));assert(previous.length===1&&previous[0].cellOutput.lock.eq(type),"The reward ledger does not descend from its canonical identity.");const before=decodeRewardSettlementLedger(previous[0].outputData);assertRewardSettlementAppend(before,data);cursor=previous[0];data=before;
 }throw new Error("The reward ledger history exceeds the complete read limit.");
}
export interface PreparedLeaderboardClaim {transaction:ccc.Transaction;pool:ccc.Cell;actor:ccc.Hex;periodId:string;fee:bigint;claim:PublicLeaderboardSettlement["claims"][number];interruptedHash?:ccc.Hex}

// A reload while the wallet is open can interrupt its response. A transaction
// ID is only a lookup hint. It can't authorize submission or mark a payout.
const attemptKey=(key:string,pool:ccc.Cell)=>key+":reviewed:"+point(pool.outPoint);
async function checkInterruptedClaim(scope:ProfileReadScope,key:string,pool:ccc.Cell){
 const hash=localStorage.getItem(attemptKey(key,pool));
 if(hash===null)return;
 assert(/^0x[0-9a-f]{64}$/.test(hash),"The previous claim ID is invalid. Check browser storage before continuing.");
 const id=hash as ccc.Hex;
 const previous=await scope.client.getTransactionNoCache(id);
 assert(!previous||previous.status==="rejected","The previous claim was found. Refresh your standing before trying again.");
 const live=await scope.client.getCellLiveNoCache(pool.outPoint,true,true);
 assert(live&&live.cellOutput.eq(pool.cellOutput)&&live.outputData===pool.outputData,"The allocation is already reserved or spent. Refresh your standing.");
 return id;
}
async function validateClaimTransaction(scope:ProfileReadScope,tx:ccc.Transaction,pool:ccc.Cell){
 const inputs=await readProtocolTipTransactionInputs(scope,tx);
 assert(tx.version===0n&&tx.inputs.length<=100&&tx.outputs.length===tx.outputsData.length&&tx.toBytes().length<200_000&&tx.inputs.every(i=>i.since===0n)&&new Set(tx.inputs.map(i=>point(i.previousOutput))).size===tx.inputs.length,"Unexpected claim transaction shape.");
 assert(inputs[0]?.outPoint.eq(pool.outPoint)&&inputs[0].cellOutput.eq(pool.cellOutput)&&inputs[0].outputData===pool.outputData&&inputs.length>1&&inputs.slice(1).every(c=>c.cellOutput.lock.eq(scope.walletLock)&&!c.cellOutput.type&&c.outputData==="0x"),"Claim fees require this recipient's separate plain capacity.");
 assert(tx.outputs[0]?.lock.eq(scope.walletLock)&&tx.outputs[0].capacity===pool.cellOutput.capacity&&tx.outputs[0].type?.hash()===pool.cellOutput.type?.hash()&&tx.outputsData[0]===pool.outputData&&tx.outputs.slice(1).every((o,i)=>o.lock.eq(scope.walletLock)&&!o.type&&tx.outputsData[i+1]==="0x"),"The complete allocation and change must return to the recipient.");
 tx.outputs.forEach((o,i)=>assert(o.capacity>=ccc.CellOutput.from({lock:o.lock,type:o.type},tx.outputsData[i]).capacity,"A claim output is below occupied capacity."));
 const fee=inputs.reduce((n,c)=>n+c.cellOutput.capacity,0n)-tx.getOutputsCapacity();assert(fee>0n&&fee<=100_000_000n,"Invalid claim network fee.");
 const code=await verifyLeaderboardClaimCode(scope);assert(tx.cellDeps.some(d=>d.depType==="code"&&d.outPoint.eq(code.outPoint)),"The reviewed claim executable dependency is missing.");
 for(const input of inputs){const live=await scope.client.getCellLiveNoCache(input.outPoint,true,true);assert(live&&live.cellOutput.eq(input.cellOutput)&&live.outputData===input.outputData,"A reviewed claim input is no longer live.");}return fee;
}
export async function prepareLeaderboardClaim(scope:ProfileReadScope,signer:ccc.Signer,periodId:string):Promise<PreparedLeaderboardClaim>{
 const fresh=await personalTipScope(scope,signer),settled=await readPublicLeaderboardSettlement(fresh,periodId),claim=settled?.claims.find(c=>c.recipient.eq(fresh.walletLock));assert(claim&&!claim.claimed,"There is no unclaimed allocation for this wallet.");const code=await verifyLeaderboardClaimCode(fresh),pool=claim.cell;
 const interruptedHash=await checkInterruptedClaim(fresh,leaderboardClaimReceiptKey(fresh,periodId,fresh.lockHash),pool);
 const tx=ccc.Transaction.from({inputs:[pool],outputs:[{capacity:pool.cellOutput.capacity,lock:fresh.walletLock,type:pool.cellOutput.type}],outputsData:[pool.outputData],cellDeps:[{outPoint:code.outPoint,depType:"code"}]});
 if(pool.cellOutput.type){const runtime=getIsolatedRuntime()!,pointType=runtime.current.testnet.ckboostPointsUdt;if(pointType&&pool.cellOutput.type.codeHash===pointType.typeHash)tx.addCellDeps({outPoint:{txHash:pointType.transactionHash,index:pointType.index},depType:"code"});else{const {qaCompletionTokenDependency}=await import("./qa-completion-token");const dep=await qaCompletionTokenDependency(fresh.client,fresh.protocolCell,pool.cellOutput.type,{requireAccepted:false});assert(dep,"The claim asset executable is not configured.");tx.addCellDeps(dep);}}
 await tx.completeFeeBy(signer,2000);const ready=await signer.prepareTransaction(tx);const inputs=await readProtocolTipTransactionInputs(fresh,ready);assert(inputs[0].outPoint.eq(pool.outPoint)&&inputs.slice(1).length>0&&inputs.slice(1).every(c=>c.cellOutput.lock.eq(fresh.walletLock)&&!c.cellOutput.type&&c.outputData==="0x"),"Claim fees require this wallet's separate plain capacity.");assert(ready.outputs.every(o=>o.lock.eq(fresh.walletLock))&&ready.outputs[0].capacity===pool.cellOutput.capacity&&ready.outputs[0].type?.hash()===pool.cellOutput.type?.hash()&&ready.outputsData[0]===pool.outputData,"The claim does not return the complete allocation to its recipient.");const fee=inputs.reduce((n,c)=>n+c.cellOutput.capacity,0n)-ready.getOutputsCapacity();assert(fee>0n&&fee<=100_000_000n,"Invalid claim network fee.");
 return {transaction:ready,pool,actor:fresh.lockHash,periodId,fee,claim,interruptedHash};
}
export interface LeaderboardClaimReceipt{schema:"ckboost-leaderboard-claim-receipt/v1";protocolHash:ccc.Hex;periodId:string;actor:ccc.Hex;pool:{txHash:ccc.Hex;index:string};transactionHash:ccc.Hex;transactionHex:ccc.Hex;phase:"signed"|"broadcast-attempted"}
export type LeaderboardClaimStatus="not-found"|"unknown"|"pending"|"confirming"|"rejected";
type ClaimStatusListener=(status:LeaderboardClaimStatus)=>void;
export {leaderboardClaimReceiptKey};
export function readLeaderboardClaimReceipt(scope:ProfileReadScope,periodId:string,actor:ccc.Hex):LeaderboardClaimReceipt|null{
 const raw=localStorage.getItem(leaderboardClaimReceiptKey(scope,periodId,actor));
 if(raw===null)return null;
 assert(raw.length>0&&raw.length<=400_000,"The saved claim receipt has an invalid size.");
 const r=JSON.parse(raw) as LeaderboardClaimReceipt;
 assert(r.schema==="ckboost-leaderboard-claim-receipt/v1"&&r.protocolHash===scope.protocolHash&&r.actor===actor&&
   r.periodId===periodId&&["signed","broadcast-attempted"].includes(r.phase),"The saved claim receipt is invalid.");
 const tx=ccc.Transaction.fromBytes(r.transactionHex);
 assert(tx.hash()===r.transactionHash&&ccc.hexFrom(tx.toBytes())===r.transactionHex&&r.pool&&
   tx.inputs[0]?.previousOutput.eq(r.pool)&&tx.outputs[0]?.lock.hash()===actor,
   "The saved claim receipt belongs to a different allocation or recipient.");
 return r;
}
const pendingClaimWrites = new Set<string>();

// A claim belongs to one allocation. A second wallet in the same period can
// proceed independently, even when a wallet prompt is still open in this tab.
async function withClaimWrite(key:string, write:()=>Promise<LeaderboardClaimReceipt>) {
 const busy = "This claim is already in progress. Check the original transaction.";
 assert(!pendingClaimWrites.has(key),busy);
 pendingClaimWrites.add(key);
 try {
  if(typeof navigator!=="undefined" && navigator.locks) {
   return await navigator.locks.request(key,{ifAvailable:true},lock=>{
    assert(lock,busy);
    return write();
   });
  }
  return await write();
 } finally {
  pendingClaimWrites.delete(key);
 }
}

// Check the size of this claim (hex, receipt fields and signature headroom).
// The storage quota can still change while the wallet is open, so the real
// signed receipt must also be read back before attempting a broadcast.
function checkClaimStorage(key:string, reviewed:ccc.Transaction){
 const probe=key+":probe";
 const value="0".repeat(2*reviewed.toBytes().length+2048);
 try{
  localStorage.setItem(probe,value);
  assert(localStorage.getItem(probe)===value,"Receipt storage unavailable.");
 }catch{
  throw new Error("Cannot save the claim receipt. Check browser storage and available space before signing.");
 }finally{
  localStorage.removeItem(probe);
 }
}

export async function signAndSubmitLeaderboardClaim(
 scope:ProfileReadScope, signer:ccc.Signer, prepared:PreparedLeaderboardClaim,
 onPhase?:(phase:"wallet"|"submit")=>void,
 onStatus?:ClaimStatusListener,
):Promise<LeaderboardClaimReceipt>{
 const {actor,periodId,pool}=prepared;
 const key=leaderboardClaimReceiptKey(scope,periodId,actor);
 return withClaimWrite(key,async()=>{
  const fresh=await personalTipScope(scope,signer);
  const checkUnused=()=>assert(!readLeaderboardClaimReceipt(scope,periodId,actor),"A saved claim needs confirmation.");
  assert(fresh.lockHash===actor,"The wallet changed before claiming.");
  checkUnused();
  const actual=await prepareLeaderboardClaim(scope,signer,periodId);
  assert(actual.interruptedHash===prepared.interruptedHash,"A previous wallet request needs review. Reopen this claim.");
  assert(actual.actor===actor&&actual.pool.outPoint.eq(pool.outPoint)&&actual.claim.payout.amount===prepared.claim.payout.amount,"The allocation changed before signing.");
  const reviewed=ccc.Transaction.fromBytes(prepared.transaction.toBytes());
  const fee=await validateClaimTransaction(fresh,reviewed,actual.pool);
  assert(fee===prepared.fee,"The reviewed claim fee changed.");
  const expectedHash=reviewed.hash();
  assert((await signer.getRecommendedAddressObj()).script.hash()===actor,"The wallet changed before signing.");
  checkUnused();
  const attempt=attemptKey(key,pool);
  assert(localStorage.getItem(attempt)===(actual.interruptedHash??null),"The previous claim changed. Review it again.");
  checkClaimStorage(key,reviewed);
  localStorage.setItem(attempt,expectedHash);
  assert(localStorage.getItem(attempt)===expectedHash,"The claim ID could not be saved. Nothing was signed.");
  // Keep the response channel open until the wallet reply is durable.
  const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue="";};
  window.addEventListener("beforeunload",warn);
  let receipt:LeaderboardClaimReceipt;
  try{
   onPhase?.("wallet");
   let signed:ccc.Transaction;
   try {
    signed=await signer.signOnlyTransaction(reviewed.clone());
   } catch (reason) {
    if(claimWalletDeclined(reason)&&localStorage.getItem(attempt)===expectedHash){
     if(prepared.interruptedHash)localStorage.setItem(attempt,prepared.interruptedHash);
     else localStorage.removeItem(attempt);
    }
    throw reason;
   }
   assert(signed.hash()===expectedHash&&(await signer.getRecommendedAddressObj()).script.hash()===actor,"The wallet changed the reviewed claim or account.");
   checkUnused();
   receipt={
    schema:"ckboost-leaderboard-claim-receipt/v1",protocolHash:scope.protocolHash,periodId,actor,
    pool:{txHash:pool.outPoint.txHash,index:ccc.numToHex(pool.outPoint.index)},
    transactionHash:signed.hash(),transactionHex:ccc.hexFrom(signed.toBytes()),phase:"signed",
   };
   localStorage.setItem(key,JSON.stringify(receipt));
   assert(localStorage.getItem(key)===JSON.stringify(receipt),"The signed claim receipt could not be saved. It was not broadcast.");
   if(localStorage.getItem(attempt)===expectedHash)localStorage.removeItem(attempt);
  }finally{
   window.removeEventListener("beforeunload",warn);
  }
  onPhase?.("submit");
  return broadcastSavedClaim(scope,signer,receipt,onStatus);
 });
}

export async function submitLeaderboardClaim(scope:ProfileReadScope,signer:ccc.Signer,receipt:LeaderboardClaimReceipt,onStatus?:ClaimStatusListener):Promise<LeaderboardClaimReceipt>{
 const key=leaderboardClaimReceiptKey(scope,receipt.periodId,receipt.actor);
 return withClaimWrite(key,()=>broadcastSavedClaim(scope,signer,receipt,onStatus));
}

function unchangedReceipt(scope:ProfileReadScope,receipt:LeaderboardClaimReceipt){
 const saved=readLeaderboardClaimReceipt(scope,receipt.periodId,receipt.actor);
 assert(saved?.transactionHex===receipt.transactionHex && saved.phase===receipt.phase &&
   saved.transactionHash===receipt.transactionHash && saved.protocolHash===receipt.protocolHash &&
   saved.pool.txHash===receipt.pool.txHash && saved.pool.index===receipt.pool.index,
   "The saved claim receipt changed. Check the original transaction again.");
 return saved;
}

// Pure lookup. A late response cannot update the UI, change a receipt or send a transaction.
async function lookupClaim(client:ccc.Client,receipt:LeaderboardClaimReceipt):Promise<LeaderboardClaimStatus|"confirmed">{
 const response=await client.getTransactionNoCache(receipt.transactionHash);
 if(response===undefined)return "not-found";
 // A node may omit the body for a negative response. Never accept another
 // transaction (including a different witness) as evidence about this receipt.
 if(response.transaction)
  assert(response.transaction.hash()===receipt.transactionHash&&ccc.hexFrom(response.transaction.toBytes())===receipt.transactionHex,
    "The claim differs from its saved public body.");
 if(response.status==="unknown"||response.status==="rejected")return response.status;
 assert(response.transaction,"Missing claim transaction body. Check again.");
 if(response.status!=="committed")return "pending";
 assert(response.blockNumber!=null&&response.blockHash,"Missing canonical claim block. Check again.");
 const [header,tip]=await Promise.all([client.getHeaderByNumberNoCache(response.blockNumber),client.getTipHeader()]);
 assert(header?.hash===response.blockHash&&header.number===response.blockNumber,"The claim is not on the canonical chain.");
 return tip.number-response.blockNumber+1n>=6n?"confirmed":"confirming";
}

function reportStatus(status:LeaderboardClaimStatus,onStatus?:ClaimStatusListener){
 onStatus?.(status);
 assert(status!=="rejected","The node rejected this claim. Keep the saved receipt for review.");
}

async function broadcastSavedClaim(scope:ProfileReadScope,signer:ccc.Signer,receipt:LeaderboardClaimReceipt,onStatus?:ClaimStatusListener):Promise<LeaderboardClaimReceipt>{
 const saved=unchangedReceipt(scope,receipt);
 const {periodId,actor}=saved;
 const tx=ccc.Transaction.fromBytes(saved.transactionHex);
 // Time out only the read-only preflight. The attempted marker and dispatch
 // must remain outside the race, even when a wallet or RPC ignores cancellation.
 const status=await withProfileDeadline(async signal=>{
  const fresh=await personalTipScope(scope,signer);
  assert(fresh.lockHash===actor,"The saved claim or connected wallet changed.");
  const existing=await lookupClaim(scope.client,saved);
  if(existing!=="not-found"||saved.phase!=="signed")return existing;
  const settled=await readPublicLeaderboardSettlement(fresh,periodId,signal);
  const claim=settled?.claims.find(c=>c.recipient.eq(fresh.walletLock));
  assert(claim&&!claim.claimed&&claim.cell.outPoint.eq(saved.pool),"The reward was already claimed or changed.");
  await validateClaimTransaction(fresh,tx,claim.cell);
  assert((await signer.getRecommendedAddressObj()).script.hash()===actor,"The wallet changed before submission.");
  return "ready" as const;
 }).catch(error=>{
  if(error instanceof DiscoveryTimeoutError)throw new Error("Claim submission checks timed out. Check the saved transaction again.");
  throw error;
 });
 unchangedReceipt(scope,saved);
 if(status!=="ready"){
  // Clearing an already confirmed receipt still needs an explicit confirmation check.
  reportStatus(status==="confirmed"?"confirming":status,onStatus);
  assert(status!=="not-found","The previous broadcast outcome is unknown. Check confirmation before retrying.");
  assert(status!=="unknown","The node returned an unknown claim status. Check the original transaction again.");
  return saved;
 }
 const key=leaderboardClaimReceiptKey(scope,periodId,actor);
 const attempted:LeaderboardClaimReceipt={...saved,phase:"broadcast-attempted"};
 localStorage.setItem(key,JSON.stringify(attempted));
 assert(localStorage.getItem(key)===JSON.stringify(attempted),"The broadcast receipt could not be saved.");
 const ack=await signer.client.sendTransaction(tx);
 assert(ack===saved.transactionHash,"Unexpected claim acknowledgement. Check the saved transaction.");
 return attempted;
}
export async function confirmLeaderboardClaim(scope:ProfileReadScope,receipt:LeaderboardClaimReceipt,onStatus?:ClaimStatusListener):Promise<boolean>{
 const {client}=scope, {periodId,actor}=receipt;
 const key=leaderboardClaimReceiptKey(scope,periodId,actor);
 const saved=unchangedReceipt(scope,receipt);
 const status=await withProfileDeadline(()=>lookupClaim(client,saved)).catch(error=>{
  if(error instanceof DiscoveryTimeoutError)throw new Error("Claim confirmation timed out. Check the original transaction again.");
  throw error;
 });
 unchangedReceipt(scope,saved);
 if(status!=="confirmed"){
  reportStatus(status,onStatus);
  return false;
 }
 localStorage.removeItem(key);
 return true;
}
