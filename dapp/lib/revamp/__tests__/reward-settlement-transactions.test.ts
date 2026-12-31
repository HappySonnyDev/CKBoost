import {createRequire} from "node:module";
import {ccc} from "@ckb-ccc/connector-react";
import {ConnectedTypeID,ProtocolData,UserData} from "ssri-ckboost/types";
import {decodeAdminRegistry,encodeAdminRegistry} from "../admin-registry-model";
import {makeProfileReadScope} from "../profile-model";
import {buildRewardSettlementPreview,rewardSettlementConfigDigest,type RewardSettlementSnapshot} from "../reward-settlement-model";
import {decodeRewardSettlementLedger,encodeRewardSettlementLedger,rewardSettlementPeriodKey} from "../reward-settlement-codec";
import {confirmRewardSettlement,prepareRewardSettlementTransaction,readRewardSettlementLedger,readRewardSettlementReceipt,rewardSettlementReceiptKey,sendPreparedRewardSettlement,submitSignedRewardSettlement,type RewardSettlementReceipt,type RewardSettlementStorage} from "../reward-settlement-transactions";
import type {RewardSettlementBinding} from "../reward-settlement-binding";
import {rewardPeriodPools} from "../reward-period-pools";
import {readPeriodPoolResults} from "../reward-period-settlements";
import type {AdminRewardPeriod} from "../admin-rewards-model";
let mockBinding:RewardSettlementBinding|null=null,mockCode:ccc.Cell,mockAssetCode:ccc.Cell,mockRuntime:unknown;
let sequence=0;
const mockVerifyCode=jest.fn(),mockVerifyAssetCode=jest.fn();
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime}));
jest.mock("../reward-settlement-binding",()=>({getRewardSettlementBinding:()=>mockBinding,verifyRewardSettlementCode:(...args:unknown[])=>mockVerifyCode(...args),verifyRewardSettlementAssetCode:(...args:unknown[])=>mockVerifyAssetCode(...args)}));
const h=(value:number)=>`0x${value.toString(16).padStart(64,"0")}` as ccc.Hex,CKB=100_000_000n,TYPE_ID="0x00000000000000000000000000000000000000000000000000545950455f4944";
/** All parents are self-hashed synthetic raw bodies. Only the Node/RPC/wallet
 * boundary is replaced; business codecs, allocation, fee and shape logic run. */
