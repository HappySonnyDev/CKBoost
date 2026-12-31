import {act, fireEvent, render, screen} from "@testing-library/react";
import {ccc} from "@ckb-ccc/connector-react";
import QaUdtFaucet from "./qaudt-faucet";
import {prepareFaucet, readConfirmation, readFaucet, submitFaucet} from "./faucet-model";
import {AMOUNT, BATCH, CELL_CKB, FEE} from "./faucet-config";

const hash = ("0x" + "12".repeat(32)) as ccc.Hex;
const mockClient = {addressPrefix: "ckt"};
const mockOpen = jest.fn();
const mockRegister = jest.fn();
const mockProtocol = {};
let mockRole: "owner" | "other" | "disconnected";
let mockReplaced: () => void;
const mockSigner = {
  client: mockClient,
  getRecommendedAddressObj: async () => {
    const role = mockRole;
    return {script: {hash: () => role}, toString: () => "ckt1" + role};
  },
  onReplaced: (fn: () => void) => { mockReplaced = fn; },
};
jest.mock("@ckb-ccc/connector-react", () => ({ccc: {
  ...jest.requireActual("@ckb-ccc/core"),
  useCcc: () => ({client: mockClient, open: mockOpen}),
  useSigner: () => mockRole === "disconnected" ? undefined : mockSigner,
}}));
jest.mock("@/lib/providers/protocol-provider", () => ({useProtocol: () => ({protocolCell: mockProtocol})}));
jest.mock("@/lib/providers/pending-transaction-provider", () => ({usePendingTransactions: () => ({register: mockRegister})}));
jest.mock("@/components/revamp/site-shell", () => ({RevampSiteShell: ({children}: {children: React.ReactNode}) => children}));
jest.mock("./faucet-model", () => ({
  faucetRole: (address: ccc.Address) => address.script.hash(),
  prepareFaucet: jest.fn(), readFaucet: jest.fn(), readConfirmation: jest.fn(), submitFaucet: jest.fn(),
}));

function stock(claims: number, confirmations = 6) {
  jest.mocked(readFaucet).mockResolvedValue({
    available: BigInt(claims) * AMOUNT, pool: claims ? {} as ccc.Cell : undefined, confirmations,
  });
}
async function click(label: string) {
  const button = await screen.findByRole("button", {name: label});
  await act(async () => { fireEvent.click(button); });
}
async function signClaim() {
  await click("Review claim");
  await click("Continue to wallet");
}

beforeEach(() => {
  sessionStorage.clear();
  jest.resetAllMocks();
  mockRole = "other";
  stock(2);
  jest.mocked(readConfirmation).mockResolvedValue(2);
  jest.mocked(prepareFaucet).mockImplementation(async (_signer, _protocol, action = "fund") => ({
    action, hash, fee: FEE, changeAmount: action === "fund" ? 63n : 0n, changeCapacity: 22000000000n,
    storage: (action === "fund" ? CELL_CKB : 144n) * 100000000n,
    address: action === "fund" ? "ckt1contract" : "ckt1" + mockRole,
  }));
  jest.mocked(submitFaucet).mockImplementation(async (_s, _p, review, _current, progress, broadcast) => {
    progress("wallet");
    progress("submit");
    broadcast?.(review.hash);
    return review.hash;
  });
});

test("stock is public but connecting a wallet never initiates a claim", async () => {
  mockRole = "disconnected";
  render(<QaUdtFaucet/>);
  await screen.findByText(`${AMOUNT * 2n} QAUDT left · 2 claims available`);
  await click("Connect wallet to claim");
  expect(mockOpen).toHaveBeenCalledTimes(1);
  expect(screen.queryByText("Review claim")).toBeNull();
  expect(prepareFaucet).not.toHaveBeenCalled();
  expect(submitFaucet).not.toHaveBeenCalled();
});

test("only Account 1 can review an empty faucet deposit, with full amount, contract, fee and change", async () => {
  stock(0);
  render(<QaUdtFaucet/>);
  await screen.findByText(/Out of tokens/);
  await screen.findByText("ckt1other");
  expect(screen.queryByRole("button", {name: /^Review/})).toBeNull();
  mockRole = "owner";
  act(() => mockReplaced());
  await click("Review deposit");
  await screen.findByText("ckt1contract");
  expect(prepareFaucet).toHaveBeenCalledWith(mockSigner, mockProtocol, "fund");
  expect(screen.getByText("ckt1owner")).toBeInTheDocument();
  expect(screen.getByText(`${BigInt(BATCH)*AMOUNT} QAUDT · ${CELL_CKB} tCKB`)).toBeInTheDocument();
  expect(screen.getByText(`${Number(FEE)/1e8} tCKB`)).toBeInTheDocument();
  expect(screen.getByText("63 QAUDT")).toBeInTheDocument();
  expect(screen.getByText("220 tCKB")).toBeInTheDocument();
  expect(submitFaucet).not.toHaveBeenCalled();
  await click("Continue to wallet");
  await screen.findByText(/Confirming deposit on Testnet… 2 of 6/);
  expect(mockRegister).toHaveBeenCalledWith(hash, {label: "Fund QAUDT faucet"});
});

test("a funded pool makes the owner a claimant too, and invalidates a prepared deposit", async () => {
  mockRole = "owner";
  stock(0);
  render(<QaUdtFaucet/>);
  await click("Review deposit");
  await screen.findByText("Continue to wallet");
  stock(1);
  await click("Refresh");
  await screen.findByText("Review claim");
  expect(screen.queryByText("Continue to wallet")).toBeNull();
  expect(screen.queryByText("Review deposit")).toBeNull();
  expect(submitFaucet).not.toHaveBeenCalled();
});

