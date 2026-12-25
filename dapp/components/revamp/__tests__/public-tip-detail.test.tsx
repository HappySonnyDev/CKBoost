import "@testing-library/jest-dom";
import type {ReactNode} from "react";
import {act, fireEvent, render, screen, waitFor, within} from "@testing-library/react";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {usePublicTipping} from "@/lib/revamp/use-public-tipping";
import {readProfileTipGrants} from "@/lib/revamp/profile-tip-grants";
import {RevampThemeProvider} from "../theme";
import {PublicTipDetail} from "../public-tip-detail";
import {tipDetailFixture} from "./tip-detail-fixture";

const mockSocial = jest.fn();
jest.mock("@/lib/revamp/use-tip-social", () => ({
  useTipSocial: () => mockSocial() ?? {busy: false},
  tipSocialEnabled: () => !!mockSocial(),
}));
const mockOpen = jest.fn(), mockSavedTip = jest.fn(), mockReview = jest.fn();
jest.mock("@ckb-ccc/connector-react", () => ({ccc: {useCcc: () => ({open: mockOpen})}}));
jest.mock("@/lib/revamp/personal-tip-transactions", () => ({readSavedPersonalTip: () => mockSavedTip()}));
jest.mock("@/lib/revamp/use-public-tipping", () => ({usePublicTipping: jest.fn()}));
jest.mock("@/lib/revamp/use-admin-tipping", () => ({useAdminTipping: () => mockReview()}));
jest.mock("@/lib/revamp/profile-tip-grants", () => ({readProfileTipGrants: jest.fn()}));
jest.mock("@/lib/revamp/profile-model", () => ({
  withProfileDeadline: (read: (signal: AbortSignal) => unknown, signal: AbortSignal) => read(signal),
}));
jest.mock("@/lib/revamp/admin-tipping-model", () => ({
  tipRewards: (_scope: unknown, rewards: {items: unknown[]}) => rewards.items,
}));
jest.mock("@/lib/revamp/admin-rewards-model", () => ({
  formatRewardAmount: (n: string | bigint, decimals: number) => String(BigInt(n) / 10n ** BigInt(decimals)),
}));
jest.mock("@/lib/revamp/public-wallet", () => ({}));
jest.mock("../tip-rejection", () => ({
  CheckSavedRejection: ({onOpen}: {onOpen: () => void}) => <button onClick={onOpen}>Check saved rejection</button>,
  TipRejectionModal: ({onClose}: {onClose: () => void}) => (
    <div role="dialog">Check confirmation<button onClick={onClose}>Close rejection</button></div>
  ),
}));
jest.mock("../contributor-popover", () => ({
  ContributorPopover: ({person,onTip}:{person:unknown;onTip:(p:unknown)=>void}) =>
    <button onClick={()=>onTip(person)}>Send tip</button>,
}));
jest.mock("../tipping-pool-chart", () => ({}));
jest.mock("../contributor-rich-text", () => ({
  ContributorRichText: ({content}: {content: string}) => <p>{content}</p>,
}));
jest.mock("../personal-tip", () => ({
  DirectTipModal: ({proposalId,proposalUnavailable,onClose}: {proposalId?:string;proposalUnavailable?:boolean;onClose:()=>void}) =>
    <><p>{proposalUnavailable?"Check only":proposalId?"Tip for "+proposalId:"Direct tip"}</p><button onClick={onClose}>Close tip</button></>,
}));
jest.mock("../site-shell", () => ({RevampSiteShell: ({children}: {children: ReactNode}) => children}));

type Fixture = ReturnType<typeof tipDetailFixture>;
const grantRead = jest.mocked(readProfileTipGrants);
const copy = jest.fn().mockResolvedValue(undefined);
const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
beforeAll(() => Object.defineProperty(navigator, "clipboard", {value: {writeText: copy}, configurable: true}));
afterAll(() => {
  if (original) Object.defineProperty(navigator, "clipboard", original);
  else Reflect.deleteProperty(navigator, "clipboard");
});
beforeEach(() => {
  jest.clearAllMocks();
  mockSocial.mockReset();
  mockSavedTip.mockReset();
  mockReview.mockReturnValue({canApprove: false});
  grantRead.mockReset();
});
function setup({state, grant}: Fixture, hidden = false) {
  const client = new QueryClient({defaultOptions: {queries: {retry: false, gcTime: Infinity}}});
  const view=hidden?{...state,selected:null,rows:[]}:state;
  jest.mocked(usePublicTipping).mockReturnValue(view as unknown as ReturnType<typeof usePublicTipping>);
  grantRead.mockResolvedValue({grants: [grant], incomplete: false} as unknown as Awaited<
    ReturnType<typeof readProfileTipGrants>
  >);
  const page = () => (
    <QueryClientProvider client={client}>
      <RevampThemeProvider>
        <PublicTipDetail tipId={state.selected.id} />
      </RevampThemeProvider>
    </QueryClientProvider>
  );
  const viewResult = render(page());
  return {...viewResult, refreshView: () => viewResult.rerender(page())};
}

function open(title: RegExp) {
  const trigger = screen.getByRole("button", {name: title});
  trigger.focus();
  fireEvent.click(trigger);
  return within(screen.getByRole("dialog"));
}

