import {act, fireEvent, render, screen, waitFor, within} from "@testing-library/react";
import {ccc} from "@ckb-ccc/connector-react";
import {ProfileTaskClaims} from "../profile-task-claims";
import {
  broadcastCompletionClaim, checkCompletionClaim, hasArchivedCompletionClaim, prepareCompletionClaim, signCompletionClaim,
  type CompletionClaimReceipt,
} from "@/lib/revamp/completion-claims";
import type {ProfileReadScope} from "@/lib/revamp/profile-model";
import {readProfileWinnerBonuses, type ProfileWinnerBonus} from "@/lib/revamp/profile-winner-bonuses";
import {pendingWinnerSignature, trackWinnerSignature} from "@/lib/revamp/profile-winner-signing";
import {claimSteps, readTaskRewards, type TaskReward} from "@/lib/revamp/profile-task-rewards";

const mockClient = {};
const lock = ccc.Script.from({codeHash: "0x" + "12".repeat(32), hashType:"type", args:"0x11"});
const mockSigner = {client: mockClient, getRecommendedAddressObj: jest.fn()};
let mockReceipt: CompletionClaimReceipt | null;

jest.mock("@ckb-ccc/connector-react", () => ({ccc: {...jest.requireActual("@ckb-ccc/core"),
  useSigner: () => mockSigner, useCcc: () => ({client: mockClient})}}));
jest.mock("@/lib/revamp/completion-claims", () => ({
  readCompletionClaimReceipt: () => mockReceipt, prepareCompletionClaim: jest.fn(), signCompletionClaim: jest.fn(),
  hasArchivedCompletionClaim: jest.fn(),
  broadcastCompletionClaim: jest.fn(), checkCompletionClaim: jest.fn(), describeCompletionClaim: () => ({address: "ckt1-test"}),
}));
jest.mock("@/lib/revamp/profile-task-rewards", () => ({
  ...jest.requireActual("@/lib/revamp/profile-task-rewards"), readTaskRewards: jest.fn(),
}));

jest.mock("@/lib/revamp/profile-winner-bonuses", () => ({readProfileWinnerBonuses: jest.fn()}));
jest.mock("../reward-workflow-claims", () => ({
  RewardWorkflowClaims: ({inlineClaim, campaignTypeId}: {inlineClaim: {onConfirmed: () => void}; campaignTypeId: string}) =>
    <button onClick={inlineClaim.onConfirmed}>Confirm native {campaignTypeId}</button>,
}));
jest.mock("../reward-workflow-qaudt", () => ({
  RewardWorkflowQaudt: ({inlineClaim, tokenKind}: {inlineClaim: {onConfirmed: () => void}; tokenKind: string}) =>
    <button onClick={inlineClaim.onConfirmed}>Confirm {tokenKind}</button>,
}));

const scope = {lockHash: lock.hash(), walletLock: lock} as ProfileReadScope;
const hash = "0x1100000000000000000000000000000000000000000000000000000000000000";
const row: TaskReward = {
  title:"Test campaign", subtitle:"Submit a transaction", campaignId:hash, hash,
  pools: (["ckb", "points", "qaudt"] as const).map((asset, index) => ({
    asset, amount: asset === "ckb" ? 10000000000n : 1n, recycler:lock.hash(), outPoint:ccc.OutPoint.from({txHash:hash, index}),
  })),
};
const prepared = {actorLockHash: lock.hash(), asset:"ckb", amountUnits:"10000000000", transactionHash:hash, transactionHex:"0xaa",
  newStorageShannons:"0", feeShannons:"100000", pools:[{outPoint:row.pools[0].outPoint}]};
const signed = {...prepared, phase:"signed", transactionHex:"0xbb"} as unknown as CompletionClaimReceipt;
const sent: CompletionClaimReceipt = {...signed, phase:"broadcast-attempted"};
const count = jest.fn(), confirmed = jest.fn();
function mount(profile = scope) { return render(<ProfileTaskClaims scope={profile} userId="test" onCount={count} onConfirmed={confirmed}/>); }
async function click(name: string | RegExp) { const button = await screen.findByRole("button", {name}); await act(async () => {fireEvent.click(button);}); }
beforeEach(() => {
  sessionStorage.clear();
  jest.resetAllMocks();
  mockReceipt = null;
  mockSigner.getRecommendedAddressObj.mockResolvedValue({script:lock});
  jest.mocked(readTaskRewards).mockResolvedValue([row]);
  jest.mocked(prepareCompletionClaim).mockResolvedValue(prepared as never);
  jest.mocked(signCompletionClaim).mockImplementation(async () => mockReceipt = signed);
  jest.mocked(broadcastCompletionClaim).mockImplementation(async () => mockReceipt = sent);
});

test("shows the empty task panel only after a successful read and never offers another claim", async () => {
  jest.mocked(readTaskRewards).mockRejectedValueOnce(Error("Indexer unavailable")).mockResolvedValueOnce([]);
  mount();
  await screen.findByRole("alert");
  expect(screen.queryByText(/caught up/)).toBeNull();
  await click("Refresh rewards");
  await screen.findByText(/caught up with your task rewards/);
  expect(count).toHaveBeenLastCalledWith(0);
  expect(screen.queryByRole("button", {name: /claim/i})).toBeNull();
  expect(signCompletionClaim).not.toHaveBeenCalled();
  expect(readProfileWinnerBonuses).not.toHaveBeenCalled();
});

const campaigns = [hash];
const prize: ProfileWinnerBonus = {id:hash, title:"Two answers", rank:1, pending:false, native:100_000_000n, points:1n,
  qaudt:0n, href:"/revamp/rewards/qa/" + hash + "/token-claims?asset=points"};
const readBonuses = jest.mocked(readProfileWinnerBonuses);
const bonuses = (...items:ProfileWinnerBonus[]) => ({bonuses:items, incomplete:false});
const otherId = "0x" + "22".repeat(32);
const otherPrize: ProfileWinnerBonus = {...prize, id:otherId, title:"Unranked campaign", rank:0, native:0n, points:0n,
  qaudt:1000n, href:"/revamp/rewards/qa/" + otherId + "/token-claims?asset=qaudt"};
