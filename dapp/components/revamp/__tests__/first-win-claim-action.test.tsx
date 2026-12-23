import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { FirstSubmissionClaimAction, FirstWinClaimAction, TelegramBadgeClaimAction } from "../first-win-claim-action";
import { ProfileBadges } from "../profile-badges";
import {
  QA_ACHIEVEMENTS_PROFILE, QA_ACHIEVEMENTS_PROTOCOL, QA_FIRST_WIN_ADDRESS, QA_FIRST_WIN_REGISTRY,
  QA_FIRST_WIN_LOCK, QA_D05_WIN_ADDRESS, QA_D05_WIN_LOCK, QA_D08_WIN_ADDRESS, QA_D08_WIN_LOCK,
  QA_TELEGRAM_BADGE_ADDRESS,
} from "@/lib/revamp/qa-achievements-pins";
import * as api from "@/lib/revamp/qa-achievements-claim-transactions";

const mockClient = { addressPrefix: "ckt" };
const mockRegister = jest.fn();
jest.mock("@/lib/providers/pending-transaction-provider",()=>({usePendingTransactions:()=>({register:mockRegister})}));
const mockLock: api.QaFirstWinClaimReceipt["targetLockHash"] = "0xabc";
const account = (address = QA_FIRST_WIN_ADDRESS as string,
  lock = address === QA_FIRST_WIN_ADDRESS ? QA_FIRST_WIN_LOCK : mockLock) => ({
  client: mockClient, getRecommendedAddressObj: async () => ({ toString: () => address, script: { hash: () => lock } }),
});
let mockSigner = account();
let mockProtocol: string;
jest.mock("@ckb-ccc/connector-react", () => ({ ccc: {
  ...jest.requireActual("@ckb-ccc/core"), useSigner: () => mockSigner,
} }));
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({
  getIsolatedRuntime: () => ({ network: "testnet", profileHash: QA_ACHIEVEMENTS_PROFILE, protocol: { typeHash: mockProtocol } }),
}));
jest.mock("@/lib/revamp/qa-achievements-claim-transactions", () => ({
  verifyQaFirstSubmissionClaimReceipt: jest.fn(), readQaAchievementClaimReceipt: jest.fn(),
  qaAchievementClaimReceiptKey: () => "submission", checkQaAchievementClaim: jest.fn(),
  signQaAchievementClaimContributor: jest.fn(), broadcastQaAchievementClaim: jest.fn(),
  verifyQaFirstWinClaimReceipt: jest.fn(), readQaFirstWinClaimReceipt: jest.fn(),
  qaFirstWinClaimReceiptKey: (target: string) => target === QA_D05_WIN_ADDRESS ? "win-d05" : target === QA_D08_WIN_ADDRESS ? "win-d08" : "win", checkQaFirstWinClaim: jest.fn(),
  signQaFirstWinClaimContributor: jest.fn(), broadcastQaFirstWinClaim: jest.fn(),
  verifyQaTelegramBadgeClaimReceipt: jest.fn(), readQaTelegramBadgeClaimReceipt: jest.fn(),
  qaTelegramBadgeClaimReceiptKey: () => "telegram", checkQaTelegramBadgeClaim: jest.fn(),
  signQaTelegramBadgeClaimContributor: jest.fn(), broadcastQaTelegramBadgeClaim: jest.fn(),
}));

const verify = jest.mocked(api.verifyQaFirstWinClaimReceipt);
const read = jest.mocked(api.readQaFirstWinClaimReceipt);
const sign = jest.mocked(api.signQaFirstWinClaimContributor);
const broadcast = jest.mocked(api.broadcastQaFirstWinClaim);
const check = jest.mocked(api.checkQaFirstWinClaim);
const confirmed = jest.fn();
const show = () => <FirstWinClaimAction address={QA_FIRST_WIN_ADDRESS} onConfirmed={confirmed} />;
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const tx = { transactionHash: "0xaa", achievementTypeHash: QA_FIRST_WIN_REGISTRY, userTypeHash: "0xbbb" } as const;

