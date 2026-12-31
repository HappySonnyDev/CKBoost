import {ccc} from "@ckb-ccc/connector-react";
import type {AdminRewardPeriod} from "./admin-rewards-model";
import {registryCanonical,registryHash,registryUint,validateAdminRegistry} from "./admin-registry-model";
export {rewardSettlementPeriodKey} from "./reward-settlement-codec";
import {rewardSettlementPeriodKey} from "./reward-settlement-codec";

export interface RewardSettlementAnchor {number:string;hash:ccc.Hex;timestampMs:number;tipNumber:string;confirmationTarget:number}
export interface RewardSettlementParticipant {
  lockHash:ccc.Hex;lockScript:ccc.ScriptLike;points:string;userTypeId:ccc.Hex|null;userTypeHash:ccc.Hex|null;
  approvedQuests:number;telegram:boolean;manual:boolean;
  campaignsJoined?:number;
}
export interface RewardSettlementCoverage {
  historyComplete:true;eligibility:"current-records-at-confirmed-anchor";historicalApprovalTimeProven:false;
  /** New public periods preserve every positive wallet's rank. Legacy receipts
   * omit this and keep their original eligible-only allocation semantics. */
  rankAllWallets?:true;
  transactionsScanned:number;mintTransactions:number;poolMintTransactions?:number;excludedSettlementTransactions:number;userCells:number;campaignCells:number;
  limitations:readonly string[];
}
export interface RewardSettlementSnapshot {
  schema:"ckboost-reward-settlement-snapshot/v1";protocolHash:ccc.Hex;registryTypeHash:ccc.Hex;
  period:AdminRewardPeriod;periodKey:ccc.Hex;configDigest:ccc.Hex;anchor:RewardSettlementAnchor;
  participants:RewardSettlementParticipant[];coverage:RewardSettlementCoverage;
}
export interface RewardSettlementRank extends RewardSettlementParticipant {rank:number;eligible?:boolean}
export interface RewardSettlementPayout extends RewardSettlementRank {amount:string}
export interface RewardSettlementPreview extends Omit<RewardSettlementSnapshot,"participants"> {
  ranking:RewardSettlementRank[];payouts:RewardSettlementPayout[];distributedAmount:string;unallocatedAmount:string;
  excluded:Array<{lockHash:ccc.Hex;reasons:string[]}>;
}
export function rewardSettlementConfigDigest(period:AdminRewardPeriod):ccc.Hex {
  return ccc.hashCkb(ccc.bytesFrom(registryCanonical(period),"utf8"));
}
export function validateSettlementPeriod(period:AdminRewardPeriod,protocolHash:ccc.Hex):void {
  validateAdminRegistry({schema:"ckboost-admin-registry/v1",protocolTypeHash:protocolHash,revision:"0",tipping:{expirationSeconds:"0",approverLockHashes:[],thresholdsShannons:[]},attestations:[],periods:[period]});
}
/** Deterministic base-unit allocation. This is an Admin-attested preview, not
 * a claim that a contract can reconstruct historical ranking or eligibility. */
export function buildRewardSettlementPreview(snapshot:RewardSettlementSnapshot):RewardSettlementPreview {
  if(snapshot.schema!=="ckboost-reward-settlement-snapshot/v1"||snapshot.coverage.historyComplete!==true||snapshot.coverage.eligibility!=="current-records-at-confirmed-anchor"||snapshot.coverage.historicalApprovalTimeProven!==false)throw new Error("A complete, scoped settlement snapshot is required.");
  const protocol=registryHash(snapshot.protocolHash),registry=registryHash(snapshot.registryTypeHash),period=snapshot.period;
  validateSettlementPeriod(period,protocol);
  if(snapshot.periodKey!==rewardSettlementPeriodKey(protocol,registry,period.id)||snapshot.configDigest!==rewardSettlementConfigDigest(period))throw new Error("The settlement period identity or configuration digest changed.");
  const a=snapshot.anchor,height=registryUint(a.number,64),tip=registryUint(a.tipNumber,64);
  registryHash(a.hash);
  if(!Number.isSafeInteger(a.timestampMs)||a.timestampMs<period.endAtMs||!Number.isSafeInteger(a.confirmationTarget)||a.confirmationTarget<6||tip-height<BigInt(a.confirmationTarget))throw new Error("The reward period has no sufficiently confirmed, closed anchor.");
  const seen=new Set<string>(),eligible:RewardSettlementParticipant[]=[],excluded:RewardSettlementPreview["excluded"]=[];
  for(const p of snapshot.participants){
    const lock=ccc.Script.from(p.lockScript),lockHash=registryHash(p.lockHash),points=registryUint(p.points,256);
    if(lock.hash()!==lockHash||seen.has(lockHash)||!Number.isSafeInteger(p.approvedQuests)||p.approvedQuests<0||typeof p.telegram!=="boolean"||typeof p.manual!=="boolean")throw new Error("Ambiguous or invalid settlement participant.");
    seen.add(lockHash);const reasons:string[]=[];
    if(!p.userTypeId||!p.userTypeHash)reasons.push("No current registered User identity");else{registryHash(p.userTypeId);registryHash(p.userTypeHash);}
    // An empty period never pays arbitrary registered wallets ranked at zero.
    if(points===0n)reasons.push("No positive Points mint score in this period");
    if(points<BigInt(period.eligibility.minimumPoints))reasons.push("Minimum Points not met");
    if(p.approvedQuests<period.eligibility.minimumApprovedQuests)reasons.push("Minimum approved quests not met");
    const rule=period.eligibility.verification;
    if(rule==="telegram"&&!p.telegram||rule==="manual"&&!p.manual||rule==="any"&&!p.telegram&&!p.manual)reasons.push("Required snapshot verification is absent");
    if(reasons.length)excluded.push({lockHash,reasons});
    if(snapshot.coverage.rankAllWallets&&points>0n||!reasons.length)eligible.push({...p,lockHash,lockScript:lock});
  }
  eligible.sort((a,b)=>BigInt(a.points)===BigInt(b.points)?a.lockHash<b.lockHash?-1:a.lockHash>b.lockHash?1:0:BigInt(a.points)>BigInt(b.points)?-1:1);
  const excludedHashes=new Set(excluded.map(p=>p.lockHash));
  const ranking=eligible.map((p,index)=>({...p,rank:index+1,...(snapshot.coverage.rankAllWallets?{eligible:!excludedHashes.has(p.lockHash)}:{})})),amount=BigInt(period.totalAmount),payouts:RewardSettlementPayout[]=[];
  let distributed=0n;
  for(const tier of period.tiers){
    const recipients=ranking.filter(p=>p.eligible!==false&&p.rank>=tier.fromRank&&p.rank<=tier.toRank),pool=amount*BigInt(tier.shareBps)/10000n;
    if(!recipients.length)continue;
    const each=pool/BigInt(recipients.length),remainder=pool%BigInt(recipients.length);
    recipients.forEach((p,index)=>{const paid=each+(BigInt(index)<remainder?1n:0n);if(paid>0n){payouts.push({...p,amount:paid.toString()});distributed+=paid;}});
  }
  if(payouts.length>10||distributed>amount)throw new Error("Invalid settlement allocation.");
  const {participants:_,...base}=snapshot;
  return {...base,ranking,payouts,distributedAmount:distributed.toString(),unallocatedAmount:(amount-distributed).toString(),excluded};
}
