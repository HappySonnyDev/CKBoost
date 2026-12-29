import "@testing-library/jest-dom";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import CampaignConclusionActions from "../reward-conclusion-actions";
import pin from "@/config/reward-workflow-reviewer-test.json";
import { OrganizerPayoutInfo } from "../reward-conclusion-dialog";
import type { ReviewDataset } from "@/lib/revamp/use-submission-review";
import {
  readConclusionScope,
  readCampaignWinners,
  prepareCampaignResults,
  publishCampaignResults,
  confirmCampaignResults,
} from "@/lib/revamp/campaign-conclusion-action";

jest.mock("../theme", () => ({ useRevampTheme: () => ({ portalContainer: null }) }));
jest.mock("@/lib/revamp/campaign-conclusion-action", () => ({
  readConclusionScope: jest.fn(),
  readCampaignWinners: jest.fn(),
  prepareCampaignResults: jest.fn(),
  publishCampaignResults: jest.fn(),
  confirmCampaignResults: jest.fn(),
}));
const read = jest.mocked(readConclusionScope),
  prepare = jest.mocked(prepareCampaignResults);
const publish = jest.mocked(publishCampaignResults),
  check = jest.mocked(confirmCampaignResults);
const scope = { asset: "native", canPublish: true, href: "/results" };
const data = {} as ReviewDataset;
const byButton = (name: string) => screen.getByRole("button", { name });
function mount(onConfirmed?: () => void) {
  const refresh = jest.fn();
  render(<CampaignConclusionActions data={data} onRefresh={refresh} onConfirmed={onConfirmed} />);
  return refresh;
}
beforeAll(() => {
  Object.assign(window, {
    ResizeObserver: class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  });
  Element.prototype.scrollIntoView = jest.fn();
});
beforeEach(() => {
  jest.clearAllMocks();
  read.mockResolvedValue(scope as never);
  jest.mocked(readCampaignWinners).mockResolvedValue([
    {
      id: 31,
      title: "Research",
      funded: 100_000_000n,
      candidates: [
        { user: "0x11", address: "ckt1alice12345", name: "Alice" },
        { user: "0x22", address: "ckt1bob12345", name: "Bob" },
      ],
    },
    { id: 33, title: "Second", funded: 0n, candidates: [] },
  ]);
  prepare.mockResolvedValue({ feeShannons: "1000", addedStorageShannons: "100000000" } as never);
  publish.mockResolvedValue({ transactionHash: "0xabc" } as never);
  check.mockResolvedValue({ status: "confirmed", confirmations: 6 } as never);
});

async function select() {
  fireEvent.click(await screen.findByText("Conclude campaign"));
  fireEvent.click(await screen.findByRole("checkbox", { name: /Alice/ }));
  const search = screen.getByLabelText("Search contributors");
  fireEvent.change(search, { target: { value: "0x22" } });
  expect(screen.queryByRole("checkbox", { name: /Alice/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("checkbox", { name: /Bob/ }));
  fireEvent.click(byButton("Clear search"));
  expect(screen.getAllByRole("checkbox", { checked: true })).toHaveLength(2);
  fireEvent.click(byButton("Continue"));
}

it("preserves choices through search, reviews per-quest totals, and verifies before reporting success", async () => {
  const confirmed = jest.fn();
  const refresh = mount(confirmed);
  await select();
  const amount = screen.getByLabelText("Quest 1 amount");
  fireEvent.change(amount, { target: { value: "0.51" } });
  expect(byButton("Review rewards")).toBeDisabled();
  fireEvent.change(amount, { target: { value: "0.5" } });
  fireEvent.click(byButton("Review rewards"));
  await screen.findByText("Quest total");
  expect(prepare.mock.calls[0][2]?.total.native).toBe(100000000n);
  expect(publish).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: /Quest 2/ }));
  expect(screen.getByText(/No winners selected/)).toBeInTheDocument();
  fireEvent.click(byButton("Continue to wallet"));
  await screen.findByText(/Results submitted/);
  expect(publish).toHaveBeenCalledTimes(1);
  expect(confirmed).not.toHaveBeenCalled();
  fireEvent.click(byButton("Check confirmation"));
  const done = await screen.findByText("Done");
  expect(confirmed).toHaveBeenCalledTimes(1);
  fireEvent.click(done);
  expect(confirmed).toHaveBeenCalledTimes(1);
  expect(refresh).toHaveBeenCalled();
});

