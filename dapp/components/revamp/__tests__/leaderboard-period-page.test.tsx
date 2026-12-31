import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { leaderboardClaimReceiptKey } from "@/lib/revamp/leaderboard-claim-key";
import { LeaderboardPage } from "../leaderboard-page";

jest.mock("@ckb-ccc/connector-react", () => ({ ccc: { useCcc: () => ({}) } }));
const mockRefreshPoints=jest.fn();
jest.mock("@/lib/revamp/use-header-account", () => ({ useHeaderAccount: () => ({ isConnected: true, lockHash: mockOwner, refreshPoints:mockRefreshPoints }) }));
jest.mock("@/lib/revamp/public-leaderboard-model", () => ({
  orderedRewardPeriods: (periods: unknown[]) => periods, leaderboardEligibility: () => ({ eligible: null }),
}));
jest.mock("@/lib/revamp/admin-rewards-model", () => ({ formatRewardAmount: String }));
jest.mock("../site-shell", () => ({ RevampSiteShell: ({ children }: { children: ReactNode }) => children }));
jest.mock("../ui", () => ({
  RevampButton: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button onClick={onClick}>{children}</button>,
  RevampSelect: ({ options }: { options: { value: string; label: string; disabled?: boolean }[] }) =>
    <select>{options.map(o => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}</select>,
}));
jest.mock("../community-shared", () => ({
  CommunityHero: () => null, ContributorIdentity: () => null,
  CommunityModal: ({children}:{children:ReactNode})=><div role="dialog">{children}</div>,
}));
jest.mock("../leaderboard-claim", () => ({
  LeaderboardClaimModal: ({ onClose,onConfirmed,period }: { onClose: () => void;onConfirmed:(kind:string)=>void;period:{asset:{kind:string}} }) =>
    <><button onClick={onClose}>Close receipt</button><button onClick={()=>onConfirmed(period.asset.kind)}>Confirm receipt</button></>,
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
  mockBoard = { ...board,markClaimStale:jest.fn(),refreshClaim:jest.fn() };
  mockRefreshPoints.mockClear();
  refresh.mockClear();
});
afterEach(() => localStorage.clear());

test("a second-asset allocation remains claimable after the first was spent, then closes on wallet switch",()=>{
  const first={...board.claimAllocations[0],claimed:true,payout:{amount:4n}};
  const second={...board.claimAllocations[0],payout:{amount:20n}};
  const additional={asset:{id:"token",kind:"udt",symbol:"QAUDT",decimals:0},totalAmount:"200",tiers:[]};
  mockBoard.period={...period,additionalPools:[additional]};
  mockBoard.claimAllocations=[first];
  mockBoard.poolResults=[
    {period,settlement:{claims:[first]}},
    {period:{...period,...additional,id:"one_asset2"},settlement:{claims:[second]}},
  ];
  const view=render(<LeaderboardPage selectedPeriod="one"/>);
  fireEvent.click(screen.getByRole("button",{name:"Claim reward"}));
  expect(screen.getByRole("button",{name:"Claim QAUDT"})).toBeVisible();
  expect(screen.queryByRole("button",{name:"Claim CKB"})).toBeNull();
  mockOwner="0x22";
  view.rerender(<LeaderboardPage selectedPeriod="one"/>);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("button",{name:"Claim reward"})).toBeNull();
});

test("switching between a paid runner-up and an unpaid winner never shares their three-asset queue",()=>{
  const pools=[
    {period,amount:40000000n},
    {period:{...period,id:"one_asset2",asset:{kind:"points",symbol:"Points",decimals:0}},amount:8n},
    {period:{...period,id:"one_asset3",asset:{kind:"udt",symbol:"QAUDT",id:"token",decimals:0}},amount:8n},
  ];
  mockBoard.poolResults=pools.map(({period,amount})=>({
    period,settlement:{claims:[
      {...board.claimAllocations[0],claimed:true,payout:{amount:period.id==="one"?25000000n:5n}},
      {...board.claimAllocations[1],claimed:false,payout:{amount}},
    ]},
  }));
  const page=()=> <LeaderboardPage selectedPeriod="one"/>;
  const view=render(page());
  const checkPaid=()=>{
    expect(screen.getByText("Claimed")).toBeVisible();
    expect(screen.queryByRole("button",{name:/Claim reward|Check claim|Confirm receipt/})).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  };
  checkPaid();
  const openWinner=()=>{
    mockOwner="0x22";
    view.rerender(page());
    fireEvent.click(screen.getByRole("button",{name:"Claim reward"}));
    for (const asset of ["CKB","Points","QAUDT"]) {
      expect(screen.getByRole("button",{name:"Claim "+asset})).toBeEnabled();
    }
    expect(screen.queryByText("Claimed")).toBeNull();
  };
  openWinner();
  expect(screen.getByText("Review and sign each reward separately.")).toBeVisible();
  fireEvent.click(screen.getByRole("button",{name:"Claim all"}));
  expect(screen.getByRole("button",{name:"Confirm receipt"})).toBeVisible();
  mockOwner="0x11";
  view.rerender(page());
  checkPaid();
  openWinner();
  expect(screen.getByRole("button",{name:"Claim all"})).toBeEnabled();
  expect(mockBoard.refreshClaim).not.toHaveBeenCalled();
});

test("closing the second dialog in Claim all restores focus to the standing card",()=>{
  const pool={...board.claimAllocations[0],payout:{amount:4n}};
  const points={...period,id:"one_asset2",asset:{kind:"points",symbol:"Points",decimals:0}};
  mockBoard.poolResults=[{period,settlement:{claims:[pool]}},{period:points,settlement:{claims:[pool]}}];
  render(<LeaderboardPage selectedPeriod="one"/>);
  const trigger=screen.getByRole("button",{name:"Claim reward"});
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole("button",{name:"Claim all"}));
  const close=screen.getByRole("button",{name:"Close receipt"});
  close.focus();
  fireEvent.click(close);
  expect(trigger).toHaveFocus();
  expect(mockBoard.refreshClaim).not.toHaveBeenCalled();
});