describe("approval and endorsement review", () => {
  const deadline = "2026-12-19T16:48:29.544Z";
  const expiredError = "Current protocol verification: This proposal expired before submission. Reload the proposal to see its current status.";
  beforeEach(()=>{jest.spyOn(Date,"now").mockReturnValue(Date.parse(deadline)-5000);});
  afterEach(()=>{jest.restoreAllMocks();});

  function reviewProposal(status = "pending", expiresAt: number | null = Date.parse(deadline)) {
    const fixture = tipDetailFixture("endorsing");
    const {state} = fixture;
    state.now = Date.parse(deadline) - 5_000;
    Object.assign(state.selected, {status, expiresAt, requiredApprovals: 2});
    if (status === "pending") state.selected.supporters = [];
    Object.assign(state, {isAdmin: true, refresh: jest.fn()});
    let fail!: (error: Error) => void;
    const request = new Promise<string>((_, reject) => {fail = reject;});
    const review = {canApprove: true, viewerLockHash:state.account.lockHash, approve: jest.fn(() => request),
      checkPendingConfirmation:jest.fn().mockResolvedValue(state.selected.id), operation: {phase: "preparing"}};
    mockReview.mockReturnValue(review);
    const {refreshView} = setup(fixture);
    const dialog = open(status === "pending" ? /Approve proposal/ : /Endorse proposal/);
    const start = () => fireEvent.click(dialog.getByRole("button", {name: "Continue to wallet"}));
    const reject = async (message: string) => {
      review.operation.phase = "error";
      await act(async () => {fail(new Error(message));});
    };
    const expire = () => {
      state.now = Date.parse(deadline);
      Object.assign(state.selected, {status: "expired", requiredApprovals:state.selected.supporters.length});
      review.canApprove = false;
      refreshView();
    };
    return {state, review, dialog, start, reject, expire, refreshView};
  }

  it.each([
    ["pending", "Approve proposal", true],
    ["pending", "Reject proposal", true],
    ["endorsing", "Endorse proposal", true],
    ["endorsing", "Add personal tip", true],
    ["endorsing", "Add personal tip", false],
  ] as const)("rechecks a delayed %s deadline before opening %s (connected %s)", (status, action, connected) => {
    const fixture = tipDetailFixture("endorsing");
    const {state} = fixture;
    const recheckDeadlines = jest.fn();
    Object.assign(state, {isAdmin: connected, recheckDeadlines});
    Object.assign(state.selected, {status, expiresAt: Date.parse(deadline)});
    if (status === "pending") state.selected.supporters = [];
    if (!connected) Object.assign(state.account, {isConnected: false, lockHash: null});
    mockReview.mockReturnValue({canApprove: connected, viewerLockHash: state.account.lockHash});
    setup(fixture);
    const button = screen.getByRole("button", {name: action});
    // The browser suspended the deadline timer while the tab was hidden.
    jest.mocked(Date.now).mockReturnValue(Date.parse(deadline));
    fireEvent.click(button);
    expect(recheckDeadlines).toHaveBeenCalledTimes(1);
    expect(mockOpen).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText(/^Tip for /)).toBeNull();
  });

  it.each([
    ["pending", "Reject proposal", "Close rejection"],
    ["endorsing", "Add personal tip", "Close tip"],
  ])("returns focus to the detail heading when expiry removes the %s trigger", (status, action, close) => {
    const fixture = tipDetailFixture("endorsing");
    const {state} = fixture;
    Object.assign(state, {isAdmin: true});
    Object.assign(state.selected, {status, expiresAt: Date.parse(deadline)});
    if (status === "pending") state.selected.supporters = [];
    mockReview.mockReturnValue({canApprove: true, viewerLockHash: state.account.lockHash});
    const {refreshView} = setup(fixture);
    fireEvent.click(screen.getByRole("button", {name: action}));
    const dismiss = screen.getByRole("button", {name: close});
    dismiss.focus();
    state.now = Date.parse(deadline);
    Object.assign(state.selected, {status: "expired"});
    refreshView();
    expect(screen.queryByRole("button", {name: action})).toBeNull();
    expect(dismiss).toHaveFocus();
    fireEvent.click(dismiss);
    expect(screen.getByRole("heading", {level: 1})).toHaveFocus();
  });

  it.each(["pending", "endorsing"])("shows the precise UTC deadline before a %s vote", status => {
    const {dialog, review} = reviewProposal(status);
    expect(dialog.getByText("2026-12-19 16:48:29 UTC")).toHaveAttribute("datetime", deadline);
    fireEvent.click(dialog.getByRole("button", {name: "Close dialog"}));
    expect(review.approve).not.toHaveBeenCalled();
  });

  it("does not restore the review when switching accounts and returning", () => {
    const {state, refreshView, review} = reviewProposal();
    const original = state.account.lockHash;
    state.account.lockHash = state.selected.recipient.lockHash;
    refreshView();
    expect(screen.queryByRole("dialog")).toBeNull();
    state.account.lockHash = original;
    refreshView();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(review.approve).not.toHaveBeenCalled();
  });

  it.each(["threshold","deadline","protocol","registry"] as const)(
    "discards a stale approval when a tab refetches a changed %s for the same proposal cell", change => {
      const {state,refreshView,review} = reviewProposal("endorsing");
      const row = state.selected;
      const old = {requiredApprovals:row.requiredApprovals,expiresAt:row.expiresAt};
      const protocol = state.scope.protocolCell.outPoint.txHash;
      if (change==="threshold") row.requiredApprovals++;
      if (change==="deadline") row.expiresAt += 60000;
      if (change==="protocol") state.scope.protocolCell.outPoint.txHash = row.id;
      if (change==="registry") Object.assign(state,{registry:{cell:{outPoint:{txHash:row.id,index:1n}},data:{revision:"16"}}});
      refreshView();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.getByRole("alert")).toHaveTextContent(/review.*again/i);
      Object.assign(row,old);
      state.scope.protocolCell.outPoint.txHash = protocol;
      Object.assign(state,{registry:null});
      refreshView();
      expect(screen.queryByRole("dialog")).toBeNull();
      const updated=open(/Endorse proposal/);
      expect(updated.getByText(/1 \/ 2 recorded approvals/)).toBeVisible();
      expect(review.approve).not.toHaveBeenCalled();
    }
  );

  it("checks the clock on wallet entry even when a background tab missed the deadline timer",()=>{
    const {start,review}=reviewProposal();
    jest.mocked(Date.now).mockReturnValue(Date.parse(deadline));
    start();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent("Submission stopped.");
    expect(screen.getByRole("alert")).toHaveFocus();
    expect(screen.queryByText("Pending review")).toBeNull();
    expect(screen.queryByText(/awaiting platform admin review/)).toBeNull();
    expect(screen.getByText("Expired")).toBeVisible();
    expect(screen.getByText("Expired (Dec 19, 2026 at 16:48:29 UTC)")).toHaveAttribute("datetime",deadline);
    expect(screen.queryByRole("button",{name:/Approve proposal|Reject proposal|Add personal tip/})).toBeNull();
    expect(review.approve).not.toHaveBeenCalled();
  });

  it("requires a fresh review when a lower threshold would pay out the reward", () => {
    const {state, dialog, review, refreshView} = reviewProposal();
    expect(dialog.getByText(/No rewards will be paid/)).toBeVisible();
    state.selected.requiredApprovals = 1;
    refreshView();
    expect(screen.queryByRole("dialog")).toBeNull();
    const updated = open(/Approve proposal/);
    expect(updated.getByText(/final approval/)).toHaveTextContent(/will pay the listed rewards/);
    expect(review.approve).not.toHaveBeenCalled();
  });

  it("keeps a changed proposal version separate from the previous review and saved approval", () => {
    const {state, review, refreshView} = reviewProposal("endorsing");
    const {id, cell: {outPoint}} = state.selected;
    const action = `support:${id}:${outPoint.txHash}:${outPoint.index}`;
    Object.assign(review, {pendingReceipt: {action, transactionHash: "0x" + "e".repeat(64)}});
    outPoint.index += 1n;
    refreshView();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", {name: "Check confirmation"})).toBeNull();
    expect(review.checkPendingConfirmation).not.toHaveBeenCalled();
    expect(review.approve).not.toHaveBeenCalled();
  });

  it("stops prompting for a signature when the deadline changes during wallet preparation", async () => {
    const {state, start, review, refreshView, reject} = reviewProposal();
    start();
    review.operation.phase = "signing";
    state.selected.expiresAt += 60000;
    refreshView();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(/Do not sign/);
    expect(screen.getByRole("button", {name: "Approve proposal"})).toBeDisabled();
    await reject("The proposal expiration changed.");
    expect(screen.getByRole("alert")).toHaveTextContent(/expiration changed/);
    expect(review.approve).toHaveBeenCalledTimes(1);
  });

  it("switches to read-only checks when a receipt appears in another tab during review", async () => {
    const {state, review, refreshView} = reviewProposal();
    const {id, cell: {outPoint}} = state.selected;
    const action = `support:${id}:${outPoint.txHash}:${outPoint.index}`;
    Object.assign(review, {pendingReceipt: {action, transactionHash: "0x" + "e".repeat(64)}});
    refreshView();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", {name: /Approve proposal/})).toBeNull();
    const check = screen.getByRole("button", {name: "Check confirmation"});
    fireEvent.click(check);
    fireEvent.click(check);
    await waitFor(() => expect(review.checkPendingConfirmation).toHaveBeenCalledTimes(1));
    expect(review.approve).not.toHaveBeenCalled();
  });

  it("does not carry a delayed approval error into the next wallet's review",async()=>{
    const {state,start,review,refreshView,reject}=reviewProposal();
    start();
    state.account.lockHash=state.selected.recipient.lockHash;
    review.viewerLockHash=state.account.lockHash;
    refreshView();
    const next=open(/Approve proposal/);
    await reject("Previous wallet error");
    expect(next.queryByRole("alert")).toBeNull();
    expect(next.getByRole("button",{name:"Continue to wallet"})).toBeEnabled();
  });

  it("checks only the matching saved vote after expiry and never resubmits it",async()=>{
    const {state,review,expire,refreshView}=reviewProposal("endorsing");
    const {id,cell:{outPoint}}=state.selected;
    Object.assign(review,{pendingReceipt:{action:`support:${id}:${outPoint.txHash}:${outPoint.index}`,transactionHash:"0x"+"e".repeat(64)}});
    expire();
    expect(screen.getByRole("alert")).toHaveTextContent(/Check the transaction status/);
    fireEvent.click(screen.getByRole("button",{name:"Check confirmation"}));
    await waitFor(()=>expect(review.checkPendingConfirmation).toHaveBeenCalledTimes(1));
    expect(review.approve).not.toHaveBeenCalled();
    state.account.lockHash=state.selected.recipient.lockHash;
    refreshView();
    expect(screen.queryByRole("button",{name:"Check confirmation"})).toBeNull();
  });

  it("omits a deadline outside the date range without leaving a blank label", () => {
    const {dialog} = reviewProposal("pending", Number.MAX_SAFE_INTEGER);
    expect(dialog.queryByText(/Approval deadline/)).toBeNull();
  });

  it("omits a missing deadline and keeps preparation, wallet and network feedback distinct", async () => {
    const {dialog, review, start, reject, refreshView} = reviewProposal("pending", null);
    expect(dialog.queryByText(/Approval deadline/)).toBeNull();
    start();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(/Checking the proposal/);
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow","0");
    expect(screen.getByRole("button", {name: "Approve proposal"})).toBeDisabled();
    review.operation.phase = "signing";
    refreshView();
    expect(screen.getByRole("status")).toHaveTextContent(/Stay on this page and check your wallet/);
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow","1");
    review.operation.phase = "validating";
    refreshView();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow","2");
    expect(screen.getByRole("status")).toHaveTextContent(/Wallet response received.*Do not sign again/);
    expect(screen.getByRole("status")).not.toHaveTextContent(/check your wallet|submitted|confirmed/i);
    expect(screen.getByRole("button", {name: "Approve proposal"})).toBeDisabled();
    review.operation.phase = "submitting";
    refreshView();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow","2");
    expect(screen.getByRole("status")).toHaveTextContent(/Submitting your signed approval/);
    review.operation.phase = "confirming";
    refreshView();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow","3");
    expect(screen.getByRole("status")).toHaveTextContent(/Waiting for network confirmation/);
    expect(screen.getByRole("status")).not.toHaveTextContent(/signed|confirmed|success/i);
    await reject("Transaction confirmation timed out.");
    expect(screen.getByRole("alert")).toHaveTextContent("Transaction confirmation timed out.");
    expect(review.approve).toHaveBeenCalledTimes(1);
  });

  it("closes personal tipping immediately when endorsement reports expiry before the timer", async () => {
    const {state, start, reject} = reviewProposal("endorsing");
    start();
    await reject(expiredError);
    expect(state.selected.status).toBe("endorsing");
    expect(screen.getByText("Expired")).toBeVisible();
    expect(screen.getByText("This proposal has expired.")).toBeVisible();
    expect(screen.queryByRole("button", {name: "Add personal tip"})).toBeNull();
    expect(screen.queryByText(/^Expires /)).toBeNull();
  });

  it("explains a deadline reached during review without calling the wallet", () => {
    const {review, expire} = reviewProposal();
    expire();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent("Submission stopped.");
    expect(review.approve).not.toHaveBeenCalled();
  });

  it.each([true, false])("only shows a saved vote for this exact proposal version (matches %s)", matches => {
    const {review, state, expire} = reviewProposal();
    const {id, cell: {outPoint}} = state.selected;
    const action = `support:${id}:${outPoint.txHash}:${matches ? outPoint.index : "other"}`;
    Object.assign(review, {pendingReceipt: {action, transactionHash: "0x" + "e".repeat(64)}});
    expire();
    expect(screen.getByRole("alert")).toHaveTextContent(matches ? /Check the transaction status/ : /Submission stopped/);
    expect(review.approve).not.toHaveBeenCalled();
  });

  it.each(["timer", "guard"])("replaces a stale expiry error even if the %s detects expiry first", async source => {
    const {state, start, expire, reject, refreshView} = reviewProposal();
    start();
    if (source === "timer") {
      expire();
      expect(screen.getByRole("status")).toHaveTextContent(/Do not sign/);
      expect(screen.getByRole("status")).toHaveFocus();
    }
    await reject(expiredError);
    expect(screen.getByRole("alert")).toHaveTextContent(/expired.*Submission stopped/);
    expect(screen.getByText("Expired")).toBeVisible();
    expect(screen.queryByText(/awaiting platform admin review|Pending review/)).toBeNull();
    expect(screen.queryByText(/Current protocol verification|Reload the proposal/)).toBeNull();
    expect(screen.queryByRole("button", {name: /Continue to wallet|Approve proposal/})).toBeNull();
    state.account.lockHash = state.selected.recipient.lockHash;
    refreshView();
    expect(screen.queryByText(/Submission stopped/)).toBeNull();
  });

  it("keeps a pending transaction visible across expiry without declaring it stopped or successful", async () => {
    const {review, state, start, expire, reject} = reviewProposal("endorsing");
    const hash = "0x" + "e".repeat(64);
    const row = state.selected;
    start();
    Object.assign(review, {
      operation: {phase: "confirming", transactionHash: hash},
      pendingReceipt: {action: `support:${row.id}:${row.cell.outPoint.txHash}:${row.cell.outPoint.index}`, transactionHash: hash},
    });
    expire();
    expect(screen.getByRole("status")).toHaveTextContent(/Waiting for network confirmation/);
    await reject("Pending transaction: " + hash);
    expect(screen.getByRole("alert")).toHaveTextContent(hash);
    expect(screen.queryByText(/Submission stopped|Transaction confirmed/)).toBeNull();
    expect(review.approve).toHaveBeenCalledTimes(1);
  });
});

