import "@testing-library/jest-dom";
import {act, fireEvent, render, screen, waitFor} from "@testing-library/react";
import type {ReactNode} from "react";
import {beginTelegramLogin, openTelegramLogin} from "@/lib/revamp/hosted-telegram";
import * as tx from "@/lib/revamp/qa-onboarding-transactions";
import {QaIdentityPage} from "../qa-identity-page";
import {readTelegramReceipt, updateReceipt} from "../qa-telegram-login-receipts";

const mockCheck = jest.fn();
const mockRegister = jest.fn();
jest.mock("@/lib/providers/pending-transaction-provider", () => ({
  usePendingTransactions: () => ({register: mockRegister}),
}));
const mockInvalidate = jest.fn();
const mockAccount = jest.fn();
const mockSigner = {client: {addressPrefix:"ckt"}};
jest.mock("@ckb-ccc/connector-react", () => ({ccc:{
  ...jest.requireActual("@ckb-ccc/core"), useCcc:() => ({}), useSigner:() => mockSigner,
}}));
jest.mock("@/lib/providers/protocol-provider", () => ({useProtocol:() => ({protocolCell:{}})}));
jest.mock("@tanstack/react-query", () => ({useQueryClient:() => ({invalidateQueries:mockInvalidate})}));
jest.mock("@/lib/revamp/use-header-account", () => ({useHeaderAccount:() => mockAccount()}));
jest.mock("../site-shell", () => ({RevampSiteShell:({children}:{children:ReactNode}) => <>{children}</>}));
jest.mock("@/lib/revamp/hosted-telegram", () => ({beginTelegramLogin:jest.fn(), openTelegramLogin:jest.fn()}));
jest.mock("@/lib/revamp/qa-onboarding-transactions", () => ({
  prepareQaTelegramBinding:jest.fn(), signQaOnboarding:jest.fn(), cosignQaTelegramBinding:jest.fn(),
  submitQaOnboarding:jest.fn(), restoreQaOnboarding:jest.fn(), confirmQaOnboarding:jest.fn(),
}));

type Plan = tx.QaOnboardingPlan;
const hash = (n: string) => ("0x" + n.repeat(64)) as Plan["lockHash"];
const wallet = hash("1");
const other = hash("2");
const tag = "5711223344556677889";
const account = {isConnected:true, verified:false, lockHash:wallet, verificationHref:"/revamp/profile/identity", refreshVerification:mockCheck};
const begin = jest.mocked(beginTelegramLogin);
const open = jest.mocked(openTelegramLogin);
const prepare = jest.mocked(tx.prepareQaTelegramBinding);
const sign = jest.mocked(tx.signQaOnboarding);
const cosign = jest.mocked(tx.cosignQaTelegramBinding);
const submit = jest.mocked(tx.submitQaOnboarding);
const restore = jest.mocked(tx.restoreQaOnboarding);
const confirm = jest.mocked(tx.confirmQaOnboarding);
const loginLabel = "Log in with Telegram";
const proof = () => ({chatTag:tag,proof:"memory-only-proof",expiresAt:Date.now()+60_000});
const draft: Plan = {
  telegramTag:tag, mode:"update", lockHash:wallet, address:"ckt1wallet", requiresAdmin:true,
  name:"", avatar:"", previousName:null, phase:"preview", transactionHex:"0xaa", transactionHash:hash("3"),
  adminRefundShannons:"15000000000", storageShannons:"125000000", feeShannons:"2758",
};
const member: Plan = {...draft, phase:"owner-signed", transactionHex:"0xbb"};
const signed: Plan = {...draft, phase:"signed", transactionHex:"0xcc"};
const attempted: Plan = {...signed, phase:"broadcast-attempted"};
const ready = async (name:string) => {
  const button = await screen.findByRole("button",{name});
  await waitFor(() => expect(button).toBeEnabled());
  return button;
};
const click = async (name:string) => {
  const button = await ready(name);
  await act(async () => {fireEvent.click(button);});
};

beforeEach(() => {
  jest.resetAllMocks();
  localStorage.clear();
  mockAccount.mockReturnValue(account);
  begin.mockResolvedValue({clientId:42, nonce:"private-nonce", expiresAt:Date.now()+60_000});
  open.mockResolvedValue(proof());
  prepare.mockResolvedValue(draft);
  sign.mockResolvedValue(member);
  cosign.mockResolvedValue(signed);
  submit.mockImplementation(async (_signer, _plan, _guard, save) => {
    save(attempted);
    expect(readTelegramReceipt(wallet)).toEqual(attempted);
    return attempted;
  });
  confirm.mockResolvedValue({status:"confirmed", message:"Linked"});
});

