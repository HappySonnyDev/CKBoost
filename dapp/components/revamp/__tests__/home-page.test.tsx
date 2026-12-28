import "@testing-library/jest-dom";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useHomeCampaigns } from "@/lib/revamp/use-home-campaigns";
import { useHomeScopes } from "@/lib/revamp/use-organizer-access";
import type { CampaignDisplay } from "@/lib/utils/campaign-utils";
import { RevampHomeLoading, RevampHomePage } from "../home-page";

const mockParams = new URLSearchParams();
const mockPush = jest.fn();
jest.mock("next/navigation", () => ({usePathname: () => "/revamp", useSearchParams: () => mockParams, useRouter: () => ({push: mockPush})}));
jest.mock("@/lib/revamp/use-home-campaigns", () => ({useHomeCampaigns: jest.fn()}));
jest.mock("@/lib/revamp/use-organizer-access", () => ({useHomeScopes: jest.fn()}));
jest.mock("../site-shell", () => ({RevampSiteHeader: () => <header />, RevampSiteFooter: () => <footer />}));
jest.mock("../campaign-card", () => ({RevampCampaignCard: ({campaign}: {campaign: CampaignDisplay}) => <article>{campaign.title}</article>}));
// Radix keyboard/portal behavior is exercised by select.test.tsx; here retain
// native filter interaction to verify Home's URL and progressive-data boundary.
jest.mock("../ui", () => ({
  ClearFiltersButton: jest.requireActual("../ui").ClearFiltersButton,
  RevampIcon: () => null,
  RevampInput: (props: React.InputHTMLAttributes<HTMLInputElement>) => <input {...props} />,
  RevampButton: ({children, asChild, variant, size, ...props}: React.ButtonHTMLAttributes<HTMLButtonElement> &
    {asChild?:boolean; variant?:string; size?:string}) => asChild ? children : <button data-variant={variant} data-size={size} {...props}>{children}</button>,
  RevampSelect: ({label, value, onValueChange, options}: {
    label:string; value:string; onValueChange:(next:string)=>void; options:{value:string; label:string}[];
  }) => <select aria-label={label} value={value} onChange={event => onValueChange(event.target.value)}>{options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select>,
}));

const campaigns = [
  {typeId:"0x01", title:"Fiber tutorial", shortDescription:"Learn", categories:[], difficulty:"easy", startDate:"2020-01-01T00:00:00Z", endDate:"2090-01-01T00:00:00Z"},
  {typeId:"0x02", title:"Completed tutorial", shortDescription:"Learn", categories:[], difficulty:"hard", startDate:"2020-01-01T00:00:00Z", endDate:"2021-01-01T00:00:00Z"},
] as unknown as CampaignDisplay[];

function snapshot(overrides: Partial<ReturnType<typeof useHomeCampaigns>> = {}) {
  const state = {campaigns, isLoading:false, hasError:false, missingCount:0, pendingCount:0, retry:jest.fn(), ...overrides};
  jest.mocked(useHomeCampaigns).mockReturnValue(state);
  return state;
}

beforeEach(() => {
  window.history.replaceState(null, "", "/revamp");
  sessionStorage.clear();
  mockPush.mockClear();
  jest.mocked(useHomeScopes).mockReturnValue({creationScope:null, searchScope:"user-a"});
  snapshot();
});

it("keeps the loading toolbar in place and only accepts edits once the live controls mount", () => {
  const {rerender} = render(<RevampHomeLoading />);
  expect(screen.getByRole("main")).toHaveAttribute("aria-busy","true");
  expect(screen.getByRole("searchbox").closest("[inert]")).not.toBeNull();
  expect(screen.getAllByRole("combobox")).toHaveLength(2);
  snapshot({campaigns:[], isLoading:true});
  rerender(<RevampHomePage />);
  const input = screen.getByRole("searchbox");
  expect(input.closest("[inert]")).toBeNull();
  fireEvent.change(input, {target:{value:"Fiber"}});
  expect(screen.queryByText("No campaigns found")).toBeNull();
  snapshot();
  rerender(<RevampHomePage />);
  expect(screen.getByRole("main")).toHaveAttribute("aria-busy","false");
  expect(input).toHaveValue("Fiber");
  expect(screen.getByText("1 campaign")).toBeVisible();
});

it("filters immediately, restores back/forward query state, and clears all filter state", () => {
  render(<RevampHomePage />);
  fireEvent.change(screen.getByRole("searchbox"), {target:{value:"Fiber"}});
  fireEvent.change(screen.getByRole("combobox", {name:"Status"}), {target:{value:"active"}});
  expect(window.location.search).toBe("?q=Fiber&status=active");
  expect(screen.queryByText("Completed tutorial")).not.toBeInTheDocument();
  act(() => {
    window.history.replaceState(null, "", "/revamp?status=completed");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  expect(screen.getByRole("searchbox")).toHaveValue("");
  expect(screen.getByRole("combobox", {name:"Status"})).toHaveValue("completed");
  expect(screen.queryByText("Fiber tutorial")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", {name:"Clear filters"}));
  expect(window.location.search).toBe("");
  expect(screen.getByText("2 campaigns")).toBeInTheDocument();
});

it("clears just the search term in both locations, preserving the selected filters", () => {
  render(<RevampHomePage />);
  const input = screen.getByRole("searchbox");
  fireEvent.change(screen.getByRole("combobox", {name: "Status"}), {target: {value: "active"}});
  fireEvent.change(input, {target: {value: "Zebra"}});
  expect(screen.getByText("0 results")).toBeInTheDocument();
  expect(screen.getByText("No campaigns match “Zebra”. Try a different search.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", {name: "Clear search"}));
  expect(screen.getByText("Fiber tutorial")).toBeInTheDocument();
  expect(window.location.search).toBe("?status=active");
  fireEvent.change(input, {target: {value: "all"}});
  expect(input).toHaveValue("all");
  fireEvent.click(screen.getByRole("button", {name: "Clear search text"}));
  expect(input).toHaveFocus();
  expect(window.location.search).toBe("?status=active");
});

it("keeps delivered cards usable while other campaigns load or fail", () => {
  const state = snapshot({campaigns:[campaigns[0]], pendingCount:1, missingCount:1});
  render(<RevampHomePage />);
  expect(screen.getByText("Fiber tutorial")).toBeInTheDocument();
  expect(screen.getByText(/1 campaign ·/)).toBeInTheDocument();
  expect(screen.getByText("Loading 1 more…").closest("[aria-busy]")).toHaveAttribute("aria-busy","true");
  expect(screen.queryByText("No campaigns yet")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", {name:"Retry"}));
  expect(state.retry).toHaveBeenCalledTimes(1);
});

it("distinguishes a settled empty list, a pending list, and a failed list", () => {
  snapshot({campaigns:[]});
  const view = render(<RevampHomePage />);
  expect(screen.getByText("No campaigns yet")).toBeInTheDocument();
  snapshot({campaigns:[], pendingCount:2});
  view.rerender(<RevampHomePage />);
  expect(screen.queryByText("No campaigns yet")).not.toBeInTheDocument();
  snapshot({campaigns:[], hasError:true});
  view.rerender(<RevampHomePage />);
  expect(screen.getByRole("alert")).toHaveTextContent("Unable to load campaigns");
});

it("exposes the new creation route only when the fresh authorization hook permits it", () => {
  const view = render(<RevampHomePage />);
  expect(screen.queryByRole("link", {name:"Create campaign"})).not.toBeInTheDocument();
  jest.mocked(useHomeScopes).mockReturnValue({creationScope:"current-organizer", searchScope:"user-a"});
  view.rerender(<RevampHomePage />);
  expect(screen.getByRole("link", {name:"Create campaign"})).toHaveAttribute("href", "/revamp/campaigns/new#blank");
});

it("only saves submitted searches, replays a recent filter, and hides it on account changes", () => {
  const view = render(<RevampHomePage />);
  const input = screen.getByRole("searchbox");
  fireEvent.focus(input);
  expect(screen.queryByRole("listbox")).toBeNull();
  fireEvent.change(input, {target:{value:"  tutorial  "}});
  expect(screen.getAllByRole("option", {name:/tutorial/})).toHaveLength(2);
  expect(sessionStorage.getItem("user-a")).toBeNull();
  fireEvent.keyDown(input, {key:"Enter", isComposing:true});
  expect(sessionStorage.getItem("user-a")).toBeNull();
  fireEvent.keyDown(input, {key:"Enter"});
  expect(sessionStorage.getItem("user-a")).toBe('["tutorial"]');
  fireEvent.click(screen.getByRole("button", {name:"Clear search text"}));
  expect(screen.getByRole("listbox", {name:"Recent searches"})).toBeVisible();
  fireEvent.click(screen.getByRole("option", {name:"tutorial"}));
  expect(input).toHaveValue("tutorial");
  expect(mockPush).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", {name:"Clear search text"}));
  jest.mocked(useHomeScopes).mockReturnValue({creationScope:null, searchScope:"user-b"});
  view.rerender(<RevampHomePage />);
  expect(screen.queryByRole("listbox")).toBeNull();
});

it("uses the filtered cards, handles Escape, blur and arrow wrapping, and opens the selected campaign", () => {
  render(<RevampHomePage />);
  const input = screen.getByRole("searchbox");
  fireEvent.change(screen.getByRole("combobox", {name:"Status"}), {target:{value:"active"}});
  fireEvent.change(input, {target:{value:"tutorial"}});
  expect(screen.getByRole("listbox", {name:"Matching campaigns"})).toBeVisible();
  expect(screen.queryByRole("option", {name:"Completed tutorial"})).toBeNull();
  fireEvent.keyDown(input, {key:"Escape"});
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(input).toHaveValue("tutorial");
  fireEvent.keyDown(input, {key:"ArrowDown"});
  expect(input).toHaveAttribute("aria-activedescendant", screen.getByRole("option", {name:"Fiber tutorial"}).id);
  fireEvent.blur(input);
  expect(screen.queryByRole("listbox")).toBeNull();
  fireEvent.keyDown(input, {key:"ArrowUp"});
  fireEvent.keyDown(input, {key:"Enter"});
  expect(mockPush).toHaveBeenCalledWith("/revamp/campaign/0x01");
});

it("keeps matches usable if storage is unavailable or malformed", () => {
  sessionStorage.setItem("user-a", "invalid");
  render(<RevampHomePage />);
  const input = screen.getByRole("searchbox");
  fireEvent.focus(input);
  expect(screen.queryByRole("listbox")).toBeNull();
  fireEvent.change(input, {target:{value:"Fiber"}});
  const write = jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
  try {
    fireEvent.click(screen.getByRole("option", {name:"Fiber tutorial"}));
    expect(mockPush).toHaveBeenCalledWith("/revamp/campaign/0x01");
  } finally { write.mockRestore(); }
});
