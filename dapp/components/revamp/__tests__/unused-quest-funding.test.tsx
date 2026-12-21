import "@testing-library/jest-dom";
import {act, fireEvent, render, screen, waitFor, within} from "@testing-library/react";
import {ccc} from "@ckb-ccc/connector-react";
import {readOriginalQuestFunding} from "@/lib/revamp/completion-funding";
import {UnusedQuestFunding} from "../unused-quest-funding";
import {CampaignPointsSummary} from "../campaign-points-summary";

jest.mock("@ckb-ccc/connector-react", () => ({ccc: jest.requireActual("@ckb-ccc/core").ccc}));
jest.mock("@/lib/revamp/completion-funding", () => ({readOriginalQuestFunding: jest.fn()}));
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({getIsolatedRuntime: jest.fn()}));

const read = jest.mocked(readOriginalQuestFunding);
const id = ("0x" + "12".repeat(32)) as ccc.Hex;
const cell = ccc.Cell.from({outPoint: {txHash: id, index: 0},
  cellOutput: {lock: {codeHash: id, hashType: "type", args: "0x"}}, outputData: "0x"});
const signer = {client: {addressPrefix: "ckt"}} as ccc.Signer;
const props = {signer, id, actor: "owner", cell};
const access = {isApproved: true, roles: {owner: true}, canEditCampaign: true, status: "completed"};
const snapshot = {campaignTypeId: id, lockHash: props.actor, campaignCell: cell, capabilities: access};
type Loaded = Awaited<ReturnType<typeof readOriginalQuestFunding>>;
function balance(overrides: object = {}) {
  return {snapshot, actor: {hash: () => props.actor}, native: false, udt: true,
    tokenBalance: 200n, nativeBalance: 0n, tokenCapacity: 0n, ...overrides} as unknown as Loaded;
}

beforeEach(() => read.mockReset());

it("separates configured rewards, original tokens and their storage without promising a refund", async () => {
  read.mockResolvedValue(balance({tokenCapacity: 30800000000n}));
  render(<>
    <CampaignPointsSummary amount="1" assets={[{kind:"udt", key:"token", amount:"100", label:"QAUDT"}]}/>
    <UnusedQuestFunding {...props}/>
  </>);
  expect(screen.getByText("100 QAUDT")).toBeVisible();
  expect(screen.getByText("Reward per participant")).toBeVisible();
  const panel = within(screen.getByRole("region", {name: "Unused quest funding"}));
  expect(await panel.findByText("200 QAUDT")).toBeVisible();
  expect(panel.getByText("QAUDT cell storage · 308 tCKB")).toBeVisible();
  expect(panel.queryByText("308 tCKB")).toBeNull();
  expect(panel.getByText(/Quest funds stay locked during review/)).toBeVisible();
  expect(panel.getByText(/This quest balance can’t be withdrawn after conclusion/)).toBeVisible();
  expect(panel.getByText(/Pending submissions may still need funding/)).toBeVisible();
  expect(panel.getByText(/Earned rewards and winner bonuses are held separately/)).toBeVisible();
  expect(panel.queryByRole("button")).toBeNull();
  expect(read).toHaveBeenCalledWith(signer, id, expect.any(Function));
});

it("distinguishes leftover plain capacity from native rewards in a token-only campaign", async () => {
  read.mockResolvedValue(balance({tokenBalance: 0n, nativeBalance: 15400000000n}));
  render(<UnusedQuestFunding {...props}/>);
  expect(await screen.findByText("0 QAUDT")).toBeVisible();
  expect(screen.getByText("Remaining storage capacity · 154 tCKB")).toBeVisible();
  expect(screen.queryByText("154 tCKB")).toBeNull();
});

it("formats mixed assets without rounding or counting storage twice", async () => {
  read.mockResolvedValue(balance({native:true, nativeBalance:180000000001n, tokenBalance:9007199254740993n}));
  render(<UnusedQuestFunding {...props}/>);
  expect(await screen.findByText("1,800.00000001 tCKB")).toBeVisible();
  expect(screen.getByText("9,007,199,254,740,993 QAUDT")).toBeVisible();
  expect(screen.queryByText(/storage capacity/)).toBeNull();
});

it("never substitutes zero for a failed read and supports a fresh read", async () => {
  read.mockRejectedValueOnce(Error("offline")).mockResolvedValueOnce(balance({native:true, udt:false}));
  render(<UnusedQuestFunding {...props}/>);
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(screen.queryByText(/QAUDT|tCKB/)).toBeNull();
  fireEvent.click(screen.getByRole("button", {name:"Retry"}));
  expect(await screen.findByText("0 tCKB")).toBeVisible();
  expect(screen.queryByText(/QAUDT/)).toBeNull();
});

it.each([
  {lockHash: "other"}, {campaignTypeId: "other"}, {campaignCell: undefined},
  {capabilities: {...access, roles: {owner: false}}},
  {capabilities: {...access, isApproved: false}},
  {capabilities: {...access, status: "active"}},
])("hides amounts when authorization or campaign changes (%#)", async change => {
  read.mockResolvedValue(balance({snapshot: {...snapshot, ...change}}));
  render(<UnusedQuestFunding {...props}/>);
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(screen.queryByText("200 QAUDT")).toBeNull();
});

it("clears a stale balance immediately and discards late results after a wallet switch", async () => {
  let finish!: (value: Loaded) => void;
  read.mockResolvedValueOnce(balance({tokenCapacity: 30800000000n})).mockReturnValueOnce(new Promise(resolve => {finish = resolve;}))
    .mockResolvedValueOnce(balance({actor: {hash: () => "other"}}));
  const {rerender} = render(<UnusedQuestFunding {...props}/>);
  expect(await screen.findByText("200 QAUDT")).toBeVisible();
  expect(screen.getByText(/308 tCKB/)).toBeVisible();
  rerender(<UnusedQuestFunding {...props} signer={{...signer} as ccc.Signer}/>);
  expect(screen.queryByText("200 QAUDT")).toBeNull();
  expect(screen.queryByText(/308 tCKB/)).toBeNull();
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  rerender(<UnusedQuestFunding {...props} actor="other"/>);
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(read.mock.calls[1][2]?.()).toBe(false);
  await act(async () => finish(balance()));
  expect(screen.queryByText("200 QAUDT")).toBeNull();
});

it("shows one fixed pool beside points without repeating per-participant rewards", () => {
  render(<CampaignPointsSummary amount="100"
    pool={{points_amount:0,ckb_amount:200000000000n,udt_assets:[],nft_assets:[]}}
    assets={[{kind:"ckb",key:"ckb",amount:"20",label:"CKB"}]}/>);
  expect(screen.getByText("100")).toBeVisible();
  expect(screen.getByText("Fixed reward pool")).toBeVisible();
  expect(screen.getByText("2,000 CKB")).toBeVisible();
  expect(screen.queryByText("20 CKB")).toBeNull();
});