test("unreadable and unconfirmed balances do not authorize a claim", async () => {
  jest.mocked(readFaucet).mockRejectedValueOnce(new Error("offline"));
  stock(1, 5);
  render(<QaUdtFaucet/>);
  await screen.findByText(/Could not check the faucet/);
  expect(screen.queryByText("Review claim")).toBeNull();
  await click("Refresh");
  await screen.findByText(/Confirming faucet balance… 5 of 6/);
  expect(screen.queryByText("Review claim")).toBeNull();
  stock(1);
  await click("Refresh");
  await screen.findByText(`${AMOUNT} QAUDT left · 1 claim available`);
  await screen.findByText("Review claim");
});

test("ordinary wallets review the recipient, storage, fee and change before explicitly signing", async () => {
  render(<QaUdtFaucet/>);
  await click("Review claim");
  await screen.findByText("Continue to wallet");
  expect(prepareFaucet).toHaveBeenCalledWith(mockSigner, mockProtocol, "claim");
  expect(screen.getByText("ckt1other")).toBeInTheDocument();
  expect(screen.getByText("144 tCKB")).toBeInTheDocument();
  expect(screen.getByText(`${Number(FEE)/1e8} tCKB`)).toBeInTheDocument();
  expect(screen.getByText("220 tCKB")).toBeInTheDocument();
  expect(submitFaucet).not.toHaveBeenCalled();
  await click("Continue to wallet");
  await screen.findByText(/Confirming claim on Testnet… 2 of 6/);
  expect(screen.getByText("Confirm on CKB").closest("li")).toHaveAttribute("aria-current", "step");
  expect(screen.getByText(/View claim/)).toHaveAttribute("href", `https://pudge.explorer.nervos.org/transaction/${hash}`);
  expect(mockRegister).toHaveBeenCalledWith(hash, {label: "Claim QAUDT"});
});

test("after confirmation the same wallet can initiate a new claim while stock remains", async () => {
  render(<QaUdtFaucet/>);
  await signClaim();
  await screen.findByText(/2 of 6 confirmations/);
  stock(1);
  jest.mocked(readConfirmation).mockResolvedValue(6);
  await click("Check status");
  await screen.findByText(/Claim confirmed on CKB Testnet/);
  await screen.findByText(/1 claim available/);
  expect(submitFaucet).toHaveBeenCalledTimes(1);
  await click("Back to faucet");
  await signClaim();
  await screen.findByText(/Claim confirmed on CKB Testnet/);
  expect(prepareFaucet).toHaveBeenCalledTimes(2);
  expect(submitFaucet).toHaveBeenCalledTimes(2);
});

test("rejection before broadcast allows a fresh review with no pending transaction", async () => {
  jest.mocked(submitFaucet).mockRejectedValueOnce(new Error("User rejected the signature"));
  render(<QaUdtFaucet/>);
  await signClaim();
  await screen.findByText("Signature canceled in your wallet.");
  expect(screen.getByText("Review claim")).toBeInTheDocument();
  expect(readConfirmation).not.toHaveBeenCalled();
  expect(mockRegister).not.toHaveBeenCalled();
});

test("a lost response after signing survives reload and checks the original hash without another signature", async () => {
  jest.mocked(submitFaucet).mockImplementationOnce(async (_s, _p, review, _current, progress, broadcast) => {
    progress("submit");
    broadcast?.(review.hash);
    throw new Error("Connection interrupted.");
  });
  const page = render(<QaUdtFaucet/>);
  await signClaim();
  await screen.findByText(/broadcast response was interrupted/);
  await screen.findByText(/2 of 6 confirmations/);
  page.unmount();
  stock(0);
  render(<QaUdtFaucet/>);
  await screen.findByText(/Confirming claim on Testnet… 2 of 6/);
  expect(readConfirmation).toHaveBeenLastCalledWith(mockClient, hash);
  expect(screen.queryByText("Review claim")).toBeNull();
  jest.mocked(readConfirmation).mockResolvedValue(6);
  await click("Check status");
  await screen.findByText(/Claim confirmed/);
  expect(submitFaucet).toHaveBeenCalledTimes(1);
});

test("receipts are scoped to the connected account and distinguish deposits from claims after reload", async () => {
  mockRole = "owner";
  stock(0);
  const page = render(<QaUdtFaucet/>);
  await click("Review deposit");
  await click("Continue to wallet");
  await screen.findByText(/Confirming deposit on Testnet… 2 of 6/);
  page.unmount();
  mockRole = "other";
  stock(2);
  render(<QaUdtFaucet/>);
  await screen.findByText("Review claim");
  expect(screen.queryByText(/View deposit/)).toBeNull();
  mockRole = "owner";
  act(() => mockReplaced());
  await screen.findByText(/Confirming deposit on Testnet… 2 of 6/);
  expect(submitFaucet).toHaveBeenCalledTimes(1);
});

test("replacing the wallet during a signature cancels submission and hides the old review", async () => {
  jest.mocked(submitFaucet).mockImplementation(async (_s, _p, _r, _current, progress) => {
    progress("wallet");
    return new Promise(() => {});
  });
  render(<QaUdtFaucet/>);
  await signClaim();
  await screen.findByText("Sign in your wallet");
  const current = jest.mocked(submitFaucet).mock.calls[0][3];
  expect(current()).toBe(true);
  mockRole = "owner";
  act(() => mockReplaced());
  expect(current()).toBe(false);
  await screen.findByText("ckt1owner");
  expect(screen.queryByText("Continue to wallet")).toBeNull();
  expect(mockRegister).not.toHaveBeenCalled();
});
