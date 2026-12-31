import {findRewardPool} from "./reward-period-pools";
import {assertSameStandings,publishedPeriodRanking} from "./reward-period-settlements";
import {finalLeaderboardWitness,readFinalLeaderboardEvidence} from "./leaderboard-final-evidence";
import {ccc} from "@ckb-ccc/connector-react";
import {getLeaderboardClaimPin,makeLeaderboardClaimLock,verifyLeaderboardClaimCode,type LeaderboardClaimPin} from "./leaderboard-claims";
import {CampaignData,ConnectedTypeID,ProtocolData,UserData} from "ssri-ckboost/types";
import {getIsolatedRuntime} from "@/lib/ckb/isolated-runtime.mjs";
import {registryCanonical as canonicalJson,decodeAdminRegistry} from "./admin-registry-model";
import {isOverviewAdmin} from "./admin-overview-model";
import {profileTimestamp,withProfileDeadline,type ProfileReadScope} from "./profile-model";
import {buildRewardSettlementPreview,type RewardSettlementPreview} from "./reward-settlement-model";
import {assertRewardSettlementAppend,decodeRewardSettlementLedger,encodeRewardSettlementLedger,rewardSettlementPeriodKey,rewardSettlementRequiredStorage,rewardSettlementOutputCapacity,type RewardSettlementLedger,type RewardSettlementRecord} from "./reward-settlement-codec";
import {getRewardSettlementBinding,verifyRewardSettlementCode,verifyRewardSettlementAssetCode,type RewardSettlementBinding} from "./reward-settlement-binding";