const both = [hash, otherId];
const panel = {scope, userId:"test", onCount:count, onConfirmed:confirmed};
test("lists the verified winner bonuses separately and uses each pool's claim route", async () => {
  jest.mocked(readTaskRewards).mockResolvedValue([]);
  const native = {...prize,rank:3,points:0n,href:"/revamp/rewards/qa/" + hash + "/claims"};
  readBonuses.mockResolvedValue(bonuses(native, otherPrize));
  render(<ProfileTaskClaims {...panel} campaignIds={both}/>);
  const [first, second] = await screen.findAllByRole("link", {name:"Claim winner bonus"});
  expect(first).toHaveAttribute("href", native.href);
  expect(second).toHaveAttribute("href", otherPrize.href);
  expect(first).toHaveAccessibleDescription(native.title);
  expect(second).toHaveAccessibleDescription(otherPrize.title);
  expect(first).toHaveTextContent(/^Claim$/);
  expect(screen.getByText("Winner bonus · 3rd place")).toBeVisible();
  expect(screen.getByText("Winner bonus")).toBeVisible();
  expect(screen.getByText("1 tCKB")).toBeVisible();
  expect(screen.getByText("1,000 QAUDT")).toBeVisible();
  expect(screen.queryByText("0 tCKB")).toBeNull();
  expect(screen.getByRole("button", {name:"Claim all"})).toBeEnabled();
  expect(readBonuses).toHaveBeenCalledWith(mockSigner, scope, "test", both, expect.any(Function));
  expect(count).toHaveBeenLastCalledWith(2);
  expect(prepareCompletionClaim).not.toHaveBeenCalled();
});
test("lists the organizer's Mainnet amount separately without including it in a claim", async () => {
  jest.mocked(readTaskRewards).mockResolvedValue([]);
  readBonuses.mockResolvedValue(bonuses({...prize,native:0n,mainnetCkb:12500000000n}));
  render(<ProfileTaskClaims {...panel} campaignIds={campaigns}/>);
  expect(await screen.findByText("125 CKB (Mainnet)")).toBeVisible();
  expect(screen.getByRole("link",{name:/Claim points/})).toHaveAttribute("href",prize.href);
  expect(screen.getByText(/paid separately by the organizer/i)).toBeVisible();
  expect(count).toHaveBeenLastCalledWith(1);
  expect(prepareCompletionClaim).not.toHaveBeenCalled();
});
test("Claim all reviews each verified campaign separately and rechecks the next bonus", async () => {
  const refresh = jest.fn();
  jest.mocked(readTaskRewards).mockResolvedValue([]);
  const native = {...prize,points:0n,href:"/revamp/rewards/qa/"+hash+"/claims"};
  readBonuses.mockResolvedValueOnce(bonuses(native,otherPrize))
    .mockResolvedValueOnce(bonuses(otherPrize)).mockResolvedValue(bonuses());
  render(<ProfileTaskClaims {...panel} campaignIds={both} onWinnerConfirmed={refresh}/>);
  await click("Claim all");
  expect(refresh).not.toHaveBeenCalled();
  expect(screen.queryByRole("button",{name:"Confirm qaudt"})).toBeNull();
  await click("Confirm native "+hash);
  expect(refresh).toHaveBeenCalledTimes(1);
  await click("Review next bonus");
  await click("Confirm qaudt");
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(confirmed).not.toHaveBeenCalled();
  expect(await screen.findByText(/caught up/)).toBeVisible();
  expect(screen.getByText("Winner bonuses confirmed.")).toHaveFocus();
  expect(count).toHaveBeenLastCalledWith(0);
  expect(prepareCompletionClaim).not.toHaveBeenCalled();
});
test("after a winner claim the queue does not steal focus from outside Rewards", async () => {
  jest.mocked(readTaskRewards).mockResolvedValue([]);
  readBonuses.mockResolvedValueOnce(bonuses(prize,otherPrize)).mockResolvedValue(bonuses(otherPrize));
  render(<><button>Other section</button><ProfileTaskClaims {...panel} campaignIds={both}/></>);
  await click("Claim all");
  await screen.findByText("Confirm points");
  const outside = screen.getByText("Other section");
  outside.focus();
  fireEvent.click(screen.getByText("Confirm points"));
  await screen.findByText("Review next bonus");
  expect(outside).toHaveFocus();
});
test("a previous task shortcut cannot start a second review during a winner queue", async () => {
  readBonuses.mockResolvedValueOnce(bonuses(prize)).mockResolvedValue(bonuses());
  render(<ProfileTaskClaims {...panel} campaignIds={campaigns}/>);
  await click("Claim all task rewards");
  await click("Continue to wallet");
  await finishClaim([{...row,pools:row.pools.slice(1)}]);
  expect(screen.getByText("Review next claim · 1 point")).toBeEnabled();
  await click(/^Claim all$/);
  await screen.findByText("Confirm points");
  expect(screen.queryByText(/Review next claim/)).toBeNull();
  await click("Confirm points");
  await screen.findByText("Review task rewards");
  expect(screen.queryByText(/Review next claim/)).toBeNull();
  expect(prepareCompletionClaim).toHaveBeenCalledTimes(1);
  jest.mocked(hasArchivedCompletionClaim).mockReturnValue(true);
  await click("Close review");
  expect(await screen.findByText("Review next claim · 1 point")).toBeEnabled();
  expect(signCompletionClaim).toHaveBeenCalledTimes(1);
  expect(broadcastCompletionClaim).toHaveBeenCalledTimes(1);
});
test.each(["signed","saved-before-scope-change","cancelled"])("a remount waits for a winner signature before offering any actions (%s)", async outcome => {
  let release!: () => void;
  const saved = outcome !== "cancelled";
  const sign = jest.fn(async () => {
    await new Promise<void>(resolve => { release = resolve; });
    readBonuses.mockResolvedValue(bonuses({...prize,pending:saved}));
    if (outcome !== "signed") throw Error(outcome);
    return "signed";
  });
  const request = trackWinnerSignature(scope.lockHash, sign).catch(error => error.message);
  const waiting = pendingWinnerSignature(scope.lockHash);
  const duplicate = jest.fn();
  readBonuses.mockResolvedValue(bonuses(prize));
  try {
    await expect(trackWinnerSignature(scope.lockHash.toUpperCase(), duplicate)).rejects.toThrow(/already open/);
    expect(duplicate).not.toHaveBeenCalled();
    expect(pendingWinnerSignature(otherId)).toBeUndefined();
    render(<ProfileTaskClaims {...panel} campaignIds={campaigns}/>);
    await act(async () => {});
    expect(screen.getByText(/Waiting for the previous wallet request/)).toBeVisible();
    expect(readBonuses).not.toHaveBeenCalled();
    expect(readTaskRewards).not.toHaveBeenCalled();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  } finally {
    await act(async () => { release(); await request; });
  }
  await expect(waiting).resolves.toBeUndefined();
  await expect(request).resolves.toBe(outcome);
  expect(pendingWinnerSignature(scope.lockHash)).toBeUndefined();
  expect(await screen.findByRole("link",{name:saved ? "Check confirmation" : "Claim winner bonus"})).toHaveAttribute("href",prize.href);
  expect(readTaskRewards).toHaveBeenCalledTimes(1);
  expect(readBonuses).toHaveBeenCalledTimes(1);
  expect(sign).toHaveBeenCalledTimes(1);
  expect(signCompletionClaim).not.toHaveBeenCalled();
  expect(broadcastCompletionClaim).not.toHaveBeenCalled();
});
test("a late winner prompt cannot block a different wallet or replace its rewards", async () => {
  let release!: () => void;
  const request = trackWinnerSignature(scope.lockHash, () => new Promise<void>(resolve => {release = resolve;}));
  const nextLock = ccc.Script.from({...lock,args:"0x22"});
  const nextScope = {...scope,walletLock:nextLock,lockHash:nextLock.hash()};
  readBonuses.mockResolvedValue(bonuses(otherPrize));
  try {
    const view = render(<ProfileTaskClaims {...panel} campaignIds={both}/>);
    expect(screen.getByText(/Waiting for the previous wallet request/)).toBeVisible();
    view.rerender(<ProfileTaskClaims {...panel} scope={nextScope} userId="other" campaignIds={both}/>);
    expect(await screen.findByRole("link",{name:"Claim winner bonus"})).toHaveAttribute("href",otherPrize.href);
    readBonuses.mockResolvedValue(bonuses({...prize,pending:true}));
  } finally {
    await act(async () => {release(); await request;});
  }
  expect(screen.getByRole("link",{name:"Claim winner bonus"})).toHaveAttribute("href",otherPrize.href);
  expect(screen.queryByText(/Check confirmation/)).toBeNull();
  expect(readTaskRewards).toHaveBeenCalledTimes(1);
  expect(readBonuses).toHaveBeenCalledTimes(1);
});
test("a native-only share of a mixed pool retains the verified Points claim route", async () => {
  jest.mocked(readTaskRewards).mockResolvedValue([]);
  readBonuses.mockResolvedValue(bonuses({...prize,points:0n}));
  render(<ProfileTaskClaims {...panel} campaignIds={campaigns}/>);
  await click("Claim all");
  expect(await screen.findByText("Confirm points")).toBeVisible();
  expect(screen.queryByText("Confirm native "+hash)).toBeNull();
});
test("Claim all stops when the second allocation changes, without signing or preparing a task", async () => {
  readBonuses.mockResolvedValueOnce(bonuses(prize,otherPrize))
    .mockResolvedValue(bonuses({...otherPrize,qaudt:999n}));
  render(<ProfileTaskClaims {...panel} campaignIds={both}/>);
  await screen.findByText("Winner bonus · 1st place");
  await click(/^Claim all$/);
  await click("Confirm points");
  expect(await screen.findByRole("alert")).toHaveTextContent("Your rewards changed");
  expect(screen.queryByText("Review next bonus")).toBeNull();
  expect(prepareCompletionClaim).not.toHaveBeenCalled();
  await click("Close review");
  expect(screen.queryByRole("region",{name:"Claim all rewards"})).toBeNull();
});
test("a profile switch clears the winner queue and a pending winner is never batched", async () => {
  readBonuses.mockResolvedValueOnce(bonuses(prize,otherPrize)).mockResolvedValue(bonuses({...otherPrize,pending:true}));
  const view = render(<ProfileTaskClaims {...panel} campaignIds={both}/>);
  await screen.findByText("Winner bonus · 1st place");
  await click(/^Claim all$/);
  await screen.findByText("Confirm points");
  view.rerender(<ProfileTaskClaims {...panel} scope={{...scope,lockHash:ccc.hexFrom(otherId)}} campaignIds={both}/>);
  expect(screen.queryByText("Confirm points")).toBeNull();
  await screen.findByRole("link",{name:"Check confirmation"});
  expect(screen.queryByRole("button",{name:"Claim all"})).toBeNull();
});
test("a mixed queue hands off to the original task selection only after a separate review", async () => {
  readBonuses.mockResolvedValueOnce(bonuses(prize)).mockResolvedValue(bonuses());
  render(<ProfileTaskClaims {...panel} campaignIds={campaigns}/>);
  await screen.findByText("Winner bonus · 1st place");
  await click(/^Claim all$/);
  await click("Confirm points");
  await screen.findByText("Review task rewards");
  expect(prepareCompletionClaim).not.toHaveBeenCalled();
  await click("Review task rewards");
  expect(prepareCompletionClaim).toHaveBeenCalledWith(mockSigner,"ckb",expect.any(Function),[row.pools[0].outPoint]);
  expect(signCompletionClaim).not.toHaveBeenCalled();
});
test("a partial read keeps verified links, retries only bonuses and leaves task batches separate", async () => {
  readBonuses.mockResolvedValueOnce({bonuses:[prize], incomplete:true}).mockResolvedValueOnce(bonuses(prize,otherPrize));
  render(<ProfileTaskClaims {...panel} campaignIds={both}/>);
  expect(await screen.findByRole("alert")).toHaveTextContent("Some winner bonuses could not be verified");
  expect(screen.queryByRole("button",{name:"Claim all"})).toBeNull();
  expect(screen.getByRole("link", {name:"Claim winner bonus"})).toHaveAttribute("href", prize.href);
  expect(count).toHaveBeenLastCalledWith(2);
  await click("Refresh winner bonuses");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getAllByRole("link",{name:"Claim winner bonus"})).toHaveLength(2);
  expect(count).toHaveBeenLastCalledWith(3);
  expect(readTaskRewards).toHaveBeenCalledTimes(1);
  await click("Claim all task rewards");
  expect(prepareCompletionClaim).toHaveBeenCalledWith(mockSigner,"ckb",expect.any(Function),[row.pools[0].outPoint]);
  expect(screen.queryByRole("link",{name:"Claim winner bonus"})).toBeNull();
});
test("a campaign discovery error cannot produce an empty state and retries discovery first", async () => {
  const retryCampaigns = jest.fn();
  jest.mocked(readTaskRewards).mockResolvedValue([]);
  const view = render(<ProfileTaskClaims {...panel} retryCampaigns={retryCampaigns}/>);
  await click("Refresh winner bonuses");
  expect(retryCampaigns).toHaveBeenCalledTimes(1);
  expect(readBonuses).not.toHaveBeenCalled();
  expect(screen.queryByText(/caught up/)).toBeNull();
  view.rerender(<ProfileTaskClaims {...panel} loadingCampaigns/>);
  expect(screen.getByRole("status")).toHaveTextContent("Checking your rewards");
  readBonuses.mockRejectedValueOnce(Error("timeout")).mockResolvedValueOnce(bonuses());
  view.rerender(<ProfileTaskClaims {...panel} campaignIds={both}/>);
  await screen.findByRole("alert");
  expect(screen.queryByText(/caught up/)).toBeNull();
  await click("Refresh winner bonuses");
  expect(screen.getByText(/caught up with your task rewards and winner bonuses/)).toBeVisible();
});
test("a pending winner receipt remains recoverable alongside a task receipt without exposing another claim", async () => {
  mockReceipt = sent;
  readBonuses.mockResolvedValue(bonuses({...prize,rank:null,points:0n,native:0n,pending:true},otherPrize));
  render(<ProfileTaskClaims {...panel} campaignIds={both}/>);
  expect(await screen.findByRole("link",{name:"Check winner confirmation"})).toHaveAttribute("href",prize.href);
  expect(screen.getByText("Pending confirmation")).toBeVisible();
  expect(screen.queryByRole("link",{name:"Claim winner bonus"})).toBeNull();
  expect(count).toHaveBeenLastCalledWith(0);
  await finishClaim([]);
  expect(screen.getByRole("link",{name:"Check confirmation"})).toHaveAttribute("href",prize.href);
  expect(screen.getByRole("link",{name:"Claim winner bonus"})).toHaveAttribute("href",otherPrize.href);
  expect(count).toHaveBeenLastCalledWith(1);
  expect(signCompletionClaim).not.toHaveBeenCalled();
});
test("a late wallet or campaign read cannot replace the current profile's bonuses", async () => {
  jest.mocked(readTaskRewards).mockResolvedValue([]);
  let release!: () => void;
  readBonuses.mockImplementationOnce(() => new Promise(resolve => {
    release = () => resolve(bonuses(prize));
  })).mockResolvedValueOnce(bonuses(otherPrize));
  const view = render(<ProfileTaskClaims {...panel} campaignIds={both}/>);
  const stillCurrent = readBonuses.mock.calls[0][4];
  const nextLock = ccc.Script.from({...lock,args:"0x22"});
  const nextScope = {...scope,walletLock:nextLock,lockHash:nextLock.hash()};
  view.rerender(<ProfileTaskClaims {...panel} scope={nextScope} userId="other" campaignIds={both}/>);
  expect(await screen.findByRole("link",{name:"Claim winner bonus"})).toHaveAttribute("href",otherPrize.href);
  expect(stillCurrent()).toBe(false);
  await act(async () => release());
  expect(screen.queryByText(prize.title)).toBeNull();
  expect(screen.getByRole("link",{name:"Claim winner bonus"})).toHaveAttribute("href",otherPrize.href);
  view.rerender(<ProfileTaskClaims {...panel} scope={nextScope} userId="other" campaignIds={[]}/>);
  expect(screen.queryByText(otherPrize.title)).toBeNull();
  expect(count).toHaveBeenLastCalledWith(0);
  expect(readBonuses).toHaveBeenCalledTimes(2);
});
test.each([1, 2])("a mixed winner in place %i can open their personal claim even without task rewards", async rank => {
  jest.mocked(readTaskRewards).mockResolvedValue([]);
  readBonuses.mockResolvedValue(bonuses({...prize, rank, points:rank === 1 ? 1n : 0n}));
  render(<ProfileTaskClaims scope={scope} campaignIds={campaigns} userId="test" onCount={count} onConfirmed={confirmed}/>);
  expect(await screen.findByRole("link", {name:"Claim winner bonus"}))
    .toHaveAttribute("href", "/revamp/rewards/qa/" + hash + "/token-claims?asset=points");
  expect(screen.getByText(rank === 1 ? "Winner bonus · 1st place" : "Winner bonus · 2nd place")).toBeVisible();
  expect(screen.getByText("1 tCKB")).toBeVisible();
  expect(screen.queryAllByText("1 point")).toHaveLength(rank === 1 ? 1 : 0);
  expect(screen.queryByText(/caught up/)).toBeNull();
  expect(count).toHaveBeenLastCalledWith(1);
  expect(prepareCompletionClaim).not.toHaveBeenCalled();
});
test("the winner and task share column headers, but task claims never include the separate winner pool", async () => {
  readBonuses.mockResolvedValue(bonuses(prize));
  render(<ProfileTaskClaims scope={scope} campaignIds={campaigns} userId="test" onCount={count} onConfirmed={confirmed}/>);
  await screen.findByText("Winner bonus · 1st place");
  const table = within(screen.getByRole("table", {name:"Available rewards"}));
  const [header, winner, task] = table.getAllByRole("row");
  expect(within(header).getAllByRole("columnheader")).toHaveLength(3);
  expect(within(winner).getByRole("link", {name:"Claim winner bonus"})).toBeVisible();
  expect(within(task).getByRole("button", {name:/Claim rewards for Test campaign/})).toBeEnabled();
  expect(count).toHaveBeenLastCalledWith(2);
  await click("Claim all task rewards");
  const review = await screen.findByRole("group", {name:"Review reward claim"});
  expect(review).toHaveTextContent("100 tCKB");
  expect(review).toHaveTextContent("Remaining after this one · 1 point, 1 QAUDT");
  expect(screen.queryByRole("link", {name:"Claim winner bonus"})).toBeNull();
  expect(signCompletionClaim).not.toHaveBeenCalled();
});