it.each(["expired", "rejected"])("offers saved rejection recovery only to the connected admin on a %s proposal", status => {
  const fixture = tipDetailFixture("endorsing");
  Object.assign(fixture.state.selected, {status, supporters: []});
  Object.assign(fixture.state, {isAdmin:true});
  const client = new QueryClient({defaultOptions:{queries:{retry:false, gcTime:Infinity}}});
  jest.mocked(usePublicTipping).mockReturnValue(fixture.state as unknown as ReturnType<typeof usePublicTipping>);
  const view = () => <QueryClientProvider client={client}><RevampThemeProvider>
    <PublicTipDetail tipId={fixture.state.selected.id} />
  </RevampThemeProvider></QueryClientProvider>;
  const {rerender} = render(view());
  fireEvent.click(screen.getByRole("button", {name:"Check saved rejection"}));
  expect(screen.getByRole("dialog")).toHaveTextContent("Check confirmation");
  expect(screen.queryByRole("button", {name:"Reject proposal"})).toBeNull();
  Object.assign(fixture.state, {isAdmin:false});
  fixture.state.account.lockHash = fixture.state.selected.proposer.lockHash;
  rerender(view());
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("button", {name:"Check saved rejection"})).toBeNull();
});

it.each(["author", "recipient", "visitor"])("shows the rejection reason and only the author's edit link to %s", viewer => {
  const fixture = tipDetailFixture("endorsing");
  const {state} = fixture;
  const row = state.selected;
  Object.assign(row, {status: "rejected", rejectionReason: "Please include a public link.", supporters: []});
  if (viewer === "author") state.account.lockHash = row.proposer.lockHash;
  if (viewer === "recipient") state.account.lockHash = row.recipient.lockHash;
  setup(fixture);
  expect(screen.getByText("Please include a public link.")).toBeVisible();
  expect(screen.getByText(viewer === "author"
    ? "You can update this proposal and submit it for review again."
    : "This proposal was rejected after review.")).toBeVisible();
  expect(screen.getByRole("heading", {name: row.title, level: 2})).toBeVisible();
  const edit = screen.queryByRole("link", {name: "Edit and resubmit"});
  if (viewer === "author") expect(edit).toHaveAttribute("href", "/revamp/tipping/" + row.id + "/edit");
  else expect(edit).toBeNull();
  expect(screen.queryByText("Personal tip")).toBeNull();
  expect(screen.queryByText(/Expires in/)).toBeNull();
});

