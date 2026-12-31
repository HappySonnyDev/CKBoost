import "@testing-library/jest-dom";
import pin from "@/config/reward-workflow-reviewer-test.json";
import { ccc } from "@ckb-ccc/connector-react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { CampaignDataLike, UserDataLike } from "ssri-ckboost/types";
import { useSubmissionReview } from "@/lib/revamp/use-submission-review";
import { usePublishedCampaign } from "@/lib/revamp/use-campaign-results";
import { readReviewApprovalTime } from "@/lib/revamp/contributor-approval-time";
import { reviewerPermissionsEnabled } from "@/lib/revamp/reviewer-access-code";
import { SubmissionReviewPage, SubmissionReviewPanel, SubmissionReviewWorkspace } from "../submission-review";
import { formatCampaignDeadline } from "@/lib/revamp/campaign-discovery";
import { createDisplayNameRecord } from "@/lib/profile/profile-data";
import {planApprovalFunding} from "@/lib/revamp/review-funding-amounts";
import {currentReviewFunding} from "@/lib/revamp/submission-review-feedback";
import {markReviewedDeposit,returnAfterConfirmedDeposit,startReviewFunding,takeReviewFundingReturn} from "@/lib/revamp/submission-review-feedback";

const mockFetchSubmission = jest.fn();
let mockMutationBlock="";
jest.mock("@/lib/revamp/use-campaign-results",()=>({usePublishedCampaign:jest.fn(()=>false)}));
jest.mock("@/lib/revamp/use-campaign-mutation",()=>({useCampaignMutationBlock:()=>mockMutationBlock}));
jest.mock("../reward-conclusion-actions",()=>({__esModule:true,default:()=> <button>Conclude campaign</button>}));
jest.mock("../campaign-reopen", () => ({__esModule:true,default:() => <button>Extend deadline</button>}));
jest.mock("@/lib/revamp/review-funding-wallet", () => ({
  readReviewFundingWallet: async () => ({address:"ckt1test2rlz",native:50000000000n,token:0n,
    largest:50000000000n,fee:100000n,storage:15400000000n,change:6300000000n}),
}));
let mockSigner: ccc.Signer | undefined;
const mockOpenWallet = jest.fn();
jest.mock("@ckb-ccc/connector-react", () => ({ccc: {...jest.requireActual("@ckb-ccc/core"),
  useCcc: () => ({open: mockOpenWallet, signerInfo: mockSigner && {signer:mockSigner}})}}));
jest.mock("@/lib/services/udt-registry", () => ({udtRegistry: {getTokenByScriptHash: () => undefined}}));
jest.mock("@/lib/revamp/use-submission-review", () => ({useSubmissionReview: jest.fn()}));
jest.mock("@/lib/revamp/reviewer-access-code", () => ({reviewerPermissionsEnabled:jest.fn(() => false)}));
jest.mock("@/lib/revamp/contributor-approval-time", () => ({readReviewApprovalTime:jest.fn()}));
jest.mock("@/hooks/use-nostr-fetch", () => ({useNostrFetch: () => ({fetchSubmission: mockFetchSubmission})}));
jest.mock("../theme", () => ({useRevampTheme: () => ({theme: "dark", portalContainer: null})}));
jest.mock("../site-shell", () => ({RevampSiteShell: ({children}: {children: React.ReactNode}) => <>{children}</>}));
jest.mock("next/link",()=>({__esModule:true,default:({children,href,onNavigate,...props}:React.AriaAttributes & {children:React.ReactNode;href:string;onNavigate?:()=>void})=>
 <a {...props} href={href} onClick={event=>{event.preventDefault();onNavigate?.();}}>{children}</a>}));
