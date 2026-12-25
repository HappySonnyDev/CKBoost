import "@testing-library/jest-dom";
import {act, fireEvent, render, screen, waitFor, within} from "@testing-library/react";
import {REWARD_QA_PROTOCOL} from "@/lib/revamp/reward-qa-scope";
import {readRecoveryHistory} from "@/lib/revamp/reward-pool-history";
import {readManagedPools} from "@/lib/revamp/reward-pool-reader";
import {checkRecovery, listRecoveries, prepareRecovery, resumeRecovery, submitRecovery} from "@/lib/revamp/reward-pool-action";
import type {ManagedPool, PoolReceipt, PoolScope, RecoveryPreview} from "@/lib/revamp/reward-pool-model";
import {RewardPoolManagement} from "../reward-pool-management";

jest.mock("../theme", () => ({useRevampTheme: () => ({portalContainer: null})}));
jest.mock("@/lib/revamp/reward-qa-scope", () => ({REWARD_QA_PROTOCOL: "independent-qa"}));
jest.mock("@/lib/revamp/reward-pool-history", () => ({readRecoveryHistory: jest.fn()}));
jest.mock("@/lib/revamp/reward-pool-reader", () => ({readManagedPools: jest.fn()}));
jest.mock("@/lib/revamp/reward-pool-action", () => ({
  listRecoveries: jest.fn(), prepareRecovery: jest.fn(), submitRecovery: jest.fn(),
  checkRecovery: jest.fn(), resumeRecovery: jest.fn(),
}));
const read = jest.mocked(readManagedPools), prepare = jest.mocked(prepareRecovery);
const submit = jest.mocked(submitRecovery), check = jest.mocked(checkRecovery), list = jest.mocked(listRecoveries);
const signer = {client: {addressPrefix: "ckt"}} as PoolScope["signer"];
const wallet = {signer, actor: "recycler", protocolHash: REWARD_QA_PROTOCOL};
const CKB = 100_000_000n;
const fee = 100_000n;
const pool = (overrides: Partial<ManagedPool> = {}): ManagedPool => ({
  id: "0xaaa:0", asset: "ckb", campaignId: "a", campaignTitle: "Open community",
  questId: 1, questTitle: "First task", concluded: true,
  remaining: 0n, storage: 480n * CKB, total: 2, claimed: 2, cell: {} as ManagedPool["cell"],
  members: [
    {lockHash: "a1", name: "Ada", amount: 200n * CKB, claimed: true},
    {lockHash: "a2", name: "Yun", amount: 200n * CKB, claimed: true},
  ],
  ...overrides,
});
const paid = pool();
const other = pool({id: "0xbbb:1", asset: "qaudt", campaignId: "b", campaignTitle: "Second event"});
const locked = pool({id: "0xddd:1", concluded: false, campaignId: "unpublished"});
const partial = pool({
  id: "0xccc:1", claimed: 1, remaining: 200n * CKB,
  members: [paid.members[0], {...paid.members[1], claimed: false}],
});
const receipt = (status: PoolReceipt["status"]): PoolReceipt => ({
  txHash: "0xabc", actor: wallet.actor, mode: "recover",
  pools: [paid], fee, tokenStorage: 0n, returnedCkb: paid.storage - fee, status, createdAt: 123,
});
const original = process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
beforeEach(() => {
  process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA = "1";
  jest.resetAllMocks();
  jest.mocked(readRecoveryHistory).mockResolvedValue([]);
  read.mockResolvedValue([paid, other, locked, partial]);
  list.mockReturnValue([]);
  prepare.mockImplementation(async (_scope, selected, mode): Promise<RecoveryPreview> => ({
    mode, address: "ckt1receivingwallet", fee, tokenStorage: 0n,
    returnedCkb: selected.reduce((amount, p) => amount + p.storage + p.remaining, 0n) - fee,
    pools: selected.map(p => ({...p, members: p.members.map(({lockHash, amount, claimed}) => ({lockHash, amount, claimed}))})),
  }));
  submit.mockResolvedValue(receipt("pending"));
  check.mockResolvedValue(receipt("confirmed"));
});
afterEach(() => {
  if (original === undefined) delete process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
  else process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA = original;
});
async function openProfile() {
  render(<RewardPoolManagement {...wallet}>My claims</RewardPoolManagement>);
  expect(screen.getByText("My claims")).toBeVisible();
  fireEvent.click(await screen.findByRole("button", {name: "Reward pools"}));
  return within(await screen.findByRole("table", {name: "Reward pools"}));
}