test("cancel returns to its source, and double activation cannot skip review or the next confirmation", async () => {
  mount();
  const source = /Claim rewards for Test campaign/;
  await click(source);
  expect(screen.getByText("Review claim · 100 tCKB")).toHaveFocus();
  await click("Cancel");
  expect(await screen.findByRole("button", {name:source})).toHaveFocus();
  await click("Claim all");
  const twice = async (label: string) => {
    const button = screen.getByRole("button", {name:label});
    await act(async () => {button.focus(); button.click(); button.click();});
  };
  await twice("Continue to wallet");
  expect(signCompletionClaim).toHaveBeenCalledTimes(1);
  expect(broadcastCompletionClaim).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", {name:"Check confirmation"})).toHaveFocus();
  jest.mocked(checkCompletionClaim).mockResolvedValueOnce({status:"pending", confirmations:5});
  await twice("Check confirmation");
  expect(checkCompletionClaim).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", {name:"Check confirmation"})).toHaveFocus();
  expect(screen.queryByText(/Review next claim/)).toBeNull();
  await finishClaim([{...row,pools:row.pools.slice(1)}]);
  expect(screen.getByRole("button", {name:/Review next claim · 1 point/})).toHaveFocus();
  expect(signCompletionClaim).toHaveBeenCalledTimes(1);
});

