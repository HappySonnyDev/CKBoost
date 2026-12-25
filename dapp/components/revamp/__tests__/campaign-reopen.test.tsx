import "@testing-library/jest-dom";
import {act, fireEvent, render, screen, waitFor, within} from "@testing-library/react";
import {ccc} from "@ckb-ccc/connector-react";
import {CampaignData, ProtocolData} from "ssri-ckboost/types";
import {h, rewardQaFixture} from "@/lib/revamp/__tests__/reward-qa.fixture";
import {formatCampaignDeadline, formatCampaignSchedule} from "@/lib/revamp/campaign-discovery";
import {assertCampaignCanReopen} from "@/lib/revamp/campaign-reopen-check";
import {getCreationCapabilities, readCreationAuthorization} from "@/lib/revamp/creation-authorization";
import {creationDateInput, creationUnixTime, encodeCreationDescription} from "@/lib/revamp/creation-content";
import {submitRewardQaDeadline} from "@/lib/revamp/reward-qa-deadline";
import {checkRewardQaDeadlineReceipt, readRewardQaDeadlineReceipt, saveRewardQaDeadlineReceipt} from "@/lib/revamp/reward-qa-receipt";
import {verifyReviewerCodes} from "@/lib/revamp/reviewer-access-code";
import {REVIEW_AUTH_TIMEOUT_MS} from "@/lib/revamp/review-request";
import CampaignReopen from "../campaign-reopen";
import {RevampThemeProvider} from "../theme";

let mockRuntime: unknown;
jest.mock("@ckb-ccc/connector-react", () => ({ccc: jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({getIsolatedRuntime: () => mockRuntime}));
jest.mock("@/lib/ckb/protocol-cells", () => ({fetchProtocolCell: jest.fn()}));
jest.mock("@/lib/ckb/campaign-cells", () => ({fetchCampaignByTypeId: jest.fn()}));
jest.mock("@/lib/pending-transactions", () => ({registerPendingTransaction: jest.fn()}));
jest.mock("../../../../packages/ssri-ckboost/dist", () => ({Campaign: jest.fn()}));
jest.mock("@/lib/revamp/creation-service", () => ({createCreationCampaignService: jest.fn()}));
jest.mock("@/lib/revamp/reviewer-access-code", () => ({verifyReviewerCodes: jest.fn()}));
jest.mock("@/lib/revamp/creation-authorization", () => ({
  ...jest.requireActual("@/lib/revamp/creation-authorization"), readCreationAuthorization: jest.fn(),
}));
jest.mock("@/lib/revamp/campaign-reopen-check", () => {
  const actual = jest.requireActual("@/lib/revamp/campaign-reopen-check");
  return {...actual, assertCampaignCanReopen: jest.fn(actual.assertCampaignCanReopen)};
});
jest.mock("@/lib/revamp/reward-qa-deadline", () => ({
  ...jest.requireActual("@/lib/revamp/reward-qa-deadline"), submitRewardQaDeadline: jest.fn(),
}));
jest.mock("@/lib/revamp/reward-qa-receipt", () => ({
  ...jest.requireActual("@/lib/revamp/reward-qa-receipt"), checkRewardQaDeadlineReceipt: jest.fn(),
}));

const end = 2_000_000_000;
const week = 7 * 86400;
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const button = (name: string) => screen.getByRole("button", {name});
const open = async () => fireEvent.click(await screen.findByRole("button", {name:"Extend deadline"}));
const field = () => screen.getByLabelText("New deadline");
const review = () => fireEvent.click(button("Extend & reopen"));
const guard = jest.mocked(assertCampaignCanReopen);
const authorize = jest.mocked(readCreationAuthorization);

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(checkRewardQaDeadlineReceipt).mockReset();
  jest.spyOn(Date, "now").mockReturnValue((end + 600) * 1000);
  localStorage.clear();
});
afterEach(() => {
  jest.restoreAllMocks();
  localStorage.clear();
  expect(verifyReviewerCodes).not.toHaveBeenCalled();
  expect(submitRewardQaDeadline).not.toHaveBeenCalled();
});

