import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { UnusedQuestFunding } from "../unused-quest-funding";
import OriginalQuestRefund from "../original-quest-refund";
import type { RefundRequest } from "@/lib/revamp/reward-reclaim-action";
import {
  isOriginalRefundEnabled,
  readOriginalRefund,
  prepareOriginalRefund,
  submitOriginalRefund,
  checkOriginalRefund,
  type OriginalInfo,
  type OriginalPreview,
  type OriginalReceipt,
} from "@/lib/revamp/original-funding-action";

jest.mock("../theme", () => ({ useRevampTheme: () => ({ portalContainer: null }) }));
jest.mock("../reward-reclaim", () => function WinnerPool() { return <div>Separate winner pool</div>; });
jest.mock("@/lib/revamp/original-funding-action", () => ({
  isOriginalRefundEnabled: jest.fn(), readOriginalRefund: jest.fn(), prepareOriginalRefund: jest.fn(),
  submitOriginalRefund: jest.fn(), checkOriginalRefund: jest.fn(),
}));
const enabled = jest.mocked(isOriginalRefundEnabled), read = jest.mocked(readOriginalRefund);
const prepare = jest.mocked(prepareOriginalRefund), submit = jest.mocked(submitOriginalRefund);
const check = jest.mocked(checkOriginalRefund);
const owner = "0x" + "1".repeat(64), id = "0x" + "2".repeat(64);
const request = { id, actor: owner, cell: {}, signer: {client:{addressPrefix:"ckt"}} } as RefundRequest;
const info: OriginalInfo = { address:"ckt1qaowner9x4k", units:200n, capacity:30800000000n, receipt:null, confirmed:false };
const preview = {
  schema:"ckboost-original-refund-prepared/v1", actorLockHash:owner, campaignTypeId:id,
  address:info.address, units:"200", capacity:"30800000000", feeShannons:"100000",
  transactionHash:"0x" + "a".repeat(64),
} as OriginalPreview;
const receipt = { ...preview, schema:"ckboost-original-refund-receipt/v1", phase:"broadcast-attempted" } satisfies OriginalReceipt;
const prior = process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
beforeEach(() => {
  jest.resetAllMocks();
  process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA = "1";
  enabled.mockImplementation((campaign, actor) => actor === owner && campaign === id);
  read.mockResolvedValue(info);
  prepare.mockResolvedValue(preview);
  submit.mockResolvedValue(receipt);
  check.mockResolvedValue({status:"confirmed", confirmations:6});
});
afterEach(() => {
  if (prior === undefined) delete process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
  else process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA = prior;
});
const card = (scope = request) => <OriginalQuestRefund {...scope}>Read only</OriginalQuestRefund>;
const findButton = (name:string) => screen.findByRole("button", {name});
async function open() {
  fireEvent.click(await findButton("Reclaim unused funds"));
  await findButton("Continue in wallet");
  return within(screen.getByRole("dialog",{name:"Reclaim unused funds"}));
}

it.each(["non-QA", "mainnet", "other campaign", "wrong owner", "legacy"])(
  "preserves the read-only card for %s", (scenario) => {
    if (scenario === "non-QA") process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA = "0";
    if (scenario === "legacy") enabled.mockReturnValue(false);
    const scope = {...request};
    if (scenario === "other campaign") scope.id = "other";
    if (scenario === "wrong owner") scope.actor = "other";
    if (scenario === "mainnet") scope.signer = {client:{addressPrefix:"ckb"}} as RefundRequest["signer"];
    render(card(scope));
    expect(screen.getByText("Read only")).toBeInTheDocument();
    expect(read).not.toHaveBeenCalled();
    expect(screen.queryByRole("button")).toBeNull();
  }
);

it("uses the audited original card alongside the independent winner pool only when original rewards exist", async () => {
  const view = render(<UnusedQuestFunding {...request} original={false}/>);
  await screen.findByText("Separate winner pool");
  expect(read).not.toHaveBeenCalled();
  view.rerender(<UnusedQuestFunding {...request}/>);
  await screen.findByText("200 QAUDT");
  expect(screen.getByText("Separate winner pool")).toBeInTheDocument();
  expect(screen.getByRole("region", {name:"Unused quest funding"})).not.toHaveTextContent("Separate winner pool");
});

