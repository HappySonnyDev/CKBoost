import {act,renderHook,waitFor} from "@testing-library/react";
import type {ccc} from "@ckb-ccc/connector-react";
import {readCampaignResults,readPublishedPool} from "../campaign-results";
import {useCampaignResults,usePublishedCampaign} from "../use-campaign-results";
import type {CampaignDisplay} from "@/lib/utils/campaign-utils";

jest.mock("../reward-qa-scope",()=>({REWARD_QA_PROTOCOL:"testProtocol"}));
jest.mock("../campaign-results",()=>({readPublishedPool:jest.fn(),readCampaignResults:jest.fn()}));
const read=jest.mocked(readPublishedPool);
const network={addressPrefix:"ckt"} as ccc.Client;
const protocol={cellOutput:{type:{hash:()=>"testProtocol"}}} as unknown as ccc.Cell;
const campaign={} as ccc.Cell;
const confirmed={} as NonNullable<Awaited<ReturnType<typeof readPublishedPool>>>;
const original=process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
afterEach(()=>{
  if(original===undefined)delete process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
  else process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA=original;
  read.mockReset();
  jest.mocked(readCampaignResults).mockReset();
});

it("displays results before the optional date and ignores stale dates after wallet, campaign or unmount changes", async () => {
  process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA="1";
  const dates: ((timestamp:number)=>void)[] = [];
  const live: (()=>boolean)[] = [];
  jest.mocked(readCampaignResults).mockImplementation(async (_client,_protocol,display,current,defer)=>{
    live.push(current);
    defer!(new Promise<number>(resolve=>{ dates.push(resolve); }));
    return {rankings:[],groups:[{id:1,title:display.typeId!,winners:[]}]};
  });
  const first = {cell:campaign,typeId:"first"} as CampaignDisplay;
  const second = {cell:campaign,typeId:"second"} as CampaignDisplay;
  const {result,rerender,unmount}=renderHook(({display,key})=>useCampaignResults(network,protocol,display,key),
    {initialProps:{display:first,key:"wallet A"}});
  await waitFor(()=>expect(result.current.results?.groups[0].title).toBe("first"));
  expect(result.current.loading).toBe(false);
  expect(result.current.results?.publishedAt).toBeUndefined();
  rerender({display:first,key:"wallet B"});
  await waitFor(()=>expect(dates).toHaveLength(2));
  rerender({display:second,key:"wallet B"});
  await waitFor(()=>expect(result.current.results?.groups[0].title).toBe("second"));
  await act(async()=>dates[2](3000));
  await act(async()=>{dates[0](1000); dates[1](2000);});
  expect(result.current.results?.publishedAt).toBe(3000);
  expect(live.map(check=>check())).toEqual([false,false,true]);
  rerender({display:second,key:"wallet C"});
  await waitFor(()=>expect(dates).toHaveLength(4));
  unmount();
  expect(live[3]()).toBe(false);
  await act(async()=>dates[3](4000));
});
it("rechecks once across the deadline and ignores a late pre-deadline read", async()=>{
  process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA="1";
  let release!: (value:typeof confirmed)=>void;
  read.mockReturnValueOnce(new Promise(resolve=>{ release=resolve; })).mockResolvedValueOnce(null);
  const {result,rerender}=renderHook((passed:boolean)=>usePublishedCampaign(network,protocol,campaign,"campaign",passed),{initialProps:false});
  await waitFor(()=>expect(read).toHaveBeenCalledTimes(1));
  rerender(false);
  rerender(true);
  await waitFor(()=>expect(read).toHaveBeenCalledTimes(2));
  await act(async()=>release(confirmed));
  expect(result.current).toBe(false);
});
it("does not fetch or infer a concluded state outside independent Testnet",()=>{
  process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA="0";
  const {result}=renderHook(()=>usePublishedCampaign(network,protocol,campaign,"campaign"));
  expect(result.current).toBe(false);
  expect(read).not.toHaveBeenCalled();
});
it("never displays a published status for a different campaign or a failed read",async()=>{
  process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA="1";
  let resolve!: (value:typeof confirmed)=>void;
  read.mockImplementationOnce(()=>new Promise(done=>{resolve=done;}))
    .mockResolvedValueOnce(null).mockResolvedValueOnce(confirmed).mockRejectedValueOnce(Error("offline"));
  const {result,rerender}=renderHook((id:string)=>usePublishedCampaign(network,protocol,campaign,id),{initialProps:"previous"});
  await waitFor(()=>expect(read).toHaveBeenCalledTimes(1));
  rerender("open");
  await waitFor(()=>expect(read).toHaveBeenCalledTimes(2));
  await act(async()=>resolve(confirmed));
  expect(result.current).toBe(false);
  rerender("closed");
  await waitFor(()=>expect(result.current).toBe(true));
  rerender("unavailable");
  expect(result.current).toBe(false);
  await waitFor(()=>expect(read).toHaveBeenCalledTimes(4));
  expect(result.current).toBe(false);
});
