import "@testing-library/jest-dom";
import pin from "@/config/reward-workflow-reviewer-test.json";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { useContributorCampaign } from "@/lib/revamp/contributor-hooks";
import { ContributorCampaignPage } from "../contributor-page";
import { RewardPoolManagement } from "../reward-pool-management";
import { formatCampaignDeadline, formatCampaignSchedule } from "@/lib/revamp/campaign-discovery";
import { useCampaignResults } from "@/lib/revamp/use-campaign-results";
import { REWARD_QA_PROTOCOL } from "@/lib/revamp/reward-qa-scope";
import { reviewerPermissionsEnabled } from "@/lib/revamp/reviewer-access-code";
import { encodeCampaignReviewers } from "@/lib/revamp/reviewer-access";
jest.mock("@/lib/revamp/use-campaign-results",()=>({useCampaignResults:jest.fn(()=>({}))}));

const campaignId = "0x" + "c".repeat(64);
const viewerId = "0x" + "b".repeat(64);
const mockPath = "/revamp/campaign/" + campaignId;
const mockPush = jest.fn();
let mockSearch: URLSearchParams;

jest.mock("next/navigation", () => ({
  useRouter: () => ({push: mockPush}),
  usePathname: () => mockPath,
  useSearchParams: () => mockSearch,
}));
jest.mock("@/lib/revamp/contributor-hooks", () => ({useContributorCampaign: jest.fn(), useContributorSubmit: jest.fn()}));
jest.mock("@/lib/revamp/reviewer-access-code", () => ({reviewerPermissionsEnabled: jest.fn(() => false)}));
jest.mock("../unused-quest-funding", () => ({UnusedQuestFunding: () => <section aria-label="Unused quest funding"/>}));
jest.mock("../reward-pool-management", () => ({
  RewardPoolManagement: jest.fn(({children}: {children?: React.ReactNode}) => <>{children}</>),
}));
jest.mock("@/lib/revamp/campaign-rewards", () => ({buildCampaignRewards: () => []}));
jest.mock("@ckb-ccc/connector-react", () => ({ccc: {hexFrom: (value: string) => value, numFrom: (value: number) => BigInt(value)}}));
jest.mock("ssri-ckboost/types", () => ({}));
jest.mock("@/lib/ckb/campaign-cells", () => ({}));
jest.mock("@/lib/ckb/protocol-cells", () => ({}));
jest.mock("@/lib/ckb/user-cells", () => ({}));
jest.mock("@/lib/services/user-service", () => ({}));
jest.mock("@/lib/utils/campaign-utils", () => ({}));
jest.mock("@/lib/utils/endorser-resolver", () => ({}));
jest.mock("../site-shell", () => ({RevampSiteShell: ({children}: {children: React.ReactNode}) => <>{children}</>}));
jest.mock("../contributor-transaction", () => ({ContributorTransactionDock: () => <div data-testid="transaction-dock"/>}));
jest.mock("../submission-review", () => ({
  SubmissionReviewPanel: ({campaignTypeId,onCampaignChanged,navigationPending,onViewDenied}:{
    campaignTypeId:string;onCampaignChanged:()=>void;navigationPending:boolean;onViewDenied:(hash:string)=>void
  }) =>
    <section aria-label="Review panel" data-campaign={campaignTypeId} aria-busy={navigationPending}>
      <button onClick={onCampaignChanged}>Confirm approval</button>
      <button onClick={()=>onViewDenied("0x"+"a".repeat(64))}>Revoke access</button>
    </section>,
}));
jest.mock("../contributor-rich-text", () => ({ContributorRichText: () => null}));
jest.mock("../contributor-quest", () => ({
  ContributorQuest: ({quest, expanded, onToggle, resultGuard}: {resultGuard?:string;quest:{quest_id:number};expanded:boolean;onToggle:()=>void}) =>
    <button data-result-guard={resultGuard} aria-expanded={expanded} onClick={onToggle}>Quest {quest.quest_id}</button>,
}));

type Phase = "upcoming" | "active" | "ending-soon" | "completed";
type CampaignState = ReturnType<typeof useContributorCampaign>;

function snapshot(phase: Phase, submitted: number[], accepted: number[] = [], overrides: Partial<CampaignState> = {}) {
  const now = Date.now(), day = 86400000;
  const quests = [0, 7].map(id => ({
    quest_id: id, accepted_submission_user_type_ids: accepted.includes(id) ? [viewerId] : [],
  }));
  const state = {
    campaign: {
      typeId: campaignId, title: "Test", rules: [], categories: [], difficulty: "easy", quests,
      staff_lock_hash_vec: [], endorser_lock_hash: viewerId,
      startDate: new Date(now + (phase === "upcoming" ? day : -3 * day)).toISOString(),
      endDate: new Date(now + (phase === "completed" ? -day : phase === "ending-soon" ? day : 3 * day)).toISOString(),
    },
    protocol: {protocol_config: {admin_lock_hash_vec: []}, campaigns_approved: [campaignId], endorsers_whitelist: []},
    identity: {
      lockHash: "0x" + "a".repeat(64), userTypeId: viewerId,
      user: {submission_records: [
        {campaign_type_id: viewerId, quest_id: 0},
        {campaign_type_id: campaignId, quest_id: 9},
        ...submitted.map(quest_id => ({campaign_type_id: campaignId, quest_id})),
      ]},
    },
    signer: {}, eligible: true, quests, contentErrors: {}, ...overrides,
  } as unknown as CampaignState;
  jest.mocked(useContributorCampaign).mockReturnValue(state);
  return state;
}