it("shows the reviewed return, storage and separate fee and allows dismissal without signing", async () => {
  render(card());
  const dialog = await open();
  expect(dialog.getByText("200 QAUDT (Testnet)")).toBeInTheDocument();
  expect(dialog.getByText("308 tCKB stays in token storage.")).toBeInTheDocument();
  expect(dialog.getByText("Network fee 0.001 tCKB")).toBeInTheDocument();
  expect(dialog.getByTitle(info.address)).toHaveTextContent("ckt1…9x4k");
  fireEvent.click(dialog.getByRole("button",{name:"Close dialog"}));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("button", {name:"Reclaim unused funds"})).toHaveFocus();
  expect(submit).not.toHaveBeenCalled();
  expect(prepare).toHaveBeenCalledWith(request, expect.any(Function));
});

it("returns focus to the original refund trigger after a delayed review and Escape", async () => {
  let finish!: (value:OriginalPreview)=>void;
  prepare.mockReturnValueOnce(new Promise(resolve=>{finish=resolve;}));
  render(card());
  const trigger = await findButton("Reclaim unused funds");
  fireEvent.click(trigger);
  expect(trigger).toBeDisabled();
  await act(async()=>finish(preview));
  fireEvent.keyDown(await findButton("Continue in wallet"), {key:"Escape"});
  expect(trigger).toHaveFocus();
  expect(submit).not.toHaveBeenCalled();
});

it("returns only leftover capacity when no token remains", async () => {
  read.mockResolvedValue({...info, units:0n, capacity:15400000000n});
  prepare.mockResolvedValue({...preview, units:"0", capacity:"15400000000"});
  render(card());
  await screen.findByText("154 tCKB");
  const dialog = await open();
  expect(dialog.getByText("154 tCKB storage")).toBeInTheDocument();
  expect(dialog.queryByText(/QAUDT|token storage/)).toBeNull();
});

it("distinguishes a zero balance from a confirmed refund", async () => {
  read.mockResolvedValue({...info, units:0n, capacity:0n});
  render(card());
  await screen.findByText("No unused funding is available.");
  expect(screen.queryByText(/reclaimed|successfully returned/)).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
});

it.each([{address:"other"}, {campaignTypeId:"other"}, {units:"201"}, {capacity:"100000000"}])(
  "refuses a stale preview and requires a fresh read for %o", async (change) => {
    prepare.mockResolvedValueOnce({...preview, ...change});
    render(card());
    fireEvent.click(await findButton("Reclaim unused funds"));
    expect(await screen.findByRole("alert")).toHaveTextContent("changed");
    expect(read).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(submit).not.toHaveBeenCalled();
  }
);

it("handles an interrupted signature by rereading the saved receipt and never submitting it again", async () => {
  submit.mockRejectedValueOnce(Error("Lost acknowledgement"));
  read.mockResolvedValueOnce(info).mockResolvedValue({...info, receipt:{...receipt,phase:"signed"}});
  render(card());
  const dialog = await open();
  fireEvent.click(dialog.getByRole("button",{name:"Continue in wallet"}));
  await findButton("Check confirmation");
  expect(read).toHaveBeenCalledTimes(2);
  expect(screen.getByRole("alert")).toHaveTextContent("Lost acknowledgement");
  expect(screen.getByText(receipt.transactionHash)).toBeInTheDocument();
  expect(screen.queryByRole("button",{name:"Reclaim unused funds"})).toBeNull();
  expect(check).not.toHaveBeenCalled();
  expect(submit).toHaveBeenCalledTimes(1);
});

