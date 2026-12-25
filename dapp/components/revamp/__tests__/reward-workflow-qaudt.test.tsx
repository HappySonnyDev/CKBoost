import Tokens from "@/app/revamp/rewards/qa/[campaignTypeId]/tokens/page";
import Claims from "@/app/revamp/rewards/qa/[campaignTypeId]/token-claims/page";
import Results from "@/app/revamp/rewards/qa/[campaignTypeId]/token-results/page";
import {StrictMode} from "react";
import {act,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {REVIEW_SCAN_TIMEOUT_MS} from "@/lib/revamp/review-request";
import {trackWinnerSignature} from "@/lib/revamp/profile-winner-signing";
import {RewardWorkflowQaudt} from "../reward-workflow-qaudt";
import {RevampThemeProvider} from "../theme";
import {readWorkflowQaudt,prepareWorkflowQaudt,workflowQaudtAction,type WorkflowQaudtReceipt} from "@/lib/revamp/reward-workflow-qaudt";
const id=`0x${"5".repeat(64)}`,actor=`0x${"6".repeat(64)}` as const,mockClient={},mockOpen=jest.fn();let mockSigner:unknown,mockReceipt:WorkflowQaudtReceipt|null=null;
jest.mock("@ckb-ccc/connector-react",()=>({ccc:{...jest.requireActual("@ckb-ccc/core"),useSigner:()=>mockSigner,useCcc:()=>({client:mockClient,open:mockOpen})}}));
jest.mock("../site-shell",()=>({RevampSiteShell:({children}:{children:React.ReactNode})=><div>{children}</div>}));
jest.mock("@/lib/revamp/reward-workflow-qaudt",()=>({readWorkflowQaudt:jest.fn(),prepareWorkflowQaudt:jest.fn(),describeWorkflowQaudtClaim:(value:WorkflowQaudtReceipt)=>({address:"ckt1-frozen-winner",awards:[{quest:1,user:"0xwinner",rank:value.amountUnits==="0"?2:1,amountUnits:value.nativeClaimShannons?value.amountUnits:"5",nativeShannons:value.nativeClaimShannons}]}),workflowQaudtAction:{read:()=>mockReceipt,sign:jest.fn(),broadcast:jest.fn(),confirmation:jest.fn(),archiveConfirmed:jest.fn()}}));
const data={snapshot:{campaignData:{metadata:{title:"QA token campaign"},quests:[{quest_id:1,metadata:{title:"Test response"}}]}},actor:{hash:()=>actor},state:{concluded:false,quotas:[{quest:1,balances:[0n,0n]}]},pool:{cellOutput:{capacity:55500000000n}},escrow:null,total:0n,reserved:0n,unused:0n,canDeposit:true,canConclude:true,canReclaim:false};
const prepared={campaignTypeId:id,campaignTitle:"QA token campaign",actorLockHash:actor,operation:"fund",quest:1,amountUnits:"10",balanceBefore:"0",balanceAfter:"10",reservedUnits:"0",newStorageShannons:"21800000000",feeShannons:"100000",transactionHash:`0x${"4".repeat(64)}` as const} as const;
const receipt={...prepared,schema:"ckboost-workflow-qaudt-receipt/v1",phase:"broadcast-attempted"}as WorkflowQaudtReceipt;

const recipientLock = "0x49000000100000003000000031000000abababababababababababababababababababababababababababababababab01140000001212121212121212121212121212121212121212";
let mockSiblingReceipt:unknown=null;
jest.mock("@/lib/revamp/reward-workflow-qaudt-results",()=>({readWorkflowQaudtResultsReceipt:()=>mockSiblingReceipt}));
beforeEach(()=>{jest.clearAllMocks();mockSiblingReceipt=null;mockReceipt=null;mockSigner={client:mockClient,getRecommendedAddressObj:async()=>({script:{hash:()=>actor}})};jest.mocked(readWorkflowQaudt).mockResolvedValue(data as never);jest.mocked(prepareWorkflowQaudt).mockResolvedValue(prepared as never);});
function mount(strict=false,claims=false){const content=<RevampThemeProvider><RewardWorkflowQaudt campaignTypeId={id} mode={claims?"claims":"actions"}/></RevampThemeProvider>;return render(strict?<StrictMode>{content}</StrictMode>:content);}
async function preview(){fireEvent.click(await screen.findByRole("button",{name:"Review QAUDT deposit"}));await screen.findByRole("button",{name:"Confirm & sign QAUDT action"});}
test("loading and review never sign; every action has a separate explicit preview",async()=>{mount();await screen.findByText("Total: 0 QAUDT");expect(prepareWorkflowQaudt).not.toHaveBeenCalled();await preview();expect(screen.getByLabelText("QAUDT action review")).toHaveTextContent("10 QAUDT");expect(workflowQaudtAction.sign).not.toHaveBeenCalled();expect(workflowQaudtAction.broadcast).not.toHaveBeenCalled();});
test("one explicit click signs and sends once, then restores confirmation only",async()=>{jest.mocked(workflowQaudtAction.sign).mockImplementation(async()=>{mockReceipt={...receipt,phase:"signed"};return mockReceipt;});jest.mocked(workflowQaudtAction.broadcast).mockImplementation(async()=>{mockReceipt=receipt;return receipt;});mount();await preview();fireEvent.click(screen.getByRole("button",{name:"Confirm & sign QAUDT action"}));await screen.findByText(/Transaction submitted/);expect(workflowQaudtAction.sign).toHaveBeenCalledTimes(1);expect(workflowQaudtAction.broadcast).toHaveBeenCalledTimes(1);expect(screen.queryByRole("button",{name:"Confirm & sign QAUDT action"})).not.toBeInTheDocument();expect(screen.getByRole("button",{name:"Check action confirmation"})).toBeEnabled();});
test("a receipt appearing after review stops instead of submitting another saved transaction",async()=>{mount();await preview();mockReceipt=receipt;fireEvent.click(screen.getByRole("button",{name:"Confirm & sign QAUDT action"}));expect(await screen.findByRole("alert")).toHaveTextContent(/saved action appeared/);expect(workflowQaudtAction.sign).not.toHaveBeenCalled();expect(workflowQaudtAction.broadcast).not.toHaveBeenCalled();});
test("saved receipt recovery survives failed current-state loading and never auto-broadcasts",async()=>{mockReceipt=receipt;jest.mocked(readWorkflowQaudt).mockRejectedValue(Error("RPC unavailable"));mount();await screen.findByRole("alert");expect(screen.getByRole("button",{name:"Check action confirmation"})).toBeEnabled();expect(workflowQaudtAction.broadcast).not.toHaveBeenCalled();});
test("confirmed actions archive their receipt and refresh balances before another explicit step",async()=>{mockReceipt=receipt;jest.mocked(workflowQaudtAction.confirmation).mockResolvedValue({status:"confirmed",confirmations:6});jest.mocked(workflowQaudtAction.archiveConfirmed).mockImplementation(async()=>{mockReceipt=null;});mount();fireEvent.click(await screen.findByRole("button",{name:"Check action confirmation"}));await screen.findByText(/Deposit QAUDT confirmed/);await screen.findByRole("button",{name:"Review QAUDT deposit"});expect(workflowQaudtAction.archiveConfirmed).toHaveBeenCalledTimes(1);expect(prepareWorkflowQaudt).not.toHaveBeenCalled();});
test("read-only and concluded zero-unused states expose no refund/signing action",async()=>{jest.mocked(readWorkflowQaudt).mockResolvedValue({...data,state:{...data.state,concluded:true},canDeposit:false,canConclude:false,canReclaim:false}as never);mount();await screen.findByText(/No unused QAUDT remains/);expect(screen.queryByRole("button",{name:"Review unused QAUDT return"})).not.toBeInTheDocument();expect(prepareWorkflowQaudt).not.toHaveBeenCalled();});
test("the owner can review only unused tokens while visible winner reserves stay separate",async()=>{jest.mocked(prepareWorkflowQaudt).mockResolvedValue({...prepared,operation:"reclaim",actorLock:recipientLock}as never);jest.mocked(readWorkflowQaudt).mockResolvedValue({...data,state:{...data.state,concluded:true},total:25n,reserved:10n,unused:15n,canDeposit:false,canConclude:false,canReclaim:true}as never);mount();await screen.findByText("Reserved for unclaimed winners: 10 QAUDT");fireEvent.click(screen.getByRole("button",{name:"Review unused QAUDT return"}));await screen.findByRole("button",{name:"Confirm & sign QAUDT action"});expect(prepareWorkflowQaudt).toHaveBeenCalledWith(mockSigner,id,"reclaim",0,"0",expect.any(Function));expect(workflowQaudtAction.sign).not.toHaveBeenCalled();});
test("account changes hide the old preview and StrictMode retains working read access",async()=>{const v=mount(true);await preview();mockSigner=undefined;v.rerender(<RevampThemeProvider><RewardWorkflowQaudt campaignTypeId={id}/></RevampThemeProvider>);await waitFor(()=>expect(screen.queryByLabelText("QAUDT action review")).not.toBeInTheDocument());fireEvent.click(screen.getByRole("button",{name:"Connect wallet"}));expect(mockOpen).toHaveBeenCalledTimes(1);expect(workflowQaudtAction.sign).not.toHaveBeenCalled();});
const claimData={...data,state:{...data.state,concluded:true},total:10n,reserved:5n,unused:5n,claimable:5n,canClaim:true,canDeposit:false,canConclude:false,canReclaim:true};
const claimPrepared={...prepared,operation:"claim",quest:0,amountUnits:"5",balanceBefore:"10",balanceAfter:"5",reservedUnits:"5",newStorageShannons:"14400000000"}as const;
test("claim page loads a frozen award and reviews payout/storage without deposit or refund controls",async()=>{
 jest.mocked(readWorkflowQaudt).mockResolvedValue(claimData as never);jest.mocked(prepareWorkflowQaudt).mockResolvedValue(claimPrepared as never);mount(false,true);await screen.findByText("Claimable now: 5 QAUDT");expect(prepareWorkflowQaudt).not.toHaveBeenCalled();expect(screen.queryByRole("button",{name:"Review QAUDT deposit"})).not.toBeInTheDocument();expect(screen.queryByRole("button",{name:"Review unused QAUDT return"})).not.toBeInTheDocument();fireEvent.click(screen.getByRole("button",{name:"Review QAUDT winner claim"}));const panel=await screen.findByLabelText("QAUDT action review");expect(panel).toHaveTextContent("5 QAUDT");expect(panel).toHaveTextContent("144 tCKB");expect(panel).toHaveTextContent("0.001 tCKB");expect(panel).toHaveTextContent("ckt1-frozen-winner");expect(prepareWorkflowQaudt).toHaveBeenCalledWith(mockSigner,id,"claim",0,"0",expect.any(Function));expect(workflowQaudtAction.sign).not.toHaveBeenCalled();
});
test("wrong or fully-claimed wallets get no claim/signing action",async()=>{
 jest.mocked(readWorkflowQaudt).mockResolvedValue({...claimData,claimable:0n,canClaim:false}as never);mount(false,true);await screen.findByText("No unclaimed QAUDT winner bonus remains for this wallet.");expect(screen.queryByRole("button",{name:"Review QAUDT winner claim"})).not.toBeInTheDocument();expect(workflowQaudtAction.sign).not.toHaveBeenCalled();expect(prepareWorkflowQaudt).not.toHaveBeenCalled();
});
test("claim receipt recovery signs/submits once and confirmation removes the claim action",async()=>{
 jest.mocked(readWorkflowQaudt).mockResolvedValue(claimData as never);jest.mocked(prepareWorkflowQaudt).mockResolvedValue(claimPrepared as never);const saved={...claimPrepared,schema:"ckboost-workflow-qaudt-receipt/v1",phase:"broadcast-attempted"}as unknown as WorkflowQaudtReceipt;
 jest.mocked(workflowQaudtAction.sign).mockImplementation(async()=>{mockReceipt={...saved,phase:"signed"};return mockReceipt;});jest.mocked(workflowQaudtAction.broadcast).mockImplementation(async()=>{mockReceipt=saved;return saved;});jest.mocked(workflowQaudtAction.confirmation).mockResolvedValue({status:"confirmed",confirmations:6});jest.mocked(workflowQaudtAction.archiveConfirmed).mockImplementation(async()=>{mockReceipt=null;});mount(false,true);fireEvent.click(await screen.findByRole("button",{name:"Review QAUDT winner claim"}));fireEvent.click(await screen.findByRole("button",{name:"Confirm & sign QAUDT action"}));await screen.findByText(/Transaction submitted/);expect(workflowQaudtAction.sign).toHaveBeenCalledTimes(1);expect(workflowQaudtAction.broadcast).toHaveBeenCalledTimes(1);jest.mocked(readWorkflowQaudt).mockResolvedValue({...claimData,total:5n,reserved:0n,claimable:0n,canClaim:false}as never);fireEvent.click(screen.getByRole("button",{name:"Check action confirmation"}));await screen.findByText("Claimable now: 0 QAUDT");expect(screen.queryByRole("button",{name:"Review QAUDT winner claim"})).not.toBeInTheDocument();
});
test("an earlier saved non-claim action offers recovery on its original page instead of a claim signature",async()=>{
 mockReceipt={...receipt,phase:"signed"};jest.mocked(readWorkflowQaudt).mockResolvedValue(claimData as never);mount(false,true);await screen.findByRole("button",{name:"Check action confirmation"});expect(screen.getByRole("link",{name:"Open saved QAUDT action →"})).toHaveAttribute("href",`/revamp/rewards/qa/${id}/tokens`);expect(screen.queryByRole("button",{name:"Submit saved signature"})).not.toBeInTheDocument();expect(screen.queryByRole("button",{name:"Review QAUDT winner claim"})).not.toBeInTheDocument();expect(workflowQaudtAction.broadcast).not.toHaveBeenCalled();
});

function pointsPage(claims = false) {
  return <RevampThemeProvider><RewardWorkflowQaudt campaignTypeId={id} mode={claims ? "claims" : "actions"} tokenKind="points" /></RevampThemeProvider>;
}

test("Points use existing wallet funds, preserve asset links and require a fresh review after switching", async () => {
  const page = mount();
  await preview();
  jest.mocked(readWorkflowQaudt).mockResolvedValue({...data,tokenKind:"points"} as never);
  jest.mocked(prepareWorkflowQaudt).mockResolvedValue({...prepared,tokenKind:"points",feeShannons:"210000"} as never);
  page.rerender(pointsPage());
  expect(screen.queryByLabelText("QAUDT action review")).not.toBeInTheDocument();
  await screen.findByText("Total: 0 Points");
  expect(screen.getByText(/Only existing Points/)).toBeInTheDocument();
  expect(screen.getByRole("link",{name:"Switch to QAUDT"})).toHaveAttribute("href",`/revamp/rewards/qa/${id}/tokens`);
  expect(screen.getByRole("link",{name:"Points winner results →"})).toHaveAttribute("href",`/revamp/rewards/qa/${id}/token-results?asset=points`);
  expect(screen.getByRole("link",{name:"Claim Points winner bonus →"})).toHaveAttribute("href",`/revamp/rewards/qa/${id}/token-claims?asset=points`);
  fireEvent.click(screen.getByRole("button",{name:"Review Points deposit"}));
  const panel = await screen.findByLabelText("Points action review");
  expect(panel).toHaveTextContent("10 Points");
  expect(panel).toHaveTextContent("0.0021 tCKB");
  expect(panel).toHaveTextContent("Quest 1 reward pool");
  expect(prepareWorkflowQaudt).toHaveBeenLastCalledWith(mockSigner,id,"fund",1,"10",expect.any(Function),"points");
  expect(workflowQaudtAction.sign).not.toHaveBeenCalled();
  expect(workflowQaudtAction.broadcast).not.toHaveBeenCalled();
});

test("a pending one-Point claim shows progress in the saved action panel", async () => {
  jest.mocked(readWorkflowQaudt).mockResolvedValue({
    ...claimData, tokenKind:"points", total:2n, unused:1n, reserved:1n, claimable:1n,
  } as never);
  mockReceipt = {...receipt, ...claimPrepared, tokenKind:"points", amountUnits:"1",
    balanceBefore:"2", balanceAfter:"1", reservedUnits:"1"};
  jest.mocked(workflowQaudtAction.confirmation).mockResolvedValueOnce({status:"pending", confirmations:2});
  render(pointsPage(true));
  await screen.findByText("Claimable now: 1 Point");
  expect(screen.getByText("Total: 2 Points")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button",{name:"Check action confirmation"}));
  const message = await screen.findByText(/2\/6 confirmations/);
  const panel = screen.getByLabelText("Points action review");
  expect(panel).toContainElement(message);
  expect(panel).toHaveTextContent("Amount1 PointBalance after1 Point");
  expect(workflowQaudtAction.sign).not.toHaveBeenCalled();
});

test("Points claim signs only the reviewed frozen payout and restores confirmation", async () => {
  const claim={...claimPrepared,tokenKind:"points"} as const;
  jest.mocked(readWorkflowQaudt).mockResolvedValue({...claimData,tokenKind:"points"} as never);
  jest.mocked(prepareWorkflowQaudt).mockResolvedValue(claim as never);
  jest.mocked(workflowQaudtAction.sign).mockImplementation(async()=>mockReceipt={...receipt,...claim,phase:"signed"});
  jest.mocked(workflowQaudtAction.broadcast).mockImplementation(async()=>mockReceipt={...receipt,...claim,phase:"broadcast-attempted"});
  render(pointsPage(true));
  fireEvent.click(await screen.findByRole("button",{name:"Review Points winner claim"}));
  const panel = await screen.findByLabelText("Points action review");
  expect(panel).toHaveTextContent("5 Points");
  expect(panel).toHaveTextContent("ckt1-frozen-winner");
  expect(prepareWorkflowQaudt).toHaveBeenCalledWith(mockSigner,id,"claim",0,"0",expect.any(Function),"points");
  expect(workflowQaudtAction.sign).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"Confirm & sign Points action"}));
  await screen.findByText(/Transaction submitted/);
  expect(workflowQaudtAction.sign).toHaveBeenCalledTimes(1);
  expect(workflowQaudtAction.broadcast).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button",{name:"Check action confirmation"})).toBeEnabled();
});

