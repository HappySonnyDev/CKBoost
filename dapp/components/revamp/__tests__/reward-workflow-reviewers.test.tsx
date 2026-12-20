import reviewerTest from "@/config/reward-workflow-reviewer-test.json";
import RewardReviewersPage from "@/app/revamp/rewards/qa/[campaignTypeId]/reviewers/page";
import {StrictMode} from "react";
import {fireEvent,render,screen} from "@testing-library/react";
import pools from "@/config/reward-workflow-pools.json";
import {RewardWorkflowReviewers} from "../reward-workflow-reviewers";
import {RevampThemeProvider} from "../theme";
import {readWorkflowReviewers,prepareWorkflowReviewer,signWorkflowReviewer,broadcastWorkflowReviewer,checkWorkflowReviewer,type WorkflowReviewerReceipt} from "@/lib/revamp/reward-workflow-reviewers";
const id=pools.pools[0].campaignTypeId,address=pools.testReviewer.address,owner="0xf3da4d6310b03c2c62f3ce5d6b1573da3432549b7e2faa78d84e4a6e7b245192",mockClient={},mockOpen=jest.fn();
let mockSigner:unknown,mockReceipt:WorkflowReviewerReceipt|null=null;
jest.mock("@ckb-ccc/connector-react",()=>({ccc:{...jest.requireActual("@ckb-ccc/core"),useSigner:()=>mockSigner,useCcc:()=>({client:mockClient,open:mockOpen})}}));
jest.mock("next/navigation",()=>({redirect:(path:string)=>{throw Error(path);},notFound:()=>{throw Error("Not found");}}));
jest.mock("../site-shell",()=>({RevampSiteShell:({children}:{children:React.ReactNode})=><div>{children}</div>}));
jest.mock("../reward-workflow-acceptance",()=>({RewardWorkflowAcceptance:()=> <div>Accept invitation panel</div>}));
jest.mock("@/lib/revamp/reward-workflow-deployment",()=>({REWARD_WORKFLOW_OWNER:"0xf3da4d6310b03c2c62f3ce5d6b1573da3432549b7e2faa78d84e4a6e7b245192"}));
jest.mock("@/lib/revamp/reward-workflow-reviewers",()=>({readWorkflowReviewers:jest.fn(),prepareWorkflowReviewer:jest.fn(),signWorkflowReviewer:jest.fn(),broadcastWorkflowReviewer:jest.fn(),checkWorkflowReviewer:jest.fn(),readWorkflowReviewerReceipt:()=>mockReceipt}));
const data={snapshot:{lockHash:owner,capabilities:{roles:{admin:true}},campaignData:{metadata:{title:"QA Organizer campaign"}}},state:{reviewers:[]}};
const prepared={schema:"ckboost-workflow-reviewer-prepared/v1",campaignTypeId:id,campaignTitle:"QA Organizer campaign",address,edit:false,transactionHash:`0x${"4".repeat(64)}`,addedStorageShannons:"3400000000",feeShannons:"100000"};
const receipt={...prepared,schema:"ckboost-workflow-reviewer-receipt/v1",phase:"broadcast-attempted"}as WorkflowReviewerReceipt;
beforeEach(()=>{jest.clearAllMocks();mockReceipt=null;mockSigner={client:mockClient};jest.mocked(readWorkflowReviewers).mockResolvedValue(data as never);jest.mocked(prepareWorkflowReviewer).mockResolvedValue(prepared as never);});
function mount(strict=false){const content=<RevampThemeProvider><RewardWorkflowReviewers campaignTypeId={id}/></RevampThemeProvider>;return render(strict?<StrictMode>{content}</StrictMode>:content);}
async function preview(){fireEvent.click(await screen.findByRole("button",{name:"Review invitation"}));await screen.findByRole("button",{name:"Sign & invite reviewer"});}
test("loading reviewers and preparing a preview never request a wallet signature",async()=>{
  mount();expect(await screen.findByText("No reward reviewers yet.")).toBeInTheDocument();expect(screen.getByLabelText("Reviewer Testnet address")).toHaveValue(address);expect(prepareWorkflowReviewer).not.toHaveBeenCalled();await preview();
  expect(screen.getByText("34 tCKB")).toBeInTheDocument();expect(screen.getByText("0.001 tCKB")).toBeInTheDocument();expect(screen.getByText("View · pending acceptance")).toBeInTheDocument();expect(signWorkflowReviewer).not.toHaveBeenCalled();expect(broadcastWorkflowReviewer).not.toHaveBeenCalled();
});
test("one explicit signing action signs and broadcasts once, then offers confirmation",async()=>{
  jest.mocked(signWorkflowReviewer).mockImplementation(async()=>{mockReceipt={...receipt,phase:"signed"};return mockReceipt;});jest.mocked(broadcastWorkflowReviewer).mockImplementation(async()=>{mockReceipt=receipt;return receipt;});mount();await preview();fireEvent.click(screen.getByRole("button",{name:"Sign & invite reviewer"}));await screen.findByText(/Invitation submitted/);
  expect(signWorkflowReviewer).toHaveBeenCalledTimes(1);expect(broadcastWorkflowReviewer).toHaveBeenCalledTimes(1);expect(screen.queryByRole("button",{name:"Sign & invite reviewer"})).not.toBeInTheDocument();expect(screen.getByRole("button",{name:"Check invitation confirmation"})).toBeInTheDocument();
});
test("changing a reviewed address removes the old signing action",async()=>{mount();await preview();fireEvent.change(screen.getByLabelText("Reviewer Testnet address"),{target:{value:"ckt1different"}});expect(screen.queryByRole("button",{name:"Sign & invite reviewer"})).not.toBeInTheDocument();expect(signWorkflowReviewer).not.toHaveBeenCalled();});
test("a restored uncertain broadcast is checked without a second signature",async()=>{mockReceipt=receipt;jest.mocked(checkWorkflowReviewer).mockResolvedValue({status:"confirmed",confirmations:6});mount();fireEvent.click(await screen.findByRole("button",{name:"Check invitation confirmation"}));await screen.findByText(/Invitation confirmed/);expect(prepareWorkflowReviewer).not.toHaveBeenCalled();expect(signWorkflowReviewer).not.toHaveBeenCalled();});
test("a different wallet can view current reviewers but cannot invite",async()=>{jest.mocked(readWorkflowReviewers).mockResolvedValue({...data,snapshot:{...data.snapshot,lockHash:"Account 2",capabilities:{roles:{admin:false}}}}as never);mount();await screen.findByText("Switch to Account 1 to invite reward reviewers.");expect(screen.queryByRole("button",{name:"Review invitation"})).not.toBeInTheDocument();expect(prepareWorkflowReviewer).not.toHaveBeenCalled();});
test("StrictMode finishes the read-only load",async()=>{mount(true);await screen.findByText("No reward reviewers yet.");expect(signWorkflowReviewer).not.toHaveBeenCalled();});
test("a disconnected wallet gets one connect action and no chain mutation",()=>{mockSigner=undefined;mount();fireEvent.click(screen.getByRole("button",{name:"Connect wallet"}));expect(mockOpen).toHaveBeenCalledTimes(1);expect(readWorkflowReviewers).not.toHaveBeenCalled();expect(signWorkflowReviewer).not.toHaveBeenCalled();});
test("a pool read error cannot expose an invitation signing action",async()=>{jest.mocked(readWorkflowReviewers).mockRejectedValue(Error("Pool verification failed"));mount();expect(await screen.findByRole("alert")).toHaveTextContent("Pool verification failed");expect(screen.queryByRole("button",{name:"Sign & invite reviewer"})).not.toBeInTheDocument();});
test("only the pending invited wallet sees the acceptance panel",async()=>{const actor=pools.testReviewer.lockHash;jest.mocked(readWorkflowReviewers).mockResolvedValue({...data,snapshot:{...data.snapshot,lockHash:actor,capabilities:{roles:{admin:false}}},state:{reviewers:[{lock:actor,edit:false,accepted:false}]}}as never);mockReceipt=receipt;mount();await screen.findByText("Accept invitation panel");expect(screen.queryByText("Switch to Account 1 to invite reward reviewers.")).not.toBeInTheDocument();expect(screen.queryByRole("button",{name:"Check invitation confirmation"})).not.toBeInTheDocument();});
test("an accepted wallet sees its current active permission instead of another acceptance action",async()=>{const actor=pools.testReviewer.lockHash;jest.mocked(readWorkflowReviewers).mockResolvedValue({...data,snapshot:{...data.snapshot,lockHash:actor,capabilities:{roles:{admin:false}}},state:{reviewers:[{lock:actor,edit:false,accepted:true}]}}as never);mount();await screen.findByText("Your View reviewer permission is accepted.");expect(screen.queryByText("Accept invitation panel")).not.toBeInTheDocument();});

test("old V2 reward-reviewer URLs redirect to campaign permissions while V1 keeps its own workspace", async () => {
  const campaign = reviewerTest.campaignTypeId;
  const path = `/revamp/campaign/${campaign}/reviewers`;
  await expect(RewardReviewersPage({params: Promise.resolve({campaignTypeId: campaign.toUpperCase()})})).rejects.toThrow(path);
  const old = await RewardReviewersPage({params: Promise.resolve({campaignTypeId: id})});
  expect(old.type).toBe(RewardWorkflowReviewers);
  expect(old.props.campaignTypeId).toBe(id);
  expect(prepareWorkflowReviewer).not.toHaveBeenCalled();
});
