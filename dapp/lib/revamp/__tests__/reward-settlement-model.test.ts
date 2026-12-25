import {ccc} from "@ckb-ccc/connector-react";
import {finalLeaderboardWitness,readFinalLeaderboardEvidence} from "../leaderboard-final-evidence";
import {registryCanonical} from "../admin-registry-model";
import {buildRewardSettlementPreview,rewardSettlementConfigDigest,rewardSettlementPeriodKey,type RewardSettlementSnapshot} from "../reward-settlement-model";
import type {AdminRewardPeriod} from "../admin-rewards-model";
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
const h=(n:number)=>`0x${n.toString(16).padStart(64,"0")}` as ccc.Hex;
function fixture(count=10):RewardSettlementSnapshot {
  const period:AdminRewardPeriod={id:"qa-period",name:"Offline deterministic fixture",startAtMs:1800000000000,endAtMs:1800000010000,timeZone:"UTC",asset:{id:"ckb",kind:"ckb",symbol:"CKB",decimals:8},totalAmount:"100",tiers:[{fromRank:1,toRank:1,shareBps:4000},{fromRank:2,toRank:2,shareBps:2500},{fromRank:3,toRank:3,shareBps:1500},{fromRank:4,toRank:10,shareBps:2000}],eligibility:{minimumPoints:"0",minimumApprovedQuests:0,verification:"none"}};
  return {schema:"ckboost-reward-settlement-snapshot/v1",protocolHash:h(1),registryTypeHash:h(2),period,periodKey:rewardSettlementPeriodKey(h(1),h(2),period.id),configDigest:rewardSettlementConfigDigest(period),anchor:{number:"14",hash:h(14),timestampMs:period.endAtMs+1000,tipNumber:"20",confirmationTarget:6},participants:Array.from({length:count},(_,i)=>{const lock=ccc.Script.from({codeHash:h(3),hashType:"type",args:h(i+4)});return{lockHash:lock.hash(),lockScript:lock,points:String(count-i),userTypeId:h(i+100),userTypeHash:h(i+200),approvedQuests:1,telegram:false,manual:true};}),coverage:{historyComplete:true,eligibility:"current-records-at-confirmed-anchor",historicalApprovalTimeProven:false,transactionsScanned:count,mintTransactions:count,excludedSettlementTransactions:0,userCells:count,campaignCells:1,limitations:[]}};
}
function seal(f:RewardSettlementSnapshot){f.configDigest=rewardSettlementConfigDigest(f.period);return f;}
test("allocates ranks1/2/3 fixed pools and splits rank4-10 actual recipients with remainder by rank",()=>{
  const p=buildRewardSettlementPreview(fixture());expect(p.payouts.map(p=>p.amount)).toEqual(["40","25","15","3","3","3","3","3","3","2"]);expect(p.distributedAmount).toBe("100");expect(p.unallocatedAmount).toBe("0");expect(p.payouts).toHaveLength(10);
});
test("divides the final bucket only among actual winners and preserves missing tier allocations",()=>{
  expect(buildRewardSettlementPreview(fixture(5)).payouts.map(p=>p.amount)).toEqual(["40","25","15","10","10"]);
  const one=buildRewardSettlementPreview(fixture(1));expect(one.distributedAmount).toBe("40");expect(one.unallocatedAmount).toBe("60");
});
test("eligibility filtering precedes continuous ranking and cannot pay unregistered or zero-score wallets",()=>{
  const f=fixture(5);f.period.eligibility={minimumPoints:"2",minimumApprovedQuests:1,verification:"manual"};f.participants[0].manual=false;f.participants[1].userTypeId=null;f.participants[4].points="0";const p=buildRewardSettlementPreview(seal(f));expect(p.ranking.map(p=>p.points)).toEqual(["3","2"]);expect(p.ranking.map(p=>p.rank)).toEqual([1,2]);expect(p.payouts.map(p=>p.amount)).toEqual(["40","25"]);expect(p.unallocatedAmount).toBe("35");
});
test("new public periods preserve all wallet ranks while eligibility controls payouts",()=>{
 const f=fixture(3);f.coverage.rankAllWallets=true;f.period.eligibility.verification="manual";seal(f);f.participants[0].manual=false;
 const preview=buildRewardSettlementPreview(f);expect(preview.ranking.map(p=>p.rank)).toEqual([1,2,3]);expect(preview.ranking[0].eligible).toBe(false);expect(preview.payouts.map(p=>p.rank)).toEqual([2,3]);
 const tx=ccc.Transaction.from({witnesses:[finalLeaderboardWitness(preview)]}),digest=ccc.hashCkb(ccc.bytesFrom(registryCanonical(preview),"utf8"));expect(readFinalLeaderboardEvidence(tx,digest)).toEqual(JSON.parse(registryCanonical(preview)));
 expect(()=>readFinalLeaderboardEvidence(tx,h(99))).toThrow(/commitment/);tx.witnesses.push(tx.witnesses[0]);expect(()=>readFinalLeaderboardEvidence(tx,digest)).toThrow(/Ambiguous/);
});
test("breaks equal Points ties by full lock hash ascending, independent of input order",()=>{
  const f=fixture(4);f.participants.forEach(p=>p.points="7");f.participants.reverse();const p=buildRewardSettlementPreview(f);expect(p.ranking.map(p=>p.lockHash)).toEqual(f.participants.map(p=>p.lockHash).sort());
});
test("preserves precision above JS safe integers and aggregate score above Uint128",()=>{
  const f=fixture(1),unit=1n<<90n;f.period.totalAmount=(100n*unit).toString();f.participants[0].points=(1n<<140n).toString();const p=buildRewardSettlementPreview(seal(f));expect(p.distributedAmount).toBe((40n*unit).toString());expect(p.unallocatedAmount).toBe((60n*unit).toString());expect(p.ranking[0].points).toBe((1n<<140n).toString());
});
test("zero eligible is a genuine zero-payout preview with no arbitrary wallet fallback",()=>{
  for(const count of [0,2]){const f=fixture(count);f.participants.forEach(p=>p.points="0");const p=buildRewardSettlementPreview(f);expect(p.ranking).toEqual([]);expect(p.payouts).toEqual([]);expect(p.distributedAmount).toBe("0");expect(p.unallocatedAmount).toBe("100");}
});
test("binds mutable config digest but retains the stable codec period identity",()=>{
  const f=fixture(),key=f.periodKey,digest=f.configDigest;f.period.name="Renamed period";expect(rewardSettlementPeriodKey(f.protocolHash,f.registryTypeHash,f.period.id)).toBe(key);expect(rewardSettlementConfigDigest(f.period)).not.toBe(digest);expect(()=>buildRewardSettlementPreview(f)).toThrow(/digest/);expect(buildRewardSettlementPreview(seal(f)).periodKey).toBe(key);f.period.id="other";seal(f);expect(()=>buildRewardSettlementPreview(f)).toThrow(/identity/);
});
test("requires complete history, confirmation depth, closed period and unique exact wallet identities",()=>{
  for(const change of [(f:RewardSettlementSnapshot)=>{f.coverage.historyComplete=false as true;},(f:RewardSettlementSnapshot)=>{f.anchor.number="19";},(f:RewardSettlementSnapshot)=>{f.anchor.timestampMs=f.period.endAtMs-1;},(f:RewardSettlementSnapshot)=>{f.participants.push(f.participants[0]);},(f:RewardSettlementSnapshot)=>{f.participants[0].lockHash=h(999);}]){const f=fixture();change(f);expect(()=>buildRewardSettlementPreview(f)).toThrow();}
});
test.each(["telegram","manual","any"] as const)("evaluates %s verification from actual snapshot booleans",rule=>{
  const f=fixture(2);f.period.eligibility.verification=rule;f.participants[0].manual=false;f.participants[0].telegram=true;f.participants[1].manual=true;f.participants[1].telegram=false;const p=buildRewardSettlementPreview(seal(f));expect(p.ranking.length).toBe(rule==="any"?2:1);expect(p.ranking[0].points).toBe(rule==="manual"?"1":"2");
});