it("opens Telegram directly on click, reviews costs separately and confirms without another signature", async () => {
  render(<QaIdentityPage />);
  const button = await ready(loginLabel);
  expect(begin).toHaveBeenCalledWith(wallet);
  expect(open).not.toHaveBeenCalled();
  expect(screen.queryByText("Unverified")).toBeNull();
  expect(screen.getByText("Sign in to Telegram, then confirm the link in your wallet.")).toBeVisible();
  await act(async () => {
    fireEvent.click(button);
    expect(open).toHaveBeenCalledWith(wallet, expect.objectContaining({nonce:"private-nonce"}));
  });
  expect(await screen.findByText("ckt1wallet")).toBeVisible();
  expect(screen.getByText("1.25 tCKB")).toBeVisible();
  expect(screen.getByText("0.00002758 tCKB")).toBeVisible();
  expect(sign).not.toHaveBeenCalled();
  expect(screen.queryByRole("progressbar")).toBeNull();
  expect(mockRegister).not.toHaveBeenCalled();
  expect(localStorage.length).toBe(0);
  const review = await ready("Continue to wallet");
  await act(async () => {fireEvent.click(review); fireEvent.click(review);});
  await ready("Check confirmation");
  expect(sign).toHaveBeenCalledTimes(1);
  expect(cosign).toHaveBeenCalledWith(mockSigner, member, proof().proof, expect.any(Function));
  expect(submit).toHaveBeenCalledTimes(1);
  expect(mockRegister).toHaveBeenCalledWith(attempted.transactionHash, {label:"Link Telegram"});
  expect(JSON.stringify(localStorage)).not.toMatch(/memory-only-proof|private-nonce/);
  expect(mockCheck).not.toHaveBeenCalled();
  confirm.mockResolvedValueOnce({status:"pending",message:"4 of 6 confirmations on CKB."});
  await click("Check confirmation");
  expect(await screen.findByText(/4 of 6/)).toBeVisible();
  await click("Check confirmation");
  expect(await screen.findByText("Verified")).toBeVisible();
  expect(mockCheck).toHaveBeenCalledTimes(1);
  expect(readTelegramReceipt(wallet)).toBeUndefined();
  expect(sign).toHaveBeenCalledTimes(1);
  expect(submit).toHaveBeenCalledTimes(1);
});

it("shows a retry after a cancelled popup, and never opens a popup or wallet on retry", async () => {
  open.mockRejectedValueOnce(Error("Login cancelled"));
  render(<QaIdentityPage />);
  await click(loginLabel);
  expect(await screen.findByRole("alert")).toHaveTextContent("Login cancelled");
  await click("Retry");
  await ready(loginLabel);
  expect(begin).toHaveBeenCalledTimes(2);
  expect(open).toHaveBeenCalledTimes(1);
  expect(prepare).not.toHaveBeenCalled();
  expect(sign).not.toHaveBeenCalled();
});

it("never uses a result from a wallet that was disconnected while the login popup was open", async () => {
  let finish!: (value: ReturnType<typeof proof>) => void;
  open.mockReturnValueOnce(new Promise(resolve => {finish=resolve;}));
  const view = render(<QaIdentityPage />);
  await click(loginLabel);
  mockAccount.mockReturnValue({...account, lockHash:other});
  view.rerender(<QaIdentityPage />);
  await ready(loginLabel);
  expect(begin).toHaveBeenLastCalledWith(other);
  await act(async () => finish(proof()));
  expect(prepare).not.toHaveBeenCalled();
  expect(sign).not.toHaveBeenCalled();
});

it("keeps a late signature with its original wallet, without submitting for the new wallet", async () => {
  let finish!: (value:Plan) => void;
  sign.mockReturnValueOnce(new Promise(resolve => {finish=resolve;}));
  const view = render(<QaIdentityPage />);
  await click(loginLabel);
  await click("Continue to wallet");
  await waitFor(() => expect(sign).toHaveBeenCalledTimes(1));
  mockAccount.mockReturnValue({...account, lockHash:other});
  view.rerender(<QaIdentityPage />);
  await ready(loginLabel);
  await act(async () => finish(member));
  expect(readTelegramReceipt(wallet)).toEqual(member);
  expect(readTelegramReceipt(other)).toBeUndefined();
  expect(cosign).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
});

