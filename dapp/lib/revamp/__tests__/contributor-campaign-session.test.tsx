import "@testing-library/jest-dom";
import {act,render,renderHook,screen,waitFor} from "@testing-library/react";
import {ProtocolData} from "ssri-ckboost/types";
import {CampaignResultsPanel} from "@/components/revamp/campaign-results";
import {getCampaignCapabilities} from "../campaign-permissions";
import {encodeCampaignReviewers,REVIEWER_QA_PROTOCOL} from "../reviewer-access";
import {useContributorCampaign,useContributorSubmit} from "../contributor-hooks";

const hash=(n:number)=>"0x"+n.toString(16).padStart(64,"0");
const view=hash(1),edit=hash(2),campaignId=hash(3);
const mockProtocol={protocolCell:{outputData:"0x"}};
const mockCampaign={typeId:campaignId,quests:[{quest_id:1}],metadata:{long_description:"Details"}};
const mockReadCampaign=jest.fn(),mockReadIdentity=jest.fn(),mockEvidence=jest.fn();
const mockSigner={
  client:{addressPrefix:"ckt"},
  getRecommendedAddressObj:jest.fn(),
  onReplaced:jest.fn<()=>void,[()=>void]>(),
};
let mockClient=mockSigner.client,mockConnected=true,actor=view,notify:(()=>void)|undefined;

jest.mock("@ckb-ccc/connector-react",()=>({ccc:{
  useCcc:()=>({client:mockClient}),useSigner:()=>mockConnected?mockSigner:undefined,hexFrom:(x:unknown)=>x,
}}));
jest.mock("@/lib/providers/protocol-provider",()=>({useProtocol:()=>mockProtocol}));
jest.mock("@/lib/providers/nostr-provider",()=>({useNostr:()=>({}),DEFAULT_NOSTR_RELAYS:[]}));
jest.mock("@/lib/providers/pending-transaction-provider",()=>({usePendingTransactions:()=>({confirmationTarget:6})}));
jest.mock("@/lib/nostr/browser-fetch",()=>({fetchNeventWithCache:()=>mockEvidence()}));
jest.mock("@/lib/ckb/campaign-cells",()=>({fetchCampaignByTypeId:()=>mockReadCampaign()}));
jest.mock("@/lib/utils/campaign-nostr-content",()=>({getQuestContentNeventId:()=>null,unwrapStorageReference:(v:string)=>v}));
jest.mock("@/lib/services/user-service",()=>({}));
jest.mock("@/hooks/use-nostr-storage",()=>({useNostrStorage:()=>({})}));
jest.mock("../contributor-delete",()=>({deletionKey:()=>null}));
jest.mock("../contributor-submission-receipt",()=>({
  submissionScope:({identity}:{identity:{lockHash:string}})=>({key:identity.lockHash}),
  readSubmissionAttempt:({key}:{key:string})=>key===view ? {questId:1,txHash:hash(5)} : null,
}));
jest.mock("../contributor-stats",()=>({loadContributorStats:async()=>({participants:2,submissions:2})}));
jest.mock("../contributor-rewards",()=>({contributorRewardDisplay:async()=>undefined}));
jest.mock("../contributor-approval-time",()=>({readContributorApprovalTimes:async()=>({1:actor===view?10:20})}));
jest.mock("../contributor-data",()=>({
  decodeContributorCampaign:()=>({...mockCampaign}),
  loadContributorIdentity:()=>mockReadIdentity(),
  loadContributorEligibility:async()=>({eligible:true,missingVerifications:[]}),
  contributorQuestState:()=>({submission:{submission_content:"nevent1proof"}}),
}));

function deferred<T>(){
  let resolve!:(value:T)=>void;
  const promise=new Promise<T>(done=>{resolve=done;});
  return {promise,resolve};
}
const address=(lock:string)=>({script:{hash:()=>lock}});
const profile=(lock:string)=>({signer:mockSigner,lockHash:lock,userTypeId:lock===view?hash(6):hash(7)});
function replace(lock:string){actor=lock;notify!();}

