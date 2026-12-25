import "@testing-library/jest-dom";
import { fireEvent, render, screen, within } from "@testing-library/react";
import {
  QA_ACHIEVEMENTS_OWNER, QA_ACHIEVEMENTS_PROFILE, QA_ACHIEVEMENTS_PROTOCOL, QA_FIRST_WIN_ADDRESS, QA_FIRST_WIN_REGISTRY, QA_TELEGRAM_BADGE_ADDRESS,
  QA_FIRST_WIN_LOCK, QA_D05_WIN_ADDRESS, QA_D05_WIN_LOCK, QA_D08_WIN_ADDRESS, QA_D08_WIN_LOCK,
} from "@/lib/revamp/qa-achievements-pins";
import { ProfileBadgesPage } from "../profile-badges-page";

const mockAccount = jest.fn();
const mockProtocol = jest.fn();
const mockRuntime = jest.fn();
const mockData = jest.fn();

jest.mock("@ckb-ccc/connector-react", () => ({ ccc: { useCcc: () => ({ open: jest.fn() }) } }));
jest.mock("@/lib/providers/protocol-provider", () => ({ useProtocol: () => mockProtocol() }));
jest.mock("@/lib/revamp/use-header-account", () => ({ useHeaderAccount: () => mockAccount() }));
jest.mock("@/lib/revamp/use-profile-badges", () => ({ useProfileBadges: () => mockData() }));
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({ getIsolatedRuntime: () => mockRuntime() }));
jest.mock("../site-shell", () => ({ RevampSiteShell: ({ children }: { children: React.ReactNode }) => children }));
jest.mock("../first-win-claim-action", () => {
  const Action = ({ address, onConfirmed, renderInfo }: {
    address: string; onConfirmed: () => void; renderInfo: (description?: string) => React.ReactNode;
  }) => <>{renderInfo()}<button onClick={onConfirmed}>{address}</button></>;
  return { FirstWinClaimAction: Action, TelegramBadgeClaimAction: Action, FirstSubmissionClaimAction: Action };
});

const runtime = { network: "testnet", profileHash: QA_ACHIEVEMENTS_PROFILE, protocol: { typeHash: QA_ACHIEVEMENTS_PROTOCOL } };
const badge = {
  id: QA_FIRST_WIN_REGISTRY + ":1", title: "First Quest Win", claimed: false, claimedAt: null, claimable: true,
  earnedAt: 1797409731928, description: null, metadataNeventId: "", image: { kind: "none" }, classification: "first-quest-win",
};
const account = { isConnected: true, address: QA_FIRST_WIN_ADDRESS, lockHash: QA_FIRST_WIN_LOCK, refresh: jest.fn() };
const data = { badges: [badge], definitionsStatus: "ready", retry: jest.fn() };
const protocol = { protocolCell: { cellOutput: { type: { hash: () => QA_ACHIEVEMENTS_PROTOCOL } } }, refreshProtocolData: jest.fn(async () => {}) };

beforeEach(() => {
  jest.clearAllMocks();
  mockAccount.mockReturnValue(account);
  mockProtocol.mockReturnValue(protocol);
  mockRuntime.mockReturnValue(runtime);
  mockData.mockReturnValue(data);
});

it("refreshes only badges without resetting the wallet scope on confirmation and focuses the claimed tab", async () => {
  const { rerender } = render(<ProfileBadgesPage />);
  fireEvent.click(await screen.findByRole("button", { name: QA_FIRST_WIN_ADDRESS }));
  expect(account.refresh).not.toHaveBeenCalled();
  expect(protocol.refreshProtocolData).not.toHaveBeenCalled();
  expect(data.retry).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("tab", { name: "Claimed (0)" })).toHaveFocus();
  mockData.mockReturnValue({ ...data, badges: [{ ...badge, claimed: true, claimable: false, claimedAt: 1797410000000 }] });
  rerender(<ProfileBadgesPage />);
  expect(screen.getByRole("tab", { name: "Claimed (1)" })).toHaveAttribute("aria-selected", "true");
  expect(within(screen.getByRole("article")).getByText("Claimed")).toBeInTheDocument();
  expect(screen.queryByText(QA_FIRST_WIN_ADDRESS)).toBeNull();
});

