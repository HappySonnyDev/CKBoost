import "@testing-library/jest-dom";
import { fireEvent, render, screen, within, waitFor } from "@testing-library/react";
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
  prepare.mockResolvedValue({ feeShannons: "1000" } as never);
  submit.mockResolvedValue({ transactionHash: "0xabc" } as never);
  check.mockResolvedValue({ status: "confirmed", confirmations: 6 } as never);
});
async function open() {
  fireEvent.click(await screen.findByRole("button", { name: "Reclaim unused funds" }));
  const inside = within(await screen.findByRole("dialog", { name: "Reclaim unused funds" }));
  await waitFor(() => expect(inside.getByRole("button", { name: "Continue in wallet" })).toBeEnabled());
  return inside;
}

it("shows only the refundable amount and owner address, dismisses without signing", async () => {
  render(<CampaignBonusRefund {...request} />);
  const dialog = await open();
  expect(dialog.getByText("2 CKB (Testnet)")).toBeInTheDocument();
  expect(dialog.getByTitle(info.address)).toBeInTheDocument();
  fireEvent.click(dialog.getByRole("button", { name: "Close dialog" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(submit).not.toHaveBeenCalled();
});

it("retains the reserved amount and disables repeat refunds only after confirmation", async () => {
  check.mockResolvedValueOnce({ status: "pending", confirmations: 3 } as never);
  render(<CampaignBonusRefund {...request} />);
  const dialog = await open();
  fireEvent.click(dialog.getByRole("button", { name: "Continue in wallet" }));
  await dialog.findByText(/0xabc/);
  fireEvent.click(dialog.getByRole("button", { name: "Check confirmation" }));
  await dialog.findByText(/3\/6/);
  expect(screen.queryByText("0 CKB (Testnet)")).not.toBeInTheDocument();
  fireEvent.click(dialog.getByRole("button", { name: "Check confirmation" }));
  await screen.findByText("0 CKB (Testnet)");
  expect(screen.getByText(/Reserved for contributors · 1 CKB/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Reclaim unused funds" })).not.toBeInTheDocument();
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
  fireEvent.click(await dialog.findByText("Refresh balances"));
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