it.each([false, true])("shows the author's pending proposal without a personal tip, revised=%s", revised => {
  const fixture = tipDetailFixture("endorsing");
  const {state} = fixture;
  Object.assign(state.selected, {status: "pending", supporters: []});
  state.account.lockHash = state.selected.proposer.lockHash;
  state.history.splice(1);
  if (revised) {
    const first = state.history[0];
    for (const n of [2, 3]) state.history.push({...first, id: "resubmit" + n, kind: "resubmitted",
      transactionHash: "tx" + n, at: first.at + 1000 * n});
  }
  setup(fixture);
  expect(screen.getByText(revised ? "Your revised proposal is awaiting platform admin review." :
    "Your proposal is awaiting platform admin review.")).toBeVisible();
  if (revised) {
    expect(screen.getAllByRole("button", {name: /Proposal resubmitted/}).map(b => b.textContent))
      .toEqual([expect.stringContaining("Revision 3"), expect.stringContaining("Revision 2")]);
  }
  expect(screen.queryByText("Personal tip")).toBeNull();
  expect(screen.queryByText(/Expires in/)).toBeNull();
  expect(screen.queryByRole("link", {name: "Edit and resubmit"})).toBeNull();
});

it("shows UTC history across a date boundary and local time in the associated receipt", () => {
  const fixture = tipDetailFixture("endorsing");
  const {history} = fixture.state;
  const date = new Date("2026-12-09T01:03:00+08:00");
  history[1] = {
    ...history[1], kind: "rejected", at: date.getTime(),
    data: {...history[1].data, status: "rejected:Provide a link."},
  };
  history.push({...history[0], kind: "resubmitted", at: date.getTime() + 60_000, transactionHash: "revision2"});
  setup(fixture);
  const rejected = screen.getByRole("button", {name: /Proposal rejected/});
  expect(within(rejected).getByText("Dec 8 · 17:03 UTC")).toHaveAttribute("datetime", date.toISOString());
  expect(rejected).not.toHaveTextContent("×");
  expect(screen.getByRole("button", {name: /Proposal resubmitted/})).toHaveTextContent("Dec 8 · 17:04 UTC");
  const receipt = open(/Proposal rejected/);
  const local = receipt.getByText(/UTC[+-]\d\d:\d\d/);
  expect(local).toHaveAttribute("datetime", date.toISOString());
  expect(local).toHaveTextContent(`Dec ${date.getDate()} · ${date.toTimeString().slice(0, 5)} (UTC`);
});

