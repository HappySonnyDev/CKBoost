import React,{StrictMode} from "react";
import {render,screen,fireEvent,waitFor} from "@testing-library/react";
import {RevampThemeProvider} from "../theme";
import {RewardWorkflowRefunds} from "../reward-workflow-refunds";
import {readWorkflowRefunds,prepareWorkflowRefund,signWorkflowRefund,broadcastWorkflowRefund,checkWorkflowRefund,type WorkflowRefundReceipt} from "@/lib/revamp/reward-workflow-refunds";
const id=`0x${"5".repeat(64)}`,actor=`0x${"6".repeat(64)}`,mockClient={},mockOpen=jest.fn();let mockSigner:unknown,mockReceipt:WorkflowRefundReceipt|null=null;
jest.mock("@ckb-ccc/connector-react",()=>({ccc:{...jest.requireActual("@ckb-ccc/core"),useSigner:()=>mockSigner,useCcc:()=>({client:mockClient,open:mockOpen})}}));
jest.mock("../site-shell",()=>({RevampSiteShell:({children}:{children:React.ReactNode})=><div>{children}</div>}));
jest.mock("@/lib/revamp/reward-workflow-refunds",()=>({readWorkflowRefunds:jest.fn(),prepareWorkflowRefund:jest.fn(),signWorkflowRefund:jest.fn(),broadcastWorkflowRefund:jest.fn(),checkWorkflowRefund:jest.fn(),readLatestWorkflowRefundReceipt:()=>mockReceipt,describeWorkflowRefund:()=>[{quest:1,questTitle:"Test response",amountShannons:"100000000"}]}));
const data={snapshot:{lockHash:actor,campaignData:{metadata:{title:"QA Organizer campaign"}}},state:{concluded:true,owner:actor},address:"ckt1owner",unused:100000000n,liability:100000000n,nativeTotal:200000000n,storage:64200000000n,isOwner:true,canRefund:true};
const prepared={schema:"ckboost-workflow-refund-native-prepared/v1",campaignTypeId:id,actorLockHash:actor,address:"ckt1owner",amountShannons:"100000000",feeShannons:"100000",poolStorageShannons:"64200000000",sourceOutPoint:`0x${"2".repeat(72)}`,transactionHash:`0x${"4".repeat(64)}`};
const receipt={...prepared,schema:"ckboost-workflow-refund-native-receipt/v1",phase:"broadcast-attempted"}as WorkflowRefundReceipt;
beforeEach(()=>{jest.clearAllMocks();mockReceipt=null;mockSigner={client:mockClient,getRecommendedAddressObj:async()=>({script:{hash:()=>actor}})};jest.mocked(readWorkflowRefunds).mockResolvedValue(data as never);jest.mocked(prepareWorkflowRefund).mockResolvedValue(prepared as never);});
function mount(strict=false){const content=<RevampThemeProvider><RewardWorkflowRefunds campaignTypeId={id}/></RevampThemeProvider>;return render(strict?<StrictMode>{content}</StrictMode>:content);}
async function review(){fireEvent.click(await screen.findByRole("button",{name:"Review unused reward refund"}));await screen.findByRole("button",{name:"Sign & return unused rewards"});}
test("owner review separates unused funds, winner liabilities and storage, showing exact fee and payout",async()=>{
  mount();await screen.findByRole("button",{name:"Review unused reward refund"});expect(prepareWorkflowRefund).not.toHaveBeenCalled();await review();expect(screen.getByText("Reserved for winners")).toBeInTheDocument();expect(screen.getByText("0.999 tCKB")).toBeInTheDocument();expect(screen.getByText("0.001 tCKB")).toBeInTheDocument();expect(screen.getByText("0 tCKB")).toBeInTheDocument();expect(screen.getByText("ckt1owner")).toBeInTheDocument();expect(signWorkflowRefund).not.toHaveBeenCalled();
});
test("zero unused balance never offers a refund transaction",async()=>{
  jest.mocked(readWorkflowRefunds).mockResolvedValue({...data,unused:0n,canRefund:false}as never);mount();await screen.findByText("No unused rewards to return.");expect(screen.queryByRole("button",{name:"Review unused reward refund"})).not.toBeInTheDocument();expect(prepareWorkflowRefund).not.toHaveBeenCalled();expect(signWorkflowRefund).not.toHaveBeenCalled();
});
test("non-owner wallets can read reserved balances but cannot request a refund",async()=>{
  jest.mocked(readWorkflowRefunds).mockResolvedValue({...data,isOwner:false,canRefund:false}as never);mount();await screen.findByText(/Switch to the campaign Organizer owner/);expect(screen.getByText("Reserved for winners")).toBeInTheDocument();expect(screen.queryByRole("button",{name:"Review unused reward refund"})).not.toBeInTheDocument();
});
test("one explicit click signs and submits once; repeated clicks cannot duplicate",async()=>{
  let resolve:((r:WorkflowRefundReceipt)=>void)|undefined;jest.mocked(signWorkflowRefund).mockImplementation(()=>new Promise(done=>{resolve=done;}));jest.mocked(broadcastWorkflowRefund).mockImplementation(async()=>{mockReceipt=receipt;return receipt;});mount();await review();const button=screen.getByRole("button",{name:"Sign & return unused rewards"});fireEvent.click(button);fireEvent.click(button);await waitFor(()=>expect(signWorkflowRefund).toHaveBeenCalledTimes(1));mockReceipt={...receipt,phase:"signed"};resolve!(mockReceipt);await screen.findByText(/Refund submitted/);expect(broadcastWorkflowRefund).toHaveBeenCalledTimes(1);
});
test("an uncertain receipt survives a fresh pool read failure without repeat signing",async()=>{
  mockReceipt=receipt;jest.mocked(readWorkflowRefunds).mockRejectedValue(Error("Pool needs six confirmations"));mount();await screen.findByRole("alert");expect(screen.getByRole("button",{name:"Check refund confirmation"})).toBeInTheDocument();expect(screen.queryByRole("button",{name:"Submit saved refund"})).not.toBeInTheDocument();expect(signWorkflowRefund).not.toHaveBeenCalled();
});
test("a saved signature requires explicit recovery submission and is not signed again",async()=>{
  mockReceipt={...receipt,phase:"signed"};jest.mocked(broadcastWorkflowRefund).mockResolvedValue(receipt);mount();fireEvent.click(await screen.findByRole("button",{name:"Submit saved refund"}));await screen.findByText(/Refund submitted/);expect(signWorkflowRefund).not.toHaveBeenCalled();expect(broadcastWorkflowRefund).toHaveBeenCalledTimes(1);
});
test("receipt appearing after preview cannot be automatically submitted",async()=>{
  mount();await review();mockReceipt={...receipt,phase:"signed"};fireEvent.click(screen.getByRole("button",{name:"Sign & return unused rewards"}));expect(await screen.findByRole("alert")).toHaveTextContent("saved refund appeared");expect(signWorkflowRefund).not.toHaveBeenCalled();expect(broadcastWorkflowRefund).not.toHaveBeenCalled();
});
test("confirmed refund refreshes zero unused balance and preserves liability display",async()=>{
  mockReceipt=receipt;jest.mocked(checkWorkflowRefund).mockResolvedValue({status:"confirmed",confirmations:6});mount();await screen.findByRole("button",{name:"Check refund confirmation"});jest.mocked(readWorkflowRefunds).mockResolvedValue({...data,unused:0n,nativeTotal:100000000n,canRefund:false}as never);fireEvent.click(screen.getByRole("button",{name:"Check refund confirmation"}));await screen.findByText(/Unused reward refund confirmed/);expect(screen.getByText("No unused rewards to return.")).toBeInTheDocument();expect(screen.getByText("Reserved for winners")).toBeInTheDocument();expect(signWorkflowRefund).not.toHaveBeenCalled();
});
test("account switch discards the old preview; StrictMode and disconnected loads never sign",async()=>{
  const view=mount(true);await review();mockSigner=undefined;view.rerender(<RevampThemeProvider><RewardWorkflowRefunds campaignTypeId={id}/></RevampThemeProvider>);await screen.findByRole("button",{name:"Connect wallet"});expect(screen.queryByRole("button",{name:"Sign & return unused rewards"})).not.toBeInTheDocument();fireEvent.click(screen.getByRole("button",{name:"Connect wallet"}));expect(mockOpen).toHaveBeenCalledTimes(1);expect(signWorkflowRefund).not.toHaveBeenCalled();
});
