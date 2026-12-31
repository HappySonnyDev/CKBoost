import "@testing-library/jest-dom";
import { act, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { REVIEW_SCAN_TIMEOUT_MS } from "@/lib/revamp/review-request";
import CampaignBonusRefund from "../reward-reclaim";
import {
  readBonusRefund,
  prepareBonusRefund,
  submitBonusRefund,
  checkBonusRefund,
  type RefundRequest,
} from "@/lib/revamp/reward-reclaim-action";

jest.mock("../theme", () => ({ useRevampTheme: () => ({ portalContainer: null }) }));
jest.mock("@/lib/revamp/reward-reclaim-action", () => ({
  readBonusRefund: jest.fn(),
  prepareBonusRefund: jest.fn(),
  submitBonusRefund: jest.fn(),
  checkBonusRefund: jest.fn(),
}));
const read = jest.mocked(readBonusRefund),
  prepare = jest.mocked(prepareBonusRefund);
const submit = jest.mocked(submitBonusRefund),
  check = jest.mocked(checkBonusRefund);
const request = { actor: "owner", cell: {}, signer: {}, id: "campaign" } as RefundRequest;
const info = {
  unused: 200000000n,
  reserved: 100000000n,
  canReturn: true,
  token: false,
  address: "ckt1fundingwallet12345",
  recovery: "/saved",
};
beforeEach(() => {
  jest.clearAllMocks();
  read.mockResolvedValue(info as never);
  prepare.mockResolvedValue({ feeShannons: "1000", transactionHash: "0xabc" } as never);
  submit.mockResolvedValue({ transactionHash: "0xabc" } as never);
  check.mockResolvedValue({ status: "confirmed", confirmations: 6 } as never);
});
async function open() {
  fireEvent.click(await screen.findByRole("button", { name: "Reclaim unused funds" }));
  const inside = within(await screen.findByRole("dialog", { name: "Reclaim unused funds" }));
  await waitFor(() => expect(inside.getByRole("button", { name: "Continue in wallet" })).toBeEnabled());
  return inside;
}

it("keeps a funded winner pool visible but locked until conclusion", async () => {
  read.mockResolvedValue({ ...info, locked: true, canReturn: false, reserved: 0n } as never);
  render(<CampaignBonusRefund {...request} />);
  const card = within(await screen.findByRole("region", {name: "Winner funding"}));
  expect(card.getByText("2 CKB (Testnet)")).toBeVisible();
  expect(card.getByText("Reclaim unused funds after you conclude the campaign.")).toBeVisible();
  expect(card.queryByText(/Reserved for contributors/)).toBeNull();
  expect(card.queryByRole("button")).toBeNull();
  expect(prepare).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
});

it("shows only the refundable amount and owner address, dismisses without signing", async () => {
  render(<CampaignBonusRefund {...request} />);
  const dialog = await open();
  expect(dialog.getByText("2 CKB (Testnet)")).toBeInTheDocument();
  expect(dialog.getByTitle(info.address)).toBeInTheDocument();
  fireEvent.click(dialog.getByRole("button", { name: "Close dialog" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Reclaim unused funds" })).toHaveFocus();
  expect(submit).not.toHaveBeenCalled();
});

it("returns focus to the confirmation button when the progress panel caught focus during a check", async () => {
  let finish!: (value: Awaited<ReturnType<typeof checkBonusRefund>>) => void;
  check.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  render(<CampaignBonusRefund {...request} />);
  const dialog = await open();
  fireEvent.click(dialog.getByRole("button", { name: "Continue in wallet" }));
  const checkButton = await screen.findByRole("button", { name: "Check confirmation" });
  fireEvent.click(checkButton);
  expect(screen.queryByRole("dialog")).toBeNull();
  screen.getByRole("region", {name: "Reclaim unused funds progress"}).focus();
  await act(async () => finish({status: "pending", confirmations: 5}));
  expect(screen.getByText(/5\/6/)).toBeVisible();
  expect(checkButton).toHaveFocus();
  expect(submit).toHaveBeenCalledTimes(1);
});

it("retains the reserved amount and disables repeat refunds only after confirmation", async () => {
  check.mockResolvedValueOnce({ status: "pending", confirmations: 3 } as never);
  render(<CampaignBonusRefund {...request} />);
  const dialog = await open();
  fireEvent.click(dialog.getByRole("button", { name: "Continue in wallet" }));
  await screen.findByText(/0xabc/);
  fireEvent.click(screen.getByRole("button", { name: "Check confirmation" }));
  await screen.findByText(/3\/6/);
  expect(screen.queryByText("0 CKB (Testnet)")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Check confirmation" }));
  await screen.findByText("0 CKB (Testnet)");
  expect(screen.getByText("Unused funds reclaimed on Testnet.")).toHaveFocus();
  expect(screen.getByText(/Reserved for contributors · 1 CKB/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Reclaim unused funds" })).not.toBeInTheDocument();
  expect(submit).toHaveBeenCalledTimes(1);
});

it("keeps the receipt and restores focus on Close, retry and inline success", async () => {
  check.mockRejectedValueOnce(Error("Offline"));
  render(<CampaignBonusRefund {...request} />);
  const dialog = await open();
  fireEvent.click(dialog.getByRole("button", { name: "Continue in wallet" }));
  await screen.findByText("0xabc");
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  const button = await screen.findByRole("button", { name: "Check confirmation" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByText("0xabc")).toBeVisible();
  expect(button).toHaveFocus();
  fireEvent.click(button);
  expect(await screen.findByRole("alert")).toHaveTextContent("Offline");
  expect(screen.getByText("0xabc")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Reclaim unused funds" })).toBeNull();
  fireEvent.click(button);
  expect(await screen.findByText("Unused funds reclaimed on Testnet.")).toHaveFocus();
  expect(submit).toHaveBeenCalledTimes(1);
  expect(check).toHaveBeenCalledTimes(2);
});

it("unlocks a timed-out confirmation, ignores its late success and only retries the read", async () => {
  let finish!: (value: Awaited<ReturnType<typeof checkBonusRefund>>) => void;
  check.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  render(<CampaignBonusRefund {...request} />);
  const dialog = await open();
  fireEvent.click(dialog.getByRole("button", { name: "Continue in wallet" }));
  const button = await screen.findByRole("button", { name: "Check confirmation" });
  jest.useFakeTimers();
  try {
    fireEvent.click(button);
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    await act(async () => { jest.advanceTimersByTime(REVIEW_SCAN_TIMEOUT_MS); });
    expect(check.mock.calls[0][2]()).toBe(false);
    expect(screen.getByRole("alert")).toHaveTextContent(/confirmation check timed out/);
    expect(screen.getByRole("button", { name: "Close" })).toBeEnabled();
    await act(async () => finish({status: "confirmed", confirmations: 6}));
    expect(button).toBeEnabled();
    expect(screen.getByText("0xabc")).toBeVisible();
    expect(screen.queryByText("0 CKB (Testnet)")).toBeNull();
  } finally {
    jest.useRealTimers();
  }
  fireEvent.click(button);
  await screen.findByText("0 CKB (Testnet)");
  expect(submit).toHaveBeenCalledTimes(1);
  expect(check).toHaveBeenCalledTimes(2);
});

it("rejects a mismatched receipt without offering a second signature", async () => {
  submit.mockResolvedValueOnce({transactionHash:"0xdef"} as never);
  render(<CampaignBonusRefund {...request} />);
  const dialog = await open();
  fireEvent.click(dialog.getByRole("button", { name: "Continue in wallet" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("The recorded refund changed.");
  expect(screen.queryByText("Continue in wallet")).toBeNull();
  expect(screen.queryByText("Check confirmation")).toBeNull();
  expect(check).not.toHaveBeenCalled();
  expect(submit).toHaveBeenCalledTimes(1);
});

it("discards a late confirmation after an account switch", async () => {
  let finish!: (value: Awaited<ReturnType<typeof checkBonusRefund>>) => void;
  check.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  const view = render(<CampaignBonusRefund {...request} />);
  const dialog = await open();
  fireEvent.click(dialog.getByRole("button", { name: "Continue in wallet" }));
  fireEvent.click(await screen.findByRole("button", { name: "Check confirmation" }));
  read.mockResolvedValue(null);
  view.rerender(<CampaignBonusRefund {...request} actor="other" />);
  expect(check.mock.calls[0][2]()).toBe(false);
  await act(async () => finish({status: "confirmed", confirmations: 6}));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByText("0xabc")).toBeNull();
  expect(screen.queryByText("Unused funds reclaimed on Testnet.")).toBeNull();
  expect(submit).toHaveBeenCalledTimes(1);
});

it.each([{ unused: 0n }, { receipt: { phase: "signed" } }])(
  "does not start a second refund after refresh with %o",
  async (override) => {
    read.mockResolvedValue({ ...info, ...override } as never);
    render(<CampaignBonusRefund {...request} />);
    await screen.findByText("Unused winner funding");
    expect(screen.queryByRole("button", { name: "Reclaim unused funds" })).not.toBeInTheDocument();
    expect(submit).not.toHaveBeenCalled();
  }
);

it("keeps the unclaimed points reserve out of the owner's refund", async () => {
  read.mockResolvedValue({ ...info, token: true, tokenKind: "points", unused: 3n, reserved: 2n } as never);
  render(<CampaignBonusRefund {...request} />);
  await screen.findByText("Reserved for contributors · 2 Points");
  const dialog = await open();
  expect(dialog.getByText("3 Points")).toBeInTheDocument();
  expect(dialog.queryByText(/5 Points|QAUDT/)).not.toBeInTheDocument();
  expect(submit).not.toHaveBeenCalled();
});

it("uses the singular unit for a single refundable and reserved Point", async () => {
  read.mockResolvedValue({ ...info, token: true, tokenKind: "points", unused: 1n, reserved: 1n } as never);
  render(<CampaignBonusRefund {...request} />);
  await screen.findByText("Reserved for contributors · 1 Point");
  const dialog = await open();
  expect(dialog.getByText("1 Point")).toBeInTheDocument();
  expect(submit).not.toHaveBeenCalled();
});

it.each([
  { token: true, tokenKind: "points", balance: "0 Points" },
  { token: true, tokenKind: "qaudt", balance: "0 QAUDT" },
  { token: false, tokenKind: undefined, balance: "0 CKB (Testnet)" },
])("retains $balance after a reload without another refund action", async ({ token, tokenKind, balance }) => {
  read.mockResolvedValue({ ...info, token, tokenKind, unused: 0n, reserved: 0n, canReturn: false } as never);
  render(<CampaignBonusRefund {...request} />);
  expect(await screen.findByText(balance)).toBeInTheDocument();
  expect(screen.getByText("Reserved for contributors · " + balance)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Reclaim unused funds" })).not.toBeInTheDocument();
  expect(prepare).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
});

it("recovers a refund whose submission was interrupted without a second signature", async () => {
  submit.mockRejectedValueOnce(Error("Lost acknowledgement"));
  render(<CampaignBonusRefund {...request} />);
  const dialog = await open();
  fireEvent.click(dialog.getByRole("button", { name: "Continue in wallet" }));
  read.mockResolvedValue({ ...info, receipt: { phase: "broadcast-attempted" } } as never);
  fireEvent.click(await screen.findByText("Refresh balances"));
  expect(await screen.findByText(/Check saved transaction/)).toHaveAttribute("href", "/saved");
  expect(submit).toHaveBeenCalledTimes(1);
});

it("uses whole QAUDT units and closes the preview immediately on an account change", async () => {
  read.mockResolvedValue({ ...info, token: true, unused: 10n, reserved: 2n } as never);
  const view = render(<CampaignBonusRefund {...request} />);
  const dialog = await open();
  expect(dialog.getByText("10 QAUDT")).toBeInTheDocument();
  read.mockResolvedValue(null);
  view.rerender(<CampaignBonusRefund {...request} actor="other" />);
  await waitFor(() => expect(screen.queryByText("10 QAUDT")).not.toBeInTheDocument());
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(submit).not.toHaveBeenCalled();
});
