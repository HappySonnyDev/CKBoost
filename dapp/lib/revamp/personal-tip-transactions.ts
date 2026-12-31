import {ccc,udt,ssri} from "@ckb-ccc/connector-react";
import {ConnectedTypeID,TippingData} from "ssri-ckboost/types";
import {getIsolatedRuntime} from "@/lib/ckb/isolated-runtime.mjs";
import {readTipHistoryIndex} from "./tip-history-index";
import {makeHistoryCheckpoint, verifiedHistoryPrefix, type HistoryCheckpoint} from "./history-checkpoint";
import {reviewedQaDeploymentReaders} from "./reviewed-qa-deployment";
import {udtRegistry} from "@/lib/services/udt-registry";
import {assertAdminQaScope} from "./admin-campaigns-approval";
import {adminTipAssets,buildProtocolTipRows,legacyTipSettings,readProtocolTip,readProtocolTipTransactionInputs,tipPoolLock} from "./admin-tipping-model";
import {readProtocolAdminRegistry} from "./admin-registry-service";
import {QA_UDT_TYPE_SCRIPT,QA_UDT_METADATA} from "./qa-udt-setup";
import {qaCompletionTokenDependency} from "./qa-completion-token";
import {parseRewardAmount,type AdminRewardsAsset} from "./admin-rewards-model";
import {makeProfileReadScope,readProfilePages,withProfileDeadline,type ProfileReadScope} from "./profile-model";
import {readDiscoveryProtocol} from "./discovery-cells";