jest.mock("@/lib/utils/campaign-utils", () => ({cellToCampaignDisplay: (cell: {outputData: CampaignDataLike}) => ({title: cell.outputData.metadata.title, shortDescription: "Campaign description", categories: ["Education"], difficulty: "easy", startDate: 1000, endDate: Number(cell.outputData.ending_time || 2) * 1000, endorserName: "Endorser"})}));
jest.mock("../ui", () => ({...jest.requireActual("../ui"), RevampSelect: ({label, value, options, onValueChange}: {label: string; value: string; options: {value: string; label: string}[]; onValueChange: (value: string) => void}) => <select aria-label={label} value={value} onChange={event => onValueChange(event.target.value)}>{options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select>}));

const campaignId = `0x${"aa".repeat(32)}`;
it("offers only the invitation route to a pending reviewer and hides it on loss of access", () => {
  const mocked = jest.mocked(useSubmissionReview);
  mocked.mockReturnValueOnce({dataset:null,access:"invited"} as ReturnType<typeof useSubmissionReview>);
  const page = render(<SubmissionReviewPage campaignTypeId={campaignId}/>);
  expect(screen.getByRole("link",{name:"View invitation"})).toHaveAttribute("href",`/revamp/campaign/${campaignId}/reviewers`);
  expect(screen.getByText(/before you can view or export submissions/)).toBeVisible();
  expect(screen.queryByRole("button",{name:/export|approve|accept|sign/i})).toBeNull();
  mocked.mockReturnValueOnce({dataset:null,access:"denied"} as ReturnType<typeof useSubmissionReview>);
  page.rerender(<SubmissionReviewPage campaignTypeId={campaignId}/>);
  expect(screen.queryByRole("link",{name:"View invitation"})).toBeNull();
  expect(screen.getByRole("heading",{name:"Review access required"})).toBeVisible();
});
const ada = `0x${"01".repeat(32)}`;
const bea = `0x${"02".repeat(32)}`;
const cam = `0x${"03".repeat(32)}`;
const dee = `0x${"04".repeat(32)}`;
const response = (userTypeId: string, questId: number, time: number) => ({userTypeId, campaign_type_id: campaignId, quest_id: questId, submission_timestamp: time, submission_content: `Proof from ${userTypeId}`});
const quest = (id: number, accepted: string[]) => ({quest_id: id, metadata: {title: id ? "Advanced analysis" : "Basic tutorial"}, points: 100, accepted_submission_user_type_ids: accepted, sub_tasks: [{title: "Proof", type: "text"}]});
const details = new Map([[ada, "Ada"], [bea, "Bea"], [cam, "Cam"], [dee, "Dee"]].map(([id, name]) => [id, {verification_data: {identity_verification_data: JSON.stringify({name})}} as unknown as UserDataLike]));
function fixture(single = false) {
  const campaign = {metadata: {title: "Build on CKB"}, quests: single ? [quest(0, [])] : [quest(0, [cam]), quest(1, [ada])]} as unknown as CampaignDataLike;
  const submissions = new Map(single ? [[0, [response(ada, 0, 1000)]]] : [[0, [response(ada, 0, 1000), response(bea, 0, 2000), response(cam, 0, 3000)]], [1, [response(ada, 1, 4000)]]]);
  const review = {dataset: {campaignData: campaign, submissions, userDetails: details, context: {campaignCell: {outputData: campaign}, capabilities: {isApproved: true,canReviewSubmissions:true,canViewSubmissions:true,canExportSubmissions:true}}}, access: "allowed", approval: null, approvalTimes: {}, error: null, refreshing: false, refresh: jest.fn(), approve: jest.fn(), authorizeExport:jest.fn(async()=>{}), checkConfirmation: jest.fn(), explorerBaseUrl: "https://example.com/"} as unknown as ReturnType<typeof useSubmissionReview>;
  return {campaign, review};
}

describe("embedded submission review", () => {
  const mocked = jest.mocked(useSubmissionReview);
  afterEach(() => {
    mocked.mockReset();
    mockOpenWallet.mockClear();
  });

  it("uses the authorized queue without a second header, page or navigation and hides stale data on revocation", () => {
    const {review} = fixture();
    mocked.mockReturnValue(review);
    const panel = render(<SubmissionReviewPanel campaignTypeId={campaignId}/>);
    expect(mocked).toHaveBeenCalledWith(campaignId);
    expect(screen.getByRole("region", {name: "Campaign submission review"})).toBeVisible();
    expect(screen.getByRole("button", {name: "Pending review (2)"})).toBeVisible();
    expect(screen.queryByRole("main")).toBeNull();
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(screen.queryByRole("heading", {name: "Build on CKB"})).toBeNull();

    const onViewDenied = jest.fn();
    mocked.mockReturnValue({...review, access: "denied", deniedViewer: ada});
    panel.rerender(<SubmissionReviewPanel campaignTypeId={campaignId} onViewDenied={onViewDenied}/>);
    expect(onViewDenied).toHaveBeenCalledWith(ada);
    expect(screen.getByRole("heading", {level: 2, name: "Review access required"})).toBeVisible();
    expect(screen.queryByRole("region", {name: "Campaign submission review"})).toBeNull();
    expect(screen.queryByRole("link", {name: /Back to campaign/})).toBeNull();
    expect(screen.queryByRole("button", {name: /export|approve/i})).toBeNull();
  });

  it("keeps a single embedded skeleton through access, scan and navigation, even when the queue resolves first", () => {
    const {review} = fixture();
    mocked.mockReturnValue({...review, dataset:null, access:"loading"});
    const panel = render(<SubmissionReviewPanel campaignTypeId={campaignId}/>);
    const status = screen.getByText("Loading submissions…");
    for (const access of ["scanning","allowed"] as const) {
      mocked.mockReturnValue({...review, access});
      panel.rerender(<SubmissionReviewPanel campaignTypeId={campaignId} navigationPending={access==="allowed"}/>);
      expect(screen.getByText("Loading submissions…")).toBe(status);
      expect(screen.queryByText(/Checking .*access|Review access is checked/i)).toBeNull();
      expect(screen.queryByRole("region", {name: "Campaign submission review"})).toBeNull();
    }
    panel.rerender(<SubmissionReviewPanel campaignTypeId={campaignId}/>);
    expect(screen.getByRole("region", {name: "Campaign submission review"})).toBeVisible();
    expect(status).not.toBeInTheDocument();
  });

  it("only announces access verification on the standalone page until the first check succeeds", () => {
    const {review} = fixture();
    mocked.mockReturnValue({...review, dataset:null, access:"loading"});
    const page = render(<SubmissionReviewPage campaignTypeId={campaignId}/>);
    expect(screen.getByRole("heading", {name:"Checking review access…"})).toBeVisible();
    expect(screen.queryByText("Loading submissions…")).toBeNull();
    const back = screen.getByRole("link", {name:/Back to campaign/});
    mocked.mockReturnValue({...review, dataset:null, access:"scanning"});
    page.rerender(<SubmissionReviewPage campaignTypeId={campaignId}/>);
    expect(screen.queryByText(/Checking .*access/i)).toBeNull();
    expect(screen.getByText("Loading submissions…")).toBeInTheDocument();
    expect(screen.getByRole("link", {name:/Back to campaign/})).toBe(back);
    expect(screen.queryByRole("button", {name:/export|approve/i})).toBeNull();
  });

  it("keeps wallet connection, invitation and retry states inside the panel", () => {
    const {review} = fixture();
    const unloaded = {...review, dataset: null};
    mocked.mockReturnValue({...unloaded, access: "loading"});
    const panel = render(<SubmissionReviewPanel campaignTypeId={campaignId}/>);
    expect(screen.getByText("Loading submissions…")).toBeInTheDocument();
    expect(screen.queryByRole("link", {name: /Back to campaign/})).toBeNull();
    mocked.mockReturnValue({...unloaded, access: "disconnected"});
    panel.rerender(<SubmissionReviewPanel campaignTypeId={campaignId}/>);
    fireEvent.click(screen.getByRole("button", {name: "Connect wallet"}));
    expect(mockOpenWallet).toHaveBeenCalledTimes(1);
    mocked.mockReturnValue({...unloaded, access: "invited"});
    panel.rerender(<SubmissionReviewPanel campaignTypeId={campaignId}/>);
    expect(screen.getByRole("link", {name: "View invitation"})).toHaveAttribute("href", `/revamp/campaign/${campaignId}/reviewers`);
    expect(screen.queryByRole("button", {name: /export|approve/i})).toBeNull();
    mocked.mockReturnValue({...unloaded, access: "error", error: "Review access check timed out."});
    panel.rerender(<SubmissionReviewPanel campaignTypeId={campaignId}/>);
    expect(screen.getByText("Review access check timed out.")).toBeVisible();
    expect(screen.queryByRole("link", {name: "View invitation"})).toBeNull();
    fireEvent.click(screen.getByRole("button", {name: "Try again"}));
    expect(review.refresh).toHaveBeenCalledWith(true);
  });

  it("notifies the shared campaign once for the current reviewer's confirmed approval only", () => {
    const {review} = fixture();
    review.dataset!.context.lockHash = dee;
    mocked.mockReturnValue(review);
    const changed = jest.fn();
    const panel = () => <SubmissionReviewPanel campaignTypeId={campaignId} onCampaignChanged={changed}/>;
    const view = render(panel());
    fireEvent.click(screen.getByRole("button", {name: "Refresh"}));
    const state = {questId: 0, userTypeIds: [ada]};
    review.approval = {...state, phase: "pending"};
    view.rerender(panel());
    review.approval = {...state, phase: "error", feedback: {result: "rejected", actorLockHash: dee, campaignTypeId: campaignId}};
    view.rerender(panel());
    review.approval = {...state, phase: "confirmed", feedback: {result: "approved", actorLockHash: bea, campaignTypeId: campaignId}};
    view.rerender(panel());
    expect(changed).not.toHaveBeenCalled();
    review.approval = {...state, phase: "confirmed", feedback: {result: "approved", actorLockHash: dee, campaignTypeId: campaignId}};
    view.rerender(panel());
    view.rerender(panel());
    expect(changed).toHaveBeenCalledTimes(1);
  });
});

describe("review workspace interactions", () => {
  it("shows a real deadline to View and only mounts reopening for an eligible Edit wallet on the independent QA deployment", async () => {
    const env = {...process.env};
    try {
      process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA="1";
      process.env.NEXT_PUBLIC_CKBOOST_ORGANIZER_AUTH_LOCK_HASHES=campaignId;
      jest.mocked(reviewerPermissionsEnabled).mockReturnValue(true);
      const {campaign, review}=fixture(true);
      const dataset=review.dataset!;
      campaign.ending_time=1_700_000_000;
      dataset.signer={client:{addressPrefix:"ckt"}} as ccc.Signer;
      const context=dataset.context;
      context.protocolCell={cellOutput:{type:{hash:()=>pin.protocolTypeHash}}} as ccc.Cell;
      Object.assign(context.campaignCell,{outPoint:{txHash:campaignId,index:0n},cellOutput:{lock:{codeHash:campaignId}}});
      context.capabilities.roles={...context.capabilities.roles,admin:false};
      context.capabilities.canEditCampaign=false;
      const workspace = () => <SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={review}/>;
      const view=render(workspace());
      const extend=()=>screen.queryByRole("button",{name:"Extend deadline"});
      expect(screen.getByText("Submissions closed")).toBeVisible();
      expect(screen.getByText(`The deadline was ${formatCampaignDeadline(Number(campaign.ending_time)*1000)}.`)).toBeVisible();
      expect(extend()).toBeNull();
      context.capabilities.canEditCampaign=true;
      view.rerender(workspace());
      expect(await screen.findByRole("button",{name:"Extend deadline"})).toBeVisible();
      process.env.NEXT_PUBLIC_CKBOOST_ORGANIZER_AUTH_LOCK_HASHES="";
      view.rerender(workspace());
      expect(extend()).toBeNull();
      process.env.NEXT_PUBLIC_CKBOOST_ORGANIZER_AUTH_LOCK_HASHES=campaignId;
      mockMutationBlock="Checking results";
      view.rerender(workspace());
      expect(extend()).toBeNull();
      mockMutationBlock="";
      jest.mocked(usePublishedCampaign).mockReturnValueOnce(true);
      view.rerender(workspace());
      expect(screen.getByText("Concluded")).toBeVisible();
      expect(screen.queryByText("Submissions closed")).toBeNull();
      expect(extend()).toBeNull();
      expect(screen.queryByRole("button",{name:"Approve"})).toBeNull();
      process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA="0";
      view.rerender(workspace());
      expect(extend()).toBeNull();
    } finally {
      mockMutationBlock="";
      jest.mocked(reviewerPermissionsEnabled).mockReturnValue(false);
      for (const key of ["NEXT_PUBLIC_CKBOOST_ISOLATED_QA","NEXT_PUBLIC_CKBOOST_ORGANIZER_AUTH_LOCK_HASHES"]) {
        if (env[key] === undefined) delete process.env[key];
        else process.env[key]=env[key];
      }
    }
  });
  it("shows the profile portrait and copies only the selected contributor's full address, with a manual fallback", async () => {
    const previous=Object.getOwnPropertyDescriptor(navigator,"clipboard");
    const writeText=jest.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(Error("Blocked"));
    Object.defineProperty(navigator,"clipboard",{value:{writeText},configurable:true});
    try {
      const {campaign,review}=fixture(true);
      const first="ckt1"+"q".repeat(90)+"9x4k", second="ckt1"+"x".repeat(90)+"9x4k";
      review.dataset!.submissions=new Map([[0,[{...response(ada,0,1000),walletAddress:first},{...response(bea,0,2000),walletAddress:second}]]]);
      review.dataset!.userDetails=new Map(details).set(ada,{...details.get(ada)!,profile_data:[createDisplayNameRecord("Ada Liu","kai")]});
      const {container}=render(<SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={review}/>);
      expect(await screen.findByRole("heading",{name:"Ada Liu"})).toBeVisible();
      expect(container.querySelector('img[src*="kai-studio-headphones"]')).toBeInTheDocument();
      const copy=()=>screen.getByRole("button",{name:"Copy contributor wallet address"});
      fireEvent.click(copy());
      expect(await screen.findByText("Copied")).toBeVisible();
      expect(writeText).toHaveBeenLastCalledWith(first);
      fireEvent.click(within(screen.getByRole("list",{name:"Contributors"})).getByText("Bea"));
      expect(screen.queryByText("Copied")).toBeNull();
      fireEvent.click(copy());
      expect(await screen.findByText(second)).toBeVisible();
      expect(writeText).toHaveBeenLastCalledWith(second);
      expect(review.approve).not.toHaveBeenCalled();
    } finally {
      if(previous)Object.defineProperty(navigator,"clipboard",previous);
      else Reflect.deleteProperty(navigator,"clipboard");
    }
  });
  it.each([false, true])("returns to verified results from submissions, including early publication, edit=%s", edit => {
    const {campaign,review}=fixture(true);
    const {context}=review.dataset!;
    context.capabilities.canReviewSubmissions=edit;
    context.capabilities.canEditCampaign=edit;
    campaign.ending_time=Math.ceil(Date.now()/1000)+3600;
    const workspace=()=> <SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={review}/>;
    const page=render(workspace());
    const results=()=>within(screen.getByRole("navigation",{name:"Campaign pages"})).queryByRole("link",{name:"Results"});
    expect(results()).toBeNull();
    jest.mocked(usePublishedCampaign).mockImplementationOnce((_client,_protocol,cell)=>cell===context.campaignCell);
    jest.mocked(reviewerPermissionsEnabled).mockReturnValue(true);
    try {
      page.rerender(workspace());
      expect(results()).toHaveAttribute("href",`/revamp/campaign/${campaignId}?tab=results`);
      expect(screen.getByRole("link",{name:"Submissions"})).toHaveAttribute("aria-current","page");
      expect(screen.queryByRole("link",{name:/Top up/})).toBeNull();
      expect(screen.queryByRole("button",{name:/^Approve\b/})).toBeNull();
      expect(screen.getByRole("button",{name:"Export Quest 1"})).toBeEnabled();
      page.rerender(workspace());
      expect(results()).toBeNull();
    } finally {
      jest.mocked(reviewerPermissionsEnabled).mockReturnValue(false);
    }
  });
  it("uses the verified pool status for the review header even when there were no winners", () => {
    const {campaign,review}=fixture(true);
    campaign.ending_time=1;
    review.dataset!.submissions=new Map();
    const workspace=()=> <SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={review}/>;
    const page=render(workspace());
    expect(screen.queryByText("Concluded")).toBeNull();
    jest.mocked(usePublishedCampaign).mockReturnValueOnce(true);
    page.rerender(workspace());
    expect(screen.getByText("Concluded")).toBeVisible();
    expect(screen.getByRole("link",{name:"Results"})).toHaveAttribute("href",`/revamp/campaign/${campaignId}?tab=results`);
    expect(screen.getByText("No pending submissions")).toBeVisible();
  });
  it.each(["owner", "admin", "reviewerView", "reviewerEdit"])("restricts the reviewer campaign to Edit closure, role=%s", async role => {
    const previous=process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
    try {
      process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA="1";
      jest.mocked(reviewerPermissionsEnabled).mockReturnValue(true);
      const {campaign, review}=fixture(true);
      const context=review.dataset!.context;
      context.protocolCell={cellOutput:{type:{hash:()=>pin.protocolTypeHash}}} as ccc.Cell;
      context.capabilities.roles={...context.capabilities.roles, [role]: true};
      context.capabilities.canEditCampaign=role!=="reviewerView";
      campaign.ending_time=1;
      const workspace = () => <SubmissionReviewWorkspace campaignTypeId={pin.campaignTypeId} campaign={campaign} review={review}/>;
      const view=render(workspace());
      expect(screen.queryByRole("button",{name:/^Approve\b/})).toBeNull();
      expect(screen.queryByRole("link",{name:/Top up/})).toBeNull();
      expect(screen.getByRole("button",{name:"Export Quest 1"})).toBeEnabled();
      review.dataset!.submissions=new Map();
      view.rerender(workspace());
      if (role==="reviewerEdit") expect(await screen.findByText("Conclude campaign")).toBeVisible();
      else {
        expect(screen.queryByText("Conclude campaign")).toBeNull();
        expect(screen.getByRole("link",{name:/Reward results/})).toHaveAttribute("href",`/revamp/rewards/qa/${pin.campaignTypeId}/results`);
      }
    } finally {
      if(previous===undefined)delete process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
      else process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA=previous;
      jest.mocked(reviewerPermissionsEnabled).mockReturnValue(false);
    }
  });
  it("keeps exports available while hiding approval and top-up after conclusion",async()=>{
    const {campaign,review}=fixture(true);
    mockMutationBlock="Campaign concluded.";
    jest.mocked(reviewerPermissionsEnabled).mockReturnValue(true);
    review.dataset!.context.capabilities.canEditCampaign=true;
    try {
      render(<SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={review}/>);
      expect(await screen.findByText("Campaign concluded.")).toBeVisible();
      expect(screen.queryByRole("button",{name:/^Approve\b/})).not.toBeInTheDocument();
      expect(screen.queryByRole("link",{name:/Top up/})).not.toBeInTheDocument();
      expect(screen.getByRole("button",{name:"Export Quest 1"})).toBeEnabled();
    } finally {
      mockMutationBlock="";jest.mocked(reviewerPermissionsEnabled).mockReturnValue(false);
    }
  });
  it("only opens a linked winner in the approved queue of the current campaign",async()=>{
    const {campaign,review}=fixture();
    window.history.replaceState(null,"","?quest=0&winner="+cam);
    try {
      render(<SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={review}/>);
      expect(await screen.findByRole("heading",{name:"Cam"})).toBeVisible();
      expect(screen.queryByRole("heading",{name:"Ada"})).toBeNull();
      expect(review.approve).not.toHaveBeenCalled();
    } finally { window.history.replaceState(null,"","/"); }
  });
  it("gates the QA conclusion entry on deadline, all submissions, and edit access",async()=>{
    const previous=process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
    try {
      process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA="1";
      const {campaign,review}=fixture();
      const access=review.dataset!.context.capabilities;
      access.canEditCampaign=true;campaign.ending_time=1;
      const workspace=()=> <SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={review}/>;
      const view=render(workspace());
      const entry=()=>screen.queryByText("Conclude campaign");
      expect(entry()).toBeNull();
      review.dataset!.submissions=new Map();
      campaign.ending_time=Math.ceil(Date.now()/1000)+120;
      view.rerender(workspace());expect(entry()).toBeNull();
      campaign.ending_time=1;access.canEditCampaign=false;
      view.rerender(workspace());expect(entry()).toBeNull();
      access.canEditCampaign=true;
      view.rerender(workspace());await screen.findByText("Conclude campaign");
      process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA="0";
      view.rerender(workspace());expect(entry()).toBeNull();
    } finally {
      if(previous===undefined)delete process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
      else process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA=previous;
    }
  });
  it("moves a closed campaign to Approved once, after its last confirmed approval", async () => {
    const previous = process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
    process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA = "1";
    try {
      const {campaign,review} = fixture(true);
      campaign.ending_time = 1;
      review.dataset!.context.lockHash = dee;
      review.dataset!.context.capabilities.canEditCampaign = true;
      const workspace = () => <SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={review}/>;
      const page = render(workspace());
      const button = (name:string) => screen.getByRole("button",{name});
      expect(button("Pending review (1)")).toHaveAttribute("aria-pressed","true");
      expect(screen.queryByText("Conclude campaign")).toBeNull();
      expect(await screen.findByText(`Proof from ${ada}`)).toBeVisible();
      expect(button("Approve")).toBeEnabled();
      fireEvent.click(button("Approve"));
      expect(review.approve).toHaveBeenCalledTimes(1);
      review.approval = {phase:"confirming",questId:0,userTypeIds:[ada]};
      page.rerender(workspace());
      expect(button("Pending review (1)")).toHaveAttribute("aria-pressed","true");
      campaign.quests = [quest(0,[ada])] as unknown as CampaignDataLike["quests"];
      review.approval = {phase:"confirmed",questId:0,userTypeIds:[ada],
        feedback:{result:"approved",actorLockHash:dee,campaignTypeId:campaignId}};
      page.rerender(workspace());
      expect(button("Approved (1)")).toHaveAttribute("aria-pressed","true");
      expect(await screen.findByText("Conclude campaign")).toBeVisible();
      expect(await screen.findByText(`Proof from ${ada}`)).toBeVisible();
      expect(screen.queryByRole("button",{name:"Approve"})).toBeNull();
      fireEvent.click(button("Pending review (0)"));
      page.rerender(workspace());
      expect(screen.getByText("No pending submissions")).toBeVisible();
      expect(review.approve).toHaveBeenCalledTimes(1);
    } finally {
      if (previous === undefined) delete process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
      else process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA = previous;
    }
  });
  it("closes at the exact deadline without losing the open response or waiting for the next minute", async () => {
    jest.useFakeTimers();
    try {
      const {campaign,review} = fixture(true);
      const end = Date.parse("2026-11-18T09:00:00Z");
      campaign.ending_time = end / 1000;
      jest.setSystemTime(end - 500);
      render(<SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={review}/>);
      await act(async () => { jest.advanceTimersByTime(499); });
      expect(screen.queryByText("Submissions closed")).toBeNull();
      await act(async () => { jest.advanceTimersByTime(1); });
      expect(screen.getByText("Submissions closed")).toBeVisible();
      expect(screen.getByText(`Proof from ${ada}`)).toBeVisible();
      expect(screen.getByRole("button",{name:"Approve"})).toBeEnabled();
      expect(review.approve).not.toHaveBeenCalled();
    } finally { jest.useRealTimers(); }
  });

  it.each([false,true])("keeps the newly approved contributor selected over an older approval (batch = %s)", async batch => {
    const {campaign,review} = fixture(true);
    campaign.ending_time = 1;
    review.dataset!.context.lockHash = dee;
    campaign.quests[0].accepted_submission_user_type_ids = [ada];
    review.dataset!.submissions.set(0,[response(ada,0,1000),response(bea,0,2000),...(batch?[response(cam,0,3000)]:[])]);
    const workspace = () => <SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={review}/>;
    const page = render(workspace());
    const selected = batch ? cam : bea;
    if (batch) fireEvent.click(screen.getByRole("button",{name:/Cam/}));
    expect(await screen.findByText(`Proof from ${selected}`)).toBeVisible();
    const userTypeIds = batch ? [bea,cam] : [bea];
    campaign.quests = [quest(0,[ada,...userTypeIds])] as unknown as CampaignDataLike["quests"];
    review.approval = {phase:"confirmed",questId:0,userTypeIds,
      feedback:{result:"approved",actorLockHash:dee,campaignTypeId:campaignId}};
    page.rerender(workspace());
    expect(screen.getByRole("button",{name:/Approved \(/})).toHaveAttribute("aria-pressed","true");
    expect(await screen.findByText(`Proof from ${selected}`)).toBeVisible();
    fireEvent.click(screen.getByRole("button",{name:/Ada/}));
    expect(await screen.findByText(`Proof from ${ada}`)).toBeVisible();
  });

  it("keeps the pending filter when a different quest still needs review", () => {
    const {campaign,review} = fixture();
    campaign.ending_time = 1;
    review.dataset!.context.lockHash = dee;
    review.approval = {phase:"confirmed",questId:1,userTypeIds:[ada],
      feedback:{result:"approved",actorLockHash:dee,campaignTypeId:campaignId}};
    render(<SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={review}/>);
    expect(screen.getByRole("button",{name:"Pending review (2)"})).toHaveAttribute("aria-pressed","true");
    expect(screen.queryByText("Conclude campaign")).toBeNull();
  });
  it("uses the cell address for an unnamed contributor while keeping direct evidence distinct",async()=>{
    const {campaign,review}=fixture(true);
    const walletAddress="ckt1"+"q".repeat(90)+"9x4k";
    const row={...response(ada,0,1000),walletAddress};
    campaign.quests[0].accepted_submission_user_type_ids=[ada];
    review.dataset!.submissions=new Map([[0,[row]]]);
    review.dataset!.userDetails=new Map();
    render(<SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={review}/>);
    fireEvent.click(screen.getByRole("button",{name:"Approved (1)"}));
    expect(await screen.findByText("Direct response")).toBeVisible();
    expect(screen.getByRole("heading",{name:"ckt1qqqqqqqqq…qqqqqqqq9x4k"})).toHaveAttribute("title",walletAddress);
    expect(within(screen.getByRole("list",{name:"Contributors"})).getByTitle(walletAddress)).toHaveTextContent("ckt1qqqqq…qqq9x4k");
    expect(screen.queryByText("Storage verified")).toBeNull();
    expect(screen.getByText(/Quest 1 approved/)).toBeVisible();
    expect(review.approve).not.toHaveBeenCalled();
  });
  it("limits filtered approval to the selected quest's pending rows", async () => {
    const {campaign,review}=fixture();
    render(<SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={review}/>);
    fireEvent.change(screen.getByRole("combobox", {name: "Quest"}), {target: {value: "0"}});
    await screen.findByText(`Proof from ${ada}`);
    fireEvent.click(screen.getByRole("button", {name: "Approve 2 pending"}));
    expect(review.approve).toHaveBeenCalledWith(0, [ada, bea].map(userTypeId => expect.objectContaining({userTypeId, status: "pending"})));
  });
  it("shows wallet progress on the requested quest and contributor only, without resending", async () => {
    const {campaign, review} = fixture();
    const props = {campaignTypeId:campaignId, campaign, review};
    const view = render(<SubmissionReviewWorkspace {...props} />);
    fireEvent.click(screen.getByRole("button", {name:/Quest 1 · Basic/}));
    await screen.findByText(`Proof from ${ada}`);
    fireEvent.click(screen.getByRole("button", {name:"Approve"}));
    const signing = {...review, approval: {phase:"signing" as const, questId:0, userTypeIds:[ada]}};
    view.rerender(<SubmissionReviewWorkspace {...props} review={signing} />);
    expect(screen.getByRole("progressbar", {name:"Approve submission steps"})).toHaveAttribute("aria-valuenow","1");
    const current = screen.getByRole("button", {name:"Awaiting signature…"});
    expect(current).toHaveAttribute("aria-busy","true");
    expect(current).toHaveAttribute("data-variant","primary");
    expect(current).toBeDisabled();
    const batch = screen.getByRole("button", {name:"Awaiting wallet signature…"});
    expect(batch).toBeDisabled();
    fireEvent.click(batch);
    fireEvent.click(current);
    fireEvent.click(screen.getByRole("button", {name:/Bea/}));
    expect(screen.queryByRole("button", {name:"Awaiting signature…"})).toBeNull();
    expect(screen.getByRole("button", {name:"Approve"})).toBeDisabled();
    fireEvent.click(screen.getByRole("button", {name:/Quest 2 · Advanced/}));
    expect(screen.queryByRole("button", {name:/Awaiting/})).toBeNull();
    expect(screen.getByText("Confirm approval in your wallet")).toBeVisible();
    expect(review.approve).toHaveBeenCalledTimes(1);
    expect(review.approve).toHaveBeenCalledWith(0, [expect.objectContaining({userTypeId:ada})]);
  });

  it("does not suggest another signature while checking a broadcast approval", async () => {
    const {campaign, review} = fixture(true);
    review.approval = {phase:"pending", questId:0, userTypeIds:[ada], txHash:campaignId};
    render(<SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={review}/>);
    await screen.findByText(`Proof from ${ada}`);
    expect(screen.queryByRole("button",{name:/Awaiting/})).toBeNull();
    expect(screen.getByRole("button",{name:"Approve"})).toBeDisabled();
    expect(screen.getByRole("button",{name:"Check confirmation"})).toBeEnabled();
  });

  it("shows only the selected quest's configured assets and drops QA labels when scope changes", async () => {
    const {campaign, review} = fixture(true);
    const script = ccc.Script.from({codeHash: campaignId, hashType:"type", args:"0x01"});
    campaign.quests[0].points = 1n;
    campaign.quests[0].rewards_on_completion = [{
      points_amount: 900n, ckb_amount: 10000000001n, nft_assets: [],
      udt_assets: [{udt_script: script, amount: 2n}],
    }];
    review.dataset!.rewardDisplay = {nativeSymbol:"tCKB", token:{scriptHash:script.hash(), symbol:"QAUDT", decimals:0}};
    const view = render(<SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={review}/>);
    const rewards = within(await screen.findByRole("group", {name:"Quest rewards"}));
    expect(rewards.getByText("1 point")).toBeVisible();
    expect(rewards.getByText("100.00000001 tCKB")).toBeVisible();
    expect(rewards.getByText("2 QAUDT")).toBeVisible();
    const plain = {...review, dataset: {...review.dataset!, rewardDisplay: undefined}};
    view.rerender(<SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={plain}/>);
    expect(screen.queryByText(/QAUDT|tCKB/)).toBeNull();
    expect(screen.getByText("100.00000001 CKB")).toBeVisible();
    expect(screen.getByText("2 UDT (base units)")).toBeVisible();
    expect(review.approve).not.toHaveBeenCalled();
  });

  it("uses singular units and shows both ends of a contributor ID without a display name", async () => {
    const {campaign, review} = fixture(true);
    campaign.quests[0].points = 1n;
    const user = `0x12345678${"bc".repeat(24)}90abcdef`;
    review.dataset!.submissions = new Map([[0, [response(user, 0, 1000)]]]);
    render(<SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={review}/>);
    expect(screen.getByText("1 participant · 1 submission")).toBeVisible();
    expect(await screen.findByText("1 point")).toBeVisible();
    expect(within(screen.getByRole("list", {name: "Contributors"})).getByTitle(user)).toHaveTextContent(/^0x12345678…90abcdef$/);
  });

  it("uses the current profile name and the approval header time through a queue refresh", async () => {
    const {campaign, review} = fixture(true);
    const questId = 7; // Quest numbering follows campaign order, independent of chain IDs.
    campaign.quests[0].quest_id = questId;
    campaign.quests[0].accepted_submission_user_type_ids = [ada];
    const submitted = Date.parse("2026-12-18T00:51:09.000Z");
    const confirmedAt = Date.parse("2026-12-18T01:35:51.178Z");
    review.dataset!.submissions = new Map([[questId, [response(ada, questId, submitted)]]]);
    const nameRecord = (value:string, createdAt:number) => ccc.hexFrom(ccc.bytesFrom(JSON.stringify({
      kind:"display_name", version:1, createdAt, payload:{value},
    }), "utf8"));
    review.dataset!.userDetails = new Map([[ada, {...details.get(ada)!, profile_data:[
      nameRecord("QA workflow contributor", 2), nameRecord("Old name", 1),
    ]}]]);
    review.approvalTimes = {[`${questId}:${ada}`]: confirmedAt};
    const DateTimeFormat = Intl.DateTimeFormat;
    const timezone = jest.spyOn(Intl, "DateTimeFormat").mockImplementation((locales, options) =>
      new DateTimeFormat(locales, {...options, timeZone:"Asia/Shanghai"}));
    try {
      const view = render(<SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={review}/>);
      fireEvent.click(screen.getByRole("button", {name:"Approved (1)"}));
      expect(await screen.findByText("Direct response")).toBeVisible();
      expect(screen.queryByText("Storage verified")).toBeNull();
      expect(screen.getByRole("heading", {name:"QA workflow contributor"})).toHaveAttribute("title", ada);
      expect(within(screen.getByRole("list", {name:"Contributors"})).getByTitle(ada)).toHaveTextContent("QA workflow contributor");
      expect(screen.getByText("Quest 1 · Submitted Dec 18, 2026 · 08:51 UTC+08:00")).toBeVisible();
      const approved = "Quest 1 approved · Dec 18, 2026 at 09:35 UTC+08:00";
      expect(screen.getByText(approved)).toBeVisible();
      fireEvent.click(screen.getByRole("button", {name:"Refresh"}));
      expect(review.refresh).toHaveBeenCalledTimes(1);
      const refreshed = {...review, dataset:{...review.dataset!, submissions:new Map(review.dataset!.submissions)}};
      view.rerender(<SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={refreshed}/>);
      expect(screen.getByText(approved)).toBeVisible();
      for (const time of [0, NaN, Infinity]) {
        const missing = {...refreshed, approvalTimes:{[`${questId}:${ada}`]:time, [`0:${ada}`]:confirmedAt}};
        view.rerender(<SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={missing}/>);
        expect(screen.getByText("Quest 1 approved · Approval time unavailable")).toBeVisible();
      }
      expect(review.approve).not.toHaveBeenCalled();
    } finally { timezone.mockRestore(); }
  });

  it("recovers only the selected approval after reload and drops late results on selection or queue changes", async () => {
    const {campaign, review} = fixture(true);
    campaign.quests[0].accepted_submission_user_type_ids = [ada, bea];
    review.dataset!.submissions.get(0)!.push(response(bea, 0, 2000));
    const read = jest.mocked(readReviewApprovalTime);
    const qa = jest.mocked(reviewerPermissionsEnabled).mockReturnValue(true);
    let finish!: (time:number) => void;
    const DateTimeFormat = Intl.DateTimeFormat;
    const zone = jest.spyOn(Intl, "DateTimeFormat").mockImplementation((locales, options) =>
      new DateTimeFormat(locales, {...options, timeZone:"Asia/Shanghai"}));
    try {
      read.mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}))
        .mockResolvedValueOnce(Date.parse("2026-12-18T01:35:51.178Z"))
        .mockResolvedValueOnce(undefined);
      const renderQueue = (value:typeof review) =>
        <SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={value}/>;
      const view = render(renderQueue(review));
      expect(read).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", {name:"Approved (2)"}));
      await waitFor(() => expect(read).toHaveBeenCalledWith(review.dataset, 0, ada, expect.any(AbortSignal)));
      const firstSignal = read.mock.calls[0][3];
      fireEvent.click(within(screen.getByRole("list", {name:"Contributors"})).getByTitle(bea));
      expect(firstSignal.aborted).toBe(true);
      const expected = "Quest 1 approved · Dec 18, 2026 at 09:35 UTC+08:00";
      expect(await screen.findByText(expected)).toBeVisible();
      expect(read).toHaveBeenLastCalledWith(review.dataset, 0, bea, expect.any(AbortSignal));
      await act(async () => finish(Date.parse("2025-01-01T00:00:00Z")));
      expect(screen.getByText(expected)).toBeVisible();
      view.rerender(renderQueue({...review, refreshing:true}));
      expect(screen.queryByText(expected)).toBeNull();
      view.rerender(renderQueue({...review, dataset:{...review.dataset!}}));
      expect(await screen.findByText("Quest 1 approved · Approval time unavailable")).toBeVisible();
      expect(read).toHaveBeenCalledTimes(3);
      expect(review.approve).not.toHaveBeenCalled();
    } finally { zone.mockRestore(); qa.mockReturnValue(false); read.mockReset(); }
  });

  it("sorts each quest independently without changing the selected proof or the approval batch", async () => {
    const {campaign, review} = fixture();
    review.dataset!.submissions = new Map([
      [0, [response(ada, 0, 3000), response(bea, 0, 1000), response(dee, 0, 2000), response(cam, 0, 4000)]],
      [1, [response(dee, 1, 2000), response(bea, 1, 3000)]],
    ]);
    render(<SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={review}/>);
    const names = () => within(screen.getByRole("list", {name: "Contributors"})).getAllByRole("code").map(item => item.textContent);
    const byName = () => screen.getByRole("button", {name: "Sort by contributor"});
    const byTime = () => screen.getByRole("button", {name: "Sort by submission time"});
    const first = screen.getByRole("button", {name: /Quest 1 · Basic/});
    const second = screen.getByRole("button", {name: /Quest 2 · Advanced/});
    fireEvent.click(first);
    expect(names()).toEqual(["Bea", "Dee", "Ada"]);
    expect(byName()).toHaveAttribute("aria-pressed", "false");
    expect(byTime()).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(screen.getByRole("button", {name: /Ada/}));
    await screen.findByText(`Proof from ${ada}`);
    fireEvent.click(byName());
    expect(names()).toEqual(["Ada", "Bea", "Dee"]);
    expect(byName()).toHaveAttribute("data-direction", "ascending");
    expect(byName()).toHaveAccessibleDescription("Sorted ascending");
    fireEvent.click(byName());
    expect(names()).toEqual(["Dee", "Bea", "Ada"]);
    expect(byName()).toHaveAttribute("data-direction", "descending");
    fireEvent.click(byTime());
    expect(byName()).toHaveAttribute("aria-pressed", "false");
    expect(byTime()).toHaveAttribute("data-direction", "ascending");
    expect(names()).toEqual(["Bea", "Dee", "Ada"]);
    fireEvent.click(byTime());
    expect(names()).toEqual(["Ada", "Dee", "Bea"]);
    expect(byTime()).toHaveAttribute("data-direction", "descending");
    expect(byTime()).toHaveAccessibleDescription("Sorted descending");
    expect(screen.getByRole("button", {name: /Ada/})).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(`Proof from ${ada}`)).toBeVisible();
    fireEvent.click(second);
    expect(byTime()).toHaveAttribute("aria-pressed", "false");
    expect(names()).toEqual(["Dee", "Bea"]);
    fireEvent.click(byName());
    expect(names()).toEqual(["Bea", "Dee"]);
    fireEvent.click(first);
    expect(names()).toEqual(["Ada", "Dee", "Bea"]);
    expect(byTime()).toHaveAttribute("data-direction", "descending");
    await screen.findByText(`Proof from ${ada}`);
    expect(review.approve).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", {name: "Approve"}));
    expect(review.approve).toHaveBeenNthCalledWith(1, 0, [expect.objectContaining({userTypeId: ada})]);
    fireEvent.click(screen.getByRole("button", {name: "Approve 3 submissions"}));
    expect(review.approve).toHaveBeenNthCalledWith(2, 0, [bea, dee, ada].map(userTypeId => expect.objectContaining({userTypeId, status: "pending"})));
  });

  it.each([
    ["approved", [ada], "success", "1 submission approved."],
    ["approved", [ada, bea, cam], "success", "3 submissions approved."],
    ["canceled", [ada], "warning", "Approval canceled in wallet."],
    ["funded-canceled", [ada], "warning", "Funds added. Approval canceled."],
    ["rejected", [ada], "error", "Approval transaction failed."],
  ] as const)("shows %s feedback once for %j and preserves inline information", async (result, ids, tone, expected) => {
    const {campaign,review} = fixture(true);
    review.dataset!.context.lockHash = dee;
    review.approval = {phase:result==="approved"?"confirmed":"error",questId:0,userTypeIds:[...ids],
      message:"Approval details",feedback:{result,actorLockHash:dee,campaignTypeId:campaignId}};
    const workspace = () => <SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={review}/>;
    const page = render(workspace());
    const dismiss = await screen.findByRole("button",{name:`Dismiss notification · ${expected}`});
    expect(dismiss).toHaveAttribute("data-tone",tone);
    expect(screen.getByText("Approval details")).toBeInTheDocument();
    fireEvent.click(dismiss);
    page.rerender(workspace());
    expect(screen.queryByRole("button",{name:/Dismiss notification/})).toBeNull();
    page.unmount();
    render(workspace());
    await screen.findByText(`Proof from ${ada}`);
    expect(screen.queryByRole("button",{name:/Dismiss notification/})).toBeNull();
    expect(review.approve).not.toHaveBeenCalled();
  });

  it.each([false,true])("exposes the mobile retry for the rejected selection without a second approval (batch = %s)", async batch => {
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype,"scrollIntoView");
    const width = window.innerWidth;
    const scrolled = jest.fn();
    Object.defineProperty(HTMLElement.prototype,"scrollIntoView",{configurable:true,value:scrolled});
    try {
      Object.defineProperty(window,"innerWidth",{configurable:true,value:320});
      const {campaign,review} = fixture();
      review.dataset!.context.lockHash = dee;
      const workspace = () => <SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={review}/>;
      const page = render(workspace());
      fireEvent.click(screen.getByRole("button",{name:/Quest 1 · Basic/}));
      await screen.findByText(`Proof from ${ada}`);
      const state = {questId:0,userTypeIds:batch?[ada,bea]:[ada]};
      review.approval = {...state,phase:"pending"};
      page.rerender(workspace());
      expect(scrolled).not.toHaveBeenCalled();
      review.approval = {...state,phase:"error",feedback:{result:"rejected",actorLockHash:dee,campaignTypeId:campaignId}};
      page.rerender(workspace());
      const target = screen.getByRole("button",{name:batch?"Retry approval · 2 submissions":"Retry approval"});
      await waitFor(() => expect(scrolled.mock.contexts).toContain(target));
      expect(scrolled).toHaveBeenCalledWith({block:"nearest"});
      expect(review.approve).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(window,"innerWidth",{configurable:true,value:width});
      if (original) Object.defineProperty(HTMLElement.prototype,"scrollIntoView",original);
      else Reflect.deleteProperty(HTMLElement.prototype,"scrollIntoView");
    }
  });

  it("does not label a pending receipt, a preflight error or another account's approval as a transaction outcome",async()=>{
    const {campaign,review}=fixture(true);
    review.dataset!.context.lockHash=dee;
    const state={questId:0,userTypeIds:[ada]};
    const workspace=()=> <SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={review}/>;
    review.approval={...state,phase:"pending",txHash:cam};
    const page=render(workspace());
    await screen.findByText(`Proof from ${ada}`);
    expect(screen.getByRole("button",{name:"Check confirmation"})).toBeEnabled();
    expect(screen.queryByRole("button",{name:/Dismiss notification/})).toBeNull();
    review.approval={...state,phase:"error",message:"Preflight failed"};
    page.rerender(workspace());
    expect(screen.queryByRole("button",{name:/Dismiss notification/})).toBeNull();
    review.approval={...state,phase:"confirmed",feedback:{result:"approved",actorLockHash:bea,campaignTypeId:campaignId}};
    page.rerender(workspace());
    expect(screen.queryByRole("button",{name:/Dismiss notification/})).toBeNull();
  });
  it("shows the real shortfall and separate top-up action without approving automatically",async()=>{const{campaign,review}=fixture(true);review.dataset!.context.capabilities.canEditCampaign=true;
    const signer={} as NonNullable<typeof review.dataset>["signer"];
    review.dataset!.signer=signer;
    review.dataset!.context.lockHash=dee;
    review.approval={phase:"error",questId:0,userTypeIds:[ada],message:"Campaign reward funding is insufficient",funding:{campaignTypeId:campaignId,questId:0,selectedCount:1,needsFunding:true,topupHref:`/revamp/campaign/${campaignId}/funding?token=100`,assets:[{symbol:"QAUDT",decimals:0,required:"100",available:"0",shortfall:"100",suggested:"100"}],campaignOutPoint:"",protocolOutPoint:"",campaignDataHex:"",protocolDataHex:""}};render(<SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={review}/>);expect(screen.getByRole("link",{name:"Top up missing rewards"})).toHaveAttribute("href",`/revamp/campaign/${campaignId}/funding?token=100`);expect(screen.getByText(/QAUDT: required 100, available 0/)).toBeInTheDocument();
    expect(screen.queryByRole("button",{name:/Dismiss notification/})).toBeNull();
    await screen.findByText(`Proof from ${ada}`);
    fireEvent.click(screen.getByRole("link",{name:"Top up missing rewards"}));
    const deposit={campaignTypeId:campaignId,actorLockHash:dee,transactionHash:bea};
    markReviewedDeposit(signer,deposit);
    returnAfterConfirmedDeposit(signer,deposit);
    expect(takeReviewFundingReturn(signer,{...deposit,questId:0,userTypeIds:[ada]})).toBe(true);
    expect(review.approve).not.toHaveBeenCalled();
  });
  describe("returning from independent QA funding", () => {
    beforeEach(() => {jest.mocked(reviewerPermissionsEnabled).mockReturnValue(true);});
    afterEach(() => {mockSigner = undefined; jest.mocked(reviewerPermissionsEnabled).mockReturnValue(false);});
    function setup() {
      const {campaign, review} = fixture();
      const signer = {} as NonNullable<typeof review.dataset>["signer"];
      mockSigner = signer;
      const viewer = {campaignTypeId:campaignId, actorLockHash:dee};
      const deposit = {...viewer, transactionHash:cam};
      const dataset = review.dataset!;
      dataset.signer = signer;
      dataset.campaignTypeId = campaignId;
      dataset.context.capabilities.canEditCampaign = true;
      dataset.context.lockHash = dee;
      const workspace = () => <SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={review}/>;
      return {campaign, review, dataset, signer, viewer, deposit, workspace};
    }
    it("shows token storage and minimum wallet change separately from the top-up and fee buffer", async () => {
      const {review,workspace} = setup();
      const plan=planApprovalFunding({native:0n,token:2n},{native:15400000000n,token:0n},7300000000n,1,1);
      review.approval={phase:"error",questId:0,userTypeIds:[ada],funding:{
        plan,campaignTypeId:campaignId,questId:0,selectedCount:1,needsFunding:true,topupHref:"",assets:[],
        campaignOutPoint:"",protocolOutPoint:"",campaignDataHex:"",protocolDataHex:"",
      }};
      render(workspace());
      const modal=within(await screen.findByRole("dialog",{name:"Fund & approve"}));
      expect(await modal.findByText("Storage · 154 tCKB")).toBeVisible();
      expect(modal.getByText("Min. wallet change · 63 tCKB")).toBeVisible();
      expect(modal.getByText("Reward top-up + fee buffer for 1 pending submission")).toBeVisible();
      expect(modal.getByText("1 tCKB + 2 QAUDT")).toBeVisible();
      expect(modal.getByRole("textbox")).toHaveValue("2");
      expect(modal.getByRole("button",{name:"Fund & approve 1"})).toBeDisabled();
      expect(modal.getByRole("alert")).toHaveTextContent("Insufficient QAUDT");
      fireEvent.click(modal.getByRole("button",{name:"Funding calculation"}));
      expect(modal.getByRole("tooltip")).toHaveTextContent("0.001 tCKB");
      expect(review.approve).not.toHaveBeenCalled();
    });
    it("opens the real quote for all pending rows, but keeps only the selected user for the return", async () => {
      const {review,signer,workspace} = setup();
      const unit=100000000n;
      const plan=planApprovalFunding({native:200n*unit,token:0n},{native:0n,token:0n},73n*unit,1,2);
      review.approval={phase:"error",questId:0,userTypeIds:[ada],funding:{
        plan,campaignTypeId:campaignId,questId:0,selectedCount:1,needsFunding:true,topupHref:"",assets:[],
        campaignOutPoint:"",protocolOutPoint:"",campaignDataHex:"",protocolDataHex:"",
      }};
      render(workspace());
      const modal=within(await screen.findByRole("dialog",{name:"Fund & approve"}));
      expect(modal.getByText("401 tCKB")).toBeVisible();
      const field=modal.getByRole("textbox",{name:"Reward top-up (tCKB)"});
      expect(field).toHaveValue("400");
      const label={name:"Fund & approve 1"};
      expect(await modal.findByRole("link",label)).toHaveAttribute("href",`/revamp/campaign/${campaignId}/funding?native=400`);
      expect(modal.getByText("Min. wallet change · 63 tCKB")).toBeVisible();
      expect(modal.queryByText(/Storage ·/)).toBeNull();
      fireEvent.change(field,{target:{value:"199"}});
      expect(modal.getByRole("button",label)).toBeDisabled();
      fireEvent.change(field,{target:{value:"200"}});
      const link=modal.getByRole("link",label);
      expect(link).toHaveAttribute("href",`/revamp/campaign/${campaignId}/funding?native=200`);
      fireEvent.click(link);
      expect(currentReviewFunding(signer,campaignId,dee)?.userTypeIds).toEqual([ada]);
      expect(review.approve).not.toHaveBeenCalled();
    });

    it.each(["back", "unconfirmed", "confirmed", "batch"])("refocuses the correct pending response once and never submits (%s)", async scenario => {
      const {review, dataset, signer, viewer, deposit, workspace} = setup();
      const ids = scenario === "batch" ? [ada, bea] : [bea];
      review.approval = {phase:"error", questId:0, userTypeIds:ids, funding:{
        campaignTypeId:campaignId,questId:0,selectedCount:ids.length,needsFunding:true,
        topupHref:`/revamp/campaign/${campaignId}/funding?token=100`,
        assets:[{symbol:"QAUDT",decimals:0,required:"100",available:"0",shortfall:"100",suggested:"100"}],
        campaignOutPoint:"",protocolOutPoint:"",campaignDataHex:"",protocolDataHex:"",
      }};
      const first = render(workspace());
      fireEvent.click(screen.getByRole("button", {name:/Quest 1 · Basic/}));
      fireEvent.click(screen.getByRole("button", {name:/Bea/}));
      await screen.findByText(`Proof from ${bea}`);
      fireEvent.click(screen.getByRole("link", {name:"Top up missing rewards"}));
      first.unmount();
      const confirmed = scenario === "confirmed" || scenario === "batch";
      if (scenario !== "back") markReviewedDeposit(signer, deposit);
      if (confirmed) returnAfterConfirmedDeposit(signer, deposit);
      review.approval = null;
      // New queue and new evidence are loaded on return, even for the same contributor.
      dataset.submissions = new Map([[0,[response(ada,0,1000), {...response(bea,0,2500), submission_content:"Fresh proof"}]]]);
      const next = render(workspace(), {reactStrictMode:true});
      expect(await screen.findByText("Fresh proof")).toBeVisible();
      expect(screen.getByRole("combobox", {name:"Quest"})).toHaveValue("0");
      expect(screen.getByRole("button", {name:/Bea/})).toHaveAttribute("aria-pressed","true");
      expect(screen.getByText(/again before approving/).textContent?.startsWith("Deposit confirmed.")).toBe(confirmed);
      expect(review.approve).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", {name:/Ada/}));
      expect(await screen.findByText(`Proof from ${ada}`)).toBeVisible();
      next.unmount();
      render(workspace());
      expect(screen.getByRole("combobox", {name:"Quest"})).toHaveValue("all");
      expect(screen.queryByText(/again before approving/)).toBeNull();
      expect(takeReviewFundingReturn(signer, {...viewer,questId:0,userTypeIds:ids})).toBe(confirmed);
      expect(takeReviewFundingReturn(signer, {...viewer,questId:0,userTypeIds:ids})).toBe(false);
    });

    it.each(["actor", "campaign", "permission", "missing quest", "withdrawn", "approved", "changed batch", "wrong row", "expired"])(
      "discards stale focus and confirmation on return (%s)", scenario => {
        const {campaign,review,dataset,signer,viewer,deposit,workspace} = setup();
        const selection = {...viewer, questId:scenario === "missing quest" ? 9 : 0,
          userTypeIds:scenario === "changed batch" ? [ada,bea] : [bea]};
        startReviewFunding(signer,selection);
        markReviewedDeposit(signer,deposit);
        returnAfterConfirmedDeposit(signer,deposit);
        if (scenario === "actor") dataset.context.lockHash = cam;
        if (scenario === "campaign") dataset.campaignTypeId = cam;
        if (scenario === "permission") dataset.context.capabilities.canReviewSubmissions = false;
        if (scenario === "withdrawn") dataset.submissions.set(0,[response(ada,0,1000)]);
        if (scenario === "approved") campaign.quests[0].accepted_submission_user_type_ids = [bea];
        if (scenario === "changed batch") dataset.submissions.get(0)!.push(response(dee,0,3200));
        if (scenario === "wrong row") dataset.submissions.set(0,[{...response(bea,0,1000),campaign_type_id:cam}]);
        const clock = scenario === "expired" ? jest.spyOn(Date,"now").mockReturnValue(Date.now()+610_000) : null;
        try {
          render(workspace());
          expect(screen.getByRole("combobox", {name:"Quest"})).toHaveValue("all");
          expect(screen.queryByText(/again before approving/)).toBeNull();
          expect(review.approve).not.toHaveBeenCalled();
        } finally {clock?.mockRestore();}
        expect(takeReviewFundingReturn(signer,selection)).toBe(false);
      });
  });

  it("defaults to all quests/pending, preserves a selected contributor on refresh, and scopes filter counts", async () => {
    const {campaign, review} = fixture();
    const {rerender} = render(<SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={review} />);
    expect(screen.getByRole("combobox", {name: "Quest"})).toHaveValue("all");
    expect(screen.getByRole("button", {name: "Pending review (2)"})).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", {name: /Quest 1 · Basic tutorial/})).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(screen.getByRole("button", {name: /Quest 1 · Basic tutorial/}));
    fireEvent.click(screen.getByRole("button", {name: /Bea/}));
    await waitFor(() => expect(screen.getByRole("heading", {name: "Bea"})).toBeInTheDocument());
    const next = {...review, dataset: {...review.dataset!, submissions: new Map([[0, [...review.dataset!.submissions.get(0)!, response(dee, 0, 1500)]], [1, review.dataset!.submissions.get(1)!]])}};
    rerender(<SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={next} />);
    expect(screen.getByRole("button", {name: /Bea/})).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", {name: /Quest 1 · Basic tutorial/})).toHaveAttribute("aria-expanded", "true");
    fireEvent.change(screen.getByRole("combobox", {name: "Quest"}), {target: {value: "1"}});
    expect(screen.getByRole("button", {name: "Pending review (0)"})).toBeInTheDocument();
    expect(screen.getByRole("button", {name: "Approved (1)"})).toBeInTheDocument();
    expect(screen.getByText("4 participants · 5 submissions")).toBeInTheDocument();
    expect(screen.getByRole("button", {name: /Quest 2 · Advanced analysis/})).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(screen.getByRole("button", {name: "View approved submissions"}));
    await waitFor(() => expect(screen.getByRole("heading", {name: "Ada"})).toBeInTheDocument());
    expect(screen.getByText(/Approval time unavailable/)).toBeInTheDocument();
  });

  it("switches empty states without rendering a contributor list or any approval controls", () => {
    const {campaign, review} = fixture();
    review.dataset!.submissions = new Map();
    review.dataset!.context.capabilities.canReviewSubmissions = false;
    render(<SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={review} />);
    fireEvent.change(screen.getByRole("combobox", {name: "Quest"}), {target: {value: "1"}});
    expect(screen.getByText("No pending submissions")).toBeVisible();
    expect(screen.queryByText("Contributor")).toBeNull();
    fireEvent.click(screen.getByRole("button", {name: "View approved submissions"}));
    expect(screen.getByText("No approved submissions")).toBeVisible();
    expect(screen.getByRole("button", {name: "Approved (0)"})).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", {name: "View pending submissions"}));
    expect(screen.getByRole("button", {name: "Pending review (0)"})).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("button", {name: /^Approve\b/})).toBeNull();
    expect(review.approve).not.toHaveBeenCalled();
  });

  it("returns to the full list on collapse and only expands one quest at a time", () => {
    const {campaign, review} = fixture();
    review.dataset!.submissions = new Map();
    render(<SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={review} />);
    const filter = screen.getByRole("combobox", {name: "Quest"});
    fireEvent.change(filter, {target: {value: "0"}});
    const first = screen.getByRole("button", {name: /Quest 1 · Basic/});
    fireEvent.click(first);
    expect(filter).toHaveValue("all");
    const second = screen.getByRole("button", {name: /Quest 2 · Advanced/});
    expect(second).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(first);
    fireEvent.click(second);
    expect(first).toHaveAttribute("aria-expanded", "false");
    expect(second).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByRole("button", {name: "Export Quest 1"})).toBeNull();
    expect(screen.getByRole("button", {name: "Export Quest 2"})).toBeEnabled();
  });

  async function downloadQuest(number: number, format: string) {
    const original = URL.createObjectURL;
    const revoke = URL.revokeObjectURL;
    const files: Blob[] = [];
    URL.createObjectURL = jest.fn(file => {
      if (file instanceof Blob) files.push(file);
      return "blob:export";
    });
    URL.revokeObjectURL = jest.fn();
    const downloads: string[] = [];
    const click = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function(this: HTMLAnchorElement) {
      downloads.push(this.download);
    });
    try {
      fireEvent.keyDown(screen.getByRole("button", {name: `Export Quest ${number}`}), {key: "Enter"});
      fireEvent.click(await screen.findByRole("menuitem", {name: format}));
      await waitFor(() => expect(downloads).toEqual([`Build-on-CKB-quest-${number}-submissions.${format === "CSV" ? "csv" : "md"}`]));
      expect(files).toHaveLength(1);
      return files[0];
    } finally {
      click.mockRestore();
      URL.createObjectURL = original;
      URL.revokeObjectURL = revoke;
    }
  }

  it.each(["CSV", "Markdown"])("checks access twice and exports the second empty quest by display number in %s", async format => {
    const {campaign, review} = fixture();
    review.dataset!.submissions = new Map();
    review.dataset!.context.capabilities.canReviewSubmissions = false;
    render(<SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={review} />);
    fireEvent.change(screen.getByRole("combobox", {name: "Quest"}), {target: {value: "1"}});
    await downloadQuest(2, format);
    expect(review.authorizeExport).toHaveBeenCalledTimes(2);
    expect(review.approve).not.toHaveBeenCalled();
  });

  it("keeps a View reviewer's export scoped to all statuses of the sorted quest in its original order", async () => {
    const {campaign, review} = fixture();
    review.dataset!.context.capabilities.canReviewSubmissions = false;
    render(<SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={review}/>);
    fireEvent.click(screen.getByRole("button", {name: /Quest 1 · Basic/}));
    const sort = screen.getByRole("button", {name: "Sort by contributor"});
    fireEvent.click(sort);
    fireEvent.click(sort);
    expect(within(screen.getByRole("list", {name: "Contributors"})).getAllByRole("code").map(item => item.textContent)).toEqual(["Bea", "Ada"]);
    const file = await downloadQuest(1, "CSV");
    const csv = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(file);
    });
    const records = csv.split("\r\n").slice(1);
    expect(records).toHaveLength(3);
    expect(records[0]).toContain('"Ada","Pending review"');
    expect(records[1]).toContain('"Bea","Pending review"');
    expect(records[2]).toContain('"Cam","Approved"');
    expect(csv).not.toContain("Advanced analysis");
    expect(review.authorizeExport).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("button", {name: /^Approve\b/})).toBeNull();
    expect(review.approve).not.toHaveBeenCalled();
  });

  it("opens a single quest and passes the real selected row to the approval boundary", async () => {
    const {campaign, review} = fixture(true);
    render(<SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={review} />);
    expect(screen.getByRole("button", {name: /Quest 1 · Basic tutorial/})).toHaveAttribute("aria-expanded", "true");
    const approve = await screen.findByRole("button", {name: "Approve"});
    await waitFor(() => expect(approve).toBeEnabled());
    fireEvent.click(approve);
    expect(review.approve).toHaveBeenCalledWith(0, [expect.objectContaining({userTypeId: ada, status: "pending"})]);
    fireEvent.click(screen.getByRole("button", {name: "Approve 1 submission"}));
    expect(review.approve).toHaveBeenCalledTimes(2);
  });

  it("hides stale evidence and disables individual approval while the same row refreshes", async () => {
    const {campaign, review} = fixture(true);
    const workspace = () => <SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={review}/>;
    const page = render(workspace());
    expect(await screen.findByText(`Proof from ${ada}`)).toBeVisible();
    const updated = {...response(ada,0,1000),submission_content:"Updated proof"};
    review.dataset!.submissions=new Map([[0,[updated]]]);
    page.rerender(workspace());
    expect(screen.queryByText(`Proof from ${ada}`)).toBeNull();
    expect(screen.getByText("Loading submitted evidence…")).toBeVisible();
    expect(screen.getByRole("button",{name:"Approve"})).toBeDisabled();
    expect(await screen.findByText("Updated proof")).toBeVisible();
    expect(screen.getByRole("button",{name:"Approve"})).toBeEnabled();
    expect(review.approve).not.toHaveBeenCalled();
  });

  it("shows real 2026 millisecond timestamps and the date-specific UTC offset",async()=>{
    const {campaign,review}=fixture(true);const timestamp=Date.parse("2026-11-18T08:30:00.000Z");
    review.dataset!.submissions=new Map([[0,[response(ada,0,timestamp)]]]);
    render(<SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={review}/>);
    await waitFor(()=>expect(screen.getByText(/Quest 1 · Submitted .*2026 · \d{2}:\d{2} UTC[+-]\d{2}:\d{2}/)).toBeInTheDocument());
    expect(screen.getByText(/Submitted at \(UTC[+-]\d{2}:\d{2}\)/)).toBeInTheDocument();
    expect(screen.queryByText(/Submitted .*1970/)).not.toBeInTheDocument();
  });
  it("keeps NFT evidence/export readable while blocking both approval entry points",async()=>{
    const {campaign,review}=fixture(true);campaign.quests[0].rewards_on_completion=[{nft_assets:[{codeHash:`0x${"aa".repeat(32)}`,hashType:"type",args:"0x"}],udt_assets:[],ckb_amount:0,points_amount:0}];
    render(<SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={review}/>);
    expect(screen.getByRole("button",{name:"Approve 1 submission"})).toBeDisabled();
    await waitFor(()=>expect(screen.getByRole("button",{name:"Approve"})).toBeDisabled());
    expect(screen.getByText(/NFT reward approval is unavailable/)).toBeInTheDocument();expect(screen.getByRole("button",{name:/Export Quest 1/})).toBeEnabled();expect(review.approve).not.toHaveBeenCalled();
  });
  it("View reviewers can inspect evidence and export without approval controls",async()=>{
    const {campaign,review}=fixture(true);review.dataset!.context.capabilities.canReviewSubmissions=false;
    render(<SubmissionReviewWorkspace campaignTypeId={campaignId} campaign={campaign} review={review}/>);
    await screen.findByRole("heading",{name:"Ada"});expect(screen.queryByRole("button",{name:"Approve"})).not.toBeInTheDocument();expect(screen.queryByRole("button",{name:"Approve 1 submission"})).not.toBeInTheDocument();expect(screen.getByRole("button",{name:/Export Quest 1/})).toBeEnabled();
  });

});