// Use the real deadline builder, eligibility guard, date picker, review and receipt storage.
// The fixture has no wallet transport. Its cells and pool index are local to each test.
function fixture() {
  const f = rewardQaFixture();
  mockRuntime = f.runtime;
  const {snapshot, protocolCell, actorHash: actor, campaignId: id, campaignCell: cell} = f;
  snapshot.protocolData.campaigns_approved = [id];
  protocolCell.outputData = ccc.hexFrom(ProtocolData.encode(snapshot.protocolData));
  snapshot.capabilities = getCreationCapabilities(actor, protocolCell, snapshot.protocolData, {id, cell, data:f.data});
  const index = jest.fn(async () => ({cells:[], lastCursor:"0x"}));
  Object.assign(f.client, {url:f.runtime.rpcUrl, findCellsPagedNoCache:index});
  authorize.mockResolvedValue(snapshot);
  const props = {actor, id, cell, signer:f.signer, expired:true, onRefresh:jest.fn(), onResolved:jest.fn()};
  const tree = (overrides: Partial<typeof props> = {}) => (
    <RevampThemeProvider><CampaignReopen {...props} {...overrides}/></RevampThemeProvider>
  );
  const receipt = {version:1 as const, actor, campaignTypeId:id, profileHash:f.runtime.profileHash,
    transactionHash:h(90), newEndSeconds:String(end + week)};
  return {...f, tree, index, props, receipt};
}

test("a current campaign without a saved receipt has no action or network reads", () => {
  const f = fixture();
  render(f.tree({expired:false}));
  expect(screen.queryByRole("button")).toBeNull();
  expect(authorize).not.toHaveBeenCalled();
  expect(guard).not.toHaveBeenCalled();
});

test("a failed pool check offers a fresh read and closing the form discards changes", async () => {
  const f = fixture();
  f.index.mockRejectedValueOnce(Error("Pool index unavailable"));
  const page = render(f.tree());
  expect(await screen.findByRole("alert")).toHaveTextContent("Pool index unavailable");
  expect(screen.queryByRole("button", {name:"Extend deadline"})).toBeNull();
  fireEvent.click(button("Retry check"));
  expect(f.props.onRefresh).toHaveBeenCalledTimes(1);
  page.rerender(f.tree({cell:f.campaignCell.clone()}));
  await open();
  expect(authorize).toHaveBeenCalledTimes(2);
  expect(f.index).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.change(field(), {target:{value:""}});
  expect(button("Extend & reopen")).toBeDisabled();
  fireEvent.click(button("Close dialog"));
  expect(screen.queryByRole("dialog")).toBeNull();
  await open();
  expect(field()).toHaveValue(creationDateInput(end + week, zone));
  expect(guard).toHaveBeenCalledTimes(2);
});

test("retry refreshes the displayed campaign after an invitation replaces its cell", async () => {
  const f = fixture();
  const old = f.campaignCell.clone();
  old.outPoint.txHash = h(999);
  const page = render(f.tree({cell:old}));
  fireEvent.click(await screen.findByRole("button", {name:"Retry check"}));
  expect(f.props.onRefresh).toHaveBeenCalledTimes(1);
  expect(authorize).toHaveBeenCalledTimes(1);
  page.rerender(f.tree());
  await open();
  expect(field()).toBeEnabled();
  expect(f.props.onResolved).not.toHaveBeenCalled();
});

test("a stale campaign during review can refresh without another signature", async () => {
  const f = fixture();
  render(f.tree());
  await open();
  guard.mockRejectedValueOnce(Error("The campaign or protocol changed."));
  review();
  fireEvent.click(await screen.findByRole("button", {name:"Retry check"}));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(f.props.onRefresh).toHaveBeenCalledTimes(1);
  expect(f.props.onResolved).not.toHaveBeenCalled();
});

test("a verified conclusion hides the extension and retry controls", async () => {
  const f = fixture();
  f.data.status = 5;
  f.campaignCell.outputData = ccc.hexFrom(CampaignData.encode(f.data));
  await act(async () => {render(f.tree());});
  expect(guard).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
});

test.each(["actor", "campaign", "outpoint", "data"])("blocks a mismatched %s before the pool check", async kind => {
  const f = fixture();
  const cell = f.campaignCell.clone();
  if (kind === "outpoint") cell.outPoint.txHash = h(999);
  if (kind === "data") cell.outputData = "0x";
  if (kind === "actor") f.snapshot.lockHash = h(222);
  if (kind === "campaign") f.snapshot.campaignTypeId = h(333);
  render(f.tree({cell}));
  expect(await screen.findByRole("alert")).toHaveTextContent(/changed/);
  expect(button("Retry check")).toBeEnabled();
  expect(guard).not.toHaveBeenCalled();
});