it.each([
  {label:"D05", winner:QA_D05_WIN_ADDRESS, lock:QA_D05_WIN_LOCK},
  {label:"D08", winner:QA_D08_WIN_ADDRESS, lock:QA_D08_WIN_LOCK},
])("offers the $label winner's verified badge only under their own profile and lock", async ({winner,lock}) => {
  const view = render(<ProfileBadgesPage />);
  expect(await screen.findByRole("button", { name: QA_FIRST_WIN_ADDRESS })).toBeVisible();
  mockAccount.mockReturnValue({ ...account, address: winner });
  view.rerender(<ProfileBadgesPage />);
  expect(screen.queryByRole("button", { name: /^ckt1/ })).toBeNull();
  mockAccount.mockReturnValue({ ...account, address: winner, lockHash: lock });
  view.rerender(<ProfileBadgesPage />);
  expect(await screen.findByRole("button", { name: winner })).toBeVisible();
  expect(screen.queryByText(QA_FIRST_WIN_ADDRESS)).toBeNull();
  mockData.mockReturnValue({ ...data, badges: [{ ...badge, claimed: true, claimable: false }] });
  view.rerender(<ProfileBadgesPage />);
  expect(screen.queryByRole("button", { name: /^ckt1/ })).toBeNull();
});

it.each([
  ["mainnet", () => mockRuntime.mockReturnValue({ ...runtime, network: "mainnet" })],
  ["unconfigured runtime", () => mockRuntime.mockReturnValue(null)],
  ["another profile", () => mockRuntime.mockReturnValue({ ...runtime, profileHash: "other" })],
  ["another protocol", () => mockProtocol.mockReturnValue({ ...protocol, protocolCell: { cellOutput: { type: { hash: () => "other" } } } })],
  ["another wallet", () => mockAccount.mockReturnValue({ ...account, address: "ckt1other" })],
  ["the other winner's lock", () => mockAccount.mockReturnValue({ ...account, lockHash: QA_D05_WIN_LOCK })],
  ["another slot", () => mockData.mockReturnValue({ ...data, badges: [{ ...badge, id: QA_FIRST_WIN_REGISTRY + ":2" }] })],
  ["missing publication time", () => mockData.mockReturnValue({ ...data, badges: [{ ...badge, earnedAt: undefined }] })],
] as const)("keeps an eligible badge read-only for %s", (_, change) => {
  change();
  render(<ProfileBadgesPage />);
  expect(screen.getByText("Eligible")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /^ckt1/ })).toBeNull();
  expect(screen.getAllByRole("link").map(a => a.getAttribute("href"))).toEqual(["/revamp/profile"]);
});

it("does not offer a claim while eligibility is unknown", () => {
  mockData.mockReturnValue({ ...data, eligibilityUnavailableReason: "Pending", badges: [{ ...badge, claimable: null }] });
  render(<ProfileBadgesPage />);
  expect(screen.getByRole("tab", { name: "Claimable (—)" })).toBeInTheDocument();
  expect(screen.queryByText(QA_FIRST_WIN_ADDRESS)).toBeNull();
});

it("shows a pending First Quest Win check before offering a retry and keeps claimed records accessible", () => {
  const pending = {...data,badges:[{...badge,earnedAt:null,claimable:null}]};
  mockData.mockReturnValue({...pending,firstWinPending:true});
  const page=render(<ProfileBadgesPage/>);
  expect(screen.getByRole("status")).toHaveTextContent("Checking First Quest Win eligibility");
  expect(screen.queryByRole("button",{name:"Retry badges"})).toBeNull();
  expect(screen.queryByRole("button",{name:QA_FIRST_WIN_ADDRESS})).toBeNull();
  fireEvent.click(screen.getByRole("tab",{name:/^Claimed/}));
  expect(screen.getByText("No claimed badges yet")).toBeVisible();
  fireEvent.click(screen.getByRole("tab",{name:/^Claimable/}));
  mockData.mockReturnValue(pending);
  page.rerender(<ProfileBadgesPage/>);
  expect(screen.getByText("Eligibility for First Quest Win could not be verified.")).toBeVisible();
  fireEvent.click(screen.getByRole("button",{name:"Retry badges"}));
  expect(data.retry).toHaveBeenCalledTimes(1);
});