it("retries a transient service failure with the same in-memory proof and no new login or signature", async () => {
  cosign.mockRejectedValueOnce(Error("Verification failed"));
  render(<QaIdentityPage />);
  await click(loginLabel);
  await click("Continue to wallet");
  expect(await screen.findByRole("alert")).toHaveTextContent("Verification failed");
  expect(mockRegister).not.toHaveBeenCalled();
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "2");
  expect(readTelegramReceipt(wallet)).toEqual(member);
  await click("Retry verification");
  await ready("Check confirmation");
  expect(open).toHaveBeenCalledTimes(1);
  expect(sign).toHaveBeenCalledTimes(1);
  expect(cosign).toHaveBeenCalledTimes(2);
  expect(cosign).toHaveBeenLastCalledWith(mockSigner,member,proof().proof,expect.any(Function));
  expect(submit).toHaveBeenCalledTimes(1);
});

it("re-authenticates when a proof expires during the wallet request and never asks for another signature", async () => {
  const expiring = proof();
  open.mockResolvedValueOnce(expiring);
  sign.mockImplementationOnce(async () => {expiring.expiresAt = Date.now()-1; return member;});
  render(<QaIdentityPage />);
  await click(loginLabel);
  await click("Continue to wallet");
  expect(await screen.findByRole("alert")).toHaveTextContent("Your signature is saved");
  expect(readTelegramReceipt(wallet)).toEqual(member);
  expect(cosign).not.toHaveBeenCalled();
  await click("Retry");
  await click(loginLabel);
  await click("Continue submission");
  await ready("Check confirmation");
  expect(open).toHaveBeenCalledTimes(2);
  expect(sign).toHaveBeenCalledTimes(1);
  expect(cosign).toHaveBeenCalledTimes(1);
});

it("recovers a saved wallet signature only after logging back in as the same Telegram user", async () => {
  cosign.mockRejectedValueOnce(Error("Verification failed"));
  const view = render(<QaIdentityPage />);
  await click(loginLabel);
  await click("Continue to wallet");
  expect(await screen.findByRole("alert")).toHaveTextContent("Verification failed");
  expect(readTelegramReceipt(wallet)).toEqual(member);
  view.unmount();
  render(<QaIdentityPage />);
  await ready(loginLabel);
  expect(restore).toHaveBeenCalledWith(mockSigner.client,member);
  open.mockResolvedValueOnce({...proof(),chatTag:"6711223344556677889"});
  await click(loginLabel);
  expect(await screen.findByRole("alert")).toHaveTextContent(/same Telegram account/);
  expect(cosign).toHaveBeenCalledTimes(1);
  await click("Retry");
  await click(loginLabel);
  await click("Continue submission");
  await ready("Check confirmation");
  expect(sign).toHaveBeenCalledTimes(1);
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(submit).toHaveBeenCalledTimes(1);
});

it("does not submit a signed receipt on restore and never rebroadcasts after a network failure", async () => {
  updateReceipt(draft, signed);
  submit.mockImplementationOnce(async (_wallet, _plan, _guard, save) => {
    save(attempted);
    throw Error("Connection lost");
  });
  const view = render(<QaIdentityPage />);
  await ready("Continue submission");
  expect(submit).not.toHaveBeenCalled();
  await click("Continue submission");
  expect(await screen.findByRole("alert")).toHaveTextContent("Connection lost");
  expect(readTelegramReceipt(wallet)).toEqual(attempted);
  view.unmount();
  mockAccount.mockReturnValue({...account, verified:true, verificationHref:null});
  render(<QaIdentityPage />);
  await click("Check confirmation");
  expect(confirm).toHaveBeenCalledWith(mockSigner.client,attempted);
  expect(await screen.findByText("Verified")).toBeVisible();
  expect(submit).toHaveBeenCalledTimes(1);
  expect(sign).not.toHaveBeenCalled();
  expect(begin).not.toHaveBeenCalled();
});

it("rechecks a proven conflict on explicit archive and never signs a replacement automatically", async () => {
  updateReceipt(draft,member);
  restore.mockResolvedValue({conflict:hash("4"),role:"Funding"});
  render(<QaIdentityPage />);
  await click("Archive receipt");
  await ready(loginLabel);
  expect(restore).toHaveBeenCalledTimes(2);
  expect(readTelegramReceipt(wallet)).toBeUndefined();
  expect(JSON.stringify(localStorage)).toContain(hash("4"));
  expect(open).not.toHaveBeenCalled();
  expect(sign).not.toHaveBeenCalled();
});

it("fails closed when another tab saves a receipt during review", async () => {
  render(<QaIdentityPage />);
  await click(loginLabel);
  await ready("Continue to wallet");
  updateReceipt(draft, signed);
  await click("Continue to wallet");
  expect(await screen.findByRole("alert")).toHaveTextContent(/Another tab/);
  expect(sign).not.toHaveBeenCalled();
  expect(readTelegramReceipt(wallet)).toEqual(signed);
});
