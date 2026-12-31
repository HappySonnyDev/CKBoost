import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {act,renderHook,waitFor} from "@testing-library/react";
import {adminUsersFixture,userHash} from "./admin-users-fixtures";
import {adminCampaignsFixture} from "./admin-campaigns-fixtures";
import {freshCampaign} from "../campaign-read-cache";
import {publicTippingKey} from "../public-read-keys";
import {usePublicProtocol} from "../use-public-protocol";
import {readProtocolAdminRegistry} from "../admin-registry-service";
import {readPublicLeaderboardSettlement, type PublicLeaderboardSettlement} from "../leaderboard-claims";
import {buildLeaderboardRows,readLeaderboardEvidence,readPublicContributors,type LeaderboardRow} from "../public-leaderboard-model";
import {usePublicLeaderboard} from "../use-public-leaderboard";

jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("../use-public-protocol",()=>({usePublicProtocol:jest.fn()}));
jest.mock("../admin-registry-service",()=>({readProtocolAdminRegistry:jest.fn()}));
jest.mock("../leaderboard-claims",()=>({readPublicLeaderboardSettlement:jest.fn()}));
jest.mock("../public-leaderboard-model",()=>({readLeaderboardEvidence:jest.fn(),readPublicContributors:jest.fn(),buildLeaderboardRows:jest.fn()}));

const period={id:"qa-period", name:"QA Points"};
function setup(){
  const {scope,targetLock:lock,targetAddress}=adminUsersFixture(),lockHash=lock.hash();
  const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity}}});
  const wrapper=({children}:{children:React.ReactNode})=><QueryClientProvider client={client}>{children}</QueryClientProvider>;
  jest.mocked(usePublicProtocol).mockReturnValue({scope,loading:false,error:null,refresh:jest.fn()});
  const registry={available:true,data:{periods:[period]}} as unknown as Awaited<ReturnType<typeof readProtocolAdminRegistry>>;
  jest.mocked(readProtocolAdminRegistry).mockResolvedValue(registry);
  jest.mocked(readLeaderboardEvidence).mockRejectedValue(new Error("signal is aborted without reason"));
  jest.mocked(readPublicContributors).mockResolvedValue(new Map([[lockHash,{
    lockHash,lock,address:targetAddress.toString(),name:"QA Contributor",avatar:"kai",userTypeId:null,telegram:false,submissions:[],
  }]]));
  const result={record:{periodId:period.id},claims:[{recipient:lock,claimed:false}],finalPreview:{period,
    ranking:[{rank:1,lockScript:lock,lockHash,points:"1",eligible:true,approvedQuests:2,
      userTypeId:userHash("b"),userTypeHash:userHash("d"),telegram:true,manual:false}]}} as unknown as PublicLeaderboardSettlement;
  return {client,wrapper,result,lockHash,registry};
}
function withHistory(){
  const fixtures=setup();
  jest.mocked(readLeaderboardEvidence).mockResolvedValue({mints:[],people:new Map(),accepted:new Set(),anchor:1n,at:1});
  jest.mocked(buildLeaderboardRows).mockImplementation(async(_evidence,_client,selected)=>
    [{rank:1,points:selected ? 3n : 99n}] as LeaderboardRow[]);
  return fixtures;
}
beforeEach(()=>jest.resetAllMocks());

test("the verified ranking warms approved cards and contributor names for profile navigation",async()=>{
  const {client,wrapper}=withHistory();
  const {scope,campaignId,campaignCell}=adminCampaignsFixture();
  scope.protocol.campaigns_approved=[campaignId];
  jest.mocked(usePublicProtocol).mockReturnValue({scope,loading:false,error:null,refresh:jest.fn()});
  const people=new Map();
  jest.mocked(readLeaderboardEvidence).mockImplementationOnce(async (_scope,_signal,onVerified)=>{
    await Promise.resolve();
    onVerified!([campaignCell],people);
    return {mints:[],people,accepted:new Set(),anchor:1n,at:1};
  });
  const view=renderHook(()=>usePublicLeaderboard("all"),{wrapper});
  await waitFor(()=>expect(view.result.current.evidence).not.toBeNull());
  expect(client.getQueryData([...publicTippingKey(scope),"people"])).toBe(people);
  const source={network:scope.network,protocolTypeHash:scope.protocolHash,campaignCodeHash:campaignCell.cellOutput.type!.codeHash};
  expect(freshCampaign(client,source,campaignId,30_000)).toBe(campaignCell);
  view.unmount();
  client.clear();
});