function fixture(kind:"ckb"|"points"|"udt"="points",eligible=true){
 const serial=++sequence,profileHash=h(10000+serial),parents=new Map<string,ccc.ClientTransactionResponse>(),lives=new Map<string,ccc.Cell>();
 const key=(point:ccc.OutPointLike)=>{const p=ccc.OutPoint.from(point);return `${p.txHash}:${p.index}`;};
 const actorLock=ccc.Script.from({codeHash:h(90),hashType:"type",args:`0x12${"11".repeat(20)}00`}),recipient=ccc.Script.from({...actorLock,args:`0x12${"22".repeat(20)}00`});
 const seed=(tx:ccc.Transaction,indices=tx.outputs.map((_x,index)=>index),block=5n)=>{parents.set(tx.hash(),{transaction:tx,status:"committed",blockNumber:block,blockHash:h(Number(block))} as ccc.ClientTransactionResponse);for(const index of indices)lives.set(`${tx.hash()}:${index}`,ccc.Cell.from({outPoint:{txHash:tx.hash(),index},cellOutput:tx.outputs[index],outputData:tx.outputsData[index]}));return indices.map(index=>lives.get(`${tx.hash()}:${index}`)!);};
 const parent=(tag:number,output:ccc.CellOutputLike,data:ccc.Hex)=>{const tx=ccc.Transaction.from({inputs:[{previousOutput:{txHash:h(tag+serial*100),index:0}}],outputs:[output],outputsData:[data]});const[cell]=seed(tx);return{tx,cell};};
 const makeCode=(tag:number)=>{const input=ccc.CellInput.from({previousOutput:{txHash:h(tag+serial*100),index:0}}),type=ccc.Script.from({codeHash:TYPE_ID,hashType:"type",args:ccc.hashTypeId(input,0)}),bytes=new Uint8Array(96).fill(tag);bytes.set([0x7f,0x45,0x4c,0x46]);const tx=ccc.Transaction.from({inputs:[input],outputs:[{capacity:1000n*CKB,lock:actorLock,type}],outputsData:[ccc.hexFrom(bytes)]});const[cell]=seed(tx);return{tx,cell,type};};
 const ledgerCode=makeCode(1),pointsCode=makeCode(2),udtCode=makeCode(3),protocolType=ccc.Script.from({codeHash:h(40),hashType:"type",args:h(41)}),protocolHash=protocolType.hash(),points=ccc.Script.from({codeHash:pointsCode.type.hash(),hashType:"type",args:protocolHash}),udt=ccc.Script.from({codeHash:udtCode.type.hash(),hashType:"type",args:"0x0102"});
 const codes={ckb_boost_protocol_type_code_hash:protocolType.codeHash,ckb_boost_protocol_lock_code_hash:h(42),ckb_boost_campaign_type_code_hash:h(43),ckb_boost_funding_lock_code_hash:h(44),ckb_boost_user_type_code_hash:h(45),ckb_boost_points_udt_type_code_hash:pointsCode.type.hash(),ckb_boost_tipping_type_code_hash:h(46),ckb_boost_achievement_type_code_hash:h(47),accepted_udt_type_scripts:[udt],accepted_dob_type_scripts:[]};
 const protocolData={campaigns_approved:[],tippings_approved:[],tipping_config:{approval_requirement_thresholds:[],expiration_duration:0},endorsers_whitelist:[],last_updated:1700000000,protocol_config:{admin_lock_hash_vec:[actorLock.hash()],script_code_hashes:codes,streak_bonus_interval:0,streak_bonus_amount:0,achievement_type_hashes:[]}};
 const protocolParent=parent(10,{capacity:1000n*CKB,lock:{codeHash:h(42),hashType:"type",args:ccc.hexFrom(ConnectedTypeID.encode({type_id:actorLock.hash(),connected_key:protocolHash}))},type:protocolType},ccc.hexFrom(ProtocolData.encode(protocolData)));
 const registryType=ccc.Script.from({codeHash:h(48),hashType:"type",args:ccc.hexFrom(ccc.bytesConcat(h(49),protocolHash))}),ledgerType=ccc.Script.from({codeHash:ledgerCode.type.hash(),hashType:"type",args:ccc.hexFrom(ccc.bytesConcat(h(50),protocolHash,registryType.hash()))});
 const period:AdminRewardPeriod={id:`offline-${serial}`,name:"Synthetic canonical transaction test",startAtMs:1800000000000,endAtMs:1800000010000,timeZone:"UTC",asset:kind==="ckb"?{id:"ckb",kind,symbol:"CKB",decimals:8}:{id:kind,kind,symbol:kind==="points"?"Points":"UDT",decimals:0,typeScript:kind==="points"?points:udt},totalAmount:kind==="ckb"?(100n*CKB).toString():"100",tiers:[{fromRank:1,toRank:1,shareBps:4000},{fromRank:2,toRank:2,shareBps:2500},{fromRank:3,toRank:3,shareBps:1500},{fromRank:4,toRank:10,shareBps:2000}],eligibility:{minimumPoints:eligible?"0":"2",minimumApprovedQuests:0,verification:"none"}};
 const registryData={schema:"ckboost-admin-registry/v1" as const,protocolTypeHash:protocolHash,revision:"4",tipping:{expirationSeconds:"0",thresholdsShannons:[],approverLockHashes:[]},attestations:[],periods:[period]};
 const registryParent=parent(11,{capacity:10000n*CKB,lock:registryType,type:registryType},encodeAdminRegistry(registryData));
 const ledgerParent=parent(12,{capacity:2000n*CKB,lock:ledgerType,type:ledgerType},encodeRewardSettlementLedger({protocolHash,registryTypeHash:registryType.hash(),revision:0,records:[]}));
 const native=parent(13,{capacity:100000n*CKB,lock:actorLock},"0x"),token=parent(14,{capacity:1000n*CKB,lock:actorLock,type:udt},ccc.hexFrom(ccc.numLeToBytes(100,16)));
 const userId=h(100+serial),userType=ccc.Script.from({codeHash:codes.ckb_boost_user_type_code_hash,hashType:"type",args:ccc.hexFrom(ConnectedTypeID.encode({type_id:userId,connected_key:protocolHash}))});
 const user=parent(15,{capacity:1000n*CKB,lock:recipient,type:userType},ccc.hexFrom(UserData.encode({verification_data:{telegram_personal_chat_id:0,identity_verification_data:[]},total_points_earned:1,last_activity_timestamp:1800000000,submission_records:[],profile_data:[],last_bonus_streak_at:0})));
 const headers=new Map<bigint,ccc.ClientBlockHeader>([[100n,{number:100n,hash:h(100),timestamp:1800000020000n} as ccc.ClientBlockHeader],[200n,{number:200n,hash:h(200),timestamp:1800000030000n} as ccc.ClientBlockHeader]]);
 const markTransactions=jest.fn(async()=>{}),known=new ccc.ClientPublicTestnet({url:"https://testnet.ckbapp.dev/",fallbacks:[]});
 const client={addressPrefix:"ckt",cache:{markTransactions},getKnownScript:jest.fn((name:ccc.KnownScript)=>known.getKnownScript(name)),getTransactionNoCache:jest.fn(async(hash:ccc.HexLike)=>parents.get(ccc.hexFrom(hash))),getCellLiveNoCache:jest.fn(async(point:ccc.OutPointLike)=>lives.get(key(point))),getCell:jest.fn(async(point:ccc.OutPointLike)=>{const ref=ccc.OutPoint.from(point),tx=parents.get(ref.txHash)?.transaction,index=Number(ref.index);return tx?.outputs[index]?ccc.Cell.from({outPoint:ref,cellOutput:tx.outputs[index],outputData:tx.outputsData[index]}):undefined;}),getHeaderByNumberNoCache:jest.fn(async(number:ccc.NumLike)=>headers.get(ccc.numFrom(number))),getTipHeader:jest.fn(async()=>({number:300n,timestamp:1800000040000n,hash:h(300)} as ccc.ClientBlockHeader)),findCellsPagedNoCache:jest.fn(async(search:ccc.ClientIndexerSearchKeyLike)=>({cells:[...lives.values()].filter(cell=>search.scriptType==="type"?cell.cellOutput.type?.eq(search.script):cell.cellOutput.lock.eq(search.script)&&(search.filter?.script?cell.cellOutput.type?.eq(search.filter.script):!cell.cellOutput.type&&cell.outputData==="0x")),lastCursor:"done"})),sendTransactionNoCache:jest.fn(async(value:ccc.TransactionLike)=>ccc.Transaction.from(value).hash()),sendTransaction:jest.fn(async function(this:ccc.Client,...args:Parameters<ccc.Client["sendTransaction"]>){return ccc.Client.prototype.sendTransaction.apply(this,args);})} as unknown as ccc.Client;
 const address=jest.fn(async()=>ccc.Address.fromScript(actorLock,client)),prepare=jest.fn(async(value:ccc.TransactionLike)=>{const tx=ccc.Transaction.from(value);while(tx.witnesses.length<tx.inputs.length)tx.witnesses.push("0x");if(tx.inputs.length>1){const previous=tx.witnesses[1]!=="0x"?ccc.WitnessArgs.fromBytes(tx.witnesses[1]):ccc.WitnessArgs.from({});tx.witnesses[1]=ccc.hexFrom(ccc.WitnessArgs.from({...previous,lock:new Uint8Array(85)}).toBytes());}return tx;}),sign=jest.fn(async(value:ccc.TransactionLike)=>{const tx=ccc.Transaction.from(value).clone();tx.witnesses[1]=ccc.hexFrom(ccc.WitnessArgs.from({lock:new Uint8Array(85).fill(1)}).toBytes());return tx;});
 const signer={client,getRecommendedAddressObj:address,prepareTransaction:prepare,signTransaction:sign} as unknown as ccc.Signer,scope=makeProfileReadScope(client,protocolParent.cell,ccc.Address.fromScript(actorLock,client),"testnet");
 const pin=(c:typeof ledgerCode)=>({outPoint:c.cell.outPoint,typeScript:c.type,typeHash:c.type.hash(),dataHash:ccc.hashCkb(c.cell.outputData),byteLength:ccc.bytesFrom(c.cell.outputData).length,creationInput:ccc.hexFrom(c.tx.inputs[0].toBytes())});
 const binding:RewardSettlementBinding={profileHash,network:"testnet",protocolHash,registryTypeScript:registryType,code:pin(ledgerCode),seed:{outPoint:ccc.OutPoint.from({txHash:h(51),index:0}),cellInputSince:"0",stateOutputIndex:0,expectedTypeId:h(50)},ledgerTypeScript:ledgerType,assetCodes:[{assetScript:udt,code:pin(udtCode)}]};
 mockBinding=binding;mockCode=ledgerCode.cell;mockAssetCode=udtCode.cell;mockVerifyCode.mockResolvedValue(mockCode);mockVerifyAssetCode.mockResolvedValue(mockAssetCode);mockRuntime={current:{testnet:{ckboostPointsUdt:{transactionHash:pointsCode.tx.hash(),index:"0x0",typeHash:pointsCode.type.hash(),contractSize:ccc.bytesFrom(pointsCode.cell.outputData).length,dataHash:ccc.hashCkb(pointsCode.cell.outputData)}}}};
 const snapshot:RewardSettlementSnapshot={schema:"ckboost-reward-settlement-snapshot/v1",protocolHash,registryTypeHash:registryType.hash(),period,periodKey:rewardSettlementPeriodKey(protocolHash,registryType.hash(),period.id),configDigest:rewardSettlementConfigDigest(period),anchor:{number:"100",hash:h(100),timestampMs:1800000020000,tipNumber:"300",confirmationTarget:6},participants:[{lockHash:recipient.hash(),lockScript:recipient,points:"1",userTypeId:userId,userTypeHash:userType.hash(),approvedQuests:0,telegram:false,manual:false}],coverage:{historyComplete:true,eligibility:"current-records-at-confirmed-anchor",historicalApprovalTimeProven:false,transactionsScanned:1,mintTransactions:1,excludedSettlementTransactions:0,userCells:1,campaignCells:0,limitations:[]}};
 const preview=buildRewardSettlementPreview(snapshot),values=new Map<string,string>(),storage:RewardSettlementStorage={getItem:key=>values.get(key)??null,setItem:(key,value)=>{values.set(key,value);},removeItem:key=>{values.delete(key);}};let valid=true;
 const options={scope,binding,signer,registryCell:registryParent.cell,preview,isCurrent:()=>valid};
 const commit=(receipt:RewardSettlementReceipt)=>{const tx=ccc.Transaction.fromBytes(receipt.signedTransaction);for(const input of tx.inputs)lives.delete(key(input.previousOutput));seed(tx,tx.outputs.map((_v,i)=>i),200n);return tx;};
 return{options,scope,binding,signer,client,preview,storage,values,makeCode,snapshot,parents,lives,headers,actorLock,recipient,ledgerParent,protocolParent,registryParent,native,token,user,points,udt,ledgerCode,pointsCode,udtCode,address,prepare,sign,markTransactions,seed,parent,key,commit,setCurrent:(value:boolean)=>{valid=value;}};
}
beforeEach(()=>{jest.clearAllMocks();mockBinding=null;mockRuntime=null;});
afterEach(()=>jest.restoreAllMocks());