type Guard=()=>void|boolean|Promise<void|boolean>;
export interface RewardSettlementStorage{getItem(key:string):string|null;setItem(key:string,value:string):void;removeItem?(key:string):void}
interface PublicCell{outPoint:{txHash:ccc.Hex;index:string};cellOutput:{capacity:string;lock:ccc.ScriptLike;type?:ccc.ScriptLike};outputData:ccc.Hex}
export interface RewardSettlementFingerprints{profileHash:string;protocolHash:ccc.Hex;actorLockHash:ccc.Hex;protocolPoint:string;registryPoint:string;ledgerPoint:string;protocolDataHash:ccc.Hex;registryDataHash:ccc.Hex;ledgerDataHash:ccc.Hex;previewHash:ccc.Hex;periodKey:ccc.Hex}
export interface PreparedRewardSettlement{
 schema:"ckboost-reward-settlement-prepared/v1";claimPin?:LeaderboardClaimPin;transaction:ccc.Transaction;record:RewardSettlementRecord;beforeLedger:ccc.Cell;
 storageCkbShannons:bigint;ledgerIncreaseShannons:bigint;feeShannons:bigint;scopeFingerprints:RewardSettlementFingerprints;
 /** All snapshots are copied. Confirmation re-proves canonical parents rather than trusting these labels. */
 beforeProtocol:ccc.Cell;beforeRegistry:ccc.Cell;inputs:ccc.Cell[];sources:ccc.Cell[];assetCode:ccc.Cell|null;preview:RewardSettlementPreview;
}
export interface RewardSettlementReceipt{
 schema:"ckboost-reward-settlement-receipt/v1";claimPin?:LeaderboardClaimPin;network:"testnet";profileHash:string;protocolHash:ccc.Hex;registryTypeHash:ccc.Hex;ledgerType:ccc.ScriptLike;actorLockHash:ccc.Hex;periodId:string;periodKey:ccc.Hex;
 transactionHash:ccc.Hex;signedTransaction:ccc.Hex;phase:"signed"|"broadcast-attempted";scopeFingerprints:RewardSettlementFingerprints;
 before:{protocol:PublicCell;registry:PublicCell;ledger:PublicCell;inputs:PublicCell[];sources:PublicCell[];assetCode:PublicCell|null};preview:RewardSettlementPreview;
}
export type RewardSettlementConfirmation={status:"confirmed";transactionHash:ccc.Hex;message:string;record:RewardSettlementRecord;ledger:ccc.Cell}|{status:"pending"|"unknown"|"rejected";transactionHash:ccc.Hex;message:string;record?:undefined;ledger?:undefined};
interface Context{scope:ProfileReadScope;binding:RewardSettlementBinding;isCurrent:Guard;signal?:AbortSignal}
interface PrepareOptions extends Context{claimable?:boolean;signer:ccc.Signer;registryCell:ccc.Cell;preview:RewardSettlementPreview}
interface SendOptions extends PrepareOptions{
 prepared:PreparedRewardSettlement;
 storage?:RewardSettlementStorage;
 onSigning?:()=>void;
 onSigned?:(transactionHash:ccc.Hex)=>void;
 onBroadcast?:(receipt:RewardSettlementReceipt)=>void|Promise<void>;
 revalidate?:()=>Promise<void>;
}
const MAX_FEE=100_000_000n,MAX_RECEIPT_BYTES=2_000_000,MAX_TX_BYTES=500_000;
const memory=new Map<string,RewardSettlementReceipt>(),busy=new Set<string>();
const registryCanonical=(v:unknown)=>canonicalJson(JSON.parse(JSON.stringify(v,(_key,x)=>typeof x==="bigint"?x.toString():x)));
const assert:(value:unknown,message:string)=>asserts value=(value,message)=>{if(!value)throw new Error(message);};
const point=(p:ccc.OutPointLike)=>{const x=ccc.OutPoint.from(p);return `${x.txHash}:${x.index}`;};
const script=(s:ccc.Script)=>({codeHash:s.codeHash,hashType:s.hashType,args:s.args});
const hex=(v:ccc.BytesLike)=>ccc.hexFrom(v);
const cloneCell=(c:ccc.Cell)=>ccc.Cell.from({outPoint:ccc.OutPoint.fromBytes(c.outPoint.toBytes()),cellOutput:ccc.CellOutput.fromBytes(c.cellOutput.toBytes()),outputData:c.outputData});
const same=(a:ccc.Cell|undefined,b:ccc.Cell)=>Boolean(a&&a.outPoint.eq(b.outPoint)&&hex(a.cellOutput.toBytes())===hex(b.cellOutput.toBytes())&&a.outputData===b.outputData);
const digest=(x:unknown)=>ccc.hashCkb(ccc.bytesFrom(registryCanonical(x),"utf8"));
function jsonCell(c:ccc.Cell):PublicCell{return{outPoint:{txHash:c.outPoint.txHash,index:ccc.numToHex(c.outPoint.index)},cellOutput:{capacity:c.cellOutput.capacity.toString(),lock:script(c.cellOutput.lock),...(c.cellOutput.type?{type:script(c.cellOutput.type)}:{})},outputData:c.outputData};}
const fromCell=(c:PublicCell)=>ccc.Cell.from(c);
async function current(guard:Guard){assert(await guard()!==false,"The settlement wallet or operation changed. Nothing new may be sent.");}
function bindingCurrent(scope:ProfileReadScope,binding:RewardSettlementBinding){
 const actual=getRewardSettlementBinding(scope);assert(actual&&actual.profileHash===binding.profileHash&&actual.ledgerTypeScript.eq(binding.ledgerTypeScript)&&actual.registryTypeScript.eq(binding.registryTypeScript)&&digest(actual)===digest(binding),"The exact isolated settlement binding is unavailable or changed.");
 assert(scope.network==="testnet"&&scope.client.addressPrefix==="ckt"&&isOverviewAdmin(scope)&&hex(ProtocolData.encode(scope.protocol))===scope.protocolCell.outputData,"Current isolated Testnet Admin scope is required.");
}
async function actor(options:PrepareOptions,walletClient=options.signer.client){
 await current(options.isCurrent);bindingCurrent(options.scope,options.binding);assert(options.signer.client===walletClient&&walletClient.addressPrefix==="ckt","The wallet client changed or is not Testnet.");const a=await withProfileDeadline(()=>options.signer.getRecommendedAddressObj(),options.signal,12_000);await current(options.isCurrent);assert(options.signer.client===walletClient&&a.script.eq(options.scope.walletLock)&&a.script.hash()===options.scope.lockHash,"The actual wallet account changed. Rebuild the settlement.");
}
class Proofs{
 private parents=new Map<string,Promise<{transaction:ccc.Transaction;status:"committed";blockHash?:ccc.Hex;blockNumber?:bigint}>>();
 private slots=0;private reads=0;private queue:Array<()=>void>=[];
 constructor(readonly context:Context){}
 async read<T>(fn:()=>Promise<T>){await current(this.context.isCurrent);if(this.slots>=4)await new Promise<void>(resolve=>this.queue.push(resolve));else this.slots++;try{await current(this.context.isCurrent);assert(++this.reads<=1000,"Settlement canonical proof read budget exceeded.");const v=await withProfileDeadline(fn,this.context.signal,12_000);await current(this.context.isCurrent);return v;}finally{const next=this.queue.shift();if(next)next();else this.slots--;}}
 async parent(hash:ccc.Hex){let p=this.parents.get(hash);if(!p){p=this.read(()=>this.context.scope.client.getTransactionNoCache(hash)).then(p=>{assert(p?.status==="committed","A canonical committed input parent is unavailable or mismatched.");const transaction=ccc.Transaction.fromBytes(p.transaction.toBytes());assert(transaction.hash()===hash,"A canonical committed input parent body/hash is mismatched.");return{transaction,status:"committed" as const,blockHash:p.blockHash,blockNumber:p.blockNumber};});this.parents.set(hash,p);}return p;}
 async input(p:ccc.OutPointLike){const ref=ccc.OutPoint.from(p),parent=await this.parent(ref.txHash),i=Number(ref.index);assert(parent.transaction.outputs[i]&&parent.transaction.outputsData[i]!==undefined,"A settlement input is outside its canonical parent.");return ccc.Cell.from({outPoint:ref,cellOutput:parent.transaction.outputs[i],outputData:parent.transaction.outputsData[i]});}
 async actual(cell:ccc.Cell,live=true){const c=await this.input(cell.outPoint);assert(same(c,cell),"A settlement snapshot differs from its canonical parent.");if(live)assert(same(await this.read(()=>this.context.scope.client.getCellLiveNoCache(cell.outPoint,true,true)),cell),"A settlement prerequisite/input is spent or changed. Rebuild before signing.");return c;}
 async exact(type:ccc.Script){const p=await this.read(()=>this.context.scope.client.findCellsPagedNoCache({script:type,scriptType:"type",scriptSearchMode:"exact",withData:true},"asc",2));assert(p.cells.length===1&&p.cells[0].cellOutput.type?.eq(type),"The exact settlement state is missing or ambiguous.");return this.actual(p.cells[0]);}
 async wallet(type?:ccc.Script){const all:ccc.Cell[]=[],seen=new Set<string>();let cursor:string|undefined;for(let page=0;page<20;page++){
  const result=await this.read(()=>this.context.scope.client.findCellsPagedNoCache({script:this.context.scope.walletLock,scriptType:"lock",scriptSearchMode:"exact",withData:true,filter:type?{script:type}:{scriptLenRange:[0,1],outputDataLenRange:[0,1]}},"asc",100,cursor));
  for(const c of result.cells){const k=point(c.outPoint);assert(!seen.has(k),"Repeated settlement funding input.");seen.add(k);if(!c.cellOutput.lock.eq(this.context.scope.walletLock)||(type?!c.cellOutput.type?.eq(type)||ccc.bytesFrom(c.outputData).length!==16:Boolean(c.cellOutput.type)||c.outputData!=="0x"))continue;all.push(c);assert(all.length<=90,"Settlement funding exceeds the bounded input limit.");}
  if(result.cells.length<100)return Promise.all(all.map(c=>this.actual(c)));assert(result.lastCursor&&result.lastCursor!==cursor,"Incomplete settlement funding pagination.");cursor=result.lastCursor;
 }throw new Error("Settlement funding pagination exceeded its complete-read budget.");}
}
export async function readRewardSettlementLedger(scope:ProfileReadScope,binding:RewardSettlementBinding,signal?:AbortSignal):Promise<{cell:ccc.Cell;data:RewardSettlementLedger}>{
 const client=scope.client;bindingCurrent(scope,binding);await verifyRewardSettlementCode(scope,binding,signal);const p=new Proofs({scope,binding,signal,isCurrent:()=>{bindingCurrent(scope,binding);assert(scope.client===client,"The Ledger read client changed.");}}),cell=await p.exact(binding.ledgerTypeScript);assert(cell.cellOutput.lock.eq(binding.ledgerTypeScript),"The ledger authorization lock differs from its full type.");const data=decodeRewardSettlementLedger(cell.outputData);assert(data.protocolHash===scope.protocolHash&&data.registryTypeHash===binding.registryTypeScript.hash(),"The ledger has a foreign protocol/Registry identity.");bindingCurrent(scope,binding);assert(scope.client===client,"The Ledger read client changed.");return{cell,data};
}
function canonicalPreview(preview:RewardSettlementPreview){assert(preview.ranking.length<=3000&&preview.payouts.length<=10,"Settlement preview exceeds its reviewed bound.");const rebuilt=buildRewardSettlementPreview({...preview,participants:preview.ranking});assert(registryCanonical({...rebuilt,excluded:preview.excluded})===registryCanonical(preview),"The frozen allocation differs from the deterministic preview.");return JSON.parse(registryCanonical(preview)) as RewardSettlementPreview;}
function recordFor(preview:RewardSettlementPreview,claimPin?:LeaderboardClaimPin):RewardSettlementRecord{
 const kind=preview.period.asset.kind,assetKind=kind==="ckb"?0:kind==="points"?1:2,assetScript=assetKind===0?null:ccc.Script.from(preview.period.asset.typeScript!);
 const payouts=preview.payouts.map((p,i)=>{const recipient=ccc.Script.from(p.lockScript),fullLock=claimPin?makeLeaderboardClaimLock(claimPin,preview.periodKey,recipient):recipient,amount=BigInt(p.amount);return{rank:p.rank,fullLock,amount,storageCkbShannons:rewardSettlementRequiredStorage({assetKind,assetScript},{fullLock,amount}),outIndex:i+1};});
 return{periodId:preview.period.id,configHash:preview.configDigest,evidenceHash:digest(preview),anchorHash:preview.anchor.hash,anchorHeight:BigInt(preview.anchor.number),anchorTimeMs:BigInt(preview.anchor.timestampMs),startAtMs:BigInt(preview.period.startAtMs),endAtMs:BigInt(preview.period.endAtMs),assetKind,assetScript,totalAmount:BigInt(preview.period.totalAmount),awardedAmount:BigInt(preview.distributedAmount),remainderAmount:BigInt(preview.unallocatedAmount),payouts};
}
async function configuration(p:Proofs,registryCell:ccc.Cell,preview:RewardSettlementPreview,live=true){
 const {scope,binding}=p.context;await Promise.all([p.actual(scope.protocolCell,live),p.actual(registryCell,live)]);assert(registryCell.cellOutput.type?.eq(binding.registryTypeScript)&&registryCell.cellOutput.lock.eq(binding.registryTypeScript),"The Registry is not the configured complete identity.");const registry=decodeAdminRegistry(registryCell.outputData),selected=findRewardPool(registry.periods,preview.period.id),period=selected?.period;assert(registry.protocolTypeHash===scope.protocolHash&&selected&&period&&registryCanonical(period)===registryCanonical(preview.period),"The configured reward period changed after preview.");assert(preview.protocolHash===scope.protocolHash&&preview.registryTypeHash===binding.registryTypeScript.hash()&&preview.periodKey===rewardSettlementPeriodKey(scope.protocolHash,binding.registryTypeScript.hash(),period.id),"The frozen preview belongs to another complete settlement scope.");
 if(selected.root!==period){
   const first=await publishedPeriodRanking(scope,selected.root,p.context.signal);
   assertSameStandings(first,preview);
 }
 const header=await p.read(()=>scope.client.getHeaderByNumberNoCache(BigInt(preview.anchor.number)));assert(header?.hash===preview.anchor.hash&&header.timestamp===BigInt(preview.anchor.timestampMs)&&header.number===BigInt(preview.anchor.number),"The frozen settlement anchor is no longer canonical.");const tip=await p.read(()=>scope.client.getTipHeader());assert(tip.number-header.number>=BigInt(Math.max(6,preview.anchor.confirmationTarget)),"The settlement anchor lacks its required confirmations.");
 const asset=recordFor(preview),codes=scope.protocol.protocol_config.script_code_hashes,points=ccc.Script.from({codeHash:hex(codes.ckb_boost_points_udt_type_code_hash),hashType:"type",args:scope.protocolHash});
 if(asset.assetKind===1)assert(asset.assetScript?.eq(points),"Points use a different complete protocol Script.");if(asset.assetKind===2)assert(!asset.assetScript?.eq(points)&&codes.accepted_udt_type_scripts.some(s=>ccc.Script.from(s).eq(asset.assetScript!)),"This complete UDT Script is not accepted by the current protocol.");return registry;
}
async function recipients(p:Proofs,preview:RewardSettlementPreview,registry:ReturnType<typeof decodeAdminRegistry>){
 const {scope}=p.context,codes=scope.protocol.protocol_config.script_code_hashes,approved=new Set(scope.protocol.campaigns_approved.map(hex)),sources:ccc.Cell[]=[],campaigns=new Map<string,ReturnType<typeof CampaignData.decode>>();
 for(const winner of preview.payouts){assert(winner.userTypeId&&winner.userTypeHash,"A payout has no current registered User identity.");const type=ccc.Script.from({codeHash:hex(codes.ckb_boost_user_type_code_hash),hashType:"type",args:hex(ConnectedTypeID.encode({type_id:winner.userTypeId,connected_key:scope.protocolHash}))});assert(type.hash()===winner.userTypeHash,"A payout User identity changed.");const cell=await p.exact(type),user=UserData.decode(cell.outputData);assert(hex(UserData.encode(user))===cell.outputData&&cell.cellOutput.lock.eq(winner.lockScript),"A payout wallet no longer owns its canonical User identity.");sources.push(cell);let quests=0;const seen=new Set<string>();
  for(const sub of user.submission_records){const id=hex(sub.campaign_type_id),q=ccc.numFrom(sub.quest_id),k=`${id}:${q}`;assert(!seen.has(k),"Duplicate retained quest submissions prevent eligibility proof.");seen.add(k);const at=profileTimestamp(sub.submission_timestamp);assert(at!==null,"A submission timestamp cannot prove eligibility.");if(!approved.has(id)||at<preview.period.startAtMs||at>=preview.period.endAtMs)continue;
   let campaign=campaigns.get(id);if(!campaign){assert(campaigns.size<100,"Eligibility Campaign proof budget exceeded.");const type=ccc.Script.from({codeHash:hex(codes.ckb_boost_campaign_type_code_hash),hashType:"type",args:hex(ConnectedTypeID.encode({type_id:id,connected_key:scope.protocolHash}))}),c=await p.exact(type);campaign=CampaignData.decode(c.outputData);assert(hex(CampaignData.encode(campaign))===c.outputData,"Noncanonical Campaign eligibility data.");campaigns.set(id,campaign);sources.push(c);}const found=campaign.quests.filter(x=>ccc.numFrom(x.quest_id)===q);assert(found.length<=1,"Ambiguous quest identity.");if(found[0]?.accepted_submission_user_type_ids.some(id=>hex(id)===winner.userTypeId))quests++;
  }
  const telegram=user.verification_data.telegram_personal_chat_id>0n,manual=registry.attestations.some(a=>a.verified&&a.userTypeId===winner.userTypeId&&a.userTypeHash===winner.userTypeHash&&a.walletLockHash===cell.cellOutput.lock.hash()&&a.verifiedAt<=preview.anchor.timestampMs);assert(telegram===winner.telegram&&manual===winner.manual&&quests===winner.approvedQuests,"A winner's current verification or accepted quest eligibility changed.");
 }return sources;
}
async function assetCode(p:Proofs,record:RewardSettlementRecord){
 if(record.assetKind===0||record.awardedAmount===0n)return null;const {scope,binding}=p.context,type=record.assetScript!,runtime=getIsolatedRuntime(),pin=runtime?.current.testnet.ckboostPointsUdt;
 if(pin&&type.hashType==="type"&&type.codeHash===pin.typeHash){
  const cell=await p.input({txHash:pin.transactionHash as ccc.Hex,index:pin.index});await p.actual(cell);assert(cell.cellOutput.type?.hash()===pin.typeHash&&ccc.bytesFrom(cell.outputData).length===pin.contractSize&&ccc.hashCkb(cell.outputData)===pin.dataHash,"The configured Points executable differs from its pinned full identity/bytes.");assert(cell.cellOutput.type!.codeHash==="0x00000000000000000000000000000000000000000000000000545950455f4944"&&cell.cellOutput.type!.hashType==="type"&&ccc.bytesFrom(cell.cellOutput.type!.args).length===32,"Points code has no complete canonical TypeID identity.");
  // An existing shared TypeID executable can have legitimate code-update
  // parents. Its current parent's input0 is not necessarily its genesis seed.
  // The trusted runtime pin + complete type hash + exact bytes bind that code.
  return cell;
 }
 assert(record.assetKind===2,"The current Points dependency is not configured.");return verifyRewardSettlementAssetCode(scope,binding,type,p.context.signal);
}
function fingerprints(options:PrepareOptions,ledger:ccc.Cell,preview:RewardSettlementPreview):RewardSettlementFingerprints{return{profileHash:options.binding.profileHash,protocolHash:options.scope.protocolHash,actorLockHash:options.scope.lockHash,protocolPoint:point(options.scope.protocolCell.outPoint),registryPoint:point(options.registryCell.outPoint),ledgerPoint:point(ledger.outPoint),protocolDataHash:ccc.hashCkb(options.scope.protocolCell.outputData),registryDataHash:ccc.hashCkb(options.registryCell.outputData),ledgerDataHash:ccc.hashCkb(ledger.outputData),previewHash:digest(preview),periodKey:preview.periodKey};}
function validateShape(tx:ccc.Transaction,before:ccc.Cell,inputs:readonly ccc.Cell[],record:RewardSettlementRecord,actorLock:ccc.Script,binding:RewardSettlementBinding){
 assert(tx.version===0n&&tx.inputs.length===inputs.length&&tx.inputs.length<=100&&tx.outputs.length===tx.outputsData.length&&tx.inputs.every((i,n)=>i.since===0n&&i.previousOutput.eq(inputs[n].outPoint))&&new Set(tx.inputs.map(i=>point(i.previousOutput))).size===tx.inputs.length,"Unexpected settlement input shape.");assert(tx.inputs[0].previousOutput.eq(before.outPoint)&&tx.outputs[0]?.type?.eq(binding.ledgerTypeScript)&&tx.outputs[0].lock.eq(binding.ledgerTypeScript)&&tx.outputs[0].capacity>=before.cellOutput.capacity,"Ledger identity, input or capacity floor changed.");const old=decodeRewardSettlementLedger(before.outputData),after=decodeRewardSettlementLedger(tx.outputsData[0]);assertRewardSettlementAppend(old,after);assert(registryCanonical(after.records.at(-1))===registryCanonical(record),"The actual new Ledger allocation differs from the frozen record.");assert(tx.outputs[0].capacity>=ccc.CellOutput.from({lock:binding.ledgerTypeScript,type:binding.ledgerTypeScript},tx.outputsData[0]).capacity,"Ledger output is below occupied capacity.");
 const minimum=ccc.CellOutput.from({lock:binding.ledgerTypeScript,type:binding.ledgerTypeScript},tx.outputsData[0]).capacity;assert(tx.outputs[0].capacity===(minimum>before.cellOutput.capacity?minimum:before.cellOutput.capacity),"Ledger storage differs from its exact preserved minimum.");assert(tx.headerDeps.length===1&&tx.headerDeps[0]===record.anchorHash,"The canonical allocation anchor header was changed.");let native=false,inAsset=0n,outAsset=0n,actorIn=0n,actorOut=0n;
 for(const c of inputs.slice(1)){assert(c.cellOutput.lock.eq(actorLock),"An unrelated wallet/state input is forbidden.");actorIn+=c.cellOutput.capacity;if(!c.cellOutput.type&&c.outputData==="0x")native=true;else{assert(record.assetKind===2&&c.cellOutput.type?.eq(record.assetScript!)&&ccc.bytesFrom(c.outputData).length===16,"Only the selected accepted UDT can fund settlement.");inAsset+=ccc.numLeFromBytes(c.outputData);}}
 const indices=new Set(record.payouts.map(p=>p.outIndex));assert(!indices.has(0)&&indices.size===record.payouts.length,"Duplicate payout indices.");
 for(const payout of record.payouts){const out=tx.outputs[payout.outIndex],data=tx.outputsData[payout.outIndex];assert(out&&out.lock.eq(payout.fullLock)&&out.capacity===rewardSettlementOutputCapacity(record,payout),"A payout's exact wallet or capacity changed.");if(record.assetKind===0)assert(!out.type&&data==="0x","A native payout changed its asset/data.");else assert(out.type?.eq(record.assetScript!)&&data===hex(ccc.numLeToBytes(payout.amount,16)),"A typed payout changed its exact asset/amount.");}
 for(let i=1;i<tx.outputs.length;i++){const out=tx.outputs[i],data=tx.outputsData[i];if(out.lock.eq(actorLock))actorOut+=out.capacity;if(!indices.has(i)){assert(out.lock.eq(actorLock),"Only the original Admin may receive change.");assert(!out.type&&data==="0x"||record.assetKind===2&&out.type?.eq(record.assetScript!)&&ccc.bytesFrom(data).length===16,"Unrelated change asset/state is forbidden.");}if(record.assetScript&&out.type?.eq(record.assetScript))outAsset+=ccc.numLeFromBytes(data);}
 assert(native&&actorIn>actorOut,"Admin authorization requires a plain input and strict net capacity spend.");if(record.assetKind===1)assert(outAsset===record.awardedAmount,"Points mint must equal exact awarded amount.");if(record.assetKind===2)assert(inAsset===outAsset,"The accepted UDT must be conserved exactly.");const fee=inputs.reduce((n,c)=>n+c.cellOutput.capacity,0n)-tx.getOutputsCapacity();assert(fee>0n&&fee<=MAX_FEE,"Settlement fee must be positive and no more than 1 tCKB.");assert(tx.toBytes().length<MAX_TX_BYTES,"Settlement transaction is too large.");return fee;
}
function requiredDeps(tx:ccc.Transaction,binding:RewardSettlementBinding,protocol:ccc.Cell,registry:ccc.Cell,asset:ccc.Cell|null){const required=[binding.code.outPoint,protocol.outPoint,registry.outPoint,...(asset?[asset.outPoint]:[])];assert(required.every(ref=>tx.cellDeps.filter(d=>d.depType==="code"&&d.outPoint.eq(ref)).length===1),"The exact Ledger/protocol/Registry/asset dependencies changed.");}
export async function prepareRewardSettlementTransaction(options:PrepareOptions):Promise<PreparedRewardSettlement>{
 const original=options,initialClient=options.scope.client,initialProtocol=cloneCell(options.scope.protocolCell),initialRegistry=cloneCell(options.registryCell),initialWallet=ccc.Script.fromBytes(options.scope.walletLock.toBytes()),initialLock=options.scope.lockHash,initialNetwork=options.scope.network;
 options={...options,isCurrent:async()=>{await current(original.isCurrent);assert(original.scope.client===initialClient&&original.scope.network===initialNetwork&&original.scope.lockHash===initialLock&&original.scope.walletLock.eq(initialWallet)&&same(original.scope.protocolCell,initialProtocol)&&hex(ProtocolData.encode(original.scope.protocol))===initialProtocol.outputData&&same(original.registryCell,initialRegistry),"The preparation wallet, client or configuration scope changed.");}};
 const walletClient=options.signer.client;await actor(options,walletClient);const preview=canonicalPreview(options.preview),p=new Proofs(options);const registry=await configuration(p,options.registryCell,preview);const configured=findRewardPool(registry.periods,preview.period.id)!;
 if(configured.root.additionalPools)assert(options.claimable && preview.coverage.rankAllWallets,"Multi-asset periods require complete standings and published claim allocations.");
 const {cell:beforeLedger,data:old}=await readRewardSettlementLedger(options.scope,options.binding,options.signal);await current(options.isCurrent);assert(!old.records.some(r=>r.periodId===preview.period.id),"This stable reward period is already settled.");const claimPin=options.claimable?getLeaderboardClaimPin(options.scope)??undefined:undefined;if(options.claimable){assert(claimPin,"Deploy the independent QA leaderboard claim contract before publishing reward allocations.");await verifyLeaderboardClaimCode(options.scope,claimPin,options.signal);}const record=recordFor(preview,claimPin),sources=await recipients(p,preview,registry),code=await assetCode(p,record);const data=encodeRewardSettlementLedger({...old,revision:old.revision+1n,records:[...old.records,record]}),state=ccc.CellOutput.from({lock:options.binding.ledgerTypeScript,type:options.binding.ledgerTypeScript},data);if(state.capacity<beforeLedger.cellOutput.capacity)state.capacity=beforeLedger.cellOutput.capacity;
 const tx=ccc.Transaction.from({inputs:[beforeLedger],outputs:[state],outputsData:[data],headerDeps:[record.anchorHash],cellDeps:[{outPoint:options.binding.code.outPoint,depType:"code"},{outPoint:options.scope.protocolCell.outPoint,depType:"code"},{outPoint:options.registryCell.outPoint,depType:"code"},...(code?[{outPoint:code.outPoint,depType:"code" as const}]:[])]});
 for(const payout of record.payouts)tx.addOutput({capacity:rewardSettlementOutputCapacity(record,payout),lock:payout.fullLock,...(record.assetKind===0?{}:{type:record.assetScript!})},record.assetKind===0?"0x":hex(ccc.numLeToBytes(payout.amount,16)));
 const selected:ccc.Cell[]=[];if(record.assetKind===2&&record.awardedAmount>0n){const tokens=await p.wallet(record.assetScript!);let total=0n,capacity=0n;for(const c of tokens){selected.push(c);total+=ccc.numLeFromBytes(c.outputData);capacity+=c.cellOutput.capacity;if(total>=record.awardedAmount)break;}assert(total>=record.awardedAmount,"The Admin has insufficient accepted UDT.");const rest=total-record.awardedAmount;if(rest>0n){const change=ccc.CellOutput.from({lock:options.scope.walletLock,type:record.assetScript!},hex(ccc.numLeToBytes(rest,16)));if(change.capacity<capacity)change.capacity=capacity;tx.addOutput(change,hex(ccc.numLeToBytes(rest,16)));}}
 const native=await p.wallet();assert(native.length>0,"No actual plain Admin CKB is available for rewards, storage and fee.");const inputs=[beforeLedger,...selected,...native];assert(inputs.length<=100,"Too many funding inputs.");for(const c of inputs.slice(1))tx.addInput(c);await actor(options,walletClient);const prepared=await options.signer.prepareTransaction(tx);if(prepared!==tx)tx.copy(prepared);await actor(options,walletClient);if(claimPin){while(tx.witnesses.length<tx.inputs.length)tx.witnesses.push("0x");tx.witnesses.push(finalLeaderboardWitness(preview));}await tx.completeFeeBy(options.signer,1000,undefined,{shouldAddInputs:false});await actor(options,walletClient);const fee=validateShape(tx,beforeLedger,inputs,record,options.scope.walletLock,options.binding);requiredDeps(tx,options.binding,options.scope.protocolCell,options.registryCell,code);await Promise.all([p.actual(beforeLedger),...sources.map(c=>p.actual(c)),...inputs.slice(1).map(c=>p.actual(c))]);await configuration(p,options.registryCell,preview);await actor(options,walletClient);
 return{schema:"ckboost-reward-settlement-prepared/v1",...(claimPin?{claimPin}:{}),transaction:tx.clone(),record,beforeLedger:cloneCell(beforeLedger),storageCkbShannons:record.payouts.reduce((n,p)=>n+p.storageCkbShannons,0n),ledgerIncreaseShannons:state.capacity-beforeLedger.cellOutput.capacity,feeShannons:fee,scopeFingerprints:fingerprints(options,beforeLedger,preview),beforeProtocol:cloneCell(options.scope.protocolCell),beforeRegistry:cloneCell(options.registryCell),inputs:inputs.map(cloneCell),sources:sources.map(cloneCell),assetCode:code?cloneCell(code):null,preview};
}
export function rewardSettlementReceiptKey(scope:ProfileReadScope,binding:RewardSettlementBinding,periodId:string){return["ckboost:reward-settlement:v1",binding.profileHash,scope.network,scope.protocolHash,binding.ledgerTypeScript.hash(),scope.lockHash,rewardSettlementPeriodKey(scope.protocolHash,binding.registryTypeScript.hash(),periodId)].join(":");}
function storageOrThrow(value?:RewardSettlementStorage){const s=value??(typeof localStorage!=="undefined"?localStorage:undefined);assert(s,"Durable receipt storage is unavailable; signing/broadcasting is blocked.");return s;}
export function parseRewardSettlementReceipt(raw:string):RewardSettlementReceipt{
 assert(typeof raw==="string"&&raw.length<=MAX_RECEIPT_BYTES,"Saved settlement receipt exceeds its bounded size.");const r=JSON.parse(raw) as RewardSettlementReceipt;
 assert(r?.schema==="ckboost-reward-settlement-receipt/v1"&&r.network==="testnet"&&["signed","broadcast-attempted"].includes(r.phase)&&[r.profileHash,r.protocolHash,r.registryTypeHash,r.actorLockHash,r.periodKey,r.transactionHash].every(h=>/^0x[0-9a-f]{64}$/.test(h))&&typeof r.signedTransaction==="string"&&/^0x(?:[0-9a-f]{2})+$/.test(r.signedTransaction),"Invalid saved settlement identity or signed bytes.");
 if(r.claimPin)assert(r.claimPin.profileHash===r.profileHash&&r.claimPin.protocolHash===r.protocolHash,"Saved claim contract belongs to another scope.");const tx=ccc.Transaction.fromBytes(r.signedTransaction),ledger=fromCell(r.before.ledger),before=decodeRewardSettlementLedger(ledger.outputData),after=decodeRewardSettlementLedger(tx.outputsData[0]),record=assertRewardSettlementAppend(before,after),type=ccc.Script.from(r.ledgerType);
 assert(tx.hash()===r.transactionHash&&hex(tx.toBytes())===r.signedTransaction&&type.eq(ledger.cellOutput.type!)&&ledger.cellOutput.lock.eq(type)&&type.args===hex(ccc.bytesFrom(type.args))&&ccc.bytesFrom(type.args).length===96&&record.periodId===r.periodId&&before.protocolHash===r.protocolHash&&before.registryTypeHash===r.registryTypeHash&&r.periodKey===rewardSettlementPeriodKey(r.protocolHash,r.registryTypeHash,r.periodId),"Saved settlement body, Ledger scope or period key mismatch.");
 assert(Array.isArray(r.before.inputs)&&r.before.inputs.length<=100&&Array.isArray(r.before.sources)&&r.before.sources.length<=200&&digest(r.preview)===r.scopeFingerprints.previewHash&&r.scopeFingerprints.profileHash===r.profileHash&&r.scopeFingerprints.actorLockHash===r.actorLockHash&&r.scopeFingerprints.protocolHash===r.protocolHash&&r.scopeFingerprints.periodKey===r.periodKey,"Invalid saved settlement evidence.");
 if(r.claimPin)assert(registryCanonical(readFinalLeaderboardEvidence(tx,record.evidenceHash))===registryCanonical(r.preview),"Saved final standings witness changed.");assert(registryCanonical(record)===registryCanonical(recordFor(canonicalPreview(r.preview),r.claimPin)),"Saved allocation evidence differs from the actual signed record.");return JSON.parse(registryCanonical(r)) as RewardSettlementReceipt;
}
function receiptScope(scope:ProfileReadScope,binding:RewardSettlementBinding,r:RewardSettlementReceipt){bindingCurrent(scope,binding);assert(r.profileHash===binding.profileHash&&r.protocolHash===scope.protocolHash&&r.registryTypeHash===binding.registryTypeScript.hash()&&ccc.Script.from(r.ledgerType).eq(binding.ledgerTypeScript)&&r.actorLockHash===scope.lockHash,"The receipt belongs to another exact profile, Ledger or wallet.");}
export function readRewardSettlementReceipt(scope:ProfileReadScope,binding:RewardSettlementBinding,periodId:string,storage?:RewardSettlementStorage):RewardSettlementReceipt|null{
 const key=rewardSettlementReceiptKey(scope,binding,periodId),saved=memory.get(key);let raw:string|null;try{raw=storageOrThrow(storage).getItem(key);}catch(error){if(saved){receiptScope(scope,binding,saved);return parseRewardSettlementReceipt(registryCanonical(saved));}throw error;}let result=raw?parseRewardSettlementReceipt(raw):null;
 if(saved){assert(!result||result.transactionHash===saved.transactionHash,"Conflicting durable/memory receipts require manual inspection. Nothing can be resent.");if(saved.phase==="broadcast-attempted"||!result)result=saved;}if(result){receiptScope(scope,binding,result);assert(result.periodId===periodId,"Saved period id mismatch.");return parseRewardSettlementReceipt(registryCanonical(result));}return null;
}
function persist(key:string,r:RewardSettlementReceipt,storage?:RewardSettlementStorage){const normalized=parseRewardSettlementReceipt(registryCanonical(r));memory.set(key,normalized);const s=storageOrThrow(storage),raw=registryCanonical(normalized),existing=s.getItem(key);if(existing)assert(parseRewardSettlementReceipt(existing).transactionHash===r.transactionHash,"A different settlement is already pending; nothing was sent.");s.setItem(key,raw);assert(s.getItem(key)===raw,"The exact settlement receipt could not be durably read back. Nothing was sent.");return normalized;}
function ensurePrepared(options:SendOptions){const p=options.prepared;assert(p.schema==="ckboost-reward-settlement-prepared/v1"&&registryCanonical(p.scopeFingerprints)===registryCanonical(fingerprints(options,p.beforeLedger,canonicalPreview(options.preview)))&&same(p.beforeProtocol,options.scope.protocolCell)&&same(p.beforeRegistry,options.registryCell)&&registryCanonical(p.record)===registryCanonical(recordFor(canonicalPreview(options.preview),p.claimPin))&&registryCanonical(p.preview)===registryCanonical(options.preview),"The reviewed settlement or scope changed before signing.");if(p.claimPin)assert(registryCanonical(readFinalLeaderboardEvidence(p.transaction,p.record.evidenceHash))===registryCanonical(p.preview),"The public final standings witness changed.");validateShape(p.transaction,p.beforeLedger,p.inputs,p.record,options.scope.walletLock,options.binding);requiredDeps(p.transaction,options.binding,p.beforeProtocol,p.beforeRegistry,p.assetCode);}
async function freshPrepared(options:SendOptions,p:Proofs){ensurePrepared(options);if(options.prepared.claimPin){assert(registryCanonical(getLeaderboardClaimPin(options.scope))===registryCanonical(options.prepared.claimPin),"The claim contract pin changed after review.");await verifyLeaderboardClaimCode(options.scope,options.prepared.claimPin,options.signal);}await verifyRewardSettlementCode(options.scope,options.binding,options.signal);await configuration(p,options.registryCell,options.prepared.preview);await Promise.all([p.actual(options.prepared.beforeLedger),...options.prepared.inputs.slice(1).map(c=>p.actual(c)),...options.prepared.sources.map(c=>p.actual(c))]);const actual=await assetCode(p,options.prepared.record);assert(actual?same(actual,options.prepared.assetCode!):options.prepared.assetCode===null,"The selected reward executable changed.");}
export function sendPreparedRewardSettlement(options:SendOptions):Promise<RewardSettlementReceipt>{
 return withSettlementLock(options);
}

