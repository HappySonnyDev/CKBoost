import "@testing-library/jest-dom";
import {fireEvent, render, screen} from "@testing-library/react";
import type {ReactNode} from "react";
import ProfileIdentityPage from "@/app/revamp/profile/identity/page";

const mockOpen = jest.fn();
const mockCheck = jest.fn();
const mockRedirect = jest.fn();
const mockAccount = jest.fn();
jest.mock("next/navigation", () => ({redirect:(to:string) => mockRedirect(to)}));
jest.mock("@ckb-ccc/connector-react", () => ({ccc:{useCcc:() => ({open:mockOpen})}}));
jest.mock("@/lib/providers/protocol-provider", () => ({useProtocol:() => ({protocolCell:{}})}));
jest.mock("@/lib/revamp/use-header-account", () => ({useHeaderAccount:() => mockAccount()}));
jest.mock("../site-shell", () => ({RevampSiteShell:({children}:{children:ReactNode}) => <>{children}</>}));

beforeEach(() => {
  jest.clearAllMocks();
  jest.replaceProperty(process, "env", {...process.env, NEXT_PUBLIC_CKBOOST_ISOLATED_QA:"1"});
});
afterEach(() => jest.restoreAllMocks());

it("renders the QA route and checks the wallet without offering the live bot", async () => {
  const wallet = {isConnected:true, lockHash:"wallet-a", verified:false, refreshVerification:mockCheck, verificationHref:null};
  mockAccount.mockReturnValue(wallet);
  const view = render(<ProfileIdentityPage />);
  expect(mockRedirect).not.toHaveBeenCalled();
  expect(screen.getByRole("heading",{level:1,name:"Verify identity"})).toBeVisible();
  expect(screen.getByText("Unverified")).toBeVisible();
  expect(screen.getAllByRole("heading", {level:3})).toHaveLength(4);
  expect(screen.getAllByText("Coming soon")).toHaveLength(6);
  expect(screen.queryByRole("link")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Check verification"}));
  expect(mockCheck).toHaveBeenCalledTimes(1);
  expect(await screen.findByText(/Checked again/)).toBeVisible();
  mockAccount.mockReturnValue({...wallet, lockHash:"wallet-b"});
  view.rerender(<ProfileIdentityPage />);
  expect(screen.queryByText(/Checked again/)).toBeNull();
  mockAccount.mockReturnValue({isConnected:true, verified:true});
  view.rerender(<ProfileIdentityPage />);
  expect(screen.getByText("Verified")).toBeVisible();
  expect(screen.getByRole("link",{name:"My profile"})).toHaveAttribute("href","/revamp/profile");
});

it("distinguishes a disconnected wallet and a failed read from an unverified wallet", () => {
  mockAccount.mockReturnValue({isConnected:false});
  const view = render(<ProfileIdentityPage />);
  fireEvent.click(screen.getByRole("button",{name:"Connect wallet"}));
  expect(mockOpen).toHaveBeenCalledTimes(1);
  mockAccount.mockReturnValue({isConnected:true, lockHash:null, refreshVerification:mockCheck});
  view.rerender(<ProfileIdentityPage />);
  expect(screen.queryByText("Unverified")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Retry"}));
  expect(mockCheck).toHaveBeenCalledTimes(1);
});

it("only offers the local verification flow when the wallet has a QA destination", () => {
  const href = "http://localhost:9004/revamp/qa/telegram";
  mockAccount.mockReturnValue({isConnected:true, verified:false, verificationHref:href});
  const view = render(<ProfileIdentityPage />);
  const local = screen.getByRole("link",{name:"Log in with Telegram"});
  expect(local).toHaveAttribute("href",href);
  expect(local).toHaveAttribute("rel","noopener noreferrer");
  mockAccount.mockReturnValue({isConnected:true, verified:false, verificationHref:"/identity"});
  view.rerender(<ProfileIdentityPage />);
  expect(screen.queryByRole("link")).toBeNull();
});

it("leaves non-isolated builds on the original identity flow", () => {
  process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA = "0";
  ProfileIdentityPage();
  expect(mockRedirect).toHaveBeenCalledWith("/identity");
});