test("UDT settlement reports wallet and saved-signature stages only at the actual boundaries",async()=>{
 const f=fixture("udt"),prepared=await prepareRewardSettlementTransaction(f.options);
 const stages:string[]=[];
 const saved=()=>readRewardSettlementReceipt(f.scope,f.binding,f.preview.period.id,f.storage);
 const receipt=await sendPreparedRewardSettlement({
  ...f.options,prepared,storage:f.storage,
  revalidate:async()=>{stages.push("check");},
  onSigning:()=>{
   expect(f.sign).not.toHaveBeenCalled();expect(saved()).toBeNull();
   stages.push("wallet");
  },
  onSigned:transactionHash=>{
   expect(f.sign).toHaveBeenCalledTimes(1);
   expect(saved()).toMatchObject({phase:"signed",transactionHash});
   expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();
   stages.push("saved");
  },
  onBroadcast:()=>{stages.push("submit");}
 });
 expect(stages).toEqual(["check","wallet","saved","check","submit"]);
 expect(receipt.transactionHash).toBe(prepared.transaction.hash());
 expect(f.client.sendTransactionNoCache).toHaveBeenCalledTimes(1);
});

test.each(["ckb","points","udt"]as const)("prepares %s from actual canonical cells, signs/sends once, then confirms exact committed payout",async kind=>{
 const f=fixture(kind),prepared=await prepareRewardSettlementTransaction(f.options);
 expect(f.sign).not.toHaveBeenCalled();expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();expect(prepared.record.awardedAmount).toBe(kind==="ckb"?40n*CKB:40n);expect(prepared.transaction.outputs[1].lock.eq(f.recipient)).toBe(true);expect(prepared.feeShannons).toBeGreaterThan(0n);
 if(kind==="ckb"){expect(prepared.transaction.outputs[1].type).toBeUndefined();expect(prepared.transaction.outputs[1].capacity).toBe(63n*CKB);expect(prepared.storageCkbShannons).toBe(23n*CKB);}
 else{expect(prepared.transaction.outputs[1].type?.eq(kind==="points"?f.points:f.udt)).toBe(true);expect(ccc.numLeFromBytes(prepared.transaction.outputsData[1])).toBe(40n);}
 if(kind==="udt"){expect(prepared.inputs.some(cell=>cell.outPoint.eq(f.token.cell.outPoint))).toBe(true);expect(mockVerifyAssetCode).toHaveBeenCalled();}
 const onBroadcast=jest.fn(async(receipt:RewardSettlementReceipt)=>{expect(receipt.phase).toBe("broadcast-attempted");expect(readRewardSettlementReceipt(f.scope,f.binding,f.preview.period.id,f.storage)?.signedTransaction).toBe(receipt.signedTransaction);expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();});
 const receipt=await sendPreparedRewardSettlement({...f.options,prepared,storage:f.storage,onBroadcast});expect(f.sign).toHaveBeenCalledTimes(1);expect(f.client.sendTransactionNoCache).toHaveBeenCalledTimes(1);expect(f.markTransactions).toHaveBeenCalledTimes(1);expect(onBroadcast).toHaveBeenCalledTimes(1);
 f.commit(receipt);const confirmed=await confirmRewardSettlement({...f.options,receipt,storage:f.storage});expect(confirmed.status).toBe("confirmed");expect(confirmed.record?.periodId).toBe(f.preview.period.id);expect(readRewardSettlementReceipt(f.scope,f.binding,f.preview.period.id,f.storage)).toBeNull();expect(f.sign).toHaveBeenCalledTimes(1);expect(f.client.sendTransactionNoCache).toHaveBeenCalledTimes(1);
});

test("an empty eligible set appends a genuine zero-award record without a token mint or invented recipient",async()=>{
 const f=fixture("points",false),prepared=await prepareRewardSettlementTransaction(f.options);expect(prepared.record.awardedAmount).toBe(0n);expect(prepared.record.remainderAmount).toBe(100n);expect(prepared.record.payouts).toEqual([]);expect(prepared.assetCode).toBeNull();expect(prepared.transaction.outputs).toHaveLength(2);expect(prepared.transaction.outputs[1].lock.eq(f.actorLock)).toBe(true);
 const receipt=await sendPreparedRewardSettlement({...f.options,prepared,storage:f.storage});f.commit(receipt);expect((await confirmRewardSettlement({...f.options,receipt,storage:f.storage})).status).toBe("confirmed");
});

