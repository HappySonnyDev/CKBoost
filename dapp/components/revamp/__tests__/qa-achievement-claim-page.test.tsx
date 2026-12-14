import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QaAchievementClaimPage } from "../qa-achievement-claim-page";
import * as claim from "@/lib/revamp/qa-achievements-claim-transactions";

const ADMIN = "0xf3da4d6310b03c2c62f3ce5d6b1573da3432549b7e2faa78d84e4a6e7b245192";
const CONTRIBUTOR = "0x36495d2ce662042a50ff73e1be89227fa05ea044d84b954041e119d4a11e338b";
const ADDRESS = "ckt1qrejnmlar3r452tcg57gvq8patctcgy8acync0hxfnyka35ywafvkqgjrmks598gejx4lq0z4q4tcn50wz78wt2yqqsjgp89";
let mockLock = ADMIN;
let mockSigner = { getRecommendedAddressObj: async () => ({ script: { hash: () => mockLock } }) };
let mockReceipt: claim.QaAchievementClaimReceipt | null = null;
const mockClient = {}, mockOpen = jest.fn();
jest.mock("@ckb-ccc/connector-react", () => ({ ccc: {
  ...jest.requireActual("@ckb-ccc/core"), useSigner: () => mockSigner,
  useCcc: () => ({ client: mockClient, open: mockOpen }),
} }));
jest.mock("@/lib/revamp/qa-achievements-claim-transactions", () => ({
  prepareQaAchievementClaim: jest.fn(), signQaAchievementClaimAdmin: jest.fn(),
  signQaAchievementClaimContributor: jest.fn(), broadcastQaAchievementClaim: jest.fn(),
  checkQaAchievementClaim: jest.fn(), readQaAchievementClaimReceipt: () => mockReceipt,
}));
const prepared = {
  targetAddress: ADDRESS, targetLockHash: CONTRIBUTOR, transactionHash: "0xclaim",
  userTypeHash: "0xqa-user", achievementTypeHash: "0xdefinition", feeShannons: "2000", storageIncreaseShannons: "5600000000",
} as unknown as claim.QaAchievementClaimPrepared;
const saved = (phase: claim.QaAchievementClaimReceipt["phase"]) => ({ ...prepared, phase }) as unknown as claim.QaAchievementClaimReceipt;

beforeEach(() => {
  mockLock = ADMIN; mockSigner = { getRecommendedAddressObj: async () => ({ script: { hash: () => mockLock } }) };
  mockReceipt = null; jest.clearAllMocks();
  jest.mocked(claim.prepareQaAchievementClaim).mockResolvedValue(prepared);
  jest.mocked(claim.signQaAchievementClaimAdmin).mockImplementation(async () => (mockReceipt = saved("admin-signed")));
  jest.mocked(claim.signQaAchievementClaimContributor).mockImplementation(async () => (mockReceipt = saved("contributor-signed")));
  jest.mocked(claim.broadcastQaAchievementClaim).mockImplementation(async () => (mockReceipt = saved("broadcast-attempted")));
});

test("mount does not prepare, sign or submit; wrong wallet cannot authorize", async () => {
  mockLock = CONTRIBUTOR;
  render(<QaAchievementClaimPage />);
  expect(screen.getByRole("button", { name: "Review claim" })).toBeDisabled();
  await screen.findByText(/Connect Account 1/);
  expect(claim.prepareQaAchievementClaim).not.toHaveBeenCalled();
  expect(claim.signQaAchievementClaimAdmin).not.toHaveBeenCalled();
  expect(claim.broadcastQaAchievementClaim).not.toHaveBeenCalled();
});

