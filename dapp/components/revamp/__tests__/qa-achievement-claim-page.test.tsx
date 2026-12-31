import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QaAchievementClaimPage } from "../qa-achievement-claim-page";
import * as claim from "@/lib/revamp/qa-achievements-claim-transactions";
import {
  QA_ACHIEVEMENTS_PROFILE, QA_ACHIEVEMENTS_PROTOCOL, QA_FIRST_WIN_REGISTRY,
  QA_D05_WIN_ADDRESS, QA_D05_WIN_LOCK, QA_D08_WIN_ADDRESS, QA_D08_WIN_LOCK, QA_TELEGRAM_BADGE_ADDRESS,
} from "@/lib/revamp/qa-achievements-pins";
import OriginalWinRoute from "@/app/revamp/admin/rewards/achievements/first-win/claim/page";
import D08WinRoute, { dynamic as d08Mode } from "@/app/revamp/admin/rewards/achievements/first-win/claim/d08/page";
import D05WinRoute, { dynamic as d05Mode } from "@/app/revamp/admin/rewards/achievements/first-win/claim/d05/page";

const mockRuntime = jest.fn();
const mockRegister = jest.fn();
jest.mock("@/lib/providers/pending-transaction-provider",()=>({usePendingTransactions:()=>({register:mockRegister})}));
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({ getIsolatedRuntime: () => mockRuntime() }));
jest.mock("next/navigation", () => ({ notFound: () => { throw Error("404"); } }));

const ADMIN = "0xf3da4d6310b03c2c62f3ce5d6b1573da3432549b7e2faa78d84e4a6e7b245192";
const CONTRIBUTOR = "0x36495d2ce662042a50ff73e1be89227fa05ea044d84b954041e119d4a11e338b";
const ADDRESS = "ckt1qrejnmlar3r452tcg57gvq8patctcgy8acync0hxfnyka35ywafvkqgjrmks598gejx4lq0z4q4tcn50wz78wt2yqqsjgp89";
let mockLock = ADMIN;
let mockSigner = { getRecommendedAddressObj: async () => ({ script: { hash: () => mockLock } }) };
let mockWinReceipt: claim.QaFirstWinClaimReceipt | null = null;
let mockTelegramReceipt: claim.QaTelegramBadgeClaimReceipt | null = null;
let mockReceipt: claim.QaAchievementClaimReceipt | null = null;
const mockClient = {}, mockOpen = jest.fn();
jest.mock("@ckb-ccc/connector-react", () => ({ ccc: {
  ...jest.requireActual("@ckb-ccc/core"), useSigner: () => mockSigner,
  useCcc: () => ({ client: mockClient, open: mockOpen }),
} }));
jest.mock("@/lib/revamp/qa-achievements-claim-transactions", () => ({
  prepareQaTelegramBadgeClaim: jest.fn(), signQaTelegramBadgeClaimAdmin: jest.fn(),
  signQaTelegramBadgeClaimContributor: jest.fn(), broadcastQaTelegramBadgeClaim: jest.fn(),
  checkQaTelegramBadgeClaim: jest.fn(), readQaTelegramBadgeClaimReceipt: () => mockTelegramReceipt,
  prepareQaFirstWinClaim: jest.fn(), signQaFirstWinClaimAdmin: jest.fn(),
  signQaFirstWinClaimContributor: jest.fn(), broadcastQaFirstWinClaim: jest.fn(),
  checkQaFirstWinClaim: jest.fn(), readQaFirstWinClaimReceipt: () => mockWinReceipt,
  prepareQaAchievementClaim: jest.fn(), signQaAchievementClaimAdmin: jest.fn(),
  signQaAchievementClaimContributor: jest.fn(), broadcastQaAchievementClaim: jest.fn(),
  checkQaAchievementClaim: jest.fn(), readQaAchievementClaimReceipt: () => mockReceipt,
}));
const prepared = {
  targetAddress: ADDRESS, targetLockHash: CONTRIBUTOR, transactionHash: "0xclaim",
  userTypeHash: "0xqa-user", achievementTypeHash: "0xdefinition", feeShannons: "2000", storageIncreaseShannons: "5600000000",
} as unknown as claim.QaAchievementClaimPrepared;
const saved = (phase: claim.QaAchievementClaimReceipt["phase"]) => ({ ...prepared, phase }) as unknown as claim.QaAchievementClaimReceipt;
const unknown = (achievementTypeHash = prepared.achievementTypeHash): claim.QaAchievementClaimConfirmation => ({
  status: "unknown", message: "No submission found yet.", transactionHash: prepared.transactionHash,
  userTypeHash: prepared.userTypeHash, achievementTypeHash,
});