it("prepares the reviewed dual-asset awards before enabling the wallet step", async () => {
  read.mockResolvedValue({...scope, mixed: true, index: 0} as never);
  jest.mocked(readCampaignWinners).mockResolvedValue([{
    id: 1, title: "Quick sum", funded: 200_000_000n,
    allowMainnetDeclaration: false,
    fundedByAsset: { native: 200_000_000n, points: 1n, token: 0n },
    candidates: [
      { user: "0x11", address: "ckt1alice12345", name: "Alice" },
      { user: "0x22", address: "ckt1bob12345", name: "Bob" },
    ],
  }]);
  mount();
  await select();
  expect(screen.queryByRole("button", { name: "Conclude campaign options" })).toBeNull();
  fireEvent.click(screen.getByLabelText("Awards by placement"));
  expect(screen.queryByRole("button", { name: /add organizer-paid CKB/i })).toBeNull();
  expect(screen.queryByText("CKB (Mainnet)")).toBeNull();
  const fill = (name: string, value: string) =>
    fireEvent.change(screen.getByLabelText("Quest 1 " + name), { target: { value } });
  fill("1st place bonus points", "1");
  fill("1st place amount", "1");
  fill("2nd place amount", "1");
  fireEvent.click(byButton("Review rewards"));
  const wallet = await screen.findByRole("button", {name: "Publish results"});
  expect(wallet).toBeEnabled();
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(prepare.mock.calls[0][2]?.rows.map(row => [row.rank, row.amounts.native, row.amounts.points]))
    .toEqual([[1, 100000000n, 1n], [2, 100000000n, 0n]]);
  expect(publish).not.toHaveBeenCalled();
  fireEvent.click(wallet);
  await screen.findByText(/Results submitted/);
  expect(publish).toHaveBeenCalledTimes(1);
});

it("uses the singular unit for one funded Point and one awarded Point", async () => {
  read.mockResolvedValue({ ...scope, asset: "points", href: "/token-results?asset=points" } as never);
  jest.mocked(readCampaignWinners).mockResolvedValue([{
    id: 31, title: "Research", funded: 1n,
    candidates: [{ user: "0x11", address: "ckt1alice12345", name: "Alice" }],
  }]);
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "Conclude campaign" }));
  fireEvent.click(await screen.findByRole("checkbox", { name: /Alice/ }));
  fireEvent.click(byButton("Continue"));
  expect(screen.getByText("Available for this quest · 1 Point")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Quest 1 bonus points"), { target: { value: "1" } });
  expect(screen.getByText("1 Point")).toBeInTheDocument();
  expect(publish).not.toHaveBeenCalled();
});

it("keeps the active step, completed icons and fee preview in sync when revisiting a step", async () => {
  read.mockResolvedValue({ ...scope, asset: "points" } as never);
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "Conclude campaign" }));
  const progress = screen.getByRole("list", { name: "Campaign conclusion progress" });
  const expectStep = (step: number) => {
    expect(progress.querySelectorAll('[aria-current="step"]')).toHaveLength(1);
    ["Winners", "Rewards", "Review"].forEach((label, index) => {
      const button = byButton(label);
      const marker = button.querySelector('[aria-hidden="true"]');
      expect(button.closest("li")).toHaveAttribute("data-complete", String(index + 1 < step));
      if (index + 1 < step) {
        expect(marker).toBeEmptyDOMElement();
        expect(button).toBeEnabled();
      } else {
        expect(marker).toHaveTextContent(String(index + 1));
        expect(button).toBeDisabled();
      }
      if (index + 1 === step) expect(button).toHaveAttribute("aria-current", "step");
    });
  };
  fireEvent.click(await screen.findByRole("checkbox", { name: /Alice/ }));
  expectStep(1);
  fireEvent.click(byButton("Continue"));
  expectStep(2);
  fireEvent.change(screen.getByLabelText("Quest 1 bonus points"), { target: { value: "400" } });
  fireEvent.click(byButton("Review rewards"));
  await screen.findByRole("button", { name: "Publish results" });
  expectStep(3);
  expect(screen.getByText(/Storage 1 tCKB.*Network fee 0\.00001 tCKB/)).toBeInTheDocument();
  fireEvent.click(byButton("Rewards"));
  expectStep(2);
  expect(screen.queryByText(/Network fee/)).toBeNull();
  expect(screen.getByLabelText("Quest 1 bonus points")).toHaveValue("400");
  fireEvent.click(byButton("Winners"));
  expectStep(1);
  expect(screen.getByRole("checkbox", { name: /Alice/ })).toBeChecked();
  expect(publish).not.toHaveBeenCalled();
});

