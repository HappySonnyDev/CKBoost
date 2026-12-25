import {ccc} from "@ckb-ccc/connector-react";
import {ProtocolData} from "ssri-ckboost/types";
import {makeProfileReadScope} from "../profile-model";
import {readProfileWinnerBonuses} from "../profile-winner-bonuses";
import {readPublishedPool, verifiedClaimRoute} from "../campaign-results";
import {workflowOperatorLock} from "../reward-workflow-code";
import {loadWorkflowWinnerUser} from "../reward-workflow-conclusion";
import {readWorkflowRewardAuthority} from "../reward-workflow-funding";
import {describeWorkflowClaim, readLatestWorkflowClaimReceipt, type WorkflowClaimReceipt} from "../reward-workflow-claims";
import {describeWorkflowQaudtClaim, workflowQaudtAction, type WorkflowQaudtReceipt} from "../reward-workflow-qaudt";
import {readWorkflowQaudtResultsReceipt} from "../reward-workflow-qaudt-results";
import {CKB, h, rewardQaFixture} from "./reward-qa.fixture";

let mockRuntime: ReturnType<typeof rewardQaFixture>["runtime"];
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime}));
jest.mock("@/lib/ckb/protocol-cells",()=>({fetchProtocolCell:jest.fn()}));
jest.mock("@/lib/ckb/campaign-cells",()=>({fetchCampaignByTypeId:jest.fn()}));
jest.mock("../campaign-results",()=>({readPublishedPool:jest.fn(),verifiedClaimRoute:jest.fn()}));
jest.mock("../reward-workflow-conclusion",()=>({loadWorkflowWinnerUser:jest.fn()}));
jest.mock("../reward-workflow-funding",()=>({readWorkflowRewardAuthority:jest.fn()}));
jest.mock("../reward-workflow-claims",()=>({readLatestWorkflowClaimReceipt:jest.fn(),describeWorkflowClaim:jest.fn()}));
jest.mock("../reward-workflow-qaudt",()=>({workflowQaudtAction:{read:jest.fn()},describeWorkflowQaudtClaim:jest.fn()}));
jest.mock("../reward-workflow-qaudt-results",()=>({readWorkflowQaudtResultsReceipt:jest.fn()}));

const original=process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
const ids=[h(11),h(12),h(13),h(14)],user=h(321);
const unavailable={bonuses:[],incomplete:true};
beforeEach(()=>{
  jest.resetAllMocks();
  process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA="1";
});
afterEach(()=>{
  if(original===undefined) delete process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
  else process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA=original;
});

function fixture() {
  const f=rewardQaFixture(workflowOperatorLock());
  const {client,signer,protocolCell,campaignCell,campaignId,actor,actorHash}=f;
  mockRuntime=f.runtime;
  protocolCell.outputData=ccc.hexFrom(ProtocolData.encode({...f.snapshot.protocolData,campaigns_approved:ids}));
  const address=ccc.Address.fromScript(actor,client);
  signer.getRecommendedAddressObj=jest.fn(async()=>address);
  const scope=makeProfileReadScope({addressPrefix:"ckt"} as ccc.Client,protocolCell,address,"testnet");
  const lock=ccc.hexFrom(actor.toBytes());
  const award={user,lock,rank:1,quest:1,claimed:false,amounts:[CKB],mainnetCkb:0n};
  const state={owner:actorHash,revision:1n,concluded:true,assets:["0x" as const],quotas:[],reviewers:[],awards:[award]};
  jest.mocked(loadWorkflowWinnerUser).mockResolvedValue(f.plain);
  jest.mocked(readWorkflowRewardAuthority).mockImplementation(async(_,id)=>({
    ...f.snapshot,actor,address:address.toString(),campaignTypeId:id,campaignData:f.data,campaignCell,
  }));
  jest.mocked(readPublishedPool).mockResolvedValue({pool:f.plain,state});
  jest.mocked(verifiedClaimRoute).mockResolvedValue({asset:"native",index:0});
  const common={actorLock:lock,actorLockHash:actorHash,campaignTitle:"Saved",campaignTypeId:ids[0]};
  const native={...common,amountShannons:String(CKB)} as WorkflowClaimReceipt;
  const token={...common,operation:"claim",amountUnits:"7"} as WorkflowQaudtReceipt;
  const receiptAward={user,rank:1,quest:1,questTitle:"Saved",amountShannons:String(CKB),amountUnits:"7"};
  jest.mocked(describeWorkflowClaim).mockReturnValue([receiptAward]);
  jest.mocked(describeWorkflowQaudtClaim).mockReturnValue({address:scope.address,awards:[receiptAward]});
  const read=(campaigns=[ids[0]],current=()=>true)=>readProfileWinnerBonuses(signer,scope,user,campaigns,current);
  return {f,scope,native,token,read,state,award,unlisted:campaignId};
}