test("a late preview never steals focus from another control", async () => {
  let complete!: () => void;
  jest.mocked(prepareCompletionClaim).mockImplementationOnce(() => new Promise(resolve => {
    complete = () => resolve(prepared as never);
  }));
  mount();
  await click("Claim all");
  const link = screen.getByRole("link", {name:"Test campaign"});
  link.focus();
  await act(async () => {complete();});
  await screen.findByText("Review claim · 100 tCKB");
  expect(link).toHaveFocus();
});

test("claim all excludes the separate winner payout and pending winner claims are check-only", async () => {
  readBonuses.mockResolvedValue(bonuses({...prize,pending:true}));
  render(<ProfileTaskClaims scope={scope} campaignIds={campaigns} userId="test" onCount={count} onConfirmed={confirmed}/>);
  expect(await screen.findByRole("link", {name:"Check confirmation"})).toHaveAttribute("href", "/revamp/rewards/qa/" + hash + "/token-claims?asset=points");
  expect(screen.queryByText("Claim winner bonus")).toBeNull();
  expect(count).toHaveBeenLastCalledWith(1);
  await click("Claim all task rewards");
  await screen.findByText("Review claim · 100 tCKB");
  expect(prepareCompletionClaim).toHaveBeenCalledWith(mockSigner,"ckb",expect.any(Function),[row.pools[0].outPoint]);
  expect(signCompletionClaim).not.toHaveBeenCalled();
});