it("reviews points-only awards, retains them on Back, and publishes only after explicit review", async () => {
  read.mockResolvedValue({ ...scope, asset: "points", href: "/token-results?asset=points" } as never);
  const refresh = mount();
  await select();
  expect(screen.queryByText(/Add token award|Reward asset/)).not.toBeInTheDocument();
  const input = screen.getByLabelText("Quest 1 bonus points");
  for (const value of ["0", "0.5", "50000001"]) {
    fireEvent.change(input, { target: { value } });
    expect(byButton("Review rewards")).toBeDisabled();
  }
  expect(prepare).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: "400" } });
  fireEvent.click(byButton("Review rewards"));
  await screen.findByText("Quest 1 total");
  expect(screen.getAllByText("400")).toHaveLength(2);
  expect(screen.getByText("800 Points")).toBeInTheDocument();
  expect(screen.queryByText(/QAUDT|CKB \(Mainnet\)|cannot publish bonus Points/)).not.toBeInTheDocument();
  expect(prepare.mock.calls[0][2]?.total).toEqual({ points: 800n, mainnet: 0n, native: 0n, token: 0n });
  fireEvent.click(byButton("Back"));
  expect(screen.getByLabelText("Quest 1 bonus points")).toHaveValue("400");
  fireEvent.click(byButton("Review rewards"));
  const publishButton = await screen.findByRole("button", { name: "Publish results" });
  expect(publish).not.toHaveBeenCalled();
  fireEvent.click(publishButton);
  await screen.findByText(/Results submitted/);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "3");
  expect(screen.queryByRole("button", {name: "Winners"})).toBeNull();
  expect(screen.queryByRole("button", {name: "Rewards"})).toBeNull();
  expect(screen.getByRole("link")).toHaveAttribute("href", "/token-results?asset=points");
  expect(publish).toHaveBeenCalledTimes(1);
  fireEvent.click(byButton("Check confirmation"));
  fireEvent.click(await screen.findByText("Done"));
  expect(refresh).toHaveBeenCalled();
});

it("allows ranked rewards and prevents Points previews from submitting unsupported transactions", async () => {
  mount();
  await select();
  fireEvent.click(screen.getByLabelText("Awards by placement"));
  for (const place of ["1st", "2nd"])
    fireEvent.change(screen.getByLabelText("Quest 1 " + place + " place amount"), { target: { value: "0.1" } });
  fireEvent.change(screen.getByLabelText("Quest 1 1st place bonus points"), { target: { value: "9" } });
  expect(screen.getByText("9 Points")).toBeInTheDocument();
  fireEvent.click(byButton("Review rewards"));
  expect(screen.getByText("Quest total")).toBeInTheDocument();
  expect(screen.getByText(/cannot publish bonus Points/)).toBeInTheDocument();
  expect(byButton("Continue to wallet")).toBeDisabled();
  expect(prepare).not.toHaveBeenCalled();
  expect(publish).not.toHaveBeenCalled();
});

