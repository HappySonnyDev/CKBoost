import "@testing-library/jest-dom";
import {act, fireEvent, render, screen, within} from "@testing-library/react";
import {ccc} from "@ckb-ccc/connector-react";
import {CampaignData} from "ssri-ckboost/types";
import {adminCampaignsFixture} from "@/lib/revamp/__tests__/admin-campaigns-fixtures";
import {userHash} from "@/lib/revamp/__tests__/admin-users-fixtures";
import {getCampaignCapabilities} from "@/lib/revamp/campaign-permissions";
import {assertCampaignMutable} from "@/lib/revamp/campaign-mutation";
import {encodeCampaignReviewers, REVIEWER_QA_PROTOCOL} from "@/lib/revamp/reviewer-access";
import {publishCreation} from "@/lib/revamp/creation-publish";
import {reviewRewardQaDeadline, submitRewardQaDeadline} from "@/lib/revamp/reward-qa-deadline";
import {checkRewardQaDeadlineReceipt, saveRewardQaDeadlineReceipt} from "@/lib/revamp/reward-qa-receipt";
import {REWARD_QA_PROFILE} from "@/lib/revamp/reward-qa-scope";
import {CreationWorkspace} from "../creation-workspace";
import {RevampThemeProvider} from "../theme";

const mockAuth = jest.fn();
const mockFetchSubmission = jest.fn();
const mockOpen = jest.fn();
let mockSigner: object | undefined;
let mockReviewerEnabled = true;
jest.mock("@ckb-ccc/connector-react", () => ({
  ccc: {...jest.requireActual("@ckb-ccc/core"), useSigner: () => mockSigner, useCcc: () => ({client: {}, open:mockOpen})},
}));
jest.mock("@/lib/revamp/creation-access", () => ({useCreationAuthorization: () => mockAuth()}));
jest.mock("@/lib/revamp/campaign-mutation", () => ({
  ...jest.requireActual("@/lib/revamp/campaign-mutation"), assertCampaignMutable: jest.fn(),
}));
jest.mock("@/lib/revamp/creation-submission-check", () => ({useCreationSubmissionCheck: () => ({loading: false})}));
jest.mock("@/lib/revamp/creation-publish", () => ({publishCreation: jest.fn()}));
jest.mock("@/lib/revamp/creation-reward-funding", () => ({creationRewardsEnabled: () => false}));
jest.mock("@/lib/revamp/reviewer-access-code", () => ({reviewerPermissionsEnabled: () => mockReviewerEnabled, verifyReviewerCodes: jest.fn()}));
jest.mock("@/lib/revamp/reward-qa-deadline", () => ({reviewRewardQaDeadline: jest.fn(), submitRewardQaDeadline: jest.fn()}));
jest.mock("@/lib/revamp/reward-qa-receipt", () => ({
  ...jest.requireActual("@/lib/revamp/reward-qa-receipt"), checkRewardQaDeadlineReceipt: jest.fn(),
}));
jest.mock("@/lib/providers/pending-transaction-provider", () => ({usePendingTransactions: () => ({pendingTransactions: []})}));
jest.mock("@/lib/ckb/deployment-manager", () => ({deploymentManager: {getCurrentNetwork: () => "testnet"}}));
jest.mock("@/lib/services/udt-registry", () => ({udtRegistry: {}}));
jest.mock("@/hooks/use-nostr-fetch", () => ({useNostrFetch: () => ({fetchSubmission: mockFetchSubmission})}));
jest.mock("@/hooks/use-nostr-storage", () => ({useNostrStorage: () => ({})}));
jest.mock("@/hooks/use-campaign-cover-image", () => ({useCampaignCoverImage: () => ({src: null})}));
jest.mock("next/navigation", () => ({useRouter: () => ({push: jest.fn()})}));
jest.mock("../site-shell", () => ({RevampSiteShell: ({children}: {children: React.ReactNode}) => children}));

const button = (name: string) => screen.getByRole("button", {name});

type Role = "admin" | "view" | "pendingEdit" | "acceptedEdit" | "outsider";

