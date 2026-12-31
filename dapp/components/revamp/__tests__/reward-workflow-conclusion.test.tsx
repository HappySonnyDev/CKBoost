import reviewerTest from "@/config/reward-workflow-reviewer-test.json";
import {ReviewerPoolPendingError} from "@/lib/revamp/campaign-mutation";
import {StrictMode} from "react";
import {act,fireEvent,render,screen} from "@testing-library/react";
import {RewardWorkflowConclusion} from "../reward-workflow-conclusion";
import {RevampThemeProvider} from "../theme";
import {readWorkflowConclusion,prepareWorkflowConclusion,signWorkflowConclusion,broadcastWorkflowConclusion,checkWorkflowConclusion,type WorkflowConclusionReceipt} from "@/lib/revamp/reward-workflow-conclusion";
const id=`0x${"5".repeat(64)}`,actor=`0x${"6".repeat(64)}`,user=`0x${"7".repeat(64)}`,mockClient={},mockOpen=jest.fn();let mockSigner:unknown,mockReceipt:WorkflowConclusionReceipt|null=null;
jest.mock("@ckb-ccc/connector-react",()=>({ccc:{...jest.requireActual("@ckb-ccc/core"),useSigner:()=>mockSigner,useCcc:()=>({client:mockClient,open:mockOpen})}}));
jest.mock("../site-shell",()=>({RevampSiteShell:({children}:{children:React.ReactNode})=><div>{children}</div>}));
jest.mock("../ui",()=>({...jest.requireActual("../ui"),RevampSelect:({label,value,onValueChange,options,disabled}:{label:string;value:string;onValueChange:(value:string)=>void;options:{value:string;label:string}[];disabled?:boolean})=><label>{label}<select aria-label={label} value={value} disabled={disabled} onChange={event=>onValueChange(event.target.value)}>{options.map(o=><option value={o.value} key={o.value}>{o.label}</option>)}</select></label>}));
jest.mock("@/lib/revamp/reward-workflow-funding",()=>({parseWorkflowCkbAmount:(text:string)=>BigInt(text)*100_000_000n}));
jest.mock("@/lib/revamp/reward-workflow-conclusion",()=>({readWorkflowConclusion:jest.fn(),prepareWorkflowConclusion:jest.fn(),signWorkflowConclusion:jest.fn(),broadcastWorkflowConclusion:jest.fn(),checkWorkflowConclusion:jest.fn(),readWorkflowConclusionReceipt:()=>mockReceipt,describeWorkflowConclusion:(value:{mode:string})=>value.mode==="no-winners"?[]:[{quest:1,questTitle:"Test response",user,name:"QA Contributor",rank:1,amountShannons:"100000000",address:"ckt1locked-recipient"}]}));
const data={snapshot:{lockHash:actor,campaignData:{metadata:{title:"QA Organizer campaign"},quests:[{quest_id:1,metadata:{title:"Test response"}}]}},state:{concluded:false,quotas:[{quest:1,balances:[100000000n,0n]}],awards:[]},canPublish:true,candidates:[{user,name:"QA Contributor",quests:[1],address:"ckt1locked-recipient"}],nativeTotal:100000000n,storage:48600000000n};
const prepared={schema:"ckboost-workflow-conclude-native-prepared/v1",campaignTypeId:id,actorLockHash:actor,address:"ckt1publisher",mode:"winners",winners:[{quest:1,user,rank:1,amountShannons:"100000000"}],addedStorageShannons:"15600000000",reservedShannons:"100000000",unusedShannons:"0",feeShannons:"100000",transactionHash:`0x${"4".repeat(64)}`};
const receipt={...prepared,schema:"ckboost-workflow-conclude-native-receipt/v1",phase:"broadcast-attempted"}as WorkflowConclusionReceipt;
beforeEach(()=>{jest.clearAllMocks();mockReceipt=null;mockSigner={client:mockClient,getRecommendedAddressObj:async()=>({script:{hash:()=>actor}})};jest.mocked(readWorkflowConclusion).mockResolvedValue(data as never);jest.mocked(prepareWorkflowConclusion).mockResolvedValue(prepared as never);});
function mount(strict=false){const content=<RevampThemeProvider><RewardWorkflowConclusion campaignTypeId={id}/></RevampThemeProvider>;return render(strict?<StrictMode>{content}</StrictMode>:content);}
async function preview(){fireEvent.click(await screen.findByRole("button",{name:"Review final results"}));await screen.findByRole("button",{name:"Sign & publish results"});}
test("clears native publication consent and the previous receipt when a wallet reuses its signer", async () => {
  let replaced = () => {};
  const unsubscribe = jest.fn();
  mockSigner = {...mockSigner as object, onReplaced: (listener: () => void) => {
    replaced = listener;
    return unsubscribe;
  }};
  const {unmount} = mount();
  await preview();
  fireEvent.click(screen.getByRole("checkbox"));
  mockReceipt = receipt;
  await act(async () => replaced());
  expect(screen.queryByRole("button", {name:"Sign & publish results"})).toBeNull();
  expect(await screen.findByText(receipt.transactionHash)).toBeInTheDocument();
  mockReceipt = null;
  await act(async () => replaced());
  expect(screen.queryByText(receipt.transactionHash)).toBeNull();
  await preview();
  expect(screen.getByRole("checkbox")).not.toBeChecked();
  expect(signWorkflowConclusion).not.toHaveBeenCalled();
  expect(broadcastWorkflowConclusion).not.toHaveBeenCalled();
  unmount();
  expect(unsubscribe).toHaveBeenCalled();
});
test("loads accepted candidates without preparing/signing and reviews storage separately from existing reserved rewards",async()=>{
  mount();await screen.findByRole("button",{name:"Review final results"});expect(prepareWorkflowConclusion).not.toHaveBeenCalled();expect(screen.getByLabelText("Winner 1 contributor")).toHaveValue(user);await preview();expect(screen.getByText("156 tCKB")).toBeInTheDocument();expect(screen.getByText("156.001 tCKB")).toBeInTheDocument();expect(screen.getByRole("button",{name:"Sign & publish results"})).toBeDisabled();expect(signWorkflowConclusion).not.toHaveBeenCalled();expect(broadcastWorkflowConclusion).not.toHaveBeenCalled();
});
test("explicit conclusion acknowledgement and one click sign once and submit once",async()=>{
  jest.mocked(signWorkflowConclusion).mockImplementation(async()=>{mockReceipt={...receipt,phase:"signed"};return mockReceipt;});jest.mocked(broadcastWorkflowConclusion).mockImplementation(async()=>{mockReceipt=receipt;return receipt;});mount();await preview();fireEvent.click(screen.getByRole("checkbox"));fireEvent.click(screen.getByRole("button",{name:"Sign & publish results"}));await screen.findByText(/Results submitted/);expect(signWorkflowConclusion).toHaveBeenCalledTimes(1);expect(broadcastWorkflowConclusion).toHaveBeenCalledTimes(1);
});
test("editing a reviewed bonus clears both the signing action and final acknowledgement",async()=>{mount();await preview();fireEvent.click(screen.getByRole("checkbox"));fireEvent.change(screen.getByLabelText("Winner 1 bonus (tCKB)"),{target:{value:"0"}});expect(screen.queryByRole("button",{name:"Sign & publish results"})).not.toBeInTheDocument();await preview();expect(screen.getByRole("checkbox")).not.toBeChecked();expect(signWorkflowConclusion).not.toHaveBeenCalled();});
test("no-winner mode is an explicit selection and still requires conclusion acknowledgement",async()=>{
  jest.mocked(prepareWorkflowConclusion).mockResolvedValue({...prepared,mode:"no-winners",winners:[],reservedShannons:"0",unusedShannons:"100000000",addedStorageShannons:"0"}as never);mount();await screen.findByRole("button",{name:"Review final results"});fireEvent.change(screen.getByLabelText("Conclusion mode"),{target:{value:"no-winners"}});await preview();expect(prepareWorkflowConclusion).toHaveBeenCalledWith(mockSigner,id,"no-winners",[],expect.any(Function));expect(screen.getByText("Conclude this QA reward pool without winners.")).toBeInTheDocument();expect(screen.getByRole("button",{name:"Sign & publish results"})).toBeDisabled();
});
test("the heading distinguishes editors, viewers and published results without changing claim or refund routes",async()=>{
  const editor=mount();
  await screen.findByRole("heading",{level:1,name:"Publish reward results"});
  editor.unmount();
  jest.mocked(readWorkflowConclusion).mockResolvedValue({...data,canPublish:false}as never);
  const view=mount();
  await screen.findByText(/current permission is read only/);
  expect(screen.getByRole("heading",{level:1,name:"Reward results"})).toBeVisible();
  expect(screen.queryByRole("button",{name:"Review final results"})).not.toBeInTheDocument();
  view.unmount();
  jest.mocked(readWorkflowConclusion).mockResolvedValue({...data,canPublish:false,state:{...data.state,concluded:true}}as never);
  mount();
  await screen.findByText("This QA reward pool was concluded without winners.");
  expect(screen.getByRole("heading",{level:1,name:"Published reward results"})).toBeVisible();
  expect(screen.getByText("These results are read only.")).toBeVisible();
  expect(screen.getByRole("link",{name:/Check reward eligibility/})).toHaveAttribute("href",`/revamp/rewards/qa/${id}/claims`);
  expect(screen.getByRole("link",{name:/View unused rewards/})).toHaveAttribute("href",`/revamp/rewards/qa/${id}/refunds`);
  expect(screen.queryByRole("button",{name:"Review final results"})).not.toBeInTheDocument();
  expect(signWorkflowConclusion).not.toHaveBeenCalled();
});
test("a claimed Testnet bonus does not confirm the separate organizer declaration",async()=>{
  jest.mocked(readWorkflowConclusion).mockResolvedValue({...data,canPublish:false,state:{...data.state,concluded:true,
    awards:[{quest:1,user,rank:1,amounts:[100000000n,0n],claimed:true,mainnetCkb:25000000n}]}}as never);
  mount();
  await screen.findByText("1 tCKB · Claimed");
  expect(screen.getByText(/0\.25 CKB on Mainnet/)).toHaveTextContent("not verified by CKBoost");
  expect(signWorkflowConclusion).not.toHaveBeenCalled();
});
test("saved uncertain results survive a current-pool read failure without another signature",async()=>{mockReceipt=receipt;jest.mocked(readWorkflowConclusion).mockRejectedValue(Error("Latest pool needs six confirmations"));mount();await screen.findByRole("alert");expect(screen.getByRole("button",{name:"Check results confirmation"})).toBeInTheDocument();expect(prepareWorkflowConclusion).not.toHaveBeenCalled();expect(signWorkflowConclusion).not.toHaveBeenCalled();});
test("a saved signature appearing after preview must be reviewed before submission",async()=>{mount();await preview();fireEvent.click(screen.getByRole("checkbox"));mockReceipt={...receipt,phase:"signed"};fireEvent.click(screen.getByRole("button",{name:"Sign & publish results"}));expect(await screen.findByRole("alert")).toHaveTextContent("saved result transaction appeared");expect(broadcastWorkflowConclusion).not.toHaveBeenCalled();});
test("keeps the original native receipt checkable after a stalled confirmation", async () => {
  mockReceipt = receipt;
  jest.mocked(checkWorkflowConclusion).mockImplementationOnce(() => new Promise(() => {}));
  mount();
  const check = await screen.findByRole("button", {name:"Check results confirmation"});
  jest.useFakeTimers();
  try {
    fireEvent.click(check);
    await act(async () => { await jest.advanceTimersByTimeAsync(30_001); });
    expect(screen.getByRole("alert")).toHaveTextContent(/timed out/);
    expect(screen.getByText(receipt.transactionHash)).toBeInTheDocument();
    expect(check).toBeEnabled();
    expect(signWorkflowConclusion).not.toHaveBeenCalled();
    expect(broadcastWorkflowConclusion).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});
test("confirmation refreshes the concluded state and frozen winners",async()=>{
  mockReceipt=receipt;jest.mocked(checkWorkflowConclusion).mockResolvedValue({status:"confirmed",confirmations:6});mount();await screen.findByRole("button",{name:"Check results confirmation"});jest.mocked(readWorkflowConclusion).mockResolvedValue({...data,canPublish:false,state:{...data.state,concluded:true,awards:[{quest:1,user,rank:1,amounts:[100000000n,0n],claimed:false}]}}as never);fireEvent.click(screen.getByRole("button",{name:"Check results confirmation"}));await screen.findByText(/Results confirmed/);expect(screen.getByRole("heading",{name:"Published winners"})).toBeInTheDocument();expect(screen.getByText("1 tCKB · Unclaimed")).toBeInTheDocument();expect(signWorkflowConclusion).not.toHaveBeenCalled();
});
test("StrictMode read-only load completes; disconnected users can only connect",async()=>{const view=mount(true);await screen.findByRole("button",{name:"Review final results"});expect(signWorkflowConclusion).not.toHaveBeenCalled();view.unmount();mockSigner=undefined;mount();fireEvent.click(screen.getByRole("button",{name:"Connect wallet"}));expect(mockOpen).toHaveBeenCalledTimes(1);expect(signWorkflowConclusion).not.toHaveBeenCalled();});

describe("isolated reviewer campaign conclusion", () => {
  const campaign = reviewerTest.campaignTypeId;
  test("explains the prerequisites without suggesting a signature when no pool exists yet", async () => {
    jest.mocked(readWorkflowConclusion).mockRejectedValueOnce(new ReviewerPoolPendingError());
    render(<RevampThemeProvider><RewardWorkflowConclusion campaignTypeId={campaign}/></RevampThemeProvider>);
    expect(await screen.findByText(/Both reviewers must accept/)).toHaveAttribute("role","status");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button",{name:/Review conclusion|Sign/})).toBeNull();
    expect(prepareWorkflowConclusion).not.toHaveBeenCalled();
  });
  function show(canPublish: boolean, concluded = false) {
    jest.mocked(readWorkflowConclusion).mockResolvedValue({...data, canPublish,
      state: {concluded, quotas:[{quest:1, balances:[0n]}], awards:[]}, candidates:[], nativeTotal:0n, storage:34900000000n,
    } as never);
    return render(<RevampThemeProvider><RewardWorkflowConclusion campaignTypeId={campaign}/></RevampThemeProvider>);
  }
  test("only the explicit no-winner path can be previewed, with acknowledgement required before signing", async () => {
    jest.mocked(prepareWorkflowConclusion).mockResolvedValue({...prepared, campaignTypeId:campaign, mode:"no-winners", winners:[],
      reservedShannons:"0", unusedShannons:"0", addedStorageShannons:"0"} as never);
    show(true);
    const review = await screen.findByRole("button", {name:"Review conclusion without winners"});
    expect(screen.queryByLabelText("Conclusion mode")).toBeNull();
    expect(screen.queryByText("Add winner")).toBeNull();
    expect(prepareWorkflowConclusion).not.toHaveBeenCalled();
    fireEvent.click(review);
    const sign = await screen.findByRole("button", {name:"Sign & publish results"});
    expect(prepareWorkflowConclusion).toHaveBeenCalledWith(mockSigner, campaign, "no-winners", [], expect.any(Function));
    expect(screen.getByText("Conclude this QA reward pool without winners.")).toBeInTheDocument();
    expect(sign).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox"));
    expect(sign).toBeEnabled();
    expect(signWorkflowConclusion).not.toHaveBeenCalled();
    expect(broadcastWorkflowConclusion).not.toHaveBeenCalled();
  });
  test("read-only roles have no publisher controls and closed results have no claim or refund action", async () => {
    const view = show(false);
    await screen.findByText(/Only the accepted Edit reviewer/);
    expect(screen.queryByRole("button", {name:/Review conclusion|publish results/})).toBeNull();
    expect(screen.queryByText(/organizer, administrator/)).toBeNull();
    view.unmount();
    show(false, true);
    await screen.findByText("This QA reward pool was concluded without winners.");
    expect(screen.queryByRole("link", {name:/Claim|Return unused/})).toBeNull();
    expect(screen.queryByRole("button", {name:/Review conclusion|publish results/})).toBeNull();
    expect(prepareWorkflowConclusion).not.toHaveBeenCalled();
    expect(signWorkflowConclusion).not.toHaveBeenCalled();
  });
});