test("Points refunds show only the unused amount, protected reserve and original owner", async () => {
  jest.mocked(readWorkflowQaudt).mockResolvedValue({...claimData,tokenKind:"points"} as never);
  jest.mocked(prepareWorkflowQaudt).mockResolvedValue({...claimPrepared,operation:"reclaim",actorLock:recipientLock,tokenKind:"points"} as never);
  render(pointsPage());
  fireEvent.click(await screen.findByRole("button",{name:"Review unused Points return"}));
  const panel = await screen.findByLabelText("Points action review");
  expect(panel).toHaveTextContent("Original owner ckt1");
  expect(panel).toHaveTextContent("Unclaimed winner reserve5 Points");
  expect(prepareWorkflowQaudt).toHaveBeenCalledWith(mockSigner,id,"reclaim",0,"0",expect.any(Function),"points");
  expect(workflowQaudtAction.sign).not.toHaveBeenCalled();
});

test("legacy QAUDT claim blocks a Points deposit and links to the original claim", async () => {
  mockReceipt={...receipt,operation:"claim",phase:"signed"};
  render(pointsPage());
  expect(await screen.findByRole("alert")).toHaveTextContent("saved QAUDT action");
  expect(screen.getByRole("link",{name:"Open saved QAUDT action →"})).toHaveAttribute("href",`/revamp/rewards/qa/${id}/token-claims`);
  expect(screen.queryByRole("button",{name:/Submit|Review|sign/i})).not.toBeInTheDocument();
  expect(readWorkflowQaudt).not.toHaveBeenCalled();
});