const telegramReady = "Your Telegram identity is verified. This badge is ready to claim.";
const winReady = "Awarded when you win your first quest.";
function card(kind: "win" | "telegram") {
  const telegram = kind === "telegram";
  const address = telegram ? QA_TELEGRAM_BADGE_ADDRESS : QA_FIRST_WIN_ADDRESS;
  const classification = telegram ? "telegram-verification" : "first-quest-win";
  const id = QA_FIRST_WIN_REGISTRY + (telegram ? ":2" : ":1");
  const Action = telegram ? TelegramBadgeClaimAction : FirstWinClaimAction;
  return <ProfileBadges scopeKey={address} connected loading={false} error={null}
    definitionsStatus="ready" eligibilityUnavailableReason={null} onRetry={jest.fn()} onConnect={jest.fn()}
    badges={[{ id, classification, title: telegram ? "Telegram Verification" : "First Quest Win",
      claimable: true, claimed: false, claimedAt: null, description: telegram ? telegramReady : winReady,
      image: { kind: "none" }, metadataNeventId: "" }]}
    onClaimed={confirmed} claimActions={[{ badgeId: id, classification,
      render: (onConfirmed, renderInfo) => <Action address={address} onConfirmed={onConfirmed} renderInfo={renderInfo} />,
    }]} />;
}

function save(phase: api.QaFirstWinClaimReceipt["phase"], address: string = QA_FIRST_WIN_ADDRESS) {
  const lockHash = address === QA_D05_WIN_ADDRESS ? QA_D05_WIN_LOCK : address === QA_D08_WIN_ADDRESS ? QA_D08_WIN_LOCK : QA_FIRST_WIN_LOCK;
  const fields = {
    ...tx, schema: "ckboost-qa-first-quest-win-receipt/v1", targetAddress: address, targetLockHash: lockHash, phase,
    winProof: { eligible: true, lockHash },
    feeShannons: "1601", storageIncreaseShannons: "5600000000",
  };
  const receipt = fields as unknown as api.QaFirstWinClaimReceipt;
  localStorage.setItem(api.qaFirstWinClaimReceiptKey(address), JSON.stringify(receipt));
  read.mockReturnValue(receipt);
  return receipt;
}

beforeEach(() => {
  jest.resetAllMocks();
  localStorage.removeItem("win");
  mockProtocol = QA_ACHIEVEMENTS_PROTOCOL;
  mockSigner = account();
  read.mockReturnValue(null);
  verify.mockResolvedValue(undefined);
  sign.mockImplementation(async () => save("contributor-signed"));
  broadcast.mockImplementation(async () => save("broadcast-attempted"));
  check.mockResolvedValue({ ...tx, status: "unknown", message: "" });
});
afterEach(() => { localStorage.removeItem("win"); localStorage.removeItem("win-d05"); localStorage.removeItem("win-d08"); localStorage.removeItem("telegram"); localStorage.removeItem("submission"); });

