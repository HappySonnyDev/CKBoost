import {ccc} from "@ckb-ccc/connector-react";
import golden from "./fixtures/reward-settlement-v1.json";
import {assertRewardSettlementAppend,decodeRewardSettlementLedger,encodeRewardSettlementLedger,rewardSettlementOutputCapacity,rewardSettlementPeriodKey,rewardSettlementRequiredStorage,validateRewardSettlementLedger,type RewardSettlementLedgerLike,type RewardSettlementRecordLike,type RewardSettlementPayoutLike} from "../reward-settlement-codec";

jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
const CKB=100_000_000n;
type MutableLedger=Omit<RewardSettlementLedgerLike,"records">&{records:Array<Omit<RewardSettlementRecordLike,"payouts">&{payouts:RewardSettlementPayoutLike[]}>};
function fixture():MutableLedger {return JSON.parse(JSON.stringify(golden.populated.input)) as MutableLedger;}
function one(index=0):MutableLedger {const value=fixture();return{...value,revision:1,records:[value.records[index]]};}
function changed(fn:(value:RewardSettlementLedgerLike)=>void,index=0){const value=one(index);fn(value);return value;}
function bytes(change:(bytes:Uint8Array)=>void){const encoded=ccc.bytesFrom(golden.populated.hex);change(encoded);return encoded;}