it("does not mark paid on a mismatched receipt and retries the selected proposal only", async () => {
  const fixture = tipDetailFixture();
  const {state, grant} = fixture;
  grantRead.mockResolvedValueOnce({
    grants: [{...grant, transactionHash: "other"}],
    incomplete: false,
  } as unknown as Awaited<ReturnType<typeof readProfileTipGrants>>);
  setup(fixture);
  const retry = await screen.findByRole("button", {name: "Retry payment"});
  expect(screen.queryByText("Community tip paid")).toBeNull();
  expect(screen.queryByText("Community tip paid out")).toBeNull();
  expect(screen.queryByText("Personal tip")).toBeNull();
  expect(screen.queryByText(/Expires in/)).toBeNull();
  fireEvent.click(retry);
  expect(await screen.findByText("Community tip paid")).toBeVisible();
  expect(grantRead).toHaveBeenLastCalledWith(
    expect.objectContaining({lockHash: state.selected.recipient.lockHash}),
    [state.selected],
    expect.any(AbortSignal),
    {includePointsOnly: true}
  );
  const receipt = open(/Community tip paid out/);
  expect(receipt.getByText("Community tip pool")).toBeVisible();
  expect(receipt.getByText("Dev Chen")).toBeVisible();
  expect(receipt.getByText("1,200 CKB")).toBeVisible();
  expect(receipt.getByText(state.selected.title)).toBeVisible();
  expect(receipt.getByRole("link")).toHaveAttribute(
    "href",
    "https://pudge.explorer.nervos.org/transaction/" + grant.transactionHash
  );
  fireEvent.click(receipt.getByRole("button", {name: "Copy transaction ID"}));
  await waitFor(() => expect(copy).toHaveBeenCalledWith(grant.transactionHash));
  fireEvent.click(receipt.getByRole("button", {name: "Done"}));
  expect(screen.queryByRole("dialog")).toBeNull();
  await waitFor(() => expect(screen.getByRole("button", {name: /Community tip paid out/})).toHaveFocus());
});

it("uses the original request snapshot, even after the title and rewards changed", async () => {
  const fixture = tipDetailFixture("endorsing");
  const {selected, history} = fixture.state;
  const submitted = history[0].data;
  submitted.metadata = {...submitted.metadata, contribution_title: "Previous proposal title"};
  submitted.rewards = {items: [{...selected.rewards[0], amount: 100n}, selected.rewards[1]]};
  setup(fixture);
  const receipt = open(/Proposal submitted/);
  expect(receipt.getByText("Previous proposal title")).toBeVisible();
  expect(receipt.getByText("100 points")).toBeVisible();
  expect(receipt.getByText("600 CKB")).toBeVisible();
  expect(receipt.queryByText("80 points")).toBeNull();
  expect(receipt.getByText(/Sam Wu/)).toBeVisible();
  fireEvent.click(receipt.getByRole("button", {name: "Copy proposal ID"}));
  await waitFor(() => expect(copy).toHaveBeenCalledWith(selected.id));
  expect(receipt.getByText(/UTC[+-]\d\d:\d\d/)).toHaveAttribute("datetime", new Date(history[0].at).toISOString());
  expect(grantRead).not.toHaveBeenCalled();
});