// A saved signature is eligible for its first submission only after an explicit,
// independent review. An attempted send, even one without an acknowledgement,
// can only be checked for confirmation.
export async function submitSignedRewardSettlement(
 options:SendOptions & {receipt:RewardSettlementReceipt;revalidate:()=>Promise<void>},
):Promise<RewardSettlementReceipt>{
 const receipt=parseRewardSettlementReceipt(registryCanonical(options.receipt));
 assert(receipt.phase==="signed" && typeof options.revalidate==="function","Only a signed, unsubmitted settlement can be reviewed for submission.");
 return withSettlementLock(options,receipt);
}

async function withSettlementLock(options:SendOptions,saved?:RewardSettlementReceipt) {
 const key=rewardSettlementReceiptKey(options.scope,options.binding,options.preview.period.id);
 if(typeof navigator!=="undefined" && navigator.locks){
  return navigator.locks.request(key,{ifAvailable:true},lock=>{
   assert(lock,"Another tab is processing this settlement. Check confirmation before continuing.");
   return processSettlement(options,saved);
  });
 }
 return processSettlement(options,saved);
}

function requireSignedReceipt(options:SendOptions,key:string,expected:RewardSettlementReceipt){
 const {scope,binding,prepared,preview,storage}=options;
 const receipt=readRewardSettlementReceipt(scope,binding,preview.period.id,storage);
 const raw=storageOrThrow(storage).getItem(key);
 assert(receipt?.phase==="signed" && raw && registryCanonical(receipt)===registryCanonical(expected) &&
   registryCanonical(parseRewardSettlementReceipt(raw))===registryCanonical(expected),
   "The saved settlement has changed or submission was attempted. Check confirmation.");
 assert(receipt.transactionHash===prepared.transaction.hash() &&
   registryCanonical(receipt.scopeFingerprints)===registryCanonical(prepared.scopeFingerprints) &&
   registryCanonical(receipt.preview)===registryCanonical(preview) &&
   registryCanonical(receipt.claimPin??null)===registryCanonical(prepared.claimPin??null),
   "The saved signature does not match the reviewed settlement.");
 const before={protocol:jsonCell(prepared.beforeProtocol),registry:jsonCell(prepared.beforeRegistry),ledger:jsonCell(prepared.beforeLedger),
   inputs:prepared.inputs.map(jsonCell),sources:prepared.sources.map(jsonCell),assetCode:prepared.assetCode?jsonCell(prepared.assetCode):null};
 assert(registryCanonical(receipt.before)===registryCanonical(before),"The signed settlement inputs or sources changed.");
}