it("matches the fixed cross-language bytes for empty and all three asset kinds without losing large UDT amounts",()=>{
 expect(encodeRewardSettlementLedger(golden.empty.input)).toBe(golden.empty.hex);
 expect(ccc.bytesFrom(golden.empty.hex)).toHaveLength(88);
 expect(encodeRewardSettlementLedger(fixture())).toBe(golden.populated.hex);
 const decoded=decodeRewardSettlementLedger(golden.populated.hex);
 expect(decoded.records.map(record=>record.assetKind)).toEqual([0,1,2]);
 expect(decoded.records[2].payouts[0].amount).toBe(9007199254740993n);
 expect(decoded.records[2].assetScript?.hashType).toBe("data1");
 expect(encodeRewardSettlementLedger(decoded)).toBe(golden.populated.hex);
 expect(decoded.revision).toBe(3n);
});
it("binds a stable period key to protocol, Registry and id, independently of configuration or evidence changes",()=>{
 const value=fixture(),record=value.records[0];
 const key=rewardSettlementPeriodKey(value.protocolHash,value.registryTypeHash,record.periodId);
 expect(key).toBe(golden.periodKeys.period_ckb);
 expect(rewardSettlementPeriodKey(value.protocolHash,value.registryTypeHash,"period_points")).toBe(golden.periodKeys.period_points);
 expect(rewardSettlementPeriodKey(value.protocolHash,value.registryTypeHash,"period_udt")).toBe(golden.periodKeys.period_udt);
 const modified={...record,configHash:`0x${"8".repeat(64)}` as ccc.Hex,evidenceHash:`0x${"9".repeat(64)}` as ccc.Hex};
 expect(rewardSettlementPeriodKey(value.protocolHash,value.registryTypeHash,modified.periodId)).toBe(key);
 expect(rewardSettlementPeriodKey(`0x${"a".repeat(64)}`,value.registryTypeHash,record.periodId)).not.toBe(key);
 expect(rewardSettlementPeriodKey(value.protocolHash,`0x${"a".repeat(64)}`,record.periodId)).not.toBe(key);
 expect(()=>encodeRewardSettlementLedger({...value,revision:4,records:[...value.records,modified]})).toThrow(/stable period id/);
});
it("calculates exact final-script storage and includes only the necessary CKB dust top-up",()=>{
 const [native,points,udt]=fixture().records;
 expect(rewardSettlementOutputCapacity(native,native.payouts[0])).toBe(100n*CKB);
 expect(rewardSettlementRequiredStorage(native,native.payouts[1])).toBe(62n*CKB);
 expect(rewardSettlementOutputCapacity(native,native.payouts[1])).toBe(63n*CKB);
 expect(rewardSettlementOutputCapacity(points,points.payouts[0])).toBe(144n*CKB);
 expect(rewardSettlementOutputCapacity(udt,udt.payouts[0])).toBe(120n*CKB);
 for(const record of [native,points,udt])for(const payout of record.payouts){
  const type=record.assetScript??undefined,data=type?ccc.numLeToBytes(payout.amount,16):"0x";
  const occupied=ccc.CellOutput.from({lock:payout.fullLock,type,capacity:0n},data).capacity;
  expect(rewardSettlementOutputCapacity(record,payout)).toBe(record.assetKind===0&&BigInt(payout.amount)>occupied?BigInt(payout.amount):occupied);
 }
 const shortLock={...points.payouts[0].fullLock,args:"0x01"};
 expect(rewardSettlementRequiredStorage(points,{...points.payouts[0],fullLock:shortLock})).toBe(123n*CKB);
 expect(()=>rewardSettlementOutputCapacity(points,{...points.payouts[0],fullLock:shortLock})).toThrow(/exact occupied/);
});
it.each([0,1,2])("rejects underfunded and overfunded storage for asset kind %i",index=>{
 for(const adjustment of [-1n,1n]){
  const value=one(index),record=value.records[0],payout=record.payouts[record.payouts.length-1];
  payout.storageCkbShannons=BigInt(payout.storageCkbShannons)+adjustment;
  expect(()=>encodeRewardSettlementLedger(value)).toThrow(/storage/);
 }
});
it("accepts an explicit zero-award period without fabricating a recipient or spending the remainder",()=>{
 const value=one();value.records[0]={...value.records[0],awardedAmount:0,remainderAmount:value.records[0].totalAmount,payouts:[]};
 const decoded=decodeRewardSettlementLedger(encodeRewardSettlementLedger(value));
 expect(decoded.records[0]).toMatchObject({awardedAmount:0n,remainderAmount:110n*CKB,payouts:[]});
 expect(()=>encodeRewardSettlementLedger({...value,records:[{...value.records[0],awardedAmount:1,remainderAmount:110n*CKB-1n}]})).toThrow(/Payouts/);
});
it("rejects duplicate or unordered ranks, recipient locks and output indices",()=>{
 const mutations=[
  (r:RewardSettlementRecordLike)=>{r.payouts[1].rank=1;},
  (r:RewardSettlementRecordLike)=>{r.payouts[0].rank=4;},
  (r:RewardSettlementRecordLike)=>{r.payouts[1].rank=11;},
  (r:RewardSettlementRecordLike)=>{r.payouts[1].fullLock=r.payouts[0].fullLock;},
  (r:RewardSettlementRecordLike)=>{r.payouts[1].outIndex=r.payouts[0].outIndex;},
  (r:RewardSettlementRecordLike)=>{r.payouts[0].outIndex=-1;},
  (r:RewardSettlementRecordLike)=>{r.payouts[0].outIndex=0x100000000;},
 ];
 for(const mutate of mutations)expect(()=>encodeRewardSettlementLedger(changed(value=>mutate(value.records[0])))).toThrow(/rank|indices|wallet lock/);
});
it("requires positive exact awards, a correct total/remainder and bounded integer encodings",()=>{
 for(const mutate of [
  (r:RewardSettlementRecordLike)=>{r.totalAmount=0;},
  (r:RewardSettlementRecordLike)=>{r.awardedAmount=101n*CKB+1n;},
  (r:RewardSettlementRecordLike)=>{r.remainderAmount=0;},
  (r:RewardSettlementRecordLike)=>{r.payouts[0].amount=0;},
  (r:RewardSettlementRecordLike)=>{r.totalAmount="01";},
  (r:RewardSettlementRecordLike)=>{r.totalAmount=Number.MAX_SAFE_INTEGER+1;},
  (r:RewardSettlementRecordLike)=>{r.payouts[0].amount=-1n;},
  (r:RewardSettlementRecordLike)=>{r.anchorHeight=1n<<64n;},
  (r:RewardSettlementRecordLike)=>{r.totalAmount=1n<<128n;},
 ])expect(()=>encodeRewardSettlementLedger(changed(value=>mutate(value.records[0])))).toThrow();
 const value=one(1),maximum=(1n<<128n)-1n;
 value.records[0]={...value.records[0],totalAmount:maximum,awardedAmount:maximum,remainderAmount:0,payouts:[{...value.records[0].payouts[0],amount:maximum}]};
 expect(decodeRewardSettlementLedger(encodeRewardSettlementLedger(value)).records[0].awardedAmount).toBe(maximum);
 const overflow=one();overflow.records[0]={...overflow.records[0],totalAmount:1n<<64n,awardedAmount:1n<<64n,remainderAmount:0,payouts:[{...overflow.records[0].payouts[0],amount:1n<<64n}]};
 expect(()=>encodeRewardSettlementLedger(overflow)).toThrow(/capacity exceeds Uint64/);
});
it("rejects absent/extra asset scripts, invalid script encodings and oversized scripts",()=>{
 expect(()=>encodeRewardSettlementLedger(changed(v=>{v.records[0].assetScript=fixture().records[1].assetScript;}))).toThrow(/must not/);
 expect(()=>encodeRewardSettlementLedger(changed(v=>{v.records[0].assetScript=null;},1))).toThrow(/complete asset/);
 expect(()=>encodeRewardSettlementLedger(changed(v=>{v.records[0].assetKind=3 as 0;}))).toThrow(/asset kind/);
 expect(()=>encodeRewardSettlementLedger(changed(v=>{v.records[0].payouts[0].fullLock={...v.records[0].payouts[0].fullLock,hashType:"unknown" as ccc.HashType};}))).toThrow(/canonical supported Script/);
 expect(()=>encodeRewardSettlementLedger(changed(v=>{v.records[0].payouts[0].fullLock={...v.records[0].payouts[0].fullLock,args:`0x${"01".repeat(972)}`};}))).toThrow(/1024 bytes/);
});
it("rejects a future/open period, invalid stable id, zero identity and revision/count mismatch",()=>{
 for(const mutate of [
  (v:RewardSettlementLedgerLike)=>{v.records[0].startAtMs=0;},
  (v:RewardSettlementLedgerLike)=>{v.records[0].endAtMs=v.records[0].startAtMs;},
  (v:RewardSettlementLedgerLike)=>{v.records[0].endAtMs=BigInt(v.records[0].anchorTimeMs)+1n;},
  (v:RewardSettlementLedgerLike)=>{v.records[0].periodId="period/a";},
  (v:RewardSettlementLedgerLike)=>{v.records[0].periodId="a".repeat(81);},
  (v:RewardSettlementLedgerLike)=>{v.records[0].periodId="奖励";},
  (v:RewardSettlementLedgerLike)=>{v.protocolHash=`0x${"0".repeat(64)}`;},
  (v:RewardSettlementLedgerLike)=>{v.records[0].evidenceHash=`0x${"0".repeat(64)}`;},
  (v:RewardSettlementLedgerLike)=>{v.registryTypeHash="0x1234";},
  (v:RewardSettlementLedgerLike)=>{v.revision=0;},
 ])expect(()=>encodeRewardSettlementLedger(changed(mutate))).toThrow();
});
it("strictly parses bounded lengths, the version, canonical scripts and all terminal bytes",()=>{
 const bodyOffset=92,idLength=Number(ccc.numLeFromBytes(ccc.bytesFrom(golden.populated.hex).slice(bodyOffset,bodyOffset+2)));
 const firstLockLength=bodyOffset+2+idLength+96+32+1+2+48+1+1;
 const malformed=[
  bytes(b=>{b[0]^=1;}),
  bytes(b=>{b[8]=2;}),
  bytes(b=>{b[84]=129;}),
  bytes(b=>{b[88]=0xff;b[89]=0xff;b[90]=0xff;b[91]=0xff;}),
  bytes(b=>{b[92]=81;}),
  bytes(b=>{b[firstLockLength]=1;b[firstLockLength+1]=4;}),
  bytes(b=>{b[firstLockLength+2+48]=3;}),
  ccc.bytesFrom(golden.populated.hex).slice(0,-1),
  ccc.bytesFrom(`${golden.populated.hex}00`),
 ];
 for(const encoded of malformed)expect(()=>decodeRewardSettlementLedger(encoded)).toThrow();
 // A short record cannot borrow bytes from the next record; a long record
 // cannot silently consume the next prefix either.
 const original=ccc.bytesFrom(golden.populated.hex),length=ccc.numLeFromBytes(original.slice(88,92));
 for(const shift of [-1n,1n]){const encoded=original.slice();encoded.set(ccc.numLeToBytes(length+shift,4),88);expect(()=>decodeRewardSettlementLedger(encoded)).toThrow();}
});
it("enforces both the record count and total byte budget without allowing partial decoding",()=>{
 const record=one().records[0],noPayout={...record,awardedAmount:0,remainderAmount:record.totalAmount,payouts:[]};
 const countBound={...one(),revision:128,records:Array.from({length:128},(_,index)=>({...noPayout,periodId:`p_${index}`}))};
 expect(decodeRewardSettlementLedger(encodeRewardSettlementLedger(countBound)).records).toHaveLength(128);
 expect(()=>encodeRewardSettlementLedger({...countBound,revision:129,records:[...countBound.records,{...noPayout,periodId:"p_129"}]})).toThrow(/Too many/);
 const oversized=one(),source=oversized.records[0];
 const payouts=Array.from({length:3},(_,index)=>{const fullLock={codeHash:`0x${"9".repeat(64)}` as ccc.Hex,hashType:"type" as const,args:`0x${"01".repeat(400)}0${index}` as ccc.Hex};return{rank:index+1,fullLock,amount:1n,storageCkbShannons:rewardSettlementRequiredStorage(source,{fullLock,amount:1n}),outIndex:index+1};});
 oversized.records=Array.from({length:128},(_,index)=>({...source,periodId:`p_${index}`,totalAmount:3n,awardedAmount:3n,remainderAmount:0n,payouts}));oversized.revision=128;
 expect(()=>validateRewardSettlementLedger(oversized)).toThrow(/byte size/);
 expect(()=>decodeRewardSettlementLedger(new Uint8Array(131_073))).toThrow(/Oversized/);
});
it("copies canonical Scripts instead of retaining mutable caller-owned objects",()=>{
 const value=one(1),validated=validateRewardSettlementLedger(value),before=encodeRewardSettlementLedger(validated);
 value.records[0].payouts[0].fullLock=ccc.Script.from({...value.records[0].payouts[0].fullLock,args:"0x01"});
 expect(encodeRewardSettlementLedger(validated)).toBe(before);
});
it("permits one append and rejects historical proof/payment edits, removal, reordering and wrong scope",()=>{
 const original=fixture(),before={...original,revision:2,records:original.records.slice(0,2)};
 expect(assertRewardSettlementAppend(before,original).periodId).toBe("period_udt");
 expect(assertRewardSettlementAppend(golden.empty.input,one()).periodId).toBe("period_ckb");
 const mutations=[
  (value:MutableLedger)=>{value.records[0].configHash=`0x${"a".repeat(64)}`;},
  (value:MutableLedger)=>{value.records[0].evidenceHash=`0x${"a".repeat(64)}`;},
  (value:MutableLedger)=>{value.records[0].payouts[0].outIndex=8;},
  (value:MutableLedger)=>{[value.records[0],value.records[1]]=[value.records[1],value.records[0]];},
  (value:MutableLedger)=>{value.registryTypeHash=`0x${"a".repeat(64)}`;},
  (value:MutableLedger)=>{value.protocolHash=`0x${"a".repeat(64)}`;},
 ];
 for(const mutate of mutations){const after=fixture();mutate(after);expect(()=>assertRewardSettlementAppend(before,after)).toThrow(/Historical|same Ledger scope/);}
 expect(()=>assertRewardSettlementAppend(before,before)).toThrow(/exactly one/);
 expect(()=>assertRewardSettlementAppend(original,before)).toThrow(/exactly one/);
 expect(()=>assertRewardSettlementAppend(golden.empty.input,original)).toThrow(/exactly one/);
});