test.each(["unconfigured","ledger","protocol","registry","user","body","asset"]as const)("a changed %s blocks before another signature or raw send",async change=>{
 const f=fixture(),prepared=await prepareRewardSettlementTransaction(f.options);
 if(change==="unconfigured")mockBinding=null;
 if(change==="ledger")f.lives.delete(f.key(f.ledgerParent.cell.outPoint));
 if(change==="protocol")f.lives.delete(f.key(f.protocolParent.cell.outPoint));
 if(change==="registry")f.lives.delete(f.key(f.registryParent.cell.outPoint));
 if(change==="user")f.lives.delete(f.key(f.user.cell.outPoint));
 if(change==="body")prepared.transaction.outputs[1].capacity++;
 if(change==="asset")prepared.transaction.outputs[1].type=ccc.Script.from({...f.points,args:h(999)});
 await expect(sendPreparedRewardSettlement({...f.options,prepared,storage:f.storage})).rejects.toThrow();
 expect(f.sign).not.toHaveBeenCalled();expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();expect(f.values.size).toBe(0);
});
test("storage probe failure blocks signing, while post-sign storage failure retains exportable memory bytes and cannot re-sign",async()=>{
 const first=fixture(),prepared=await prepareRewardSettlementTransaction(first.options),blocked={...first.storage,setItem:()=>{throw Error("storage blocked before popup");}};
 await expect(sendPreparedRewardSettlement({...first.options,prepared,storage:blocked})).rejects.toThrow(/storage blocked/);expect(first.sign).not.toHaveBeenCalled();expect(first.client.sendTransactionNoCache).not.toHaveBeenCalled();
 const f=fixture(),ready=await prepareRewardSettlementTransaction(f.options),partial={...f.storage,setItem:(key:string,value:string)=>{if(key.endsWith(":probe"))f.storage.setItem(key,value);else throw Error("storage failed after signature");}};
 await expect(sendPreparedRewardSettlement({...f.options,prepared:ready,storage:partial})).rejects.toThrow(/after signature/);expect(f.sign).toHaveBeenCalledTimes(1);expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();
 const saved=readRewardSettlementReceipt(f.scope,f.binding,f.preview.period.id,f.storage);expect(saved?.phase).toBe("signed");expect(ccc.Transaction.fromBytes(saved!.signedTransaction).hash()).toBe(saved!.transactionHash);
 await expect(sendPreparedRewardSettlement({...f.options,prepared:ready,storage:f.storage})).rejects.toThrow(/saved settlement/);expect(f.sign).toHaveBeenCalledTimes(1);expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();
});
test("a lost broadcast acknowledgement keeps a durable actual hash; pending, unknown and rejected checks never re-sign, resend or clear it",async()=>{
 const f=fixture(),prepared=await prepareRewardSettlementTransaction(f.options);jest.mocked(f.client.sendTransactionNoCache).mockRejectedValue(Error("network acknowledgement lost"));
 await expect(sendPreparedRewardSettlement({...f.options,prepared,storage:f.storage})).rejects.toThrow(/acknowledgement lost/);
 const saved=readRewardSettlementReceipt(f.scope,f.binding,f.preview.period.id,f.storage)!;expect(saved.phase).toBe("broadcast-attempted");expect(f.values.get(rewardSettlementReceiptKey(f.scope,f.binding,f.preview.period.id))).toContain(saved.transactionHash);
 await expect(sendPreparedRewardSettlement({...f.options,prepared,storage:f.storage})).rejects.toThrow(/saved settlement/);
 for(const status of ["pending","unknown","rejected"]as const){if(status==="unknown")f.parents.delete(saved.transactionHash);else f.parents.set(saved.transactionHash,{transaction:ccc.Transaction.fromBytes(saved.signedTransaction),status} as ccc.ClientTransactionResponse);const checked=await confirmRewardSettlement({...f.options,receipt:saved,storage:f.storage});expect(checked.status).toBe(status);expect(checked.message).toMatch({pending:/included in a block/i,unknown:/cannot find/i,rejected:/rejected/i}[status]);expect(readRewardSettlementReceipt(f.scope,f.binding,f.preview.period.id,f.storage)?.transactionHash).toBe(saved.transactionHash);}
 expect(f.sign).toHaveBeenCalledTimes(1);expect(f.client.sendTransactionNoCache).toHaveBeenCalledTimes(1);expect(f.markTransactions).not.toHaveBeenCalled();
});
function actualConnectorCcc(){const connector=createRequire(require.resolve("@ckb-ccc/connector-react")).resolve("@ckb-ccc/connector");return jest.requireActual<typeof ccc>(createRequire(connector).resolve("@ckb-ccc/core"));}
test.each(["account","client","scope","unchanged"]as const)("actual CCC 1.12 fee-await %s retains its final guard and cache semantics",async change=>{
 const f=fixture(),prepared=await prepareRewardSettlementTransaction(f.options),actual=actualConnectorCcc();let release!:()=>void,entered!:()=>void;
 const waiting=new Promise<void>(resolve=>{release=resolve;}),feeStarted=new Promise<void>(resolve=>{entered=resolve;});
 jest.mocked(f.client.sendTransaction).mockImplementation(function(this:ccc.Client,...args:Parameters<ccc.Client["sendTransaction"]>){return actual.Client.prototype.sendTransaction.apply(this,args);});
 const rate=jest.spyOn(actual.Transaction.prototype,"getFeeRate").mockImplementation(async()=>{entered();await waiting;return 1000n;});
 const sending=sendPreparedRewardSettlement({...f.options,prepared,storage:f.storage});
 // Attach rejection handling before advancing a deliberately deferred fee.
 const outcome=sending.then(value=>({value,error:null}),error=>({value:null,error}));await feeStarted;
 expect(f.sign).toHaveBeenCalledTimes(1);expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();
 if(change==="account")f.address.mockResolvedValue(ccc.Address.fromScript({...f.actorLock,args:"0x99"},f.client));
 if(change==="client")Object.defineProperty(f.signer,"client",{value:{...f.client},configurable:true});
 if(change==="scope")f.setCurrent(false);
 release();const result=await outcome;expect(rate).toHaveBeenCalledTimes(1);
 if(change==="unchanged"){expect(result.error).toBeNull();expect(result.value?.phase).toBe("broadcast-attempted");expect(f.client.sendTransactionNoCache).toHaveBeenCalledTimes(1);expect(f.markTransactions).toHaveBeenCalledTimes(1);}
 else{expect(result.error).toBeInstanceOf(Error);expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();expect(f.markTransactions).not.toHaveBeenCalled();const raw=f.values.get(rewardSettlementReceiptKey(f.scope,f.binding,f.preview.period.id));expect(raw).toContain('"phase":"signed"');}
 expect(f.sign).toHaveBeenCalledTimes(1);
});
test("a wallet witness mutation during actual CCC fee validation cannot reach NoCache even with the same raw transaction hash",async()=>{
 const f=fixture(),prepared=await prepareRewardSettlementTransaction(f.options),actual=actualConnectorCcc();
 jest.mocked(f.client.sendTransaction).mockImplementation(function(this:ccc.Client,...args:Parameters<ccc.Client["sendTransaction"]>){return actual.Client.prototype.sendTransaction.apply(this,args);});
 jest.spyOn(actual.Transaction.prototype,"getFeeRate").mockImplementation(async function(this:ccc.Transaction){const hash=this.hash();this.witnesses[1]=ccc.hexFrom(ccc.WitnessArgs.from({lock:new Uint8Array(85).fill(2)}).toBytes());expect(this.hash()).toBe(hash);return 1000n;});
 await expect(sendPreparedRewardSettlement({...f.options,prepared,storage:f.storage})).rejects.toThrow(/signed transaction changed/);expect(f.sign).toHaveBeenCalledTimes(1);expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();expect(f.markTransactions).not.toHaveBeenCalled();expect(readRewardSettlementReceipt(f.scope,f.binding,f.preview.period.id,f.storage)?.phase).toBe("signed");
});
test.each(["body","witness","parent","live","saved-input"]as const)("confirmation independently rejects changed %s evidence and preserves the receipt",async change=>{
 const f=fixture(),prepared=await prepareRewardSettlementTransaction(f.options),receipt=await sendPreparedRewardSettlement({...f.options,prepared,storage:f.storage}),tx=f.commit(receipt);
 if(change==="body"){const wrong=tx.clone();wrong.outputs[1].capacity++;f.parents.set(receipt.transactionHash,{transaction:wrong,status:"committed",blockNumber:200n,blockHash:h(200)} as ccc.ClientTransactionResponse);}
 if(change==="witness"){const wrong=tx.clone();wrong.witnesses[1]="0x01";expect(wrong.hash()).toBe(receipt.transactionHash);f.parents.set(receipt.transactionHash,{transaction:wrong,status:"committed",blockNumber:200n,blockHash:h(200)} as ccc.ClientTransactionResponse);}
 if(change==="parent")f.parents.set(f.native.tx.hash(),{transaction:f.user.tx,status:"committed",blockNumber:5n} as ccc.ClientTransactionResponse);
 if(change==="live")f.lives.delete(f.key({txHash:tx.hash(),index:0}));
 const actual=change==="saved-input"?JSON.parse(JSON.stringify(receipt)) as RewardSettlementReceipt:receipt;
 if(change==="saved-input")actual.before.inputs[1].cellOutput.capacity=(BigInt(actual.before.inputs[1].cellOutput.capacity)+1n).toString();
 await expect(confirmRewardSettlement({...f.options,receipt:actual,storage:f.storage})).rejects.toThrow();expect(f.values.has(rewardSettlementReceiptKey(f.scope,f.binding,f.preview.period.id))).toBe(true);expect(f.sign).toHaveBeenCalledTimes(1);expect(f.client.sendTransactionNoCache).toHaveBeenCalledTimes(1);
});
test("a legitimate current Protocol successor need not leave the historical dependency live to confirm an already committed payment",async()=>{
 const f=fixture(),prepared=await prepareRewardSettlementTransaction(f.options),receipt=await sendPreparedRewardSettlement({...f.options,prepared,storage:f.storage});f.commit(receipt);
 const data=ProtocolData.decode(f.protocolParent.cell.outputData);data.last_updated=1800000050n;const update=ccc.Transaction.from({inputs:[{previousOutput:f.protocolParent.cell.outPoint}],outputs:[f.protocolParent.cell.cellOutput],outputsData:[ccc.hexFrom(ProtocolData.encode(data))]});f.lives.delete(f.key(f.protocolParent.cell.outPoint));const[current]=f.seed(update,[0],250n);
 const scope=makeProfileReadScope(f.client,current,ccc.Address.fromScript(f.actorLock,f.client),"testnet");const result=await confirmRewardSettlement({...f.options,scope,receipt,storage:f.storage});expect(result.status).toBe("confirmed");expect(f.sign).toHaveBeenCalledTimes(1);expect(f.client.sendTransactionNoCache).toHaveBeenCalledTimes(1);expect(f.values.size).toBe(0);
});
test("a reviewed shared Points TypeID code update can supply the actual current executable without inventing a new genesis",async()=>{
 const f=fixture(),bytes=ccc.bytesFrom(f.pointsCode.cell.outputData);bytes[95]^=1;
 const update=ccc.Transaction.from({inputs:[{previousOutput:f.pointsCode.cell.outPoint}],outputs:[f.pointsCode.cell.cellOutput],outputsData:[ccc.hexFrom(bytes)]});
 f.lives.delete(f.key(f.pointsCode.cell.outPoint));const[code]=f.seed(update,[0],8n);
 expect(ccc.hashTypeId(update.inputs[0],0)).not.toBe(code.cellOutput.type!.args);
 mockRuntime={current:{testnet:{ckboostPointsUdt:{transactionHash:update.hash(),index:"0x0",typeHash:code.cellOutput.type!.hash(),contractSize:bytes.length,dataHash:ccc.hashCkb(code.outputData)}}}};
 const prepared=await prepareRewardSettlementTransaction(f.options);expect(prepared.assetCode?.outPoint.eq(code.outPoint)).toBe(true);expect(prepared.transaction.cellDeps.some(dep=>dep.outPoint.eq(code.outPoint))).toBe(true);
 const receipt=await sendPreparedRewardSettlement({...f.options,prepared,storage:f.storage});f.commit(receipt);expect((await confirmRewardSettlement({...f.options,receipt,storage:f.storage})).status).toBe("confirmed");expect(f.sign).toHaveBeenCalledTimes(1);
});
test("public callback/read-receipt objects cannot mutate the signed hash or guarded stored body",async()=>{
 const f=fixture(),prepared=await prepareRewardSettlementTransaction(f.options);
 const receipt=await sendPreparedRewardSettlement({...f.options,prepared,storage:f.storage,onBroadcast:async value=>{value.transactionHash=h(999);value.signedTransaction="0x00";value.before.inputs.length=0;}});
 expect(receipt.transactionHash).toBe(ccc.Transaction.fromBytes(receipt.signedTransaction).hash());expect(f.client.sendTransactionNoCache).toHaveBeenCalledTimes(1);
 const copy=readRewardSettlementReceipt(f.scope,f.binding,f.preview.period.id,f.storage)!;copy.transactionHash=h(998);copy.before.inputs.length=0;
 const actual=readRewardSettlementReceipt(f.scope,f.binding,f.preview.period.id,f.storage)!;expect(actual.transactionHash).toBe(receipt.transactionHash);expect(actual.before.inputs).toHaveLength(prepared.inputs.length);
 const temporarilyUnreadable={...f.storage,getItem:()=>{throw Error("storage access revoked after signing");}};
 expect(readRewardSettlementReceipt(f.scope,f.binding,f.preview.period.id,temporarilyUnreadable)?.signedTransaction).toBe(receipt.signedTransaction);
});
test("caller deletion of retained source arrays cannot bypass a stale User check during the actual CCC fee await",async()=>{
 const f=fixture(),prepared=await prepareRewardSettlementTransaction(f.options),actual=actualConnectorCcc();let release!:()=>void,entered!:()=>void;
 const waiting=new Promise<void>(resolve=>{release=resolve;}),feeStarted=new Promise<void>(resolve=>{entered=resolve;});
 jest.mocked(f.client.sendTransaction).mockImplementation(function(this:ccc.Client,...args:Parameters<ccc.Client["sendTransaction"]>){return actual.Client.prototype.sendTransaction.apply(this,args);});
 jest.spyOn(actual.Transaction.prototype,"getFeeRate").mockImplementation(async()=>{entered();await waiting;return 1000n;});
 const sending=sendPreparedRewardSettlement({...f.options,prepared,storage:f.storage}),outcome=sending.then(()=>null,error=>error);await feeStarted;
 prepared.sources.length=0;prepared.inputs.length=0;f.lives.delete(f.key(f.user.cell.outPoint));release();expect(await outcome).toBeInstanceOf(Error);
 expect(f.sign).toHaveBeenCalledTimes(1);expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();expect(f.markTransactions).not.toHaveBeenCalled();expect(readRewardSettlementReceipt(f.scope,f.binding,f.preview.period.id,f.storage)?.phase).toBe("signed");
});
test("Ledger storage growth is funded by the Admin at its final occupied capacity while an existing excess floor stays locked",async()=>{
 const f=fixture(),before=f.ledgerParent.cell,minimum=ccc.CellOutput.from({lock:f.binding.ledgerTypeScript,type:f.binding.ledgerTypeScript},before.outputData);
 f.lives.delete(f.key(before.outPoint));const current=f.parent(77,minimum,before.outputData).cell;
 const prepared=await prepareRewardSettlementTransaction(f.options),afterMinimum=ccc.CellOutput.from({lock:f.binding.ledgerTypeScript,type:f.binding.ledgerTypeScript},prepared.transaction.outputsData[0]).capacity;
 expect(prepared.beforeLedger.outPoint.eq(current.outPoint)).toBe(true);expect(prepared.ledgerIncreaseShannons).toBe(afterMinimum-minimum.capacity);expect(prepared.ledgerIncreaseShannons).toBeGreaterThan(0n);expect(prepared.transaction.outputs[0].capacity).toBe(afterMinimum);
 const actorInput=prepared.inputs.slice(1).reduce((sum,c)=>sum+c.cellOutput.capacity,0n),actorChange=prepared.transaction.outputs.filter(c=>c.lock.eq(f.actorLock)).reduce((sum,c)=>sum+c.capacity,0n);
 expect(actorInput-actorChange).toBe(prepared.ledgerIncreaseShannons+prepared.storageCkbShannons+prepared.feeShannons);
 const overfunded=fixture(),floor=await prepareRewardSettlementTransaction(overfunded.options);expect(floor.ledgerIncreaseShannons).toBe(0n);expect(floor.transaction.outputs[0].capacity).toBe(overfunded.ledgerParent.cell.cellOutput.capacity);
});
test("wallet signing cannot replace the reviewed body even after a successful fresh preparation",async()=>{
 const f=fixture(),prepared=await prepareRewardSettlementTransaction(f.options);f.sign.mockImplementation(async value=>{const changed=ccc.Transaction.from(value).clone();changed.outputs[1].capacity++;return changed;});
 await expect(sendPreparedRewardSettlement({...f.options,prepared,storage:f.storage})).rejects.toThrow(/changed the actual signed body/);expect(f.sign).toHaveBeenCalledTimes(1);expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();expect(f.values.size).toBe(0);
});
test("confirmation requires the actual block header height as well as its recorded hash",async()=>{
 const f=fixture(),prepared=await prepareRewardSettlementTransaction(f.options),receipt=await sendPreparedRewardSettlement({...f.options,prepared,storage:f.storage});f.commit(receipt);
 const wrong={...f.headers.get(200n)!,number:201n};f.headers.set(200n,wrong);
 await expect(confirmRewardSettlement({...f.options,receipt,storage:f.storage})).rejects.toThrow(/header mismatch/);expect(f.values.size).toBe(1);expect(f.sign).toHaveBeenCalledTimes(1);expect(f.client.sendTransactionNoCache).toHaveBeenCalledTimes(1);
});
test("an asynchronous Ledger read cannot publish records from a replaced read client",async()=>{
 const f=fixture();let release!:(value:ccc.Cell)=>void;mockVerifyCode.mockImplementation(()=>new Promise(resolve=>{release=resolve;}));
 const reading=readRewardSettlementLedger(f.scope,f.binding),outcome=reading.then(()=>null,error=>error);f.scope.client={...f.client} as ccc.Client;release(f.ledgerCode.cell);
 expect(await outcome).toBeInstanceOf(Error);expect(f.client.findCellsPagedNoCache).not.toHaveBeenCalled();expect(f.sign).not.toHaveBeenCalled();expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();
});
test("actual CCC excessive-fee rejection retains signed-only evidence without raw send, attempt marker or cache mutation",async()=>{
 const f=fixture(),prepared=await prepareRewardSettlementTransaction(f.options),actual=actualConnectorCcc();
 jest.mocked(f.client.sendTransaction).mockImplementation(function(this:ccc.Client,...args:Parameters<ccc.Client["sendTransaction"]>){return actual.Client.prototype.sendTransaction.apply(this,args);});
 const rate=jest.spyOn(actual.Transaction.prototype,"getFeeRate").mockResolvedValue(1n<<100n);
 await expect(sendPreparedRewardSettlement({...f.options,prepared,storage:f.storage})).rejects.toThrow();
 expect(rate).toHaveBeenCalledTimes(1);expect(f.sign).toHaveBeenCalledTimes(1);expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();expect(f.markTransactions).not.toHaveBeenCalled();expect(readRewardSettlementReceipt(f.scope,f.binding,f.preview.period.id,f.storage)?.phase).toBe("signed");
});

