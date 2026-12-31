import {StrictMode} from "react";
import {fireEvent,render,screen} from "@testing-library/react";
import {RewardWorkflowQaudtResults} from "../reward-workflow-qaudt-results";
import {RevampThemeProvider} from "../theme";
import {readWorkflowQaudtResults,prepareWorkflowQaudtResults,signWorkflowQaudtResults,broadcastWorkflowQaudtResults,checkWorkflowQaudtResults,type WorkflowQaudtResultsReceipt} from "@/lib/revamp/reward-workflow-qaudt-results";
const id=`0x${"5".repeat(64)}`,actor=`0x${"6".repeat(64)}`,user=`0x${"7".repeat(64)}`,mockClient={},mockOpen=jest.fn();let mockSigner:unknown,mockReceipt:WorkflowQaudtResultsReceipt|null=null;
jest.mock("@ckb-ccc/connector-react",()=>({ccc:{...jest.requireActual("@ckb-ccc/core"),useSigner:()=>mockSigner,useCcc:()=>({client:mockClient,open:mockOpen})}}));
jest.mock("../site-shell",()=>({RevampSiteShell:({children}:{children:React.ReactNode})=><div>{children}</div>}));
jest.mock("../ui",()=>({...jest.requireActual("../ui"),RevampSelect:({label,value,onValueChange,options,disabled}:{label:string;value:string;onValueChange:(value:string)=>void;options:{value:string;label:string}[];disabled?:boolean})=><label>{label}<select aria-label={label} value={value} disabled={disabled} onChange={event=>onValueChange(event.target.value)}>{options.map(o=><option value={o.value} key={o.value}>{o.label}</option>)}</select></label>}));
jest.mock("@/lib/revamp/reward-workflow-qaudt-results",()=>({readWorkflowQaudtResults:jest.fn(),prepareWorkflowQaudtResults:jest.fn(),signWorkflowQaudtResults:jest.fn(),broadcastWorkflowQaudtResults:jest.fn(),checkWorkflowQaudtResults:jest.fn(),readWorkflowQaudtResultsReceipt:()=>mockReceipt,describeWorkflowQaudtResults:(value:{winners:typeof prepared.winners})=>value.winners.map(w=>({...w,questTitle:"Test response",name:"QA Contributor",address:"ckt1locked-recipient"}))}));
const data={snapshot:{lockHash:actor,campaignData:{metadata:{title:"QA Organizer campaign"},quests:[{quest_id:1,metadata:{title:"Test response"}}]}},state:{concluded:false,quotas:[{quest:1,balances:[100000000n,0n]}],awards:[]},canPublish:true,candidates:[{user,name:"QA Contributor",quests:[1],address:"ckt1locked-recipient"}],total:10n,tokenIndex:2,storage:48600000000n};
const prepared={schema:"ckboost-workflow-conclude-qaudt-prepared/v1",campaignTypeId:id,actorLockHash:actor,address:"ckt1publisher",mode:"winners",winners:[{quest:1,user,rank:1,amountUnits:"5",mainnetCkbShannons:"0"}],addedStorageShannons:"15600000000",reservedUnits:"5",unusedUnits:"5",feeShannons:"100000",transactionHash:`0x${"4".repeat(64)}`};
const receipt={...prepared,schema:"ckboost-workflow-conclude-qaudt-receipt/v1",phase:"broadcast-attempted"}as unknown as WorkflowQaudtResultsReceipt;