it("never repeats a wallet request, checks a recovered transaction, then shows the toast only after six confirmations", async () => {
  check.mockResolvedValueOnce({status:"pending", confirmations:4});
  render(card());
  const dialog = await open();
  fireEvent.click(dialog.getByRole("button",{name:"Continue in wallet"}));
  await screen.findByText(receipt.transactionHash);
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Close"}));
  expect(await findButton("Check confirmation")).toHaveFocus();
  fireEvent.click(await findButton("Check confirmation"));
  await screen.findByText(/4\/6/);
  expect(screen.queryByText("0 QAUDT")).toBeNull();
  fireEvent.click(await findButton("Check confirmation"));
  await screen.findByText("0 QAUDT");
  expect(screen.getByText("All unused funding was reclaimed.")).toHaveFocus();
  expect(screen.getByRole("status")).toHaveTextContent("200 QAUDT successfully returned to the funding wallet");
  expect(screen.queryByRole("button")).toBeNull();
  expect(submit).toHaveBeenCalledTimes(1);
  expect(check).toHaveBeenCalledTimes(2);
});

it("returns focus to the completed refund when confirming inside the dialog", async () => {
  render(card());
  const dialog = await open();
  fireEvent.click(dialog.getByRole("button",{name:"Continue in wallet"}));
  fireEvent.click(await screen.findByRole("button",{name:"Check confirmation"}));
  expect(await screen.findByText("All unused funding was reclaimed.")).toHaveFocus();
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("keeps the user's new focus during an inline confirmation check", async () => {
  let finish!: (value:Awaited<ReturnType<typeof checkOriginalRefund>>)=>void;
  read.mockResolvedValue({...info,receipt});
  check.mockReturnValueOnce(new Promise(resolve=>{finish=resolve;}));
  render(<>{card()}<button>Overview</button></>);
  fireEvent.click(await findButton("Check confirmation"));
  const overview=screen.getByRole("button",{name:"Overview"});
  overview.focus();
  await act(async()=>finish({status:"confirmed",confirmations:6}));
  expect(await screen.findByText("All unused funding was reclaimed.")).toBeVisible();
  expect(overview).toHaveFocus();
});

it("shows a restored confirmed refund without replaying the success toast", async () => {
  read.mockResolvedValue({...info, receipt, confirmed:true});
  render(card());
  await screen.findByText("0 QAUDT");
  expect(screen.getByText("All unused funding was reclaimed.")).toBeVisible();
  expect(screen.getByText("All unused funding was reclaimed.")).not.toHaveFocus();
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
  expect(submit).not.toHaveBeenCalled();
});

it("preserves the transaction if confirmation fails, with no second signature", async () => {
  read.mockResolvedValue({...info, receipt});
  check.mockRejectedValueOnce(Error("Offline"));
  render(card());
  fireEvent.click(await findButton("Check confirmation"));
  expect(await screen.findByRole("alert")).toHaveTextContent("Offline");
  expect(screen.getByText(receipt.transactionHash)).toBeInTheDocument();
  expect(screen.queryByRole("button",{name:"Reclaim unused funds"})).toBeNull();
  expect(submit).not.toHaveBeenCalled();
});

it("never offers a signature while the initial check failed", async () => {
  read.mockRejectedValueOnce(Error("offline")).mockResolvedValue({...info, receipt});
  render(card());
  await screen.findByRole("alert");
  expect(screen.queryByRole("button",{name:"Reclaim unused funds"})).toBeNull();
  fireEvent.click(await findButton("Retry"));
  await findButton("Check confirmation");
  expect(submit).not.toHaveBeenCalled();
});

it("discards a late review immediately after an account switch", async () => {
  let finish!: (value:OriginalPreview)=>void;
  prepare.mockReturnValueOnce(new Promise(resolve=>{finish=resolve;}));
  const view = render(card());
  fireEvent.click(await findButton("Reclaim unused funds"));
  expect(screen.getByRole("dialog")).toBeVisible();
  view.rerender(card({...request, actor:"other"}));
  expect(prepare.mock.calls[0][1]()).toBe(false);
  await act(async()=>finish(preview));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByText("200 QAUDT")).toBeNull();
  expect(submit).not.toHaveBeenCalled();
});
