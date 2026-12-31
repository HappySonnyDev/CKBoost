import {act, fireEvent, render, screen, waitFor} from "@testing-library/react";
import QaUdtFaucet from "./qaudt-faucet";
import {prepareFaucet, readFaucet, submitFaucet, type FaucetReview} from "./faucet-model";

let mockRole: "owner" | "recipient" | "other";
let mockConnected: boolean;
let mockReplaced: () => void;
const mockClient = {};
const mockSigner = {
  client: mockClient,
  getRecommendedAddressObj: async () => mockRole,
  onReplaced: (fn: () => void) => { mockReplaced = fn; },
};
const mockOpen = jest.fn();
const mockRegister = jest.fn();
jest.mock("@ckb-ccc/connector-react", () => ({ccc: {
  useCcc: () => ({open: mockOpen, client: mockClient}),
  useSigner: () => mockConnected ? mockSigner : undefined,
  fixedPointToString: (n: bigint) => String(Number(n) / 1e8),
}}));
jest.mock("@/lib/providers/protocol-provider", () => ({useProtocol: () => ({protocolCell: {}})}));
jest.mock("@/lib/providers/pending-transaction-provider", () => ({usePendingTransactions: () => ({register: mockRegister})}));
jest.mock("@/components/revamp/site-shell", () => ({RevampSiteShell: ({children}: {children: React.ReactNode}) => children}));
jest.mock("@/components/revamp/signing-progress", () => ({SigningProgress: ({stage}: {stage: string}) => <p>{stage}</p>}));
jest.mock("./faucet-model", () => ({
  AMOUNT: 100n, GRANT_CKB: 269n, RECIPIENT_ADDRESS: "ckt1recipient",
  faucetRole: (role: string) => role, prepareFaucet: jest.fn(), readFaucet: jest.fn(), submitFaucet: jest.fn(),
}));

beforeEach(() => {
  jest.resetAllMocks();
  mockConnected = true;
  mockRole = "recipient";
  jest.mocked(readFaucet).mockResolvedValue({state: "ready"});
  jest.mocked(prepareFaucet).mockResolvedValue({action: "claim", fee: 1000n} as FaucetReview);
});

test("disconnected and uninvited wallets cannot read or sign", async () => {
  mockConnected = false;
  const {rerender} = render(<QaUdtFaucet/>);
  fireEvent.click(screen.getByText("Connect wallet"));
  expect(mockOpen).toHaveBeenCalledTimes(1);
  mockConnected = true;
  mockRole = "other";
  rerender(<QaUdtFaucet/>);
  await screen.findByText(/no allocation/);
  expect(readFaucet).not.toHaveBeenCalled();
  expect(screen.queryByText("ckt1recipient")).toBeNull();
  expect(submitFaucet).not.toHaveBeenCalled();
});

test("funding review shows the recipient, storage, fee and change without opening the wallet", async () => {
  mockRole = "owner";
  jest.mocked(readFaucet).mockResolvedValue({state: "unfunded"});
  jest.mocked(prepareFaucet).mockResolvedValue({
    action: "fund", fee: 2000n, changeAmount: 658n, changeCapacity: 17299998000n,
  } as FaucetReview);
  render(<QaUdtFaucet/>);
  fireEvent.click(await screen.findByText("Review deposit"));
  await screen.findByText("Continue to wallet");
  expect(screen.getByText("ckt1recipient")).toBeInTheDocument();
  expect(screen.getByText("269 tCKB")).toBeInTheDocument();
  expect(screen.getByText("0.00002 tCKB")).toBeInTheDocument();
  expect(screen.getByText(/658 QAUDT/)).toBeInTheDocument();
  expect(submitFaucet).not.toHaveBeenCalled();
});

test("only explicit confirmation signs once and pending status checks never sign again", async () => {
  jest.mocked(submitFaucet).mockResolvedValue("0x1111");
  render(<QaUdtFaucet/>);
  fireEvent.click(await screen.findByText("Review claim"));
  const button = await screen.findByText("Continue to wallet");
  expect(submitFaucet).not.toHaveBeenCalled();
  jest.mocked(readFaucet).mockResolvedValue({state: "claiming", confirmations: 3, hash: "0x1111"});
  fireEvent.click(button);
  await screen.findByText(/3 of 6 confirmations/);
  expect(mockRegister).toHaveBeenCalledTimes(1);
  jest.mocked(readFaucet).mockResolvedValue({state: "claimed", hash: "0x1111"});
  fireEvent.click(screen.getByText("Check status"));
  await screen.findByText(/Claim complete/);
  expect(submitFaucet).toHaveBeenCalledTimes(1);
  expect(screen.queryByText("Review claim")).toBeNull();
});

test("replacing an account during a signature cancels submission and hides the old review", async () => {
  jest.mocked(submitFaucet).mockImplementation(async (_s, _p, _r, _current, progress) => {
    progress("wallet");
    return new Promise(() => {});
  });
  render(<QaUdtFaucet/>);
  fireEvent.click(await screen.findByText("Review claim"));
  fireEvent.click(await screen.findByText("Continue to wallet"));
  await waitFor(() => expect(submitFaucet).toHaveBeenCalled());
  const current = jest.mocked(submitFaucet).mock.calls[0][3];
  expect(current()).toBe(true);
  mockRole = "other";
  act(() => mockReplaced());
  expect(current()).toBe(false);
  await screen.findByText(/no allocation/);
  expect(screen.queryByText("Continue to wallet")).toBeNull();
});

test("an ambiguous submission only offers a read and finds the original claim", async () => {
  jest.mocked(submitFaucet).mockRejectedValue(new Error("Connection interrupted."));
  render(<QaUdtFaucet/>);
  fireEvent.click(await screen.findByText("Review claim"));
  fireEvent.click(await screen.findByText("Continue to wallet"));
  await screen.findByText("Connection interrupted.");
  expect(screen.queryByText("Review claim")).toBeNull();
  jest.mocked(readFaucet).mockResolvedValue({state: "claimed", hash: "0x1111"});
  fireEvent.click(screen.getByText("Check status"));
  await screen.findByText(/Claim complete/);
  expect(submitFaucet).toHaveBeenCalledTimes(1);
});

test("a recipient can check back after funding without ever seeing a deposit action", async () => {
  jest.mocked(readFaucet).mockResolvedValueOnce({state: "unfunded"});
  render(<QaUdtFaucet/>);
  await screen.findByText(/waiting for funding/);
  expect(screen.queryByText("Review deposit")).toBeNull();
  fireEvent.click(screen.getByText("Check status"));
  await screen.findByText("Review claim");
  expect(prepareFaucet).not.toHaveBeenCalled();
});

test("switching from issuer to recipient discards the issuer's prepared deposit", async () => {
  mockRole = "owner";
  jest.mocked(readFaucet).mockResolvedValueOnce({state: "unfunded"});
  jest.mocked(prepareFaucet).mockResolvedValue({action: "fund", fee: 5000n} as FaucetReview);
  render(<QaUdtFaucet/>);
  fireEvent.click(await screen.findByText("Review deposit"));
  await screen.findByText("Continue to wallet");
  mockRole = "recipient";
  act(() => mockReplaced());
  expect(screen.queryByText("Continue to wallet")).toBeNull();
  await screen.findByText("Review claim");
  expect(screen.queryByText("Network fee")).toBeNull();
  expect(submitFaucet).not.toHaveBeenCalled();
});