test("returning to the same public leaderboard joins an in-flight history scan",async()=>{
  const {wrapper}=withHistory();
  let finish!: (value:Awaited<ReturnType<typeof readLeaderboardEvidence>>) => void;
  const pending = new Promise<Awaited<ReturnType<typeof readLeaderboardEvidence>>>(resolve=>{finish=resolve;});
  jest.mocked(readLeaderboardEvidence).mockReturnValueOnce(pending);
  const first=renderHook(()=>usePublicLeaderboard("all"),{wrapper});
  await waitFor(()=>expect(readLeaderboardEvidence).toHaveBeenCalledTimes(1));
  first.unmount();
  const second=renderHook(()=>usePublicLeaderboard("all"),{wrapper});
  await act(async()=>finish({mints:[],people:new Map(),accepted:new Set(),anchor:1n,at:1}));
  await waitFor(()=>expect(second.result.current.rows?.[0].points).toBe(99n));
  expect(readLeaderboardEvidence).toHaveBeenCalledTimes(1);
});

test("a verified claim keeps the current queue intact but forces the next mount to check its ledger",async()=>{
  const {wrapper,result:ledger}=withHistory();
  jest.mocked(readPublicLeaderboardSettlement).mockResolvedValue(ledger);
  const mount=()=>renderHook(()=>usePublicLeaderboard(period.id),{wrapper});
  const first=mount();
  await waitFor(()=>expect(first.result.current.claimAllocations[0]?.claimed).toBe(false));
  await act(async()=>{await first.result.current.markClaimStale();});
  expect(readPublicLeaderboardSettlement).toHaveBeenCalledTimes(1);
  expect(first.result.current.checkingClaim).toBe(false);
  first.unmount();
  jest.mocked(readPublicLeaderboardSettlement).mockResolvedValue({...ledger,claims:ledger.claims.map(c=>({...c,claimed:true}))});
  const second=mount();
  await waitFor(()=>expect(second.result.current.claimAllocations[0]?.claimed).toBe(true));
  expect(readPublicLeaderboardSettlement).toHaveBeenCalledTimes(2);
  expect(readProtocolAdminRegistry).toHaveBeenCalledTimes(1);
});

test("a slow or failed registry never substitutes cached all-time standings, and retry loads the requested final",async()=>{
  const {wrapper,registry,result:published}=withHistory();
  let reject!:(error:Error)=>void;
  const pending=new Promise<typeof registry>((_,fail)=>{reject=fail;});
  jest.mocked(readProtocolAdminRegistry).mockReturnValueOnce(pending);
  jest.mocked(readPublicLeaderboardSettlement).mockResolvedValue(published);
  const {result,rerender}=renderHook((id:string)=>usePublicLeaderboard(id),{wrapper,initialProps:"all"});
  await waitFor(()=>expect(result.current.rows?.[0].points).toBe(99n));
  expect(result.current.loading).toBe(false);
  rerender(period.id);
  expect(result.current).toMatchObject({loading:true,periodsLoading:true,periodError:null,missingPeriod:false,rows:null});
  await act(async()=>{reject(new Error("registry failed"));await pending.catch(()=>{});});
  await waitFor(()=>expect(result.current.periodError?.message).toBe("registry failed"));
  expect(result.current).toMatchObject({loading:false,periodsLoading:false,missingPeriod:false,rows:null,claimAllocations:[]});
  expect(readPublicLeaderboardSettlement).not.toHaveBeenCalled();
  rerender("all");
  expect(result.current.rows?.[0].points).toBe(99n);
  expect(result.current.error).toBeNull();
  rerender(period.id);
  await act(async()=>{await result.current.refresh();});
  await waitFor(()=>expect(result.current.rows?.[0].points).toBe(1n));
  expect(result.current.periodError).toBeNull();
  expect(readProtocolAdminRegistry).toHaveBeenCalledTimes(2);
  expect(readLeaderboardEvidence).toHaveBeenCalledTimes(1);
});

