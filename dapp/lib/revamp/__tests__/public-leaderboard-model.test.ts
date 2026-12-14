import {ccc} from "@ckb-ccc/connector-react";
import {buildLeaderboardRows,orderedRewardPeriods,type LeaderboardEvidence,type PublicContributor} from "../public-leaderboard-model";
import type {AdminRewardPeriod} from "../admin-rewards-model";
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
const h=(s:string)=>`0x${s.repeat(64)}` as ccc.Hex;
function person(s:string):PublicContributor{const lock=ccc.Script.from({codeHash:h("1"),hashType:"type",args:`0x${s}`});return {lockHash:lock.hash(),lock,address:`ckt1-${s}`,name:null,userTypeId:h(s),telegram:false,submissions:[]};}
const period:AdminRewardPeriod={id:"month",name:"December",startAtMs:100,endAtMs:200,timeZone:"UTC",asset:{id:"points",kind:"points",symbol:"Points",decimals:0},totalAmount:"1000",tiers:[{fromRank:1,toRank:1,shareBps:10000}],eligibility:{minimumPoints:"1",minimumApprovedQuests:0,verification:"none"}};
it("uses a half-open reward window, exact bigint scores and the complete hash tie-breaker",async()=>{
 const a=person("a"),b=person("b"),e:LeaderboardEvidence={mints:[{lockHash:a.lockHash,lock:a.lock,amount:9007199254740993n,at:100,transactionHash:h("3")},{lockHash:b.lockHash,lock:b.lock,amount:9007199254740993n,at:199,transactionHash:h("4")},{lockHash:a.lockHash,lock:a.lock,amount:5n,at:200,transactionHash:h("5")}],people:new Map([[a.lockHash,a],[b.lockHash,b]]),accepted:new Set(),anchor:1n,at:200};
 const rows=await buildLeaderboardRows(e,{} as ccc.Client,period);expect(rows.map(r=>r.lockHash)).toEqual([a.lockHash,b.lockHash].sort());expect(rows.map(r=>r.points)).toEqual([9007199254740993n,9007199254740993n]);expect((await buildLeaderboardRows(e,{} as ccc.Client,null)).find(r=>r.lockHash===a.lockHash)?.points).toBe(9007199254740998n);
});
it("counts campaigns once and approved quest identities once in the selected timeframe",async()=>{
 const a=person("a");a.submissions=[{campaign:h("2"),quest:1n,at:100},{campaign:h("2"),quest:1n,at:150},{campaign:h("2"),quest:2n,at:199},{campaign:h("3"),quest:1n,at:200}];const e:LeaderboardEvidence={mints:[{lockHash:a.lockHash,lock:a.lock,amount:1n,at:100,transactionHash:h("4")}],people:new Map([[a.lockHash,a]]),accepted:new Set([`${h("2")}:1:${a.userTypeId}`,`${h("3")}:1:${a.userTypeId}`]),anchor:1n,at:200};expect((await buildLeaderboardRows(e,{} as ccc.Client,period))[0]).toMatchObject({rank:1,campaignsJoined:1,questWins:1});
});
it("orders ongoing periods first and concluded periods newest to oldest without mutating their configuration",()=>{const old={...period,id:"old",startAtMs:0,endAtMs:50},active={...period,id:"active",startAtMs:100,endAtMs:300},recent={...period,id:"recent",startAtMs:50,endAtMs:100};const list=[old,recent,active];expect(orderedRewardPeriods(list,200).map(p=>p.id)).toEqual(["active","recent","old"]);expect(list[0]).toBe(old);});
