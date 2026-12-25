import React,{StrictMode} from "react";
import {act,render,screen,fireEvent,waitFor} from "@testing-library/react";
import {RevampThemeProvider} from "../theme";
import {RewardWorkflowClaims} from "../reward-workflow-claims";
import {trackWinnerSignature} from "@/lib/revamp/profile-winner-signing";
import {readWorkflowClaims,prepareWorkflowClaim,signWorkflowClaim,broadcastWorkflowClaim,checkWorkflowClaim,type WorkflowClaimReceipt} from "@/lib/revamp/reward-workflow-claims";
const id=`0x${"5".repeat(64)}`,actor=`0x${"6".repeat(64)}`,user=`0x${"7".repeat(64)}`,mockClient={},mockOpen=jest.fn();let mockSigner:unknown,mockReceipt:WorkflowClaimReceipt|null=null;
jest.mock("@ckb-ccc/connector-react",()=>({ccc:{...jest.requireActual("@ckb-ccc/core"),useSigner:()=>mockSigner,useCcc:()=>({client:mockClient,open:mockOpen})}}));
jest.mock("../site-shell",()=>({RevampSiteShell:({children}:{children:React.ReactNode})=><div>{children}</div>}));
jest.mock("@/lib/revamp/reward-workflow-claims",()=>({readWorkflowClaims:jest.fn(),prepareWorkflowClaim:jest.fn(),signWorkflowClaim:jest.fn(),broadcastWorkflowClaim:jest.fn(),checkWorkflowClaim:jest.fn(),readLatestWorkflowClaimReceipt:()=>mockReceipt,describeWorkflowClaim:()=>[{quest:1,questTitle:"Test response",user,rank:1,amountShannons:"100000000"}]}));
const award={quest:1,user,rank:1,amounts:[100000000n,0n],claimed:false};
const data={snapshot:{lockHash:actor,campaignData:{metadata:{title:"QA Organizer campaign"}}},state:{concluded:true},address:"ckt1fixed-recipient",own:[award],available:[award],amount:100000000n,nativeTotal:100000000n,storage:64200000000n,canClaim:true};
const prepared={schema:"ckboost-workflow-claim-native-prepared/v1",campaignTypeId:id,actorLockHash:actor,address:"ckt1fixed-recipient",amountShannons:"100000000",feeShannons:"100000",poolStorageShannons:"64200000000",sourceOutPoint:`0x${"2".repeat(72)}`,transactionHash:`0x${"4".repeat(64)}`};
const receipt={...prepared,schema:"ckboost-workflow-claim-native-receipt/v1",phase:"broadcast-attempted"}as WorkflowClaimReceipt;
beforeEach(()=>{jest.clearAllMocks();mockReceipt=null;mockSigner={client:mockClient,getRecommendedAddressObj:async()=>({script:{hash:()=>actor}})};jest.mocked(readWorkflowClaims).mockResolvedValue(data as never);jest.mocked(prepareWorkflowClaim).mockResolvedValue(prepared as never);});
function mount(strict=false){const content=<RevampThemeProvider><RewardWorkflowClaims campaignTypeId={id}/></RevampThemeProvider>;return render(strict?<StrictMode>{content}</StrictMode>:content);}
async function review(){fireEvent.click(await screen.findByRole("button",{name:"Review reward claim"}));await screen.findByRole("button",{name:"Sign & claim rewards"});}
test("loading does not prepare/sign; the review shows fixed recipient, zero added storage and exact net wallet gain",async()=>{
  mount();await screen.findByRole("button",{name:"Review reward claim"});expect(prepareWorkflowClaim).not.toHaveBeenCalled();await review();expect(screen.getByText("0.999 tCKB")).toBeInTheDocument();expect(screen.getByText("0.001 tCKB")).toBeInTheDocument();expect(screen.getByText("0 tCKB")).toBeInTheDocument();expect(screen.getAllByText("ckt1fixed-recipient")).toHaveLength(2);expect(signWorkflowClaim).not.toHaveBeenCalled();expect(broadcastWorkflowClaim).not.toHaveBeenCalled();
});
test("one explicit click signs and submits once; repeated click cannot duplicate it",async()=>{
  let resolve:((r:WorkflowClaimReceipt)=>void)|undefined;jest.mocked(signWorkflowClaim).mockImplementation(()=>new Promise(done=>{resolve=done;}));jest.mocked(broadcastWorkflowClaim).mockImplementation(async()=>{mockReceipt=receipt;return receipt;});mount();await review();const button=screen.getByRole("button",{name:"Sign & claim rewards"});fireEvent.click(button);fireEvent.click(button);await waitFor(()=>expect(signWorkflowClaim).toHaveBeenCalledTimes(1));mockReceipt={...receipt,phase:"signed"};resolve!(mockReceipt);await screen.findByText(/Claim submitted/);expect(broadcastWorkflowClaim).toHaveBeenCalledTimes(1);expect(screen.queryByRole("button",{name:"Sign & claim rewards"})).not.toBeInTheDocument();
});
test("admin/other wallets and already claimed wallets have no claim action",async()=>{
  jest.mocked(readWorkflowClaims).mockResolvedValue({...data,own:[],available:[],amount:0n,canClaim:false}as never);const view=mount();await screen.findByText(/wallet has no published rewards/);expect(screen.queryByRole("button",{name:"Review reward claim"})).not.toBeInTheDocument();view.unmount();jest.mocked(readWorkflowClaims).mockResolvedValue({...data,own:[{...award,claimed:true}],available:[],amount:0n,canClaim:false}as never);mount();await screen.findByText("1 tCKB · Claimed");expect(screen.queryByRole("button",{name:"Review reward claim"})).not.toBeInTheDocument();
});
test("a saved uncertain claim remains recoverable even when current pool loading fails",async()=>{
  mockReceipt=receipt;jest.mocked(readWorkflowClaims).mockRejectedValue(Error("Pool needs six confirmations"));mount();await screen.findByRole("alert");expect(screen.getByRole("button",{name:"Check claim confirmation"})).toBeInTheDocument();expect(screen.queryByRole("button",{name:"Submit saved claim"})).not.toBeInTheDocument();expect(signWorkflowClaim).not.toHaveBeenCalled();expect(broadcastWorkflowClaim).not.toHaveBeenCalled();
});
test("saved signatures can be explicitly submitted without signing again",async()=>{
  mockReceipt={...receipt,phase:"signed"};jest.mocked(broadcastWorkflowClaim).mockImplementation(async()=>{mockReceipt=receipt;return receipt;});mount();fireEvent.click(await screen.findByRole("button",{name:"Submit saved claim"}));await screen.findByText(/Claim submitted/);expect(signWorkflowClaim).not.toHaveBeenCalled();expect(broadcastWorkflowClaim).toHaveBeenCalledTimes(1);
});
test("a saved signature appearing after preview must be reviewed before submission",async()=>{
  mount();await review();mockReceipt={...receipt,phase:"signed"};fireEvent.click(screen.getByRole("button",{name:"Sign & claim rewards"}));expect(await screen.findByRole("alert")).toHaveTextContent("saved claim appeared");expect(signWorkflowClaim).not.toHaveBeenCalled();expect(broadcastWorkflowClaim).not.toHaveBeenCalled();
});
test("confirmation refreshes paid status and removes signing action",async()=>{
  mockReceipt=receipt;jest.mocked(checkWorkflowClaim).mockResolvedValue({status:"confirmed",confirmations:6});mount();await screen.findByRole("button",{name:"Check claim confirmation"});jest.mocked(readWorkflowClaims).mockResolvedValue({...data,own:[{...award,claimed:true}],available:[],amount:0n,nativeTotal:0n,canClaim:false}as never);fireEvent.click(screen.getByRole("button",{name:"Check claim confirmation"}));await screen.findByText(/Reward claim confirmed/);expect(screen.getByText("1 tCKB · Claimed")).toBeInTheDocument();expect(screen.queryByRole("button",{name:"Sign & claim rewards"})).not.toBeInTheDocument();expect(signWorkflowClaim).not.toHaveBeenCalled();
});
test("switching account while preparing cannot expose the previous wallet's signing preview",async()=>{
  let resolve:((v:never)=>void)|undefined;jest.mocked(prepareWorkflowClaim).mockImplementation(()=>new Promise(done=>{resolve=done;}));const view=mount();fireEvent.click(await screen.findByRole("button",{name:"Review reward claim"}));mockSigner={client:mockClient,getRecommendedAddressObj:async()=>({script:{hash:()=>`0x${"1".repeat(64)}`}})};jest.mocked(readWorkflowClaims).mockResolvedValue({...data,own:[],available:[],amount:0n,canClaim:false}as never);view.rerender(<RevampThemeProvider><RewardWorkflowClaims campaignTypeId={id}/></RevampThemeProvider>);resolve!(prepared as never);await screen.findByText(/wallet has no published rewards/);expect(screen.queryByRole("button",{name:"Sign & claim rewards"})).not.toBeInTheDocument();expect(signWorkflowClaim).not.toHaveBeenCalled();
});
test("StrictMode and disconnected loading never sign automatically",async()=>{
  const view=mount(true);await screen.findByRole("button",{name:"Review reward claim"});view.unmount();mockSigner=undefined;mount();fireEvent.click(screen.getByRole("button",{name:"Connect wallet"}));expect(mockOpen).toHaveBeenCalledTimes(1);expect(signWorkflowClaim).not.toHaveBeenCalled();
});

