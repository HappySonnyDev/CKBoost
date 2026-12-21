import "@testing-library/jest-dom";
import {act, fireEvent, render, screen, waitFor} from "@testing-library/react";
import type {ccc} from "@ckb-ccc/connector-react";
import {planApprovalFunding} from "@/lib/revamp/review-funding-amounts";
import {readReviewFundingWallet} from "@/lib/revamp/review-funding-wallet";
import {ReviewFundingDialog} from "../review-funding-dialog";

const mockConnection: {wallet?: {name: string}; signerInfo?: {signer: ccc.Signer}} = {};
jest.mock("@ckb-ccc/connector-react", () => ({ccc:{useCcc: () => mockConnection}}));
jest.mock("@/lib/revamp/review-funding-wallet", () => ({readReviewFundingWallet: jest.fn()}));
jest.mock("../theme", () => ({useRevampTheme: () => ({portalContainer:null})}));
jest.mock("next/link", () => ({
  __esModule:true,
  default: ({children, href}: {children: React.ReactNode; href: string}) => <a href={href}>{children}</a>,
}));

const read = jest.mocked(readReviewFundingWallet);
const first = {} as ccc.Signer, second = {} as ccc.Signer;
const ckb = 100_000_000n;
const wallet = {
  address:"ckt1" + "z".repeat(90) + "ac86", native:537n*ckb, token:37n,
  largest:500n*ckb, fee:100_000n, storage:154n*ckb, change:63n*ckb,
};
const other = {...wallet, address:"ckt1" + "p".repeat(90) + "7h8z", native:608n*ckb};
const writeText = jest.fn<Promise<void>, [string]>();
const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
const copy = () => screen.getByRole("button", {name:"Copy wallet address"});
const joyId = () => screen.queryByRole("img", {name:"JoyID"});

function dialog(signer = first, actor = "first", token = 0n) {
  const plan = planApprovalFunding({native:100n*ckb, token}, {native:0n, token:0n}, 73n*ckb, 1, 2);
  return <ReviewFundingDialog signer={signer} actor={actor} campaignTypeId="campaign" plan={plan} onTopUp={jest.fn()}/>;
}
beforeEach(() => {
  mockConnection.signerInfo = {signer:first};
  mockConnection.wallet = {name:"JoyID Passkey"};
  read.mockReset().mockResolvedValue(wallet);
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {value:{writeText}, configurable:true});
});
afterEach(() => {
  if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
  else Reflect.deleteProperty(navigator, "clipboard");
});

it.each(["JoyID Passkey", "JoyID", "joyid"])("shows %s only after reading the reviewing account", async name => {
  mockConnection.wallet = {name};
  render(dialog());
  expect(joyId()).toBeNull();
  expect(await screen.findByText("537 tCKB")).toBeVisible();
  expect(joyId()).toBeVisible();
  expect(screen.getByText("ckt1…ac86")).toHaveAttribute("title", wallet.address);
  expect(read).toHaveBeenCalledWith(first, "first", expect.any(Function));
  fireEvent.click(copy());
  await screen.findByText("Copied");
  expect(writeText).toHaveBeenCalledWith(wallet.address);
  expect(screen.getByRole("link")).toHaveAttribute("href", "/revamp/campaign/campaign/funding?native=200");
});

it.each(["MetaMask", "NotJoyID", "JoyID extension", undefined])("keeps the generic wallet for %s", async name => {
  mockConnection.wallet = name ? {name} : undefined;
  render(dialog(first, "first", 3n));
  await screen.findByText("537 tCKB, 37 QAUDT");
  expect(joyId()).toBeNull();
  expect(document.querySelector('svg image[href="/assets/revamp/wallet.png"]')).toBeInTheDocument();
  expect(screen.getByRole("link")).toHaveAttribute("href", "/revamp/campaign/campaign/funding?native=200&token=6");
});

