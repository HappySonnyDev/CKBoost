import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {act,renderHook,waitFor} from "@testing-library/react";
import {adminUsersFixture} from "./admin-users-fixtures";
import {usePublicProtocol} from "../use-public-protocol";
import {readProtocolAdminRegistry} from "../admin-registry-service";
import {readPublicLeaderboardSettlement, type PublicLeaderboardSettlement} from "../leaderboard-claims";
import {readLeaderboardEvidence,readPublicContributors} from "../public-leaderboard-model";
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
  jest.mocked(readProtocolAdminRegistry).mockResolvedValue({data:{periods:[period]}} as unknown as Awaited<ReturnType<typeof readProtocolAdminRegistry>>);
  jest.mocked(readLeaderboardEvidence).mockRejectedValue(new Error("signal is aborted without reason"));
  jest.mocked(readPublicContributors).mockResolvedValue(new Map([[lockHash,{
    lockHash,lock,address:targetAddress.toString(),name:"QA Contributor",userTypeId:null,telegram:false,submissions:[],
  }]]));
  const result={record:{periodId:period.id},claims:[{recipient:lock,claimed:false}],finalPreview:{period,
    ranking:[{rank:1,lockScript:lock,lockHash,points:"1",eligible:true,approvedQuests:0}]}} as unknown as PublicLeaderboardSettlement;
  return {wrapper,result,lockHash};
}
beforeEach(()=>jest.resetAllMocks());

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
  await waitFor(()=>expect(result.current.rows?.[0]).toMatchObject({name:"QA Contributor",lockHash,points:1n,rank:1,eligible:true}));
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