/** A genuinely encoded second period uses the same real prepare/sign/send
 * methods, canonical funding from the first change and a Registry successor.
 * All future bodies are synthetic in-memory fixtures, never chain evidence. */
async function appendPeriod(f:ReturnType<typeof fixture>,previous:RewardSettlementReceipt,registryCell:ccc.Cell,ordinal:number){
 const previousTx=ccc.Transaction.fromBytes(previous.signedTransaction),nativeIndex=previousTx.outputs.findIndex((c,i)=>i>0&&!c.type&&c.lock.eq(f.actorLock)),fund=ccc.Cell.from({outPoint:{txHash:previousTx.hash(),index:nativeIndex},cellOutput:previousTx.outputs[nativeIndex],outputData:previousTx.outputsData[nativeIndex]});
 const period={...f.preview.period,id:`${f.preview.period.id}_later_${ordinal}`},registry=decodeAdminRegistry(registryCell.outputData);registry.periods.push(period);registry.revision=(BigInt(registry.revision)+1n).toString();
 const registryTx=ccc.Transaction.from({inputs:[registryCell,fund],outputs:[registryCell.cellOutput,{capacity:fund.cellOutput.capacity-1000n,lock:f.actorLock}],outputsData:[encodeAdminRegistry(registry),"0x"],witnesses:["0x",previousTx.witnesses[1]]});
 f.lives.delete(f.key(registryCell.outPoint));f.lives.delete(f.key(fund.outPoint));const[nextRegistry]=f.seed(registryTx,[0,1],BigInt(200+ordinal*2-1));
 const preview=buildRewardSettlementPreview({...f.preview,period,periodKey:rewardSettlementPeriodKey(f.scope.protocolHash,f.binding.registryTypeScript.hash(),period.id),configDigest:rewardSettlementConfigDigest(period),participants:f.preview.ranking});
 const options={...f.options,registryCell:nextRegistry,preview},prepared=await prepareRewardSettlementTransaction(options),receipt=await sendPreparedRewardSettlement({...options,prepared,storage:f.storage}),tx=f.commit(receipt),block=BigInt(200+ordinal*2);
 f.parents.set(tx.hash(),{...f.parents.get(tx.hash())!,blockNumber:block,blockHash:h(Number(block))} as ccc.ClientTransactionResponse);f.headers.set(block,{number:block,hash:h(Number(block)),timestamp:1800000030000n+BigInt(ordinal*1000)} as ccc.ClientBlockHeader);
 return{receipt,tx,registryCell:nextRegistry};
}
async function twoSettlements(){const f=fixture(),prepared=await prepareRewardSettlementTransaction(f.options),first=await sendPreparedRewardSettlement({...f.options,prepared,storage:f.storage});const firstTx=f.commit(first),second=await appendPeriod(f,first,f.registryParent.cell,1);return{f,first,firstTx,second};}
function replaceCurrentLedger(f:ReturnType<typeof fixture>,old:ccc.Transaction,next:ccc.Transaction,block=202n){f.lives.delete(f.key({txHash:old.hash(),index:0}));const[current]=f.seed(next,[0],block);f.headers.set(block,{number:block,hash:h(Number(block)),timestamp:1800000031000n} as ccc.ClientBlockHeader);return current;}
test("checking an older receipt follows the real input chain through a later period without re-signing or clearing the later receipt",async()=>{
 const{f,first,firstTx,second}=await twoSettlements();expect(f.lives.has(f.key({txHash:firstTx.hash(),index:0}))).toBe(false);expect(f.sign).toHaveBeenCalledTimes(2);expect(f.client.sendTransactionNoCache).toHaveBeenCalledTimes(2);
 const result=await confirmRewardSettlement({...f.options,receipt:first,storage:f.storage});expect(result.status).toBe("confirmed");expect(result.record?.periodId).toBe(first.periodId);expect(result.ledger?.outPoint.txHash).toBe(second.tx.hash());expect(result.ledger&&decodeRewardSettlementLedger(result.ledger.outputData).revision).toBe(2n);
 expect(readRewardSettlementReceipt(f.scope,f.binding,first.periodId,f.storage)).toBeNull();expect(readRewardSettlementReceipt(f.scope,f.binding,second.receipt.periodId,f.storage)?.transactionHash).toBe(second.receipt.transactionHash);expect(f.sign).toHaveBeenCalledTimes(2);expect(f.client.sendTransactionNoCache).toHaveBeenCalledTimes(2);
});
test("a bounded chain of multiple legitimate period appends still confirms the original exact payment",async()=>{
 const{f,first,second}=await twoSettlements(),third=await appendPeriod(f,second.receipt,second.registryCell,2);const result=await confirmRewardSettlement({...f.options,receipt:first,storage:f.storage});expect(result.status).toBe("confirmed");expect(result.ledger?.outPoint.txHash).toBe(third.tx.hash());expect(result.record?.periodId).toBe(first.periodId);expect(f.sign).toHaveBeenCalledTimes(3);expect(f.client.sendTransactionNoCache).toHaveBeenCalledTimes(3);
});
test.each(["past-proof","replaced-input-branch","reset","released-capacity","changed-lock","forked-output","missing-current","ambiguous-current","repeated-input","missing-parent","wrong-history-header","forged-parent-body"] as const)("a later Ledger with %s cannot clear an older committed receipt",async change=>{
 const{f,first,firstTx,second}=await twoSettlements();let expectedSigns=2;
 if(change==="past-proof"){const next=second.tx.clone(),data=decodeRewardSettlementLedger(next.outputsData[0]);data.records[0].configHash=h(7777);next.outputsData[0]=encodeRewardSettlementLedger(data);replaceCurrentLedger(f,second.tx,next);}
 if(change==="replaced-input-branch"){const fake=f.parent(88,firstTx.outputs[0],firstTx.outputsData[0]),next=second.tx.clone();next.inputs[0]=ccc.CellInput.from({previousOutput:fake.cell.outPoint});f.lives.delete(f.key(fake.cell.outPoint));replaceCurrentLedger(f,second.tx,next);}
 if(change==="reset"){const next=second.tx.clone();next.outputsData[0]=encodeRewardSettlementLedger({protocolHash:f.scope.protocolHash,registryTypeHash:f.binding.registryTypeScript.hash(),revision:0,records:[]});replaceCurrentLedger(f,second.tx,next);}
 if(change==="released-capacity"){const next=second.tx.clone();next.outputs[0].capacity=firstTx.outputs[0].capacity-1n;replaceCurrentLedger(f,second.tx,next);}
 if(change==="changed-lock"){const next=second.tx.clone();next.outputs[0].lock=ccc.Script.from(f.actorLock);replaceCurrentLedger(f,second.tx,next);}
 if(change==="forked-output"){const next=second.tx.clone();next.addOutput(second.tx.outputs[0],second.tx.outputsData[0]);replaceCurrentLedger(f,second.tx,next);}
 if(change==="missing-current")f.lives.delete(f.key({txHash:second.tx.hash(),index:0}));
 if(change==="ambiguous-current")f.parent(89,second.tx.outputs[0],second.tx.outputsData[0]);
 if(change==="repeated-input"){const next=second.tx.clone();next.inputs.push(next.inputs[0].clone());replaceCurrentLedger(f,second.tx,next);}
 if(change==="missing-parent"){await appendPeriod(f,second.receipt,second.registryCell,2);f.parents.delete(second.tx.hash());expectedSigns=3;}
 if(change==="wrong-history-header")f.headers.set(202n,{...f.headers.get(202n)!,hash:h(9999)});
 if(change==="forged-parent-body"){const bad=second.tx.clone();bad.outputs[2].capacity++;Object.defineProperty(bad,"hash",{value:()=>second.tx.hash()});f.parents.set(second.tx.hash(),{...f.parents.get(second.tx.hash())!,transaction:bad} as ccc.ClientTransactionResponse);}
 await expect(confirmRewardSettlement({...f.options,receipt:first,storage:f.storage})).rejects.toThrow();expect(readRewardSettlementReceipt(f.scope,f.binding,first.periodId,f.storage)?.transactionHash).toBe(first.transactionHash);expect(readRewardSettlementReceipt(f.scope,f.binding,second.receipt.periodId,f.storage)?.transactionHash).toBe(second.receipt.transactionHash);expect(f.sign).toHaveBeenCalledTimes(expectedSigns);expect(f.client.sendTransactionNoCache).toHaveBeenCalledTimes(expectedSigns);
});

