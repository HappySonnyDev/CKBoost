import {ccc} from "@ckb-ccc/connector-react";
import {AchievementDataVec, ConnectedTypeID} from "ssri-ckboost/types";
import {newAdminRewardPeriodDraft,parseRewardAmount,formatRewardAmount,periodStatus,readAdminAchievements,readAdminAchievementUsers,readAdminRewardsAssets,validateActivityBonus,validateAdminRewardPeriod} from "../admin-rewards-model";
import config from "@/config/qa/ckboost-testnet-admin-v4.json";
import {QA_UDT_TYPE_SCRIPT,QA_UDT_TOKEN_TYPE_HASH} from "../qa-udt-setup";
import {rewardsFixture} from "@/test/fixtures/admin-rewards";
import {userHash as h} from "./admin-users-fixtures";
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
let mockRuntime:typeof config|null=null;
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime}));
const publicScript=ccc.Script.from({...QA_UDT_TYPE_SCRIPT,args:h("b")});
jest.mock("@/lib/services/udt-registry",()=>({udtRegistry:{getTokenByScriptHash:(id:string)=>
  id===publicScript.hash()?{network:"testnet",symbol:"STANDARD",decimals:8}:undefined}}));

describe("Leaderboard reward assets",()=>{
  function fixture(){
    const {scope}=rewardsFixture();
    mockRuntime=config;
    scope.protocolCell.cellOutput.type=ccc.Script.from(config.protocol.typeScript as ccc.ScriptLike);
    scope.protocolHash=scope.protocolCell.cellOutput.type.hash();
    const codes=scope.protocol.protocol_config.script_code_hashes;
    codes.accepted_udt_type_scripts=[publicScript,ccc.Script.from(QA_UDT_TYPE_SCRIPT),ccc.Script.from(QA_UDT_TYPE_SCRIPT)];
    return {scope,codes};
  }
  afterEach(()=>{mockRuntime=null;});
  it("lists the accepted QA token once alongside existing assets and allocates whole units",async()=>{
    const {scope}=fixture();
    const assets=await readAdminRewardsAssets(scope);
    expect(assets.map(asset=>asset.symbol)).toEqual(["CKB","Points","STANDARD","QAUDT"]);
    expect(assets[3]).toEqual({id:QA_UDT_TOKEN_TYPE_HASH,kind:"udt",symbol:"QAUDT",decimals:0,typeScript:QA_UDT_TYPE_SCRIPT});
    const draft={...newAdminRewardPeriodDraft(),name:"QA",start:"2026-12-15T09:30",end:"2026-12-15T09:45",timeZone:"Asia/Shanghai",assetId:QA_UDT_TOKEN_TYPE_HASH,totalAmount:"20"};
    expect((await validateAdminRewardPeriod(draft,assets,"qa")).period?.totalAmount).toBe("20");
    expect((await validateAdminRewardPeriod({...draft,totalAmount:"20.5"},assets,"qa")).errors.totalAmount).toBeTruthy();
  });
  it.each(["disabled","network","mainnet","profile","runtime protocol","scope protocol","unlisted","other args","other hash type"])("excludes QAUDT for %s",async mode=>{
    const {scope,codes}=fixture();
    if(mode==="disabled")mockRuntime=null;
    if(mode==="network")mockRuntime={...config,network:"mainnet"};
    if(mode==="mainnet")scope.network="mainnet";
    if(mode==="profile")mockRuntime={...config,profileHash:h("e")};
    if(mode==="runtime protocol")mockRuntime={...config,protocol:{...config.protocol,typeHash:h("e")}};
    if(mode==="scope protocol"){
      scope.protocolCell.cellOutput.type!.args=h("e");
      scope.protocolHash=scope.protocolCell.cellOutput.type!.hash();
    }
    if(mode==="unlisted")codes.accepted_udt_type_scripts=[];
    if(mode==="other args")codes.accepted_udt_type_scripts=[ccc.Script.from({...QA_UDT_TYPE_SCRIPT,args:h("e")})];
    if(mode==="other hash type")codes.accepted_udt_type_scripts=[ccc.Script.from({...QA_UDT_TYPE_SCRIPT,hashType:"data2"})];
    const assets=await readAdminRewardsAssets(scope);
    expect(assets.some(asset=>asset.symbol==="QAUDT")).toBe(false);
    if(mode==="disabled")expect(assets.map(asset=>asset.symbol)).toEqual(["CKB","Points","STANDARD"]);
  });
});
describe("Rewards exact protocol records and amounts",()=>{
 it("does not scan or invent a definition when the registered vector is empty",async()=>{const f=rewardsFixture();f.scope.protocol.protocol_config.achievement_type_hashes=[];f.client.findCellsPaged=jest.fn();expect(await readAdminAchievements(f.scope)).toEqual([]);expect(f.client.findCellsPaged).not.toHaveBeenCalled();});
 it("requires a current Admin and canonical registered full type rather than shared bytecode",async()=>{const f=rewardsFixture();const foreign=ccc.Cell.from({...f.cell,outPoint:{txHash:h("e"),index:0},cellOutput:{...f.cell.cellOutput,type:{...f.type,args:ccc.hexFrom(ConnectedTypeID.encode({type_id:h("c"),connected_key:h("e")}))}}});f.client.findCellsPaged=jest.fn().mockResolvedValue({cells:[foreign,f.cell],lastCursor:"done"});const result=await readAdminAchievements(f.scope);expect(result).toHaveLength(1);expect(result[0].claims[0].receiverTypeHash).toBe(f.record.receiver_user_type_hash);expect(result[0].claims[0].grantedAt).toBe(Number(f.record.granted_at));f.scope.protocol.protocol_config.admin_lock_hash_vec=[];await expect(readAdminAchievements(f.scope)).rejects.toThrow(/current platform administrator/);});
 it("rejects missing, duplicate live, and ambiguous title definitions rather than report zero claims",async()=>{const f=rewardsFixture();f.client.findCellsPaged=jest.fn().mockResolvedValue({cells:[],lastCursor:"done"});await expect(readAdminAchievements(f.scope)).rejects.toThrow(/unavailable/);jest.mocked(f.client.findCellsPaged).mockResolvedValue({cells:[f.cell,ccc.Cell.from({...f.cell,outPoint:{txHash:h("e"),index:0}})],lastCursor:"done"});await expect(readAdminAchievements(f.scope)).rejects.toThrow(/Multiple live/);jest.mocked(f.client.findCellsPaged).mockResolvedValue({cells:[ccc.Cell.from({...f.cell,outputData:ccc.hexFrom(AchievementDataVec.encode([...f.after,...f.after]))})],lastCursor:"done"});await expect(readAdminAchievements(f.scope)).rejects.toThrow(/distinct/);});
 it("maps a receiver only through its full current-protocol User type",async()=>{const f=rewardsFixture(),user=f.userCell(),foreign=f.userCell(h("e"),f.targetLock,h("e"));f.client.findCellsPaged=jest.fn().mockResolvedValue({cells:[foreign,user],lastCursor:"done"});const users=await readAdminAchievementUsers(f.scope,[f.achievement]);expect([...users.keys()]).toEqual([user.cellOutput.type!.hash()]);expect(users.get(user.cellOutput.type!.hash())?.address).toBe(f.targetAddress.toString());});
 it("keeps Uint128 amounts exact beyond Number precision and rejects exponent, negative, overflow and dust",async()=>{expect(parseRewardAmount("9007199254740993.12345678",8)).toBe(900719925474099312345678n);expect(formatRewardAmount(900719925474099312345678n,8)).toBe("9007199254740993.12345678");for(const value of ["1e3","-1","0.000000001",(1n<<128n).toString()])expect(()=>parseRewardAmount(value,8)).toThrow();expect(()=>parseRewardAmount("0",0)).toThrow();expect(parseRewardAmount("0",0,true)).toBe(0n);});
 it("validates an actual schedule, exact shares and integer-base-unit allocation without persistence",async()=>{const draft={...newAdminRewardPeriodDraft(),name:"QA period",start:"2026-11-25T12:00",end:"2026-11-26T12:00",timeZone:"UTC",totalAmount:"9007199254741000"};const assets=[{id:"ckb",kind:"ckb" as const,symbol:"CKB",decimals:8}];const value=await validateAdminRewardPeriod(draft,assets,"period-qa");expect(value.errors).toEqual({});expect(value.period?.totalAmount).toBe("900719925474100000000000");expect(value.period?.tiers[3]).toEqual({fromRank:4,toRank:10,shareBps:2000});expect((await validateAdminRewardPeriod({...draft,shares:["40","25","15","19"]},assets,"qa")).errors.shares).toMatch(/100%/);expect((await validateAdminRewardPeriod({...draft,assetId:"unknown"},assets,"qa")).errors.assetId).toBeTruthy();const points=[{id:"ckb",kind:"points" as const,symbol:"Points",decimals:0}];expect((await validateAdminRewardPeriod({...draft,totalAmount:"1"},points,"qa")).errors.share0).toMatch(/fractional/);});
 it("rejects DST gaps, invalid verification, reversed windows and overflowing eligibility",async()=>{const draft={...newAdminRewardPeriodDraft(),name:"QA",start:"2026-03-08T02:30",end:"2026-03-09T02:30",timeZone:"America/New_York",totalAmount:"100",minimumApprovedQuests:"4294967296"};const result=await validateAdminRewardPeriod(draft,[{id:"ckb",kind:"ckb",symbol:"CKB",decimals:8}],"qa");expect(result.errors.start).toBeTruthy();expect(result.errors.minimumApprovedQuests).toBeTruthy();expect(periodStatus({startAtMs:10,endAtMs:20},9)).toBe("upcoming");expect(periodStatus({startAtMs:10,endAtMs:20},10)).toBe("active");expect(periodStatus({startAtMs:10,endAtMs:20},20)).toBe("completed");});
 it("converts bonus day intervals to Uint64 seconds without rounding",()=>{expect(validateActivityBonus("7","9007199254740993")).toEqual({seconds:604800n,points:9007199254740993n});for(const days of ["0","1.5",((1n<<64n)/86400n+1n).toString()])expect(()=>validateActivityBonus(days,"1")).toThrow();expect(()=>validateActivityBonus("1","0")).toThrow();});
 it("accepts the disabled zero pair while rejecting either mixed zero configuration",()=>{
  expect(validateActivityBonus("0","0")).toEqual({seconds:0n,points:0n});
  expect(()=>validateActivityBonus("0","1")).toThrow(/both values to 0|positive days and points/);
  expect(()=>validateActivityBonus("1","0")).toThrow(/both values to 0|positive days and points/);
 });
 it("retains the exact Uint64 interval and Uint128 Points boundaries when bonuses are enabled",()=>{
  const days=((1n<<64n)-1n)/86400n,points=(1n<<128n)-1n;
  expect(validateActivityBonus(days.toString(),points.toString())).toEqual({seconds:days*86400n,points});
  expect(()=>validateActivityBonus((days+1n).toString(),"1")).toThrow(/supported interval/);
  expect(()=>validateActivityBonus("1",(points+1n).toString())).toThrow();
 });
});