it("reviews 800 Points and a 300 CKB organizer declaration and clears it on removal", async () => {
  read.mockResolvedValue({ ...scope, asset: "points" } as never);
  mount();
  await select();
  const fill = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
  fill("Quest 1 bonus points", "400");
  fireEvent.click(byButton("Quest 1 add organizer-paid CKB"));
  expect(byButton("Review rewards")).toBeDisabled();
  fill("Quest 1 organizer-paid CKB", "150");
  fireEvent.click(byButton("Review rewards"));
  await screen.findByText("Quest 1 total");
  expect(screen.getAllByText("150")).toHaveLength(2);
  expect(screen.getByText("800 Points")).toBeVisible();
  expect(screen.getByText("300 CKB (Mainnet)")).toBeVisible();
  expect(screen.getByText(/Only the declaration is saved/)).toBeVisible();
  expect(prepare.mock.calls[0][2]?.total).toEqual({ points: 800n, mainnet: 30000000000n, native: 0n, token: 0n });
  fireEvent.click(byButton("Back"));
  expect(screen.getByLabelText("Quest 1 organizer-paid CKB")).toHaveValue("150");
  fireEvent.click(byButton("Quest 1 remove organizer-paid CKB"));
  fireEvent.click(byButton("Review rewards"));
  await screen.findByText("Quest 1 total");
  expect(prepare.mock.calls[1][2]?.total.mainnet).toBe(0n);
  expect(screen.queryByText(/Mainnet/)).toBeNull();
  expect(publish).not.toHaveBeenCalled();
});

it("adds an external declaration for one placement without changing the others", async () => {
  read.mockResolvedValue({ ...scope, asset: "points" } as never);
  mount();
  await select();
  fireEvent.click(screen.getByLabelText("Awards by placement"));
  fireEvent.click(byButton("Quest 1 1st place add organizer-paid CKB"));
  fireEvent.change(screen.getByLabelText("Quest 1 1st place organizer-paid CKB"), { target: { value: "0.001" } });
  fireEvent.change(screen.getByLabelText("Quest 1 2nd place bonus points"), { target: { value: "1" } });
  fireEvent.click(byButton("Review rewards"));
  await screen.findByText("Quest 1 total");
  expect(prepare.mock.calls[0][2]?.rows.map(row => row.amounts)).toEqual([
    { points: 0n, mainnet: 100000n, native: 0n, token: 0n },
    { points: 1n, mainnet: 0n, native: 0n, token: 0n },
  ]);
  expect(publish).not.toHaveBeenCalled();
});

it("keeps Testnet balances separate from an additional organizer award", async () => {
  mount();
  await select();
  fireEvent.change(screen.getByLabelText("Quest 1 amount"), { target: { value: "0.25" } });
  fireEvent.click(byButton("+ Add token award"));
  fireEvent.change(screen.getByLabelText("Quest 1 second amount"), { target: { value: "3" } });
  expect(screen.getByText("6 CKB (Mainnet)")).toBeInTheDocument();
  expect(screen.getByText("0.5 CKB (Testnet)")).toBeInTheDocument();
  fireEvent.click(byButton("Review rewards"));
  await screen.findByText("Quest total");
  expect(prepare.mock.calls[0][2]?.total).toMatchObject({ native: 50000000n, mainnet: 600000000n });
  fireEvent.click(byButton("Back"));
  fireEvent.click(byButton("Quest 1 remove token"));
  expect(screen.getByLabelText("Quest 1 amount")).toHaveValue("3");
  expect(screen.queryByText("0.5 CKB (Testnet)")).toBeNull();
  expect(publish).not.toHaveBeenCalled();
});