test("a mined settlement reports progress until six confirmations without consuming the receipt early",async()=>{
 const f=fixture(),prepared=await prepareRewardSettlementTransaction(f.options);
 const receipt=await sendPreparedRewardSettlement({...f.options,prepared,storage:f.storage});
 f.commit(receipt);
 const confirm=()=>confirmRewardSettlement({...f.options,receipt,storage:f.storage});
 const tip=await f.client.getTipHeader();
 jest.mocked(f.client.getTipHeader).mockResolvedValueOnce({...tip,number:204n} as ccc.ClientBlockHeader);
 expect(await confirm()).toMatchObject({status:"pending",message:expect.stringContaining("5 of 6")});
 expect(readRewardSettlementReceipt(f.scope,f.binding,f.preview.period.id,f.storage)?.transactionHash).toBe(receipt.transactionHash);
 jest.mocked(f.client.getTipHeader).mockResolvedValueOnce({...tip,number:205n} as ccc.ClientBlockHeader);
 expect((await confirm()).status).toBe("confirmed");
 expect(readRewardSettlementReceipt(f.scope,f.binding,f.preview.period.id,f.storage)).toBeNull();
 expect(f.sign).toHaveBeenCalledTimes(1);
 expect(f.client.sendTransactionNoCache).toHaveBeenCalledTimes(1);
});

