import {act, fireEvent, render, screen} from "@testing-library/react";
import {LeaderboardWalletHint, metaMaskProvider} from "../leaderboard-wallet-hint";

const label = "ckt1…aaaa";
const choose = () => screen.getByRole("button", {name: "Choose account in MetaMask"});

it("uses the selected MetaMask provider only and keeps other wallets on the generic hint", () => {
  const provider = {request: jest.fn()};
  expect(metaMaskProvider("MetaMask", {provider})).toBe(provider);
  expect(metaMaskProvider("MetaMask", {})).toBeUndefined();
  render(<LeaderboardWalletHint walletLabel={label} provider={metaMaskProvider("Other", {provider})}/>);
  expect(provider.request).not.toHaveBeenCalled();
  expect(screen.queryByRole("button")).toBeNull();
});

it("only reads on mount and requests site accounts once on explicit selection", async () => {
  let finish!: () => void;
  const permission = new Promise<void>(resolve => { finish = resolve; });
  const request = jest.fn().mockResolvedValueOnce(["one"]).mockReturnValueOnce(permission).mockResolvedValueOnce(["one", "two"]);
  render(<LeaderboardWalletHint walletLabel={label} provider={{request}}/>);
  await screen.findByText(/shares one account/);
  expect(request.mock.calls).toEqual([[{method: "eth_accounts"}]]);
  const button = choose();
  fireEvent.click(button);
  expect(button).toBeDisabled();
  fireEvent.click(button);
  await act(async () => finish());
  expect(request.mock.calls).toEqual([
    [{method: "eth_accounts"}],
    [{method: "wallet_requestPermissions", params: [{eth_accounts: {}}]}],
    [{method: "eth_accounts"}],
  ]);
  expect(screen.getByText(/shares 2 accounts/)).toBeVisible();
  expect(screen.getByText(label)).toBeVisible();
  expect(screen.queryByText("Claim reward")).toBeNull();
});

it.each([[4001, /canceled/], [-32002, /pending request/], [4200, /Open MetaMask/]] as const)(
  "keeps the active account and does not retry when the provider returns %i", async (code, message) => {
    const request = jest.fn().mockResolvedValueOnce(["one"]).mockRejectedValueOnce({code});
    render(<LeaderboardWalletHint walletLabel={label} provider={{request}}/>);
    await screen.findByText(/shares one account/);
    fireEvent.click(choose());
    expect(await screen.findByRole("status")).toHaveTextContent(message);
    expect(screen.getByText(label)).toBeVisible();
    expect(choose()).toBeEnabled();
    expect(request).toHaveBeenCalledTimes(2);
  },
);