describe("First Submission", () => {
  const first = { ...badge, id: QA_FIRST_WIN_REGISTRY + ":0", title: "First Submission",
    classification: "first-submission", earnedAt: undefined };

  it("keeps the existing review fallback until the current wallet has a verified claim", async () => {
    mockAccount.mockReturnValue({ ...account, address: "ckt1contributor" });
    const pending = { ...data, badges: [{ ...first, claimable: null }] };
    mockData.mockReturnValue({ ...pending, firstSubmissionPending: true });
    const page = render(<ProfileBadgesPage />);
    expect(screen.getByRole("status")).toHaveTextContent("Checking First Submission eligibility");
    expect(screen.queryByRole("link", { name: "Review First Submission" })).toBeNull();
    mockData.mockReturnValue(pending);
    page.rerender(<ProfileBadgesPage />);
    expect(screen.getByRole("link", { name: "Review First Submission" })).toHaveAttribute("href",
      "/revamp/profile/badges/first-submission?address=ckt1contributor");
    mockData.mockReturnValue({ ...data, badges: [first] });
    page.rerender(<ProfileBadgesPage />);
    expect(await screen.findByRole("button", { name: "ckt1contributor" })).toBeVisible();
    expect(screen.getByRole("tab", {name: "Claimable (1)"})).toBeVisible();
    expect(screen.queryByRole("link", { name: "Review First Submission" })).toBeNull();
  });

  it("retains both actions when a winner can also claim First Submission", async () => {
    mockData.mockReturnValue({ ...data, badges: [first, badge] });
    render(<ProfileBadgesPage />);
    for (const card of screen.getAllByRole("article")) {
      expect(await within(card).findByRole("button", {name: account.address})).toBeVisible();
    }
    expect(screen.getByRole("tab", {name: "Claimable (2)"})).toBeVisible();
  });

  it("never enables contributor claims for the owner, an unrelated registry or another runtime", () => {
    mockAccount.mockReturnValue({ ...account, lockHash: QA_ACHIEVEMENTS_OWNER });
    mockData.mockReturnValue({ ...data, badges: [first] });
    const page = render(<ProfileBadgesPage />);
    expect(screen.getByRole("button", {name: "Claim badge"})).toBeDisabled();
    mockAccount.mockReturnValue(account);
    mockData.mockReturnValue({ ...data, badges: [{...first, id: "another:0"}] });
    page.rerender(<ProfileBadgesPage />);
    expect(screen.getByRole("button", {name: "Claim badge"})).toBeDisabled();
    mockData.mockReturnValue({ ...data, badges: [first] });
    mockRuntime.mockReturnValue(null);
    page.rerender(<ProfileBadgesPage />);
    expect(screen.getByRole("button", {name: "Claim badge"})).toBeDisabled();
  });
});

