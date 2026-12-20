import { act, fireEvent, render, screen } from "@testing-library/react";
import Page, { dynamic } from "@/app/revamp/rewards/qa/reviewer-release/page";
import RewardQaLayout from "@/app/revamp/rewards/qa/layout";
import { QaReviewerRelease } from "../qa-reviewer-release";
import {
  reviewerRelease, reviewReviewerRelease, reviewerReleaseStorage, validateReviewerRelease,
  type ReviewerReleaseReview, type ReviewerReleaseReceipt,
} from "@/lib/revamp/qa-reviewer-release";

const runtime = {
  network: "testnet",
  profileHash: "0x4faf44b759bbcd6218fdb86acb3a27b28c1d41a867c21a60d0b169745563ee06",
  protocol: {typeHash: "0x4eacaf9b1a120d2bfd99f26fcedfdcfe6ef116484e9b478b0a104a872316e034"},
};
const actor = "0xf3da4d6310b03c2c62f3ce5d6b1573da3432549b7e2faa78d84e4a6e7b245192";
const preview: ReviewerReleaseReview = {
  schema: "ckboost-qa-reviewer-review/v2",
  actorLockHash: actor, campaignTypeId: runtime.protocol.typeHash,
  growthShannons: "6524000000000", feeShannons: "200000",
  transactionHash: "0x799560787b91aeaf58b867c4a44809033e727bdeb852a8c64accf5837dd934b5",
  transactionHex: "0x1234",
};
const signed: ReviewerReleaseReceipt = {...preview, schema: "ckboost-qa-reviewer-receipt/v2", phase: "signed"};
const submitted: ReviewerReleaseReceipt = {...signed, phase: "broadcast-attempted"};
const account = (hash: string) => ({client: {}, getRecommendedAddressObj: async () => ({script: {hash: () => hash}})});
let mockRuntime: unknown, mockHost: string, mockSigner: ReturnType<typeof account> | undefined;
const mockOpen = jest.fn();
jest.mock("next/headers", () => ({headers: async () => ({get: (name: string) => name === "host" ? mockHost : null})}));
jest.mock("next/navigation", () => ({notFound: () => { throw Error("404"); }}));
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({getIsolatedRuntime: () => mockRuntime}));
jest.mock("@ckb-ccc/connector-react", () => ({ccc: {
  ...jest.requireActual("@ckb-ccc/core"), useSigner: () => mockSigner, useCcc: () => ({open: mockOpen}),
}}));
jest.mock("@/lib/revamp/reward-workflow-code", () => ({workflowOperatorLock: () => ({hash: () => actor})}));
jest.mock("@/lib/revamp/reward-qa-scope", () => ({get REWARD_QA_PROTOCOL() { return runtime.protocol.typeHash; }}));
jest.mock("@/lib/revamp/qa-reviewer-release", () => ({
  reviewerReleaseStorage: jest.fn(), reviewReviewerRelease: jest.fn(), validateReviewerRelease: jest.fn(),
  reviewerRelease: {read: jest.fn(), sign: jest.fn(), broadcast: jest.fn(), confirmation: jest.fn()},
}));
jest.mock("../site-shell", () => ({RevampSiteShell: ({children}: {children: React.ReactNode}) => <>{children}</>}));
jest.mock("../ui", () => ({RevampButton: "button"}));

const click = async (name: string) => {
  const button = await screen.findByRole("button", {name});
  await act(async () => { fireEvent.click(button); });
};
beforeEach(() => {
  jest.resetAllMocks();
  jest.replaceProperty(process, "env", {...process.env, NODE_ENV: "development", NEXT_PUBLIC_CKBOOST_ISOLATED_QA: "1"});
  mockHost = "localhost:9014";
  mockRuntime = runtime;
  mockSigner = account(actor);
  jest.mocked(reviewerReleaseStorage).mockResolvedValue(sessionStorage);
  jest.mocked(reviewReviewerRelease).mockResolvedValue(preview);
  jest.mocked(validateReviewerRelease).mockReturnValue({tx: {outputs: [{}, {capacity: 732747657496n}]}} as never);
  jest.mocked(reviewerRelease.read).mockReturnValue(null);
  jest.mocked(reviewerRelease.sign).mockResolvedValue(signed);
  jest.mocked(reviewerRelease.broadcast).mockResolvedValue(submitted);
});
afterEach(() => { jest.restoreAllMocks(); });

it("serves the release only in isolated development on the original local port", async () => {
  expect(dynamic).toBe("force-dynamic");
  const page = await Page();
  expect(page.type).toBe(QaReviewerRelease);
  expect(RewardQaLayout({children: page})).toBe(page);
  for (const host of ["localhost:9004", "127.0.0.1:9014", "localhost:9014.example.org"]) {
    mockHost = host;
    await expect(Page()).rejects.toThrow("404");
  }
  mockHost = "localhost:9014";
  process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA = "0";
  await expect(Page()).rejects.toThrow("404");
  Object.assign(process.env, {NEXT_PUBLIC_CKBOOST_ISOLATED_QA: "1", NODE_ENV: "production"});
  await expect(Page()).rejects.toThrow("404");
  for (mockRuntime of [null, {...runtime, network: "mainnet"}, {...runtime, profileHash: "other"}, {...runtime, protocol: {typeHash: "other"}}]) {
    expect(() => RewardQaLayout({children: page})).toThrow("404");
  }
  expect(reviewerReleaseStorage).not.toHaveBeenCalled();
});

