import {ccc} from "@ckb-ccc/connector-react";
import {ConnectedTypeID} from "ssri-ckboost/types";
import {buildLeaderboardRows,createPointsCheckpoint,leaderboardEligibility,orderedRewardPeriods,readLeaderboardEvidence,type LeaderboardEvidence,type LeaderboardRow,type PublicContributor} from "../public-leaderboard-model";
import {getIsolatedRuntime} from "@/lib/ckb/isolated-runtime.mjs";
import {readProfilePages,type ProfileReadScope} from "../profile-model";
import {REWARD_QA_PROFILE,REWARD_QA_PROTOCOL} from "../reward-qa-scope";
import type {AdminRewardPeriod} from "../admin-rewards-model";
import {buildRewardSettlementPreview,rewardSettlementConfigDigest,rewardSettlementPeriodKey} from "../reward-settlement-model";
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:jest.fn()}));
jest.mock("../leaderboard-claims",()=>({getLeaderboardClaimPin:()=>null}));
jest.mock("../profile-model",()=>({readProfilePages:jest.fn(async()=>[])}));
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

function standing():LeaderboardRow {
  return {...person("a"),userTypeHash:h("b"),points:9007199254740993n,rank:1,campaignsJoined:1,questWins:2};
}
const reward:AdminRewardPeriod = {
  ...period, asset:{id:"ckb",kind:"ckb",symbol:"CKB",decimals:8},
  tiers:[{fromRank:1,toRank:1,shareBps:4000},{fromRank:2,toRank:2,shareBps:2500},
    {fromRank:3,toRank:3,shareBps:1500},{fromRank:4,toRank:10,shareBps:2000}],
  eligibility:{minimumPoints:"9007199254740993",minimumApprovedQuests:2,verification:"none"},
};

it.each(["none","any","manual","telegram"] as const)("matches settlement verification for %s", verification => {
  const config = {...reward,eligibility:{...reward.eligibility,verification}};
  for (const telegram of [true,false]) for (const manual of [true,false]) {
    const row = {...standing(),telegram};
    const result = leaderboardEligibility({row,period:config,manual,concluded:false});
    const preview = buildRewardSettlementPreview({
      schema:"ckboost-reward-settlement-snapshot/v1",protocolHash:h("1"),registryTypeHash:h("2"),period:config,
      periodKey:rewardSettlementPeriodKey(h("1"),h("2"),config.id),configDigest:rewardSettlementConfigDigest(config),
      anchor:{number:"10",tipNumber:"16",confirmationTarget:6,timestampMs:250,hash:h("3")},
      participants:[{lockHash:row.lockHash,lockScript:row.lock,userTypeId:row.userTypeId,userTypeHash:row.userTypeHash!,
        telegram,manual,points:row.points.toString(),approvedQuests:row.questWins}],
      coverage:{historyComplete:true,eligibility:"current-records-at-confirmed-anchor",historicalApprovalTimeProven:false,
        rankAllWallets:true,transactionsScanned:1,mintTransactions:1,excludedSettlementTransactions:0,userCells:1,campaignCells:1,limitations:[]},
    });
    const expected = preview.ranking[0].eligible;
    expect(result).toEqual({eligible:expected,points:true,quests:true,verified:expected});
    const snapshot = {...preview.ranking[0],periodId:config.id};
    // Neither present-day attestations nor a different current profile can rewrite the published tests.
    const changed = {...row,telegram:!telegram,points:0n,userTypeId:null,questWins:0,snapshot};
    expect(leaderboardEligibility({row:changed,period:config,manual:!manual,concluded:true})).toEqual(result);
  }
});

it("requires a complete User identity, positive mint and precise inclusive thresholds", () => {
  const passes = (row:LeaderboardRow,config = reward) => leaderboardEligibility({row,period:config,manual:false,concluded:false});
  const row = standing();
  expect(passes({...row,eligible:false})).toEqual({eligible:true,points:true,quests:true,verified:true});
  expect(passes({...row,userTypeId:null}).eligible).toBe(false);
  expect(passes({...row,userTypeHash:undefined}).eligible).toBe(false);
  expect(passes({...row,points:row.points-1n})).toMatchObject({points:false,eligible:false});
  expect(passes({...row,questWins:1})).toMatchObject({quests:false,eligible:false});
  expect(passes({...row,points:0n},{...reward,eligibility:{...reward.eligibility,minimumPoints:"0"}}))
    .toMatchObject({points:false,eligible:false});
});

