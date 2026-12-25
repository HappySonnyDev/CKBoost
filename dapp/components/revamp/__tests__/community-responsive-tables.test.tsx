import "@testing-library/jest-dom";
import {fireEvent, render, screen, within} from "@testing-library/react";
import type {ReactNode} from "react";
import {LeaderboardPage} from "../leaderboard-page";
import {PublicTippingPage} from "../public-tipping";

jest.mock("@ckb-ccc/connector-react", () => ({ccc: {useCcc: () => ({open: jest.fn()})}}));
jest.mock("@/lib/revamp/use-header-account", () => ({useHeaderAccount: () => ({isConnected: false})}));
jest.mock("@/lib/revamp/public-leaderboard-model", () => ({orderedRewardPeriods: () => []}));
jest.mock("@/lib/revamp/public-wallet", () => ({}));
jest.mock("@/lib/revamp/admin-rewards-model", () => ({formatRewardAmount: String}));
jest.mock("../site-shell", () => ({RevampSiteShell: ({children}: {children: ReactNode}) => children}));
jest.mock("../ui", () => ({
  RevampIcon: () => null, RevampButton: () => null, RevampSelect: () => null, RevampInput: () => null,
  RevampTag: ({children}: {children: ReactNode}) => <span>{children}</span>,
}));
jest.mock("../figma-icon", () => ({FigmaIcon: () => null}));
jest.mock("../community-shared", () => ({
  CommunityHero: () => null,
  ContributorIdentity: ({person}: {person: {name: string}}) => <span>{person.name}</span>,
}));
jest.mock("../leaderboard-claim", () => ({}));
jest.mock("../personal-tip", () => ({}));
jest.mock("../tipping-pool-chart", () => ({}));
jest.mock("@/lib/revamp/use-public-leaderboard", () => ({
  usePublicLeaderboard: (periodId: string) => ({
    missingPeriod: periodId !== "all", registry: {}, periods: [], claimAllocations: [],
    rows: [{name: "Ada", lockHash: "a", rank: 4, campaignsJoined: 2, questWins: 3, points: 456n}],
  }),
}));
jest.mock("@/lib/revamp/use-public-tipping", () => ({
  usePublicTipping: () => ({
    account: {isConnected: false}, people: new Map(),
    rows: ["Zed", "Ada"].map((name, i) => ({
      id: name, recipient: {name, lockHash: name}, title: i ? "Z".repeat(150) : "Builder",
      rewards: [{asset: {id: "p", kind: "points"}, amount: 2n}],
      supporters: ["admin"], requiredApprovals: 2, status: "endorsing",
    })),
  }),
}));

it("keeps all rank metrics and exposes their labels only once to assistive technology", () => {
  render(<LeaderboardPage/>);
  const table = within(screen.getByRole("table", {name: "All-time rankings"}));
  expect(table.getAllByRole("columnheader")).toHaveLength(5);
  const cells = table.getAllByRole("cell");
  expect(cells).toHaveLength(5);
  ["Campaigns joined", "Quest wins", "Total Points"].forEach((label, i) => {
    expect(within(cells[i+2]).getByText(label)).toHaveAttribute("aria-hidden", "true");
    expect(cells[i+2]).toHaveAccessibleName(["2", "3", "456"][i]);
  });
});

it("retains complete proposal links, rewards, actions and both native sort controls", () => {
  render(<PublicTippingPage/>);
  const table = within(screen.getByRole("table", {name: "Tip proposals"}));
  const recipient = table.getByRole("columnheader", {name: "Recipient"});
  const proposal = table.getByRole("columnheader", {name: "Proposal"});
  const first = () => within(table.getAllByRole("row")[1]);
  fireEvent.click(within(recipient).getByRole("button"));
  expect(recipient).toHaveAttribute("aria-sort", "ascending");
  expect(first().getByRole("link", {name: "Z".repeat(150)})).toHaveAttribute("href", "/revamp/tipping/Ada");
  expect(first().getByRole("cell", {name: "2 points"})).toBeInTheDocument();
  expect(first().getByRole("button", {name: "Add tip"})).toBeInTheDocument();
  fireEvent.click(within(proposal).getByRole("button"));
  expect(proposal).toHaveAttribute("aria-sort", "ascending");
  expect(first().getByRole("link", {name: "Builder"})).toBeInTheDocument();
  fireEvent.click(within(proposal).getByRole("button"));
  expect(proposal).toHaveAttribute("aria-sort", "descending");
  expect(first().getByRole("cell", {name: "Ada"})).toBeInTheDocument();
});

it("never substitutes all-time rows or claim controls for a missing period link", () => {
  const onSelectPeriod = jest.fn();
  render(<LeaderboardPage selectedPeriod="gone" onSelectPeriod={onSelectPeriod} />);
  expect(screen.getByRole("alert")).toHaveTextContent("This reward period is unavailable");
  expect(screen.queryByRole("table")).toBeNull();
  expect(screen.queryByRole("button", {name: "Claim reward"})).toBeNull();
  fireEvent.click(screen.getByRole("button", {name: "View all time"}));
  expect(onSelectPeriod).toHaveBeenCalledWith("all");
});
