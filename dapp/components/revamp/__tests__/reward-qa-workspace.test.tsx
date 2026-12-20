import reviewerTest from "@/config/reward-workflow-reviewer-test.json";
import mixedTest from "@/config/reward-workflow-mixed-test.json";
import {act,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {ccc} from "@ckb-ccc/connector-react";
import {RewardQaWorkspace} from "../reward-qa-workspace";
import {RevampThemeProvider} from "../theme";
import {reviewRewardQaDeadline,submitRewardQaDeadline} from "@/lib/revamp/reward-qa-deadline";
import {readRewardQaDeadlineReceipt,checkRewardQaDeadlineReceipt,clearRewardQaDeadlineReceipt} from "@/lib/revamp/reward-qa-receipt";
let mockSigner:unknown,mockSnapshot:unknown;const mockClient={},mockOpen=jest.fn(),mockPush=jest.fn();
jest.mock("@ckb-ccc/connector-react",()=>({ccc:{...jest.requireActual("@ckb-ccc/core"),useSigner:()=>mockSigner,useCcc:()=>({client:mockClient,open:mockOpen})}}));
jest.mock("next/navigation",()=>({useRouter:()=>({push:mockPush})}));
jest.mock("../site-shell",()=>({RevampSiteShell:({children}:{children:React.ReactNode})=><div>{children}</div>}));
jest.mock("@/lib/revamp/creation-access",()=>({useCreationAuthorization:()=>({snapshot:mockSnapshot,loading:false})}));
jest.mock("@/lib/revamp/reward-qa-scope",()=>({assertRewardQaScope:jest.fn(),REWARD_QA_PROTOCOL:`0x${"1".repeat(64)}`}));
jest.mock("@/lib/revamp/reward-qa-deadline",()=>({reviewRewardQaDeadline:jest.fn(),submitRewardQaDeadline:jest.fn()}));
jest.mock("@/lib/revamp/reward-qa-receipt",()=>({readRewardQaDeadlineReceipt:jest.fn(),checkRewardQaDeadlineReceipt:jest.fn(),clearRewardQaDeadlineReceipt:jest.fn()}));
const id=`0x${"2".repeat(64)}`,actor=`0x${"3".repeat(64)}`,hash=`0x${"4".repeat(64)}`;
const review={profileHash:"qa",campaignTypeId:id,campaignOutPoint:"before",campaignDataHex:"0x",protocolOutPoint:"protocol",protocolDataHex:"0x",signerLockHash:actor,newEndSeconds:"2000003600",title:"QA campaign",oldEndSeconds:"2000000000",followingQuestIds:[1]};
const receipt={version:1 as const,profileHash:"qa",actor,campaignTypeId:id,transactionHash:hash,newEndSeconds:"2000003600"};
function snapshot(){return {lockHash:actor,campaignData:{metadata:{title:"QA campaign"},ending_time:2000000000,status:4,quests:[{}],participants_count:3,total_completions:2},protocolData:{campaigns_approved:[id]},capabilities:{canCreateCampaign:true,canEditCampaign:true,canReviewSubmissions:true,roles:{admin:true,owner:false,organizer:false,staff:false}}};}
function mount(campaignTypeId:string|undefined=id){return render(<RevampThemeProvider><RewardQaWorkspace campaignTypeId={campaignTypeId}/></RevampThemeProvider>);}
beforeEach(()=>{jest.clearAllMocks();mockSigner={client:mockClient};mockSnapshot=snapshot();jest.mocked(reviewRewardQaDeadline).mockReturnValue(review);jest.mocked(readRewardQaDeadlineReceipt).mockReturnValue(null);});
test("connects an unconnected wallet without reading or signing a transaction",()=>{mockSigner=undefined;mockSnapshot=undefined;mount();fireEvent.click(screen.getByRole("button",{name:"Connect wallet"}));expect(mockOpen).toHaveBeenCalledTimes(1);expect(submitRewardQaDeadline).not.toHaveBeenCalled();});
test("reuses the existing edit/review routes and makes review a separate step before signing",()=>{
 mount();expect(screen.getByRole("link",{name:"Edit campaign & reviewers"})).toHaveAttribute("href",`/revamp/campaign/${id}/edit`);expect(screen.getByRole("link",{name:"Review & export submissions"})).toHaveAttribute("href",`/revamp/campaign/${id}/review`);
 fireEvent.change(screen.getByLabelText("New deadline"),{target:{value:"2033-05-18T12:00"}});fireEvent.click(screen.getByRole("button",{name:"Review deadline change"}));
 expect(screen.getByRole("dialog")).toBeInTheDocument();expect(screen.getByRole("button",{name:"Confirm & sign"})).toBeInTheDocument();expect(submitRewardQaDeadline).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole("button",{name:"Cancel"}));expect(screen.queryByRole("dialog")).not.toBeInTheDocument();expect(submitRewardQaDeadline).not.toHaveBeenCalled();
});
test("legacy reviewers can review but cannot extend or manage campaign settings",()=>{
 const value=snapshot();value.capabilities.canEditCampaign=false;value.capabilities.roles.admin=false;value.capabilities.roles.staff=true;mockSnapshot=value;mount();
 expect(screen.getByRole("link",{name:"Review & export submissions"})).toBeInTheDocument();expect(screen.queryByRole("link",{name:"Edit campaign & reviewers"})).not.toBeInTheDocument();expect(screen.queryByLabelText("New deadline")).not.toBeInTheDocument();
});
test("completed campaigns do not expose a reopening action",()=>{const value=snapshot();value.campaignData.status=5;mockSnapshot=value;mount();expect(screen.getByText(/deadline cannot be reopened/)).toBeInTheDocument();expect(screen.queryByLabelText("New deadline")).not.toBeInTheDocument();});
test("restores an unknown broadcast, blocks another signature and checks confirmation",async()=>{
 jest.mocked(readRewardQaDeadlineReceipt).mockReturnValue(receipt);jest.mocked(checkRewardQaDeadlineReceipt).mockResolvedValue({status:"pending",confirmations:2});mount();
 await waitFor(()=>expect(screen.getByRole("button",{name:"Check confirmation"})).toBeInTheDocument());expect(screen.getByLabelText("New deadline")).toBeDisabled();
 fireEvent.click(screen.getByRole("button",{name:"Check confirmation"}));await screen.findByText("Transaction pending · 2/6 confirmations.");expect(clearRewardQaDeadlineReceipt).not.toHaveBeenCalled();expect(submitRewardQaDeadline).not.toHaveBeenCalled();
});
test("an account change invalidates the in-flight signing scope and closes the old review",async()=>{
 let valid:(()=>boolean)|undefined,finish!:(value:ccc.Hex)=>void;
 jest.mocked(submitRewardQaDeadline).mockImplementation((_signer,_review,current)=>{valid=current;return new Promise(resolve=>{finish=resolve;});});
 const view=mount();fireEvent.change(screen.getByLabelText("New deadline"),{target:{value:"2033-05-18T12:00"}});fireEvent.click(screen.getByRole("button",{name:"Review deadline change"}));fireEvent.click(screen.getByRole("button",{name:"Confirm & sign"}));expect(valid?.()).toBe(true);
 mockSigner={client:mockClient};mockSnapshot=undefined;view.rerender(<RevampThemeProvider><RewardQaWorkspace campaignTypeId={id}/></RevampThemeProvider>);expect(valid?.()).toBe(false);expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
 await act(async()=>{finish(hash as ccc.Hex);});expect(screen.queryByText(/Transaction submitted/)).not.toBeInTheDocument();
});