const recipientLock = "0x49000000100000003000000031000000abababababababababababababababababababababababababababababababab01140000001212121212121212121212121212121212121212";
let mockSiblingReceipt:unknown=null;
jest.mock("@/lib/revamp/reward-workflow-qaudt",()=>({workflowQaudtAction:{read:()=>mockSiblingReceipt}}));
beforeEach(()=>{jest.clearAllMocks();mockSiblingReceipt=null;mockReceipt=null;mockSigner={client:mockClient,getRecommendedAddressObj:async()=>({script:{hash:()=>actor}})};jest.mocked(readWorkflowQaudtResults).mockResolvedValue(data as never);jest.mocked(prepareWorkflowQaudtResults).mockResolvedValue(prepared as never);});
function mount(strict=false){const content=<RevampThemeProvider><RewardWorkflowQaudtResults campaignTypeId={id}/></RevampThemeProvider>;return render(strict?<StrictMode>{content}</StrictMode>:content);}
async function preview(){fireEvent.click(await screen.findByRole("button",{name:"Review final results"}));await screen.findByRole("button",{name:"Sign & publish results"});}
test("loads accepted candidates without preparing/signing and reviews storage separately from existing reserved rewards",async()=>{
  mount();await screen.findByRole("button",{name:"Review final results"});expect(prepareWorkflowQaudtResults).not.toHaveBeenCalled();expect(screen.getByLabelText("Winner 1 contributor")).toHaveValue(user);await preview();expect(screen.getByText("156 tCKB")).toBeInTheDocument();expect(screen.getByText("156.001 tCKB")).toBeInTheDocument();expect(screen.getByRole("button",{name:"Sign & publish results"})).toBeDisabled();expect(signWorkflowQaudtResults).not.toHaveBeenCalled();expect(broadcastWorkflowQaudtResults).not.toHaveBeenCalled();
});
test("explicit conclusion acknowledgement and one click sign once and submit once",async()=>{
  jest.mocked(signWorkflowQaudtResults).mockImplementation(async()=>{mockReceipt={...receipt,phase:"signed"};return mockReceipt;});jest.mocked(broadcastWorkflowQaudtResults).mockImplementation(async()=>{mockReceipt=receipt;return receipt;});mount();await preview();fireEvent.click(screen.getByRole("checkbox"));fireEvent.click(screen.getByRole("button",{name:"Sign & publish results"}));await screen.findByText(/Results submitted/);expect(signWorkflowQaudtResults).toHaveBeenCalledTimes(1);expect(broadcastWorkflowQaudtResults).toHaveBeenCalledTimes(1);
});
test("editing a reviewed bonus clears both the signing action and final acknowledgement",async()=>{mount();await preview();fireEvent.click(screen.getByRole("checkbox"));fireEvent.change(screen.getByLabelText("Winner 1 bonus (QAUDT)"),{target:{value:"0"}});expect(screen.queryByRole("button",{name:"Sign & publish results"})).not.toBeInTheDocument();await preview();expect(screen.getByRole("checkbox")).not.toBeChecked();expect(signWorkflowQaudtResults).not.toHaveBeenCalled();});
test("no-winner mode is an explicit selection and still requires conclusion acknowledgement",async()=>{
  jest.mocked(prepareWorkflowQaudtResults).mockResolvedValue({...prepared,mode:"no-winners",winners:[],reservedUnits:"0",unusedUnits:"10",addedStorageShannons:"0"}as never);mount();await screen.findByRole("button",{name:"Review final results"});fireEvent.change(screen.getByLabelText("Conclusion mode"),{target:{value:"no-winners"}});await preview();expect(prepareWorkflowQaudtResults).toHaveBeenCalledWith(mockSigner,id,"no-winners",[],expect.any(Function));expect(screen.getByText("Conclude this QA reward pool without winners.")).toBeInTheDocument();expect(screen.getByRole("button",{name:"Sign & publish results"})).toBeDisabled();
});
test("only open editors are invited to publish and concluded QAUDT results explain the claim link",async()=>{
  const editor=mount();
  await screen.findByRole("heading",{level:1,name:"Publish QAUDT winner results"});
  editor.unmount();
  jest.mocked(readWorkflowQaudtResults).mockResolvedValue({...data,canPublish:false}as never);
  const view=mount();
  await screen.findByText(/current permission is read only/);
  expect(screen.getByRole("heading",{level:1,name:"QAUDT winner results"})).toBeVisible();
  expect(screen.queryByRole("button",{name:"Review final results"})).not.toBeInTheDocument();
  view.unmount();
  jest.mocked(readWorkflowQaudtResults).mockResolvedValue({...data,canPublish:false,state:{...data.state,concluded:true}}as never);
  mount();
  await screen.findByText("This QA reward pool was concluded without winners.");
  expect(screen.getByRole("heading",{level:1,name:"Published QAUDT results"})).toBeVisible();
  expect(screen.getByText(/These results are read only/)).toHaveTextContent(/claims page checks whether this wallet/);
  expect(screen.getByRole("link",{name:/Claim QAUDT winner bonus/})).toHaveAttribute("href",`/revamp/rewards/qa/${id}/token-claims`);
  expect(screen.getByRole("link",{name:/View unused rewards/})).toHaveAttribute("href",`/revamp/rewards/qa/${id}/tokens`);
  expect(screen.queryByRole("button",{name:"Review final results"})).not.toBeInTheDocument();
  expect(signWorkflowQaudtResults).not.toHaveBeenCalled();
});
test("saved uncertain results survive a current-pool read failure without another signature",async()=>{mockReceipt=receipt;jest.mocked(readWorkflowQaudtResults).mockRejectedValue(Error("Latest pool needs six confirmations"));mount();await screen.findByRole("alert");expect(screen.getByRole("button",{name:"Check results confirmation"})).toBeInTheDocument();expect(prepareWorkflowQaudtResults).not.toHaveBeenCalled();expect(signWorkflowQaudtResults).not.toHaveBeenCalled();});
test("a saved signature appearing after preview must be reviewed before submission",async()=>{mount();await preview();fireEvent.click(screen.getByRole("checkbox"));mockReceipt={...receipt,phase:"signed"};fireEvent.click(screen.getByRole("button",{name:"Sign & publish results"}));expect(await screen.findByRole("alert")).toHaveTextContent("saved result transaction appeared");expect(broadcastWorkflowQaudtResults).not.toHaveBeenCalled();});
test("confirmation refreshes the concluded state and frozen winners",async()=>{
  mockReceipt=receipt;jest.mocked(checkWorkflowQaudtResults).mockResolvedValue({status:"confirmed",confirmations:6});mount();await screen.findByRole("button",{name:"Check results confirmation"});jest.mocked(readWorkflowQaudtResults).mockResolvedValue({...data,canPublish:false,state:{...data.state,concluded:true,awards:[{quest:1,user,lock:recipientLock,rank:1,amounts:[0n,0n,5n],mainnetCkb:0n,claimed:false}]}}as never);fireEvent.click(screen.getByRole("button",{name:"Check results confirmation"}));await screen.findByText(/Results confirmed/);expect(screen.getByRole("heading",{name:"Published winners"})).toBeInTheDocument();expect(screen.getByText("5 QAUDT · Unclaimed")).toBeInTheDocument();expect(signWorkflowQaudtResults).not.toHaveBeenCalled();
});
test("StrictMode read-only load completes; disconnected users can only connect",async()=>{const view=mount(true);await screen.findByRole("button",{name:"Review final results"});expect(signWorkflowQaudtResults).not.toHaveBeenCalled();view.unmount();mockSigner=undefined;mount();fireEvent.click(screen.getByRole("button",{name:"Connect wallet"}));expect(mockOpen).toHaveBeenCalledTimes(1);expect(signWorkflowQaudtResults).not.toHaveBeenCalled();});