test("only a successful registry can identify a missing period",async()=>{
  const {wrapper,registry}=withHistory();
  jest.mocked(readProtocolAdminRegistry).mockResolvedValueOnce({...registry,available:false,data:null,unavailableReason:"registry unavailable"});
  const {result}=renderHook(()=>usePublicLeaderboard("removed"),{wrapper});
  await waitFor(()=>expect(result.current.allRows?.[0].points).toBe(99n));
  expect(result.current.periodError?.message).toBe("registry unavailable");
  expect(result.current).toMatchObject({missingPeriod:false,rows:null,loading:false});
  await act(async()=>{await result.current.refresh();});
  await waitFor(()=>expect(result.current.missingPeriod).toBe(true));
  expect(result.current).toMatchObject({periodError:null,rows:null,loading:false,claimAllocations:[]});
  expect(readPublicLeaderboardSettlement).not.toHaveBeenCalled();
});

test("a failed ledger blocks live standings until retry explicitly reports no settlement",async()=>{
  const {wrapper}=withHistory();
  jest.mocked(readPublicLeaderboardSettlement).mockRejectedValueOnce(new Error("ledger failed")).mockResolvedValue(null);
  const {result}=renderHook(()=>usePublicLeaderboard(period.id),{wrapper});
  await waitFor(()=>expect(result.current.periodError?.message).toBe("ledger failed"));
  await waitFor(()=>expect(result.current.allRows?.[0].points).toBe(99n));
  expect(result.current).toMatchObject({loading:false,rows:null,claimAllocations:[],missingPeriod:false});
  expect(buildLeaderboardRows).toHaveBeenCalledTimes(1);
  await act(async()=>{await result.current.refresh();});
  await waitFor(()=>expect(result.current.rows?.[0].points).toBe(3n));
  expect(result.current).toMatchObject({loading:false,periodError:null,finalRankingUnavailable:false});
  expect(readPublicLeaderboardSettlement).toHaveBeenCalledTimes(2);
  expect(readProtocolAdminRegistry).toHaveBeenCalledTimes(1);
});

test("a hung ledger times out, allowing a retry without falling back to the all-time cache",async()=>{
  jest.useFakeTimers();
  try {
    const {wrapper,result:published}=withHistory();
    jest.mocked(readPublicLeaderboardSettlement).mockReturnValueOnce(new Promise(()=>{})).mockResolvedValue(published);
    const {result}=renderHook(()=>usePublicLeaderboard(period.id),{wrapper});
    await waitFor(()=>expect(result.current.allRows?.[0].points).toBe(99n));
    expect(result.current).toMatchObject({loading:true,rows:null,claimAllocations:[]});
    await act(async()=>{await jest.advanceTimersByTimeAsync(120_000);});
    await waitFor(()=>expect(result.current.periodError?.message).toContain("timed out"));
    expect(result.current).toMatchObject({loading:false,rows:null,claimAllocations:[]});
    await act(async()=>{await result.current.refresh();});
    await waitFor(()=>expect(result.current.rows?.[0].points).toBe(1n));
    expect(result.current.periodError).toBeNull();
  } finally { jest.useRealTimers(); }
});

test("an unsuccessful claim recheck suppresses cached claims and rankings until retry succeeds",async()=>{
  const {wrapper,result:published}=withHistory();
  jest.mocked(readPublicLeaderboardSettlement).mockResolvedValueOnce(published)
    .mockRejectedValueOnce(new Error("ledger unavailable")).mockResolvedValue(published);
  const {result}=renderHook(()=>usePublicLeaderboard(period.id),{wrapper});
  await waitFor(()=>expect(result.current.claimAllocations).toEqual(published.claims));
  await act(async()=>{await result.current.refreshClaim();});
  await waitFor(()=>expect(result.current.periodError?.message).toBe("ledger unavailable"));
  expect(result.current).toMatchObject({rows:null,settlement:null,claimAllocations:[],loading:false});
  await act(async()=>{await result.current.refresh();});
  await waitFor(()=>expect(result.current.claimAllocations).toEqual(published.claims));
  expect(result.current.rows?.[0].points).toBe(1n);
});