describe("Telegram availability on other QA wallets", () => {
  const first = { ...badge, id: QA_FIRST_WIN_REGISTRY + ":0", title: "First Submission", classification: "first-submission" };
  const telegram = { ...badge, id: QA_FIRST_WIN_REGISTRY + ":2", title: "Telegram Verification",
    classification: "telegram-verification", claimable: null, earnedAt: undefined };
  const unknown = { ...data, eligibilityUnavailableReason: "Pending" };
  const retry = () => screen.queryByRole("button", { name: "Retry badges" });
  beforeEach(() => {
    mockAccount.mockReturnValue({ ...account, address: QA_D08_WIN_ADDRESS, lockHash: QA_D08_WIN_LOCK });
  });

  it("keeps both D08 claims visible without a Telegram failure and retains the claimed count", async () => {
    mockData.mockReturnValue({ ...unknown, badges: [first, badge, telegram] });
    const page = render(<ProfileBadgesPage />);
    const cards = screen.getAllByRole("article");
    expect(cards).toHaveLength(2);
    for (const card of cards)
      expect(await within(card).findByRole("button", { name: QA_D08_WIN_ADDRESS })).toBeVisible();
    expect(screen.getByRole("tab", { name: "Claimable (2)" })).toBeVisible();
    expect(screen.getByRole("tab", { name: "Claimed (0)" })).toBeVisible();
    expect(screen.queryByText(/Telegram/)).toBeNull();
    expect(retry()).toBeNull();

    const won = { ...badge, claimed: true, claimable: false, claimedAt: 1797410000000 };
    mockData.mockReturnValue({ ...unknown, badges: [first, won, telegram] });
    page.rerender(<ProfileBadgesPage />);
    expect(screen.getByRole("tab", { name: "Claimable (1)" })).toBeVisible();
    expect(screen.getByRole("tab", { name: "Claimed (1)" })).toBeVisible();
    expect(screen.queryByText(/Telegram/)).toBeNull();
    expect(retry()).toBeNull();

    mockData.mockReturnValue({ ...unknown, badges: [{ ...first, claimed: true, claimable: false }, won, telegram] });
    page.rerender(<ProfileBadgesPage />);
    expect(screen.getByRole("tab", { name: "Claimable (—)" })).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("designated QA wallet");
    expect(screen.queryByText(/caught up/)).toBeNull();
    expect(retry()).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Claimed (2)" }));
    expect(screen.getAllByRole("article")).toHaveLength(2);
    expect(screen.queryByText(/Telegram/)).toBeNull();
  });

  it("keeps actual proof and registry errors retryable", () => {
    mockData.mockReturnValue({ ...unknown, badges: [{ ...badge, claimable: null }, telegram] });
    const page = render(<ProfileBadgesPage />);
    expect(screen.getByText("Eligibility for First Quest Win could not be verified.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Retry badges" }));
    expect(data.retry).toHaveBeenCalledTimes(1);
    mockData.mockReturnValue({ ...unknown, error: "Registry timeout", badges: [telegram] });
    page.rerender(<ProfileBadgesPage />);
    expect(screen.getByRole("alert")).toHaveTextContent("Registry timeout");
    expect(retry()).toBeVisible();
  });

  it.each([
    ["the designated wallet", () => mockAccount.mockReturnValue({ ...account, address: QA_TELEGRAM_BADGE_ADDRESS })],
    ["a non-QA build", () => mockRuntime.mockReturnValue(null)],
    ["a different registry", () => mockData.mockReturnValue({ ...unknown, badges: [{ ...telegram, id: "other:2" }] })],
    ["another classification", () => mockData.mockReturnValue({ ...unknown, badges: [{ ...telegram, classification: "other" }] })],
  ] as const)("keeps the normal verification notice for %s", (_, change) => {
    mockData.mockReturnValue({ ...unknown, badges: [telegram] });
    change();
    render(<ProfileBadgesPage />);
    expect(screen.getByText("Eligibility for Telegram Verification could not be verified.")).toBeVisible();
    expect(retry()).toBeVisible();
  });
});