test("validates the entered local time and reviews the linked quest without signing", async () => {
  const f = fixture();
  render(f.tree());
  await open();
  fireEvent.change(field(), {target:{value:creationDateInput(end + 300, zone)}});
  review();
  expect(await screen.findByRole("alert")).toHaveTextContent(/after the current deadline/);
  expect(guard).toHaveBeenCalledTimes(1);
  const newTime = "2033-06-02T12:34";
  fireEvent.change(field(), {target:{value:newTime}});
  expect(screen.queryByRole("alert")).toBeNull();
  review();
  const dialog = await screen.findByRole("dialog", {name:"Extend campaign deadline"});
  const formatted = formatCampaignSchedule(creationUnixTime(newTime, zone) * 1000, zone);
  expect(dialog).toHaveTextContent("New end time · " + formatted);
  expect(dialog).toHaveTextContent("Quest deadlines that move with the campaign · #1");
  expect(button("Continue to wallet")).toBeEnabled();
  expect(guard).toHaveBeenCalledTimes(2);
  expect(f.signOnly).not.toHaveBeenCalled();
  fireEvent.click(button("Cancel"));
  expect(screen.queryByRole("dialog")).toBeNull();
  await waitFor(() => expect(button("Extend deadline")).toHaveFocus());
  expect(guard).toHaveBeenCalledTimes(2);
  await open();
  expect(guard).toHaveBeenCalledTimes(2);
  review();
  await screen.findByRole("dialog", {name:"Extend campaign deadline"});
  expect(guard).toHaveBeenCalledTimes(3);
});

test("campaign metadata sets the displayed zone and the wall time used for validation and review", async () => {
  const f = fixture();
  // Keep the campaign clock hours away from the test runner's local clock in both directions.
  const campaignZone = new Date(end * 1000).getTimezoneOffset() <= 0 ? "Pacific/Honolulu" : "Asia/Shanghai";
  f.data.metadata.long_description = encodeCreationDescription("Campaign overview", campaignZone);
  f.campaignCell.outputData = ccc.hexFrom(CampaignData.encode(f.data));
  render(f.tree());
  await open();
  expect(screen.getByText(formatCampaignDeadline(end * 1000, campaignZone))).toBeVisible();
  expect(field()).toHaveValue(creationDateInput(end + week, campaignZone));
  const change = (seconds: number) => fireEvent.change(field(), {
    target:{value:creationDateInput(seconds, campaignZone)},
  });
  change(end + 300);
  review();
  expect(await screen.findByRole("alert")).toHaveTextContent(/after the current deadline/);
  change(end + 3600);
  review();
  const dialog = await screen.findByRole("dialog", {name:"Extend campaign deadline"});
  expect(dialog).toHaveTextContent("New end time · " + formatCampaignSchedule((end + 3600) * 1000, campaignZone));
  expect(guard).toHaveBeenCalledTimes(2);
});

test("a long expired campaign defaults to a week from now", async () => {
  jest.mocked(Date.now).mockReturnValue((end + 2 * week) * 1000);
  const f = fixture();
  render(f.tree());
  await open();
  expect(field()).toHaveValue(creationDateInput(end + 3 * week, zone));
});

test.each(["close", "switch account", "unmount"])("%s invalidates an unfinished review", async kind => {
  const f = fixture();
  const view = render(f.tree());
  await open();
  let resolve!: () => void;
  guard.mockImplementationOnce(() => new Promise(done => {resolve = done;}));
  review();
  const current = guard.mock.calls[1][1];
  expect(current()).toBe(true);
  expect(field()).toBeDisabled();
  if (kind === "close") fireEvent.click(button("Close dialog"));
  if (kind === "switch account") view.rerender(f.tree({actor:h(777), expired:false}));
  if (kind === "unmount") view.unmount();
  expect(current()).toBe(false);
  await act(async () => {resolve();});
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
  if (kind === "close") {
    await open();
    expect(field()).toBeEnabled();
    expect(button("Extend & reopen")).toBeEnabled();
  } else expect(screen.queryByRole("button")).toBeNull();
});

test("a receipt found after a fresh review replaces the draft with a read-only check", async () => {
  const f = fixture();
  render(f.tree());
  await open();
  saveRewardQaDeadlineReceipt(f.receipt, localStorage);
  review();
  const dialog = await screen.findByRole("region", {name:"Deadline update progress"});
  expect(dialog).toHaveTextContent(f.receipt.transactionHash);
  expect(screen.queryByRole("button", {name:"Continue to wallet"})).toBeNull();
  expect(checkRewardQaDeadlineReceipt).not.toHaveBeenCalled();
});

test("two same-frame review activations share one pending pool check", async () => {
  const f = fixture();
  render(f.tree());
  await open();
  let release!: () => void;
  guard.mockImplementationOnce(() => new Promise(resolve => {release = resolve;}));
  const trigger = button("Extend & reopen");
  act(() => {trigger.click(); trigger.click();});
  expect(guard).toHaveBeenCalledTimes(2); // Initial access and one review.
  await act(async () => release());
  expect(await screen.findByRole("dialog", {name:"Extend campaign deadline"})).toBeVisible();
});