describe.each([
  {label:"D05", winner:QA_D05_WIN_ADDRESS, lock:QA_D05_WIN_LOCK, key:"win-d05"} as const,
  {label:"D08", winner:QA_D08_WIN_ADDRESS, lock:QA_D08_WIN_LOCK, key:"win-d08"} as const,
])("completion approval for $label", ({winner,lock,key}) => {
  it("resets the old review and tracks only the fixed completion approval through signature and submission", async () => {
    save("admin-signed");
    const page = render(show());
    fireEvent.click(await screen.findByText("Claim badge"));
    expect(screen.getByText("Confirm & sign")).toBeVisible();
    mockSigner = account(winner, lock);
    read.mockReturnValue(null);
    page.rerender(<FirstWinClaimAction address={winner} onConfirmed={confirmed} />);
    const start = await screen.findByRole("button", { name: "Claim badge" });
    expect(screen.queryByText("Awaiting admin approval")).toBeNull();
    fireEvent.click(start);
    expect(await screen.findByText("Awaiting admin approval")).toBeVisible();
    expect(sign).not.toHaveBeenCalled();
    expect(broadcast).not.toHaveBeenCalled();
    expect(screen.queryByText("Confirm & sign")).toBeNull();
    expect(read).toHaveBeenLastCalledWith(winner);
    const receipt = save("admin-signed", winner);
    sign.mockImplementationOnce(async () => save("contributor-signed", winner));
    broadcast.mockImplementationOnce(async () => save("broadcast-attempted", winner));
    act(() => { window.dispatchEvent(new StorageEvent("storage", { key: "win" })); });
    expect(screen.getByText("Awaiting admin approval")).toBeVisible();
    act(() => { window.dispatchEvent(new StorageEvent("storage", { key })); });
    fireEvent.click(await screen.findByText("Claim badge"));
    expect(verify).toHaveBeenLastCalledWith(receipt, mockClient);
    click("Cancel");
    expect(sign).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByText("Claim badge"));
    click("Confirm & sign");
    fireEvent.click(await screen.findByText("Submit signed claim"));
    await screen.findByText("Check confirmation");
    expect(sign).toHaveBeenCalledWith(mockSigner, winner, expect.any(Function), undefined, expect.any(Function));
    expect(broadcast).toHaveBeenCalledWith(mockSigner, winner, expect.any(Function));
    expect(check).toHaveBeenLastCalledWith(mockClient, winner, expect.any(Function));
  });

  it("rejects a completion approval carrying the other winner's proof before confirmation or signing", async () => {
    mockSigner = account(winner, lock);
    const receipt = save("admin-signed", winner);
    receipt.winProof.lockHash = QA_FIRST_WIN_LOCK;
    localStorage.setItem(key, JSON.stringify(receipt));
    render(<FirstWinClaimAction address={winner} onConfirmed={confirmed} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("does not match");
    expect(verify).not.toHaveBeenCalled();
    expect(check).not.toHaveBeenCalled();
    expect(sign).not.toHaveBeenCalled();
  });
});