test("a legacy settlement keeps verified claims without inventing standings from live history",async()=>{
  const {wrapper,result:published}=withHistory();
  jest.mocked(readPublicLeaderboardSettlement).mockResolvedValue({...published,finalPreview:null});
  const {result}=renderHook(()=>usePublicLeaderboard(period.id),{wrapper});
  await waitFor(()=>expect(result.current.finalRankingUnavailable).toBe(true));
  await waitFor(()=>expect(result.current.allRows?.[0].points).toBe(99n));
  expect(result.current).toMatchObject({settlement:published.record,claimAllocations:published.claims,rows:null,loading:false,error:null,periodError:null});
  expect(buildLeaderboardRows).toHaveBeenCalledTimes(1);
});

test("a failed all-time scan does not override a pending or verified final ranking and its public identity", async()=>{
  const {wrapper,result:published,lockHash}=setup();
  let resolve!:(record:PublicLeaderboardSettlement)=>void;
  const pending=new Promise<PublicLeaderboardSettlement>(done=>{resolve=done;});
  jest.mocked(readPublicLeaderboardSettlement).mockReturnValue(pending);
  const {result,rerender}=renderHook((id:string)=>usePublicLeaderboard(id),{wrapper,initialProps:"all"});
  await waitFor(()=>expect(result.current.error?.message).toContain("aborted"));
  expect(readPublicContributors).not.toHaveBeenCalled();
  rerender(period.id);
  await waitFor(()=>expect(readPublicContributors).toHaveBeenCalledTimes(1));
  expect(result.current.loading).toBe(true);
  expect(result.current.error).toBeNull();
  expect(result.current.rows).toBeNull();
  await act(async()=>{resolve(published);await pending;});
  await waitFor(()=>expect(result.current.rows?.[0]).toMatchObject({
    name:"QA Contributor",avatar:"kai",lockHash,points:1n,rank:1,eligible:true,questWins:2,
    userTypeId:userHash("b"),userTypeHash:userHash("d"),telegram:true,
    snapshot:{...published.finalPreview!.ranking[0],periodId:period.id},
  }));
  expect(result.current.error).toBeNull();
  expect(result.current.loading).toBe(false);
  expect(result.current.claimAllocations).toEqual(published.claims);
  rerender("all");
  expect(result.current.error?.message).toContain("aborted");
  expect(result.current.claimAllocations).toHaveLength(0);
});

test("an unsettled period still reports missing history and offers no claim",async()=>{
  const {wrapper}=setup();
  jest.mocked(readPublicLeaderboardSettlement).mockResolvedValue(null);
  const {result}=renderHook(()=>usePublicLeaderboard(period.id),{wrapper});
  await waitFor(()=>expect(readPublicLeaderboardSettlement).toHaveBeenCalled());
  await waitFor(()=>expect(result.current.error?.message).toContain("aborted"));
  expect(result.current.claimAllocations).toEqual([]);
  expect(result.current.rows).toBeNull();
});

test("refreshing after a claim rechecks only the allocation and exposes the pending read",async()=>{
  const {wrapper,result:published}=setup();
  let resolve!:(record:PublicLeaderboardSettlement)=>void;
  const pending=new Promise<PublicLeaderboardSettlement>(done=>{resolve=done;});
  jest.mocked(readPublicLeaderboardSettlement).mockResolvedValueOnce(published).mockReturnValueOnce(pending);
  const {result}=renderHook(()=>usePublicLeaderboard(period.id),{wrapper});
  await waitFor(()=>expect(result.current.claimAllocations[0]?.claimed).toBe(false));
  const reads=jest.mocked(readLeaderboardEvidence).mock.calls.length;
  act(()=>{void result.current.refreshClaim();});
  await waitFor(()=>expect(result.current.checkingClaim).toBe(true));
  await act(async()=>{
    resolve({...published,claims:published.claims.map(claim=>({...claim,claimed:true}))});
    await pending;
  });
  await waitFor(()=>expect(result.current.claimAllocations[0]?.claimed).toBe(true));
  expect(result.current.checkingClaim).toBe(false);
  expect(readLeaderboardEvidence).toHaveBeenCalledTimes(reads);
});