beforeEach(() => {
  mockLock = ADMIN; mockSigner = { getRecommendedAddressObj: async () => ({ script: { hash: () => mockLock } }) };
  mockWinReceipt = null; mockReceipt = null; mockTelegramReceipt = null; jest.clearAllMocks();
  jest.mocked(claim.checkQaAchievementClaim).mockReset().mockResolvedValue(unknown());
  jest.mocked(claim.checkQaFirstWinClaim).mockReset().mockResolvedValue(unknown(QA_FIRST_WIN_REGISTRY));
  jest.mocked(claim.checkQaTelegramBadgeClaim).mockReset().mockResolvedValue(unknown());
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
  expect(mockRegister).not.toHaveBeenCalled();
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
  const button = await screen.findByRole("button", { name: "Confirm & sign" });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button); fireEvent.click(button);
  expect(claim.signQaAchievementClaimContributor).toHaveBeenCalledTimes(1);
  expect(claim.broadcastQaAchievementClaim).not.toHaveBeenCalled();
  await act(async () => { mockReceipt = saved("contributor-signed"); complete(mockReceipt); });
  await screen.findByRole("button", { name: "Check confirmation" });
  expect(claim.broadcastQaAchievementClaim).toHaveBeenCalledTimes(1);
  expect(mockRegister).toHaveBeenCalledWith(prepared.transactionHash,{label:"First Submission claim"});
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
  jest.mocked(claim.checkQaAchievementClaim).mockResolvedValue({ ...unknown(), status: "confirmed", confirmations: "6", message: "First Submission claimed." });
  render(<QaAchievementClaimPage />);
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

test("administrator can check a claim submitted on another device without changing wallets or asking for another signature", async () => {
  mockReceipt = saved("admin-signed");
  const result = {transactionHash: "0xclaim", achievementTypeHash: "0xdefinition", userTypeHash: "0xqa-user"} as const;
  jest.mocked(claim.checkQaAchievementClaim)
    .mockResolvedValueOnce({...result, status: "pending", message: "Waiting for finality.", confirmations:"3"})
    .mockResolvedValueOnce({...result, status: "confirmed", message: "First Submission claimed.", confirmations:"6"});
  render(<QaAchievementClaimPage />);
  await screen.findByText("Connected: Account 1 · administrator");
  await screen.findByText(/Confirmations: 3/);
  expect(screen.queryByRole("button", { name: "Confirm & sign" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Check confirmation" }));
  await screen.findByRole("heading", { name: "Claim confirmed" });
  expect(screen.getByText(/Confirmations: 6/)).toBeInTheDocument();
  expect(claim.signQaAchievementClaimAdmin).not.toHaveBeenCalled();
  expect(claim.signQaAchievementClaimContributor).not.toHaveBeenCalled();
  expect(claim.broadcastQaAchievementClaim).not.toHaveBeenCalled();
});

const WIN_ADDRESS = "ckt1qrejnmlar3r452tcg57gvq8patctcgy8acync0hxfnyka35ywafvkqgj0hec53w6jkq0z95xxwny7lez0wjr63p8qq38dxn0";
const WIN_LOCK = "0xa8f9f2571e2e5880225907b2ea1b03a2a74d062f10c3922f768d6a2c92ee6f38";
const winPlan = {
  ...prepared, targetAddress: WIN_ADDRESS, targetLockHash: WIN_LOCK, achievementTypeHash: QA_FIRST_WIN_REGISTRY,
  schema: "ckboost-qa-first-quest-win-prepared/v1", winProof: { publicationTxHash: "0xpublication", eligible: true, lockHash: WIN_LOCK },
} as unknown as claim.QaFirstWinClaimPrepared;
const savedWin = (phase: claim.QaFirstWinClaimReceipt["phase"]) => ({
  ...winPlan, phase, schema: "ckboost-qa-first-quest-win-receipt/v1",
}) as claim.QaFirstWinClaimReceipt;

describe.each([
  {label:"D05", winner:QA_D05_WIN_ADDRESS, lock:QA_D05_WIN_LOCK, Route:D05WinRoute, mode:d05Mode} as const,
  {label:"D08", winner:QA_D08_WIN_ADDRESS, lock:QA_D08_WIN_LOCK, Route:D08WinRoute, mode:d08Mode} as const,
])("$label First Quest Win", ({winner,lock,Route,mode}) => {
  const runtime = { network: "testnet", profileHash: QA_ACHIEVEMENTS_PROFILE, protocol: { typeHash: QA_ACHIEVEMENTS_PROTOCOL } };
  const completion: claim.QaFirstWinClaimPrepared = {
    ...winPlan, targetAddress: winner, targetLockHash: lock,
    winProof: { ...winPlan.winProof, lockHash: lock },
  };
  const approved: claim.QaFirstWinClaimReceipt = { ...savedWin("admin-signed"), targetAddress: completion.targetAddress,
    targetLockHash: completion.targetLockHash, winProof: completion.winProof };
  beforeEach(() => { mockRuntime.mockReturnValue(runtime); });

  test.each([null, { ...runtime, network: "mainnet" }, { ...runtime, profileHash: "other" },
    { ...runtime, protocol: { typeHash: "other" } }, { ...runtime, protocol: null }])("requires the isolated runtime %p", invalid => {
    mockRuntime.mockReturnValue(invalid);
    expect(() => Route()).toThrow("404");
  });

  test("the routes pin distinct addresses and ignore query overrides even with a saved approval", async () => {
    expect(mode).toBe("force-dynamic");
    const view = render(Reflect.apply(OriginalWinRoute, null, [{ searchParams: { address: winner } }]));
    await screen.findByText("Connected: Account 1 · administrator");
    expect(screen.getByLabelText("Contributor wallet address")).toHaveValue(WIN_ADDRESS);
    view.rerender(Reflect.apply(Route, null, [{ searchParams: { address: WIN_ADDRESS } }]));
    await screen.findByText("Connected: Account 1 · administrator");
    expect(screen.getByLabelText("Contributor wallet address")).toHaveValue(winner);
    expect(screen.getByLabelText("Contributor wallet address")).toHaveAttribute("readonly");
    jest.mocked(claim.prepareQaFirstWinClaim).mockResolvedValueOnce(completion);
    jest.mocked(claim.signQaFirstWinClaimAdmin).mockImplementationOnce(async () => mockWinReceipt = approved);
    fireEvent.click(screen.getByRole("button", { name: "Review claim" }));
    fireEvent.click(await screen.findByRole("button", { name: "Sign admin approval" }));
    expect(await screen.findByText(new RegExp("Only the contributor wallet ending " + winner.slice(-4)))).toBeVisible();
    expect(claim.prepareQaFirstWinClaim).toHaveBeenCalledWith(mockSigner, winner, expect.any(Function));
    expect(claim.signQaFirstWinClaimAdmin).toHaveBeenCalledWith(mockSigner, completion, expect.any(Function), undefined, expect.any(Function));
    expect(claim.signQaFirstWinClaimContributor).not.toHaveBeenCalled();
    expect(claim.broadcastQaFirstWinClaim).not.toHaveBeenCalled();
    mockLock = WIN_LOCK;
    fireEvent.click(screen.getByRole("button", {name: "Check wallet"}));
    await screen.findByText("Connected: another wallet");
    expect(screen.getByRole("button", { name: "Confirm & sign" })).toBeDisabled();
    mockLock = lock;
    fireEvent.click(screen.getByRole("button", {name: "Check wallet"}));
    await waitFor(() => expect(screen.getByRole("button", { name: "Confirm & sign" })).toBeEnabled());
    view.rerender(OriginalWinRoute());
    expect(await screen.findByRole("alert")).toHaveTextContent("Unexpected First Quest Win");
    expect(screen.queryByRole("button", { name: "Confirm & sign" })).toBeNull();
  });

  test.each<claim.QaFirstWinClaimPrepared>([winPlan, { ...completion, targetLockHash: WIN_LOCK }, { ...completion, winProof: winPlan.winProof }])(
    "rejects a foreign winner, lock or publication before asking for approval %#", async value => {
      jest.mocked(claim.prepareQaFirstWinClaim).mockResolvedValueOnce(value);
      render(Route());
      await screen.findByText("Connected: Account 1 · administrator");
      fireEvent.click(screen.getByRole("button", { name: "Review claim" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Unexpected First Quest Win");
      expect(screen.queryByRole("button", { name: "Sign admin approval" })).toBeNull();
      expect(claim.signQaFirstWinClaimAdmin).not.toHaveBeenCalled();
    });

  const confirmed: claim.QaAchievementClaimConfirmation = {
    ...unknown(QA_FIRST_WIN_REGISTRY), status: "confirmed", confirmations: "6", message: "First Quest Win is confirmed.",
  };
  test("reload checks an admin-only receipt and restores the contributor's confirmed badge read-only", async () => {
    mockWinReceipt = approved;
    jest.mocked(claim.checkQaFirstWinClaim).mockResolvedValueOnce(confirmed);
    render(Route());
    expect(screen.getByRole("button", { name: "Checking…" })).toBeDisabled();
    expect(screen.queryByText("2. Contributor claim")).toBeNull();
    await screen.findByRole("heading", { name: "Claim confirmed" });
    expect(screen.getByText(/Confirmations: 6/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /sign|submit|open wallet/i })).toBeNull();
    expect(claim.checkQaFirstWinClaim).toHaveBeenCalledTimes(1);
    expect(claim.prepareQaFirstWinClaim).not.toHaveBeenCalled();
    expect(claim.signQaFirstWinClaimAdmin).not.toHaveBeenCalled();
    expect(claim.signQaFirstWinClaimContributor).not.toHaveBeenCalled();
    expect(claim.broadcastQaFirstWinClaim).not.toHaveBeenCalled();
  });

  test("a failed check or insufficient depth blocks signing until the saved claim is rechecked", async () => {
    mockWinReceipt = approved;
    mockLock = lock;
    jest.mocked(claim.checkQaFirstWinClaim).mockRejectedValueOnce(Error("Connection lost"))
      .mockResolvedValueOnce({ ...confirmed, confirmations: "5" }).mockResolvedValueOnce(confirmed);
    render(Route());
    for (const message of ["Connection lost", "Six confirmations"]) {
      await screen.findByText(new RegExp(message));
      expect(screen.queryByText("Confirm & sign")).toBeNull();
      expect(screen.queryByText("Claim confirmed")).toBeNull();
      expect(screen.getByText("Save claim receipt")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Check confirmation" }));
    }
    await screen.findByRole("heading", { name: "Claim confirmed" });
    expect(claim.signQaFirstWinClaimContributor).not.toHaveBeenCalled();
    expect(claim.broadcastQaFirstWinClaim).not.toHaveBeenCalled();
  });

  test("a delayed result from the prior wallet cannot overwrite a new check", async () => {
    mockWinReceipt = approved;
    let finish!: (value: claim.QaAchievementClaimConfirmation) => void;
    jest.mocked(claim.checkQaFirstWinClaim).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const view = render(Route());
    mockSigner = { ...mockSigner };
    mockLock = lock;
    view.rerender(Route());
    await screen.findByText("Connected: Contributor wallet");
    await act(async () => finish(confirmed));
    expect(screen.queryByText("Claim confirmed")).toBeNull();
    expect(screen.getByRole("button", { name: "Confirm & sign" })).toBeEnabled();
    expect(claim.checkQaFirstWinClaim).toHaveBeenCalledTimes(2);
  });

  test("another receipt's confirmation cannot complete this claim", async () => {
    mockWinReceipt = approved;
    jest.mocked(claim.checkQaFirstWinClaim).mockResolvedValueOnce({status: "confirmed", transactionHash: "0xother",
      achievementTypeHash: QA_FIRST_WIN_REGISTRY, userTypeHash: approved.userTypeHash, message: "Other", confirmations: "6"});
    render(Route());
    expect(await screen.findByRole("alert")).toHaveTextContent("does not match");
    expect(screen.queryByText("Claim confirmed")).toBeNull();
    expect(claim.checkQaFirstWinClaim).toHaveBeenCalledWith(mockClient, winner, expect.any(Function));
  });
});

test("First Quest Win is fixed to the reviewed winner, has its own receipt and never signs the submission workflow", async () => {
  mockReceipt = saved("admin-signed");
  jest.mocked(claim.prepareQaFirstWinClaim).mockResolvedValue(winPlan);
  jest.mocked(claim.signQaFirstWinClaimAdmin).mockImplementation(async () => mockWinReceipt = savedWin("admin-signed"));
  const view = render(<QaAchievementClaimPage firstWin initialTargetAddress={ADDRESS} />);
  await screen.findByText("Connected: Account 1 · administrator");
  expect(screen.getByRole("heading", { name: "Claim First Quest Win" })).toBeVisible();
  const address = screen.getByLabelText("Contributor wallet address");
  expect(address).toHaveAttribute("readonly");
  expect(address).toHaveValue(WIN_ADDRESS);
  fireEvent.click(screen.getByRole("button", { name: "Review claim" }));
  await screen.findByText(/First Quest Win eligibility was verified/);
  expect(claim.prepareQaFirstWinClaim).toHaveBeenCalledWith(mockSigner, WIN_ADDRESS, expect.any(Function));
  expect(claim.signQaFirstWinClaimAdmin).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Sign admin approval" }));
  await screen.findByText(/Only the contributor wallet ending dxn0/);
  expect(claim.signQaFirstWinClaimAdmin).toHaveBeenCalledWith(mockSigner, winPlan, expect.any(Function), undefined, expect.any(Function));
  expect(claim.signQaAchievementClaimAdmin).not.toHaveBeenCalled();
  expect(claim.broadcastQaFirstWinClaim).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Confirm & sign" })).toBeDisabled();
  view.rerender(<QaAchievementClaimPage />);
  await screen.findByText(/Only the contributor wallet ending gp89/);
  expect(screen.getByLabelText("Contributor wallet address")).toHaveValue(ADDRESS);
});

test("First Quest Win can only be signed by its own contributor and confirmed without a repeat signature", async () => {
  mockWinReceipt = savedWin("admin-signed");
  mockLock = CONTRIBUTOR;
  jest.mocked(claim.signQaFirstWinClaimContributor).mockImplementation(async () => mockWinReceipt = savedWin("contributor-signed"));
  jest.mocked(claim.broadcastQaFirstWinClaim).mockImplementation(async () => mockWinReceipt = savedWin("broadcast-attempted"));
  jest.mocked(claim.checkQaFirstWinClaim).mockResolvedValueOnce(unknown(QA_FIRST_WIN_REGISTRY)).mockResolvedValue({
    status: "confirmed", transactionHash: "0xclaim", achievementTypeHash: QA_FIRST_WIN_REGISTRY,
    userTypeHash: "0xqa-user", message: "First Quest Win is confirmed.", confirmations: "6",
  });
  render(<QaAchievementClaimPage firstWin />);
  await screen.findByText("Connected: another wallet");
  expect(screen.getByRole("button", { name: "Confirm & sign" })).toBeDisabled();
  mockLock = WIN_LOCK;
  fireEvent.click(screen.getByRole("button", { name: "Check wallet" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Confirm & sign" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Confirm & sign" }));
  await screen.findByText(/Submission was attempted/);
  fireEvent.click(screen.getByRole("button", { name: "Check confirmation" }));
  await screen.findByRole("heading", { name: "Claim confirmed" });
  expect(claim.signQaFirstWinClaimContributor).toHaveBeenCalledTimes(1);
  expect(claim.broadcastQaFirstWinClaim).toHaveBeenCalledTimes(1);
  expect(claim.checkQaFirstWinClaim).toHaveBeenCalledWith(mockClient, WIN_ADDRESS, expect.any(Function));
  expect(claim.signQaAchievementClaimContributor).not.toHaveBeenCalled();
  expect(claim.broadcastQaAchievementClaim).not.toHaveBeenCalled();
});

const telegramPlan = {
  ...prepared, schema: "ckboost-qa-telegram-badge-prepared/v1", targetAddress: QA_TELEGRAM_BADGE_ADDRESS,
  telegramProof: { eligible: true, lockHash: CONTRIBUTOR, verificationTxHash: "0xverification", evidence: "never-render-proof-data" },
} as unknown as claim.QaTelegramBadgeClaimPrepared;
const savedTelegram = (phase: claim.QaTelegramBadgeClaimReceipt["phase"]) => ({
  ...telegramPlan, phase, schema: "ckboost-qa-telegram-badge-receipt/v1",
}) as claim.QaTelegramBadgeClaimReceipt;

test("Telegram Verification uses a fixed contributor and separate approval even when the same wallet claimed First Submission", async () => {
  mockReceipt = saved("admin-signed");
  mockWinReceipt = savedWin("admin-signed");
  jest.mocked(claim.prepareQaTelegramBadgeClaim).mockResolvedValue(telegramPlan);
  jest.mocked(claim.signQaTelegramBadgeClaimAdmin).mockImplementation(async () => mockTelegramReceipt = savedTelegram("admin-signed"));
  render(<QaAchievementClaimPage telegramBadge initialTargetAddress={WIN_ADDRESS} />);
  await screen.findByText("Connected: Account 1 · administrator");
  expect(screen.getByRole("heading", { name: "Claim Telegram Verification" })).toBeVisible();
  const address = screen.getByLabelText("Contributor wallet address");
  expect(address).toHaveAttribute("readonly");
  expect(address).toHaveValue(QA_TELEGRAM_BADGE_ADDRESS);
  expect(claim.prepareQaTelegramBadgeClaim).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Review claim" }));
  await screen.findByText(/Telegram Verification eligibility was verified/);
  expect(screen.getByText("0xverification")).toBeInTheDocument();
  expect(screen.queryByText(/never-render-proof-data/)).toBeNull();
  expect(claim.prepareQaTelegramBadgeClaim).toHaveBeenCalledWith(mockSigner, QA_TELEGRAM_BADGE_ADDRESS, expect.any(Function));
  expect(claim.signQaTelegramBadgeClaimAdmin).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Sign admin approval" }));
  await screen.findByText(/Only the contributor wallet ending gp89/);
  expect(claim.signQaTelegramBadgeClaimAdmin).toHaveBeenCalledWith(mockSigner, telegramPlan, expect.any(Function), undefined, expect.any(Function));
  expect(screen.getByRole("button", { name: "Confirm & sign" })).toBeDisabled();
  expect(claim.signQaAchievementClaimAdmin).not.toHaveBeenCalled();
  expect(claim.signQaFirstWinClaimAdmin).not.toHaveBeenCalled();
  expect(claim.signQaTelegramBadgeClaimContributor).not.toHaveBeenCalled();
  expect(claim.broadcastQaTelegramBadgeClaim).not.toHaveBeenCalled();
});

test("Telegram Verification refuses a different recipient before opening the admin wallet", async () => {
  jest.mocked(claim.prepareQaTelegramBadgeClaim).mockResolvedValue({ ...telegramPlan, targetAddress: WIN_ADDRESS });
  render(<QaAchievementClaimPage telegramBadge />);
  await screen.findByText("Connected: Account 1 · administrator");
  fireEvent.click(screen.getByRole("button", { name: "Review claim" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Unexpected Telegram Verification");
  expect(screen.queryByRole("button", { name: "Sign admin approval" })).toBeNull();
  expect(claim.signQaTelegramBadgeClaimAdmin).not.toHaveBeenCalled();
});

test("refuses malformed saved Telegram costs before displaying a review or requesting a signature", async () => {
  mockTelegramReceipt = { ...savedTelegram("admin-signed"), feeShannons: "invalid" };
  mockLock = CONTRIBUTOR;
  render(<QaAchievementClaimPage telegramBadge />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Invalid Telegram Verification claim costs.");
  expect(screen.queryByLabelText("Claim review")).toBeNull();
  expect(screen.queryByRole("button", { name: "Confirm & sign" })).toBeNull();
  expect(claim.signQaTelegramBadgeClaimContributor).not.toHaveBeenCalled();
});

test("only the verified Telegram wallet can complete its own approval and check confirmation", async () => {
  mockTelegramReceipt = savedTelegram("admin-signed");
  mockLock = WIN_LOCK;
  jest.mocked(claim.signQaTelegramBadgeClaimContributor).mockImplementation(async () => mockTelegramReceipt = savedTelegram("contributor-signed"));
  jest.mocked(claim.broadcastQaTelegramBadgeClaim).mockImplementation(async () => mockTelegramReceipt = savedTelegram("broadcast-attempted"));
  jest.mocked(claim.checkQaTelegramBadgeClaim).mockResolvedValueOnce(unknown()).mockResolvedValue({
    status: "confirmed", transactionHash: "0xclaim", achievementTypeHash: "0xdefinition",
    userTypeHash: "0xqa-user", message: "Telegram Verification confirmed.", confirmations: "6",
  });
  render(<QaAchievementClaimPage telegramBadge />);
  await screen.findByText("Connected: another wallet");
  expect(screen.getByRole("button", { name: "Confirm & sign" })).toBeDisabled();
  mockLock = CONTRIBUTOR;
  fireEvent.click(screen.getByRole("button", { name: "Check wallet" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Confirm & sign" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Confirm & sign" }));
  await screen.findByText(/Submission was attempted/);
  fireEvent.click(screen.getByRole("button", { name: "Check confirmation" }));
  await screen.findByRole("heading", { name: "Claim confirmed" });
  expect(claim.signQaTelegramBadgeClaimContributor).toHaveBeenCalledTimes(1);
  expect(claim.broadcastQaTelegramBadgeClaim).toHaveBeenCalledTimes(1);
  expect(claim.checkQaTelegramBadgeClaim).toHaveBeenCalledWith(mockClient, QA_TELEGRAM_BADGE_ADDRESS, expect.any(Function));
  expect(claim.signQaFirstWinClaimContributor).not.toHaveBeenCalled();
  expect(claim.signQaAchievementClaimContributor).not.toHaveBeenCalled();
});
