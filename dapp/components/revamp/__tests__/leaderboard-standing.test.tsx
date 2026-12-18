import type { ComponentProps } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { adminUsersFixture, userHash } from "@/lib/revamp/__tests__/admin-users-fixtures";
import type { AdminRewardPeriod, AdminRewardVerification } from "@/lib/revamp/admin-rewards-model";
import type { LeaderboardRow } from "@/lib/revamp/public-leaderboard-model";
import { LeaderboardPrizePool, LeaderboardStanding, periodRange } from "../leaderboard-standing";

jest.mock("@ckb-ccc/connector-react", () => ({ ccc: jest.requireActual("@ckb-ccc/core") }));

const period: AdminRewardPeriod = {
  id: "dec", name: "December rewards", timeZone: "UTC",
  startAtMs: Date.UTC(2026, 11, 1), endAtMs: Date.UTC(2026, 11, 8),
  asset: { id: "ckb", kind: "ckb", symbol: "CKB", decimals: 8 }, totalAmount: "100000000000",
  tiers: [
    { fromRank: 1, toRank: 1, shareBps: 4000 }, { fromRank: 2, toRank: 2, shareBps: 2500 },
    { fromRank: 3, toRank: 3, shareBps: 1500 }, { fromRank: 4, toRank: 10, shareBps: 2000 },
  ],
  eligibility: { minimumPoints: "1000", minimumApprovedQuests: 2, verification: "any" },
};
const { targetLock: lock, targetAddress } = adminUsersFixture();
const row: LeaderboardRow = {
  lockHash: lock.hash(), lock, address: targetAddress.toString(), name: null,
  userTypeId: userHash("b"), userTypeHash: userHash("c"), submissions: [], telegram: false,
  rank: 3, points: 1000n, campaignsJoined: 1, questWins: 2,
};
type Props = ComponentProps<typeof LeaderboardStanding>;
function props(overrides: Partial<Props> = {}): Props {
  return { row, period, count: 1222, connected: true, ready: true, manual: false, concluded: false,
    now: period.startAtMs, claim: null, onClaim: jest.fn(), onConnect: jest.fn(), ...overrides };
}
function requirement(label: string, state: "Unknown" | "Met" | "Not met", progress?: string) {
  const item = within(screen.getByText(label).closest("li")!);
  expect(item.getByRole("img", { name: state })).toBeInTheDocument();
  if (progress) expect(item.getByText(progress)).toBeInTheDocument();
}
const claimButton = () => screen.queryByRole("button", { name: "Claim reward" });

test("disconnection hides personal results and stale claims, and only requests a connection on click", () => {
  const input = props({ connected: false, concluded: true, claim: "ready" });
  render(<LeaderboardStanding {...input} />);
  expect(screen.queryByText("Rank")).toBeNull();
  expect(screen.queryByText("Reward eligibility")).toBeNull();
  expect(claimButton()).toBeNull();
  expect(input.onConnect).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Connect wallet" }));
  expect(input.onConnect).toHaveBeenCalledTimes(1);
  expect(input.onClaim).not.toHaveBeenCalled();
});

test("incomplete reads and missing standings never imply a failed requirement", () => {
  const { rerender } = render(<LeaderboardStanding {...props({ ready: false, concluded: true, claim: "ready" })} />);
  expect(claimButton()).toBeNull();
  expect(screen.queryByText("#3")).toBeNull();
  expect(screen.queryByRole("status")).toBeNull();
  rerender(<LeaderboardStanding {...props({ row: null })} />);
  requirement("Points", "Unknown", "— / 1,000");
  requirement("Approved quests", "Unknown", "— / 2");
  requirement("Verified account", "Unknown");
  rerender(<LeaderboardStanding {...props({ row: null, concluded: true })} />);
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.queryByText(/Earn Points to appear/)).toBeNull();
});

test("a missing profile, an unproven quest count and insufficient scores are distinct", () => {
  const { rerender } = render(<LeaderboardStanding {...props({ row: { ...row, points: 999n, questWins: 1 } })} />);
  requirement("Points", "Not met", "999 / 1,000");
  requirement("Approved quests", "Not met", "1 / 2");
  rerender(<LeaderboardStanding {...props({ row: { ...row, userTypeHash: undefined, questEvidenceIncomplete: true } })} />);
  requirement("Approved quests", "Unknown", "— / 2");
  expect(screen.getByText(/registered profile is required/)).toBeInTheDocument();
  expect(screen.getByText(/Approved quests could not be verified/)).toBeInTheDocument();
});