beforeEach(() => {
  mockSearch = new URLSearchParams("source=home");
  mockPush.mockClear();
  jest.mocked(RewardPoolManagement).mockClear();
});

const page = <ContributorCampaignPage campaignTypeId={campaignId}/>;
it("opens only confirmed results, preserves query filters and keeps owner actions away from participants",()=>{
  snapshot("completed",[0],[0]);
  const confirmed={results:{groups:[],rankings:[{name:"Player",id:viewerId,points:3n}]},failed:false,loading:false};
  jest.mocked(useCampaignResults).mockReturnValueOnce(confirmed).mockReturnValueOnce(confirmed);
  const view=render(<ContributorCampaignPage campaignTypeId={campaignId}/>);
  fireEvent.click(screen.getByRole("button",{name:"Results"}));
  expect(mockPush).toHaveBeenCalledWith(mockPath+"?source=home&tab=results",{scroll:false});
  mockSearch.set("tab","results");
  jest.mocked(useCampaignResults).mockReturnValueOnce(confirmed);
  view.rerender(<ContributorCampaignPage campaignTypeId={campaignId}/>);
  expect(screen.getByRole("table",{name:"Campaign rankings"})).toHaveTextContent("PlayerYou");
  expect(screen.queryByText(/Reclaim|Reopen|View submission$/)).toBeNull();
  jest.mocked(useCampaignResults).mockReturnValueOnce({results:null,failed:false,loading:false});
  view.rerender(<ContributorCampaignPage campaignTypeId={campaignId}/>);
  expect(screen.queryByText("Winner list")).toBeNull();
});
const action = () => within(screen.getByRole("complementary", {name: "Campaign details"})).getByRole("button");