describe("verified Telegram badge", () => {
  const telegram = {
    ...badge, id: QA_FIRST_WIN_REGISTRY + ":2", title: "Telegram Verification", classification: "telegram-verification",
    description: "Your Telegram identity is verified. This badge is ready to claim.", earnedAt: undefined,
  };
  beforeEach(() => {
    mockAccount.mockReturnValue({ ...account, address: QA_TELEGRAM_BADGE_ADDRESS });
    mockData.mockReturnValue({ ...data, badges: [telegram] });
  });

  it("keeps claims accessible while Telegram is checked and offers retry only after an unsuccessful check", () => {
    const unknown = { ...data, eligibilityUnavailableReason: "Pending", badges: [
      { ...badge, id: QA_FIRST_WIN_REGISTRY + ":0", title: "First Submission", classification: "first-submission", claimed: true, claimable: false },
      { ...badge, claimable: null }, { ...telegram, claimable: null },
    ] };
    mockData.mockReturnValue({ ...unknown, telegramPending: true });
    const view = render(<ProfileBadgesPage />);
    expect(screen.getByRole("status")).toHaveTextContent("Checking Telegram badge eligibility");
    expect(screen.queryByRole("button", { name: "Retry badges" })).toBeNull();
    expect(screen.queryByText(/unavailable/)).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Claimed (1)" }));
    expect(screen.getByText("First Submission")).toBeVisible();
    expect(screen.queryByText(/Checking Telegram/)).toBeNull();
    mockData.mockReturnValue({ ...unknown, telegramPending: false });
    view.rerender(<ProfileBadgesPage />);
    expect(screen.getByText("First Submission")).toBeVisible();
    fireEvent.click(screen.getByRole("tab", { name: "Claimable (—)" }));
    fireEvent.click(screen.getByRole("button", { name: "Retry badges" }));
    expect(data.retry).toHaveBeenCalledTimes(1);
  });

  it("counts the verified Telegram claim even when First Quest Win eligibility is unknown", async () => {
    mockData.mockReturnValue({ ...data, eligibilityUnavailableReason: "Pending", badges: [
      { ...badge, id: QA_FIRST_WIN_REGISTRY + ":0", title: "First Submission", classification: "first-submission", claimed: true, claimable: false },
      { ...badge, claimable: null, earnedAt: undefined }, telegram,
    ] });
    render(<ProfileBadgesPage />);
    expect(await screen.findByRole("button", { name: QA_TELEGRAM_BADGE_ADDRESS })).toBeVisible();
    expect(screen.getByRole("tab", { name: "Claimable (1)" })).toBeVisible();
    expect(screen.getByRole("tab", { name: "Claimed (1)" })).toBeVisible();
    const notice = screen.getByText("Eligibility for First Quest Win could not be verified.");
    expect(screen.getByRole("article").compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Claimed (1)" }));
    expect(screen.getByText("First Submission")).toBeVisible();
    expect(notice).not.toBeInTheDocument();
  });

  it("uses the verified unclaimed slot without an earned time, exposes no QA link, and refreshes only badges", async () => {
    const view = render(<ProfileBadgesPage />);
    const action = await screen.findByRole("button", { name: QA_TELEGRAM_BADGE_ADDRESS });
    expect(screen.getByText(telegram.description)).toBeVisible();
    expect(screen.getByRole("article").querySelector("img")).toHaveAttribute("src", "/assets/revamp/profile-telegram-80.svg");
    expect(screen.getAllByRole("link").map(a => a.getAttribute("href"))).toEqual(["/revamp/profile"]);
    fireEvent.click(action);
    expect(screen.getByRole("tab", { name: "Claimed (0)" })).toHaveFocus();
    expect(data.retry).toHaveBeenCalledTimes(1);
    expect(account.refresh).not.toHaveBeenCalled();
    expect(protocol.refreshProtocolData).not.toHaveBeenCalled();
    mockData.mockReturnValue({ ...data, badges: [{ ...telegram, claimed: true, claimable: false }] });
    view.rerender(<ProfileBadgesPage />);
    expect(screen.getByRole("tab", { name: "Claimed (1)" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByText(QA_TELEGRAM_BADGE_ADDRESS)).toBeNull();
    expect(within(screen.getByRole("article")).getByText("Claimed")).toBeVisible();
  });

  it.each([
    ["another slot", { id: QA_FIRST_WIN_REGISTRY + ":1" }],
    ["another registry", { id: "another:2" }],
    ["another classification", { classification: "other" }],
    ["claimed", { claimed: true }],
    ["ineligible", { claimable: false }],
    ["unknown eligibility", { claimable: null }],
  ] as const)("has no claim action for %s", (_, changes) => {
    mockData.mockReturnValue({ ...data, badges: [{ ...telegram, ...changes }] });
    render(<ProfileBadgesPage />);
    expect(screen.queryByRole("button", { name: /^ckt1/ })).toBeNull();
    expect(screen.getAllByRole("link").map(a => a.getAttribute("href"))).toEqual(["/revamp/profile"]);
  });

  it("requires the Telegram wallet and isolated deployment", () => {
    mockAccount.mockReturnValue(account);
    const view = render(<ProfileBadgesPage />);
    expect(screen.getByText("Eligible")).toBeVisible();
    mockAccount.mockReturnValue({ ...account, address: QA_TELEGRAM_BADGE_ADDRESS });
    mockRuntime.mockReturnValue(null);
    view.rerender(<ProfileBadgesPage />);
    expect(screen.getByText("Eligible")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^ckt1/ })).toBeNull();
  });
});