test.each<[AdminRewardVerification, boolean, boolean, string, "Met" | "Not met"]>([
  ["telegram", false, true, "Telegram verification", "Not met"],
  ["telegram", true, false, "Telegram verification", "Met"],
  ["manual", true, false, "Manual verification", "Not met"],
  ["manual", false, true, "Manual verification", "Met"],
  ["any", false, false, "Verified account", "Not met"],
  ["any", false, true, "Verified account", "Met"],
  ["any", true, false, "Verified account", "Met"],
])("%s verification, Telegram %s and manual %s", (verification, telegram, manual, label, expected) => {
  const config = { ...period, eligibility: { ...period.eligibility, verification } };
  render(<LeaderboardStanding {...props({ manual, period: config, row: { ...row, telegram } })} />);
  requirement("Points", "Met", "1,000 / 1,000");
  requirement("Approved quests", "Met", "2 / 2");
  requirement(label, expected);
  expect(claimButton()).toBeNull();
});

test("active checks use the half-open period, and an unconfirmed allocation never enables a claim", () => {
  const config: AdminRewardPeriod = { ...period, eligibility: { ...period.eligibility, verification: "none" } };
  const display = (now: number) => <LeaderboardStanding {...props({ now, period: config, claim: "ready" })} />;
  const { rerender } = render(display(period.startAtMs - 1));
  expect(screen.getByText(/has not started/)).toBeInTheDocument();
  expect(claimButton()).toBeNull();
  for (const now of [period.startAtMs, period.endAtMs - 1]) {
    rerender(display(now));
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(claimButton()).toBeNull();
  }
  rerender(display(period.endAtMs));
  expect(screen.queryByRole("list")).toBeNull();
  expect(screen.getByText(/Final rewards await publication/)).toBeInTheDocument();
  expect(claimButton()).toBeNull();
});

test("a configured zero minimum still requires a positive mint in both panels", () => {
  const config = { ...period, eligibility: { ...period.eligibility, minimumPoints: "0" } };
  render(<>
    <LeaderboardStanding {...props({ period: config, row: { ...row, points: 0n } })} />
    <LeaderboardPrizePool period={config} showRules />
  </>);
  requirement("Points", "Not met", "0 / 1");
  expect(screen.getByText(/^1 Point · 2 approved quests/)).toBeInTheDocument();
});

test("all-time standings show precise totals without a period's claim or checklist", () => {
  render(<LeaderboardStanding {...props({ period: null, row: { ...row, points: 9007199254740993n }, claim: "ready" })} />);
  for (const text of ["Total Points", "#3", "of 1,222", "9,007,199,254,740,993"]) expect(screen.getByText(text)).toBeInTheDocument();
  expect(screen.queryByRole("list")).toBeNull();
  expect(claimButton()).toBeNull();
});

test("final eligibility follows the published result and does not infer a payout", () => {
  const display = (eligible?: boolean) => <LeaderboardStanding {...props({
    concluded: true, now: period.endAtMs, manual: !eligible, row: { ...row, eligible },
  })} />;
  const { rerender } = render(display(false));
  expect(screen.getByRole("status")).toHaveTextContent("Not eligible");
  rerender(display(true));
  expect(screen.getByRole("status")).toHaveTextContent("No allocation");
  rerender(display());
  expect(screen.queryByRole("status")).toBeNull();
  expect(claimButton()).toBeNull();
});

test("only a ready final claim is actionable, and a direct payment is separate from a claimed allocation", () => {
  const input = props({ concluded: true, now: period.endAtMs, row: { ...row, eligible: true } });
  const { rerender } = render(<LeaderboardStanding {...input} claim="checking" />);
  expect(screen.getByRole("status")).toHaveTextContent("Checking claim");
  expect(claimButton()).toBeNull();
  rerender(<LeaderboardStanding {...input} claim="ready" />);
  expect(input.onClaim).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Claim reward" }));
  expect(input.onClaim).toHaveBeenCalledTimes(1);
  for (const claim of ["claimed", "paid"] as const) {
    rerender(<LeaderboardStanding {...input} claim={claim} />);
    expect(screen.getByRole("status")).toHaveTextContent("Claimed");
    expect(Boolean(screen.queryByText(/paid directly/))).toBe(claim === "paid");
    expect(claimButton()).toBeNull();
  }
});

test("period labels use local midnight, explicit UTC and fractional-hour offsets", () => {
  expect(periodRange(period)).toBe("Dec 1, 00:00 – Dec 8, 00:00 (UTC+00:00)");
  expect(periodRange({ ...period, timeZone: "Asia/Kathmandu" })).toBe("Dec 1, 05:45 – Dec 8, 05:45 (UTC+05:45)");
});