beforeEach(()=>{
  jest.resetAllMocks();
  jest.spyOn(ProtocolData,"decode").mockReturnValue({protocol_config:{script_code_hashes:{}}} as ReturnType<typeof ProtocolData.decode>);
  mockConnected=true;
  mockClient=mockSigner.client={addressPrefix:"ckt"};
  actor=view;
  mockSigner.onReplaced.mockImplementation(fn=>{
    notify=fn;
    return ()=>{notify=undefined;};
  });
  mockSigner.getRecommendedAddressObj.mockImplementation(async()=>address(actor));
  mockReadIdentity.mockImplementation(async()=>profile(actor));
  mockReadCampaign.mockResolvedValue({});
  mockEvidence.mockImplementation(async()=>({event:{content:actor===view?"first proof":"second proof"}}));
});

const reviewers=encodeCampaignReviewers([
  {lock:view,permission:"view",accepted:true},{lock:edit,permission:"edit",accepted:true},
]);
function Results(){
  const {campaign,identity,reload}=useContributorCampaign(campaignId);
  const {transaction}=useContributorSubmit(reload,{campaign,identity});
  const rights=getCampaignCapabilities({
    signerLockHash:identity?.lockHash ?? null,
    protocol:{adminLockHashes:[],approvedCampaignTypeIds:[campaignId],protocolTypeHash:REVIEWER_QA_PROTOCOL},
    campaign:{typeId:campaignId,staffLockHashes:reviewers,startDate:1,endDate:2},
  });
  const results={rankings:[],groups:[{id:1,title:"Quest",winners:[
    {id:hash(6),name:"View",rank:1,claimed:false,awards:["1 Point"],pointsClaim:{campaignId,lockHash:view}},
    {id:hash(7),name:"Edit",rank:2,claimed:false,awards:["1 tCKB"],payoutClaim:{campaignId,lockHash:edit,asset:"native" as const}},
  ]}]};
  return <>
    {rights.canReviewSubmissions && <span>Edit access</span>}
    {transaction && <span>{transaction.txHash}</span>}
    <CampaignResultsPanel results={results} me={identity?.userTypeId} meLock={identity?.lockHash}
      reviewPath={rights.canViewSubmissions?"/review":undefined}/>
  </>;
}

it("isolates reviewer actions, personal payouts and the saved receipt across View → Edit → View on one signer",async()=>{
  const {unmount}=render(<Results/>);
  expect(await screen.findByRole("link",{name:"Claim Points"})).toHaveAttribute("href",expect.stringContaining("asset=points"));
  expect(await screen.findByText(hash(5))).toBeInTheDocument();
  expect(screen.queryByText("Edit access")).toBeNull();
  const pending=deferred<ReturnType<typeof profile>>();
  mockReadIdentity.mockReturnValueOnce(pending.promise);
  act(()=>replace(edit));
  expect(screen.queryAllByRole("link")).toHaveLength(0);
  expect(screen.queryByText(hash(5))).toBeNull();
  await act(async()=>pending.resolve(profile(edit)));
  expect(screen.getByText("Edit access")).toBeInTheDocument();
  expect(screen.getByRole("link",{name:"Claim tCKB"})).toHaveAttribute("href",expect.stringContaining("/claims"));
  expect(screen.queryByRole("link",{name:"Claim Points"})).toBeNull();
  expect(screen.queryByText(hash(5))).toBeNull();
  act(()=>replace(view));
  expect(screen.queryByText("Edit access")).toBeNull();
  expect(screen.queryAllByRole("link")).toHaveLength(0);
  expect(await screen.findByText(hash(5))).toBeInTheDocument();
  expect(screen.getByRole("link",{name:"Claim Points"})).toBeInTheDocument();
  expect(screen.queryByRole("link",{name:"Claim tCKB"})).toBeNull();
  expect(mockReadCampaign).toHaveBeenCalledTimes(1);
  unmount();
  expect(notify).toBeUndefined();
});