test("restores both receipts without enabling a new winner or task claim", async () => {
  mockReceipt = sent;
  readBonuses.mockResolvedValue(bonuses({...prize,pending:true}));
  render(<ProfileTaskClaims scope={scope} campaignIds={campaigns} userId="test" onCount={count} onConfirmed={confirmed}/>);
  const winner = {name:"Check winner confirmation"};
  expect(await screen.findByRole("link",winner)).toHaveAttribute("href", "/revamp/rewards/qa/" + hash + "/token-claims?asset=points");
  expect(screen.getByRole("button",{name:"Check confirmation"})).toBeEnabled();
  expect(screen.queryByText("Claim winner bonus")).toBeNull();
  expect(count).toHaveBeenLastCalledWith(0);
  jest.mocked(checkCompletionClaim).mockResolvedValueOnce({status:"pending", confirmations:5});
  await click("Check confirmation");
  await screen.findByText(/5\/6/);
  expect(screen.getByRole("link",winner)).toBeVisible();
  expect(prepareCompletionClaim).not.toHaveBeenCalled();
  expect(signCompletionClaim).not.toHaveBeenCalled();
  expect(broadcastCompletionClaim).not.toHaveBeenCalled();
});
test("a fresh winner claim still waits for the pending task receipt", async () => {
  mockReceipt = sent;
  readBonuses.mockResolvedValue(bonuses(prize));
  render(<ProfileTaskClaims scope={scope} campaignIds={campaigns} userId="test" onCount={count} onConfirmed={confirmed}/>);
  await screen.findByText("Winner bonus · 1st place");
  expect(screen.queryByRole("link",{name:/Claim winner bonus|Check winner confirmation/})).toBeNull();
  expect(count).toHaveBeenLastCalledWith(0);
  await finishClaim([]);
  expect(await screen.findByRole("link",{name:"Claim winner bonus"})).toBeVisible();
  expect(count).toHaveBeenLastCalledWith(1);
});
test("groups one row by source, shows actual Testnet units and a separate organizer note", async () => {
  mount();
  expect(await screen.findByRole("link", {name:"Test campaign"})).toHaveAttribute("href", "/revamp/campaign/" + hash);
  for (const text of ["100 tCKB", "1 point", "1 QAUDT"]) expect(screen.getByText(text)).toBeInTheDocument();
  expect(count).toHaveBeenLastCalledWith(1);
  await click("About claimable rewards");
  expect(screen.getByRole("tooltip")).toHaveTextContent("Mainnet CKB bonuses separately");
  const info = screen.getByRole("button", {name: "About claimable rewards"});
  fireEvent.keyDown(info, {key:"Escape"});
  expect(info).toHaveAttribute("aria-expanded", "false");
  expect(screen.getByRole("tooltip")).toHaveAttribute("data-open", "false");
  expect(prepareCompletionClaim).not.toHaveBeenCalled();
});
test("claim all freezes pools and stops for explicit review and six confirmations before offering the next asset", async () => {
  mount();
  await click("Claim all");
  expect(await screen.findByText("Review claim · 100 tCKB")).toBeInTheDocument();
  expect(screen.getByText(/0.001 tCKB/)).toBeInTheDocument();
  expect(prepareCompletionClaim).toHaveBeenCalledWith(mockSigner,"ckb",expect.any(Function),[row.pools[0].outPoint]);
  expect(signCompletionClaim).not.toHaveBeenCalled();
  await click("Continue to wallet");
  await screen.findByText(/Claim submitted/);
  expect(signCompletionClaim).toHaveBeenCalledTimes(1);
  expect(broadcastCompletionClaim).toHaveBeenCalledTimes(1);
  expect(screen.queryByText("Continue to wallet")).toBeNull();
  jest.mocked(checkCompletionClaim).mockResolvedValueOnce({status:"pending", confirmations:5});
  await click("Check confirmation");
  await screen.findByText(/5\/6/);
  expect(confirmed).not.toHaveBeenCalled();
  jest.mocked(checkCompletionClaim).mockImplementationOnce(async () => {
    mockReceipt = null;
    return {status:"confirmed",confirmations:6};
  });
  jest.mocked(readTaskRewards).mockResolvedValue([{...row,pools:row.pools.slice(1)}]);
  await click("Check confirmation");
  await screen.findByText(/Review next claim · 1 point/);
  expect(confirmed).toHaveBeenCalledWith(sent);
  expect(screen.queryByText("100 tCKB")).toBeNull();
  expect(prepareCompletionClaim).toHaveBeenCalledTimes(1);
  expect(signCompletionClaim).toHaveBeenCalledTimes(1);
});
async function reopenAfterSigning() {
  const app = mount();
  await click("Claim all");
  await click("Continue to wallet");
  await screen.findByText(/Claim submitted/);
  app.unmount();
  mount();
  expect(await screen.findByRole("button", {name:"Check confirmation"})).toBeEnabled();
  expect(screen.queryByRole("button", {name:"Continue to wallet"})).toBeNull();
}
async function finishClaim(rows: TaskReward[]) {
  jest.mocked(readTaskRewards).mockResolvedValue(rows);
  jest.mocked(checkCompletionClaim).mockImplementationOnce(async () => {
    mockReceipt = null;
    return {status:"confirmed", confirmations:6};
  });
  await click("Check confirmation");
  await screen.findByText(/Claim confirmed/);
}
test("reopening restores only the originally chosen pools after six confirmations and waits for review", async () => {
  await reopenAfterSigning();
  jest.mocked(checkCompletionClaim).mockResolvedValueOnce({status:"pending", confirmations:5});
  await click("Check confirmation");
  expect(screen.queryByText(/Review next claim/)).toBeNull();
  const extra = {...row.pools[1], outPoint:ccc.OutPoint.from({txHash:hash, index:9})};
  await finishClaim([{...row,pools:[extra, ...row.pools.slice(1)]}]);
  expect(prepareCompletionClaim).toHaveBeenCalledTimes(1);
  jest.mocked(prepareCompletionClaim).mockResolvedValueOnce({...prepared, asset:"points", amountUnits:"1",
    pools:[{outPoint:row.pools[1].outPoint}]} as never);
  await click("Review next claim · 1 point");
  expect(sessionStorage.length).toBe(1);
  expect(prepareCompletionClaim).toHaveBeenLastCalledWith(mockSigner,"points",expect.any(Function),[row.pools[1].outPoint]);
  expect(await screen.findByText("Review claim · 1 point")).toBeInTheDocument();
  expect(signCompletionClaim).toHaveBeenCalledTimes(1);
  expect(broadcastCompletionClaim).toHaveBeenCalledTimes(1);
});
test("a confirmed receipt can restore the next review after leaving Rewards a second time", async () => {
  const app = mount();
  await click("Claim all");
  await click("Continue to wallet");
  await finishClaim([{...row,pools:row.pools.slice(1)}]);
  app.unmount();
  const withoutProof = mount();
  await screen.findByText("Claim all");
  expect(screen.queryByText(/Review next claim/)).toBeNull();
  expect(hasArchivedCompletionClaim).toHaveBeenCalledWith(scope.lockHash,hash);
  withoutProof.unmount();
  jest.mocked(hasArchivedCompletionClaim).mockReturnValue(true);
  mount();
  await screen.findByText("Review next claim · 1 point");
  expect(signCompletionClaim).toHaveBeenCalledTimes(1);
  expect(broadcastCompletionClaim).toHaveBeenCalledTimes(1);
  expect(confirmed).toHaveBeenCalledTimes(1);
});
test("a repeated prepared pool cannot replace a different selected pool of equal value", async () => {
  const second = {...row.pools[0], outPoint:ccc.OutPoint.from({txHash:hash,index:7})};
  jest.mocked(readTaskRewards).mockResolvedValue([{...row,pools:[row.pools[0],second]}]);
  jest.mocked(prepareCompletionClaim).mockResolvedValue({...prepared,amountUnits:"20000000000",
    pools:[...prepared.pools,...prepared.pools]} as never);
  mount();
  await click("Claim all");
  expect(await screen.findByRole("alert")).toHaveTextContent(/selected rewards changed/);
  expect(screen.queryByText("Continue to wallet")).toBeNull();
  expect(signCompletionClaim).not.toHaveBeenCalled();
});
test("refresh after an archived claim read failure restores only the next reward", async () => {
  mount();
  await click("Claim all");
  await click("Continue to wallet");
  jest.mocked(hasArchivedCompletionClaim).mockReturnValue(true);
  jest.mocked(readTaskRewards).mockRejectedValueOnce(Error("Indexer unavailable"))
    .mockResolvedValue([{...row,pools:row.pools.slice(1)}]);
  jest.mocked(checkCompletionClaim).mockImplementationOnce(async () => {
    mockReceipt = null;
    return {status:"confirmed",confirmations:6};
  });
  await click("Check confirmation");
  await screen.findByRole("alert");
  expect(screen.queryByText("Check confirmation")).toBeNull();
  await click("Refresh rewards");
  await screen.findByText("Review next claim · 1 point");
  expect(confirmed).toHaveBeenCalledTimes(1);
  expect(signCompletionClaim).toHaveBeenCalledTimes(1);
});
const nextToken = "Review next claim · 2 QAUDT";
async function afterPointsClaim() {
  const points = row.pools[1];
  const token = {...row.pools[2],amount:2n};
  const first = {...prepared,asset:"points",amountUnits:"1",pools:[{outPoint:points.outPoint}]};
  const second = {...prepared,asset:"qaudt",amountUnits:"2",pools:[{outPoint:token.outPoint}],transactionHash:lock.hash()};
  jest.mocked(readTaskRewards).mockResolvedValue([{...row,pools:[points,token]}]);
  jest.mocked(prepareCompletionClaim).mockResolvedValueOnce(first as never).mockResolvedValue(second as never);
  jest.mocked(signCompletionClaim).mockImplementation(async (_wallet,preview) =>
    mockReceipt = {...preview,schema:signed.schema,transactionHex:signed.transactionHex,phase:"signed"});
  jest.mocked(broadcastCompletionClaim).mockImplementation(async () =>
    mockReceipt = {...mockReceipt!,phase:"broadcast-attempted"});
  const app = mount();
  await click(/Claim rewards for Test campaign/);
  await click("Continue to wallet");
  await finishClaim([{...row,pools:[token]}]);
  await screen.findByText(nextToken);
  jest.mocked(hasArchivedCompletionClaim).mockImplementation((actor, tx) => actor === scope.lockHash && tx === hash);
  return {app,token};
}
test("two successive claims update the count and wait for six confirmations per asset", async () => {
  const {app} = await afterPointsClaim();
  expect(count).toHaveBeenLastCalledWith(1);
  await click(nextToken);
  await click("Continue to wallet");
  await screen.findByText(/Claim submitted/);
  expect(count).toHaveBeenLastCalledWith(0);
  jest.mocked(checkCompletionClaim).mockResolvedValueOnce({status:"confirmed",confirmations:5});
  await click("Check confirmation");
  await screen.findByText(/5\/6/);
  expect(confirmed).toHaveBeenCalledTimes(1);
  await finishClaim([]);
  expect(confirmed).toHaveBeenCalledTimes(2);
  expect(count).toHaveBeenLastCalledWith(0);
  app.unmount();
  mount();
  await screen.findByText(/caught up with your task rewards/);
  expect(screen.queryByRole("button")).toBeNull();
  expect(signCompletionClaim).toHaveBeenCalledTimes(2);
  expect(broadcastCompletionClaim).toHaveBeenCalledTimes(2);
});
test.each(["preview","cancel","prepare error","wallet rejection"])("the archived points claim survives a second review ending in %s", async mode => {
  const {app,token} = await afterPointsClaim();
  if (mode === "prepare error") jest.mocked(prepareCompletionClaim).mockRejectedValueOnce(Error("Read failed"));
  await click(nextToken);
  if (mode !== "prepare error") await screen.findByText("Review claim · 2 QAUDT");
  if (mode === "cancel") await click("Cancel");
  if (mode === "wallet rejection") {
    jest.mocked(signCompletionClaim).mockRejectedValueOnce(Error("Wallet rejected"));
    await click("Continue to wallet");
  }
  if (mode === "wallet rejection" || mode === "prepare error") {
    await screen.findByRole("alert");
    await click("Refresh rewards");
  }
  if (mode !== "preview") await screen.findByText(nextToken);
  app.unmount();
  mount();
  await screen.findByText(nextToken);
  expect(hasArchivedCompletionClaim).toHaveBeenCalledWith(scope.lockHash,hash);
  expect(prepareCompletionClaim).toHaveBeenCalledTimes(2);
  expect(prepareCompletionClaim).toHaveBeenLastCalledWith(mockSigner,"qaudt",expect.any(Function),[token.outPoint]);
  expect(screen.queryByText("Continue to wallet")).toBeNull();
  expect(signCompletionClaim).toHaveBeenCalledTimes(mode === "wallet rejection" ? 2 : 1);
  expect(broadcastCompletionClaim).toHaveBeenCalledTimes(1);
});
test("the final matching signature retires the shortcut and restores only its pending receipt", async () => {
  const {app} = await afterPointsClaim();
  await click(nextToken);
  expect(sessionStorage.length).toBe(1);
  await click("Continue to wallet");
  await screen.findByText(/Claim submitted/);
  expect(sessionStorage.length).toBe(0);
  app.unmount();
  mount();
  await screen.findByText("Claim transaction · 2 QAUDT");
  expect(screen.queryByText(/Review next claim|Continue to wallet|Submit saved signature/)).toBeNull();
  await finishClaim([]);
  expect(screen.queryByText(/Review next claim|Continue to wallet|Submit saved signature/)).toBeNull();
  expect(signCompletionClaim).toHaveBeenCalledTimes(2);
  expect(broadcastCompletionClaim).toHaveBeenCalledTimes(2);
  expect(confirmed).toHaveBeenCalledTimes(2);
});
test("returning after review still requires the same account, protocol, archived transaction and live pool", async () => {
  const {app,token} = await afterPointsClaim();
  await click(nextToken);
  app.unmount();
  for (const profile of [{...scope,lockHash:hash}, {...scope,protocolHash:hash}]) {
    const changed = mount(profile as ProfileReadScope);
    await screen.findByText("Claim all");
    expect(screen.queryByText(nextToken)).toBeNull();
    changed.unmount();
  }
  jest.mocked(hasArchivedCompletionClaim).mockReturnValueOnce(false);
  const missing = mount();
  await screen.findByText("Claim all");
  expect(screen.queryByText(nextToken)).toBeNull();
  missing.unmount();
  jest.mocked(readTaskRewards).mockResolvedValue([{...row,pools:[{...token,amount:3n}]}]);
  mount();
  await screen.findByText("3 QAUDT");
  expect(screen.queryByText(/Review next claim/)).toBeNull();
  expect(signCompletionClaim).toHaveBeenCalledTimes(1);
  expect(broadcastCompletionClaim).toHaveBeenCalledTimes(1);
});
test("returning while the wallet is still open waits for its saved signature before offering actions", async () => {
  let release!: () => void;
  jest.mocked(signCompletionClaim).mockImplementationOnce(async () => {
    await new Promise<void>(resolve => { release = resolve; });
    mockReceipt = signed;
    throw Error("Scope changed");
  });
  const app = mount();
  await click("Claim all");
  await click("Continue to wallet");
  app.unmount();
  mount();
  expect(readTaskRewards).toHaveBeenCalledTimes(1);
  await act(async () => release());
  await screen.findByText("Submit saved signature");
  expect(screen.queryByText("Continue to wallet")).toBeNull();
  expect(signCompletionClaim).toHaveBeenCalledTimes(1);
  expect(broadcastCompletionClaim).not.toHaveBeenCalled();
  await click("Submit saved signature");
  await finishClaim([{...row,pools:row.pools.slice(1)}]);
  await screen.findByText("Review next claim · 1 point");
});
test("saving a receipt then losing focus during signing keeps the plan without auto-submission", async () => {
  jest.mocked(signCompletionClaim).mockImplementationOnce(async () => {
    mockReceipt = signed;
    throw Error("Scope changed");
  });
  const app = mount();
  await click("Claim all");
  await click("Continue to wallet");
  app.unmount();
  mount();
  await screen.findByText("Submit saved signature");
  expect(broadcastCompletionClaim).not.toHaveBeenCalled();
  await click("Submit saved signature");
  await finishClaim([{...row,pools:row.pools.slice(1)}]);
  await screen.findByText("Review next claim · 1 point");
  expect(signCompletionClaim).toHaveBeenCalledTimes(1);
  expect(broadcastCompletionClaim).toHaveBeenCalledTimes(1);
});
test("another signed receipt never inherits the in-memory plan", async () => {
  jest.mocked(signCompletionClaim).mockImplementationOnce(async () => {
    mockReceipt = {...sent, transactionHash:lock.hash()};
    throw Error("A different claim was signed");
  });
  mount();
  await click("Claim all");
  await click("Continue to wallet");
  await finishClaim([{...row,pools:row.pools.slice(1)}]);
  expect(screen.queryByText(/Review next claim/)).toBeNull();
  expect(broadcastCompletionClaim).not.toHaveBeenCalled();
});
test.each([
  {amount:2n}, {recycler:hash as ccc.Hex}, {outPoint:ccc.OutPoint.from({txHash:hash,index:7})},
])("changed pool %p requires a new selection after remount", async change => {
  await reopenAfterSigning();
  await finishClaim([{...row,pools:[{...row.pools[1], ...change}, row.pools[2]]}]);
  expect(screen.getByText(/Select a remaining reward/)).toBeInTheDocument();
  expect(screen.queryByText(/Review next claim/)).toBeNull();
  expect(prepareCompletionClaim).toHaveBeenCalledTimes(1);
});
test.each(["missing", "corrupt", "unrelated"])("a %s selection never prevents confirmation or chooses a new pool", async mode => {
  await reopenAfterSigning();
  const key = sessionStorage.key(0)!;
  if (mode === "missing") sessionStorage.clear();
  if (mode === "corrupt") sessionStorage.setItem(key, "{");
  if (mode === "unrelated") sessionStorage.setItem(key, JSON.stringify({...JSON.parse(sessionStorage.getItem(key)!),hash:"0x00"}));
  await finishClaim([{...row,pools:row.pools.slice(1)}]);
  expect(confirmed).toHaveBeenCalledWith(sent);
  expect(screen.queryByText(/Review next claim/)).toBeNull();
  expect(screen.getByRole("button", {name:/Claim rewards for Test campaign/})).toBeEnabled();
  expect(signCompletionClaim).toHaveBeenCalledTimes(1);
  expect(broadcastCompletionClaim).toHaveBeenCalledTimes(1);
});
test("Claim selects only its source while Claim all includes both sources", async () => {
  const secondHash = "0x2200000000000000000000000000000000000000000000000000000000000000";
  const otherPool = {...row.pools[0], outPoint: ccc.OutPoint.from({txHash: secondHash, index: 0})};
  const other: TaskReward = {...row, title: "Another campaign", hash: secondHash, pools: [otherPool]};
  jest.mocked(readTaskRewards).mockResolvedValue([other, row]);
  mount();
  expect(await screen.findAllByText("Claim")).toHaveLength(2);
  await click("Claim rewards for Test campaign · Submit a transaction");
  expect(prepareCompletionClaim).toHaveBeenLastCalledWith(mockSigner, "ckb", expect.any(Function), [row.pools[0].outPoint]);
  await click("Cancel");
  expect(screen.getByRole("button", {name: /Claim rewards for Another campaign/})).toBeEnabled();
  jest.mocked(prepareCompletionClaim).mockResolvedValue({...prepared, amountUnits: "20000000000",
    pools: [{outPoint: otherPool.outPoint}, ...prepared.pools]} as never);
  await click("Claim all");
  expect(prepareCompletionClaim).toHaveBeenLastCalledWith(mockSigner, "ckb", expect.any(Function), [otherPool.outPoint, row.pools[0].outPoint]);
  expect(await screen.findByText("Review claim · 200 tCKB")).toBeInTheDocument();
  await click("Cancel");
  expect(signCompletionClaim).not.toHaveBeenCalled();
  expect(broadcastCompletionClaim).not.toHaveBeenCalled();
});
test("keeps actions visibly locked across a wallet switch until the old request finishes", async () => {
  const app = mount();
  let release!: () => void;
  jest.mocked(prepareCompletionClaim).mockImplementationOnce(() => new Promise(resolve => {
    release = () => resolve(prepared as never);
  }));
  await click("Claim all");
  const progress = await screen.findByRole("region", {name:"Claim task rewards progress"});
  expect(progress).toHaveTextContent("Preparing your transaction…");
  const nextLock = ccc.Script.from({codeHash:lock.codeHash, hashType:"type", args:"0x22"});
  const nextScope = {...scope, walletLock:nextLock, lockHash:nextLock.hash()};
  mockSigner.getRecommendedAddressObj.mockResolvedValue({script:nextLock});
  app.rerender(<ProfileTaskClaims {...panel} scope={nextScope} userId="other"/>);
  expect(await screen.findByRole("button", {name:"Claim all"})).toBeDisabled();
  expect(screen.getByText(/Waiting for the previous wallet request/)).toBeVisible();
  expect(progress).not.toBeInTheDocument();
  await act(async () => release());
  expect(await screen.findByRole("button", {name:"Claim all"})).toBeEnabled();
  expect(screen.queryByText("Continue to wallet")).toBeNull();
  expect(signCompletionClaim).not.toHaveBeenCalled();
});