describe("first submission contributor", () => {
  const address = "ckt1contributor";
  const fields: Partial<api.QaAchievementClaimReceipt> = { ...tx, schema: "ckboost-qa-first-submission-receipt/v1", phase: "admin-signed",
    targetAddress: address, targetLockHash: mockLock, feeShannons: "1601", storageIncreaseShannons: "5600000000",
  };
  const receipt = fields as api.QaAchievementClaimReceipt;
  const readSubmission = jest.mocked(api.readQaAchievementClaimReceipt);
  const checkSubmission = jest.mocked(api.checkQaAchievementClaim);
  const verifySubmission = jest.mocked(api.verifyQaFirstSubmissionClaimReceipt);
  const display = () => render(<FirstSubmissionClaimAction address={address} onConfirmed={confirmed} />);
  const receive = (value: api.QaAchievementClaimReceipt) => {
    localStorage.setItem("submission", JSON.stringify(value));
    readSubmission.mockReturnValue(value);
  };
  beforeEach(() => {
    mockSigner = account(address);
    readSubmission.mockReturnValue(null);
    checkSubmission.mockResolvedValue({ ...tx, status: "unknown", message: "" });
  });

  it("lets a contributor review the need for approval before any wallet request", async () => {
    display();
    const start = await screen.findByRole("button", {name: "Claim badge"});
    start.focus();
    fireEvent.click(start);
    expect(await screen.findByText("Awaiting admin approval")).toHaveFocus();
    expect(await screen.findByRole("link", {name: "Review First Submission"}))
      .toHaveAttribute("href", "/revamp/profile/badges/first-submission?address=" + address);
    expect(checkSubmission).not.toHaveBeenCalled();
    receive(receipt);
    screen.getByRole("button", {name:"Refresh approval"}).focus();
    click("Refresh approval");
    expect(await screen.findByRole("button", {name: "Claim badge"})).toHaveFocus();
    fireEvent.click(await screen.findByRole("button", {name: "Claim badge"}));
    expect(verifySubmission).toHaveBeenCalledWith(receipt, mockClient);
    expect(screen.getByText("Review First Submission")).toBeVisible();
    click("Cancel");
    expect(api.signQaAchievementClaimContributor).not.toHaveBeenCalled();
    expect(api.broadcastQaAchievementClaim).not.toHaveBeenCalled();
    expect(verify).not.toHaveBeenCalled();
  });

  it("rejects mismatched proof before showing costs or allowing signature", async () => {
    receive(receipt);
    verifySubmission.mockRejectedValue(new Error("Wrong authorization"));
    display();
    expect(await screen.findByRole("alert")).toHaveTextContent("Wrong authorization");
    expect(screen.queryByText(/Network fee/)).toBeNull();
    expect(checkSubmission).not.toHaveBeenCalled();
    expect(api.signQaAchievementClaimContributor).not.toHaveBeenCalled();
  });

  it("only checks a submitted claim and moves to claimed after confirmation", async () => {
    receive({...receipt, phase:"broadcast-attempted"});
    display();
    await screen.findByRole("button", {name:"Check confirmation"});
    checkSubmission.mockResolvedValue({...tx, status:"confirmed", confirmations:"6", message:""});
    click("Check confirmation");
    await waitFor(() => expect(confirmed).toHaveBeenCalledTimes(1));
    expect(api.signQaAchievementClaimContributor).not.toHaveBeenCalled();
    expect(api.broadcastQaAchievementClaim).not.toHaveBeenCalled();
  });
});

it("stays unavailable on a different protocol, recipient, or connected wallet", async () => {
  mockProtocol = "0xother";
  const page = render(show());
  expect(page.container).toBeEmptyDOMElement();
  mockProtocol = QA_ACHIEVEMENTS_PROTOCOL;
  page.rerender(<FirstWinClaimAction address="ckt1other" onConfirmed={confirmed} />);
  expect(page.container).toBeEmptyDOMElement();
  mockSigner = account("ckt1unexpected");
  page.rerender(show());
  expect(await screen.findByRole("alert")).toHaveTextContent("Reconnect");
  expect(read).not.toHaveBeenCalled();
});

it("refreshes an approval, reviews costs and requires separate manual signing and submission", async () => {
  render(show());
  fireEvent.click(await screen.findByRole("button", { name: "Claim badge" }));
  expect(await screen.findByText("Awaiting admin approval")).toBeVisible();
  expect(check).not.toHaveBeenCalled();
  save("admin-signed");
  click("Refresh approval");
  await screen.findByText("Claim badge");
  expect(verify).toHaveBeenCalled();
  click("Claim badge");
  expect(screen.getByText(/Storage 56 tCKB/)).toHaveTextContent("Network fee 0.00001601 tCKB");
  click("Cancel");
  expect(sign).not.toHaveBeenCalled();
  click("Claim badge");
  screen.getByRole("button", {name: "Confirm & sign"}).focus();
  click("Confirm & sign");
  await screen.findByText("Submit signed claim");
  expect(screen.getByText("Signature saved")).toHaveFocus();
  expect(mockRegister).not.toHaveBeenCalled();
  expect(sign).toHaveBeenCalledTimes(1);
  expect(broadcast).not.toHaveBeenCalled();
  click("Submit signed claim");
  await screen.findByText("Check confirmation");
  expect(mockRegister).toHaveBeenCalledWith(tx.transactionHash, {label:"First Quest Win claim"});
  expect(broadcast).toHaveBeenCalledTimes(1);
  expect(confirmed).not.toHaveBeenCalled();
  click("Check confirmation");
  await screen.findByText("Check confirmation");
  expect(screen.queryByText("Submit signed claim")).toBeNull();
  check.mockResolvedValue({ ...tx, status: "pending", confirmations: "5", message: "" });
  click("Check confirmation");
  await screen.findByText(/5\/6/);
  expect(confirmed).not.toHaveBeenCalled();
  check.mockResolvedValue({ ...tx, status: "confirmed", confirmations: "6", message: "" });
  click("Check confirmation");
  await screen.findByText("Badge claimed");
  expect(confirmed).toHaveBeenCalledTimes(1);
  expect(broadcast).toHaveBeenCalledTimes(1);
  expect(sign).toHaveBeenCalledTimes(1);
});