it("leaves absent rows and missing settlement breakdowns unknown while respecting explicit frozen eligibility", () => {
  const unknown = {eligible:null,points:null,quests:null,verified:null};
  for (const concluded of [true,false]) {
    expect(leaderboardEligibility({row:null,period,manual:true,concluded})).toEqual(unknown);
  }
  for (const eligible of [true,false,undefined]) {
    const row = {...standing(),eligible};
    expect(leaderboardEligibility({row,period,manual:true,concluded:true})).toEqual({...unknown,eligible:eligible ?? null});
  }
  const row = standing();
  const snapshot = {periodId:period.id,rank:1,eligible:false,lockHash:row.lockHash,lockScript:row.lock,points:"1",
    userTypeId:row.userTypeId,userTypeHash:row.userTypeHash!,approvedQuests:2,telegram:true,manual:true};
  const check = (value:typeof snapshot) => leaderboardEligibility({row:{...row,snapshot:value},period,manual:true,concluded:true});
  expect(check(snapshot)).toEqual({eligible:false,points:true,quests:true,verified:true});
  expect(check({...snapshot,lockHash:h("9")})).toEqual(unknown);
  expect(check({...snapshot,periodId:"another"})).toEqual(unknown);
});

it.each(["timestamp","submission","quest"])("ambiguous %s evidence cannot establish approved-quest eligibility",async mode=>{
  const a = standing(), campaign = h("2");
  a.submissions = [{campaign,quest:1n,at:100}];
  if (mode === "timestamp") a.submissions.push({campaign,quest:2n,at:null});
  if (mode === "submission") a.submissions.push({campaign,quest:1n,at:50});
  const evidence:LeaderboardEvidence = {
    mints:[{lockHash:a.lockHash,lock:a.lock,amount:1n,at:100,transactionHash:h("4")}],
    people:new Map([[a.lockHash,a]]),accepted:new Set([`${campaign}:1:${a.userTypeId}`]),
    ambiguousQuests:new Set(mode === "quest" ? [`${campaign}:1`] : []),anchor:1n,at:200,
  };
  const [row] = await buildLeaderboardRows(evidence,{} as ccc.Client,period);
  expect(row.questWins).toBe(1);
  const config = {...period,eligibility:{...period.eligibility,minimumApprovedQuests:1}};
  expect(leaderboardEligibility({row,period:config,manual:false,concluded:false})).toEqual({eligible:null,points:true,quests:null,verified:true});
});

