import "@testing-library/jest-dom";
import {fireEvent, render, screen, waitFor} from "@testing-library/react";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {IdentityPage} from "../identity-page";

const mockOpen = jest.fn();
const mockSigner = {getRecommendedAddress: jest.fn()};
const mockService = {getUserVerificationStatus: jest.fn(), updateTelegramVerification: jest.fn()};
let mockConnected = true;
let mockParams = new URLSearchParams();

jest.mock("next/navigation", () => ({useSearchParams: () => mockParams}));
jest.mock("@ckb-ccc/connector-react", () => ({ccc: {
  useSigner: () => mockConnected ? mockSigner : null, useCcc: () => ({open: mockOpen}),
}}));
jest.mock("@/lib/providers/protocol-provider", () => ({useProtocol: () => ({})}));
jest.mock("@/lib/providers/user-provider", () => ({useUser: () => ({
  userService: mockService, userRecommendedAddressObj: "ckt1-wallet",
})}));
jest.mock("@telegram-auth/react", () => ({LoginButton: ({authCallbackUrl}: {authCallbackUrl: string}) => <a href={authCallbackUrl}>Telegram login</a>}));

function show() {
  render(<QueryClientProvider client={new QueryClient()}><IdentityPage /></QueryClientProvider>);
}

beforeEach(() => {
  jest.clearAllMocks();
  delete process.env.NEXT_PUBLIC_TELEGRAM_BOT_DOMAIN;
  mockConnected = true;
  mockParams = new URLSearchParams();
  mockSigner.getRecommendedAddress.mockResolvedValue("ckt1-wallet");
  mockService.getUserVerificationStatus.mockResolvedValue({telegram:false});
});

it("asks for a wallet before requesting verification", () => {
  mockConnected = false;
  show();
  expect(screen.getByRole("region", {name:"Why Identity Verification Matters"})).toBeVisible();
  fireEvent.click(screen.getByRole("button", {name:"Connect wallet"}));
  expect(mockOpen).toHaveBeenCalled();
  expect(mockService.getUserVerificationStatus).not.toHaveBeenCalled();
});

it("skips the widget on an unconfigured local preview", async () => {
  show();
  expect(await screen.findByText("Telegram sign-in isn’t configured for this domain.")).toBeVisible();
  expect(screen.queryByRole("link",{name:"Telegram login"})).toBeNull();
  expect(document.querySelector('img[src="/assets/revamp/telegram.svg"]')).toBeVisible();
});

it("keeps Telegram login on the identity route for the configured domain", async () => {
  process.env.NEXT_PUBLIC_TELEGRAM_BOT_DOMAIN = window.location.hostname;
  show();
  expect(await screen.findByRole("link",{name:"Telegram login"})).toHaveAttribute("href","/identity?source=telegram");
});

it("requires explicit confirmation and waits for verified status", async () => {
  mockParams = new URLSearchParams("source=telegram&id=12&username=test&auth_date=42&hash=sample");
  mockService.updateTelegramVerification.mockResolvedValue("0x123");
  show();
  const link = await screen.findByRole("button",{name:"Link Telegram"});
  expect(mockService.updateTelegramVerification).not.toHaveBeenCalled();
  fireEvent.click(link);
  expect(await screen.findByText("Pending")).toBeVisible();
  expect(mockService.updateTelegramVerification).toHaveBeenCalledWith(expect.objectContaining({id:"12", username:"test"}), expect.any(Function));
  await waitFor(() => expect(screen.getByRole("button",{name:"Check status"})).toBeEnabled());
  mockService.getUserVerificationStatus.mockResolvedValue({telegram:true,telegram_data:{username:"test"}});
  fireEvent.click(screen.getByRole("button",{name:"Check status"}));
  expect(await screen.findByText("Verified")).toBeVisible();
  expect(screen.getByText("@test is linked to this wallet.")).toBeVisible();
});

it("does not bind after the connected wallet changes", async () => {
  mockParams = new URLSearchParams("source=telegram&id=12&auth_date=42&hash=sample");
  mockSigner.getRecommendedAddress.mockResolvedValue("ckt1-other");
  show();
  fireEvent.click(await screen.findByRole("button",{name:"Link Telegram"}));
  expect(await screen.findByRole("alert")).toHaveTextContent("wallet changed");
  expect(mockService.updateTelegramVerification).not.toHaveBeenCalled();
});