it("never connects or reviews automatically and rejects another wallet", async () => {
  mockSigner = undefined;
  const view = render(<QaReviewerRelease />);
  expect(screen.getByText("Connect Account 1")).toBeInTheDocument();
  expect(mockOpen).not.toHaveBeenCalled();
  expect(reviewerReleaseStorage).not.toHaveBeenCalled();
  mockSigner = account("other");
  view.rerender(<QaReviewerRelease />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Switch MetaMask to Account 1 (…2rlz)");
  expect(screen.queryByText("Review QA release")).toBeNull();
  expect(reviewReviewerRelease).not.toHaveBeenCalled();
  expect(reviewerRelease.sign).not.toHaveBeenCalled();
});

it("shows the reviewed V2 amounts and hash before a single explicit wallet request and submission", async () => {
  render(<QaReviewerRelease />);
  expect(screen.getByText(/Deploy a separate V2 code cell/)).toHaveTextContent("read reviewer permissions from their campaign");
  expect(screen.getByText(/Existing contracts and pools stay unchanged/)).toHaveTextContent("grants no permissions and pays no rewards");
  expect(screen.getByText(/Signing wallet/)).toHaveTextContent("Account 1 (…2rlz)");
  await click("Review QA release");
  expect(reviewerRelease.read).toHaveBeenCalledWith(runtime.protocol.typeHash, actor, sessionStorage);
  expect(validateReviewerRelease).toHaveBeenCalledWith(preview);
  expect(screen.getByText(/Additional code storage/)).toHaveTextContent("65240 tCKB");
  expect(screen.getByText(/Network fee/)).toHaveTextContent("0.002 tCKB");
  expect(screen.getByText(/Change to Account 1/)).toHaveTextContent("7327.47657496 tCKB");
  expect(screen.getByText(preview.transactionHash)).toBeInTheDocument();
  expect(reviewerRelease.sign).not.toHaveBeenCalled();
  expect(reviewerRelease.broadcast).not.toHaveBeenCalled();
  const button = screen.getByRole("button", {name: "Continue to wallet"});
  await act(async () => { fireEvent.click(button); fireEvent.click(button); });
  expect(screen.getByRole("status")).toHaveTextContent("Submission attempted");
  expect(reviewerRelease.sign).toHaveBeenCalledTimes(1);
  expect(reviewerRelease.broadcast).toHaveBeenCalledTimes(1);
  expect(reviewerRelease.broadcast).toHaveBeenCalledWith(mockSigner, runtime.protocol.typeHash, actor, expect.any(Function), sessionStorage);
  expect(screen.queryByText("Continue to wallet")).toBeNull();
});

it("discards a stale preview if another tab already saved this deployment", async () => {
  render(<QaReviewerRelease />);
  await click("Review QA release");
  jest.mocked(reviewerRelease.read).mockReturnValue(submitted);
  await click("Continue to wallet");
  expect(screen.getByRole("alert")).toHaveTextContent("receipt changed");
  expect(screen.getByText("Check confirmation")).toBeInTheDocument();
  expect(reviewerRelease.sign).not.toHaveBeenCalled();
  expect(reviewerRelease.broadcast).not.toHaveBeenCalled();
});

it("only submits a restored signature after an explicit click", async () => {
  jest.mocked(reviewerRelease.read).mockReturnValue(signed);
  render(<QaReviewerRelease />);
  await screen.findByText("Submit saved transaction");
  expect(reviewerRelease.broadcast).not.toHaveBeenCalled();
  await click("Submit saved transaction");
  expect(reviewerRelease.broadcast).toHaveBeenCalledTimes(1);
  expect(reviewerRelease.sign).not.toHaveBeenCalled();
  expect(screen.queryByText("Submit saved transaction")).toBeNull();
});

it("retains a submitted receipt through errors and six confirmations without another signature", async () => {
  jest.mocked(reviewerRelease.read).mockReturnValue(submitted);
  jest.mocked(reviewerRelease.confirmation).mockRejectedValueOnce(Error("Connection timeout"))
    .mockResolvedValueOnce({status: "pending", confirmations: 5})
    .mockResolvedValueOnce({status: "confirmed", confirmations: 6});
  render(<QaReviewerRelease />);
  await click("Check confirmation");
  expect(screen.getByRole("alert")).toHaveTextContent("Connection timeout");
  await click("Check confirmation");
  expect(screen.getByRole("status")).toHaveTextContent("5/6");
  await click("Check confirmation");
  expect(screen.getByRole("status")).toHaveTextContent("Confirmed on Testnet");
  expect(screen.getByText(preview.transactionHash)).toBeInTheDocument();
  expect(screen.queryByRole("button")).toBeNull();
  expect(reviewerRelease.sign).not.toHaveBeenCalled();
  expect(reviewerRelease.broadcast).not.toHaveBeenCalled();
});