it("keeps a direct Results link on its own loading view through wallet changes, without mounting Overview or Quests",()=>{
  mockSearch.set("tab","results");
  const member=snapshot("completed",[0],[0]);
  const query=jest.mocked(useCampaignResults);
  const loading={results:undefined,failed:undefined,loading:true};
  const confirmed={results:{groups:[],rankings:[{name:"Player",id:viewerId,points:3n}]},failed:false,loading:false};
  function expectChecking(){
    expect(screen.getByRole("heading",{name:"Test"})).toBeVisible();
    expect(screen.getByText("Completed")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("Checking campaign results…");
    expect(screen.getByRole("button",{name:"Overview"})).not.toHaveAttribute("aria-current");
    expect(screen.queryByRole("region",{name:"Campaign overview"})).toBeNull();
    expect(screen.queryByRole("complementary",{name:"Campaign details"})).toBeNull();
    expect(screen.queryByRole("button",{name:/^View quests$|^View my submissions$|^Quest 0$|^Results$/})).toBeNull();
    expect(screen.queryByRole("table",{name:"Campaign rankings"})).toBeNull();
  }
  try {
    jest.mocked(useContributorCampaign).mockReturnValue({...member,identity:null,accountLoading:true});
    query.mockReturnValue(loading);
    const view=render(page);
    const dock=screen.getByTestId("transaction-dock");
    expectChecking();
    jest.mocked(useContributorCampaign).mockReturnValue(member);
    query.mockReturnValue(confirmed);
    view.rerender(<ContributorCampaignPage campaignTypeId={campaignId}/>);
    expect(screen.getByRole("button",{name:"Results"})).toHaveAttribute("aria-current","page");
    expect(screen.getByRole("table",{name:"Campaign rankings"})).toHaveTextContent("PlayerYou");
    expect(screen.getByTestId("transaction-dock")).toBe(dock);
    jest.mocked(useContributorCampaign).mockReturnValue({...member,identity:null,accountLoading:true});
    query.mockReturnValue(loading);
    view.rerender(<ContributorCampaignPage campaignTypeId={campaignId}/>);
    expectChecking();
    expect(screen.getByTestId("transaction-dock")).toBe(dock);
    expect(mockPush).not.toHaveBeenCalled();
    query.mockReturnValue({results:null,failed:false,loading:false});
    view.rerender(<ContributorCampaignPage campaignTypeId={campaignId}/>);
    expect(screen.getByRole("region",{name:"Campaign overview"})).toBeVisible();
    expect(action()).toHaveAccessibleName("View quests");
  } finally {query.mockReturnValue({results:null,failed:false,loading:false});}
});

it("refreshes unverified claims on a published Results tab without navigating or exposing another winner's link",()=>{
  mockSearch.set("tab","results");
  const query=jest.mocked(useCampaignResults),reload=jest.fn();
  const member=snapshot("completed",[0],[0],{reload});
  const own={id:viewerId,name:"Member",rank:1,awards:["1 Point"],claimed:false};
  const other={...own,id:"0x"+"d".repeat(64),name:"Other",rank:2};
  const group={id:0,title:"Quest 1",winners:[own,other]};
  try {
    query.mockReturnValue({results:{groups:[group],rankings:[]},loading:false,failed:false});
    const view=render(page);
    expect(screen.queryByRole("link",{name:"Claim Points"})).toBeNull();
    fireEvent.click(screen.getByRole("button",{name:"Refresh results"}));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(mockPush).not.toHaveBeenCalled();
    query.mockReturnValue({results:undefined,loading:true,failed:undefined});
    view.rerender(<ContributorCampaignPage campaignTypeId={campaignId}/>);
    expect(screen.queryByRole("button",{name:"Refresh results"})).toBeNull();
    const winners=[{...own,pointsClaim:{campaignId,lockHash:member.identity!.lockHash}},
      {...other,pointsClaim:{campaignId,lockHash:"0x"+"e".repeat(64)}}];
    query.mockReturnValue({results:{groups:[{...group,winners}],rankings:[]},loading:false,failed:false});
    view.rerender(<ContributorCampaignPage campaignTypeId={campaignId}/>);
    expect(screen.getByRole("link",{name:"Claim Points"})).toHaveAttribute("href",`/revamp/rewards/qa/${campaignId}/token-claims?asset=points`);
    expect(screen.queryByRole("button",{name:"Refresh results"})).toBeNull();
    expect(screen.getByRole("button",{name:"Results"})).toHaveAttribute("aria-current","page");
  } finally {query.mockReturnValue({results:null,failed:false,loading:false});}
});

it("keeps owner funding hidden until results are verified and allows a read-only retry",()=>{
  const previous=process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
  const query=jest.mocked(useCampaignResults),reload=jest.fn();
  try {
    process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA="1";
    mockSearch.set("tab","results");
    const owner=organizerCampaign("completed",REWARD_QA_PROTOCOL,"0x"+"a".repeat(64));
    jest.mocked(useContributorCampaign).mockReturnValue({...owner,reload});
    jest.mocked(reviewerPermissionsEnabled).mockReturnValue(true);
    query.mockReturnValue({results:undefined,loading:true,failed:undefined});
    const view=render(page);
    const funding=()=>screen.queryByRole("region",{name:"Unused quest funding"});
    expect(funding()).toBeNull();
    expect(screen.queryByRole("complementary",{name:"Campaign details"})).toBeNull();
    query.mockReturnValue({results:null,loading:false,failed:true});
    view.rerender(<ContributorCampaignPage campaignTypeId={campaignId}/>);
    expect(funding()).toBeNull();
    expect(screen.queryByRole("region",{name:"Campaign overview"})).toBeNull();
    fireEvent.click(screen.getByRole("button",{name:"Retry"}));
    expect(reload).toHaveBeenCalledTimes(1);
    query.mockReturnValue({results:{groups:[],rankings:[]},loading:false,failed:false});
    view.rerender(<ContributorCampaignPage campaignTypeId={campaignId}/>);
    expect(funding()).toBeVisible();
  } finally {
    if(previous===undefined)delete process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
    else process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA=previous;
    jest.mocked(reviewerPermissionsEnabled).mockReturnValue(false);
    query.mockReturnValue({results:null,failed:false,loading:false});
  }
});

it.each(["checking","failed","published"] as const)("prevents new quest actions on an active schedule while results are %s", guard => {
  snapshot("active",[0]);
  const query = jest.mocked(useCampaignResults);
  query.mockReturnValue({
    results:guard === "published" ? {groups:[],rankings:[]} : null,
    loading:guard === "checking", failed:guard === "failed",
  });
  try {
    const view=render(<ContributorCampaignPage campaignTypeId={campaignId}/>);
    expect(action()).toHaveTextContent("View my submissions");
    mockSearch.set("tab","quests");
    view.rerender(<ContributorCampaignPage campaignTypeId={campaignId}/>);
    for (const id of [0,7]) expect(screen.getByRole("button",{name:"Quest "+id})).toHaveAttribute("data-result-guard",guard);
    expect(Boolean(screen.queryByRole("button",{name:"Results"}))).toBe(guard==="published");
    query.mockReturnValue({results:null,loading:false,failed:false});
    view.rerender(<ContributorCampaignPage campaignTypeId={campaignId}/>);
    expect(screen.getByRole("button",{name:"Quest 7"})).not.toHaveAttribute("data-result-guard");
  } finally {query.mockReturnValue({results:null,loading:false,failed:false});}
});

function organizerCampaign(phase: Phase, protocolHash: string, owner: string) {
  const hash = (letter: string) => "0x" + letter.repeat(64);
  const connected = (id: string) => "0x4c0000000c0000002c000000" + id.slice(2) + protocolHash.slice(2);
  const base = snapshot(phase, []);
  const state = {
    ...base,
    signer: {client:{addressPrefix:"ckt"}},
    campaign: {
      ...base.campaign, endorserName: "Unnamed Endorser",
      cell: {cellOutput: {
        lock: {hashType: "type", codeHash: hash("3"), args: connected(owner)},
        type: {hashType: "type", codeHash: hash("4"), args: connected(campaignId)},
      }},
    },
    protocolCell: {cellOutput: {type: {hash: () => protocolHash}, lock: {hashType: "type"}}},
    protocol: {
      ...base.protocol,
      protocol_config: {admin_lock_hash_vec: [], script_code_hashes: {
        ckb_boost_campaign_type_code_hash: hash("4"), ckb_boost_protocol_lock_code_hash: hash("3"),
      }},
      endorsers_whitelist: [
        {endorser_lock_hash: viewerId, endorser_name: "Different endorser"},
        {endorser_lock_hash: owner, endorser_name: "  "},
      ],
    },
  } as unknown as CampaignState;
  jest.mocked(useContributorCampaign).mockReturnValue(state);
  return state;
}

it.each([false, true])("hides all owner mutation links but keeps submissions for the reviewer campaign, concluded=%s", concluded => {
  const previous = process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
  try {
    process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA = "1";
    organizerCampaign("completed", REWARD_QA_PROTOCOL, "0x" + "a".repeat(64));
    jest.mocked(reviewerPermissionsEnabled).mockReturnValue(true);
    jest.mocked(useCampaignResults).mockReturnValueOnce({
      results: concluded ? {groups:[],rankings:[]} : null, failed:false, loading:false,
    });
    render(<ContributorCampaignPage campaignTypeId={pin.campaignTypeId}/>);
    expect(screen.queryByText(/Edit campaign|Manage campaign|Reopen campaign/)).toBeNull();
    expect(screen.queryByRole("region", {name:"Unused quest funding"})).toBeNull();
    expect(screen.getByRole("link", {name:"Submissions"})).toHaveAttribute("href", `/revamp/campaign/${pin.campaignTypeId}/review`);
  } finally {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
    else process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA = previous;
    jest.mocked(reviewerPermissionsEnabled).mockReturnValue(false);
  }
});

it.each([
  ["overview", "a", "1", true],
  ["results", "a", "1", true],
  ["results", "f", "1", false],
  ["results", "a", "0", false],
  ["quests", "a", "1", false],
  ["overview", "f", "1", false],
  ["overview", "a", "0", false],
] as const)("shows concluded campaign funding on %s for owner %s in QA %s only when eligible", (tab, owner, qa, visible) => {
  const previous = process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
  try {
    process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA = qa;
    mockSearch.set("tab", tab);
    organizerCampaign("completed", REWARD_QA_PROTOCOL, "0x" + owner.repeat(64));
    jest.mocked(reviewerPermissionsEnabled).mockReturnValue(true);
    jest.mocked(useCampaignResults).mockReturnValue({
      results:{groups:[],rankings:[]}, failed:false, loading:false,
    });
    render(page);
    expect(screen.queryAllByRole("region", {name:"Unused quest funding"})).toHaveLength(visible ? 1 : 0);
    if (qa === "1" && tab !== "quests") {
      // Even a non-owner can be the recorded recycler of a particular pool.
      expect(jest.mocked(RewardPoolManagement).mock.calls.at(-1)?.[0]).toMatchObject({
        actor: "0x" + "a".repeat(64), campaignId, protocolHash: REWARD_QA_PROTOCOL,
        standalone: tab === "results" && !visible,
      });
    } else if (tab === "quests") expect(RewardPoolManagement).not.toHaveBeenCalled();
    const workspace=screen.getByRole("navigation", {name:"Campaign sections"}).closest("[data-funding]");
    if (tab==="results") {
      expect(workspace).toHaveAttribute("data-funding", String(visible));
      expect(screen.queryAllByRole("complementary", {name:"Campaign details"})).toHaveLength(visible ? 1 : 0);
    } else {
      expect(workspace).toBeNull();
    }
    expect(screen.queryByText(/Reopen campaign/)).toBeNull();
  } finally {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
    else process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA = previous;
    jest.mocked(reviewerPermissionsEnabled).mockReturnValue(false);
    jest.mocked(useCampaignResults).mockReturnValue({results:null, failed:false, loading:false});
  }
});

it.each(["view", "edit"] as const)("shows read-only published results to an accepted %s reviewer and drops review links upon removal", permission => {
  const previous = process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
  const base = organizerCampaign("completed", REWARD_QA_PROTOCOL, "0x" + "f".repeat(64));
  const viewer = {id:viewerId, name:"Reviewer"};
  const winner = {...viewer, claimed:true, rank:0, awards:["1 Point"]};
  const results = {
    groups:[{id:1,title:"Quest 1",winners:[winner]}],
    rankings:[{...viewer,points:0n}],
  };
  try {
    process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA = "1";
    mockSearch.set("tab","results");
    jest.mocked(reviewerPermissionsEnabled).mockReturnValue(true);
    jest.mocked(useCampaignResults).mockReturnValue({results,failed:false,loading:false});
    const members=encodeCampaignReviewers([{lock:base.identity!.lockHash,permission,accepted:true}]);
    jest.mocked(useContributorCampaign).mockReturnValue({
      ...base,campaign:{...base.campaign!,staff_lock_hash_vec:members},
    });
    const view=render(page);
    expect(screen.getByRole("link",{name:"Submissions"})).toHaveAttribute("href",mockPath+"/review");
    expect(screen.getByRole("link",{name:"View submission"})).toHaveAttribute("href",mockPath+"/review?quest=1&winner="+viewerId);
    expect(screen.getByRole("table",{name:"Campaign rankings"})).toHaveTextContent("ReviewerYou0");
    expect(screen.getByRole("region",{name:"Winner list"})).toHaveTextContent("1 PointClaimed");
    expect(screen.queryByRole("region",{name:/Your award/})).toBeNull();
    expect(screen.queryByRole("complementary",{name:"Campaign details"})).toBeNull();
    expect(screen.queryByText(/Edit campaign|Reclaim|Reopen|Claim Points/)).toBeNull();
    jest.mocked(useContributorCampaign).mockReturnValue(base);
    view.rerender(<ContributorCampaignPage campaignTypeId={campaignId}/>);
    expect(screen.queryByRole("link",{name:/^Submissions$|View submission/})).toBeNull();
    expect(screen.getByRole("region",{name:"Your award for Quest 1"})).toHaveTextContent("1 Point");
    expect(screen.queryByRole("complementary",{name:"Campaign details"})).toBeNull();
  } finally {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
    else process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA = previous;
    jest.mocked(reviewerPermissionsEnabled).mockReturnValue(false);
    jest.mocked(useCampaignResults).mockReturnValue({results:null, failed:false, loading:false});
  }
});

it("keeps Overview and Quests interactive while wallet and publication checks gate QA actions", () => {
  const active = organizerCampaign("active", REWARD_QA_PROTOCOL, "0x" + "a".repeat(64));
  const query = jest.mocked(useCampaignResults);
  jest.mocked(reviewerPermissionsEnabled).mockReturnValue(true);
  const setAccount = (loading:boolean) => jest.mocked(useContributorCampaign).mockReturnValue({
    ...active, contentLoading:true, accountLoading:loading, identity:loading ? null : active.identity,
  });
  try {
    setAccount(true);
    query.mockReturnValue({results:null,loading:false,failed:false});
    const view=render(page);
    const title=screen.getByRole("heading",{name:"Test"});
    const nav=screen.getByRole("navigation",{name:"Campaign sections"});
    const overview=within(nav).getByRole("button",{name:"Overview"});
    const quests=within(nav).getByRole("button",{name:"Quests"});
    const expectStableTabs=()=>{
      expect(screen.getByRole("navigation",{name:"Campaign sections"})).toBe(nav);
      expect(within(nav).getByRole("button",{name:"Overview"})).toBe(overview);
      expect(within(nav).getByRole("button",{name:"Quests"})).toBe(quests);
    };
    const pending=()=>{
      expectStableTabs();
      expect(screen.getByText("Checking campaign access…")).toBeInTheDocument();
      expect(screen.queryByRole("link",{name:/Manage campaign|Review submissions|Campaign permissions|Edit campaign|Submissions/})).toBeNull();
      expect(screen.queryByRole("button",{name:/Start quest|View quests/})).toBeNull();
    };
    pending();
    fireEvent.click(quests);
    expect(mockPush).toHaveBeenLastCalledWith(mockPath+"?source=home&tab=quests",{scroll:false});
    mockSearch.set("tab","quests");
    setAccount(false);
    query.mockReturnValue({results:undefined,loading:true,failed:undefined});
    view.rerender(<ContributorCampaignPage campaignTypeId={campaignId}/>);
    pending();
    expect(quests).toHaveAttribute("aria-current","page");
    expect(screen.getByText("Loading quest requirements…")).toBeInTheDocument();
    fireEvent.click(overview);
    expect(mockPush).toHaveBeenLastCalledWith(mockPath+"?source=home",{scroll:false});
    mockSearch.delete("tab");
    view.rerender(<ContributorCampaignPage campaignTypeId={campaignId}/>);
    pending();
    expect(overview).toHaveAttribute("aria-current","page");
    expect(screen.getByRole("region",{name:"Campaign overview"})).toBeVisible();
    query.mockReturnValue({results:null,loading:false,failed:false});
    view.rerender(<ContributorCampaignPage campaignTypeId={campaignId}/>);
    expectStableTabs();
    expect(screen.queryByText("Checking campaign access…")).toBeNull();
    expect(screen.getByRole("heading",{name:"Test"})).toBe(title);
    expect(screen.getByRole("link",{name:"Edit campaign"})).toBeVisible();
    expect(screen.queryByRole("link",{name:"Review submissions"})).toBeNull();
    expect(within(nav).getByRole("link",{name:"Submissions"})).toBeVisible();
    expect(screen.queryByRole("link",{name:/Manage campaign|Campaign permissions/})).toBeNull();
    setAccount(true);
    view.rerender(<ContributorCampaignPage campaignTypeId={campaignId}/>);
    pending();
  } finally {
    jest.mocked(reviewerPermissionsEnabled).mockReturnValue(false);
    query.mockReturnValue({results:null,loading:false,failed:false});
  }
});

it("switches only the content for Submissions, retains the standalone link and refreshes only changed data", async () => {
  const active = organizerCampaign("active", REWARD_QA_PROTOCOL, "0x" + "a".repeat(64));
  const reload=jest.fn();
  jest.mocked(useContributorCampaign).mockReturnValue({...active,contentLoading:true,reload});
  jest.mocked(reviewerPermissionsEnabled).mockReturnValue(true);
  try {
    const view=render(page);
    const title=screen.getByRole("heading",{name:"Test"});
    const edit=screen.getByRole("link",{name:"Edit campaign"});
    const submissions=screen.getByRole("link",{name:"Submissions"});
    const dock=screen.getByTestId("transaction-dock");
    expect(submissions).toHaveAttribute("href",mockPath+"/review");
    const switchTo=(next:string)=>{
      mockSearch.set("tab",next);
      view.rerender(<ContributorCampaignPage campaignTypeId={campaignId}/>);
    };
    fireEvent.click(submissions,{ctrlKey:true});
    expect(mockPush).not.toHaveBeenCalled();
    fireEvent.click(submissions);
    expect(mockPush).toHaveBeenCalledWith(mockPath+"?source=home&tab=submissions",{scroll:false});
    switchTo("submissions");
    expect(await screen.findByRole("region",{name:"Review panel"})).toHaveAttribute("data-campaign",campaignId);
    expect(submissions).toHaveAttribute("aria-current","page");
    expect(screen.getByRole("link",{name:"Edit campaign"})).toBe(edit);
    expect(screen.getByRole("heading",{name:"Test"})).toBe(title);
    expect(screen.getByTestId("transaction-dock")).toBe(dock);
    expect(screen.queryByRole("region",{name:"Campaign overview"})).toBeNull();
    expect(screen.queryByRole("complementary",{name:"Campaign details"})).toBeNull();
    fireEvent.click(screen.getByRole("button",{name:"Overview"}));
    expect(mockPush).toHaveBeenLastCalledWith(mockPath+"?source=home",{scroll:false});
    switchTo("overview");
    expect(screen.queryByRole("region",{name:"Review panel"})).toBeNull();
    expect(screen.getByRole("link",{name:"Submissions"})).toBe(submissions);
    expect(reload).not.toHaveBeenCalled();
    switchTo("submissions");
    fireEvent.click(await screen.findByRole("button",{name:"Confirm approval"}));
    expect(reload).not.toHaveBeenCalled();
    switchTo("quests");
    expect(reload).toHaveBeenCalledTimes(1);
    jest.mocked(useContributorCampaign).mockReturnValue({...active,contentLoading:true,reload,loading:true});
    switchTo("quests");
    expect(screen.getByRole("heading",{name:"Test"})).toBe(title);
    expect(screen.getByText("Refreshing campaign…")).toBeInTheDocument();
    jest.mocked(useContributorCampaign).mockReturnValue({...active,campaign:{...active.campaign!},contentLoading:true,reload});
    switchTo("overview");
    expect(screen.getByRole("heading",{name:"Test"})).toBe(title);
    expect(screen.queryByText("Refreshing campaign…")).toBeNull();
    expect(reload).toHaveBeenCalledTimes(1);
  } finally { jest.mocked(reviewerPermissionsEnabled).mockReturnValue(false); }
});

it("keeps a deep-linked queue pending with the tabs, and drops a revoked shortcut only for that snapshot",async()=>{
  mockSearch.set("tab","submissions");
  const active={...organizerCampaign("active",REWARD_QA_PROTOCOL,"0x"+"a".repeat(64)),contentLoading:true};
  const read=jest.mocked(useContributorCampaign);
  jest.mocked(reviewerPermissionsEnabled).mockReturnValue(true);
  try {
    read.mockReturnValue({...active,accountLoading:true});
    const view=render(page);
    const nav=screen.getByRole("navigation",{name:"Campaign sections"});
    const panel=await screen.findByRole("region",{name:"Review panel"});
    expect(panel).toHaveAttribute("aria-busy","true");
    expect(within(nav).queryByRole("link",{name:"Submissions"})).toBeNull();
    read.mockReturnValue(active);
    const rerender=()=>view.rerender(<ContributorCampaignPage campaignTypeId={campaignId}/>);
    rerender();
    expect(panel).toHaveAttribute("aria-busy","false");
    expect(within(nav).getByRole("link",{name:"Submissions"})).toHaveAttribute("aria-current","page");
    fireEvent.click(within(panel).getByText("Revoke access"));
    expect(within(nav).queryByRole("link",{name:"Submissions"})).toBeNull();
    read.mockReturnValue({...active,identity:{...active.identity!}});
    rerender();
    expect(within(nav).getByRole("link",{name:"Submissions"})).toBeVisible();
  } finally { jest.mocked(reviewerPermissionsEnabled).mockReturnValue(false); }
});

it("opens the active QA editor directly without duplicate management links", () => {
  const active = organizerCampaign("active", REWARD_QA_PROTOCOL, "0x" + "a".repeat(64));
  jest.mocked(useContributorCampaign).mockReturnValue({...active,contentLoading:true});
  jest.mocked(reviewerPermissionsEnabled).mockReturnValue(true);
  try {
    const view=render(page);
    expect(screen.getByRole("link",{name:"Edit campaign"})).toHaveAttribute("href",mockPath+"/edit");
    expect(screen.queryByRole("link",{name:/Manage campaign|Campaign permissions/})).toBeNull();
    expect(screen.getByRole("link",{name:"Submissions"})).toHaveAttribute("href",mockPath+"/review");
    expect(screen.getByRole("button",{name:"Quests"})).toBeVisible();
    jest.mocked(useContributorCampaign).mockReturnValue({...active,identity:{...active.identity!,lockHash:viewerId as `0x${string}`}});
    view.rerender(<ContributorCampaignPage campaignTypeId={campaignId}/>);
    expect(screen.queryByRole("link",{name:"Edit campaign"})).toBeNull();
  } finally {
    jest.mocked(reviewerPermissionsEnabled).mockReturnValue(false);
  }
});

it.each([
  {permission:"view", accepted:true, links:{"View campaign settings":"/manage", "Submissions":"/review"}},
  {permission:"view", accepted:false, links:{"Campaign permissions":"/reviewers"}},
  {permission:"edit", accepted:false, links:{"Campaign permissions":"/reviewers"}},
  {permission:"edit", accepted:true, links:{"Edit campaign":"/edit", "Submissions":"/review"}},
] as const)("shows active campaign links for reviewer permission $permission (accepted: $accepted)", ({permission, accepted, links}) => {
  const active = organizerCampaign("active", REWARD_QA_PROTOCOL, "0x" + "f".repeat(64));
  const members = encodeCampaignReviewers([{lock:active.identity!.lockHash, permission, accepted}]);
  jest.mocked(useContributorCampaign).mockReturnValue({
    ...active, contentLoading:true, campaign:{...active.campaign!,staff_lock_hash_vec:members},
  });
  jest.mocked(reviewerPermissionsEnabled).mockReturnValue(true);
  try {
    render(page);
    const actions = screen.getAllByRole("link",{name:/^(Edit campaign|Manage campaign|View campaign settings|View my permissions|Campaign permissions|(?:View |Review )?Submissions)$/i});
    expect(actions).toHaveLength(Object.keys(links).length);
    for (const [name, path] of Object.entries(links)) {
      expect(screen.getByRole("link",{name})).toHaveAttribute("href",mockPath+path);
    }
  } finally { jest.mocked(reviewerPermissionsEnabled).mockReturnValue(false); }
});

it("keeps the public tabs in place and shows View access only for the current authorized wallet", async () => {
  const active=organizerCampaign("active",REWARD_QA_PROTOCOL,"0x"+"f".repeat(64));
  const members=encodeCampaignReviewers([{lock:active.identity!.lockHash,permission:"view",accepted:true}]);
  const reviewer={...active,campaign:{...active.campaign!,staff_lock_hash_vec:members}};
  const read=jest.mocked(useContributorCampaign);
  const publication=jest.mocked(useCampaignResults);
  jest.mocked(reviewerPermissionsEnabled).mockReturnValue(true);
  try {
    read.mockReturnValue({...reviewer,accountLoading:true});
    const view=render(page);
    const nav=screen.getByRole("navigation",{name:"Campaign sections"});
    const overview=within(nav).getByRole("button",{name:"Overview"});
    const quests=within(nav).getByRole("button",{name:"Quests"});
    const rerender=()=>view.rerender(<ContributorCampaignPage campaignTypeId={campaignId}/>);
    const noAccess=()=>expect(screen.queryByRole("link",{name:/campaign settings|permissions|submissions|manage campaign|edit campaign/i})).toBeNull();
    noAccess();
    read.mockReturnValue(reviewer);
    publication.mockReturnValue({results:undefined,loading:true,failed:undefined});
    rerender();
    noAccess();
    publication.mockReturnValue({results:null,loading:false,failed:false});
    rerender();
    expect(within(nav).getByRole("button",{name:"Overview"})).toBe(overview);
    expect(within(nav).getByRole("button",{name:"Quests"})).toBe(quests);
    expect(screen.queryByRole("link",{name:/Manage campaign|Campaign permissions|Edit campaign|View submissions|Review submissions/})).toBeNull();
    const settings=within(screen.getByRole("region",{name:"Campaign overview"}));
    expect(settings.getByRole("link",{name:"View campaign settings"})).toHaveAttribute("href",mockPath+"/manage");
    const submissions=within(nav).getByRole("link",{name:"Submissions"});
    expect(submissions).toHaveAttribute("href",mockPath+"/review");
    fireEvent.click(submissions);
    expect(mockPush).toHaveBeenLastCalledWith(mockPath+"?source=home&tab=submissions",{scroll:false});
    mockSearch.set("tab","submissions");
    rerender();
    expect(await screen.findByRole("region",{name:"Review panel"})).toBeVisible();
    expect(submissions).toHaveAttribute("aria-current","page");
    expect(screen.queryByRole("link",{name:"View campaign settings"})).toBeNull();
    mockSearch.delete("tab");
    read.mockReturnValue(active);
    rerender();
    noAccess();
    expect(overview).toHaveAttribute("aria-current","page");
  } finally {
    jest.mocked(reviewerPermissionsEnabled).mockReturnValue(false);
    publication.mockReturnValue({results:null,loading:false,failed:false});
  }
});

it("keeps the permissions route but no management link for a View reviewer on a fixed campaign", () => {
  const base=organizerCampaign("completed",REWARD_QA_PROTOCOL,"0x"+"f".repeat(64));
  const staff=encodeCampaignReviewers([{lock:base.identity!.lockHash,permission:"view",accepted:true}]);
  jest.mocked(useContributorCampaign).mockReturnValue({...base,campaign:{...base.campaign!,staff_lock_hash_vec:staff}});
  jest.mocked(reviewerPermissionsEnabled).mockReturnValue(true);
  try {
    render(<ContributorCampaignPage campaignTypeId={pin.campaignTypeId}/>);
    const root="/revamp/campaign/"+pin.campaignTypeId;
    expect(screen.getByRole("link",{name:"Submissions"})).toHaveAttribute("href",root+"/review");
    expect(screen.getByRole("link",{name:"View my permissions"})).toHaveAttribute("href",root+"/reviewers");
    expect(screen.queryByRole("link",{name:/Manage campaign|Edit campaign|View campaign settings/})).toBeNull();
  } finally { jest.mocked(reviewerPermissionsEnabled).mockReturnValue(false); }
});

it("keeps the editor hidden while checking a closed campaign, including failed reads and published results", () => {
  mockSearch.set("tab", "results");
  const closed = organizerCampaign("completed", REWARD_QA_PROTOCOL, "0x" + "a".repeat(64));
  jest.mocked(reviewerPermissionsEnabled).mockReturnValue(true);
  const query = jest.mocked(useCampaignResults);
  const edit = () => screen.queryByRole("link", {name: "Edit campaign"});
  try {
    query.mockReturnValue({results:undefined, loading:true, failed:undefined});
    const view = render(page);
    expect(screen.getAllByText("Checking campaign results…")).toHaveLength(1);
    expect(edit()).toBeNull();
    expect(screen.queryByText("Manage campaign")).toBeNull();
    query.mockReturnValue({results:null, loading:false, failed:true});
    view.rerender(<ContributorCampaignPage campaignTypeId={campaignId}/>);
    expect(screen.getByText("Retry")).toBeVisible();
    expect(edit()).toBeNull();
    query.mockReturnValue({results:{groups:[], rankings:[]}, loading:false, failed:false});
    view.rerender(<ContributorCampaignPage campaignTypeId={campaignId}/>);
    expect(screen.getByText("Campaign results")).toBeVisible();
    expect(screen.getByText(/^Submissions closed on .* at \d{2}:\d{2} \(UTC[+-]\d{2}:\d{2}\)\.$/)).toBeVisible();
    expect(edit()).toBeNull();
    jest.mocked(useContributorCampaign).mockReturnValue({...closed,contentLoading:true});
    query.mockReturnValue({results:null, loading:false, failed:false});
    view.rerender(<ContributorCampaignPage campaignTypeId={campaignId}/>);
    expect(edit()).toHaveAttribute("href", mockPath+"/edit");
  } finally {
    jest.mocked(reviewerPermissionsEnabled).mockReturnValue(false);
    query.mockReturnValue({results:null, loading:false, failed:false});
  }
});

it("uses the verified organizer for Created by and ignores legacy endorsement placeholders", () => {
  const owner = "0x" + "f".repeat(64);
  organizerCampaign("active", "0x" + "9".repeat(64), owner);
  render(page);
  expect(screen.getByText("Unnamed organizer")).toHaveAttribute("title", "Organizer lock hash: " + owner);
  expect(screen.queryByText("Unnamed Endorser")).not.toBeInTheDocument();
  expect(screen.queryByText("Different endorser")).not.toBeInTheDocument();
});

it("shows the submission window for each campaign phase independently of participation", () => {
  const {campaign: upcoming} = snapshot("upcoming", []);
  const {rerender} = render(page);
  const banner = () => within(screen.getByRole("status"));
  expect(banner().getByText("Quest submissions open soon")).toBeVisible();
  expect(banner().getByText(`You can start submitting quests on ${formatCampaignDeadline(upcoming!.startDate)}.`)).toBeVisible();
  const breadcrumb = within(screen.getByRole("navigation", {name: "Breadcrumb"}));
  expect(breadcrumb.getByRole("link", {name: "Campaigns"})).toHaveAttribute("href", "/revamp");
  expect(breadcrumb.getByText("Test")).toBeVisible();

  const {campaign: active} = snapshot("active", [0]);
  rerender(<ContributorCampaignPage campaignTypeId={campaignId}/>);
  expect(banner().getByText("Quest submissions are open")).toBeVisible();
  expect(banner().getByText(`Submit each quest separately by ${formatCampaignSchedule(active!.endDate)}.`)).toBeVisible();

  const {campaign: completed} = snapshot("completed", [0]);
  rerender(<ContributorCampaignPage campaignTypeId={campaignId}/>);
  expect(banner().getByText("Quest submissions are closed")).toBeVisible();
  expect(banner().getByText(`The submission window ended on ${formatCampaignSchedule(completed!.endDate)}.`)).toBeVisible();
});

it.each<[Phase, number[], number[], string, string, number]>([
  ["upcoming", [], [], "View quests", "secondary", 0],
  ["active", [], [], "Start quest", "primary", 0],
  ["active", [0, 0], [], "Continue on quest", "primary", 7],
  ["active", [0, 7], [], "View my submissions", "secondary", 0],
  ["completed", [], [], "View quests", "secondary", 0],
  ["completed", [7], [], "View my submissions", "secondary", 7],
  ["ending-soon", [], [0], "Continue on quest", "primary", 7],
  ["active", [7], [0], "View my submissions", "secondary", 0],
])("%s with submissions %j and acceptances %j opens the appropriate quest", (phase, submitted, accepted, label, variant, target) => {
  snapshot(phase, submitted, accepted);
  const {rerender} = render(page);
  expect(action()).toHaveAccessibleName(label);
  expect(action()).toHaveAttribute("data-variant", variant);
  fireEvent.click(action());
  expect(mockPush).toHaveBeenCalledWith(mockPath + "?source=home&tab=quests", {scroll: false});
  mockSearch = new URLSearchParams("source=home&tab=quests");
  rerender(<ContributorCampaignPage campaignTypeId={campaignId}/>);
  expect(screen.getByRole("button", {name: "Quest " + target})).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByRole("button", {name: "Quest " + target})).toHaveFocus();
  expect(screen.queryByRole("button", {name: label})).toBeNull();
});

