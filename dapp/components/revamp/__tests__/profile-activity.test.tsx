import "@testing-library/jest-dom";
import {fireEvent, render, screen, within} from "@testing-library/react";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import type {ProfileReadScope} from "@/lib/revamp/profile-model";
import type {ProfileTipHistory} from "@/lib/revamp/use-profile-tip-grants";
import type {PublicContributor} from "@/lib/revamp/public-leaderboard-model";
import {ProfileActivity} from "../profile-activity";
import {RevampThemeProvider} from "../theme";

jest.mock("@ckb-ccc/connector-react", () => ({ccc: jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/revamp/personal-tip-transactions", () => ({
  personalTipAssets: () => [{id: "token", symbol: "QAUDT", decimals: 0}],
  readPersonalTipHistory: async (scope: ProfileReadScope) => [{
    id: "direct", at: new Date(2026, 10, 18, 14, 2).getTime(), transactionHash: "0x" + "12".repeat(32),
    memo: scope.lockHash === "0x33"
      ? {recipient: scope.lockHash, sender: "ct1sender", assetId: "token", amount: "1"}
      : {recipient: "0x33", sender: scope.lockHash, assetId: "token", amount: "1", message: "Thanks for helping!"},
  }],
}));

it("keeps a personal transfer separate and shows a mixed payout once, with its own transaction", async () => {
  const client = new QueryClient({defaultOptions: {queries: {retry: false, gcTime: 0}}});
  const scope = {
    network: "testnet", protocolHash: "0x22", lockHash: "0x33",
    protocolCell: {outPoint: {txHash: "0x44", index: 0n}},
  } as unknown as ProfileReadScope;
  const transactionHash = "0x11", explorerUrl = "https://testnet.explorer.nervos.org/transaction/0x11";
  const tipHistory: ProfileTipHistory = {payments: [{
    transactionHash, occurredAt: 30, title: "Mixed payout", explorerUrl,
    amounts: [{kind: "points", id: "points", label: "1 Point"}, {kind: "udt", id: "token", label: "1 QAUDT"}],
  }], loading: false, error: null, retry: jest.fn()};
  const mint = {transactionHash, lockHash: scope.lockHash, lock: null, at: 30, amount: 1n} as const;
  const view = render(<QueryClientProvider client={client}><RevampThemeProvider>
    <ProfileActivity scope={scope} submissions={[]} tipHistory={tipHistory}
      mints={[mint, {...mint, transactionHash: "0x55", at: 10, amount: 4n}]} />
  </RevampThemeProvider></QueryClientProvider>);
  expect(await screen.findByText("Personal tip received")).toBeInTheDocument();
  expect(screen.getByText("From ct1sender · 1 QAUDT")).toBeInTheDocument();
  expect(screen.getAllByText("Points earned")).toHaveLength(1);
  expect(screen.getByText("+4 points")).toBeInTheDocument();
  expect(screen.queryByText(/^\+1 points?$/)).not.toBeInTheDocument();
  const tip = screen.getByRole("button", {name: /Tip received.*Mixed payout/});
  expect(tip).toHaveTextContent("Mixed payout · 1 Point · 1 QAUDT");
  fireEvent.click(tip);
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByText("Mixed payout · 1 Point · 1 QAUDT")).toBeInTheDocument();
  expect(dialog.getByRole("link", {name: "View transaction"})).toHaveAttribute("href", explorerUrl);
  view.unmount();
  client.clear();
});

it("shows a verified transfer once, copies full values, and retires the receipt on a wallet switch", async () => {
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const writeText = jest.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {value: {writeText}, configurable: true});
  const client = new QueryClient({defaultOptions: {queries: {retry: false, gcTime: 0}}});
  const tx = "0x" + "12".repeat(32);
  const sender = "ckt1" + "a".repeat(48), recipient = "ckt1" + "b".repeat(48);
  const people = new Map([["0x33", {name: "Fiber Builder", address: recipient} as PublicContributor]]);
  const page = (lockHash: string) => {
    const scope = {
      network: "testnet", protocolHash: "0x22", lockHash, address: lockHash === "0x33" ? recipient : sender,
      protocolCell: {outPoint: {txHash: "0x44", index: 0n}},
    } as unknown as ProfileReadScope;
    return <QueryClientProvider client={client}><RevampThemeProvider>
      <ProfileActivity scope={scope} submissions={[]} people={people} mints={[]} />
    </RevampThemeProvider></QueryClientProvider>;
  };
  const view = render(page("0x44"));
  try {
    fireEvent.click(await screen.findByRole("button", {name: /Personal tip sent/}));
    const dialog = within(screen.getByRole("dialog", {name: "Personal tip sent"}));
    expect(dialog.getByText("1 QAUDT")).toBeVisible();
    expect(dialog.getAllByText(/Thanks for helping!/)).toHaveLength(1);
    expect(dialog.getByText(/Nov 18 · 14:02 \(UTC[+-]/)).toBeVisible();
    expect(dialog.getByRole("link", {name: "View transaction"})).toHaveAttribute("href",
      "https://pudge.explorer.nervos.org/transaction/" + tx);
    for (const [i, button] of dialog.getAllByRole("button", {name: "Copy wallet address"}).entries()) {
      fireEvent.click(button);
      await dialog.findByText(i ? "Recipient wallet address copied." : "Sender wallet address copied.");
    }
    const copy = dialog.getByRole("button", {name: "Copy transaction ID"});
    fireEvent.click(copy);
    await dialog.findByText("Transaction ID copied.");
    expect(writeText.mock.calls).toEqual([[sender], [recipient], [tx]]);
    writeText.mockRejectedValueOnce(new Error("Clipboard unavailable"));
    fireEvent.click(copy);
    expect(await dialog.findByText("Copy unavailable. Transaction ID " + tx)).toBeVisible();
    view.rerender(page("0x33"));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(await screen.findByRole("button", {name: /Personal tip received/}));
    const received = within(screen.getByRole("dialog", {name: "Personal tip received"}));
    expect(received.queryByText(/Thanks for helping!|Copy unavailable/)).toBeNull();
    fireEvent.click(received.getByRole("button", {name: "Done"}));
    expect(screen.queryByRole("dialog")).toBeNull();
  } finally {
    view.unmount();
    client.clear();
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});