test("a Points result receipt blocks QAUDT claims and directs recovery to Points results", async () => {
  mockSiblingReceipt={tokenKind:"points",phase:"signed"};
  mount(false,true);
  expect(await screen.findByRole("alert")).toHaveTextContent("saved Points result publication");
  expect(screen.getByRole("link",{name:"Open saved Points results →"})).toHaveAttribute("href",`/revamp/rewards/qa/${id}/token-results?asset=points`);
  expect(screen.queryByRole("button",{name:/Submit|Review|sign/i})).not.toBeInTheDocument();
});

test("a conflicting Points receipt arriving after QAUDT review cannot sign or broadcast", async () => {
  mount();
  await preview();
  mockReceipt={...receipt,tokenKind:"points",phase:"signed"};
  fireEvent.click(screen.getByRole("button",{name:"Confirm & sign QAUDT action"}));
  expect(await screen.findByRole("alert")).toHaveTextContent("saved Points action");
  expect(screen.getByRole("link",{name:"Open saved Points action →"})).toHaveAttribute("href",`/revamp/rewards/qa/${id}/tokens?asset=points`);
  expect(workflowQaudtAction.sign).not.toHaveBeenCalled();
  expect(workflowQaudtAction.broadcast).not.toHaveBeenCalled();
});

test("a wrong-asset preview cannot reach signing", async () => {
  jest.mocked(readWorkflowQaudt).mockResolvedValue({...data,tokenKind:"points"} as never);
  render(pointsPage());
  fireEvent.click(await screen.findByRole("button",{name:"Review Points deposit"}));
  expect(await screen.findByRole("alert")).toHaveTextContent("reward asset changed");
  expect(screen.queryByRole("button",{name:/Confirm & sign/})).not.toBeInTheDocument();
  expect(workflowQaudtAction.sign).not.toHaveBeenCalled();
});

