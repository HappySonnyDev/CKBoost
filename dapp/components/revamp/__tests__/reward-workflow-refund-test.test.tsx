import React,{StrictMode} from "react";
import {render,screen,fireEvent,waitFor} from "@testing-library/react";
import {RevampThemeProvider} from "../theme";
import {RewardWorkflowRefundTest} from "../reward-workflow-refund-test";
import {readWorkflowRefundTest,prepareWorkflowRefundTest,signWorkflowRefundTest,broadcastWorkflowRefundTest,checkWorkflowRefundTest,type WorkflowRefundTestReceipt} from "@/lib/revamp/reward-workflow-refund-test";
const id=`0x${"5".repeat(64)}`,actor=`0x${"6".repeat(64)}`,mockClient={},mockOpen=jest.fn();let mockSigner:unknown,mockReceipt:WorkflowRefundTestReceipt|null=null;
jest.mock("@ckb-ccc/connector-react",()=>({ccc:{...jest.requireActual("@ckb-ccc/core"),useSigner:()=>mockSigner,useCcc:()=>({client:mockClient,open:mockOpen})}}));
jest.mock("../site-shell",()=>({RevampSiteShell:({children}:{children:React.ReactNode})=><div>{children}</div>}));
jest.mock("@/lib/revamp/reward-workflow-refund-test",()=>({WORKFLOW_REFUND_TEST:{campaignTypeId:`0x${"5".repeat(64)}`},readWorkflowRefundTest:jest.fn(),prepareWorkflowRefundTest:jest.fn(),signWorkflowRefundTest:jest.fn(),broadcastWorkflowRefundTest:jest.fn(),checkWorkflowRefundTest:jest.fn(),readWorkflowRefundTestReceipt:()=>mockReceipt}));
const data={title:"CKBoost QA 2026-11-20",ownerLockHash:actor,pool:null,canInitialize:true,stateTypeHash:`0x${"7".repeat(64)}`};
const prepared={schema:"ckboost-workflow-refund-test-initialize-prepared/v1",campaignTypeId:id,campaignTitle:data.title,ownerLockHash:actor,actorLockHash:actor,storageShannons:"45200000000",feeShannons:"100000",transactionHash:`0x${"4".repeat(64)}`};
const receipt={...prepared,schema:"ckboost-workflow-refund-test-initialize-receipt/v1",phase:"broadcast-attempted"}as WorkflowRefundTestReceipt;
beforeEach(()=>{jest.clearAllMocks();mockReceipt=null;mockSigner={client:mockClient};jest.mocked(readWorkflowRefundTest).mockResolvedValue(data as never);jest.mocked(prepareWorkflowRefundTest).mockResolvedValue(prepared as never);});
function mount(strict=false){const content=<RevampThemeProvider><RewardWorkflowRefundTest/></RevampThemeProvider>;return render(strict?<StrictMode>{content}</StrictMode>:content);}
async function review(){fireEvent.click(await screen.findByRole("button",{name:"Review empty test pool"}));await screen.findByRole("button",{name:"Sign & initialize test pool"});}
test("the first load never prepares/signs; explicit review shows exact storage, fee and zero funded rewards",async()=>{
  mount();await screen.findByRole("button",{name:"Review empty test pool"});expect(prepareWorkflowRefundTest).not.toHaveBeenCalled();await review();expect(screen.getByText("452 tCKB")).toBeInTheDocument();expect(screen.getByText("0.001 tCKB")).toBeInTheDocument();expect(screen.getByText("452.001 tCKB")).toBeInTheDocument();expect(screen.getByText("0 tCKB")).toBeInTheDocument();expect(signWorkflowRefundTest).not.toHaveBeenCalled();expect(broadcastWorkflowRefundTest).not.toHaveBeenCalled();
});
test("one click signs and submits exactly once despite double clicking",async()=>{
  let resolve:((r:WorkflowRefundTestReceipt)=>void)|undefined;jest.mocked(signWorkflowRefundTest).mockImplementation(()=>new Promise(done=>{resolve=done;}));jest.mocked(broadcastWorkflowRefundTest).mockImplementation(async()=>{mockReceipt=receipt;return receipt;});mount();await review();const button=screen.getByRole("button",{name:"Sign & initialize test pool"});fireEvent.click(button);fireEvent.click(button);await waitFor(()=>expect(signWorkflowRefundTest).toHaveBeenCalledTimes(1));mockReceipt={...receipt,phase:"signed"};resolve!(mockReceipt);await screen.findByText(/Test pool submitted/);expect(broadcastWorkflowRefundTest).toHaveBeenCalledTimes(1);
});
test("other wallets cannot review an initialization",async()=>{
  jest.mocked(readWorkflowRefundTest).mockResolvedValue({...data,canInitialize:false}as never);mount();await screen.findByText(/Switch to Account 1/);expect(screen.queryByRole("button",{name:"Review empty test pool"})).not.toBeInTheDocument();expect(prepareWorkflowRefundTest).not.toHaveBeenCalled();
});
test("saved unknown receipts survive current pool read errors without a new signature",async()=>{
  mockReceipt=receipt;jest.mocked(readWorkflowRefundTest).mockRejectedValue(Error("Six confirmations needed"));mount();await screen.findByRole("alert");expect(screen.getByRole("button",{name:"Check test pool confirmation"})).toBeInTheDocument();expect(screen.queryByRole("button",{name:"Sign & initialize test pool"})).not.toBeInTheDocument();expect(signWorkflowRefundTest).not.toHaveBeenCalled();
});
test("a saved signature can be explicitly submitted without another wallet request",async()=>{
  mockReceipt={...receipt,phase:"signed"};jest.mocked(broadcastWorkflowRefundTest).mockResolvedValue(receipt);mount();const button=await screen.findByRole("button",{name:"Submit saved test pool"});await waitFor(()=>expect(button).toBeEnabled());fireEvent.click(button);await screen.findByText(/Test pool submitted/);expect(signWorkflowRefundTest).not.toHaveBeenCalled();expect(broadcastWorkflowRefundTest).toHaveBeenCalledTimes(1);
});
test("a receipt appearing after review cannot be submitted automatically",async()=>{
  mount();await review();mockReceipt={...receipt,phase:"signed"};fireEvent.click(screen.getByRole("button",{name:"Sign & initialize test pool"}));expect(await screen.findByRole("alert")).toHaveTextContent(/saved initialization appeared/);expect(signWorkflowRefundTest).not.toHaveBeenCalled();expect(broadcastWorkflowRefundTest).not.toHaveBeenCalled();
});
test("confirmed empty pool opens only the next separate funding page",async()=>{
  mockReceipt=receipt;jest.mocked(checkWorkflowRefundTest).mockResolvedValue({status:"confirmed",confirmations:6});mount();await screen.findByRole("button",{name:"Check test pool confirmation"});jest.mocked(readWorkflowRefundTest).mockResolvedValue({...data,pool:{},canInitialize:false}as never);fireEvent.click(screen.getByRole("button",{name:"Check test pool confirmation"}));await screen.findByText(/Empty test pool confirmed/);expect(screen.getByRole("link",{name:"Open test reward funding"})).toHaveAttribute("href",`/revamp/rewards/qa/${id}/funding`);expect(signWorkflowRefundTest).not.toHaveBeenCalled();expect(prepareWorkflowRefundTest).not.toHaveBeenCalled();
});
test("StrictMode and account switches never retain a signing preview for a disconnected wallet",async()=>{
  const view=mount(true);await review();mockSigner=undefined;view.rerender(<RevampThemeProvider><RewardWorkflowRefundTest/></RevampThemeProvider>);await screen.findByRole("button",{name:"Connect wallet"});expect(screen.queryByRole("button",{name:"Sign & initialize test pool"})).not.toBeInTheDocument();fireEvent.click(screen.getByRole("button",{name:"Connect wallet"}));expect(mockOpen).toHaveBeenCalledTimes(1);expect(signWorkflowRefundTest).not.toHaveBeenCalled();
});