it("isolates failed campaigns, limits concurrency to two and keeps unique approved campaigns in order", async()=>{
  const {f,read,state,unlisted}=fixture();
  let running=0,peak=0;
  jest.mocked(readPublishedPool).mockImplementation(async(_client,_protocol,_campaign,id)=>{
    peak=Math.max(peak,++running);
    await Promise.resolve();
    running--;
    if(id===ids[1]) throw Error("unavailable");
    return {pool:f.plain,state};
  });
  const result=await read([ids[3],ids[1],ids[0],unlisted,ids[0],ids[2]]);
  expect(result.incomplete).toBe(true);
  expect(result.bonuses.map(r=>r.id)).toEqual([ids[3],ids[0],ids[2]]);
  for(const row of result.bonuses) expect(row).not.toHaveProperty("mainnetCkb");
  expect(peak).toBe(2);
  expect(loadWorkflowWinnerUser).toHaveBeenCalledTimes(1);
  expect(readPublishedPool).toHaveBeenCalledTimes(4);
  expect(f.prepare).not.toHaveBeenCalled();
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
});

it("keeps a saved receipt and other verified rows when one pool never responds, then retries cleanly",async()=>{
  jest.useFakeTimers();
  try {
    const {read,native,f}=fixture();
    jest.mocked(readLatestWorkflowClaimReceipt).mockImplementation(id=>id===ids[0]?native:null);
    jest.mocked(readPublishedPool).mockImplementationOnce(()=>new Promise(()=>{}));
    const pending=expect(read(ids)).resolves.toMatchObject({incomplete:true,bonuses:[
      {id:ids[0],title:"Saved",pending:true},
      {id:ids[2],pending:false},
      {id:ids[3],pending:false},
    ]});
    await jest.advanceTimersByTimeAsync(45_000);
    await pending;
    expect(f.signer.getRecommendedAddressObj).toHaveBeenCalledTimes(2);
    expect(readPublishedPool).toHaveBeenCalledTimes(3);
    const retried=await read(ids);
    expect(retried.incomplete).toBe(false);
    expect(retried.bonuses.map(row=>row.id)).toEqual(ids);
  } finally { jest.useRealTimers(); }
});

it("checks receipts outside a blocked pair and ignores pool responses after the scan deadline",async()=>{
  jest.useFakeTimers();
  try {
    const {read,native,token,f,state}=fixture();
    const saved={...native,campaignTypeId:ids[3]};
    jest.mocked(readLatestWorkflowClaimReceipt).mockImplementation(id=>id===ids[3]?saved:null);
    let finish!: ()=>void;
    const blocked=new Promise<void>(resolve=>{finish=resolve;});
    jest.mocked(readPublishedPool).mockImplementation(async()=>{
      await blocked;
      return {pool:f.plain,state};
    });
    const pending=read(ids);
    await jest.advanceTimersByTimeAsync(1_000);
    expect(readPublishedPool).toHaveBeenCalledTimes(2);
    // A real claim arrives while the RPC is stalled. A different actor's receipt must stay hidden.
    jest.mocked(workflowQaudtAction.read).mockImplementation(id=>id===ids[0]?token:
      id===ids[1]?{...token,campaignTypeId:id,actorLockHash:h(100)}:null);
    await jest.advanceTimersByTimeAsync(44_000);
    const result=await pending;
    expect(result).toMatchObject({incomplete:true,bonuses:[
      {id:ids[0],pending:true,qaudt:7n},
      {id:ids[3],pending:true,native:CKB},
    ]});
    finish();
    await jest.advanceTimersByTimeAsync(0);
    expect(readPublishedPool).toHaveBeenCalledTimes(2);
    expect(verifiedClaimRoute).not.toHaveBeenCalled();
    expect(result.bonuses.map(row=>row.id)).toEqual([ids[0],ids[3]]);
  } finally { jest.useRealTimers(); }
});