test("Claim all defers the ledger read until close and focuses the standing even as the button disappears",()=>{
  const pool={...board.claimAllocations[0],payout:{amount:4n}};
  const points={...period,id:"one_asset2",asset:{kind:"points",symbol:"Points",decimals:0}};
  mockBoard.poolResults=[{period,settlement:{claims:[pool]}},{period:points,settlement:{claims:[pool]}}];
  const view=render(<LeaderboardPage selectedPeriod="one"/>);
  fireEvent.click(screen.getByRole("button",{name:"Claim reward"}));
  fireEvent.click(screen.getByRole("button",{name:"Claim all"}));
  fireEvent.click(screen.getByRole("button",{name:"Confirm receipt"}));
  expect(mockBoard.markClaimStale).toHaveBeenCalledTimes(1);
  expect(mockBoard.refreshClaim).not.toHaveBeenCalled();
  expect(mockRefreshPoints).not.toHaveBeenCalled();
  const close=screen.getByRole("button",{name:"Close receipt"});
  close.focus();
  fireEvent.click(close);
  expect(mockBoard.refreshClaim).toHaveBeenCalledTimes(1);
  mockBoard.checkingClaim=true;
  view.rerender(<LeaderboardPage selectedPeriod="one"/>);
  expect(screen.queryByRole("button",{name:"Claim reward"})).toBeNull();
  expect(screen.getByRole("heading",{name:"Your standing"})).toHaveFocus();
});

test("the claim dialog cannot restore its opener onto a second eligible wallet",()=>{
  const view=render(<LeaderboardPage selectedPeriod="one"/>);
  const opener=screen.getByRole("button",{name:"Claim reward"});
  opener.focus();
  fireEvent.click(opener);
  screen.getByRole("button",{name:"Close receipt"}).focus();
  mockOwner="0x22";
  view.rerender(<LeaderboardPage selectedPeriod="one"/>);
  expect(screen.queryByRole("button",{name:"Close receipt"})).toBeNull();
  // CommunityModal restores its opener after unmount only if still connected.
  expect(opener.isConnected).toBe(false);
  expect(screen.getByRole("button",{name:"Claim reward"})).not.toHaveFocus();
  expect(mockBoard.refreshClaim).not.toHaveBeenCalled();
  expect(mockRefreshPoints).not.toHaveBeenCalled();
});

test("Points confirmations refresh the header and switching wallets does not move focus into the new account",()=>{
  mockBoard.period={...period,asset:{kind:"points",symbol:"Points",decimals:0}};
  const view=render(<LeaderboardPage selectedPeriod="one"/>);
  fireEvent.click(screen.getByRole("button",{name:"Claim reward"}));
  fireEvent.click(screen.getByRole("button",{name:"Confirm receipt"}));
  expect(mockRefreshPoints).toHaveBeenCalledTimes(1);
  expect(mockBoard.refreshClaim).not.toHaveBeenCalled();
  mockOwner="0x22";
  view.rerender(<LeaderboardPage selectedPeriod="one"/>);
  expect(screen.queryByRole("button",{name:"Close receipt"})).toBeNull();
  expect(mockBoard.refreshClaim).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("heading",{name:"Your standing"})).not.toHaveFocus();
});

test("when every outstanding asset has a receipt, the batch checks existing claims without prompting for another signature",()=>{
  const points={...period,id:"one_asset2",asset:{kind:"points",symbol:"Points",decimals:0}};
  const paid={...period,id:"one_asset3",asset:{kind:"udt",symbol:"QAUDT",id:"token",decimals:0}};
  mockBoard.poolResults=[period,points,paid].map(p=>({
    period:p,settlement:{claims:[{...board.claimAllocations[0],claimed:p!==period,payout:{amount:4n}}]},
  }));
  for(const p of [period,points])localStorage.setItem(leaderboardClaimReceiptKey(scope,p.id,mockOwner),"receipt to validate");
  render(<LeaderboardPage selectedPeriod="one"/>);
  fireEvent.click(screen.getByRole("button",{name:"Check claim"}));
  expect(screen.getByText("Check each saved transaction. No new signature is needed.")).toBeVisible();
  expect(screen.queryByRole("button",{name:"Claim all"})).toBeNull();
  expect(screen.getByRole("button",{name:"Check Points confirmation"})).toBeEnabled();
  expect(screen.getByRole("button",{name:"Check CKB confirmation"})).toBeEnabled();
  expect(screen.getByText("Claimed")).toBeVisible();
  fireEvent.click(screen.getByRole("button",{name:"Check all"}));
  expect(screen.getByRole("button",{name:"Confirm receipt"})).toBeVisible();
});