test("a timed-out receipt check leaves the original retryable and ignores a late confirmation", async () => {
  const f = fixture();
  saveRewardQaDeadlineReceipt(f.receipt, localStorage);
  const check = jest.mocked(checkRewardQaDeadlineReceipt);
  let late!: () => void;
  check.mockImplementationOnce(() => new Promise(resolve => {
    late = () => resolve({status:"confirmed", confirmations:6});
  })).mockResolvedValueOnce({status:"confirmed", confirmations:6});
  render(f.tree());
  fireEvent.click(await screen.findByRole("button", {name:"Check confirmation"}));
  const retry = within(screen.getByRole("region", {name:"Deadline update progress"})).getByRole("button", {name:"Check confirmation"});
  jest.useFakeTimers();
  try {
    fireEvent.click(retry);
    expect(retry).toBeDisabled();
    await act(async () => {jest.advanceTimersByTime(REVIEW_AUTH_TIMEOUT_MS);});
    expect(screen.getByRole("alert")).toHaveTextContent(/timed out/);
    expect(retry).toBeEnabled();
    expect(check.mock.calls[0][2]!()).toBe(false);
    await act(async () => late());
    expect(f.props.onResolved).not.toHaveBeenCalled();
    expect(readRewardQaDeadlineReceipt(f.actorHash, f.campaignId, localStorage)).toEqual(f.receipt);
    await act(async () => retry.click());
    expect(f.props.onResolved).toHaveBeenCalledTimes(1);
    expect(readRewardQaDeadlineReceipt(f.actorHash, f.campaignId, localStorage)).toBeNull();
  } finally {jest.useRealTimers();}
});

test("a late confirmation cannot clear the previous account's receipt or update the new account", async () => {
  const f = fixture();
  saveRewardQaDeadlineReceipt(f.receipt, localStorage);
  let confirm!: () => void;
  const check = jest.mocked(checkRewardQaDeadlineReceipt);
  check.mockImplementationOnce(() => new Promise(resolve => {
    confirm = () => resolve({status:"confirmed", confirmations:6});
  }));
  const view = render(f.tree({expired:false}));
  fireEvent.click(await screen.findByRole("button", {name:"Check confirmation"}));
  const dialog = screen.getByRole("region", {name:"Deadline update progress"});
  fireEvent.click(within(dialog).getByRole("button", {name:"Check confirmation"}));
  const current = check.mock.calls[0][2]!;
  expect(current()).toBe(true);
  view.rerender(f.tree({actor:h(777), expired:false}));
  expect(current()).toBe(false);
  await act(async () => {confirm();});
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
  expect(f.props.onResolved).not.toHaveBeenCalled();
  expect(readRewardQaDeadlineReceipt(f.actorHash, f.campaignId, localStorage)).toEqual(f.receipt);
});

test("a replaced campaign cell recovers the actor's receipt, keeps pending and clears only on confirmation", async () => {
  const f = fixture();
  const cell = f.campaignCell.clone();
  cell.outPoint.txHash = h(500);
  saveRewardQaDeadlineReceipt(f.receipt, localStorage);
  jest.mocked(checkRewardQaDeadlineReceipt)
    .mockResolvedValueOnce({status:"pending", confirmations:2})
    .mockResolvedValueOnce({status:"confirmed", confirmations:6});
  render(f.tree({expired:false, cell}));
  fireEvent.click(await screen.findByRole("button", {name:"Check confirmation"}));
  const dialog = screen.getByRole("region", {name:"Deadline update progress"});
  expect(dialog).toHaveTextContent(f.receipt.transactionHash);
  expect(guard).not.toHaveBeenCalled();
  const check = within(dialog).getByRole("button", {name:"Check confirmation"});
  fireEvent.click(check);
  expect(await screen.findByText(/Waiting for confirmations/)).toHaveTextContent("2/6");
  expect(readRewardQaDeadlineReceipt(f.actorHash, f.campaignId, localStorage)).toEqual(f.receipt);
  expect(f.props.onResolved).not.toHaveBeenCalled();
  fireEvent.click(check);
  await waitFor(() => expect(f.props.onResolved).toHaveBeenCalledWith(true, f.receipt.newEndSeconds));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(readRewardQaDeadlineReceipt(f.actorHash, f.campaignId, localStorage)).toBeNull();
  expect(f.rawSend).not.toHaveBeenCalled();
});
