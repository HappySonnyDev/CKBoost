import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { leaderboardClaimReceiptKey } from "@/lib/revamp/leaderboard-claim-key";
import { LeaderboardPage } from "../leaderboard-page";

jest.mock("@ckb-ccc/connector-react", () => ({ ccc: { useCcc: () => ({}) } }));
jest.mock("@/lib/revamp/use-header-account", () => ({ useHeaderAccount: () => ({ isConnected: true, lockHash: mockOwner }) }));
jest.mock("@/lib/revamp/public-leaderboard-model", () => ({
  orderedRewardPeriods: () => [], leaderboardEligibility: () => ({ eligible: null }),
}));
jest.mock("@/lib/revamp/admin-rewards-model", () => ({ formatRewardAmount: String }));
jest.mock("../site-shell", () => ({ RevampSiteShell: ({ children }: { children: ReactNode }) => children }));
jest.mock("../ui", () => ({
  RevampButton: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button onClick={onClick}>{children}</button>,
  RevampSelect: () => null,
}));
jest.mock("../community-shared", () => ({ CommunityHero: () => null, ContributorIdentity: () => null }));
jest.mock("../leaderboard-claim", () => ({
  LeaderboardClaimModal: ({ onClose }: { onClose: () => void }) => <button onClick={onClose}>Close receipt</button>,
}));
jest.mock("../personal-tip", () => ({}));
jest.mock("@/lib/revamp/use-public-leaderboard", () => ({ usePublicLeaderboard: () => mockBoard }));

const scope = { network: "testnet", protocolHash: "0xaa" } as const;
const period = {
  id: "one", name: "One", timeZone: "UTC", startAtMs: 1, endAtMs: 2,
  eligibility: { minimumPoints: "1", minimumApprovedQuests: 0, verification: "none" },
  asset: { kind: "ckb", symbol: "CKB", decimals: 8 }, totalAmount: "1", tiers: [],
};
const refresh = jest.fn();
const board = {
  scope, period, periods: [period], rows: null, settlement: { payouts: [] }, refresh,
  claimAllocations: ["0x11", "0x22"].map(hash => ({ recipient: { hash: () => hash }, claimed: false })),
};
let mockBoard: Record<string, unknown>, mockOwner: "0x11" | "0x22";
beforeEach(() => {
  mockOwner = "0x11";
  mockBoard = { ...board };
  refresh.mockClear();
});
afterEach(() => localStorage.clear());

test("the last visibility change in a resize batch decides whether to pin my row", () => {
  const original = window.IntersectionObserver;
  let dispatch: (ratios: number[]) => void;
  window.IntersectionObserver = jest.fn((callback: IntersectionObserverCallback) => {
    const observer = { observe: jest.fn(), disconnect: jest.fn() } as unknown as IntersectionObserver;
    dispatch = ratios => callback(ratios.map(intersectionRatio => ({ intersectionRatio } as IntersectionObserverEntry)), observer);
    return observer;
  }) as unknown as typeof IntersectionObserver;
  try {
    mockBoard.rows = [{ lockHash: mockOwner, rank: 1, points: 2, campaignsJoined: 2, questWins: 3 }];
    const { container } = render(<LeaderboardPage selectedPeriod="one" />);
    const ownRows = () => container.querySelectorAll('[data-own="true"]');
    act(() => dispatch([0.6, 1]));
    expect(ownRows()).toHaveLength(1);
    act(() => dispatch([1, 0.6]));
    expect(ownRows()).toHaveLength(2);
    expect(ownRows()[0]).toHaveAttribute("data-placeholder", "true");
    act(() => dispatch([0.6, 0.7, 1]));
    expect(ownRows()).toHaveLength(1);
    expect(ownRows()[0]).toHaveAttribute("data-placeholder", "false");
  } finally {
    window.IntersectionObserver = original;
  }
});

test("a delayed or failed period read cannot imply that the wallet earned no points", () => {
  mockBoard = { ...board, period: null, loading: true };
  const page = () => <LeaderboardPage selectedPeriod="one" />;
  const { rerender } = render(page());
  expect(screen.getByRole("status")).toHaveTextContent("Loading reward period");
  expect(screen.queryByRole("table")).toBeNull();
  mockBoard = { ...board, settlement: null, loading: true, checkingClaim: true };
  rerender(page());
  expect(screen.getByRole("status")).toHaveTextContent("Checking published results");
  mockBoard = { ...board, periodError: new Error("Cannot verify ledger") };
  rerender(page());
  expect(screen.queryByText("Your standing")).toBeNull();
  expect(screen.queryByText(/No Points/)).toBeNull();
  expect(screen.queryByRole("table")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(refresh).toHaveBeenCalledTimes(1);
});

test("a legacy settlement without a snapshot still exposes a verified allocation without inventing a rank or score", () => {
  mockBoard = { ...board, finalRankingUnavailable: true };
  const { rerender } = render(<LeaderboardPage selectedPeriod="one" />);
  expect(screen.getByRole("status")).toHaveTextContent("Final standings are unavailable");
  expect(screen.getByRole("button", { name: "Claim reward" })).toBeEnabled();
  expect(screen.queryByText("0")).toBeNull();
  mockBoard.claimAllocations = [];
  rerender(<LeaderboardPage selectedPeriod="one" />);
  expect(screen.queryByText("No allocation")).toBeNull();
  expect(screen.queryByText(/No Points/)).toBeNull();
});

test("the saved claim action follows the current protocol, period and wallet across dialog close and storage events", () => {
  const page = () => <LeaderboardPage selectedPeriod="one" />;
  const key = leaderboardClaimReceiptKey(scope, "one", mockOwner);
  localStorage.setItem(leaderboardClaimReceiptKey(scope, "other", mockOwner), "other");
  localStorage.setItem(leaderboardClaimReceiptKey({ ...scope, protocolHash: "0xbb" }, "one", mockOwner), "other");
  const { rerender } = render(page());
  fireEvent.click(screen.getByRole("button", { name: "Claim reward" }));
  localStorage.setItem(key, "receipt to validate");
  fireEvent.click(screen.getByRole("button", { name: "Close receipt" }));
  expect(screen.getByRole("button", { name: "Check claim" })).toBeEnabled();
  expect(screen.queryByText("Claim reward")).toBeNull();
  mockOwner = "0x22";
  rerender(page());
  expect(screen.getByRole("button", { name: "Claim reward" })).toBeEnabled();
  mockOwner = "0x11";
  rerender(page());
  expect(screen.getByRole("button", { name: "Check claim" })).toBeEnabled();
  localStorage.removeItem(key);
  act(() => { window.dispatchEvent(new StorageEvent("storage", { key })); });
  expect(screen.getByRole("button", { name: "Claim reward" })).toBeEnabled();
});