test("concurrently saved actions keep confirmation available and disable submission", async () => {
  mockSiblingReceipt={phase:"signed",tokenKind:"points"};
  mockReceipt={...receipt,phase:"signed"};
  mount();
  expect(await screen.findByRole("alert")).toHaveTextContent("saved Points result publication");
  expect(screen.getByRole("button",{name:"Check action confirmation"})).toBeEnabled();
  expect(screen.queryByRole("button",{name:"Submit saved signature"})).not.toBeInTheDocument();
});

test.each([["tokens",Tokens],["token-results",Results],["token-claims",Claims]] as const)(
  "%s keeps QAUDT by default, accepts Points explicitly and rejects mixed or unknown assets",
  async (_,page) => {
    const params=Promise.resolve({campaignTypeId:id});
    expect((await page({params})).props.tokenKind).toBe("qaudt");
    expect((await page({params,searchParams:Promise.resolve({asset:"points"})})).props.tokenKind).toBe("points");
    for(const asset of ["other",["points","qaudt"]]) {
      await expect(page({params,searchParams:Promise.resolve({asset})})).rejects.toThrow();
    }
  }
);

describe("mixed winner claim on the Points route", () => {
  test.each([true,false])("the mixed pool accepts a single Point and never offers no-winner conclusion (deposit %s)", async canDeposit => {
    jest.mocked(readWorkflowQaudt).mockResolvedValue({...data, mixed:true, tokenKind:"points", canDeposit, canConclude:!canDeposit,
      state:{...data.state, assets:["0x","0xaa"], awards:[], quotas:[{quest:1,balances:[200000000n,canDeposit ? 0n : 1n]}]}} as never);
    render(pointsPage(false));
    if (canDeposit) {
      const field=await screen.findByLabelText("Points deposit amount");
      expect(field).toHaveValue("1");
      expect(field).toBeDisabled();
    } else {
      expect(await screen.findByRole("link",{name:/Review submissions to publish/})).toHaveAttribute("href",`/revamp/campaign/${id}/review`);
    }
    expect(screen.queryByText("Review conclusion without winners")).toBeNull();
    expect(prepareWorkflowQaudt).not.toHaveBeenCalled();
  });
  function mixed(amount: bigint) {
    const native = 100000000n;
    const state = {...claimData.state, concluded:true, assets:["0x","0xaa"],
      quotas:[{quest:1,balances:[native,amount]}],
      awards:[{quest:1,claimed:false,amounts:[native,amount]}]};
    jest.mocked(readWorkflowQaudt).mockResolvedValue({...claimData, state, mixed:true, tokenKind:"points",
      claimable:amount,nativeClaimable:native,total:amount,reserved:amount,unused:0n,canClaim:true,
      pool:{cellOutput:{capacity:55600000000n}}} as never);
    const value = {...claimPrepared, tokenKind:"points", nativeClaimShannons:String(native), amountUnits:String(amount),
      reservedUnits:String(amount),balanceAfter:"0",newStorageShannons:amount?"14400000000":"0"};
    jest.mocked(prepareWorkflowQaudt).mockResolvedValue(value as never);
    return value;
  }
  test.each([1n,0n])("Claim all confirms a frozen mixed winner with %s Points and exactly one tCKB", async units => {
    const saved = {...mixed(units),phase:"broadcast-attempted"} as unknown as WorkflowQaudtReceipt;
    jest.mocked(workflowQaudtAction.sign).mockImplementationOnce(async () => mockReceipt = {...saved,phase:"signed"});
    jest.mocked(workflowQaudtAction.broadcast).mockImplementationOnce(async () => mockReceipt = saved);
    jest.mocked(workflowQaudtAction.confirmation).mockResolvedValueOnce({status:"confirmed",confirmations:5})
      .mockResolvedValueOnce({status:"confirmed",confirmations:6});
    jest.mocked(workflowQaudtAction.archiveConfirmed).mockImplementationOnce(async () => { mockReceipt = null; });
    const onConfirmed = jest.fn(), onBusyChange = jest.fn();
    const {container} = render(<RevampThemeProvider>
      <RewardWorkflowQaudt campaignTypeId={id} mode="claims" tokenKind="points"
        inlineClaim={{actorLockHash:actor, native:100000000n, units, onConfirmed, onBusyChange}} />
    </RevampThemeProvider>);
    fireEvent.click(await screen.findByRole("button",{name:"Review winner claim"}));
    const sign = await screen.findByRole("button",{name:"Confirm & sign winner claim"});
    expect(workflowQaudtAction.sign).not.toHaveBeenCalled();
    fireEvent.click(sign);
    await screen.findByText(/Transaction submitted/);
    expect(container.querySelector("main,h1,nav,a,#revamp-main")).toBeNull();
    expect(onBusyChange).toHaveBeenCalledWith(true);
    expect(onBusyChange).toHaveBeenLastCalledWith(false);
    const check = screen.getByRole("button",{name:"Check action confirmation"});
    fireEvent.click(check);
    await screen.findByRole("alert");
    expect(workflowQaudtAction.archiveConfirmed).not.toHaveBeenCalled();
    expect(onConfirmed).not.toHaveBeenCalled();
    fireEvent.click(check);
    fireEvent.click(check);
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledTimes(1));
    expect(workflowQaudtAction.sign).toHaveBeenCalledTimes(1);
    expect(workflowQaudtAction.broadcast).toHaveBeenCalledTimes(1);
    expect(workflowQaudtAction.archiveConfirmed).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button")).toBeNull();
  });
  test.each([1n,0n])("the wallet gets 1 tCKB and %s Points, separate from storage", async amount => {
    mixed(amount);
    render(pointsPage(true));
    const label = amount ? "1 tCKB · 1 Point" : "1 tCKB";
    await screen.findByText("Claimable now: " + label);
    expect(screen.getByText("State storage: 555 tCKB")).toBeVisible();
    expect(screen.queryByText("Points only")).toBeNull();
    expect(screen.queryByText(/Switch to QAUDT/)).toBeNull();
    fireEvent.click(screen.getByRole("button",{name:"Review winner claim"}));
    const panel = await screen.findByLabelText("Winner claim review");
    expect(panel.querySelector("h2")).toHaveFocus();
    expect(panel).toHaveTextContent("Amount" + label);
    expect(panel).toHaveTextContent("Place " + (amount ? 1 : 2) + " · " + label);
    if (!amount) expect(panel).not.toHaveTextContent("1 tCKB · 0 Points");
    expect(screen.getByRole("button",{name:"Confirm & sign winner claim"})).toBeEnabled();
    fireEvent.click(screen.getByRole("button",{name:"Back"}));
    expect(screen.getByRole("button",{name:"Review winner claim"})).toHaveFocus();
    expect(workflowQaudtAction.sign).not.toHaveBeenCalled();
    expect(workflowQaudtAction.broadcast).not.toHaveBeenCalled();
  });
  test("a reviewed change to the native prize prevents signing", async () => {
    const value=mixed(0n);
    jest.mocked(prepareWorkflowQaudt).mockResolvedValue({...value,nativeClaimShannons:"0"} as never);
    render(pointsPage(true));
    fireEvent.click(await screen.findByRole("button",{name:"Review winner claim"}));
    expect(await screen.findByRole("alert")).toHaveTextContent("winner bonuses changed");
    expect(screen.queryByLabelText("Winner claim review")).toBeNull();
    expect(workflowQaudtAction.sign).not.toHaveBeenCalled();
  });
  test("an attempted mixed transaction recovers both amounts even if loading fails", async () => {
    mockReceipt = {...mixed(1n),phase:"broadcast-attempted"} as unknown as WorkflowQaudtReceipt;
    jest.mocked(readWorkflowQaudt).mockRejectedValue(Error("RPC unavailable"));
    render(pointsPage(true));
    expect(await screen.findByLabelText("Winner claim review")).toHaveTextContent("1 tCKB · 1 Point");
    expect(screen.getByRole("button",{name:"Check action confirmation"})).toBeEnabled();
    expect(workflowQaudtAction.broadcast).not.toHaveBeenCalled();
  });
  test.each([1n,0n])("a restored receipt waits for balances then focuses the saved review for %s Points", async amount => {
    mockReceipt = {...mixed(amount),phase:"signed"} as unknown as WorkflowQaudtReceipt;
    render(pointsPage(true));
    const heading = await screen.findByRole("heading",{name:"Saved action"});
    await waitFor(()=>expect(heading).toHaveFocus());
    expect(screen.getByText("Submit saved signature")).toBeEnabled();
    expect(screen.queryByText("Confirm & sign winner claim")).toBeNull();
    expect(workflowQaudtAction.sign).not.toHaveBeenCalled();
    expect(workflowQaudtAction.broadcast).not.toHaveBeenCalled();
  });

  test("a timed out confirmation can be checked again without archiving a late response", async () => {
    mockReceipt = {...mixed(1n),phase:"broadcast-attempted"} as unknown as WorkflowQaudtReceipt;
    let finish!: (value:Awaited<ReturnType<typeof workflowQaudtAction.confirmation>>)=>void;
    const confirm=jest.mocked(workflowQaudtAction.confirmation);
    confirm.mockReturnValueOnce(new Promise(resolve=>{finish=resolve;}))
      .mockResolvedValueOnce({status:"pending",confirmations:5});
    render(pointsPage(true));
    const button = await screen.findByRole("button",{name:"Check action confirmation"});
    jest.useFakeTimers();
    try {
      fireEvent.click(button);
      expect(button).toBeDisabled();
      await act(async()=>{jest.advanceTimersByTime(REVIEW_SCAN_TIMEOUT_MS);});
      expect(confirm.mock.calls[0][2]?.()).toBe(false);
      expect(screen.getByRole("alert")).toHaveTextContent("confirmation check timed out");
      await act(async()=>finish({status:"confirmed",confirmations:6}));
      expect(button).toBeEnabled();
    } finally { jest.useRealTimers(); }
    fireEvent.click(button);
    await screen.findByText(/5\/6 confirmations/);
    expect(screen.getByText(mockReceipt.transactionHash)).toBeVisible();
    expect(workflowQaudtAction.archiveConfirmed).not.toHaveBeenCalled();
    expect(workflowQaudtAction.sign).not.toHaveBeenCalled();
    expect(workflowQaudtAction.broadcast).not.toHaveBeenCalled();
  });

  test.each(["before","during"])("a concurrent receipt change %s checking cannot confirm the wrong claim", async when => {
    const saved = {...mixed(0n), phase:"broadcast-attempted"} as unknown as WorkflowQaudtReceipt;
    mockReceipt = saved;
    const next = {...saved, transactionHash:("0x"+"7".repeat(64)) as `0x${string}`};
    render(pointsPage(true));
    const button = await screen.findByRole("button",{name:"Check action confirmation"});
    if (when==="before") mockReceipt=next;
    else jest.mocked(workflowQaudtAction.confirmation).mockImplementationOnce(async()=>{
      mockReceipt=next;
      return {status:"confirmed",confirmations:6};
    });
    fireEvent.click(button);
    expect(await screen.findByRole("alert")).toHaveTextContent(/saved action changed/);
    expect(screen.getByText(next.transactionHash)).toBeVisible();
    expect(screen.queryByText(saved.transactionHash)).toBeNull();
    expect(workflowQaudtAction.confirmation).toHaveBeenCalledTimes(when==="before"?0:1);
    expect(workflowQaudtAction.archiveConfirmed).not.toHaveBeenCalled();
    expect(workflowQaudtAction.sign).not.toHaveBeenCalled();
    expect(workflowQaudtAction.broadcast).not.toHaveBeenCalled();
  });

  test("a premature confirmed flag at 5/6 keeps the transaction intact", async () => {
    mockReceipt = {...mixed(0n),phase:"broadcast-attempted"} as unknown as WorkflowQaudtReceipt;
    jest.mocked(workflowQaudtAction.confirmation).mockResolvedValueOnce({status:"confirmed",confirmations:5});
    render(pointsPage(true));
    fireEvent.click(await screen.findByRole("button",{name:"Check action confirmation"}));
    expect(await screen.findByRole("alert")).toHaveTextContent("Awaiting six confirmations.");
    expect(screen.getByText(mockReceipt.transactionHash)).toBeInTheDocument();
    expect(workflowQaudtAction.archiveConfirmed).not.toHaveBeenCalled();
  });
});