it("requires explicit confirmation and a separate wallet review when concluding without winners", async () => {
  mount();
  fireEvent.keyDown(await screen.findByLabelText("Conclude campaign options"), { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Conclude without winners" }));
  await screen.findByRole("dialog", { name: "Conclude without winners?" });
  expect(screen.getByText("This will publish the campaign results with no winners. Contributors can still claim rewards they’ve already earned. Once concluded, the campaign can’t be edited.")).toBeInTheDocument();
  expect(prepare).not.toHaveBeenCalled();
  fireEvent.click(byButton("Conclude without winners"));
  await screen.findByText("Continue to wallet");
  expect(prepare).toHaveBeenCalledWith(data, scope, null, expect.any(Function));
  expect(publish).not.toHaveBeenCalled();
  fireEvent.click(byButton("Close dialog"));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
});

it("releases a stalled no-winner confirmation without signing again or accepting a late result", async () => {
  const confirmed = jest.fn();
  mount(confirmed);
  fireEvent.keyDown(await screen.findByLabelText("Conclude campaign options"), {key:"ArrowDown"});
  fireEvent.click(await screen.findByRole("menuitem", {name:"Conclude without winners"}));
  fireEvent.click(await screen.findByRole("button", {name:"Conclude without winners"}));
  fireEvent.click(await screen.findByText("Continue to wallet"));
  await screen.findByText(/Results submitted/);
  let release!: () => void;
  check.mockImplementationOnce(() => new Promise(resolve => {
    release = () => resolve({status:"confirmed", confirmations:6});
  })).mockResolvedValueOnce({status:"pending", confirmations:2});
  jest.useFakeTimers();
  try {
    fireEvent.click(byButton("Check confirmation"));
    await act(async () => { await jest.advanceTimersByTimeAsync(30_001); });
    expect(screen.getByRole("alert")).toHaveTextContent(/timed out/);
    expect(byButton("Close")).toBeEnabled();
    expect(screen.getByRole("link", {name:/recover saved/})).toHaveAttribute("href", "/results");
    await act(async () => { fireEvent.click(byButton("Check confirmation")); });
    await act(async () => release());
    expect(screen.getByText(/2\/6/)).toBeInTheDocument();
    expect(confirmed).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", {name:"Done"})).toBeNull();
    expect(publish).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

it("offers only the no-winners flow for the dedicated reviewer campaign and still reviews actual costs", async () => {
  const reviewer = { campaignTypeId: pin.campaignTypeId, context: {
    protocolCell: { cellOutput: { type: { hash: () => pin.protocolTypeHash } } },
  }} as ReviewDataset;
  render(<CampaignConclusionActions data={reviewer} onRefresh={jest.fn()} />);
  fireEvent.click(await screen.findByRole("button", {name: "Conclude without winners"}));
  const dialog = await screen.findByRole("dialog", {name: "Conclude without winners?"});
  expect(screen.queryByLabelText("Conclude campaign options")).toBeNull();
  expect(prepare).not.toHaveBeenCalled();
  fireEvent.click(byButton("Conclude without winners"));
  await screen.findByText("Continue to wallet");
  expect(dialog).toHaveTextContent("Storage 1 tCKB · Network fee 0.00001 tCKB");
  expect(prepare).toHaveBeenCalledWith(reviewer, scope, null, expect.any(Function));
  expect(readCampaignWinners).not.toHaveBeenCalled();
  expect(publish).not.toHaveBeenCalled();
});

it("does not offer another publication if an existing transaction requires checking", async () => {
  read.mockResolvedValue({ ...scope, saved: "0xabc" } as never);
  mount();
  expect(await screen.findByText(/Check saved results/)).toHaveAttribute("href", "/results");
  expect(screen.queryByText("Conclude campaign")).not.toBeInTheDocument();
});

it("offers a refresh if publication failed before any receipt was returned", async () => {
  publish.mockRejectedValueOnce(Error("Wallet rejected the request."));
  const refresh = mount();
  await select();
  fireEvent.change(screen.getByLabelText("Quest 1 amount"), { target: { value: "0.1" } });
  fireEvent.click(byButton("Review rewards"));
  fireEvent.click(await screen.findByText("Continue to wallet"));
  fireEvent.click(await screen.findByText("Refresh results"));
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(publish).toHaveBeenCalledTimes(1);
  expect(check).not.toHaveBeenCalled();
});

it("explains external payouts without a network or wallet action", async () => {
  render(<OrganizerPayoutInfo />);
  fireEvent.click(byButton("How is Mainnet CKB paid?"));
  expect(await screen.findByRole("tooltip")).toHaveTextContent("Paid separately by the organizer.");
  fireEvent.keyDown(document, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("tooltip")).not.toBeInTheDocument());
  expect(publish).not.toHaveBeenCalled();
});