it("keeps the first win description until the contributor inspects an unapproved claim", async () => {
  render(card("win"));
  const start = await screen.findByRole("button", { name: "Claim badge" });
  expect(screen.getByText(winReady)).toBeVisible();
  expect(screen.queryByText("Awaiting admin approval")).toBeNull();
  start.focus();
  fireEvent.click(start);
  expect(await screen.findByText("Awaiting admin approval")).toBeVisible();
  expect(screen.getByText("Awaiting admin approval")).toHaveFocus();
  expect(screen.getByText("An administrator must approve your claim before you can sign.")).toBeVisible();
  expect(screen.queryByText(/request (sent|submitted)|administrator (notified|contacted)/i)).toBeNull();
  expect(screen.queryByText("Confirm & sign")).toBeNull();
  expect(screen.getByRole("button", { name: "Refresh approval" })).toBeVisible();
  expect(check).not.toHaveBeenCalled();
  expect(sign).not.toHaveBeenCalled();
  expect(broadcast).not.toHaveBeenCalled();
  expect(confirmed).not.toHaveBeenCalled();
});

it("rechecks before signing and only reads the receipt for a claim completed elsewhere", async () => {
  save("admin-signed");
  render(show());
  await screen.findByText("Claim badge");
  click("Claim badge");
  check.mockResolvedValue({ ...tx, status: "confirmed", confirmations: "12", message: "" });
  click("Confirm & sign");
  await screen.findByText("Badge claimed");
  expect(confirmed).toHaveBeenCalledTimes(1);
  expect(sign).not.toHaveBeenCalled();
  expect(broadcast).not.toHaveBeenCalled();
});

it("retains the attempted receipt after a lost response and never offers another submission", async () => {
  save("contributor-signed");
  broadcast.mockImplementationOnce(async () => { save("broadcast-attempted"); throw Error("Response lost"); });
  render(show());
  await screen.findByText("Submit signed claim");
  expect(broadcast).not.toHaveBeenCalled();
  click("Submit signed claim");
  await screen.findByRole("alert");
  click("Refresh approval");
  await screen.findByText("Check confirmation");
  expect(screen.queryByText("Submit signed claim")).toBeNull();
  expect(broadcast).toHaveBeenCalledTimes(1);
  expect(sign).not.toHaveBeenCalled();
});

it("blocks invalid signatures and a missing durable copy instead of trusting memory alone", async () => {
  save("admin-signed");
  verify.mockRejectedValueOnce(Error("Invalid witness"));
  render(show());
  expect(await screen.findByRole("alert")).toHaveTextContent("Invalid witness");
  localStorage.removeItem("win");
  click("Refresh approval");
  expect(await screen.findByRole("alert")).toHaveTextContent("saved approval changed");
  expect(check).not.toHaveBeenCalled();
  expect(screen.queryByText("Claim badge")).toBeNull();
});

it("does not move focus back to a badge if the contributor moved on while waiting", async () => {
  render(<>{show()}<button>Other action</button></>);
  const start = await screen.findByRole("button", { name: "Claim badge" });
  start.focus();
  fireEvent.click(start);
  const other = screen.getByRole("button", { name: "Other action" });
  other.focus();
  await screen.findByText("Awaiting admin approval");
  expect(other).toHaveFocus();
  save("admin-signed");
  act(() => { window.dispatchEvent(new StorageEvent("storage", { key: "win" })); });
  await screen.findByText("Claim badge");
  expect(other).toHaveFocus();
});