describe("isolated V2 reviewer campaign", () => {
  const campaign = reviewerTest.campaignTypeId;
  test.each(["Admin", "Owner", "Edit", "View", "Pending", "Revoked"])("shows the live %s role without legacy pool actions", role => {
    const value = snapshot();
    const manages = role === "Admin" || role === "Owner";
    const reviews = manages || role === "Edit";
    const reads = reviews || role === "View";
    mockSnapshot = {...value, campaignTypeId: campaign, capabilities: {
      canManageStaff: manages, canReviewSubmissions: reviews, canViewSubmissions: reads, canEditCampaign: reviews,
      roles: {admin: role === "Admin", organizer: role === "Owner", owner: role === "Owner", staff: role === "Edit",
        reviewerPending: role === "Pending", reviewerView: ["View","Edit"].includes(role), reviewerEdit: role === "Edit"},
    }};
    mount(campaign);
    expect(screen.getByRole("link", {name: "Reward results"})).toHaveAttribute("href", `/revamp/rewards/qa/${campaign}/results`);
    const reviewerLink = screen.queryByRole("link", {name: role === "Pending" ? "View invitation" : "Campaign permissions"});
    if (role === "Revoked") expect(reviewerLink).toBeNull();
    else expect(reviewerLink).toHaveAttribute("href", `/revamp/campaign/${campaign}/reviewers`);
    if (reads) {
      expect(screen.getByRole("link", {name: reviews ? "Review & export submissions" : "View & export submissions"}))
        .toHaveAttribute("href", `/revamp/campaign/${campaign}/review`);
    } else expect(screen.queryByRole("link", {name: /export submissions/})).toBeNull();
    if (role === "Edit" || role === "View") expect(screen.getByText(`Reviewer · ${role}`)).toBeInTheDocument();
    expect(screen.queryByRole("link", {name: /Fund|Claim|Return unused|Reward reviewers|Edit campaign/})).toBeNull();
    expect(screen.queryByLabelText("New deadline")).toBeNull();
    expect(screen.getByText(/Only the accepted Edit reviewer/)).toBeInTheDocument();
    expect(submitRewardQaDeadline).not.toHaveBeenCalled();
  });

  test.each([true,false])("V2 mixed rewards use one claim route and only the owner can fund (owner %s)", owner => {
    const campaign = mixedTest.campaignTypeId;
    const value = snapshot();
    mockSnapshot = {...value, campaignTypeId:campaign, capabilities:{
      canEditCampaign:owner,canViewSubmissions:owner,canReviewSubmissions:owner,roles:{owner,organizer:owner},
    }};
    mount(campaign);
    expect(screen.getByRole("link",{name:/^Claim/})).toHaveAttribute("href",`/revamp/rewards/qa/${campaign}/token-claims?asset=points`);
    expect(screen.getByRole("link",{name:"Reward results"})).toHaveAttribute("href",`/revamp/rewards/qa/${campaign}/token-results?asset=points`);
    expect(screen.queryAllByRole("link",{name:/^Fund/})).toHaveLength(owner ? 2 : 0);
    expect(screen.queryAllByRole("link",{name:/export submissions/})).toHaveLength(owner ? 1 : 0);
    expect(screen.queryByRole("link",{name:/Return unused|Reward reviewers|Edit campaign/})).toBeNull();
    expect(screen.queryByLabelText("New deadline")).toBeNull();
  });
  test("V1 campaigns keep their separate reviewer, funding, claim and refund paths", () => {
    mount();
    for (const [name, path] of [["Reward reviewers", "reviewers"], ["Fund quest rewards", "funding"],
      ["Claim reward bonuses", "claims"], ["Return unused rewards", "refunds"]]) {
      expect(screen.getByRole("link", {name})).toHaveAttribute("href", `/revamp/rewards/qa/${id}/${path}`);
    }
  });
});
