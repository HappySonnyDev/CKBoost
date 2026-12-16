import "@testing-library/jest-dom";
import {fireEvent, render, screen, within} from "@testing-library/react";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import type {ProfileReadScope} from "@/lib/revamp/profile-model";
import type {ProfileTipHistory} from "@/lib/revamp/use-profile-tip-grants";
import {ProfileActivity} from "../profile-activity";
import {RevampThemeProvider} from "../theme";

jest.mock("@ckb-ccc/connector-react", () => ({ccc: jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/revamp/personal-tip-transactions", () => ({
  personalTipAssets: () => [{id: "token", symbol: "QAUDT", decimals: 0}],
  readPersonalTipHistory: async (scope: ProfileReadScope) => [{
    id: "direct", at: 20, transactionHash: "0x99",
    memo: {recipient: scope.lockHash, sender: "ct1sender", assetId: "token", amount: 1n},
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