const PREFIX="CKBOOST_TIP_V1\n",MAX_FEE=100_000_000n;
export interface PersonalTipMemo {schema:"ckboost-personal-tip/v1";protocolHash:ccc.Hex;sender:ccc.Hex;recipient:ccc.Hex;assetId:string;amount:string;message:string;proposalId:ccc.Hex|null}
export interface PersonalTipPrepared {transaction:ccc.Transaction;memo:PersonalTipMemo;asset:AdminRewardsAsset;fee:bigint;recipientCapacity:bigint;actor:ccc.Hex}
export interface PersonalTipReceipt {schema:"ckboost-personal-tip-receipt/v1";phase:"signed"|"broadcast-attempted";transactionHash:ccc.Hex;transactionHex:ccc.Hex;memo:PersonalTipMemo}
export function personalTipAssets(scope:ProfileReadScope):AdminRewardsAsset[]{
 const assets=adminTipAssets(scope).filter(a=>a.kind!=="points"),runtime=getIsolatedRuntime();
 if(runtime?.protocol.typeHash===scope.protocolHash&&runtime.network===scope.network&&scope.protocol.protocol_config.script_code_hashes.accepted_udt_type_scripts.some(s=>ccc.Script.from(s).eq(QA_UDT_TYPE_SCRIPT))&&!assets.some(a=>a.id===ccc.Script.from(QA_UDT_TYPE_SCRIPT).hash()))assets.push({id:ccc.Script.from(QA_UDT_TYPE_SCRIPT).hash(),kind:"udt",symbol:QA_UDT_METADATA.symbol,decimals:QA_UDT_METADATA.decimals,typeScript:QA_UDT_TYPE_SCRIPT});
 return assets;
}
export function canonicalPersonalTipAsset(scope:ProfileReadScope,asset:AdminRewardsAsset):AdminRewardsAsset{
 const exact=personalTipAssets(scope).find(a=>a.id===asset.id);if(!exact||exact.kind!==asset.kind||exact.decimals!==asset.decimals||exact.kind!=="ckb"&&(!asset.typeScript||!ccc.Script.from(exact.typeScript!).eq(asset.typeScript)))throw new Error("The selected tip asset changed.");return exact;
}
export async function personalTipScope(scope:ProfileReadScope,signer:ccc.Signer):Promise<ProfileReadScope>{
 assertAdminQaScope(scope);const address=await signer.getRecommendedAddressObj();if(signer.client.addressPrefix!=="ckt"||scope.network!=="testnet")throw new Error("Personal tipping is currently enabled only in isolated Testnet QA.");
 const cell=await readDiscoveryProtocol(scope.client,scope.protocolCell.cellOutput.type!);if(cell.cellOutput.type?.hash()!==scope.protocolHash)throw new Error("The protocol changed.");return makeProfileReadScope(scope.client,cell,address,scope.network);
}
export async function readPersonalTipBalance(scope:ProfileReadScope,asset:AdminRewardsAsset,signal?:AbortSignal):Promise<bigint>{
 asset=canonicalPersonalTipAsset(scope,asset);
 const filter:NonNullable<Parameters<typeof readProfilePages>[1]["filter"]>=asset.typeScript
  ?{script:asset.typeScript}
  :{scriptLenRange:[0,1],outputDataLenRange:[0,1]};
 const cells=await readProfilePages(scope,{script:scope.walletLock,scriptType:"lock",scriptSearchMode:"exact",withData:true,filter},`personal-tip-balance:${scope.lockHash}:${asset.id}`,signal);
 return cells.reduce((sum,c)=>{if(!c.cellOutput.lock.eq(scope.walletLock))return sum;if(asset.kind==="ckb")return !c.cellOutput.type&&c.outputData==="0x"?sum+c.cellOutput.capacity:sum;if(!c.cellOutput.type?.eq(asset.typeScript!))return sum;if(ccc.bytesFrom(c.outputData).length!==16)throw new Error("Invalid wallet asset balance data.");return sum+ccc.numLeFromBytes(c.outputData);},0n);
}
async function assetUdt(scope:ProfileReadScope,asset:AdminRewardsAsset){
 const type=ccc.Script.from(asset.typeScript!),qa=await qaCompletionTokenDependency(scope.client,scope.protocolCell,type);if(qa)return new udt.Udt(qa.outPoint,type);
 const token=udtRegistry.getTokenByScriptHash(type.hash());if(!token||token.network!==scope.network)throw new Error("No verified token executable is configured.");
 const cells=await readProfilePages(scope,{script:token.contractScript,scriptType:"type",scriptSearchMode:"exact",withData:true},`personal-token-code:${type.hash()}`);if(cells.length!==1||cells[0].cellOutput.type?.hash()!==type.codeHash)throw new Error("The exact token executable is unavailable or ambiguous.");
 return new udt.Udt(cells[0].outPoint,type,token.ssri?{executor:new ssri.ExecutorJsonRpc(process.env.NEXT_PUBLIC_SSRI_EXECUTOR_URL||"http://localhost:9090")}:undefined);
}
// A proposal-bound payment is an ordinary transfer. Its inputs do not spend
// the proposal, so a valid transfer alone cannot prove it is still open.
export class ProposalTipUnavailable extends Error {
 constructor(message:string,readonly closed=false){super(message);}
}
async function checkProposalTip(scope:ProfileReadScope,signer:ccc.Signer,id:ccc.Hex,recipient:ccc.Hex){
 try{
  await withProfileDeadline(async signal=>{
   const records=await readProtocolTip(scope,id,signal);
   if(records.length!==1||records[0].id!==id)throw new Error("Missing proposal");
   const {cell,data}=records[0];
   const owner=ccc.Script.from({
    codeHash:ccc.hexFrom(scope.protocol.protocol_config.script_code_hashes.ckb_boost_protocol_lock_code_hash),
    hashType:"type",args:ccc.hexFrom(ConnectedTypeID.encode({type_id:data.proposer_lock_hash,connected_key:scope.protocolHash})),
   });
   if(!cell.cellOutput.lock.eq(owner)||ccc.hexFrom(TippingData.encode(data))!==cell.outputData)throw new Error("Invalid proposal");
   // New proposals carry their own immutable duration. Only untagged ones
   // need the registry's current default, just as on the public detail page.
   const tagged=data.metadata.contribution_type_tags.some(t=>t.startsWith("ckboost:expiration-seconds:"));
   const registry=tagged?null:await readProtocolAdminRegistry(scope,signal);
   if(!tagged&&(!registry?.available||!registry.data||!registry.cell))throw new Error("Missing proposal policy");
   const checks=[scope.protocolCell,cell,...(registry?.cell?[registry.cell]:[])];
   await Promise.all(checks.map(async indexed=>{
    const live=await scope.client.getCellLiveNoCache(indexed.outPoint,true,true);
    if(!live?.outPoint.eq(indexed.outPoint)||!live.cellOutput.eq(indexed.cellOutput)||live.outputData!==indexed.outputData)throw new Error("Stale proposal state");
   }));
   if((await signer.getRecommendedAddressObj()).script.hash()!==scope.lockHash){
    throw new ProposalTipUnavailable("The signing wallet changed. Return to the original wallet to check this payment.");
   }
   const [row]=buildProtocolTipRows(scope,records,registry?.data?.tipping??legacyTipSettings(scope));
   if(row.status!=="endorsing"||data.status!=="approved"||data.granted_at!==0n||!row.createdAt||row.recipient.lockHash!==recipient){
    throw new ProposalTipUnavailable("This proposal is no longer endorsing or its recipient changed. No payment was submitted.",true);
   }
  });
 }catch(error){
  if(error instanceof ProposalTipUnavailable)throw error;
  throw new ProposalTipUnavailable("The current proposal and recipient could not be verified. No payment was submitted. Refresh and try again.");
 }
}
export async function preparePersonalTip(options:{scope:ProfileReadScope;signer:ccc.Signer;recipient:ccc.ScriptLike;asset:AdminRewardsAsset;amount:string;message:string;proposalId?:ccc.Hex|null}):Promise<PersonalTipPrepared>{
 const scope=await personalTipScope(options.scope,options.signer),actor=scope.lockHash,target=ccc.Script.from(options.recipient),asset=canonicalPersonalTipAsset(scope,options.asset),amount=parseRewardAmount(options.amount,asset.decimals);
 if(target.hash()===actor)throw new Error("Choose another contributor to send a tip.");if(options.message.length>500)throw new Error("The message must be 500 characters or fewer.");
 if(options.proposalId!=null){
  if(!/^0x[0-9a-f]{64}$/.test(options.proposalId))throw new Error("Invalid proposal identity.");
  await checkProposalTip(scope,options.signer,options.proposalId,target.hash());
 }
 const balance=await readPersonalTipBalance(scope,asset);if(amount>balance)throw new Error("The amount exceeds your wallet balance.");
 let tx=ccc.Transaction.from({});
 if(asset.kind==="ckb"){const minimum=ccc.CellOutput.from({lock:target},"0x").capacity;if(amount<minimum)throw new Error(`This recipient requires at least ${Number(minimum)/1e8} CKB for an output cell.`);tx.addOutput({lock:target,capacity:amount},"0x");}
 else{const token=await assetUdt(scope,asset),result=await token.transfer(options.signer,[{to:target,amount}],tx);if(!result.res)throw new Error("Token transfer preparation failed.");tx=result.res;await token.completeBy(tx,options.signer);}
 // Select enough plain capacity for the sender's actual change lock and fee
 // before placing the signed memo after all inputs. Fee completion runs once;
 // a second change-output pass would incorrectly require another change cell.
 const changeMinimum=ccc.CellOutput.from({lock:scope.walletLock},"0x").capacity;
 await tx.completeInputsByCapacity(options.signer,changeMinimum+MAX_FEE);
 const memo:PersonalTipMemo={schema:"ckboost-personal-tip/v1",protocolHash:scope.protocolHash,sender:actor,recipient:target.hash(),assetId:asset.id,amount:amount.toString(),message:options.message.trim(),proposalId:options.proposalId??null};
 while(tx.witnesses.length<tx.inputs.length)tx.witnesses.push("0x");tx.witnesses.push(ccc.hexFrom(ccc.bytesFrom(PREFIX+JSON.stringify(memo),"utf8")));
 await tx.completeFeeBy(options.signer,2000,undefined,{shouldAddInputs:false});tx=await options.signer.prepareTransaction(tx);
 const inputs=await readLivePersonalTipInputs(scope,tx);if(inputs.some(i=>!i.cellOutput.lock.eq(scope.walletLock)))throw new Error("The tip contains an input not owned by the signing wallet.");
 const fee=inputs.reduce((n,c)=>n+c.cellOutput.capacity,0n)-tx.getOutputsCapacity();if(fee<0n||fee>MAX_FEE)throw new Error("The transfer fee exceeds the reviewed QA limit.");
 tx.outputs.forEach((o,i)=>{if(o.capacity<ccc.CellOutput.from({lock:o.lock,type:o.type},tx.outputsData[i]).capacity)throw new Error("A transfer output is below its minimum capacity.");});
 if(!await verifyTipWithInputs(scope,tx,memo,async()=>inputs))throw new Error("The prepared recipient or amount does not match the tip.");
 const latest=await personalTipScope(scope,options.signer);if(latest.lockHash!==actor||latest.protocolCell.outputData!==scope.protocolCell.outputData)throw new Error("The wallet or accepted assets changed. Review the tip again.");
 return {transaction:tx,memo,asset,fee,recipientCapacity:tx.outputs.filter(o=>o.lock.eq(target)).reduce((n,o)=>n+o.capacity,0n),actor};
}
export function personalTipReceiptKey(scope:ProfileReadScope,actor:ccc.Hex){return `ckboost:personal-tip:${scope.network}:${scope.protocolHash}:${actor}`;}
function matchesTipWitness(tx:ccc.Transaction,memo:PersonalTipMemo) {
 const encoded=ccc.hexFrom(ccc.bytesFrom(PREFIX+JSON.stringify(memo),"utf8"));
 return tx.witnesses.filter(w=>w===encoded).length===1&&tx.witnesses.indexOf(encoded)>=tx.inputs.length;
}
function tipRecipientLock(tx:ccc.Transaction,memo:PersonalTipMemo) {
 const targets=tx.outputs.flatMap((output,i)=>output.lock.hash()===memo.recipient?[{output,data:tx.outputsData[i]}]:[]);
 if(targets.length!==1)throw new Error("The saved tip recipient is invalid.");
 const [{output,data}]=targets;
 const amount=memo.assetId==="ckb"
   ? !output.type&&data==="0x"?output.capacity:null
   : output.type?.hash()===memo.assetId&&ccc.bytesFrom(data).length===16?ccc.numLeFromBytes(data):null;
 if(amount!==BigInt(memo.amount))throw new Error("The saved tip asset or amount is invalid.");
 return output.lock;
}
function decodePersonalTipReceipt(raw:string){
 if(raw.length>400_000)throw new Error("Invalid saved tip receipt.");
 const r=JSON.parse(raw) as PersonalTipReceipt,tx=ccc.Transaction.fromBytes(r.transactionHex);
 if(r.schema!=="ckboost-personal-tip-receipt/v1"||!["signed","broadcast-attempted"].includes(r.phase)||tx.hash()!==r.transactionHash||!validPersonalTipMemo(r.memo)||!tx.inputs.length||!matchesTipWitness(tx,r.memo))throw new Error("The saved personal tip receipt is invalid.");
 return {receipt:r,lock:tipRecipientLock(tx,r.memo),tx};
}
export function parsePersonalTipReceipt(raw:string):PersonalTipReceipt{
 return decodePersonalTipReceipt(raw).receipt;
}
// One pending transaction per sender, including deposits. Never alias it to the
// open form or make another transfer possible by changing recipient or asset.
export function readSavedPersonalTip(scope:ProfileReadScope,actor:ccc.Hex) {
 const raw=localStorage.getItem(personalTipReceiptKey(scope,actor));
 if(raw===null)return null;
 const {receipt,lock}=decodePersonalTipReceipt(raw);
 if(receipt.memo.sender!==actor||receipt.memo.protocolHash!==scope.protocolHash)throw new Error("The saved tip belongs to another wallet or protocol.");
 return {receipt,lock,address:ccc.Address.fromScript(lock,scope.client).toString(),poolDeposit:lock.eq(tipPoolLock(scope))};
}
export async function confirmPersonalTip(scope:ProfileReadScope,actor:ccc.Hex,receipt:PersonalTipReceipt) {
 const parent=await scope.client.getTransactionNoCache(receipt.transactionHash);
 if(parent?.status!=="committed"||parent.blockNumber==null)return false;
 const [header,tip]=await Promise.all([scope.client.getHeaderByNumberNoCache(parent.blockNumber),scope.client.getTipHeader()]);
 if(parent.transaction.hash()!==receipt.transactionHash||ccc.hexFrom(parent.transaction.toBytes())!==receipt.transactionHex||!header||header.hash!==parent.blockHash)throw new Error("The saved transaction is not on the canonical chain.");
 if(tip.number-parent.blockNumber+1n<6n)return false;
 if(readSavedPersonalTip(scope,actor)?.receipt.transactionHex!==receipt.transactionHex)throw new Error("The saved transaction receipt changed.");
 localStorage.removeItem(personalTipReceiptKey(scope,actor));
 return true;
}
export async function signPersonalTip(scope:ProfileReadScope,signer:ccc.Signer,prepared:PersonalTipPrepared,onWalletRequest?:()=>void):Promise<PersonalTipReceipt>{
 const fresh=await personalTipScope(scope,signer),key=personalTipReceiptKey(fresh,prepared.actor);if(fresh.lockHash!==prepared.actor)throw new Error("The signing wallet changed.");if(localStorage.getItem(key)!==null)throw new Error("Confirm the previous saved personal tip before signing another one.");
 const reviewed=ccc.Transaction.fromBytes(prepared.transaction.toBytes()),expectedHash=reviewed.hash(),inputs=await readLivePersonalTipInputs(fresh,reviewed);
 if(!await verifyTipWithInputs(fresh,reviewed,prepared.memo,async()=>inputs))throw new Error("The reviewed personal tip changed.");
 const fee=inputs.reduce((n,c)=>n+c.cellOutput.capacity,0n)-reviewed.getOutputsCapacity(),recipientCapacity=reviewed.outputs.filter(o=>o.lock.hash()===prepared.memo.recipient).reduce((n,o)=>n+o.capacity,0n);
 if(fee!==prepared.fee||recipientCapacity!==prepared.recipientCapacity)throw new Error("The reviewed fee or recipient storage changed.");
 if(prepared.memo.proposalId)await checkProposalTip(fresh,signer,prepared.memo.proposalId,prepared.memo.recipient);
 if(localStorage.getItem(key)!==null)throw new Error("Confirm the previous saved personal tip before signing another one.");
 onWalletRequest?.();
 const signed=await signer.signOnlyTransaction(reviewed.clone());if(signed.hash()!==expectedHash||!await verifyTipWithInputs(fresh,signed,prepared.memo,async()=>inputs))throw new Error("The wallet changed the reviewed transfer body or memo.");
 if((await personalTipScope(scope,signer)).lockHash!==prepared.actor)throw new Error("The signing wallet changed.");
 if(localStorage.getItem(key)!==null)throw new Error("Another saved transaction needs confirmation. Nothing was broadcast.");
 const receipt:PersonalTipReceipt={schema:"ckboost-personal-tip-receipt/v1",phase:"signed",transactionHash:signed.hash(),transactionHex:ccc.hexFrom(signed.toBytes()),memo:prepared.memo};localStorage.setItem(key,JSON.stringify(receipt));if(localStorage.getItem(key)!==JSON.stringify(receipt))throw new Error("The public signed receipt could not be saved. It was not broadcast.");return receipt;
}
export async function submitPersonalTip(scope:ProfileReadScope,signer:ccc.Signer,receipt:PersonalTipReceipt):Promise<void>{
 const fresh=await personalTipScope(scope,signer),key=personalTipReceiptKey(fresh,receipt.memo.sender);if(fresh.lockHash!==receipt.memo.sender||receipt.memo.protocolHash!==scope.protocolHash)throw new Error("The personal tip belongs to a different wallet or protocol.");
 const saved=localStorage.getItem(key);
 if(!saved)throw new Error("The saved tip receipt changed.");
 const {receipt:stored,tx}=decodePersonalTipReceipt(saved);
 if(stored.transactionHex!==receipt.transactionHex||stored.transactionHash!==receipt.transactionHash||JSON.stringify(stored.memo)!==JSON.stringify(receipt.memo))throw new Error("The saved tip receipt changed.");
 if(stored.phase!=="signed"||receipt.phase!=="signed")throw new Error("The previous broadcast outcome is unknown. Check confirmation before retrying.");
 const existing=await fresh.client.getTransactionNoCache(stored.transactionHash);
 if(existing){
  if(ccc.hexFrom(existing.transaction.toBytes())!==stored.transactionHex)throw new Error("The transaction acknowledgement is inconsistent.");
 }else{
  const inputs=await readLivePersonalTipInputs(fresh,tx);
  if(!await verifyTipWithInputs(fresh,tx,stored.memo,async()=>inputs))throw new Error("The saved transfer cannot be verified.");
  // Never gate recovery of an already observed transaction on today's status.
  // A blocked new send must leave the saved signed receipt byte-for-byte intact.
  if(stored.memo.proposalId)await checkProposalTip(fresh,signer,stored.memo.proposalId,stored.memo.recipient);
 }
 if(localStorage.getItem(key)!==saved)throw new Error("The saved tip receipt changed.");
 const attempted=JSON.stringify({...stored,phase:"broadcast-attempted"});localStorage.setItem(key,attempted);if(localStorage.getItem(key)!==attempted)throw new Error("The broadcast receipt could not be saved. Nothing was sent.");
 if(existing)return;
 const hash=await signer.client.sendTransaction(tx);if(hash!==stored.transactionHash)throw new Error("The node returned a different transaction hash.");
}
async function readLivePersonalTipInputs(scope:ProfileReadScope,tx:ccc.Transaction):Promise<ccc.Cell[]>{
 if(!tx.inputs.length||tx.inputs.length>100)throw new Error("The tip exceeds the input proof budget.");
 // The node can prove an unspent output directly, without downloading its
 // parent transaction. Confirmed history still uses the canonical parent.
 return Promise.all(tx.inputs.map(async ({previousOutput})=>{
  const cell=await withProfileDeadline(()=>scope.client.getCellLiveNoCache(previousOutput,true,true));
  if(!cell?.outPoint.eq(previousOutput))throw new Error("A reviewed tip input changed. Review a new transaction.");
  return cell;
 }));
}
export function validPersonalTipMemo(memo:unknown):memo is PersonalTipMemo{
 if(!memo||typeof memo!=="object")return false;const m=memo as PersonalTipMemo;
 return m.schema==="ckboost-personal-tip/v1"&&typeof m.protocolHash==="string"&&/^0x[0-9a-f]{64}$/.test(m.protocolHash)&&typeof m.sender==="string"&&/^0x[0-9a-f]{64}$/.test(m.sender)&&typeof m.recipient==="string"&&/^0x[0-9a-f]{64}$/.test(m.recipient)&&m.sender!==m.recipient&&typeof m.assetId==="string"&&m.assetId.length<=100&&typeof m.amount==="string"&&/^[1-9][0-9]{0,77}$/.test(m.amount)&&typeof m.message==="string"&&m.message.length<=500&&(m.proposalId===null||typeof m.proposalId==="string"&&/^0x[0-9a-f]{64}$/.test(m.proposalId));
}
export async function verifyPersonalTipMemo(scope:ProfileReadScope,tx:ccc.Transaction,memo:PersonalTipMemo):Promise<boolean>{
 return verifyTipWithInputs(scope,tx,memo);
}
async function verifyTipWithInputs(scope:ProfileReadScope,tx:ccc.Transaction,memo:PersonalTipMemo,readInputs=()=>readProtocolTipTransactionInputs(scope,tx)):Promise<boolean>{
 if(!validPersonalTipMemo(memo)||memo.protocolHash!==scope.protocolHash||tx.version!==0n||tx.inputs.length===0||tx.inputs.length>100||tx.outputs.length!==tx.outputsData.length||tx.toBytes().length>200_000||new Set(tx.inputs.map(i=>`${i.previousOutput.txHash}:${i.previousOutput.index}`)).size!==tx.inputs.length||tx.inputs.some(i=>i.since!==0n))return false;
 const asset=personalTipAssets(scope).find(a=>a.id===memo.assetId);if(!asset)return false;
 if(!matchesTipWitness(tx,memo))return false;
 const inputs=await readInputs();
 if(inputs.length!==tx.inputs.length||inputs.some((cell,i)=>!cell.outPoint.eq(tx.inputs[i].previousOutput)||cell.cellOutput.lock.hash()!==memo.sender))return false;
 const allowed=(o:ccc.CellOutput,data:ccc.Hex)=>!o.type&&data==="0x"||asset.kind==="udt"&&o.type?.eq(asset.typeScript!)&&ccc.bytesFrom(data).length===16;
 if(inputs.some(c=>!allowed(c.cellOutput,c.outputData))||tx.outputs.some((o,i)=>![memo.sender,memo.recipient].includes(o.lock.hash())||!allowed(o,tx.outputsData[i])||o.capacity<ccc.CellOutput.from({lock:o.lock,type:o.type},tx.outputsData[i]).capacity))return false;
 const targets=tx.outputs.flatMap((o,i)=>o.lock.hash()===memo.recipient?[{output:o,data:tx.outputsData[i]}]:[]);
 if(targets.length!==1||asset.kind==="udt"&&(!targets[0].output.type?.eq(asset.typeScript!)||targets[0].output.capacity!==ccc.CellOutput.from({lock:targets[0].output.lock,type:targets[0].output.type},targets[0].data).capacity))return false;
 const fee=inputs.reduce((n,c)=>n+c.cellOutput.capacity,0n)-tx.getOutputsCapacity();if(fee<=0n||fee>MAX_FEE||!inputs.some(c=>!c.cellOutput.type&&c.outputData==="0x"))return false;
 const amount=(output:ccc.CellOutput,data:ccc.Hex)=>asset.kind==="ckb"?!output.type&&data==="0x"?output.capacity:0n:output.type?.eq(asset.typeScript!)&&ccc.bytesFrom(data).length===16?ccc.numLeFromBytes(data):0n;
 const received=tx.outputs.reduce((n,o,i)=>o.lock.hash()===memo.recipient?n+amount(o,tx.outputsData[i]):n,0n),sent=inputs.reduce((n,c)=>n+amount(c.cellOutput,c.outputData),0n)-tx.outputs.reduce((n,o,i)=>o.lock.hash()===memo.sender?n+amount(o,tx.outputsData[i]):n,0n);
 return received===BigInt(memo.amount)&&(asset.kind==="ckb"?sent===received+fee:sent===received);
}
export interface PersonalTipEvent {id:string;memo:PersonalTipMemo;at:number;transactionHash:ccc.Hex}