function pointsResults() {
  return <RevampThemeProvider><RewardWorkflowQaudtResults campaignTypeId={id} tokenKind="points"/></RevampThemeProvider>;
}

test("the optional organizer declaration stays outside the Points reserve and changes invalidate the review", async () => {
  const winners = [{...prepared.winners[0], mainnetCkbShannons:"25000001"}];
  jest.mocked(readWorkflowQaudtResults).mockResolvedValue({...data,tokenKind:"points"} as never);
  jest.mocked(prepareWorkflowQaudtResults).mockResolvedValue({...prepared,tokenKind:"points",winners} as never);
  render(pointsResults());
  fireEvent.click(await screen.findByRole("button",{name:"Add organizer declaration for winner 1"}));
  const input = screen.getByLabelText("Winner 1 organizer-paid Mainnet CKB");
  fireEvent.change(input, {target:{value:"0.25000001"}});
  await preview();
  expect(prepareWorkflowQaudtResults).toHaveBeenCalledWith(mockSigner,id,"winners",winners,expect.any(Function),"points");
  expect(screen.getByText(/0\.25000001 CKB/)).toHaveTextContent(/not verified/i);
  expect(screen.getByText("156.001 tCKB")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button",{name:"Remove organizer declaration for winner 1"}));
  expect(screen.queryByRole("button",{name:"Sign & publish results"})).not.toBeInTheDocument();
  expect(screen.queryByLabelText("Winner 1 organizer-paid Mainnet CKB")).not.toBeInTheDocument();
  jest.mocked(prepareWorkflowQaudtResults).mockResolvedValue({...prepared,tokenKind:"points"} as never);
  await preview();
  expect(prepareWorkflowQaudtResults).toHaveBeenLastCalledWith(mockSigner,id,"winners",prepared.winners,expect.any(Function),"points");
  expect(screen.getByRole("checkbox")).not.toBeChecked();
  expect(signWorkflowQaudtResults).not.toHaveBeenCalled();
});

test("a restored receipt shows the declaration even if current Points results cannot be loaded", async () => {
  mockReceipt = {...receipt, tokenKind:"points", winners:[{...receipt.winners[0],mainnetCkbShannons:"120000000"}]};
  jest.mocked(readWorkflowQaudtResults).mockRejectedValue(Error("Pool not yet confirmed"));
  render(pointsResults());
  expect(await screen.findByText(/1\.2 CKB/)).toHaveTextContent(/not verified/i);
  expect(screen.getByRole("button",{name:"Check results confirmation"})).toBeInTheDocument();
  expect(signWorkflowQaudtResults).not.toHaveBeenCalled();
});

test("a published declaration is never marked claimed with the Points or presented as a zero-token claim", async () => {
  jest.mocked(readWorkflowQaudtResults).mockResolvedValue({
    ...data, tokenKind:"points", total:0n, canPublish:false,
    state:{...data.state,concluded:true,awards:[
      {quest:1,user,lock:recipientLock,rank:1,amounts:[0n,0n,5n],mainnetCkb:25000000n,claimed:true},
      {quest:2,user,lock:recipientLock,rank:1,amounts:[0n,0n,0n],mainnetCkb:50000000n,claimed:false}
    ]}
  } as never);
  render(pointsResults());
  await screen.findByText("5 Points · Claimed");
  expect(screen.queryByText("0 Points · Unclaimed")).not.toBeInTheDocument();
  expect(screen.getByText(/0\.25 CKB/)).toHaveTextContent(/not verified/i);
  expect(screen.getByText(/0\.5 CKB/)).toHaveTextContent(/not verified/i);
  expect(signWorkflowQaudtResults).not.toHaveBeenCalled();
});

test("a single published Point keeps its singular label in the pool and winner row", async () => {
  jest.mocked(readWorkflowQaudtResults).mockResolvedValue({
    ...data, tokenKind: "points", total: 1n, canPublish: false,
    state: { ...data.state, concluded: true,
      awards: [{quest:1,user,lock:recipientLock,rank:0,amounts:[0n,0n,1n],mainnetCkb:0n,claimed:false}] },
  } as never);
  render(pointsResults());
  await screen.findByText("1 Point · Unclaimed");
  expect(screen.getByRole("heading",{level:1,name:"Published Points results"})).toBeVisible();
  expect(screen.getByText("1 Point")).toBeInTheDocument();
  expect(signWorkflowQaudtResults).not.toHaveBeenCalled();
});

test("Points results reserve existing bonuses only, with frozen recipients and explicit acknowledgment", async () => {
  jest.mocked(readWorkflowQaudtResults).mockResolvedValue({...data,tokenKind:"points"} as never);
  jest.mocked(prepareWorkflowQaudtResults).mockResolvedValue({...prepared,tokenKind:"points"} as never);
  jest.mocked(signWorkflowQaudtResults).mockImplementation(async()=>mockReceipt={...receipt,tokenKind:"points",phase:"signed"});
  jest.mocked(broadcastWorkflowQaudtResults).mockImplementation(async()=>mockReceipt={...receipt,tokenKind:"points"});
  render(pointsResults());
  await screen.findByLabelText("Winner 1 bonus (Points)");
  expect(screen.queryByText(/Mainnet/)).not.toBeInTheDocument();
  expect(screen.getByRole("link",{name:"Claim Points winner bonus →"})).toHaveAttribute("href",`/revamp/rewards/qa/${id}/token-claims?asset=points`);
  await preview();
  expect(prepareWorkflowQaudtResults).toHaveBeenCalledWith(mockSigner,id,"winners",prepared.winners,expect.any(Function),"points");
  expect(screen.getByText("ckt1locked-recipient")).toBeInTheDocument();
  expect(screen.getByText("156.001 tCKB")).toBeInTheDocument();
  expect(screen.queryByText(/Mainnet/)).not.toBeInTheDocument();
  const publish=screen.getByRole("button",{name:"Sign & publish results"});
  expect(publish).toBeDisabled();
  expect(signWorkflowQaudtResults).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(publish);
  await screen.findByText(/Results submitted/);
  expect(signWorkflowQaudtResults).toHaveBeenCalledTimes(1);
  expect(broadcastWorkflowQaudtResults).toHaveBeenCalledTimes(1);
});

test("switching a reviewed QAUDT publication to Points clears the selection and previous acknowledgement", async () => {
  const page=mount();
  await preview();
  fireEvent.click(screen.getByRole("checkbox"));
  jest.mocked(readWorkflowQaudtResults).mockResolvedValue({...data,tokenKind:"points"} as never);
  jest.mocked(prepareWorkflowQaudtResults).mockResolvedValue({...prepared,tokenKind:"points"} as never);
  page.rerender(pointsResults());
  expect(screen.queryByRole("button",{name:"Sign & publish results"})).not.toBeInTheDocument();
  await preview();
  expect(screen.getByRole("checkbox")).not.toBeChecked();
  expect(signWorkflowQaudtResults).not.toHaveBeenCalled();
});

test("legacy QAUDT publication blocks Points until the original result receipt is restored", async () => {
  mockReceipt={...receipt,phase:"signed"};
  render(pointsResults());
  expect(await screen.findByRole("alert")).toHaveTextContent("saved QAUDT result publication");
  expect(screen.getByRole("link",{name:"Open saved QAUDT results →"})).toHaveAttribute("href",`/revamp/rewards/qa/${id}/token-results`);
  expect(screen.queryByRole("button",{name:/Submit|Review|sign/i})).not.toBeInTheDocument();
  expect(readWorkflowQaudtResults).not.toHaveBeenCalled();
});

test("a Points deposit appearing during review blocks publication before opening the wallet", async () => {
  mount();
  await preview();
  fireEvent.click(screen.getByRole("checkbox"));
  mockSiblingReceipt={operation:"fund",phase:"signed",tokenKind:"points"};
  fireEvent.click(screen.getByRole("button",{name:"Sign & publish results"}));
  expect(await screen.findByRole("alert")).toHaveTextContent("saved Points action");
  expect(screen.getByRole("link",{name:"Open saved Points action →"})).toHaveAttribute("href",`/revamp/rewards/qa/${id}/tokens?asset=points`);
  expect(signWorkflowQaudtResults).not.toHaveBeenCalled();
  expect(broadcastWorkflowQaudtResults).not.toHaveBeenCalled();
});

test("a saved Points publication replaced during signing never auto-submits another receipt", async () => {
  jest.mocked(readWorkflowQaudtResults).mockResolvedValue({...data,tokenKind:"points"} as never);
  jest.mocked(prepareWorkflowQaudtResults).mockResolvedValue({...prepared,tokenKind:"points"} as never);
  jest.mocked(signWorkflowQaudtResults).mockImplementation(async()=>{
    mockReceipt={...receipt,phase:"signed"};
    return {...receipt,phase:"signed",tokenKind:"points"};
  });
  render(pointsResults());
  await preview();
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button",{name:"Sign & publish results"}));
  expect(await screen.findByRole("alert")).toHaveTextContent("saved QAUDT result publication");
  expect(screen.queryByRole("button",{name:"Submit saved results"})).not.toBeInTheDocument();
  expect(broadcastWorkflowQaudtResults).not.toHaveBeenCalled();
});