it("drops even saved rows if the final wallet check fails after a pool timeout",async()=>{
  jest.useFakeTimers();
  try {
    const {read,native,f}=fixture();
    jest.mocked(readLatestWorkflowClaimReceipt).mockImplementation(id=>id===ids[0]?native:null);
    jest.mocked(readPublishedPool).mockImplementationOnce(()=>new Promise(()=>{}));
    jest.mocked(f.signer.getRecommendedAddressObj).mockResolvedValueOnce(ccc.Address.fromScript(f.actor,f.client))
      .mockResolvedValue(ccc.Address.fromScript(f.campaignCell.cellOutput.lock,f.client));
    const pending=expect(read(ids.slice(0,2))).resolves.toEqual(unavailable);
    await jest.advanceTimersByTimeAsync(45_000);
    await pending;
    expect(f.signer.getRecommendedAddressObj).toHaveBeenCalledTimes(2);
  } finally { jest.useRealTimers(); }
});

it.each(["native","points","qaudt"])("keeps a verified %s receipt reachable after the live pool is spent",async asset=>{
  const {native,token,read,scope}=fixture();
  if(asset==="native") jest.mocked(readLatestWorkflowClaimReceipt).mockReturnValue(native);
  else jest.mocked(workflowQaudtAction.read).mockReturnValue(asset==="points"?{...token,tokenKind:"points",nativeClaimShannons:"42"}:token);
  const suffix=asset==="native"?"claims":"token-claims?asset="+asset;
  expect(await read()).toEqual({incomplete:false,bonuses:[{id:ids[0],title:"Saved",pending:true,rank:1,
    native:asset==="native"?CKB:asset==="points"?42n:0n,points:asset==="points"?7n:0n,qaudt:asset==="qaudt"?7n:0n,
    href:"/revamp/rewards/qa/"+ids[0]+"/"+suffix}]});
  expect(workflowQaudtAction.read).toHaveBeenCalledWith(ids[0],scope.lockHash);
  expect(readLatestWorkflowClaimReceipt).toHaveBeenCalledWith(ids[0],scope.lockHash);
  expect(readPublishedPool).not.toHaveBeenCalled();
});

it("prefers a receipt saved while a live read was in flight without copying its pool declaration",async()=>{
  const {read,native,award}=fixture();
  award.mainnetCkb=12n*CKB;
  jest.mocked(readLatestWorkflowClaimReceipt).mockReturnValueOnce(null).mockReturnValue(native);
  const result=await read();
  expect(result).toMatchObject({incomplete:false,bonuses:[{title:"Saved",pending:true}]});
  expect(result.bonuses[0]).not.toHaveProperty("mainnetCkb");
});

it.each(["conflict","funding","different campaign","different wallet","different user"])("blocks unsafe recovery for %s",async issue=>{
  const {token,native,read}=fixture();
  if(issue==="conflict") jest.mocked(readLatestWorkflowClaimReceipt).mockReturnValue(native);
  if(issue==="funding") token.operation="fund";
  if(issue==="different campaign") token.campaignTypeId=ids[1];
  if(issue==="different wallet") token.actorLockHash=h(8);
  if(issue==="different user") jest.mocked(describeWorkflowQaudtClaim).mockReturnValue({
    address:"",awards:[{quest:1,user:h(8),rank:1,amountUnits:"7"}],
  });
  jest.mocked(workflowQaudtAction.read).mockReturnValue(token);
  expect(await read()).toEqual(unavailable);
  expect(readPublishedPool).not.toHaveBeenCalled();
});