test("prepares CKB, newly minted Points and conserved UDT against the same immutable QA standings, recovering at the next missing asset",async()=>{
  const f=fixture("ckb");
  const {profileHash,protocolHash,registryTypeScript}=f.binding;
  const code=f.makeCode(4);
  f.headers.set(5n,{number:5n,hash:h(5),timestamp:1799990000000n} as ccc.ClientBlockHeader);
  Object.assign(f.client,{findCellsPaged:f.client.findCellsPagedNoCache,getTransaction:f.client.getTransactionNoCache});
  Object.assign(mockRuntime as object,{profileHash,protocol:{typeHash:protocolHash},leaderboardClaim:{
    profileHash,protocolHash,typeScript:code.type,outPoint:code.cell.outPoint,
    dataHash:ccc.hashCkb(code.cell.outputData),byteLength:ccc.bytesFrom(code.cell.outputData).length,
  }});
  const data=decodeAdminRegistry(f.registryParent.cell.outputData);
  const root=data.periods[0];
  root.additionalPools=[
    {asset:{id:f.points.hash(),kind:"points",symbol:"Points",decimals:0,typeScript:f.points},totalAmount:"100",tiers:root.tiers},
    {asset:{id:f.udt.hash(),kind:"udt",symbol:"QAUDT",decimals:0,typeScript:f.udt},totalAmount:"100",tiers:root.tiers},
  ];
  f.lives.delete(f.key(f.registryParent.cell.outPoint));
  const registryCell=f.parent(16,f.registryParent.cell.cellOutput,encodeAdminRegistry(data)).cell;
  const [first,points,udt]=rewardPeriodPools(root);
  function options(period:AdminRewardPeriod){
    const preview=buildRewardSettlementPreview({...f.snapshot,period,coverage:{...f.snapshot.coverage,rankAllWallets:true},
      periodKey:rewardSettlementPeriodKey(protocolHash,registryTypeScript.hash(),period.id),configDigest:rewardSettlementConfigDigest(period)});
    return {...f.options,registryCell,preview,claimable:true};
  }
  await expect(prepareRewardSettlementTransaction({...options(first),claimable:false})).rejects.toThrow(/complete standings/);
  await expect(prepareRewardSettlementTransaction(options(points))).rejects.toThrow(/Publish CKB first/);
  for(const [index,pool] of [first,points,udt].entries()){
    const {transaction,record}=await prepareRewardSettlementTransaction(options(pool));
    expect(record.assetKind).toBe(index);
    expect(record.periodId).toBe(pool.id);
    expect(transaction.inputs.some(i=>i.previousOutput.eq(f.token.cell.outPoint))).toBe(pool===udt);
    expect(transaction.inputs.some(i=>f.lives.get(f.key(i.previousOutput))?.cellOutput.type?.eq(f.points))).toBe(false);
    // Install only in this test's synthetic client. No signer or RPC call.
    for(const input of transaction.inputs)f.lives.delete(f.key(input.previousOutput));
    f.seed(transaction,undefined,200n);
    const report=await readPeriodPoolResults(f.scope,root);
    expect(report?.results.map(r=>!!r.settlement)).toEqual([true,index>=1,index===2]);
    for(const result of report!.results.slice(0,index+1)){
      expect(result.settlement!.claims[0].recipient.eq(f.recipient)).toBe(true);
      expect(result.settlement!.claims[0].claimed).toBe(false);
    }
    await expect(prepareRewardSettlementTransaction(options(pool))).rejects.toThrow(/already settled/);
  }
  expect(f.sign).not.toHaveBeenCalled();
  expect(f.client.sendTransaction).not.toHaveBeenCalled();
});