async function requireUnknown(options:SendOptions,receipt:RewardSettlementReceipt){
 const tx=await new Proofs(options).read(()=>options.scope.client.getTransactionNoCache(receipt.transactionHash));
 assert(!tx || tx.status==="unknown","The node already knows this settlement. Check confirmation instead.");
}

async function processSettlement(options:SendOptions,saved?:RewardSettlementReceipt):Promise<RewardSettlementReceipt>{
 // Caller-owned preview, input and transaction objects cannot remove a guard
 // while signing/fee RPCs are pending. Keep independent canonical copies.
 const original=options,readClient=options.scope.client,originalScope=options.scope,source=options.prepared,capturedProtocol=cloneCell(source.beforeProtocol),capturedRegistry=cloneCell(source.beforeRegistry),capturedScope:ProfileReadScope={...options.scope,client:readClient,protocolCell:capturedProtocol,protocol:ProtocolData.decode(capturedProtocol.outputData),walletLock:ccc.Script.fromBytes(options.scope.walletLock.toBytes())};
 const guard:Guard=async()=>{await current(original.isCurrent);assert(originalScope.client===readClient&&originalScope.network===capturedScope.network&&originalScope.protocolHash===capturedScope.protocolHash&&originalScope.lockHash===capturedScope.lockHash&&originalScope.walletLock.eq(capturedScope.walletLock)&&same(originalScope.protocolCell,capturedProtocol)&&hex(ProtocolData.encode(originalScope.protocol))===capturedProtocol.outputData&&same(original.registryCell,capturedRegistry),"The read client, wallet, protocol or Registry scope changed.");};
 options={...options,scope:capturedScope,isCurrent:guard,preview:JSON.parse(registryCanonical(options.preview)),registryCell:cloneCell(options.registryCell),prepared:{...source,transaction:ccc.Transaction.fromBytes(source.transaction.toBytes()),record:decodeRewardSettlementLedger(source.transaction.outputsData[0]).records.at(-1)!,beforeLedger:cloneCell(source.beforeLedger),beforeProtocol:cloneCell(source.beforeProtocol),beforeRegistry:cloneCell(source.beforeRegistry),inputs:source.inputs.map(cloneCell),sources:source.sources.map(cloneCell),assetCode:source.assetCode?cloneCell(source.assetCode):null,scopeFingerprints:{...source.scopeFingerprints},preview:JSON.parse(registryCanonical(source.preview))}};
 const key=rewardSettlementReceiptKey(options.scope,options.binding,options.preview.period.id);assert(!busy.has(key),"This settlement operation is already in progress.");busy.add(key);const walletClient=options.signer.client;try{
  await actor(options,walletClient);
  let signed:ccc.Transaction,receipt:RewardSettlementReceipt;
  if(saved){
   requireSignedReceipt(options,key,saved);
   await requireUnknown(options,saved);
   await freshPrepared(options,new Proofs(options));
   signed=ccc.Transaction.fromBytes(saved.signedTransaction);
   receipt=saved;
  }else{
   assert(!readRewardSettlementReceipt(options.scope,options.binding,options.preview.period.id,options.storage),"A saved settlement requires confirmation; never sign/resend another transaction.");const s=storageOrThrow(options.storage),probe=key+":probe";assert(s.removeItem,"Durable receipt storage cannot be probed.");try{s.setItem(probe,"1");assert(s.getItem(probe)==="1","Receipt storage probe failed.");}finally{s.removeItem(probe);}
   const p=new Proofs(options);await freshPrepared(options,p);const raw=options.prepared.transaction.hash(),ready=ccc.Transaction.fromBytes((await options.signer.prepareTransaction(options.prepared.transaction.clone())).toBytes());assert(ready.hash()===raw,"Wallet preparation changed the reviewed transaction body.");await options.revalidate?.();await actor(options,walletClient);await freshPrepared(options,new Proofs(options));
   options.onSigning?.();
   signed=ccc.Transaction.fromBytes((await options.signer.signTransaction(ready)).toBytes());assert(signed.hash()===raw&&signed.toBytes().length<MAX_TX_BYTES,"The wallet changed the actual signed body. Nothing was broadcast.");
   if(options.prepared.claimPin)assert(registryCanonical(readFinalLeaderboardEvidence(signed,options.prepared.record.evidenceHash))===registryCanonical(options.preview),"The wallet changed the final standings witness. Nothing was broadcast.");
   receipt={schema:"ckboost-reward-settlement-receipt/v1",...(options.prepared.claimPin?{claimPin:options.prepared.claimPin}:{}),network:"testnet",profileHash:options.binding.profileHash,protocolHash:options.scope.protocolHash,registryTypeHash:options.binding.registryTypeScript.hash(),ledgerType:script(options.binding.ledgerTypeScript),actorLockHash:options.scope.lockHash,periodId:options.preview.period.id,periodKey:options.preview.periodKey,transactionHash:signed.hash(),signedTransaction:hex(signed.toBytes()),phase:"signed",scopeFingerprints:{...options.prepared.scopeFingerprints},before:{protocol:jsonCell(options.prepared.beforeProtocol),registry:jsonCell(options.prepared.beforeRegistry),ledger:jsonCell(options.prepared.beforeLedger),inputs:options.prepared.inputs.map(jsonCell),sources:options.prepared.sources.map(jsonCell),assetCode:options.prepared.assetCode?jsonCell(options.prepared.assetCode):null},preview:JSON.parse(registryCanonical(options.prepared.preview))};
   receipt=persist(key,receipt,options.storage);
   options.onSigned?.(receipt.transactionHash);
  }
  await actor(options,walletClient);let entered=false;
  const guarded=new Proxy(walletClient,{get(target,name,receiver){const value=Reflect.get(target,name,target);if(name==="sendTransaction")return value.bind(receiver);if(name==="sendTransactionNoCache")return async(...args:Parameters<ccc.Client["sendTransactionNoCache"]>)=>{
   assert(!entered,"A settlement broadcast was already attempted; no resend is allowed.");entered=true;assert(options.signer.client===walletClient,"The wallet client changed.");const exact=ccc.Transaction.fromBytes(ccc.Transaction.from(args[0]).toBytes());assert(hex(exact.toBytes())===receipt.signedTransaction&&exact.hash()===receipt.transactionHash,"The signed transaction changed during fee validation.");
   if(!saved)await freshPrepared(options,new Proofs(options));
   await options.revalidate?.();
   // During recovery the history check can take long enough for an input to be spent.
   if(saved)await freshPrepared(options,new Proofs(options));
   await actor(options,walletClient);validateShape(exact,options.prepared.beforeLedger,options.prepared.inputs,options.prepared.record,options.scope.walletLock,options.binding);assert(hex(ccc.Transaction.from(args[0]).toBytes())===receipt.signedTransaction,"Signed bytes changed during the final proof.");
   if(saved){
    await requireUnknown(options,saved);
    await actor(options,walletClient);
   }
   requireSignedReceipt(options,key,receipt);
   receipt=persist(key,{...receipt,phase:"broadcast-attempted"},options.storage);
   await options.onBroadcast?.(parseRewardSettlementReceipt(registryCanonical(receipt)));await actor(options,walletClient);assert(exact.hash()===receipt.transactionHash&&hex(exact.toBytes())===receipt.signedTransaction&&hex(ccc.Transaction.from(args[0]).toBytes())===receipt.signedTransaction,"Signed bytes changed before the raw broadcast.");return value.apply(target,[exact,...args.slice(1)]);
  };return typeof value==="function"?value.bind(target):value;}});
  const acknowledged=await guarded.sendTransaction(signed);assert(acknowledged===receipt.transactionHash,"The node acknowledgement differs from the saved signed hash. Check confirmation; never resend.");return receipt;
 }finally{busy.delete(key);}
}
/** A later valid period can spend the original settlement output. Prove the
 * current state really descends from that output; matching a period id or a
 * coincidentally identical prefix without its actual input chain is not enough. */