it("rejects unsettled publication, mismatched profiles and unapproved achievements",async()=>{
  const {read,state,award}=fixture();
  jest.mocked(verifiedClaimRoute).mockResolvedValue({asset:"points",index:1,mixed:false});
  jest.mocked(readWorkflowQaudtResultsReceipt).mockReturnValueOnce({} as NonNullable<ReturnType<typeof readWorkflowQaudtResultsReceipt>>);
  expect(await read()).toEqual(unavailable);
  state.awards=[award,{...award,user:h(99)}];
  expect(await read()).toEqual(unavailable);
  state.awards=[{...award,quest:9}];
  expect(await read()).toEqual(unavailable);
});

it.each(["native","points","qaudt"] as const)("keeps the separate mainnet declaration out of the verified %s payout and route",async asset=>{
  const {read,award,f}=fixture();
  const native=asset==="qaudt"?0n:CKB;
  const mainnetCkb=9_007_199_254_740_993n;
  award.mainnetCkb=mainnetCkb;
  if(asset!=="native"){
    award.amounts=[native,7n];
    jest.mocked(verifiedClaimRoute).mockResolvedValue({asset,index:1,mixed:asset==="points"});
  }
  const suffix=asset==="native"?"claims":"token-claims?asset="+asset;
  expect(await read()).toStrictEqual({incomplete:false,bonuses:[{
    id:ids[0],title:f.data.metadata.title,rank:1,native,mainnetCkb,pending:false,
    points:asset==="points"?7n:0n,qaudt:asset==="qaudt"?7n:0n,
    href:"/revamp/rewards/qa/"+ids[0]+"/"+suffix,
  }]});
  expect(f.prepare).not.toHaveBeenCalled();
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
});

it("never opens a claim for a mainnet-only, already claimed or other wallet's award",async()=>{
  const {read,state,award,f}=fixture();
  state.awards=[
    {...award,amounts:[0n],mainnetCkb:4n*CKB},
    {...award,user:h(999),lock:ccc.hexFrom(f.campaignCell.cellOutput.lock.toBytes()),rank:2,mainnetCkb:5n*CKB},
    {...award,quest:2,claimed:true,mainnetCkb:6n*CKB},
  ];
  expect(await read()).toEqual({incomplete:false,bonuses:[]});
  expect(verifiedClaimRoute).not.toHaveBeenCalled();
  f.data.quests.push({...f.data.quests[0],quest_id:3});
  state.awards.push({...award,quest:3,mainnetCkb:7n});
  expect(await read()).toMatchObject({incomplete:false,bonuses:[{rank:1,native:CKB,mainnetCkb:7n}]});
});

it("shows only the first 16 funded awards and their separate declarations, matching the claim batch",async()=>{
  const {read,state,award,f}=fixture();
  state.awards=Array.from({length:17},(_,index)=>({...award,quest:index+1,mainnetCkb:index===16?99n*CKB:BigInt(index+1)}));
  f.data.quests=state.awards.map(a=>({...f.data.quests[0],quest_id:a.quest}));
  expect(await read()).toMatchObject({incomplete:false,bonuses:[{rank:null,native:CKB*16n,mainnetCkb:136n}]});
});

it.each(["QA disabled","different network","different protocol","stale guard","different actor"])("does not inspect rewards for %s",async issue=>{
  const {f,scope,read}=fixture();
  if(issue==="QA disabled") delete process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
  if(issue==="different network") scope.network="mainnet";
  if(issue==="different protocol") scope.protocolHash=h(88);
  if(issue==="different actor") f.signer.getRecommendedAddressObj=async()=>ccc.Address.fromScript(f.campaignCell.cellOutput.lock,f.client);
  expect(await read(ids,()=>issue!=="stale guard")).toEqual(unavailable);
  expect(loadWorkflowWinnerUser).not.toHaveBeenCalled();
  expect(readLatestWorkflowClaimReceipt).not.toHaveBeenCalled();
});

it("drops the entire batch if the active account changes during discovery",async()=>{
  const {f,read}=fixture();
  jest.mocked(f.signer.getRecommendedAddressObj).mockResolvedValueOnce(ccc.Address.fromScript(f.actor,f.client))
    .mockResolvedValue(ccc.Address.fromScript(f.campaignCell.cellOutput.lock,f.client));
  expect(await read(ids)).toEqual(unavailable);
});