test("explicit review checks eligibility; admin signature is saved without broadcasting", async () => {
  render(<QaAchievementClaimPage />);
  await waitFor(() => expect(screen.getByRole("button", { name: "Review claim" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Review claim" }));
  await screen.findByLabelText("Claim review");
  expect(screen.getByText("56 tCKB")).toBeInTheDocument();
  expect(claim.signQaAchievementClaimAdmin).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Sign admin approval" }));
  await screen.findByText(/Administrator approval is saved/);
  expect(screen.getByRole("button", { name: "Confirm & sign" })).toBeDisabled();
  expect(screen.getByLabelText("Contributor wallet address")).toBeDisabled();
  expect(claim.signQaAchievementClaimContributor).not.toHaveBeenCalled();
  expect(claim.broadcastQaAchievementClaim).not.toHaveBeenCalled();
});

test("contributor explicitly signs before a single broadcast; duplicate clicks cannot submit twice", async () => {
  mockLock = CONTRIBUTOR; mockReceipt = saved("admin-signed");
  let complete!: (value: claim.QaAchievementClaimReceipt) => void;
  jest.mocked(claim.signQaAchievementClaimContributor).mockImplementation(() => new Promise(resolve => { complete = resolve; }));
  render(<QaAchievementClaimPage />);
  const button = screen.getByRole("button", { name: "Confirm & sign" });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button); fireEvent.click(button);
  expect(claim.signQaAchievementClaimContributor).toHaveBeenCalledTimes(1);
  expect(claim.broadcastQaAchievementClaim).not.toHaveBeenCalled();
  await act(async () => { mockReceipt = saved("contributor-signed"); complete(mockReceipt); });
  await screen.findByRole("button", { name: "Check confirmation" });
  expect(claim.broadcastQaAchievementClaim).toHaveBeenCalledTimes(1);
  expect(claim.signQaAchievementClaimAdmin).not.toHaveBeenCalled();
});

test("storage failure after administrator signing never requests contributor signature or broadcasts", async () => {
  jest.mocked(claim.signQaAchievementClaimAdmin).mockRejectedValue(Error("Cannot save public approval"));
  render(<QaAchievementClaimPage />);
  await waitFor(() => expect(screen.getByRole("button", { name: "Review claim" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Review claim" }));
  fireEvent.click(await screen.findByRole("button", { name: "Sign admin approval" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Cannot save public approval");
  expect(claim.signQaAchievementClaimContributor).not.toHaveBeenCalled();
  expect(claim.broadcastQaAchievementClaim).not.toHaveBeenCalled();
});

test("lost acknowledgement restores attempted state and allows Check only", async () => {
  mockLock = CONTRIBUTOR; mockReceipt = saved("admin-signed");
  jest.mocked(claim.broadcastQaAchievementClaim).mockImplementation(async () => {
    mockReceipt = saved("broadcast-attempted"); throw Error("ACK lost");
  });
  render(<QaAchievementClaimPage />);
  await waitFor(() => expect(screen.getByRole("button", { name: "Confirm & sign" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Confirm & sign" }));
  await screen.findByRole("alert");
  expect(screen.getByRole("button", { name: "Check confirmation" })).toBeEnabled();
  expect(screen.queryByRole("button", { name: "Confirm & sign" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Submit saved claim" })).not.toBeInTheDocument();
});

test("a wallet change during a contributor signature saves recovery state but cannot automatically broadcast", async () => {
  mockLock = CONTRIBUTOR; mockReceipt = saved("admin-signed");
  let complete!: (value: claim.QaAchievementClaimReceipt) => void;
  jest.mocked(claim.signQaAchievementClaimContributor).mockImplementation(() => new Promise(resolve => { complete = resolve; }));
  const view = render(<QaAchievementClaimPage />);
  await waitFor(() => expect(screen.getByRole("button", { name: "Confirm & sign" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Confirm & sign" }));
  mockLock = ADMIN; mockSigner = { getRecommendedAddressObj: async () => ({ script: { hash: () => mockLock } }) };
  view.rerender(<QaAchievementClaimPage />);
  await act(async () => { mockReceipt = saved("contributor-signed"); complete(mockReceipt); });
  await screen.findByRole("button", { name: "Submit saved claim" });
  expect(screen.getByRole("button", { name: "Submit saved claim" })).toBeDisabled();
  expect(claim.broadcastQaAchievementClaim).not.toHaveBeenCalled();
});

test("confirmation displays the result without issuing another signature", async () => {
  mockLock = CONTRIBUTOR; mockReceipt = saved("broadcast-attempted");
  jest.mocked(claim.checkQaAchievementClaim).mockResolvedValue({ status: "confirmed", transactionHash: "0xclaim", achievementTypeHash: "0xdefinition", userTypeHash: "0xqa-user", message: "First Submission claimed." });
  render(<QaAchievementClaimPage />);
  fireEvent.click(screen.getByRole("button", { name: "Check confirmation" }));
  await screen.findByRole("heading", { name: "Claim confirmed" });
  expect(claim.signQaAchievementClaimAdmin).not.toHaveBeenCalled();
  expect(claim.signQaAchievementClaimContributor).not.toHaveBeenCalled();
  expect(claim.broadcastQaAchievementClaim).not.toHaveBeenCalled();
});

test("Check wallet recovers a same-Signer account switch without polling or signing", async () => {
  mockReceipt = saved("admin-signed");
  render(<QaAchievementClaimPage />);
  await screen.findByText("Connected: Account 1 · administrator");
  expect(screen.getByRole("button", { name: "Confirm & sign" })).toBeDisabled();
  mockLock = CONTRIBUTOR;
  fireEvent.click(screen.getByRole("button", { name: "Check wallet" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Confirm & sign" })).toBeEnabled());
  expect(claim.prepareQaAchievementClaim).not.toHaveBeenCalled();
  expect(claim.signQaAchievementClaimContributor).not.toHaveBeenCalled();
  expect(claim.broadcastQaAchievementClaim).not.toHaveBeenCalled();
});