it("leaves shared, Mainnet, and non-QA pages unchanged without looking up receipts", () => {
  const view = render(<RewardPoolManagement {...wallet} protocolHash="shared">My claims</RewardPoolManagement>);
  const mainnet = {client: {addressPrefix: "ckb"}} as PoolScope["signer"];
  view.rerender(<RewardPoolManagement {...wallet} signer={mainnet}>My claims</RewardPoolManagement>);
  process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA = "0";
  view.rerender(<RewardPoolManagement {...wallet}>My claims</RewardPoolManagement>);
  expect(screen.getByText("My claims")).toBeVisible();
  expect(screen.queryByText("Reward pools")).toBeNull();
  expect(read).not.toHaveBeenCalled();
  expect(list).not.toHaveBeenCalled();
});

it("hides recycler controls without matching pools or receipts and discards late wallet reads", async () => {
  let finish!: (pools: ManagedPool[]) => void;
  read.mockReturnValueOnce(new Promise(resolve => {finish = resolve;})).mockResolvedValue([]);
  const view = render(<RewardPoolManagement {...wallet}>My claims</RewardPoolManagement>);
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  view.rerender(<RewardPoolManagement {...wallet} actor="different">My claims</RewardPoolManagement>);
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  await act(async () => finish([paid]));
  expect(screen.queryByText("Reward pools")).toBeNull();
  expect(screen.getByText("My claims")).toBeVisible();
});

it("lists wallet pools across campaigns and batches only completed, fully claimed pools", async () => {
  const table = await openProfile();
  expect(table.getByText("Second event")).toBeVisible();
  expect(table.getAllByRole("button", {name: "Recover CKB"})).toHaveLength(2);
  expect(table.getByText("After conclusion")).toBeVisible();
  expect(table.getByText("1/2 claimed")).toBeVisible();
  fireEvent.click(screen.getByRole("button", {name: "Recover all CKB"}));
  const dialog = within(await screen.findByRole("dialog", {name: "Recover CKB from 2 pools?"}));
  expect(prepare).toHaveBeenCalledWith(expect.objectContaining({actor: "recycler"}), [paid, other], "all", expect.any(Function));
  expect(dialog.getByText("959.999 CKB")).toBeVisible();
  expect(dialog.getByTitle("ckt1receivingwallet")).toBeVisible();
  expect(dialog.getAllByText("480 CKB")).toHaveLength(2);
  fireEvent.click(dialog.getByRole("button", {name: "Close dialog"}));
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", {name: "My rewards"}));
  expect(screen.getByText("My claims")).toBeVisible();
});

it("keeps funding separate and shows no action on a closed campaign until its conclusion is verified", async () => {
  render(<RewardPoolManagement {...wallet} campaignId="unpublished">
    <section>Unused quest funding</section>
  </RewardPoolManagement>);
  const card = within(await screen.findByRole("region", {name: "Reward management"}));
  expect(card.getByText("Unused quest funding")).toBeVisible();
  expect(card.getByText(/after the campaign is concluded/)).toBeVisible();
  expect(card.getByTitle(locked.id)).toBeVisible();
  expect(card.queryByRole("button")).toBeNull();
  expect(card.queryByRole("columnheader", {name: "Action"})).toBeNull();
  expect(card.queryByTitle(paid.id)).toBeNull();
});

it("warns exactly who loses access when recycling a single unclaimed pool", async () => {
  render(<RewardPoolManagement {...wallet} campaignId="a" standalone/>);
  const card = within(await screen.findByRole("complementary", {name: "Campaign details"}));
  expect(card.queryByText("Recover all CKB")).toBeNull();
  expect(card.queryByTitle(other.id)).toBeNull();
  fireEvent.click(card.getByRole("button", {name: "Force recycle"}));
  const dialog = within(await screen.findByRole("dialog", {name: "Force recycle this pool?"}));
  expect(prepare).toHaveBeenCalledWith(expect.objectContaining({campaignId: "a"}), [partial], "force", expect.any(Function));
  expect(dialog.getByRole("alert")).toHaveTextContent("1 contributor will permanently lose");
  const people = dialog.getAllByRole("listitem");
  expect(people[0]).toHaveTextContent("Yun");
  expect(people[0]).toHaveTextContent("Unclaimed");
  expect(people[1]).toHaveTextContent("Ada");
  expect(people[1]).toHaveTextContent("Claimed");
  expect(dialog.getByText("679.999 CKB")).toBeVisible();
  expect(submit).not.toHaveBeenCalled();
});

