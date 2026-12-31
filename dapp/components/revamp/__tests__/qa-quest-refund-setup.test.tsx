import {act,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {QaQuestRefundSetup} from "../qa-quest-refund-setup";
import {fundingUpgrade,reviewFundingUpgrade} from "@/lib/revamp/qa-funding-upgrade";
let mockSigner: ReturnType<typeof account>|undefined;
function account(hash="owner"){return {getRecommendedAddressObj:async()=>({script:{hash:()=>hash}})};}
jest.mock("@ckb-ccc/connector-react",()=>({ccc:{...jest.requireActual("@ckb-ccc/core"),useSigner:()=>mockSigner,useCcc:()=>({open:jest.fn()})}}));
jest.mock("@/lib/revamp/reward-workflow-code",()=>({workflowOperatorLock:()=>({hash:()=>"owner"})}));
jest.mock("@/lib/revamp/reward-qa-scope",()=>({REWARD_QA_PROTOCOL:"independent"}));
jest.mock("@/lib/revamp/qa-funding-upgrade",()=>({
  fundingUpgradeStorage:jest.fn(async()=>({})),reviewFundingUpgrade:jest.fn(),
  fundingUpgrade:{read:jest.fn(),sign:jest.fn(),broadcast:jest.fn(),confirmation:jest.fn()},
}));
jest.mock("../site-shell",()=>({RevampSiteShell:({children}:{children:React.ReactNode})=><>{children}</>}));
jest.mock("../ui",()=>({RevampButton:"button"}));
const preview={growthShannons:"1932000000000",feeShannons:"1000000",transactionHash:"0xabc"};
const pending={...preview,phase:"broadcast-attempted"};
const click=async (name:string)=>{
  const button=await screen.findByRole("button",{name});
  await act(async()=>{fireEvent.click(button);});
};
beforeEach(()=>{
  jest.resetAllMocks();mockSigner=account();
  jest.mocked(reviewFundingUpgrade).mockResolvedValue(preview as never);
  jest.mocked(fundingUpgrade.sign).mockResolvedValue({...preview,phase:"signed"} as never);
  jest.mocked(fundingUpgrade.broadcast).mockResolvedValue(pending as never);
});
test("a replacement connector for the same wallet keeps the reviewed amount, another account clears it",async()=>{
  const view=render(<QaQuestRefundSetup active={false}/>);
  await click("Review QA release");
  await screen.findByText(/19320 tCKB/);
  mockSigner=account();view.rerender(<QaQuestRefundSetup active={false}/>);
  await screen.findByRole("button",{name:"Continue to wallet"});
  mockSigner=account("other");view.rerender(<QaQuestRefundSetup active={false}/>);
  await screen.findByText(/Switch MetaMask/);
  expect(screen.queryByText("0xabc")).toBeNull();
  expect(fundingUpgrade.sign).not.toHaveBeenCalled();
});
test("only an explicit click signs once and submits once",async()=>{
  render(<QaQuestRefundSetup active={false}/>);
  await click("Review QA release");
  const button=await screen.findByRole("button",{name:"Continue to wallet"});
  expect(fundingUpgrade.sign).not.toHaveBeenCalled();
  await act(async()=>{fireEvent.click(button);fireEvent.click(button);});
  await screen.findByText(/Submission attempted/);
  expect(fundingUpgrade.sign).toHaveBeenCalledTimes(1);
  expect(fundingUpgrade.broadcast).toHaveBeenCalledTimes(1);
});
test("restoring an attempted receipt never signs or broadcasts and waits for six confirmations",async()=>{
  jest.mocked(fundingUpgrade.read).mockReturnValue(pending as never);
  jest.mocked(fundingUpgrade.confirmation).mockResolvedValueOnce({status:"pending",confirmations:4})
    .mockResolvedValueOnce({status:"confirmed",confirmations:6});
  render(<QaQuestRefundSetup active={false}/>);
  await click("Check confirmation");
  await screen.findByText(/4\/6/);
  await click("Check confirmation");
  await screen.findByText(/Confirmed on Testnet/);
  expect(fundingUpgrade.sign).not.toHaveBeenCalled();
  expect(fundingUpgrade.broadcast).not.toHaveBeenCalled();
  expect(screen.queryByRole("button")).toBeNull();
});
test("the active deployment has no submit or sign action",async()=>{
  render(<QaQuestRefundSetup active/>);
  await waitFor(()=>expect(screen.queryByRole("button")).toBeNull());
  expect(fundingUpgrade.read).not.toHaveBeenCalled();
});
test("a saved signature needs an explicit submit click, never another signature",async()=>{
  jest.mocked(fundingUpgrade.read).mockReturnValue({...preview,phase:"signed"} as never);
  render(<QaQuestRefundSetup active={false}/>);
  const button=await screen.findByRole("button",{name:"Submit saved transaction"});
  expect(fundingUpgrade.broadcast).not.toHaveBeenCalled();
  await act(async()=>{fireEvent.click(button);});
  await screen.findByText(/Submission attempted/);
  expect(fundingUpgrade.broadcast).toHaveBeenCalledTimes(1);
  expect(fundingUpgrade.sign).not.toHaveBeenCalled();
});