it("shows the recorded approver and endorser without substituting today's threshold", async () => {
  setup(tipDetailFixture());
  await screen.findByText("Community tip paid");
  const approval = open(/Approved and published/);
  expect(approval.getByText("Approved by")).toBeVisible();
  expect(approval.getByText("Lee Doe")).toBeVisible();
  fireEvent.keyDown(document, {key: "Escape"});
  const endorsement = open(/Proposal endorsed/);
  expect(endorsement.getByText(/Nora Cheng/)).toBeVisible();
  expect(endorsement.getByText("1 endorsement")).toBeVisible();
  expect(endorsement.queryByText(/of 8|\/ 8/)).toBeNull();
});

it.each([
  [2, "1 of 2 endorsements"],
  [1, "1 of 1 endorsement"],
  [0, "1 endorsement · 0 required"],
  [-1, "1 endorsement"],
] as const)("uses the verified target on this endorsement (%s), excluding publication", async (requiredEndorsements, label) => {
  const fixture = tipDetailFixture();
  const event = fixture.state.history.find(item => item.kind === "endorsed")!;
  Object.assign(event, {requiredEndorsements});
  setup(fixture);
  await screen.findByText("Community tip paid");
  const receipt = open(/Proposal endorsed/);
  expect(receipt.getByText(label)).toBeVisible();
  expect(receipt.queryByText(/of 8/)).toBeNull();
  fireEvent.click(receipt.getByRole("button", {name: "Done"}));
  await waitFor(() => expect(screen.getByRole("button", {name: /Proposal endorsed/})).toHaveFocus());
});

it("shows incoming tips linked to this proposal only, including direction and the actual transaction", () => {
  const fixture = tipDetailFixture("endorsing");
  const tips = fixture.state.personalTips;
  const {memo, transactionHash} = tips[0];
  tips.push(
    {...tips[0], transactionHash: "outgoing", memo: {...memo, recipient: memo.sender, sender: memo.recipient}},
    {...tips[0], transactionHash: "unrelated", memo: {...memo, proposalId: "another"}}
  );
  setup(fixture);
  const receipt = open(/Personal tip sent/);
  expect(receipt.getByText("100 CKB")).toBeVisible();
  expect(receipt.getByText("Ari Tang")).toBeVisible();
  expect(receipt.getByText("Anonymous")).toBeVisible();
  expect(receipt.getByText(/associated with proposal/)).toHaveTextContent(memo.proposalId);
  expect(receipt.getByRole("link")).toHaveAttribute(
    "href",
    "https://pudge.explorer.nervos.org/transaction/" + transactionHash
  );
});

it.each(["Sam Wu","Anonymous"])("connects a logged-out user from the %s popover without opening a payment",async name=>{
  const fixture=tipDetailFixture("endorsing");
  fixture.state.account.isConnected=false;
  setup(fixture);
  fireEvent.click(screen.getByRole("button",{name:name+" profile preview"}));
  fireEvent.click(await screen.findByRole("button",{name:"Send tip"}));
  expect(mockOpen).toHaveBeenCalledTimes(1);
  expect(screen.queryByText("Direct tip")).toBeNull();
});

it.each([true,false])("keeps a closed proposal's saved tip accessible on reload, contributor found=%s",async found=>{
  const fixture=tipDetailFixture();
  const recipient=fixture.state.selected.recipient;
  if(!found)fixture.state.people.delete(recipient.lockHash);
  mockSavedTip.mockReturnValue({lock:recipient.lock,address:recipient.address,
    receipt:{memo:{proposalId:fixture.state.selected.id,recipient:recipient.lockHash}}});
  setup(fixture);
  fireEvent.click(await screen.findByRole("button",{name:"Check saved tip"}));
  expect(screen.getByText("Check only")).toBeVisible();
  expect(screen.queryByRole("button",{name:"Add personal tip"})).toBeNull();
});

it("keeps saved-tip confirmation available to a sender when an expired proposal is hidden",async()=>{
  const fixture=tipDetailFixture("endorsing");
  const {recipient,id,title}=fixture.state.selected;
  mockSavedTip.mockReturnValue({lock:recipient.lock,address:recipient.address,
    receipt:{memo:{proposalId:id,recipient:recipient.lockHash}}});
  setup(fixture,true);
  expect(screen.queryByRole("heading",{name:title})).toBeNull();
  fireEvent.click(await screen.findByRole("button",{name:"Check saved tip"}));
  expect(screen.getByText("Check only")).toBeVisible();
  expect(screen.queryByRole("button",{name:"Add personal tip"})).toBeNull();
  expect(mockOpen).not.toHaveBeenCalled();
});

it("shows only the deadline outside the three-day reminder window", () => {
  const fixture = tipDetailFixture("endorsing");
  const deadline = "2027-01-08T12:00:00.000Z";
  fixture.state.selected.expiresAt = Date.parse(deadline);
  fixture.state.now = Date.parse(deadline) - 3 * 86_400_000 - 1;
  const {refreshView} = setup(fixture);
  expect(screen.getByText("Expires Jan 8, 2027 at 12:00 UTC")).toHaveAttribute("datetime", deadline);
  fixture.state.now++;
  refreshView();
  expect(screen.getByText("Expires in 3 days (Jan 8, 2027 at 12:00 UTC)")).toHaveClass("urgent");
});