it("only signs after review and records confirmed recovery separately from pending", async () => {
  read.mockResolvedValue([paid]);
  const table = await openProfile();
  fireEvent.click(table.getByRole("button", {name: "Recover CKB"}));
  const next = await screen.findByRole("button", {name: "Continue in wallet"});
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(next);
  const status = await screen.findByRole("button", {name: "Check confirmation"});
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("region", {name: "Recover CKB progress"})).toBeVisible();
  expect(table.getByRole("button", {name: "Recover CKB"})).toBeDisabled();
  expect(screen.queryByText("Capacity recovered")).toBeNull();
  list.mockReturnValue([receipt("confirmed")]);
  read.mockResolvedValue([]);
  fireEvent.click(status);
  expect(await screen.findByText("Capacity recovered")).toBeVisible();
  expect(await screen.findByText("No reward pools available to recover.")).toBeVisible();
  expect(screen.getByRole("link", {name: "View on explorer"})).toHaveAttribute("href", "https://pudge.explorer.nervos.org/transaction/0xabc");
  expect(submit).toHaveBeenCalledTimes(1);
});

it("on reload, signed drafts wait for an explicit submit and never request another signature", async () => {
  list.mockReturnValue([receipt("signed")]);
  jest.mocked(resumeRecovery).mockResolvedValue(receipt("pending"));
  await openProfile();
  expect(resumeRecovery).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", {name: "Submit saved transaction"}));
  await waitFor(() => expect(resumeRecovery).toHaveBeenCalledTimes(1));
  expect(screen.queryByText("Submit saved transaction")).toBeNull();
  expect(prepare).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
});

it("requires a refresh after a stale preview and never requests a signature", async () => {
  prepare.mockRejectedValueOnce(Error("The pool changed."));
  read.mockResolvedValue([paid]);
  const table = await openProfile();
  fireEvent.click(table.getByRole("button", {name: "Recover CKB"}));
  expect(await screen.findByRole("alert")).toHaveTextContent("The pool changed.");
  expect(table.getByRole("button", {name: "Recover CKB"})).toBeDisabled();
  read.mockResolvedValue([other]);
  fireEvent.click(screen.getByRole("button", {name: "Refresh reward pools"}));
  expect(await screen.findByText("Second event")).toBeVisible();
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(submit).not.toHaveBeenCalled();
});

it("retries a transport timeout once before review, never a submission", async () => {
  const interrupted = new DOMException("signal is aborted without reason", "AbortError");
  prepare.mockRejectedValueOnce(interrupted);
  await openProfile();
  fireEvent.click(screen.getByRole("button", {name: "Recover all CKB"}));
  const next = await screen.findByRole("button", {name: "Continue in wallet"});
  expect(prepare).toHaveBeenCalledTimes(2);
  expect(prepare.mock.calls[0][3]()).toBe(false);
  expect(submit).not.toHaveBeenCalled();
  submit.mockRejectedValueOnce(interrupted);
  fireEvent.click(next);
  expect(await screen.findByRole("alert")).toHaveTextContent("Check the recovery status");
  expect(submit).toHaveBeenCalledTimes(1);
  expect(resumeRecovery).not.toHaveBeenCalled();
});

it("stops a failed preview after two reads with a useful message and no wallet request", async () => {
  prepare.mockRejectedValue(new TypeError("Failed to fetch"));
  await openProfile();
  fireEvent.click(screen.getByRole("button", {name: "Recover all CKB"}));
  expect(await screen.findByRole("alert")).toHaveTextContent("No signature was requested");
  expect(screen.getByRole("button", {name: "Refresh reward pools"})).toBeEnabled();
  expect(prepare).toHaveBeenCalledTimes(2);
  expect(submit).not.toHaveBeenCalled();
});

it("limits batch selection to the first 16 verified pools and requires an explicit confirmation", async () => {
  const pools = Array.from({length: 17}, (_, i) => pool({id: "0xeee:" + i}));
  read.mockResolvedValue([partial, ...pools, locked]);
  await openProfile();
  expect(screen.queryByText("Recover all CKB")).toBeNull();
  fireEvent.click(screen.getByRole("button", {name: "Recover first 16 pools"}));
  expect(await screen.findByRole("dialog", {name: "Recover CKB from 16 pools?"})).toBeVisible();
  expect(prepare.mock.calls[0][1]).toEqual(pools.slice(0, 16));
  expect(submit).not.toHaveBeenCalled();
});