function accessFixture(role: Role, approved = false, qaDeadline = false) {
  const {campaignId, campaignCell, campaign, protocolCell, scope, lock, targetLock} = adminCampaignsFixture();
  const reviewer = userHash("7");
  const lockHash = role === "admin" ? lock.hash() : role === "outsider" ? userHash("8") : reviewer;
  const staffLockHashes = encodeCampaignReviewers([{
    lock: reviewer, permission: role === "view" ? "view" : "edit", accepted: role === "view" || role === "acceptedEdit",
  }]);
  // The editor reads the cell while the Permission tab also checks the authorization snapshot.
  campaignCell.outputData = ccc.hexFrom(CampaignData.encode({...campaign.data, staff_lock_hash_vec: staffLockHashes}));
  const campaignData = CampaignData.decode(campaignCell.outputData);
  const capabilities = getCampaignCapabilities({
    signerLockHash: lockHash,
    protocol: {protocolTypeHash: REVIEWER_QA_PROTOCOL, adminLockHashes: [lock.hash(), targetLock.hash()], approvedCampaignTypeIds: approved ? [campaignId] : []},
    campaign: {typeId: campaignId, startDate: 0, endDate: 1800100000000, staffLockHashes},
  });
  expect(capabilities.roles.reviewerView).toBe(role === "view" || role === "acceptedEdit");
  expect(capabilities.roles.reviewerEdit).toBe(role === "acceptedEdit");
  expect(capabilities.roles.reviewerPending).toBe(role === "pendingEdit");
  if(qaDeadline)jest.spyOn(protocolCell.cellOutput.type!, "hash").mockReturnValue(REVIEWER_QA_PROTOCOL);
  return {campaignId, campaign, snapshot: {signer:mockSigner, campaignTypeId: campaignId, campaignCell, campaignData, protocolCell, protocolData: scope.protocol, lockHash, capabilities}};
}

async function manage(role: Role, managePage = true, approved = false, qaDeadline = false) {
  const {campaignId, campaign, snapshot}=accessFixture(role, approved, qaDeadline);
  mockAuth.mockReturnValue({snapshot});
  render(<RevampThemeProvider><CreationWorkspace manage={managePage} campaignTypeId={campaignId}/></RevampThemeProvider>);
  return screen.findByDisplayValue(campaign.data.metadata.title);
}

beforeEach(() => {localStorage.clear(); jest.clearAllMocks(); mockReviewerEnabled = true; mockSigner = {};});
afterEach(() => expect(publishCreation).not.toHaveBeenCalled());

async function reviewEndOnly() {
  await manage("acceptedEdit",true,true,true);
  fireEvent.click(button("Edit campaign"));
  fireEvent.change(screen.getByLabelText("End time"),{target:{value:"2034-01-01T10:00"}});
  expect(button("Save changes")).toHaveAttribute("aria-haspopup","dialog");
  jest.mocked(reviewRewardQaDeadline).mockImplementation((snapshot, newEndSeconds)=>({
    profileHash:REWARD_QA_PROFILE, signerLockHash:snapshot.lockHash, campaignTypeId:snapshot.campaignTypeId!,
    campaignOutPoint:`${snapshot.campaignCell!.outPoint.txHash}:0`, campaignDataHex:snapshot.campaignCell!.outputData,
    protocolOutPoint:"test",protocolDataHex:"0x",oldEndSeconds:String(snapshot.campaignData!.ending_time),
    newEndSeconds,followingQuestIds:[1],title:"Actual Campaign",
  }));
  fireEvent.click(button("Save changes"));
  return screen.findByRole("dialog",{name:"Extend campaign deadline"});
}