describe("canonical Points history",()=>{
  function history() {
    jest.mocked(readProfilePages).mockClear();
    const runtime={network:"testnet",profileHash:REWARD_QA_PROFILE,protocol:{typeHash:REWARD_QA_PROTOCOL}};
    jest.mocked(getIsolatedRuntime).mockReturnValue(runtime as ReturnType<typeof getIsolatedRuntime>);
    const lock=person("f").lock,points=ccc.Script.from({codeHash:h("3"),hashType:"type",args:REWARD_QA_PROTOCOL});
    const tip={number:10n,timestamp:1000n,hash:h("f")};
    const funding=["a","b","c","d","e"].map(h),ids=["1","2","3","4","5","6"].map(h);
    const input=(txHash:ccc.Hex,index=0n)=>({previousOutput:{txHash,index}});
    // A wide input set, two outputs of the same funding transaction and a transfer of an indexed mint.
    const inputs=[funding.map(id=>input(id)),[input(funding[0],1n)],[],[],[],[input(ids[0])]];
    const heights=[3n,3n,4n,5n,6n,7n];
    const transactions=ids.map((txHash,i)=>({txHash,blockNumber:heights[i]}));
    const completed:ccc.Hex[]=[];
    let active=0,peak=0,indexed=0,indexPeak=0;
    async function wait(id?:ccc.Hex){
      active++;peak=Math.max(peak,active);
      if(id&&ids.includes(id))indexPeak=Math.max(indexPeak,++indexed);
      // Resolve the first indexed transaction after its peers without using real timers.
      await Promise.resolve();
      if(id===ids[0])await Promise.resolve();
      if(id&&ids.includes(id))indexed--;
      if(id)completed.push(id);
      active--;
    }
    const client={
      addressPrefix:"ckt",getTipHeader:async()=>tip,
      findTransactionsPaged:jest.fn(async()=>({transactions,lastCursor:""})),
      getTransactionNoCache:jest.fn(async (id:ccc.Hex)=>{
        await wait(id);
        const i=ids.indexOf(id),blockNumber=i<0?1n:heights[i];
        const minted=ccc.hexFrom(ccc.numLeToBytes(i===5?1n:BigInt(i+1),16));
        return {blockNumber,blockHash:h(String(blockNumber)),status:"committed",transaction:{
          hash:()=>id,inputs:inputs[i]??[],outputs:i<0?[{lock},{lock}]:[{lock,type:points}],outputsData:i<0?["0x","0x"]:[minted],
        }};
      }),
      getHeaderByNumberNoCache:jest.fn(async(number:bigint)=>{
        await wait();return number===tip.number?tip:{number,hash:h(String(number)),timestamp:number*10n};
      }),
    };
    const scope={network:"testnet",protocolHash:REWARD_QA_PROTOCOL,protocolCell:{cellOutput:{type:{hash:()=>REWARD_QA_PROTOCOL}}},
      client,protocol:{campaigns_approved:[],protocol_config:{script_code_hashes:{
        ckb_boost_points_udt_type_code_hash:points.codeHash,ckb_boost_user_type_code_hash:h("4"),ckb_boost_campaign_type_code_hash:h("5"),
      }}}} as unknown as ProfileReadScope;
    return {scope,runtime,client,ids,funding,transactions,completed,tip,peak:()=>peak,indexPeak:()=>indexPeak};
  }

  it("limits both proof stages to four, preserving order, cache reuse, transfers and the original anchor",async()=>{
    const s=history(),e=await readLeaderboardEvidence(s.scope);
    expect(s.peak()).toBe(4);
    expect(s.indexPeak()).toBe(4);
    expect(s.completed[0]).not.toBe(s.ids[0]);
    expect(e.mints.map(m=>m.transactionHash)).toEqual(s.ids.slice(0,5));
    expect(e.mints.map(m=>m.amount)).toEqual([1n,2n,3n,4n,5n]);
    expect(e.mints.map(m=>m.at)).toEqual([30,30,40,50,60]);
    expect(s.completed.sort()).toEqual([...s.ids,...s.funding].sort());
    expect(s.client.getHeaderByNumberNoCache.mock.calls.map(([height])=>Number(height)).sort((a,b)=>a-b)).toEqual([1,3,4,5,6,7,10]);
    expect(e.anchor).toBe(s.tip.number);expect(e.at).toBe(1000);
  });

  it("reuses a verified prefix, checks its block and verifies only the new transaction",async()=>{
    const s=history();
    const last=s.transactions.pop()!;
    const checkpoint=await createPointsCheckpoint(s.scope);
    expect(checkpoint.count).toBe(5);
    expect(checkpoint.mints).toHaveLength(5);
    s.client.getTransactionNoCache.mockClear();
    s.client.getHeaderByNumberNoCache.mockClear();
    last.blockNumber=11n;
    s.transactions.push(last);
    const read=s.client.getTransactionNoCache.getMockImplementation()!;
    s.client.getTransactionNoCache.mockImplementation(async id=>{
      const tx=await read(id);
      return id===last.txHash ? {...tx,blockNumber:11n,blockHash:h("e")} : tx;
    });
    const tip={number:11n,timestamp:1100n,hash:h("e")};
    s.client.getTipHeader=async()=>tip;
    const previous=s.client.getHeaderByNumberNoCache.getMockImplementation()!;
    s.client.getHeaderByNumberNoCache.mockImplementation(async n=>n===tip.number?tip:previous(n));
    const result=await readLeaderboardEvidence(s.scope,undefined,checkpoint);
    expect(result.mints.map(m=>m.amount)).toEqual([1n,2n,3n,4n,5n]);
    expect(result.mints[0].lock?.hash()).toBe(result.mints[0].lockHash);
    expect(result.anchor).toBe(tip.number);
    expect(s.client.getHeaderByNumberNoCache).toHaveBeenCalledWith(s.tip.number);
    expect(s.client.getTransactionNoCache.mock.calls.map(([id])=>id)).toEqual([last.txHash,s.ids[0]]);
  });

  it.each(["block","prefix","recipient","scope"])("falls back to the full proof on a changed %s",async cause=>{
    const s=history();
    const checkpoint=await createPointsCheckpoint(s.scope);
    s.client.getTransactionNoCache.mockClear();
    if(cause==="block")checkpoint.block=h("b");
    if(cause==="prefix")checkpoint.digest=h("b");
    if(cause==="recipient")checkpoint.mints[0].recipient=h("b");
    if(cause==="scope")checkpoint.points=h("b");
    const result=await readLeaderboardEvidence(s.scope,undefined,checkpoint);
    expect(result.mints.map(m=>m.amount)).toEqual([1n,2n,3n,4n,5n]);
    expect(s.client.getTransactionNoCache).toHaveBeenCalledTimes(s.ids.length+s.funding.length);
  });

  it.each(["profile","protocol","network","prefix","outside QA"])("keeps indexed reads serial for another %s",async other=>{
    const s=history();
    if(other==="profile")s.runtime.profileHash=h("7");
    if(other==="protocol")s.runtime.protocol.typeHash=h("8");
    if(other==="network")s.scope.network="mainnet";
    if(other==="prefix")s.client.addressPrefix="ckb";
    if(other==="outside QA")jest.mocked(getIsolatedRuntime).mockReturnValue(null);
    const e=await readLeaderboardEvidence(s.scope);
    expect(s.indexPeak()).toBe(1);
    expect(e.mints.map(m=>m.transactionHash)).toEqual(s.ids.slice(0,5));
  });

  it("discards a failed proof before the next wave and never returns partial rankings",async()=>{
    const s=history();
    s.client.getHeaderByNumberNoCache.mockResolvedValueOnce({number:3n,hash:h("0"),timestamp:30n});
    await expect(readLeaderboardEvidence(s.scope)).rejects.toThrow("canonical Points transaction");
    expect(s.client.getTransactionNoCache).toHaveBeenCalledTimes(4);
    expect(readProfilePages).not.toHaveBeenCalled();
  });

  it("uses a single campaign scan and rejects missing or ambiguous approved identities",async()=>{
    const {scope}=history();
    const id=h("a");
    const codeHash=h("5");
    scope.protocol.campaigns_approved=[id] as typeof scope.protocol.campaigns_approved;
    const campaign=(connected_key:ccc.Hex)=>({cellOutput:{type:ccc.Script.from({
      codeHash,hashType:"type",args:ccc.hexFrom(ConnectedTypeID.encode({type_id:id,connected_key})),
    })}} as ccc.Cell);
    const read=jest.mocked(readProfilePages);
    read.mockResolvedValueOnce([]).mockResolvedValueOnce([campaign(h("b"))]);
    await expect(readLeaderboardEvidence(scope)).rejects.toThrow("approved campaign is unavailable");
    expect(read).toHaveBeenCalledTimes(2);
    expect(read.mock.calls[1][1]).toMatchObject({script:{codeHash},scriptSearchMode:"prefix"});
    read.mockResolvedValueOnce([]).mockResolvedValueOnce([campaign(scope.protocolHash),campaign(scope.protocolHash)]);
    await expect(readLeaderboardEvidence(scope)).rejects.toThrow("approved campaign is unavailable");
  });

  it("does not start any additional proofs when aborted in a batch",async()=>{
    const s=history(),abort=new AbortController(),get=s.client.getTransactionNoCache.getMockImplementation()!;
    s.client.getTransactionNoCache.mockImplementationOnce(async id=>{const tx=await get(id);abort.abort();return tx;});
    await expect(readLeaderboardEvidence(s.scope,abort.signal)).rejects.toMatchObject({name:"AbortError"});
    expect(s.client.getTransactionNoCache).toHaveBeenCalledTimes(4);
    expect(readProfilePages).not.toHaveBeenCalled();
  });

  it("retains complete pagination, height consistency and final reorg checks",async()=>{
    const s=history();
    s.client.findTransactionsPaged.mockResolvedValueOnce({transactions:Array(100).fill(s.transactions[0]),lastCursor:"page2"});
    const get=s.client.getHeaderByNumberNoCache.getMockImplementation()!;
    s.client.getHeaderByNumberNoCache.mockImplementation(async height=>height===s.tip.number?{...s.tip,hash:h("0")}:get(height));
    await expect(readLeaderboardEvidence(s.scope)).rejects.toThrow("chain reorganized");
    expect(s.client.findTransactionsPaged).toHaveBeenLastCalledWith(expect.objectContaining({filter:{blockRange:[0,11n]}}),"asc",100,"page2");
    expect(s.completed.sort()).toEqual([...s.ids,...s.funding].sort());
    s.transactions[0].blockNumber=4n;
    await expect(readLeaderboardEvidence(s.scope)).rejects.toThrow("Points index height differs");
  });
});