test.each(["preview", "saved"])("changing accounts on the same signer drops the previous Points %s", async stage => {
  const other = `0x${"b".repeat(64)}`;
  let currentActor: string = actor;
  const listeners = new Set<() => void>();
  mockSigner = {
    client: mockClient,
    getRecommendedAddressObj: async () => ({script:{hash: () => currentActor}}),
    onReplaced(callback: () => void) {
      listeners.add(callback);
      return () => { listeners.delete(callback); };
    },
  };
  jest.mocked(readWorkflowQaudt).mockImplementation(async () => {
    const hash = currentActor;
    return {...claimData, actor:{hash: () => hash}, tokenKind:"points",
      claimable:hash === actor ? 5n : 0n, canClaim:hash === actor} as never;
  });
  const claim = {...claimPrepared,tokenKind:"points"} as const;
  const pending = stage === "saved" ? {...receipt, ...claim} : null;
  mockReceipt = pending;
  jest.mocked(prepareWorkflowQaudt).mockResolvedValue(claim as never);
  const component = render(<StrictMode>{pointsPage(true)}</StrictMode>);
  await screen.findByText("Claimable now: 5 Points");
  if (stage === "preview") fireEvent.click(screen.getByRole("button",{name:"Review Points winner claim"}));
  await screen.findByLabelText("Points action review");
  const changeTo = (hash: string) => act(() => {
    currentActor = hash;
    mockReceipt = hash === actor ? pending : null;
    listeners.forEach(callback => callback());
  });
  changeTo(other);
  expect(screen.queryByLabelText("Points action review")).not.toBeInTheDocument();
  await screen.findByText("No unclaimed Points winner bonus remains for this wallet.");
  changeTo(actor);
  await screen.findByText("Claimable now: 5 Points");
  if (pending) await screen.findByRole("button",{name:"Check action confirmation"});
  else expect(screen.queryByLabelText("Points action review")).not.toBeInTheDocument();
  expect(workflowQaudtAction.sign).not.toHaveBeenCalled();
  expect(workflowQaudtAction.broadcast).not.toHaveBeenCalled();
  component.unmount();
  expect(listeners.size).toBe(0);
});