it("ignores an old final address check after the same account reconnects",async()=>{
  const late=deferred<ReturnType<typeof address>>();
  mockSigner.getRecommendedAddressObj.mockReturnValueOnce(late.promise);
  const {result}=renderHook(()=>useContributorCampaign(campaignId));
  await waitFor(()=>expect(mockSigner.getRecommendedAddressObj).toHaveBeenCalledTimes(1));
  await act(async()=>replace(edit));
  await act(async()=>replace(view));
  const latest=result.current.identity;
  expect(latest?.lockHash).toBe(view);
  await act(async()=>late.resolve(address(view)));
  expect(result.current.identity).toBe(latest);
  expect(mockEvidence).toHaveBeenCalledTimes(2);
});

it("offers a retry instead of a stale identity or endless loading if the address changes silently",async()=>{
  mockSigner.getRecommendedAddressObj.mockResolvedValueOnce(address(edit));
  const {result}=renderHook(()=>useContributorCampaign(campaignId));
  await waitFor(()=>expect(result.current.accountError).toMatch(/wallet changed.*retry/i));
  expect(result.current).toMatchObject({identity:null,eligible:false,accountLoading:false,evidence:{}});
  expect(mockEvidence).not.toHaveBeenCalled();
  actor=edit;
  await act(async()=>result.current.reload());
  expect(result.current.identity?.lockHash).toBe(edit);
  expect(result.current.accountError).toBeNull();
});

it("drops late evidence, approval dates and disconnected identity before reusing a signer",async()=>{
  const late=deferred<{event:{content:string}}>();
  mockEvidence.mockReturnValueOnce(late.promise);
  const {result,rerender}=renderHook(()=>useContributorCampaign(campaignId));
  await waitFor(()=>expect(result.current.approvalTimes).toEqual({1:10}));
  act(()=>replace(edit));
  expect(result.current).toMatchObject({identity:null,eligible:false,accountLoading:true,approvalTimes:undefined,evidence:{}});
  await waitFor(()=>expect(result.current.evidence).toEqual({1:"second proof"}));
  await act(async()=>late.resolve({event:{content:"first proof"}}));
  expect(result.current).toMatchObject({approvalTimes:{1:20},evidence:{1:"second proof"}});
  mockConnected=false;rerender();
  expect(result.current.identity).toBeNull();
  expect(notify).toBeUndefined();
  actor=view;mockConnected=true;rerender();
  expect(result.current.identity).toBeNull();
  await waitFor(()=>expect(result.current.evidence).toEqual({1:"first proof"}));
});

it("never combines an old campaign, a new provider and a stale signer client",async()=>{
  const {result,rerender}=renderHook(()=>useContributorCampaign(campaignId));
  await waitFor(()=>expect(result.current.loading).toBeFalsy());
  expect(result.current.error).toBeFalsy();
  expect(result.current.accountError).toBeNull();
  await waitFor(()=>expect(result.current.identity?.lockHash).toBe(view));
  const previous=result.current.campaign;
  const slow=deferred<object>();
  mockReadCampaign.mockReturnValueOnce(slow.promise);
  mockClient={addressPrefix:"ckt"};rerender();
  expect(result.current).toMatchObject({campaign:null,identity:null,evidence:{}});
  await act(async()=>slow.resolve({}));
  expect(result.current.accountError).toMatch(/network changed/i);
  expect(result.current.identity).toBeNull();
  mockSigner.client=mockClient;actor=edit;rerender();
  await waitFor(()=>expect(result.current.identity?.lockHash).toBe(edit));
  expect(result.current.campaign).not.toBe(previous);
  expect(result.current.accountError).toBeNull();
});