async function currentLedgerDescendant(p:Proofs,original:ccc.Cell):Promise<ccc.Cell>{
 const binding=p.context.binding,type=binding.ledgerTypeScript;
 await p.actual(original,false);
 const target=decodeRewardSettlementLedger(original.outputData),latest=await p.exact(type),data=decodeRewardSettlementLedger(latest.outputData);
 assert(latest.cellOutput.lock.eq(type)&&original.cellOutput.lock.eq(type)&&original.cellOutput.type?.eq(type)&&data.protocolHash===target.protocolHash&&data.registryTypeHash===target.registryTypeHash&&data.revision>=target.revision&&latest.cellOutput.capacity>=original.cellOutput.capacity,"The current Ledger reset, replaced or changed the settled state identity/capacity.");
 assert(encodeRewardSettlementLedger({...data,revision:target.revision,records:data.records.slice(0,target.records.length)})===original.outputData,"The current Ledger does not preserve the complete settled history.");
 let cursor=latest,cursorData=data;const seen=new Set<string>(),headers=new Map<bigint,Promise<ccc.ClientBlockHeader>>();
 async function canonicalHeader(response:Awaited<ReturnType<Proofs["parent"]>>){
  assert(response.blockNumber!=null&&response.blockHash,"A Ledger successor has no committed block evidence.");let h=headers.get(response.blockNumber);if(!h){h=p.read(async()=>{const result=await p.context.scope.client.getHeaderByNumberNoCache(response.blockNumber!);assert(result&&result.number===response.blockNumber,"A Ledger history header height is inconsistent.");return result;});headers.set(response.blockNumber,h);}assert((await h).hash===response.blockHash,"A Ledger history parent is not on the canonical chain.");
 }
 for(let depth=0;!cursor.outPoint.eq(original.outPoint);depth++){
  assert(depth<128,"Ledger confirmation history exceeds its bounded 128-transition proof budget.");const key=point(cursor.outPoint);assert(!seen.has(key),"Repeated/cyclic Ledger confirmation history.");seen.add(key);assert(cursorData.revision>target.revision,"The current Ledger is a different branch, not a descendant of this settlement.");
  const response=await p.parent(cursor.outPoint.txHash),tx=ccc.Transaction.fromBytes(response.transaction.toBytes());await canonicalHeader(response);
  assert(tx.inputs.length>0&&tx.inputs.length<=100&&new Set(tx.inputs.map(i=>point(i.previousOutput))).size===tx.inputs.length,"A Ledger successor has repeated or excessive inputs.");
  const outputs=tx.outputs.flatMap((o,i)=>o.type?.eq(type)?[i]:[]);assert(outputs.length===1&&BigInt(outputs[0])===cursor.outPoint.index&&tx.outputs[outputs[0]].lock.eq(type)&&hex(tx.outputs[outputs[0]].toBytes())===hex(cursor.cellOutput.toBytes())&&tx.outputsData[outputs[0]]===cursor.outputData,"The Ledger history output identity is ambiguous or inconsistent.");
  assert(tx.cellDeps.filter(d=>d.depType==="code"&&d.outPoint.eq(binding.code.outPoint)).length===1,"A Ledger successor did not use the same reviewed executable.");
  const actualInputs=await Promise.all(tx.inputs.map(i=>p.input(i.previousOutput))),ledgers=actualInputs.filter(c=>c.cellOutput.type?.eq(type));assert(ledgers.length===1,"A Ledger successor did not consume exactly one canonical Ledger parent.");const previous=ledgers[0];assert(previous.cellOutput.lock.eq(type)&&cursor.cellOutput.capacity>=previous.cellOutput.capacity,"A Ledger successor changed its authorization lock or released capacity.");
  const previousResponse=await p.parent(previous.outPoint.txHash);assert(previousResponse.blockNumber!=null&&response.blockNumber!=null&&previousResponse.blockNumber<=response.blockNumber,"A Ledger predecessor is from a later block.");
  const before=decodeRewardSettlementLedger(previous.outputData);assertRewardSettlementAppend(before,cursorData);cursor=previous;cursorData=before;
 }
 assert(same(cursor,original),"The Ledger input chain does not reach the exact original settlement output.");
 // A concurrent append while this bounded walk ran needs a new read, not a
 // false success/receipt deletion based on an already-spent 'current' output.
 await p.actual(latest);return latest;
}
export async function confirmRewardSettlement(options:Context&{receipt:RewardSettlementReceipt;storage?:RewardSettlementStorage}):Promise<RewardSettlementConfirmation>{
 const receipt=parseRewardSettlementReceipt(registryCanonical(options.receipt));receiptScope(options.scope,options.binding,receipt);await current(options.isCurrent);await verifyRewardSettlementCode(options.scope,options.binding,options.signal);const p=new Proofs(options),response=await p.read(()=>options.scope.client.getTransactionNoCache(receipt.transactionHash));
 if(response?.status!=="committed"){
   const transactionHash = receipt.transactionHash;
   if(response?.status==="rejected") return {status:"rejected",transactionHash,message:"The node rejected this settlement. Keep the receipt and investigate before taking further action."};
   if(response && ["pending","proposed","sent"].includes(response.status)) return {
     status:"pending",transactionHash,message:"Waiting for the transaction to be included in a block. Check again shortly. No new signature is needed."
   };
   return {status:"unknown",transactionHash,message:"The node cannot find this transaction yet. Keep the receipt and check again later. Do not sign a replacement."};
 }
 const tx=ccc.Transaction.fromBytes(response.transaction.toBytes());assert(tx.hash()===receipt.transactionHash&&hex(tx.toBytes())===receipt.signedTransaction,"The actual committed signed transaction differs from the saved body.");assert(response.blockNumber!=null&&response.blockHash,"Committed settlement block evidence is unavailable.");const header=await p.read(()=>options.scope.client.getHeaderByNumberNoCache(response.blockNumber!)),tip=await p.read(()=>options.scope.client.getTipHeader());assert(header?.hash===response.blockHash&&header.number===response.blockNumber,"Committed settlement block header mismatch.");
 const confirmations = tip.number - response.blockNumber + 1n;
 if(confirmations<6n) return {
   status:"pending",transactionHash:receipt.transactionHash,
   message:confirmations>0n
     ? `Waiting for confirmation (${confirmations} of 6). Check again shortly. No new signature is needed.`
     : "Waiting for the node to catch up with the settlement block. Check again shortly. No new signature is needed."
 };
 const before=fromCell(receipt.before.ledger),beforeProtocol=fromCell(receipt.before.protocol),beforeRegistry=fromCell(receipt.before.registry),inputs=await Promise.all(tx.inputs.map(i=>p.input(i.previousOutput))),oldScope={...options.scope,protocolCell:beforeProtocol,protocol:ProtocolData.decode(beforeProtocol.outputData)},record=recordFor(receipt.preview,receipt.claimPin);
 assert(beforeProtocol.cellOutput.type?.eq(options.scope.protocolCell.cellOutput.type!)&&beforeRegistry.cellOutput.type?.eq(options.binding.registryTypeScript)&&beforeRegistry.cellOutput.lock.eq(options.binding.registryTypeScript)&&isOverviewAdmin({...oldScope,walletLock:options.scope.walletLock,lockHash:receipt.actorLockHash}),"The actual prior protocol/Registry did not authorize this Admin.");
 assert(inputs.length===receipt.before.inputs.length&&inputs.every((c,i)=>same(c,fromCell(receipt.before.inputs[i]))),"Actual input parents differ from the saved canonical inputs.");await Promise.all([p.actual(beforeProtocol,false),p.actual(beforeRegistry,false),...receipt.before.sources.map(c=>p.actual(fromCell(c),false))]);assert(same(inputs[0],before),"The transaction did not consume the captured Ledger input.");
 const oldProofs=new Proofs({...options,scope:oldScope});await configuration(oldProofs,beforeRegistry,receipt.preview,false);const code=await assetCode(oldProofs,record);assert(code?receipt.before.assetCode!==null&&same(code,fromCell(receipt.before.assetCode)):receipt.before.assetCode===null,"The committed asset code evidence differs from its reviewed binding.");const actualFee=validateShape(tx,before,inputs,record,options.scope.walletLock,options.binding);requiredDeps(tx,options.binding,beforeProtocol,beforeRegistry,code);
 const registry=decodeAdminRegistry(beforeRegistry.outputData),period=findRewardPool(registry.periods,receipt.periodId)?.period;assert(registry.protocolTypeHash===receipt.protocolHash&&period&&registryCanonical(period)===registryCanonical(receipt.preview.period),"The committed prior Registry did not contain the frozen period configuration.");const anchor=await p.read(()=>options.scope.client.getHeaderByNumberNoCache(record.anchorHeight));assert(anchor?.hash===record.anchorHash&&anchor.timestamp===record.anchorTimeMs,"The committed allocation has no canonical frozen anchor.");
 const originalLedger=ccc.Cell.from({outPoint:{txHash:tx.hash(),index:0},cellOutput:tx.outputs[0],outputData:tx.outputsData[0]}),ledger=await currentLedgerDescendant(p,originalLedger);await current(options.isCurrent);receiptScope(options.scope,options.binding,receipt);
 const key=rewardSettlementReceiptKey(options.scope,options.binding,receipt.periodId),s=storageOrThrow(options.storage),raw=s.getItem(key);assert(!raw||parseRewardSettlementReceipt(raw).transactionHash===receipt.transactionHash,"Another receipt replaced this scope during confirmation; it was not cleared.");if(raw){assert(s.removeItem,"Confirmed receipt storage cannot be cleared safely.");s.removeItem(key);assert(s.getItem(key)===null,"The confirmed receipt could not be cleared; do not repeat settlement.");}memory.delete(key);
 return{status:"confirmed",transactionHash:receipt.transactionHash,record,ledger,message:`Exact canonical settlement confirmed; awarded ${record.awardedAmount} base units, actual fee ${actualFee} shannons. ${receipt.claimPin ? "Recipients can claim their allocations on the leaderboard." : "This records direct payouts."}`};
}