it("shows the exact expiry for a short endorsement window instead of rounding up to a day", () => {
  const fixture = tipDetailFixture("endorsing");
  const deadline = "2026-12-18T16:15:31.354Z";
  Object.assign(fixture.state.selected, {expiresAt: Date.parse(deadline)});
  fixture.state.now = Date.parse(deadline) - 7_200_000;
  setup(fixture);
  expect(screen.getByText("Expires Dec 18, 2026 at 16:15:31 UTC")).toHaveAttribute("datetime", deadline);
  expect(screen.queryByText(/Expires in 1 day/)).toBeNull();
});

it("permits an anonymous resolved address and opens a proposal-bound form", () => {
  const fixture = tipDetailFixture("endorsing");
  fixture.state.selected.requiredApprovals = 3;
  setup(fixture);
  expect(screen.getByText("Endorsing 0 / 2")).toBeVisible();
  expect(screen.getByRole("link", {name: "Anonymous"})).toBeVisible();
  expect(screen.getByText("ckt1…9x4k")).toBeVisible();
  expect(screen.getByText(/Expires in 3 days/)).toHaveClass("urgent");
  fireEvent.click(screen.getByRole("button", {name: "Add personal tip"}));
  expect(screen.getByText("Tip for " + fixture.state.selected.id)).toBeVisible();
});

it("explains the publisher's recorded vote without counting publication twice or following the wrong wallet", () => {
  const fixture = tipDetailFixture("endorsing");
  const {account, selected: row} = fixture.state;
  row.requiredApprovals = 2;
  account.lockHash = row.supporters[0];
  mockReview.mockReturnValue({viewerLockHash: account.lockHash, canApprove: false});
  const {refreshView} = setup(fixture);
  expect(screen.getByText("Endorsing 0 / 1")).toBeVisible();
  expect(screen.getByText(/You approved and published this proposal/)).toHaveTextContent("1 more endorsement");
  expect(screen.queryByRole("button", {name: "Approve proposal"})).toBeNull();
  account.lockHash = row.recipient.lockHash;
  refreshView();
  expect(screen.queryByText(/You approved and published/)).toBeNull();
  expect(screen.getByText("Endorsing 0 / 1")).toBeVisible();
});

it("shows a later voter's progress only while the matching proposal is open and the vote is resolved", () => {
  const fixture = tipDetailFixture("endorsing");
  const {account, selected: row} = fixture.state;
  row.supporters.push(account.lockHash);
  row.requiredApprovals = 4;
  mockReview.mockReturnValue({viewerLockHash: account.lockHash, canApprove: false});
  const {refreshView} = setup(fixture);
  expect(screen.getByText(/Your endorsement is recorded/)).toHaveTextContent("2 more endorsements");
  expect(screen.getByText("Endorsing 1 / 3")).toBeVisible();
  mockReview.mockReturnValue({viewerLockHash: account.lockHash, canApprove: false, pendingReceiptError: "Unavailable"});
  refreshView();
  expect(screen.queryByText(/Your endorsement is recorded/)).toBeNull();
  mockReview.mockReturnValue({viewerLockHash: account.lockHash, canApprove: false});
  Object.assign(row, {status: "expired"});
  refreshView();
  expect(screen.queryByText(/Your endorsement is recorded/)).toBeNull();
});

it("counts the later endorsement separately from publication and leaves the approval vector untouched", () => {
  const fixture = tipDetailFixture("endorsing");
  const row = fixture.state.selected;
  row.requiredApprovals = 3;
  row.supporters.push(fixture.state.account.lockHash);
  setup(fixture);
  expect(screen.getByText("Endorsing 1 / 2")).toBeVisible();
  expect(row.supporters).toHaveLength(2);
  expect(row.requiredApprovals).toBe(3);
});

it.each(["unresolved", "failed", "mismatch", "self"])("blocks an unusable personal tip destination (%s)", (mode) => {
  const fixture = tipDetailFixture("endorsing");
  const {state} = fixture;
  const person = state.selected.recipient;
  if (mode === "unresolved") state.people.delete(person.lockHash);
  if (mode === "failed") Object.assign(state, {peopleError: new Error("Lookup failed")});
  if (mode === "mismatch") person.lock.hash = () => "different";
  if (mode === "self") state.account.lockHash = person.lockHash;
  setup(fixture);
  expect(screen.queryByRole("button", {name: "Add personal tip"})).toBeNull();
  expect(grantRead).not.toHaveBeenCalled();
});


it.each(["pending", "rejected", "endorsing", "granted"])("shows a verified local reference once, retaining plain text (%s)", (status) => {
  const fixture = tipDetailFixture(status === "granted" ? "granted" : "endorsing");
  const url = "https://example.test/qa-proof";
  const summary = "Added verification.\n\n" + url + "\n<script>ignored</script>\njavascript:ignored";
  Object.assign(fixture.state.selected, {status, summary, supporters: []});
  Object.assign(fixture.state, {description: summary, localDescription: true});
  setup(fixture);
  expect(screen.getByText("Added verification.")).toBeVisible();
  expect(screen.getByRole("link", {name: url})).toHaveAttribute("href", url);
  expect(screen.queryByRole("link", {name: "javascript:ignored"})).toBeNull();
  expect(screen.getByText(/<script>ignored/)).toBeVisible();
  expect(document.body.textContent?.split(url)).toHaveLength(2);
});

it.each([{descriptionLoading: true}, {descriptionError: new Error("offline")}, {description: "different content"}])(
  "keeps the full summary while the matching local contribution is unavailable (%#)", overrides => {
    const fixture = tipDetailFixture("endorsing");
    const summary = "Updated.\n\nhttps://example.test/qa-proof";
    Object.assign(fixture.state.selected, {status: "rejected", summary, supporters: []});
    Object.assign(fixture.state, {description: summary, localDescription: true, ...overrides});
    setup(fixture);
    expect(screen.getByText("Updated. https://example.test/qa-proof")).toBeVisible();
  }
);

