import React,{StrictMode} from "react";
import {render,screen,fireEvent,waitFor} from "@testing-library/react";
import {RevampThemeProvider} from "../theme";
import {RewardWorkflowWinnerTest} from "../reward-workflow-winner-test";
import {readWorkflowWinnerTest,prepareWorkflowWinnerTest,signWorkflowWinnerTest,broadcastWorkflowWinnerTest,checkWorkflowWinnerTest,type WorkflowWinnerTestReceipt} from "@/lib/revamp/reward-workflow-winner-test";
const id=`0x${"5".repeat(64)}`,actor=`0x${"6".repeat(64)}`,mockClient={},mockOpen=jest.fn();let mockSigner:unknown,mockReceipt:WorkflowWinnerTestReceipt|null=null;
jest.mock("@ckb-ccc/connector-react",()=>({ccc:{...jest.requireActual("@ckb-ccc/core"),useSigner:()=>mockSigner,useCcc:()=>({client:mockClient,open:mockOpen})}}));
jest.mock("../site-shell",()=>({RevampSiteShell:({children}:{children:React.ReactNode})=><div>{children}</div>}));
jest.mock("@/lib/revamp/reward-workflow-winner-test",()=>({WORKFLOW_WINNER_TEST:{campaignTypeId:`0x${"5".repeat(64)}`},readWorkflowWinnerTest:jest.fn(),prepareWorkflowWinnerTest:jest.fn(),signWorkflowWinnerTest:jest.fn(),broadcastWorkflowWinnerTest:jest.fn(),checkWorkflowWinnerTest:jest.fn(),readWorkflowWinnerTestReceipt:()=>mockReceipt}));
const data={title:"CKBoost QA 2026-11-20",ownerLockHash:actor,pool:null,canInitialize:true,stateTypeHash:`0x${"7".repeat(64)}`};
const prepared={schema:"ckboost-workflow-winner-test-initialize-prepared/v1",campaignTypeId:id,campaignTitle:data.title,ownerLockHash:actor,actorLockHash:actor,storageShannons:"55500000000",feeShannons:"100000",transactionHash:`0x${"4".repeat(64)}`};
const receipt={...prepared,schema:"ckboost-workflow-winner-test-initialize-receipt/v1",phase:"broadcast-attempted"}as WorkflowWinnerTestReceipt;
beforeEach(()=>{jest.clearAllMocks();mockReceipt=null;mockSigner={client:mockClient};jest.mocked(readWorkflowWinnerTest).mockResolvedValue(data as never);jest.mocked(prepareWorkflowWinnerTest).mockResolvedValue(prepared as never);});
function mount(strict=false){const content=<RevampThemeProvider><RewardWorkflowWinnerTest/></RevampThemeProvider>;return render(strict?<StrictMode>{content}</StrictMode>:content);}
async function review(){fireEvent.click(await screen.findByRole("button",{name:"Review empty test pool"}));await screen.findByRole("button",{name:"Sign & initialize test pool"});}
test("the first load never prepares/signs; explicit review shows exact storage, fee and zero funded rewards",async()=>{
  mount();await screen.findByRole("button",{name:"Review empty test pool"});expect(prepareWorkflowWinnerTest).not.toHaveBeenCalled();await review();expect(screen.getByText("555 tCKB")).toBeInTheDocument();expect(screen.getByText("0.001 tCKB")).toBeInTheDocument();expect(screen.getByText("555.001 tCKB")).toBeInTheDocument();expect(screen.getByText("0 QAUDT")).toBeInTheDocument();expect(signWorkflowWinnerTest).not.toHaveBeenCalled();expect(broadcastWorkflowWinnerTest).not.toHaveBeenCalled();
});
test("one click signs and submits exactly once despite double clicking",async()=>{
  let resolve:((r:WorkflowWinnerTestReceipt)=>void)|undefined;jest.mocked(signWorkflowWinnerTest).mockImplementation(()=>new Promise(done=>{resolve=done;}));jest.mocked(broadcastWorkflowWinnerTest).mockImplementation(async()=>{mockReceipt=receipt;return receipt;});mount();await review();const button=screen.getByRole("button",{name:"Sign & initialize test pool"});fireEvent.click(button);fireEvent.click(button);await waitFor(()=>expect(signWorkflowWinnerTest).toHaveBeenCalledTimes(1));mockReceipt={...receipt,phase:"signed"};resolve!(mockReceipt);await screen.findByText(/Test pool submitted/);expect(broadcastWorkflowWinnerTest).toHaveBeenCalledTimes(1);
});
test("other wallets cannot review an initialization",async()=>{
  jest.mocked(readWorkflowWinnerTest).mockResolvedValue({...data,canInitialize:false}as never);mount();await screen.findByText(/Switch to Account 1/);expect(screen.queryByRole("button",{name:"Review empty test pool"})).not.toBeInTheDocument();expect(prepareWorkflowWinnerTest).not.toHaveBeenCalled();
});
test("saved unknown receipts survive current pool read errors without a new signature",async()=>{
  mockReceipt=receipt;jest.mocked(readWorkflowWinnerTest).mockRejectedValue(Error("Six confirmations needed"));mount();await screen.findByRole("alert");expect(screen.getByRole("button",{name:"Check test pool confirmation"})).toBeInTheDocument();expect(screen.queryByRole("button",{name:"Sign & initialize test pool"})).not.toBeInTheDocument();expect(signWorkflowWinnerTest).not.toHaveBeenCalled();
});
test("a saved signature can be explicitly submitted without another wallet request",async()=>{
  mockReceipt={...receipt,phase:"signed"};jest.mocked(broadcastWorkflowWinnerTest).mockResolvedValue(receipt);mount();const button=await screen.findByRole("button",{name:"Submit saved test pool"});await waitFor(()=>expect(button).toBeEnabled());fireEvent.click(button);await screen.findByText(/Test pool submitted/);expect(signWorkflowWinnerTest).not.toHaveBeenCalled();expect(broadcastWorkflowWinnerTest).toHaveBeenCalledTimes(1);
});
test("a receipt appearing after review cannot be submitted automatically",async()=>{
  mount();await review();mockReceipt={...receipt,phase:"signed"};fireEvent.click(screen.getByRole("button",{name:"Sign & initialize test pool"}));expect(await screen.findByRole("alert")).toHaveTextContent(/saved initialization appeared/);expect(signWorkflowWinnerTest).not.toHaveBeenCalled();expect(broadcastWorkflowWinnerTest).not.toHaveBeenCalled();
});
test("confirmed empty pool opens only the next separate funding page",async()=>{
  mockReceipt=receipt;jest.mocked(checkWorkflowWinnerTest).mockResolvedValue({status:"confirmed",confirmations:6});mount();await screen.findByRole("button",{name:"Check test pool confirmation"});jest.mocked(readWorkflowWinnerTest).mockResolvedValue({...data,pool:{},canInitialize:false}as never);fireEvent.click(screen.getByRole("button",{name:"Check test pool confirmation"}));await screen.findByText(/Empty test pool confirmed/);expect(screen.getByRole("link",{name:"Open QAUDT reward actions"})).toHaveAttribute("href",`/revamp/rewards/qa/${id}/tokens`);expect(signWorkflowWinnerTest).not.toHaveBeenCalled();expect(prepareWorkflowWinnerTest).not.toHaveBeenCalled();
});
test("StrictMode and account switches never retain a signing preview for a disconnected wallet",async()=>{
  const view=mount(true);await review();mockSigner=undefined;view.rerender(<RevampThemeProvider><RewardWorkflowWinnerTest/></RevampThemeProvider>);await screen.findByRole("button",{name:"Connect wallet"});expect(screen.queryByRole("button",{name:"Sign & initialize test pool"})).not.toBeInTheDocument();fireEvent.click(screen.getByRole("button",{name:"Connect wallet"}));expect(mockOpen).toHaveBeenCalledTimes(1);expect(signWorkflowWinnerTest).not.toHaveBeenCalled();
});