test("after a reload a spent second asset keeps its receipt reachable for only its wallet and period",()=>{
  const spent=board.claimAllocations.map(a=>({...a,claimed:true,payout:{amount:4n}}));
  const points={...period,id:"one_asset2",asset:{kind:"points",symbol:"Points",decimals:0}};
  mockBoard.poolResults=[
    {period,settlement:{claims:spent}},
    {period:points,settlement:{claims:spent}},
  ];
  const key=leaderboardClaimReceiptKey(scope,points.id,mockOwner);
  localStorage.setItem(key,"receipt to validate");
  const page=()=> <LeaderboardPage selectedPeriod="one"/>;
  const {rerender}=render(page());
  fireEvent.click(screen.getByRole("button",{name:"Check claim"}));
  expect(screen.queryByRole("button",{name:"Check CKB confirmation"})).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Check Points confirmation"}));
  expect(screen.getByRole("button",{name:"Close receipt"})).toBeVisible();
  mockOwner="0x22";
  rerender(page());
  expect(screen.queryByRole("button",{name:"Close receipt"})).toBeNull();
  expect(screen.getByText("Claimed")).toBeVisible();
  mockOwner="0x11";
  rerender(page());
  expect(screen.getByRole("button",{name:"Check claim"})).toBeEnabled();
  localStorage.removeItem(key);
  localStorage.setItem(leaderboardClaimReceiptKey(scope,"other_asset2",mockOwner),"other");
  act(()=>{window.dispatchEvent(new StorageEvent("storage",{key}));});
  expect(screen.getByText("Claimed")).toBeVisible();
});

test("the first claimed asset alone never marks a partially-published period claimed",()=>{
  mockBoard.refreshClaim=jest.fn();
  mockBoard.poolResults=[
    {period,settlement:{claims:[{...board.claimAllocations[0],claimed:true}]}},
    {period:{...period,id:"one_asset2"},settlement:null},
  ];
  render(<LeaderboardPage selectedPeriod="one"/>);
  expect(screen.getByText("Publishing rewards")).toBeVisible();
  expect(screen.queryByText("Claimed")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Check rewards"}));
  expect(mockBoard.refreshClaim).toHaveBeenCalledTimes(1);
});

test("the timeframe menu omits an empty group and never reserves a valid period id as its heading", () => {
  mockBoard.periods = [];
  const { rerender } = render(<LeaderboardPage />);
  expect(screen.getAllByRole("option")).toHaveLength(1);
  mockBoard.periods = [{ id: "period-group", name: "December" }];
  rerender(<LeaderboardPage />);
  expect(screen.getByRole("option", {name: "December"})).toHaveValue("period-group");
  const heading = screen.getByRole("option", { name: "Reward period" });
  expect(heading).toBeDisabled();
  expect(heading).not.toHaveValue("period-group");
});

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

test("rebuilding a published snapshot keeps one observer and updates the pinned score only for its owner", () => {
  const original = window.IntersectionObserver;
  const callbacks: IntersectionObserverCallback[] = [];
  window.IntersectionObserver = jest.fn((callback: IntersectionObserverCallback) => {
    callbacks.push(callback);
    return { observe: jest.fn(), disconnect: jest.fn() };
  }) as unknown as typeof IntersectionObserver;
  const observe = (index: number, intersectionRatio: number) => act(() =>
    callbacks[index]([{ intersectionRatio } as IntersectionObserverEntry], {} as IntersectionObserver));
  try {
    const row = { lockHash: mockOwner, rank: 12, points: 240n, campaignsJoined: 2, questWins: 3 };
    const other = { ...row, lockHash: "0x22", rank: 13, points: 230n };
    mockBoard.rows = [row, other];
    const page = () => <LeaderboardPage selectedPeriod="one" />;
    const { container, rerender } = render(page());
    const ownRows = () => container.querySelectorAll('[data-own="true"]');
    observe(0, 0);
    mockBoard.rows = [{ ...row, points: 241n }, { ...other }];
    rerender(page());
    expect(ownRows()).toHaveLength(2);
    expect(ownRows()[1]).toHaveTextContent("241");
    expect(callbacks).toHaveLength(1);
    mockOwner = "0x22";
    rerender(page());
    expect(ownRows()).toHaveLength(1);
    observe(1, 0);
    observe(0, 1); // queued before the previous wallet's observer disconnected
    expect(ownRows()).toHaveLength(2);
    expect(ownRows()[1]).toHaveTextContent("230");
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
