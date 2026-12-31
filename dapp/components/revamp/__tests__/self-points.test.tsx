/** @jest-environment-options {"url":"http://localhost:9004/revamp/rewards/qa/completion-claims/self"} */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CompletionClaims } from "../completion-claims";
import { RevampThemeProvider } from "../theme";
import {
  broadcastCompletionClaim, checkCompletionClaim, prepareCompletionClaim, readCompletionClaims,
  signCompletionClaim, type CompletionClaimPrepared, type CompletionClaimReceipt,
} from "@/lib/revamp/completion-claims";

const actor = "0x" + "12".repeat(32);
const mockClient = {addressPrefix: "ckt"};
let current = actor;
const mockSigner = {client:mockClient, getRecommendedAddressObj:async () => ({script:{hash:() => current}})};
let mockReceipt: CompletionClaimReceipt | null;

jest.mock("@ckb-ccc/connector-react", () => ({
  ccc: {...jest.requireActual("@ckb-ccc/core"), useSigner:() => mockSigner, useCcc:() => ({client:mockClient})},
}));
jest.mock("../site-shell", () => ({RevampSiteShell: ({children}:{children:React.ReactNode}) => <>{children}</>}));
jest.mock("@/lib/revamp/completion-claims", () => ({
  COMPLETION_ACCEPTANCE_ACCOUNT: "legacy",
  readCompletionClaims:jest.fn(), prepareCompletionClaim:jest.fn(), signCompletionClaim:jest.fn(),
  broadcastCompletionClaim:jest.fn(), checkCompletionClaim:jest.fn(), readCompletionClaimReceipt:() => mockReceipt,
  describeCompletionClaim:() => ({address:"ckt1-current",asset:"Points",amount:"1",poolCount:1}),
}));
const data = {
  actor:{hash:() => actor}, snapshot:{signer:mockSigner,client:mockClient,lockHash:actor},
  points:{totalAmount:1n,cells:[{}],claimantLockHash:actor}, qaudt:{totalAmount:100n,cells:[{}]},
};
const prepared = {
  asset:"points",actorLockHash:actor,amountUnits:"1",newStorageShannons:"14400000000",
  feeShannons:"100000",transactionHash:"0x" + "03".repeat(32),
} as CompletionClaimPrepared;
const signed = {...prepared,schema:"ckboost-completion-claim-receipt/v1",phase:"signed"} as CompletionClaimReceipt;
const submitted = {...signed,phase:"broadcast-attempted"} as CompletionClaimReceipt;