test("a wallet switch before signing closes the stale review", async () => {
  mount();
  await click(/Claim rewards for Test campaign/);
  await screen.findByText(/Review claim/);
  mockSigner.getRecommendedAddressObj.mockResolvedValue({script:ccc.Script.from({...lock,args:"0x22"})});
  await click("Continue to wallet");
  expect(await screen.findByRole("alert")).toHaveTextContent("wallet changed");
  expect(screen.queryByText("Continue to wallet")).toBeNull();
  expect(signCompletionClaim).not.toHaveBeenCalled();
});
test("stale pool selection cannot reach signing", async () => {
  jest.mocked(prepareCompletionClaim).mockResolvedValue({...prepared,pools:[{outPoint:row.pools[1].outPoint}]} as never);
  mount();
  await click("Claim all");
  expect(await screen.findByRole("alert")).toHaveTextContent("selected rewards changed");
  expect(signCompletionClaim).not.toHaveBeenCalled();
});
test("a broadcast timeout restores a check-only receipt across remounts", async () => {
  jest.mocked(broadcastCompletionClaim).mockImplementationOnce(async () => { mockReceipt = sent; throw Error("RPC timeout"); });
  const app = mount();
  await click("Claim all");
  await click("Continue to wallet");
  expect(await screen.findByRole("alert")).toHaveTextContent("RPC timeout");
  expect(screen.queryByText("Submit saved signature")).toBeNull();
  app.unmount();
  mount();
  await screen.findByText("Check confirmation");
  expect(screen.queryByText("Continue to wallet")).toBeNull();
  expect(broadcastCompletionClaim).toHaveBeenCalledTimes(1);
});
test("restoring a saved signature requires an explicit submit and never signs twice", async () => {
  mockReceipt = signed;
  mount();
  await click("Submit saved signature");
  await waitFor(() => expect(broadcastCompletionClaim).toHaveBeenCalledTimes(1));
  expect(prepareCompletionClaim).not.toHaveBeenCalled();
  expect(signCompletionClaim).not.toHaveBeenCalled();
});
test("claim batches stay within one asset and lock and never include a pool twice", () => {
  const pools = Array.from({length:17}, (_,index) => ({...row.pools[0], outPoint:ccc.OutPoint.from({txHash:hash,index})}));
  const other = {...pools[0],recycler:"0x11" as const,outPoint:ccc.OutPoint.from({txHash:hash,index:17})};
  expect(claimSteps([{...row,pools:[...pools,other]}]).map(s=>s.pools.length)).toEqual([16,1,1]);
  expect(() => claimSteps([row,row])).toThrow(/rewards changed/);
});