it("invalidates an open review when another tab submits", async () => {
  save("admin-signed");
  render(show());
  await screen.findByText("Claim badge");
  click("Claim badge");
  save("broadcast-attempted");
  act(() => { window.dispatchEvent(new StorageEvent("storage", { key: "win" })); });
  await screen.findByText("Check confirmation");
  expect(screen.queryByText("Confirm & sign")).toBeNull();
  expect(sign).not.toHaveBeenCalled();
  expect(broadcast).not.toHaveBeenCalled();
});

it("discards a late confirmation check when the wallet changes during review", async () => {
  save("admin-signed");
  const page = render(show());
  await screen.findByText("Claim badge");
  click("Claim badge");
  let finish!: (value: api.QaAchievementClaimConfirmation) => void;
  check.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  click("Confirm & sign");
  await waitFor(() => expect(check).toHaveBeenCalledTimes(2));
  mockSigner = account("ckt1other");
  page.rerender(show());
  await screen.findByRole("alert");
  await act(async () => finish({ ...tx, status: "unknown", message: "" }));
  expect(sign).not.toHaveBeenCalled();
  expect(confirmed).not.toHaveBeenCalled();
  expect(screen.queryByText("Confirm & sign")).toBeNull();
});

describe("Telegram Verification", () => {
  const approval = jest.mocked(api.readQaTelegramBadgeClaimReceipt);
  const verifyTelegram = jest.mocked(api.verifyQaTelegramBadgeClaimReceipt);
  const checkTelegram = jest.mocked(api.checkQaTelegramBadgeClaim);
  const signTelegram = jest.mocked(api.signQaTelegramBadgeClaimContributor);
  const submitTelegram = jest.mocked(api.broadcastQaTelegramBadgeClaim);
  const showTelegram = () => <TelegramBadgeClaimAction address={QA_TELEGRAM_BADGE_ADDRESS} onConfirmed={confirmed} />;

  function saveTelegram(phase: api.QaTelegramBadgeClaimReceipt["phase"]) {
    const receipt = {
      ...tx, targetAddress: QA_TELEGRAM_BADGE_ADDRESS, targetLockHash: mockLock, phase,
      schema: "ckboost-qa-telegram-badge-receipt/v1",
      telegramProof: { eligible: true, lockHash: mockLock, evidence: "never-render-proof-data" },
      feeShannons: "1601", storageIncreaseShannons: "5600000000",
    } as unknown as api.QaTelegramBadgeClaimReceipt;
    localStorage.setItem("telegram", JSON.stringify(receipt));
    approval.mockReturnValue(receipt);
    return receipt;
  }

  beforeEach(() => {
    mockSigner = account(QA_TELEGRAM_BADGE_ADDRESS);
    approval.mockReturnValue(null);
    verifyTelegram.mockResolvedValue(undefined);
    checkTelegram.mockResolvedValue({ ...tx, status: "unknown", message: "" });
    signTelegram.mockImplementation(async () => saveTelegram("contributor-signed"));
    submitTelegram.mockImplementation(async () => saveTelegram("broadcast-attempted"));
  });

  it("uses the original card copy only until signing, then follows submission and confirmation checks", async () => {
    saveTelegram("admin-signed");
    render(card("telegram"));
    await screen.findByText("Claim badge");
    expect(screen.getByText(telegramReady)).toBeVisible();
    click("Claim badge");
    expect(screen.getByText(telegramReady)).toBeVisible();
    click("Confirm & sign");
    await screen.findByText("Submit signed claim");
    expect(screen.getByText(/Your claim is signed/)).toBeVisible();
    expect(screen.queryByText(telegramReady)).toBeNull();
    let submit!: (receipt: api.QaTelegramBadgeClaimReceipt) => void;
    submitTelegram.mockReturnValueOnce(new Promise(resolve => { submit = resolve; }));
    click("Submit signed claim");
    expect(screen.queryByText(telegramReady)).toBeNull();
    await screen.findByText("Submitting your signed claim…");
    expect(screen.getByText("After submission, you can check confirmation here.")).toBeVisible();
    await act(async () => submit(saveTelegram("broadcast-attempted")));
    const tracking = "This badge will appear in Claimed after six confirmations.";
    expect(screen.getByText(tracking)).toBeVisible();
    let finish!: (value: api.QaAchievementClaimConfirmation) => void;
    checkTelegram.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    click("Check confirmation");
    await screen.findByText("Checking confirmation…");
    expect(screen.getByText(tracking)).toBeVisible();
    expect(screen.queryByText(telegramReady)).toBeNull();
    await act(async () => finish({ ...tx, status: "pending", confirmations: "5", message: "" }));
    await screen.findByText(/5\/6/);
    expect(screen.getByText(tracking)).toBeVisible();
    expect(signTelegram).toHaveBeenCalledTimes(1);
    expect(submitTelegram).toHaveBeenCalledTimes(1);
  });

  it("restores receipt progress and discards a late Telegram confirmation after switching to the winning wallet", async () => {
    saveTelegram("broadcast-attempted");
    const view = render(card("telegram"));
    expect(screen.queryByText(telegramReady)).toBeNull();
    await screen.findByText("Check confirmation");
    expect(screen.getByText(/appear in Claimed/)).toBeVisible();
    let finish!: (value: api.QaAchievementClaimConfirmation) => void;
    checkTelegram.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    click("Check confirmation");
    await waitFor(() => expect(checkTelegram).toHaveBeenCalledTimes(2));
    mockSigner = account();
    save("admin-signed");
    view.rerender(card("win"));
    await screen.findByText("Claim badge");
    await act(async () => finish({ ...tx, status: "confirmed", confirmations: "6", message: "" }));
    expect(screen.getByText(winReady)).toBeVisible();
    expect(screen.queryByText(/appear in Claimed/)).toBeNull();
    expect(confirmed).not.toHaveBeenCalled();
    save("contributor-signed");
    act(() => { window.dispatchEvent(new StorageEvent("storage", { key: "win" })); });
    await screen.findByText("Submit signed claim");
    expect(screen.getByText(/Your claim is signed/)).toBeVisible();
    expect(screen.queryByText(winReady)).toBeNull();
    expect(sign).not.toHaveBeenCalled();
    expect(broadcast).not.toHaveBeenCalled();
  });

  it("does not describe a rejected Telegram claim as ready or awaiting confirmation", async () => {
    saveTelegram("broadcast-attempted");
    checkTelegram.mockResolvedValueOnce({ ...tx, status: "rejected", message: "" });
    render(card("telegram"));
    await screen.findByText("The network rejected this claim.");
    expect(screen.queryByText(telegramReady)).toBeNull();
    expect(screen.queryByText(/appear in Claimed/)).toBeNull();
    expect(screen.queryByText("Submit signed claim")).toBeNull();
  });

  it("moves focus only on explicit review and cancel, keeping the signing action opt-in", async () => {
    saveTelegram("admin-signed");
    render(showTelegram());
    const start = await screen.findByRole("button", { name: "Claim badge" });
    expect(start).not.toHaveFocus();
    start.focus();
    fireEvent.click(start);
    const cancel = screen.getByRole("button", { name: "Cancel" });
    expect(cancel).toHaveFocus();
    const summary = "Review Telegram Verification Storage 56\u00a0tCKB · Network fee 0.00001601\u00a0tCKB";
    expect(cancel).toHaveAccessibleDescription(summary);
    expect(screen.getByRole("button", { name: "Confirm & sign" })).toHaveAccessibleDescription(summary);
    fireEvent.click(cancel);
    expect(screen.getByRole("button", { name: "Claim badge" })).toHaveFocus();
    expect(signTelegram).not.toHaveBeenCalled();
    expect(submitTelegram).not.toHaveBeenCalled();
  });

  it("allows inspection before approval and requires separate signature and submit clicks after approval", async () => {
    save("admin-signed");
    render(showTelegram());
    await screen.findByText("Claim badge");
    click("Claim badge");
    await screen.findByText("Awaiting admin approval");
    expect(screen.queryByText("Confirm & sign")).toBeNull();
    expect(signTelegram).not.toHaveBeenCalled();
    expect(checkTelegram).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(screen.queryByRole("link")).toBeNull();
    const receipt = saveTelegram("admin-signed");
    click("Refresh approval");
    await screen.findByText("Claim badge");
    expect(verifyTelegram).toHaveBeenCalledWith(receipt, mockClient);
    click("Claim badge");
    expect(screen.getByText("Review Telegram Verification")).toBeVisible();
    expect(screen.getByText(/Storage 56 tCKB/)).toHaveTextContent("Network fee 0.00001601 tCKB");
    expect(screen.queryByText(/never-render-proof-data/)).toBeNull();
    click("Confirm & sign");
    await screen.findByText("Submit signed claim");
    expect(signTelegram).toHaveBeenCalledWith(mockSigner, QA_TELEGRAM_BADGE_ADDRESS, expect.any(Function), undefined, expect.any(Function));
    expect(submitTelegram).not.toHaveBeenCalled();
    click("Submit signed claim");
    await screen.findByText("Check confirmation");
    checkTelegram.mockResolvedValue({ ...tx, status: "pending", confirmations: "5", message: "" });
    click("Check confirmation");
    await screen.findByText(/5\/6/);
    expect(confirmed).not.toHaveBeenCalled();
    checkTelegram.mockResolvedValue({ ...tx, status: "confirmed", confirmations: "6", message: "" });
    click("Check confirmation");
    await screen.findByText("Badge claimed");
    expect(confirmed).toHaveBeenCalledTimes(1);
    expect(signTelegram).toHaveBeenCalledTimes(1);
    expect(submitTelegram).toHaveBeenCalledTimes(1);
    expect(sign).not.toHaveBeenCalled();
    expect(broadcast).not.toHaveBeenCalled();
  });

  it("fails closed when the connected wallet or receipt proof does not match", async () => {
    saveTelegram("admin-signed");
    mockSigner = account();
    const view = render(showTelegram());
    expect(await screen.findByRole("alert")).toHaveTextContent("Reconnect");
    expect(approval).not.toHaveBeenCalled();
    mockSigner = account(QA_TELEGRAM_BADGE_ADDRESS);
    verifyTelegram.mockRejectedValueOnce(Error("Invalid Telegram proof."));
    view.rerender(showTelegram());
    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid Telegram proof.");
    expect(screen.queryByText("Claim badge")).toBeNull();
    expect(checkTelegram).not.toHaveBeenCalled();
    expect(signTelegram).not.toHaveBeenCalled();
  });

  it("recovers an attempted claim from another tab and never repeats the broadcast", async () => {
    saveTelegram("admin-signed");
    render(showTelegram());
    await screen.findByText("Claim badge");
    click("Claim badge");
    saveTelegram("broadcast-attempted");
    act(() => { window.dispatchEvent(new StorageEvent("storage", { key: "telegram" })); });
    await screen.findByText("Check confirmation");
    expect(screen.queryByText("Confirm & sign")).toBeNull();
    expect(screen.queryByText("Submit signed claim")).toBeNull();
    expect(signTelegram).not.toHaveBeenCalled();
    expect(submitTelegram).not.toHaveBeenCalled();
  });
});