// A display-only checkpoint. Revalidate both the canonical block and *all*
// indexed positions on refresh, including those that had no tip witness.
// Retain a few recent wallets per client, never raw transactions or inputs.
type PersonalTipSnapshot = {checkpoint: HistoryCheckpoint; events: PersonalTipEvent[]};
const recentHistory = new WeakMap<ccc.Client, Map<string, PersonalTipSnapshot>>();

export async function readPersonalTipHistory(
  scope: ProfileReadScope, lock: ccc.Script, signal?: AbortSignal,
): Promise<PersonalTipEvent[]> {
  const {client, protocolCell} = scope, wallet = lock.hash();
  const key = [scope.network, scope.protocolHash, protocolCell.outPoint.txHash, protocolCell.outPoint.index, wallet].join(":");
  const snapshots = recentHistory.get(client) ?? new Map<string, PersonalTipSnapshot>();
  recentHistory.set(client, snapshots);
  const previous = snapshots.get(key);
  const anchor = await withProfileDeadline(() => client.getTipHeader(), signal);
  const entries = await readTipHistoryIndex(client, lock, anchor.number, signal);
  const prefix = previous && await withProfileDeadline(
    active => verifiedHistoryPrefix(previous.checkpoint, client, anchor, entries, active), signal,
  );
  const events: PersonalTipEvent[] = previous && prefix ? [...previous.events] : [];
  const deployments = reviewedQaDeploymentReaders(scope, signal);

  async function inspect(hash: ccc.Hex, block: bigint) {
    const deployment = deployments.get(hash);
    if (deployment) {
      if ((await deployment()).blockNumber !== block) throw new Error("Tip history deployment height changed.");
      return;
    }
    const parent = await withProfileDeadline(() => client.getTransactionNoCache(hash), signal);
    if (parent?.status !== "committed" || parent.blockNumber !== block || parent.transaction.hash() !== hash)
      throw new Error("Personal tip history has an unconfirmed parent.");
    const tx = parent.transaction;
    for (const witness of tx.witnesses.slice(tx.inputs.length)) {
      let text: string;
      try { text = new TextDecoder().decode(ccc.bytesFrom(witness)); } catch { continue; }
      if (!text.startsWith(PREFIX)) continue;
      let memo: PersonalTipMemo;
      try { memo = JSON.parse(text.slice(PREFIX.length)); } catch { continue; }
      if (!validPersonalTipMemo(memo) || memo.protocolHash !== scope.protocolHash ||
          (memo.sender !== wallet && memo.recipient !== wallet)) continue;
      if (!await verifyTipWithInputs(scope, tx, memo, async () => {
        const inputHashes = new Set(tx.inputs.map(input => input.previousOutput.txHash));
        const knownParents = [...deployments].filter(([id]) => inputHashes.has(id));
        const verifiedParents = await Promise.all(knownParents.map(async ([, read]) => (await read()).transaction));
        return readProtocolTipTransactionInputs(scope, tx, signal, verifiedParents);
      })) continue;
      const header = await withProfileDeadline(() => client.getHeaderByNumberNoCache(block), signal);
      if (!header || header.hash !== parent.blockHash) throw new Error("Personal tip history is no longer canonical.");
      events.push({id: `${hash}:${memo.assetId}`, memo, at: Number(header.timestamp), transactionHash: hash});
    }
  }

  // Bound concurrent RPCs, not the number of transactions an account may have.
  let next = prefix?.length ?? 0, failed = false;
  await Promise.all(Array.from({length: Math.min(4, entries.length - next)}, async () => {
    while (next < entries.length && !failed) {
      const [hash, block] = entries[next++];
      try { await inspect(hash, block); } catch (error) { failed = true; throw error; }
    }
  }));
  const closing = await withProfileDeadline(() => client.getHeaderByNumberNoCache(anchor.number), signal);
  if (!closing || closing.hash !== anchor.hash) throw new Error("Personal tip history is no longer canonical.");
  events.sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));
  snapshots.delete(key);
  snapshots.set(key, {checkpoint: makeHistoryCheckpoint(anchor, entries), events});
  if (snapshots.size > 8) snapshots.delete(snapshots.keys().next().value!);
  return events;
}