test.each([
  ["2026-03-08T06:30:00Z", "Mar 8, 01:30 (UTC-05:00) – Mar 8, 03:30 (UTC-04:00)"],
  ["2026-11-01T05:30:00Z", "Nov 1, 01:30 (UTC-04:00) – Nov 1, 01:30 (UTC-05:00)"],
])("both offsets are visible across the New York DST transition on %s", (start, expected) => {
  const startAtMs = Date.parse(start);
  expect(periodRange({ ...period, timeZone: "America/New_York", startAtMs, endAtMs: startAtMs + 3600000 })).toBe(expected);
});

test("only the selected period's asset is shown, with precise base units and one combined tier for ranks 4–10", () => {
  const { rerender, container } = render(<LeaderboardPrizePool period={period} showRules />);
  const amounts = () => Array.from(container.querySelectorAll("strong"), element => element.textContent);
  expect(amounts()).toEqual(["1,000", "400", "250", "150", "200"]);
  expect(screen.getAllByText("CKB")).toHaveLength(2);
  expect(screen.getByText("4th–10th, combined")).toBeInTheDocument();
  expect(screen.getByText("1,000 Points · 2 approved quests · Verified account")).toBeInTheDocument();
  const typeScript = { codeHash: userHash("a"), hashType: "type" as const, args: userHash("d") };
  const token: AdminRewardPeriod = { ...period, id: "token", totalAmount: "1234560",
    asset: { id: "qaudt", kind: "udt", symbol: "QAUDT", decimals: 3, typeScript } };
  rerender(<LeaderboardPrizePool period={token} showRules={false} />);
  expect(screen.queryByText("Eligibility")).toBeNull();
  expect(screen.queryByText("CKB")).toBeNull();
  expect(screen.getAllByText("QAUDT")).toHaveLength(2);
  expect(amounts()).toEqual(["1,234.56", "493.824", "308.64", "185.184", "246.912"]);
  const points: AdminRewardPeriod = { ...period, id: "points", totalAmount: "9007199254741000",
    asset: { id: "points", kind: "points", symbol: "Points", decimals: 0, typeScript: { ...typeScript, codeHash: userHash("e") } } };
  rerender(<LeaderboardPrizePool period={points} showRules={false} />);
  expect(screen.getAllByText("Bonus Points")).toHaveLength(2);
  expect(screen.queryByText("QAUDT")).toBeNull();
  expect(amounts()[0]).toBe("9,007,199,254,741,000");
});

test("uses singular copy for a one-point or one-quest qualification threshold", () => {
  const config = { ...period, eligibility: { ...period.eligibility, minimumPoints: "1", minimumApprovedQuests: 1 } };
  render(<LeaderboardPrizePool period={config} showRules />);
  expect(screen.getByText("1 Point · 1 approved quest · Verified account")).toBeInTheDocument();
});

test("a wallet outside a published ranking sees no allocation only after the results load", () => {
  const result = props({ row: null, claim: "unallocated", concluded: true, now: period.endAtMs });
  const { rerender } = render(<LeaderboardStanding {...result} ready={false} />);
  expect(screen.queryByText("No allocation")).not.toBeInTheDocument();
  rerender(<LeaderboardStanding {...result} />);
  expect(screen.getByRole("status")).toHaveTextContent("No allocation");
  expect(claimButton()).toBeNull();
  rerender(<LeaderboardStanding {...result} connected={false} />);
  expect(screen.queryByText("No allocation")).not.toBeInTheDocument();
});

test("identifies the unranked wallet and removes its guidance on a switch to the winner", () => {
  const absent = props({ row: null, walletLabel: "ckt1…abcd", claim: "unallocated", concluded: true });
  const { rerender } = render(<LeaderboardStanding {...absent} />);
  expect(screen.getByText("ckt1…abcd")).toBeVisible();
  expect(screen.getByText(/switch accounts in your wallet/i)).toBeVisible();
  expect(claimButton()).toBeNull();
  rerender(<LeaderboardStanding {...absent} ready={false} />);
  expect(screen.queryByText("ckt1…abcd")).toBeNull();
  expect(claimButton()).toBeNull();
  rerender(<LeaderboardStanding {...absent} row={row} claim="ready" />);
  expect(screen.queryByText(/switch accounts in your wallet/i)).toBeNull();
  expect(claimButton()).toBeEnabled();
});