it("keeps an extension separate from ordinary publishing, including cancellation and mixed edits", async ()=>{
  const dialog=await reviewEndOnly();
  expect(dialog).toHaveTextContent(/Quest deadlines.*#1/);
  fireEvent.click(within(dialog).getByRole("button",{name:"Cancel"}));
  expect(submitRewardQaDeadline).not.toHaveBeenCalled();
  expect(button("Save changes")).toHaveAttribute("aria-haspopup","dialog");
  fireEvent.change(screen.getByLabelText("Campaign title"),{target:{value:"Also edit content"}});
  expect(button("Save changes")).not.toHaveAttribute("aria-haspopup");
});

it("retains a timed-out extension across remount and only checks its receipt", async ()=>{
  const dialog=await reviewEndOnly();
  jest.mocked(submitRewardQaDeadline).mockImplementationOnce(async (_,review)=>{
    saveRewardQaDeadlineReceipt({version:1,profileHash:REWARD_QA_PROFILE,actor:review.signerLockHash,
      campaignTypeId:review.campaignTypeId,newEndSeconds:review.newEndSeconds,transactionHash:userHash("f")},localStorage);
    throw Error("RPC timeout");
  });
  fireEvent.click(within(dialog).getByRole("button",{name:"Continue to wallet"}));
  expect(await screen.findByText("RPC timeout")).toBeVisible();
  expect(screen.queryByRole("button",{name:"Continue to wallet"})).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(within(screen.getByRole("region", {name:"Deadline update progress"})).getByRole("button",{name:"Close"}));
  fireEvent.click(button("Check confirmation"));
  jest.mocked(checkRewardQaDeadlineReceipt).mockResolvedValueOnce({status:"pending",confirmations:4})
    .mockResolvedValueOnce({status:"confirmed",confirmations:6});
  const saved=within(await screen.findByRole("region", {name:"Deadline update progress"}));
  fireEvent.click(saved.getByRole("button",{name:"Check confirmation"}));
  expect(await saved.findByText(/4\/6/)).toBeVisible();
  fireEvent.click(saved.getByRole("button",{name:"Check confirmation"}));
  expect(await screen.findByText("Deadline update confirmed on Testnet.")).toBeVisible();
  expect(submitRewardQaDeadline).toHaveBeenCalledTimes(1);
});

it("starts read-only even for an admin, enables explicit editing and returns on Cancel", async () => {
  const title = await manage("admin");
  expect(screen.getByRole("heading", {name: "Manage campaign"})).toBeVisible();
  expect(title).toBeDisabled();
  expect(screen.queryByRole("button", {name: "Save changes"})).toBeNull();
  fireEvent.click(button("Edit campaign"));
  expect(title).toBeEnabled();
  expect(button("Save changes")).toBeDisabled();
  fireEvent.click(button("Cancel"));
  expect(await screen.findByDisplayValue("Actual Campaign")).toBeDisabled();
  expect(button("Edit campaign")).toBeEnabled();
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("discards unsaved edits only after confirmation and restores the published preview", async () => {
  await manage("admin");
  fireEvent.click(button("Edit campaign"));
  fireEvent.change(screen.getByLabelText("Campaign title"), {target: {value: "Local edit"}});
  const preview = () => within(screen.getByRole("article", {name: "Live campaign preview"}));
  expect(preview().getByText("Local edit")).toBeVisible();
  expect(button("Save changes")).toBeEnabled();
  fireEvent.click(button("Cancel"));
  fireEvent.click(within(screen.getByRole("dialog", {name: "Leave campaign editing?"})).getByRole("button", {name: "Discard changes"}));
  expect(await screen.findByDisplayValue("Actual Campaign")).toBeDisabled();
  expect(preview().getByText("Actual Campaign")).toBeVisible();
});

it("keeps an early Permission selection while the manager checks View access", async () => {
  const {campaignId, snapshot}=accessFixture("view");
  mockAuth.mockReturnValue({loading:true});
  const workspace=()=> <RevampThemeProvider><CreationWorkspace manage campaignTypeId={campaignId}/></RevampThemeProvider>;
  const view=render(workspace());
  const permission=screen.getByRole("tab",{name:"Permission"});
  fireEvent.click(permission);
  expect(permission).toHaveAttribute("aria-selected","true");
  expect(screen.queryByRole("link",{name:"View my permissions"})).toBeNull();
  mockAuth.mockReturnValue({snapshot,loading:false});
  view.rerender(workspace());
  expect(await screen.findByRole("link",{name:"View my permissions"})).toHaveAttribute("href",`/revamp/campaign/${campaignId}/reviewers`);
  expect(permission).toHaveAttribute("aria-selected","true");
  expect(screen.getByRole("combobox",{name:"Permission for reviewer 1"})).toBeDisabled();
});

it("keeps the edit heading and selected tab through both wallet and content reads without an empty form", async () => {
  const {campaignId,snapshot}=accessFixture("admin");
  snapshot.campaignData.metadata.long_description="nevent1description";
  snapshot.campaignCell.outputData=ccc.hexFrom(CampaignData.encode(snapshot.campaignData));
  let resolve!: (value:{content:string})=>void;
  mockFetchSubmission.mockReturnValueOnce(new Promise(done=>{resolve=done;}));
  const workspace=()=> <RevampThemeProvider><CreationWorkspace campaignTypeId={campaignId}/></RevampThemeProvider>;
  mockAuth.mockReturnValue({loading:true});
  const view=render(workspace());
  const heading=screen.getByRole("heading",{name:"Edit campaign"});
  const loading=screen.getByText("Loading campaign content…");
  const permission=screen.getByRole("tab",{name:"Permission"});
  expect(screen.queryByLabelText("Campaign title")).toBeNull();
  expect(screen.queryByRole("article",{name:"Live campaign preview"})).toBeNull();
  fireEvent.click(permission);
  mockAuth.mockReturnValue({snapshot,loading:false});
  view.rerender(workspace());
  expect(mockFetchSubmission).toHaveBeenCalledWith("nevent1description");
  expect(loading).toBeInTheDocument();
  expect(permission).toHaveAttribute("aria-selected","true");
  expect(screen.queryByRole("region",{name:"Campaign permissions"})).toBeNull();
  expect(screen.queryByRole("button",{name:"Save changes"})).toBeNull();
  await act(async()=>resolve({content:"Actual body"}));
  expect(heading).toHaveTextContent("Edit campaign");
  expect(permission).toHaveAttribute("aria-selected","true");
  expect(loading).not.toBeInTheDocument();
  expect(screen.getByRole("textbox",{name:"Reviewer address or lock hash"})).toBeEnabled();
  expect(button("Invite reviewer")).toBeDisabled();
  expect(screen.getByRole("article",{name:"Live campaign preview"})).toHaveTextContent("Actual Campaign");
  fireEvent.click(screen.getByRole("tab",{name:"Overview"}));
  expect(screen.getByLabelText("Campaign title")).toHaveValue("Actual Campaign");
  expect(mockFetchSubmission).toHaveBeenCalledTimes(1);
});

it("does not display another wallet's edit form during reauthorization, failure or disconnect", async () => {
  const {campaignId,snapshot}=accessFixture("admin");
  const workspace=()=> <RevampThemeProvider><CreationWorkspace campaignTypeId={campaignId}/></RevampThemeProvider>;
  mockAuth.mockReturnValue({snapshot});
  const view=render(workspace());
  expect(await screen.findByDisplayValue("Actual Campaign")).toBeEnabled();
  mockSigner={};
  mockAuth.mockReturnValue({loading:true});
  view.rerender(workspace());
  expect(screen.queryByLabelText("Campaign title")).toBeNull();
  expect(screen.queryByText("Actual Campaign")).toBeNull();
  mockAuth.mockReturnValue({error:"Unable to check access."});
  view.rerender(workspace());
  expect(button("Retry access check")).toBeEnabled();
  expect(screen.queryByRole("tabpanel")).toBeNull();
  expect(screen.queryByRole("button",{name:"Save changes"})).toBeNull();
  mockSigner=undefined;
  mockAuth.mockReturnValue({loading:false});
  view.rerender(workspace());
  expect(screen.queryByLabelText("Campaign title")).toBeNull();
  fireEvent.click(button("Connect wallet"));
  expect(mockOpen).toHaveBeenCalledTimes(1);
});

it("offers retry and cancel instead of an empty form if the campaign description fails to load", async () => {
  const {campaignId,snapshot}=accessFixture("admin");
  snapshot.campaignData.metadata.long_description="nevent1description";
  snapshot.campaignCell.outputData=ccc.hexFrom(CampaignData.encode(snapshot.campaignData));
  mockAuth.mockReturnValue({snapshot});
  mockFetchSubmission.mockResolvedValueOnce(null).mockResolvedValueOnce({content:"Actual body"});
  render(<RevampThemeProvider><CreationWorkspace campaignTypeId={campaignId}/></RevampThemeProvider>);
  expect(await screen.findByRole("alert")).toHaveTextContent("The campaign description could not be loaded");
  expect(button("Cancel")).toBeEnabled();
  expect(screen.queryByLabelText("Campaign title")).toBeNull();
  expect(screen.queryByRole("article",{name:"Live campaign preview"})).toBeNull();
  expect(screen.queryByRole("button",{name:"Save changes"})).toBeNull();
  fireEvent.click(button("Retry loading"));
  expect(await screen.findByDisplayValue("Actual Campaign")).toBeEnabled();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(mockFetchSubmission).toHaveBeenCalledTimes(2);
});

it("keeps the edit form hidden until the result check resolves, then enforces the conclusion lock", async () => {
  const {campaignId,snapshot}=accessFixture("admin",true,true);
  const expired={...snapshot,client:{addressPrefix:"ckt"},campaignData:{...snapshot.campaignData,ending_time:1n}};
  let reject!: (error:Error)=>void;
  jest.mocked(assertCampaignMutable).mockReturnValueOnce(new Promise((_,fail)=>{reject=fail;}));
  mockAuth.mockReturnValue({snapshot:expired});
  await act(async()=>{render(<RevampThemeProvider><CreationWorkspace campaignTypeId={campaignId}/></RevampThemeProvider>);});
  expect(assertCampaignMutable).toHaveBeenCalledTimes(1);
  expect(screen.queryByLabelText("Campaign title")).toBeNull();
  expect(screen.queryByRole("button",{name:"Save changes"})).toBeNull();
  expect(screen.getByText("Loading campaign content…")).toBeInTheDocument();
  await act(async()=>reject(Error("Campaign concluded.")));
  expect(screen.getByDisplayValue("Actual Campaign")).toBeDisabled();
  expect(screen.getByText("Campaign concluded.")).toBeVisible();
  expect(screen.queryByRole("button",{name:"Save changes"})).toBeNull();
});

it("allows a View reviewer to inspect quests without editing the campaign or its tasks", async () => {
  expect(await manage("view")).toBeDisabled();
  expect(screen.queryByRole("link", {name: "View invitation"})).toBeNull();
  expect(screen.queryByRole("button", {name: /Edit campaign|Save changes/})).toBeNull();
  expect(button("Drafts")).toBeDisabled();
  fireEvent.click(screen.getByRole("tab", {name: "Quests"}));
  fireEvent.click(button("Expand quest 1"));
  expect(screen.getByLabelText("Quest 1 title")).toBeDisabled();
  expect(screen.queryByRole("button", {name: /Add quest|Delete quest|Clear fields/})).toBeNull();
  fireEvent.click(screen.getByRole("tab", {name: "Permission"}));
  const {campaignId}=adminCampaignsFixture();
  expect(screen.getByRole("link", {name: "View my permissions"})).toHaveAttribute("href", `/revamp/campaign/${campaignId}/reviewers`);
  expect(screen.getByRole("combobox", {name: "Permission for reviewer 1"})).toBeDisabled();
  expect(screen.queryByRole("button", {name: /Invite reviewer|Remove reviewer|Save changes/})).toBeNull();
});

it("allows an accepted Edit reviewer to edit campaign details but keeps reviewer access read-only", async () => {
  const title = await manage("acceptedEdit");
  expect(title).toBeDisabled();
  expect(screen.queryByRole("link", {name: "View invitation"})).toBeNull();
  fireEvent.click(button("Edit campaign"));
  expect(title).toBeEnabled();
  expect(button("Save changes")).toBeDisabled();
  fireEvent.change(title, {target: {value: "Reviewer edit"}});
  expect(button("Save changes")).toBeEnabled();

  fireEvent.click(screen.getByRole("tab", {name: "Permission"}));
  const permissions = within(screen.getByRole("region", {name: "Campaign permissions"}));
  expect(permissions.getByText("Accepted")).toBeVisible();
  const permission = permissions.getByRole("combobox", {name: "Permission for reviewer 1"});
  expect(permission).toHaveTextContent("Edit");
  expect(permission).toBeDisabled();
  expect(permissions.queryByRole("button", {name: /Invite reviewer|Remove reviewer/})).toBeNull();

  fireEvent.click(button("Cancel"));
  fireEvent.click(within(screen.getByRole("dialog", {name: "Leave campaign editing?"})).getByRole("button", {name: "Discard changes"}));
  expect(await screen.findByDisplayValue("Actual Campaign")).toBeDisabled();
  expect(button("Edit campaign")).toBeEnabled();
  expect(screen.queryByRole("button", {name: "Save changes"})).toBeNull();
});

it.each(["manage", "edit"])("links a pending Edit reviewer back to the same invitation from /%s without allowing edits", async route => {
  expect(await manage("pendingEdit", route === "manage")).toBeDisabled();
  const {campaignId} = adminCampaignsFixture();
  expect(screen.getByRole("link", {name: "View invitation"})).toHaveAttribute("href", `/revamp/campaign/${campaignId}/reviewers`);
  expect(screen.getByText(/Accept your reviewer invitation with this wallet/)).toBeVisible();
  expect(screen.queryByText("This wallet has read-only access to the campaign.")).toBeNull();
  expect(button("Drafts")).toBeDisabled();
  fireEvent.click(screen.getByRole("tab", {name: "Permission"}));
  expect(screen.queryByRole("link", {name: "View my permissions"})).toBeNull();
  expect(screen.queryByRole("button", {name: /Edit campaign|Save changes|Invite reviewer|Remove/})).toBeNull();
});

it.each(["outsider", "pendingEdit"] as const)("keeps ordinary read-only access for %s without an eligible QA invitation", async role => {
  mockReviewerEnabled = role === "outsider";
  expect(await manage(role)).toBeDisabled();
  expect(screen.getByText("This wallet has read-only access to the campaign.")).toBeVisible();
  expect(screen.queryByRole("link", {name: "View invitation"})).toBeNull();
});

it("does not offer a wallet transaction or prompt to save a reverted edit", async () => {
  const title = await manage("admin");
  fireEvent.click(button("Edit campaign"));
  fireEvent.change(title, {target: {value: "Temporary edit"}});
  expect(button("Save changes")).toBeEnabled();
  fireEvent.change(title, {target: {value: "Actual Campaign"}});
  expect(button("Save changes")).toBeDisabled();
  fireEvent.click(button("Cancel"));
  expect(await screen.findByDisplayValue("Actual Campaign")).toBeDisabled();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(Object.keys(localStorage).some(key=>key.startsWith("ckboost:revamp:creation:"))).toBe(false);
});

it.each(["view","pendingEdit","outsider"] as const)("blocks direct schedule edits for %s on an approved campaign",async role=>{
  await manage(role,false,true,true);
  expect(screen.getByLabelText("Start time")).toBeDisabled();
  expect(screen.getByLabelText("End time")).toBeDisabled();
  expect(screen.queryByRole("button",{name:"Save changes"})).toBeNull();
});

it("puts save and cancel above the schedule for Edit without moving the start of an approved running campaign", async () => {
  await manage("acceptedEdit", false, true);
  const tabs=screen.getByRole("tablist", {name: "Campaign setup"});
  const config=screen.getByRole("heading", {name: "Campaign Configurations"});
  const details=screen.getByRole("heading", {name: "Campaign details"});
  const ordered=[button("Cancel"),button("Save changes"),tabs,config,details];
  for(let i=1;i<ordered.length;i++){
    expect(ordered[i-1].compareDocumentPosition(ordered[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }
  expect(screen.getByLabelText("Start time")).toBeDisabled();
  expect(screen.getByLabelText("End time")).toBeEnabled();
  expect(screen.getByRole("toolbar",{name:"Format Full description"})).toBeVisible();
  expect(button("Drafts")).toBeEnabled();
  expect(button("Save changes")).toBeDisabled();
});