test("returning to the token claim page waits for a wallet prompt from the previous page", async () => {
  let release!: () => void;
  const pending = trackWinnerSignature(actor,()=>new Promise<void>(resolve => { release = resolve; }));
  jest.mocked(readWorkflowQaudt).mockResolvedValue(claimData as never);
  await act(async () => { mount(false,true); });
  const earlyReads = jest.mocked(readWorkflowQaudt).mock.calls.length;
  await act(async () => { mockReceipt={...receipt,...claimPrepared}; release(); await pending; });
  expect(earlyReads).toBe(0);
  expect(await screen.findByRole("button",{name:"Check action confirmation"})).toBeEnabled();
  expect(workflowQaudtAction.sign).not.toHaveBeenCalled();
  expect(workflowQaudtAction.broadcast).not.toHaveBeenCalled();
});
describe("Profile Claim all · token winner", () => {
  const onConfirmed = jest.fn();
  function inline(mode: "claims" | "actions" = "claims") {
    return render(<RevampThemeProvider><RewardWorkflowQaudt campaignTypeId={id} mode={mode}
      inlineClaim={{actorLockHash:actor, native:0n, units:5n, onConfirmed}} /></RevampThemeProvider>);
  }
  test("an organizer action page cannot run embedded", () => {
    inline("actions");
    expect(screen.getByRole("alert")).toHaveTextContent("Exit Claim all");
    expect(readWorkflowQaudt).not.toHaveBeenCalled();
    expect(screen.queryByRole("button")).toBeNull();
  });
  test.each([{amountUnits:"6"},{tokenKind:"points"},{nativeClaimShannons:"1"},{operation:"fund"},
    {campaignTypeId:"other"},{actorLockHash:"other"}])("a changed preview cannot reach signing %j", async fields => {
    jest.mocked(readWorkflowQaudt).mockResolvedValue(claimData as never);
    jest.mocked(prepareWorkflowQaudt).mockResolvedValue({...claimPrepared,...fields} as never);
    inline();
    fireEvent.click(await screen.findByRole("button",{name:"Review QAUDT winner claim"}));
    expect(await screen.findByRole("alert")).toHaveTextContent("Exit Claim all");
    expect(screen.queryByText(/Confirm & sign/)).toBeNull();
    expect(workflowQaudtAction.sign).not.toHaveBeenCalled();
    expect(workflowQaudtAction.broadcast).not.toHaveBeenCalled();
  });
  test("a wrong-operation signature cannot be submitted, archived or counted as a claim", async () => {
    mockReceipt = {...receipt,phase:"signed"};
    jest.mocked(workflowQaudtAction.confirmation).mockResolvedValueOnce({status:"confirmed",confirmations:6});
    inline();
    const check = await screen.findByRole("button",{name:"Check action confirmation"});
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByText("Submit saved signature")).toBeNull();
    await act(async () => { fireEvent.click(check); });
    expect(screen.getByText(/Saved action: confirmed/)).toBeVisible();
    expect(workflowQaudtAction.archiveConfirmed).not.toHaveBeenCalled();
    expect(onConfirmed).not.toHaveBeenCalled();
  });
  test("a recovered legacy QAUDT winner receipt can advance without a live pool or a new signature", async () => {
    mockReceipt = {...receipt,...claimPrepared};
    jest.mocked(readWorkflowQaudt).mockRejectedValueOnce(Error("Pool already spent"));
    jest.mocked(workflowQaudtAction.confirmation).mockResolvedValueOnce({status:"confirmed",confirmations:6});
    jest.mocked(workflowQaudtAction.archiveConfirmed).mockImplementationOnce(async () => { mockReceipt = null; });
    inline();
    fireEvent.click(await screen.findByRole("button",{name:"Check action confirmation"}));
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledTimes(1));
    expect(workflowQaudtAction.sign).not.toHaveBeenCalled();
    expect(workflowQaudtAction.broadcast).not.toHaveBeenCalled();
  });
  test("a wallet failure during the last confirmation read leaves the same claim recoverable", async () => {
    let connected = true;
    mockSigner = {client:mockClient,getRecommendedAddressObj:async () => {
      if (!connected) throw Error("Wallet disconnected");
      return {script:{hash:() => actor}};
    }};
    const saved = {...receipt,...claimPrepared};
    mockReceipt = saved;
    jest.mocked(workflowQaudtAction.confirmation).mockResolvedValue({status:"confirmed",confirmations:6});
    jest.mocked(workflowQaudtAction.archiveConfirmed).mockImplementationOnce(async (_client,_value,_guard,_storage,beforeArchive) => {
      connected = false;
      await beforeArchive?.();
      mockReceipt = null;
    });
    inline();
    const check = await screen.findByRole("button",{name:"Check action confirmation"});
    fireEvent.click(check);
    expect(await screen.findByRole("alert")).toHaveTextContent("Wallet disconnected");
    expect(mockReceipt).toBe(saved);
    expect(onConfirmed).not.toHaveBeenCalled();
    connected = true;
    jest.mocked(workflowQaudtAction.archiveConfirmed).mockImplementationOnce(async (_client,_value,_guard,_storage,beforeArchive) => {
      await beforeArchive?.();
      mockReceipt = null;
      connected = false;
    });
    fireEvent.click(check);
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledTimes(1));
    expect(workflowQaudtAction.sign).not.toHaveBeenCalled();
  });
  test("a silent account change cannot advance the saved claim", async () => {
    let active: string = actor;
    mockSigner = {client:mockClient,getRecommendedAddressObj:async () => ({script:{hash:() => active}})};
    mockReceipt = {...receipt,...claimPrepared};
    jest.mocked(workflowQaudtAction.confirmation).mockResolvedValueOnce({status:"confirmed",confirmations:6});
    inline();
    const check = await screen.findByRole("button",{name:"Check action confirmation"});
    active = id;
    fireEvent.click(check);
    expect(await screen.findByRole("alert")).toHaveTextContent("Exit Claim all");
    expect(workflowQaudtAction.archiveConfirmed).not.toHaveBeenCalled();
    expect(onConfirmed).not.toHaveBeenCalled();
  });
});
