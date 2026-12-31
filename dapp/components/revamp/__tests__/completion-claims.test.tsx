import {StrictMode} from "react";
import {fireEvent,render,screen,waitFor} from "@testing-library/react";
import {CompletionClaims} from "../completion-claims";
import {RevampThemeProvider} from "../theme";
import {readCompletionClaims,prepareCompletionClaim,signCompletionClaim,broadcastCompletionClaim,checkCompletionClaim,type CompletionClaimReceipt} from "@/lib/revamp/completion-claims";
const actor="0x36495d2ce662042a50ff73e1be89227fa05ea044d84b954041e119d4a11e338b",mockClient={},mockOpen=jest.fn();let mockSigner:unknown,mockReceipt:CompletionClaimReceipt|null=null;
jest.mock("@ckb-ccc/connector-react",()=>({ccc:{...jest.requireActual("@ckb-ccc/core"),useSigner:()=>mockSigner,useCcc:()=>({client:mockClient,open:mockOpen})}}));
jest.mock("../site-shell",()=>({RevampSiteShell:({children}:{children:React.ReactNode})=><div>{children}</div>}));
jest.mock("@/lib/revamp/completion-claims",()=>({COMPLETION_ACCEPTANCE_ACCOUNT:"0x36495d2ce662042a50ff73e1be89227fa05ea044d84b954041e119d4a11e338b",readCompletionClaims:jest.fn(),prepareCompletionClaim:jest.fn(),signCompletionClaim:jest.fn(),broadcastCompletionClaim:jest.fn(),checkCompletionClaim:jest.fn(),readCompletionClaimReceipt:()=>mockReceipt,describeCompletionClaim:(p:{asset:string})=>({address:"ckt1-frozen-gp89",asset:p.asset==="points"?"Points":"QAUDT",amount:p.asset==="points"?"1":"100",poolCount:1})}));
const data={actor:{hash:()=>actor},points:{totalAmount:1n,cells:[{}]},qaudt:{totalAmount:100n,cells:[{}]}},prepared={asset:"points",actorLockHash:actor,amountUnits:"1",newStorageShannons:"0",feeShannons:"100000",transactionHash:`0x${"33".repeat(32)}`},receipt={...prepared,schema:"ckboost-completion-claim-receipt/v1",phase:"broadcast-attempted"}as unknown as CompletionClaimReceipt;
beforeEach(()=>{jest.clearAllMocks();mockReceipt=null;mockSigner={client:mockClient,getRecommendedAddressObj:async()=>({script:{hash:()=>actor}})};jest.mocked(readCompletionClaims).mockResolvedValue(data as never);jest.mocked(prepareCompletionClaim).mockResolvedValue(prepared as never);});
function mount(){return render(<RevampThemeProvider><CompletionClaims/></RevampThemeProvider>);}
test("an archived task claim stays retired if the balance refresh fails", async () => {
  mockReceipt=receipt;
  jest.mocked(checkCompletionClaim).mockResolvedValueOnce({status:"confirmed", confirmations:5})
    .mockImplementationOnce(async () => {mockReceipt=null;return {status:"confirmed", confirmations:6};});
  mount();
  const check = {name:"Check task claim confirmation"};
  fireEvent.click(await screen.findByRole("button",check));
  await screen.findByText(/pending · 5\/6/);
  jest.mocked(readCompletionClaims).mockRejectedValueOnce(Error("Indexer unavailable"));
  fireEvent.click(screen.getByRole("button",check));
  await screen.findByRole("alert");
  expect(screen.queryByRole("button",check)).toBeNull();
  expect(screen.queryByRole("button",{name:"Review Points claim"})).toBeNull();
  expect(screen.getByRole("button",{name:"Refresh task rewards"})).toBeEnabled();
  expect(signCompletionClaim).not.toHaveBeenCalled();
});
async function review(){fireEvent.click(await screen.findByRole("button",{name:"Review Points claim"}));await screen.findByRole("button",{name:"Confirm & sign Points claim"});}
test("reading both assets never signs or prepares; each asset has an explicit review",async()=>{mount();await screen.findByText("Available: 1 Points");expect(screen.getByText("Available: 100 QAUDT")).toBeInTheDocument();expect(prepareCompletionClaim).not.toHaveBeenCalled();await review();expect(screen.getByLabelText("Original task claim review")).toHaveTextContent("ckt1-frozen-gp89");expect(screen.getByLabelText("Original task claim review")).toHaveTextContent("0.001 tCKB");expect(signCompletionClaim).not.toHaveBeenCalled();});
test("other wallets see the Account 2 instruction and disabled signing entry",async()=>{jest.mocked(readCompletionClaims).mockResolvedValue({...data,actor:{hash:()=>"other"}}as never);mount();await screen.findByText(/Switch to Account 2/);expect(screen.getByRole("button",{name:"Review Points claim"})).toBeDisabled();expect(screen.getByRole("button",{name:"Review QAUDT claim"})).toBeDisabled();});
test("one explicit click signs/submits only the reviewed asset once",async()=>{jest.mocked(signCompletionClaim).mockImplementation(async()=>{mockReceipt={...receipt,phase:"signed"};return mockReceipt;});jest.mocked(broadcastCompletionClaim).mockImplementation(async()=>{mockReceipt=receipt;return receipt;});mount();await review();fireEvent.click(screen.getByRole("button",{name:"Confirm & sign Points claim"}));await screen.findByText(/Claim submitted/);expect(signCompletionClaim).toHaveBeenCalledTimes(1);expect(broadcastCompletionClaim).toHaveBeenCalledTimes(1);expect(screen.queryByRole("button",{name:"Review QAUDT claim"})).not.toBeInTheDocument();});
test("saved claim survives a current-pool read failure and cannot auto-submit",async()=>{mockReceipt=receipt;jest.mocked(readCompletionClaims).mockRejectedValue(Error("RPC unavailable"));mount();await screen.findByRole("alert");expect(screen.getByRole("button",{name:"Check task claim confirmation"})).toBeInTheDocument();expect(broadcastCompletionClaim).not.toHaveBeenCalled();});
test("another saved claim appearing after preview is restored before any send",async()=>{mount();await review();mockReceipt=receipt;fireEvent.click(screen.getByRole("button",{name:"Confirm & sign Points claim"}));await screen.findByRole("alert");expect(signCompletionClaim).not.toHaveBeenCalled();expect(broadcastCompletionClaim).not.toHaveBeenCalled();});
test("confirmation refreshes Points to zero and leaves the separate QAUDT action available",async()=>{mockReceipt=receipt;jest.mocked(checkCompletionClaim).mockImplementation(async()=>{mockReceipt=null;return{status:"confirmed",confirmations:6};});mount();await screen.findByRole("button",{name:"Check task claim confirmation"});jest.mocked(readCompletionClaims).mockResolvedValue({...data,points:{totalAmount:0n,cells:[]}}as never);fireEvent.click(screen.getByRole("button",{name:"Check task claim confirmation"}));await screen.findByText(/No unclaimed Points task rewards/);expect(screen.getByRole("button",{name:"Review QAUDT claim"})).toBeEnabled();expect(signCompletionClaim).not.toHaveBeenCalled();});
test("account changes hide an old preview and StrictMode read-only load remains usable",async()=>{const v=render(<StrictMode><RevampThemeProvider><CompletionClaims/></RevampThemeProvider></StrictMode>);await review();mockSigner=undefined;v.rerender(<RevampThemeProvider><CompletionClaims/></RevampThemeProvider>);await waitFor(()=>expect(screen.queryByLabelText("Original task claim review")).not.toBeInTheDocument());fireEvent.click(screen.getByRole("button",{name:"Connect wallet"}));expect(mockOpen).toHaveBeenCalledTimes(1);expect(signCompletionClaim).not.toHaveBeenCalled();});

test("the self-only route cannot read claims outside the local QA origin", async () => {
  render(<RevampThemeProvider><CompletionClaims selfPoints /></RevampThemeProvider>);
  expect(await screen.findByRole("alert")).toHaveTextContent("local QA workspace");
  expect(readCompletionClaims).not.toHaveBeenCalled();
  expect(signCompletionClaim).not.toHaveBeenCalled();
  expect(broadcastCompletionClaim).not.toHaveBeenCalled();
});