it.each([
  [163n, "One wallet cell must cover"],
  [263n, "Not enough tCKB for the network fee"],
] as const)("distinguishes a fragmented balance from a fee shortfall with a largest cell of %s", async (largest, message) => {
  read.mockResolvedValue({...wallet, native:263n*ckb, largest:largest*ckb});
  render(dialog());
  expect(await screen.findByRole("alert")).toHaveTextContent(message);
  expect(screen.queryByRole("link")).toBeNull();
});

it("recomputes storage and the deposit link when the existing tokens cover just one submission", async () => {
  const plan = planApprovalFunding({native:100n*ckb, token:5n}, {native:0n, token:5n}, 73n*ckb, 1, 2);
  render(<ReviewFundingDialog plan={plan} signer={first} actor="first" campaignTypeId="campaign" onTopUp={jest.fn()}/>);
  const token = screen.getByLabelText("Reward top-up (QAUDT)");
  expect(await screen.findByText("Storage · 154 tCKB")).toBeVisible();
  fireEvent.change(token, {target:{value:"0"}});
  expect(screen.queryByText("Storage · 154 tCKB")).toBeNull();
  expect(screen.getByRole("link")).toHaveAttribute("href", "/revamp/campaign/campaign/funding?native=200");
  fireEvent.change(token, {target:{value:"1"}});
  expect(screen.getByText("Storage · 154 tCKB")).toBeVisible();
  expect(screen.getByRole("link")).toHaveAttribute("href", "/revamp/campaign/campaign/funding?native=200&token=1");
});

it("drops the link and balance on disconnect until a fresh wallet read", async () => {
  const page = render(dialog());
  await screen.findByRole("link");
  mockConnection.signerInfo = undefined;
  page.rerender(dialog());
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.getByRole("alert")).toHaveTextContent("The reviewing wallet changed");
  expect(read).toHaveBeenCalledTimes(1);
  mockConnection.signerInfo = {signer:first};
  page.rerender(dialog());
  await screen.findByRole("link");
  expect(read).toHaveBeenCalledTimes(2);
});

it("drops a stale balance when the connector changes before the review data catches up", async () => {
  let release!: (value: typeof wallet) => void;
  read.mockReturnValueOnce(new Promise(resolve => {release = resolve;})).mockResolvedValue(other);
  const page = render(dialog());
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  const stillCurrent = read.mock.calls[0][2];
  mockConnection.signerInfo = {signer:second};
  mockConnection.wallet = {name:"MetaMask"};
  page.rerender(dialog());
  expect(stillCurrent()).toBe(false);
  expect(screen.getByText("The reviewing wallet changed.")).toBeVisible();
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.queryByRole("button", {name:"Copy wallet address"})).toBeNull();
  page.rerender(dialog(second, "second"));
  await screen.findByText("608 tCKB");
  await act(async () => release(wallet));
  expect(screen.getByText("ckt1…7h8z")).toBeVisible();
  expect(screen.queryByTitle(wallet.address)).toBeNull();
  expect(joyId()).toBeNull();
});

it("isolates pending clipboard results and failed reads across account changes and retries", async () => {
  let release!: () => void;
  writeText.mockReturnValueOnce(new Promise(resolve => {release = resolve;}));
  const page = render(dialog());
  await screen.findByText("537 tCKB");
  fireEvent.click(copy());
  read.mockRejectedValueOnce(Error("Balance unavailable")).mockResolvedValue(other);
  page.rerender(dialog(first, "another-lock"));
  expect(screen.queryByTitle(wallet.address)).toBeNull();
  expect(screen.queryByRole("link")).toBeNull();
  await screen.findByText("Balance unavailable");
  expect(joyId()).toBeNull();
  fireEvent.click(screen.getByRole("button", {name:"Retry balance check"}));
  await screen.findByText("608 tCKB");
  await act(async () => release());
  expect(screen.queryByText("Copied")).toBeNull();
  writeText.mockRejectedValueOnce(Error("Clipboard denied"));
  fireEvent.click(copy());
  await screen.findByText("Copy failed");
  expect(writeText).toHaveBeenLastCalledWith(other.address);
});