it("distinguishes returned tokens, storage reservation, and net CKB in a force recycle review", async () => {
  const points = {...partial, asset: "points" as const, remaining: 300n, storage: 560n * CKB,
    members: partial.members.map(member => ({...member, amount: 300n}))};
  read.mockResolvedValue([points]);
  prepare.mockResolvedValueOnce({mode: "force", pools: [points], address: "ckt1wallet", fee,
    tokenStorage: 140n * CKB, returnedCkb: 420n * CKB - fee});
  const table = await openProfile();
  expect(screen.queryByText("Recover all CKB")).toBeNull();
  fireEvent.click(table.getByRole("button", {name: "Force recycle"}));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByText("419.999 CKB")).toBeVisible();
  expect(dialog.getByText("−140 CKB")).toBeVisible();
  expect(dialog.getByText("Unclaimed rewards").parentElement).toHaveTextContent("300 Points");
  expect(dialog.getByText("Network fee 0.001 CKB included")).toBeVisible();
});

it("keeps a saved receipt after an ambiguous response and only checks status", async () => {
  read.mockResolvedValue([paid]);
  const table = await openProfile();
  fireEvent.click(table.getByRole("button", {name: "Recover CKB"}));
  const next = await screen.findByRole("button", {name: "Continue in wallet"});
  submit.mockRejectedValueOnce(Error("Connection lost"));
  list.mockReturnValue([receipt("pending")]);
  fireEvent.click(next);
  expect(await screen.findByRole("alert")).toHaveTextContent("Connection lost");
  expect(screen.queryByRole("button", {name: "Submit saved transaction"})).toBeNull();
  expect(table.getByRole("button", {name: "Recover CKB"})).toBeDisabled();
  check.mockResolvedValueOnce(receipt("rejected"));
  fireEvent.click(screen.getByRole("button", {name: "Check confirmation"}));
  expect(await screen.findByText("Recovery failed")).toBeVisible();
  expect(screen.queryByText("Capacity recovered")).toBeNull();
  expect(screen.getByRole("button", {name: "Refresh reward pools"})).toBeVisible();
  expect(submit).toHaveBeenCalledTimes(1);
  expect(resumeRecovery).not.toHaveBeenCalled();
});

it("does not keep another wallet's confirmation dialog open", async () => {
  const view = render(<RewardPoolManagement {...wallet} campaignId="a"/>);
  fireEvent.click(await screen.findByRole("button", {name: "Force recycle"}));
  expect(await screen.findByRole("dialog")).toBeVisible();
  read.mockResolvedValue([]);
  view.rerender(<RewardPoolManagement {...wallet} actor="different" campaignId="a"/>);
  expect(screen.queryByRole("dialog")).toBeNull();
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole("button", {name: "Force recycle"})).toBeNull();
  expect(submit).not.toHaveBeenCalled();
});

it("finds recovered pools in a different browser and excludes another wallet's history", async () => {
  read.mockResolvedValue([]);
  jest.mocked(readRecoveryHistory).mockResolvedValue([receipt("confirmed"),
    {...receipt("confirmed"),actor:"another",txHash:"0xdef"}]);
  render(<RewardPoolManagement {...wallet}>My claims</RewardPoolManagement>);
  fireEvent.click(await screen.findByRole("button", {name: "Reward pools"}));
  expect(await screen.findByText("Capacity recovered")).toBeVisible();
  expect(screen.getAllByRole("link",{name:"View on explorer"})).toHaveLength(1);
  expect(screen.queryByRole("button",{name:"Recover all CKB"})).toBeNull();
});

it("keeps live actions available while retrying history and merges records by transaction hash", async () => {
  list.mockReturnValue([receipt("confirmed")]);
  jest.mocked(readRecoveryHistory).mockRejectedValueOnce(Error("offline")).mockResolvedValue([receipt("confirmed")]);
  await openProfile();
  expect(screen.getByRole("button",{name:"Recover all CKB"})).toBeEnabled();
  fireEvent.click(await screen.findByRole("button",{name:"Retry history"}));
  await waitFor(()=>expect(readRecoveryHistory).toHaveBeenCalledTimes(2));
  expect(screen.getAllByText("Capacity recovered")).toHaveLength(1);
  expect(submit).not.toHaveBeenCalled();
});