it.each(["pending","endorsing"])("shows both descriptions and the visible tags of a %s proposal", status => {
  const fixture = tipDetailFixture("endorsing");
  const {selected} = fixture.state;
  Object.assign(selected, {status, summary: "Short contribution", supporters: []});
  selected.data.metadata.contribution_type_tags = ["Tutorial", "Fiber", "Education", "ckboost:expiration-seconds:2592000"];
  Object.assign(fixture.state, {description: "Long **contribution**", localDescription: true});
  setup(fixture);
  for (const text of ["Tutorial","Fiber","Education","Long **contribution**","Short contribution"]) {
    expect(screen.getByText(text)).toBeVisible();
  }
  expect(screen.queryByText(/ckboost:expiration/)).toBeNull();
});

describe("public proposal interactions on isolated QA", () => {
  function discussion(status: "endorsing" | "granted" = "endorsing") {
    const fixture = tipDetailFixture(status);
    const {state} = fixture;
    const actor = state.account.lockHash;
    const other = state.selected.proposer.lockHash;
    const at = state.now;
    state.people.set(actor, Object.assign({...state.selected.proposer}, {name:"My test profile", lockHash:actor, userTypeId:"test"}));
    const social = {
      data: {id: state.selected.id, likes: [{actor, at}], revision:2, blocked:[] as string[],
        comments:[{actor: other, id: "c".repeat(32), text:"**Helpful** example", at:at-120000}]},
      comment: jest.fn().mockResolvedValue(false), like: jest.fn().mockResolvedValue(true),
      remove: jest.fn().mockResolvedValue(true), block: jest.fn().mockResolvedValue(true),
      busy:false, error:null,
    };
    mockSocial.mockReturnValue(social);
    return {fixture,state,social};
  }

  it.each(["endorsing","granted"] as const)("shows the discussion instead of the old sidebar timeline on %s", status => {
    const {fixture} = discussion(status);
    setup(fixture);
    expect(screen.getByRole("tab", {name:/Comments.*1/})).toHaveAttribute("aria-selected","true");
    expect(screen.getByText("Helpful").tagName).toBe("STRONG");
    expect(screen.getByText("2m ago")).toBeVisible();
    expect(screen.queryByText("Moderate")).toBeNull();
    expect(screen.queryByRole("heading",{name:"Proposal history"})).toBeNull();
    expect(!!screen.queryByText("Expires in 3 days")).toBe(status==="endorsing");
  });

  it("uses the current wallet's like and removes its event after unlike", () => {
    const {fixture,social} = discussion();
    const view = setup(fixture);
    const like = screen.getByRole("button",{name:"Like proposal"});
    expect(like).toHaveAttribute("aria-pressed","true");
    fireEvent.click(like);
    expect(social.like).toHaveBeenCalledWith(false);
    social.data.likes = [];
    view.refreshView();
    expect(like).toHaveAttribute("aria-pressed","false");
    expect(screen.getByRole("button",{name:"Liked by 0"})).toBeDisabled();
    fireEvent.mouseDown(screen.getByRole("tab",{name:"History"}),{button:0});
    expect(screen.queryByText("Proposal liked")).toBeNull();
    expect(screen.getByText("Comment added")).toBeVisible();
    expect(screen.getByText("Personal tip sent")).toBeVisible();
    expect(screen.getByText("Approved and published")).toBeVisible();
  });

  it.each([/Comment added/,/Proposal liked/])("opens %s without inventing a CKB transaction", title => {
    const {fixture,state} = discussion();
    setup(fixture);
    fireEvent.mouseDown(screen.getByRole("tab",{name:"History"}),{button:0});
    const dialog = open(title);
    expect(dialog.getByText(state.selected.title)).toBeVisible();
    expect(dialog.getByText("Timestamp")).toBeVisible();
    expect(dialog.queryByText("Transaction ID")).toBeNull();
    expect(dialog.queryByRole("link",{name:/explorer/})).toBeNull();
    expect(dialog.getByText(title.test("Comment added") ? "Helpful" : "My test profile")).toBeVisible();
    fireEvent.click(dialog.getByText("Done"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("preserves drafts on rejection and tab changes, clears after success", async () => {
    const {fixture,social} = discussion();
    setup(fixture);
    const editor = () => screen.getByRole("textbox",{name:"Comment"});
    const submit = () => screen.getByRole("button",{name:"Send comment"});
    fireEvent.change(editor(),{target:{value:"A real draft"}});
    await act(async()=>{fireEvent.click(submit());});
    expect(social.comment).toHaveBeenCalledWith("A real draft");
    fireEvent.mouseDown(screen.getByRole("tab",{name:"History"}),{button:0});
    fireEvent.mouseDown(screen.getByRole("tab",{name:/Comments/}),{button:0});
    expect(editor()).toHaveValue("A real draft");
    social.comment.mockResolvedValue(true);
    await act(async()=>{fireEvent.click(submit());});
    expect(editor()).toHaveValue("");
  });

  it("restricts moderation to admins and requires confirmation", async () => {
    const {fixture,state,social} = discussion();
    Object.assign(state,{isAdmin:true});
    setup(fixture);
    fireEvent.click(screen.getByText("Moderate"));
    fireEvent.click(screen.getByText("Delete comment"));
    expect(social.remove).not.toHaveBeenCalled();
    const dialog=within(screen.getByRole("dialog"));
    await act(async()=>{fireEvent.click(dialog.getByText("Continue to wallet"));});
    expect(social.remove).toHaveBeenCalledWith(social.data.comments[0].id);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not expose interactions when the approval has expired", () => {
    const {fixture,state} = discussion();
    state.selected.expiresAt = state.now - 1;
    setup(fixture);
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.queryByRole("button",{name:"Like proposal"})).toBeNull();
    expect(screen.getByText("Proposal history")).toBeVisible();
  });
});