test("returning to the native claim page waits for a wallet prompt from the previous page", async () => {
  let release!: () => void;
  const pending = trackWinnerSignature(actor,()=>new Promise<void>(resolve => { release = resolve; }));
  await act(async () => { mount(); });
  const earlyReads = jest.mocked(readWorkflowClaims).mock.calls.length;
  await act(async () => { mockReceipt=receipt; release(); await pending; });
  expect(earlyReads).toBe(0);
  expect(await screen.findByRole("button",{name:"Check claim confirmation"})).toBeEnabled();
  expect(signWorkflowClaim).not.toHaveBeenCalled();
  expect(broadcastWorkflowClaim).not.toHaveBeenCalled();
});
describe("Profile Claim all · native winner", () => {
  const onConfirmed = jest.fn(), onBusyChange = jest.fn();
  function inline(native = 100000000n, units = 0n) {
    return render(<RevampThemeProvider><RewardWorkflowClaims campaignTypeId={id}
      inlineClaim={{actorLockHash:actor, native, units, onConfirmed, onBusyChange}} /></RevampThemeProvider>);
  }
  test("stays inline and advances only after explicit review, signature, submission and six confirmations", async () => {
    jest.mocked(signWorkflowClaim).mockImplementationOnce(async () => mockReceipt = {...receipt,phase:"signed"});
    jest.mocked(broadcastWorkflowClaim).mockImplementationOnce(async () => mockReceipt = receipt);
    jest.mocked(checkWorkflowClaim).mockResolvedValueOnce({status:"confirmed",confirmations:5})
      .mockResolvedValueOnce({status:"confirmed",confirmations:6});
    const {container} = inline();
    await review();
    expect(signWorkflowClaim).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button",{name:"Sign & claim rewards"}));
    await screen.findByText(/Claim submitted/);
    expect(container.querySelector("main,h1,nav,a,#revamp-main")).toBeNull();
    const check = screen.getByRole("button",{name:"Check claim confirmation"});
    fireEvent.click(check);
    await screen.findByRole("alert");
    expect(onConfirmed).not.toHaveBeenCalled();
    fireEvent.click(check);
    fireEvent.click(check);
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledTimes(1));
    expect(signWorkflowClaim).toHaveBeenCalledTimes(1);
    expect(broadcastWorkflowClaim).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button")).toBeNull();
  });
  test.each([[999n,0n],[100000000n,1n]])("rejects a stale allocation %s + %s", async (native, units) => {
    inline(native, units);
    expect(await screen.findByRole("alert")).toHaveTextContent("Exit Claim all");
    expect(screen.queryByText("Review reward claim")).toBeNull();
    expect(prepareWorkflowClaim).not.toHaveBeenCalled();
  });
  test("rechecks the actual signer immediately before signing", async () => {
    let active = actor;
    mockSigner = {client:mockClient,getRecommendedAddressObj:async () => ({script:{hash:() => active}})};
    inline();
    await review();
    active = user;
    fireEvent.click(screen.getByRole("button",{name:"Sign & claim rewards"}));
    expect(await screen.findByRole("alert")).toHaveTextContent("Exit Claim all");
    expect(signWorkflowClaim).not.toHaveBeenCalled();
    expect(broadcastWorkflowClaim).not.toHaveBeenCalled();
  });
  test.each([{campaignTypeId:user},{actorLockHash:user},{amountShannons:"90000000"}])("mismatched unsigned preview %j is blocked", async patch => {
    jest.mocked(prepareWorkflowClaim).mockResolvedValueOnce({...prepared,...patch} as never);
    inline();
    fireEvent.click(await screen.findByRole("button",{name:"Review reward claim"}));
    expect(await screen.findByRole("alert")).toHaveTextContent("Exit Claim all");
    expect(screen.queryByText("Sign & claim rewards")).toBeNull();
    expect(signWorkflowClaim).not.toHaveBeenCalled();
  });
  test("a replacement receipt for the same amount cannot advance the old step", async () => {
    mockReceipt = receipt;
    inline();
    const check = await screen.findByRole("button",{name:"Check claim confirmation"});
    mockReceipt = {...receipt,transactionHash:`0x${"8".repeat(64)}`};
    fireEvent.click(check);
    expect(await screen.findByRole("alert")).toHaveTextContent("saved claim changed");
    expect(checkWorkflowClaim).not.toHaveBeenCalled();
    expect(onConfirmed).not.toHaveBeenCalled();
  });
  test("a different saved amount remains inspectable but never submitted or counted", async () => {
    mockReceipt = {...receipt,phase:"signed",amountShannons:"90000000"};
    jest.mocked(checkWorkflowClaim).mockResolvedValueOnce({status:"confirmed",confirmations:6});
    inline();
    const check = await screen.findByRole("button",{name:"Check claim confirmation"});
    expect(screen.queryByText("Submit saved claim")).toBeNull();
    await act(async () => { fireEvent.click(check); });
    expect(checkWorkflowClaim).toHaveBeenCalledWith(mockClient,mockReceipt,expect.any(Function),undefined);
    expect(screen.getByText(/Saved claim: confirmed/)).toBeVisible();
    expect(onConfirmed).not.toHaveBeenCalled();
    expect(broadcastWorkflowClaim).not.toHaveBeenCalled();
  });
  test("a matching saved claim can finish after the live allocation has been spent", async () => {
    mockReceipt = receipt;
    jest.mocked(readWorkflowClaims).mockResolvedValue({...data,amount:0n,canClaim:false} as never);
    jest.mocked(checkWorkflowClaim).mockResolvedValueOnce({status:"confirmed",confirmations:6});
    inline();
    fireEvent.click(await screen.findByRole("button",{name:"Check claim confirmation"}));
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledTimes(1));
    expect(signWorkflowClaim).not.toHaveBeenCalled();
  });
  test("closing the step while confirmation is pending suppresses the callback", async () => {
    mockReceipt = receipt;
    let finish!: () => void;
    jest.mocked(checkWorkflowClaim).mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({status:"confirmed",confirmations:6});
    }));
    const step = inline();
    fireEvent.click(await screen.findByRole("button",{name:"Check claim confirmation"}));
    expect(onBusyChange).toHaveBeenLastCalledWith(true);
    step.unmount();
    expect(onBusyChange).toHaveBeenLastCalledWith(false);
    await act(async () => finish());
    expect(onConfirmed).not.toHaveBeenCalled();
  });
});