beforeEach(() => {
  jest.clearAllMocks();
  current = actor;
  mockClient.addressPrefix = "ckt";
  mockReceipt = null;
  jest.mocked(readCompletionClaims).mockResolvedValue(data as never);
  jest.mocked(prepareCompletionClaim).mockResolvedValue(prepared);
  jest.mocked(signCompletionClaim).mockImplementation(async () => mockReceipt = signed);
  jest.mocked(broadcastCompletionClaim).mockImplementation(async () => mockReceipt = submitted);
});
const button = (name:string) => screen.findByRole("button",{name});
function mount(){return render(<RevampThemeProvider><CompletionClaims selfPoints /></RevampThemeProvider>);}
async function review(){
  fireEvent.click(await button("Review Points claim"));
  return button("Confirm & sign Points claim");
}
test("a second contributor can claim only their own task points after explicit review", async () => {
  mount();
  expect(await screen.findByText("1 point")).toBeInTheDocument();
  expect(screen.queryByText(/QAUDT|Account 2/)).toBeNull();
  expect(prepareCompletionClaim).not.toHaveBeenCalled();
  const confirm = await review();
  expect(prepareCompletionClaim).toHaveBeenCalledWith(mockSigner,"points",expect.any(Function));
  expect(screen.getByText("144.001 tCKB")).toBeInTheDocument();
  expect(screen.getByText("ckt1-current")).toBeInTheDocument();
  expect(signCompletionClaim).not.toHaveBeenCalled();
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  const check = await button("Check task claim confirmation");
  expect(signCompletionClaim).toHaveBeenCalledTimes(1);
  expect(broadcastCompletionClaim).toHaveBeenCalledTimes(1);
  expect(broadcastCompletionClaim).toHaveBeenCalledWith(mockSigner,actor,expect.any(Function));
  jest.mocked(checkCompletionClaim).mockResolvedValueOnce({status:"pending",confirmations:5});
  fireEvent.click(check);
  await screen.findByText(/5\/6 confirmations/);
  expect(screen.queryByText(/Confirm & sign|Submit saved/)).toBeNull();
  jest.mocked(checkCompletionClaim).mockImplementation(async () => {
    mockReceipt = null;
    return {status:"confirmed",confirmations:6};
  });
  jest.mocked(readCompletionClaims).mockResolvedValue({...data,points:{...data.points,totalAmount:0n,cells:[]}} as never);
  fireEvent.click(check);
  expect(await screen.findByText("Claim confirmed. Received 1 point.")).toBeInTheDocument();
  expect(screen.getByText("No unclaimed task points for this wallet.")).toBeInTheDocument();
  expect(screen.queryByText(/QAUDT|Review Points claim/)).toBeNull();
  expect(broadcastCompletionClaim).toHaveBeenCalledTimes(1);
});
test("the legacy tool stays restricted to Account 2", async () => {
  render(<RevampThemeProvider><CompletionClaims /></RevampThemeProvider>);
  expect(await button("Review Points claim")).toBeDisabled();
  expect(await button("Review QAUDT claim")).toBeDisabled();
});
test("mainnet cannot load the personal view", async () => {
  mockClient.addressPrefix = "ckb";
  mount();
  expect(await screen.findByRole("alert")).toHaveTextContent("Testnet wallet");
  expect(readCompletionClaims).not.toHaveBeenCalled();
});
test("a pool read for another claimant does not authorize actions", async () => {
  jest.mocked(readCompletionClaims).mockResolvedValue({...data,points:{...data.points,claimantLockHash:"other"}} as never);
  mount();
  expect(await screen.findByRole("alert")).toHaveTextContent("claimant changed");
  expect(screen.queryByText("Review Points claim")).toBeNull();
});
test.each(["actor","asset"])("a prepared claim with a changed %s is withheld",async field => {
  jest.mocked(prepareCompletionClaim).mockResolvedValue(field === "actor" ? {...prepared,actorLockHash:"0x12"} : {...prepared,asset:"qaudt"});
  mount();
  fireEvent.click(await button("Review Points claim"));
  await screen.findByRole("alert");
  expect(screen.queryByText(/Confirm & sign/)).toBeNull();
  expect(signCompletionClaim).not.toHaveBeenCalled();
});
test("a changed address on the same signer blocks approval", async () => {
  mount();
  const confirm = await review();
  current = "other";
  fireEvent.click(confirm);
  expect(await screen.findByRole("alert")).toHaveTextContent("claimant changed");
  expect(screen.queryByLabelText("Original task claim review")).toBeNull();
  expect(screen.queryByText("Review Points claim")).toBeNull();
  expect(signCompletionClaim).not.toHaveBeenCalled();
  expect(broadcastCompletionClaim).not.toHaveBeenCalled();
});
test.each(["reload","during-preview"])("a saved QAUDT claim blocks points and cannot be submitted on %s", async phase => {
  const other = {...signed,asset:"qaudt" as const};
  if (phase==="reload") mockReceipt = other;
  mount();
  if (phase==="during-preview") {
    const confirm = await review();
    mockReceipt = other;
    fireEvent.click(confirm);
  }
  expect(await screen.findByRole("alert")).toHaveTextContent("Another asset");
  expect(screen.queryByText(/Submit saved/)).toBeNull();
  expect(signCompletionClaim).not.toHaveBeenCalled();
  expect(broadcastCompletionClaim).not.toHaveBeenCalled();
});
test("a saved signature needs an explicit submit and is never signed again",async () => {
  mockReceipt = signed;
  mount();
  const submit = await button("Submit saved original claim");
  expect(broadcastCompletionClaim).not.toHaveBeenCalled();
  fireEvent.click(submit);
  await waitFor(()=>expect(broadcastCompletionClaim).toHaveBeenCalledTimes(1));
  expect(signCompletionClaim).not.toHaveBeenCalled();
  expect(screen.queryByText(/Submit saved/)).toBeNull();
});
test("a change in available points requires a new review", async () => {
  jest.mocked(prepareCompletionClaim).mockResolvedValue({...prepared, amountUnits:"2"});
  mount();
  fireEvent.click(await button("Review Points claim"));
  expect(await screen.findByRole("alert")).toHaveTextContent("available points changed");
  expect(screen.queryByText(/Confirm & sign/)).toBeNull();
  expect(signCompletionClaim).not.toHaveBeenCalled();
});