describe("first submission after an interrupted Points settlement",()=>{
  async function signedOnly(){
    const f=fixture("points");
    const {profileHash,protocolHash}=f.binding,code=f.makeCode(4);
    f.headers.set(5n,{number:5n,hash:h(5),timestamp:1799990000000n} as ccc.ClientBlockHeader);
    Object.assign(mockRuntime as object,{profileHash,protocol:{typeHash:protocolHash},leaderboardClaim:{
      profileHash,protocolHash,typeScript:code.type,outPoint:code.cell.outPoint,
      dataHash:ccc.hashCkb(code.cell.outputData),byteLength:ccc.bytesFrom(code.cell.outputData).length,
    }});
    const preview=buildRewardSettlementPreview({...f.snapshot,coverage:{...f.snapshot.coverage,rankAllWallets:true}});
    const options={...f.options,preview,claimable:true,storage:f.storage};
    const prepared=await prepareRewardSettlementTransaction(options);
    await expect(sendPreparedRewardSettlement({...options,prepared,onSigned:()=>{throw Error("interrupted after signing");}}))
      .rejects.toThrow("interrupted after signing");
    const key=rewardSettlementReceiptKey(f.scope,f.binding,preview.period.id);
    const receipt=readRewardSettlementReceipt(f.scope,f.binding,preview.period.id,f.storage)!;
    expect(receipt.phase).toBe("signed");
    expect(f.sign).toHaveBeenCalledTimes(1);
    expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();
    const submission={...options,prepared:await prepareRewardSettlementTransaction(options),receipt,revalidate:jest.fn(async()=>{})};
    return {f,key,receipt,submission};
  }

  test("submits exactly the saved signed bytes once despite concurrent clicks",async()=>{
    const {f,key,receipt,submission}=await signedOnly();
    const raw=jest.mocked(f.client.sendTransactionNoCache);
    raw.mockImplementationOnce(async value=>{
      expect(JSON.parse(f.storage.getItem(key)!)).toMatchObject({...receipt,phase:"broadcast-attempted"});
      const tx=ccc.Transaction.from(value);
      expect(ccc.hexFrom(tx.toBytes())).toBe(receipt.signedTransaction);
      return tx.hash();
    });
    const results=await Promise.allSettled([submitSignedRewardSettlement(submission),submitSignedRewardSettlement(submission)]);
    expect(results.filter(result=>result.status==="fulfilled")).toHaveLength(1);
    expect(submission.revalidate).toHaveBeenCalled();
    expect(raw).toHaveBeenCalledTimes(1);
    expect(f.sign).toHaveBeenCalledTimes(1);
    expect(f.markTransactions).toHaveBeenCalledTimes(1);
  });

  test("a lost acknowledgement leaves the attempt marker and prevents a stale page from resubmitting",async()=>{
    const {f,key,receipt,submission}=await signedOnly();
    jest.mocked(f.client.sendTransactionNoCache).mockRejectedValueOnce(Error("acknowledgement lost"));
    await expect(submitSignedRewardSettlement(submission)).rejects.toThrow(/acknowledgement lost/);
    const attempted=JSON.parse(f.storage.getItem(key)!) as RewardSettlementReceipt;
    expect(attempted).toEqual({...receipt,phase:"broadcast-attempted"});
    await expect(submitSignedRewardSettlement({...submission,receipt:attempted})).rejects.toThrow();
    await expect(submitSignedRewardSettlement(submission)).rejects.toThrow();
    expect(f.client.sendTransactionNoCache).toHaveBeenCalledTimes(1);
    expect(f.sign).toHaveBeenCalledTimes(1);
  });

  test.each(["pending","proposed","committed","rejected"] as const)("blocks submission when the node reports %s",async status=>{
    const {f,key,receipt,submission}=await signedOnly();
    f.parents.set(receipt.transactionHash,{transaction:ccc.Transaction.fromBytes(receipt.signedTransaction),status} as ccc.ClientTransactionResponse);
    await expect(submitSignedRewardSettlement(submission)).rejects.toThrow();
    expect(JSON.parse(f.storage.getItem(key)!)).toEqual(receipt);
    expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();
    expect(f.sign).toHaveBeenCalledTimes(1);
  });

  test.each(["spent input","input spent during review","changed review","changed witness","attempt in another tab"] as const)("blocks %s without replacing the receipt",async change=>{
    const {f,key,receipt,submission}=await signedOnly();
    if(change==="spent input")f.lives.delete(f.key(f.native.cell.outPoint));
    if(change==="input spent during review")submission.revalidate.mockImplementationOnce(async()=>{f.lives.delete(f.key(f.native.cell.outPoint));});
    if(change==="changed review")submission.prepared.transaction.outputs[1].capacity++;
    if(change==="changed witness"){
      const changed=ccc.Transaction.fromBytes(receipt.signedTransaction);
      changed.witnesses[1]=ccc.hexFrom(ccc.WitnessArgs.from({lock:new Uint8Array(85).fill(2)}).toBytes());
      expect(changed.hash()).toBe(receipt.transactionHash);
      f.storage.setItem(key,JSON.stringify({...receipt,signedTransaction:ccc.hexFrom(changed.toBytes())}));
    }
    if(change==="attempt in another tab")submission.revalidate.mockImplementationOnce(async()=>{
      f.storage.setItem(key,JSON.stringify({...receipt,phase:"broadcast-attempted"}));
    });
    const before=f.storage.getItem(key);
    await expect(submitSignedRewardSettlement(submission)).rejects.toThrow();
    if(change==="attempt in another tab")expect(JSON.parse(f.storage.getItem(key)!)).toEqual({...receipt,phase:"broadcast-attempted"});
    else expect(f.storage.getItem(key)).toBe(before);
    expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();
    expect(f.markTransactions).not.toHaveBeenCalled();
    expect(f.sign).toHaveBeenCalledTimes(1);
  });
});