it("keeps a visitor's selected quest during connection, a profile retry and reconnection",()=>{
  mockSearch=new URLSearchParams("tab=quests");
  snapshot("active",[],[],{identity:null,signer:undefined});
  const {rerender}=render(page);
  const second=screen.getByRole("button",{name:"Quest 7"});
  fireEvent.click(second);
  expect(second).toHaveFocus();
  for(const overrides of [
    {identity:null,accountLoading:true},
    {identity:null,accountError:"Retry"},
    {},
    {identity:null,signer:undefined},
    {},
  ]){
    snapshot("active",[],[],overrides);
    rerender(<ContributorCampaignPage campaignTypeId={campaignId}/>);
    expect(second).toHaveAttribute("aria-expanded","true");
  }
});

it("shows only the neutral action during a wallet switch or account read failure", () => {
  snapshot("active", [0, 7]);
  const {rerender} = render(page);
  expect(action()).toHaveAccessibleName("View my submissions");
  for (const overrides of [{accountLoading: true}, {accountError: "offline"}]) {
    snapshot("active", [0, 7], [], overrides);
    rerender(<ContributorCampaignPage campaignTypeId={campaignId}/>);
    expect(action()).toHaveAccessibleName("View quests");
  }
  snapshot("active", [], [], {identity: null, signer: undefined});
  rerender(<ContributorCampaignPage campaignTypeId={campaignId}/>);
  expect(action()).toHaveAccessibleName("Start quest");
});

it("shows the chain summary without a retry for missing legacy QA content, but retries transient errors", () => {
  const state = snapshot("active", [], [], {descriptionError:{missingQaDescription:true}, reload:jest.fn()});
  state.campaign!.shortDescription = "<b>Testnet summary</b>";
  const {rerender} = render(page);
  const overview = within(screen.getByRole("region", {name:"Campaign overview"}));
  expect(overview.getByText("<b>Testnet summary</b>")).toBeVisible();
  expect(overview.getByText(/The full description is unavailable/)).toBeVisible();
  expect(overview.queryByRole("button", {name:"Retry content"})).toBeNull();
  jest.mocked(useContributorCampaign).mockReturnValue({...state,descriptionError:"Request timed out."});
  rerender(<ContributorCampaignPage campaignTypeId={campaignId}/>);
  fireEvent.click(overview.getByRole("button", {name:"Retry content"}));
  expect(state.reload).toHaveBeenCalledTimes(1);
});
