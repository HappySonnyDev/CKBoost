import "@testing-library/jest-dom";
import {fireEvent, render, screen, within} from "@testing-library/react";
import {findRewardScreen} from "@/lib/revamp/reward-preview-screens";
import {RewardWorkflowPreview} from "../reward-workflow-preview";
import {RevampThemeProvider} from "../theme";

function openResults(key: string) {
  return render(<RevampThemeProvider><RewardWorkflowPreview screen={findRewardScreen(key)} /></RevampThemeProvider>);
}
const click = (name: string) => fireEvent.click(screen.getByRole("button", {name}));

describe("Contributor reward placement and history", () => {
  it("scopes preview history to the selected example and resets only its simulated claims", () => {
    const url = window.location.href;
    const cache = "ckboost:ui-preview:claims:v1:claim-third";
    try {
      window.history.replaceState(null, "", "/revamp/rewards/preview?screen=claim-third");
      window.sessionStorage.setItem(cache, JSON.stringify(["unknown", "quest", "quest"]));
      const start = openResults("claim-third");
      click("Claim winner rewards");
      click("Simulate claim");
      start.unmount();
      const other = openResults("claim-second");
      expect(screen.getByRole("button", {name: "Claim winner rewards"})).toBeEnabled();
      other.unmount();
      openResults("claim-third");
      expect(screen.queryByRole("button", {name: "Claim winner rewards"})).toBeNull();
      click("Manage reward claims");
      expect(screen.getByText("1,490")).toBeVisible();
      expect(screen.getByRole("tab", {name: "Rewards"})).toBeVisible();
      click("Reset preview claims");
      expect(screen.getByRole("tab", {name: "Rewards 2"})).toBeVisible();
      expect(window.sessionStorage.getItem(cache)).toBeNull();
    } finally {
      window.history.replaceState(null, "", url);
      window.sessionStorage.removeItem(cache);
    }
  });

  it("opens the public results from a profile without changing the viewer or granting review access", () => {
    openResults("profile-rewards");
    const rewards = () => within(screen.getByRole("table", {name:"Available rewards"}));
    expect(screen.getByRole("tab",{name:"Rewards 2"})).toHaveAttribute("aria-selected","true");
    fireEvent.click(rewards().getAllByRole("button",{name:"Claim"})[0]);
    expect(screen.getByRole("dialog")).toHaveTextContent("100 Points + 100 CKB (Testnet)");
    click("Simulate claim");
    expect(screen.getByRole("tab",{name:"Rewards 1"})).toBeVisible();
    fireEvent.click(rewards().getByRole("button",{name:"Build on CKB: Fiber Basics"}));
    expect(screen.queryByText("Unused quest funding")).toBeNull();
    expect(screen.queryByRole("tab",{name:"Submissions"})).toBeNull();
    click("Claim winner rewards");
    click("Simulate claim");
    click("Manage reward claims");
    expect(screen.getByRole("tab",{name:"Rewards"})).toBeVisible();
    expect(screen.getByText("1,840")).toBeVisible();
    expect(screen.queryByRole("button",{name:"Claim all"})).toBeNull();
    expect(within(screen.getByRole("table",{name:"Reward history"})).getAllByRole("row")).toHaveLength(4);
  });

  it("keeps off-platform CKB out of single and combined points claims, including after returning to results", () => {
    openResults("profile-mainnet");
    fireEvent.click(screen.getAllByRole("button",{name:"Claim points"})[0]);
    expect(screen.getByRole("dialog")).not.toHaveTextContent("+ 100 CKB");
    click("Cancel");
    click("Claim all");
    const confirmation=screen.getByRole("dialog");
    expect(confirmation).toHaveTextContent("Mainnet CKB is excluded");
    expect(confirmation).toHaveTextContent("500 Points");
    expect(confirmation).not.toHaveTextContent(/\+ \d+ CKB/);
    click("Simulate claim");
    const history=screen.getByRole("table",{name:"Reward history"});
    expect(history).not.toHaveTextContent(/\+ \d+ CKB/);
    fireEvent.click(within(history).getByRole("button",{name:"Build on CKB: Fiber Basics"}));
    expect(screen.getAllByText("Points claimed")).toHaveLength(2);
    expect(screen.queryByRole("button",{name:"Claim points"})).toBeNull();
    expect(screen.getByText("Mainnet CKB is paid separately by the organizer.")).toBeVisible();
  });

  it("does not credit historical rewards twice or offer them for a second claim", () => {
    openResults("profile-claimed");
    expect(screen.getByText("1,240")).toBeVisible();
    expect(screen.queryByRole("table",{name:"Available rewards"})).toBeNull();
    expect(screen.queryByRole("button",{name:/^Claim/})).toBeNull();
    expect(screen.queryByRole("button",{name:"Reset preview claims"})).toBeNull();
  });

  it.each([
    ["first", "Fiber Builder", "1st place", 500, 200],
    ["second", "Jade Lin", "2nd place", 300, 100],
    ["third", "Noah Park", "3rd place", 150, 50],
    ["unranked", "Fiber Builder", "", 400, 150],
  ] as const)("carries the %s award through cancel, claim and history", (key, name, place, points, amount) => {
    openResults("claim-" + key);
    const title = place ? `You won ${place}!` : "You’re a quest winner!";
    const source = place ? "Winner bonus · " + place : "Winner bonus";
    expect(screen.getByRole("heading", {name: title})).toBeInTheDocument();
    click("Claim winner rewards");
    const modal = within(screen.getByRole("dialog"));
    expect(modal.getByText(source)).toBeInTheDocument();
    expect(modal.getByText(`${points} Points + ${amount} CKB (Testnet)`)).toBeInTheDocument();
    click("Cancel");
    click("Claim winner rewards");
    click("Simulate claim");
    expect(screen.queryByRole("button", {name: "Claim winner rewards"})).toBeNull();
    click("Manage reward claims");
    expect(screen.getByRole("heading", {name})).toBeInTheDocument();
    expect(screen.getByText((1240 + points).toLocaleString("en-US"))).toBeInTheDocument();
    expect(screen.getByText("Local UI claim · " + source)).toBeInTheDocument();
    click("Claim all");
    expect(within(screen.getByRole("dialog")).queryByText(/Winner bonus/)).toBeNull();
    click("Simulate claim");
    expect(screen.getByText(/caught up with your quest/)).toBeInTheDocument();
    expect(screen.queryByRole("button", {name: "Claim all"})).toBeNull();
  });

  it("keeps the completion screen unranked and prevents another award claim", () => {
    openResults("claim-complete");
    expect(screen.getByRole("heading", {name:"You’re a quest winner!"})).toBeInTheDocument();
    expect(screen.queryByText(/1st place/)).toBeNull();
    expect(screen.queryByRole("button", {name:"Claim winner rewards"})).toBeNull();
    expect(screen.getByRole("button", {name:/Dismiss notification · Reward claimed/})).toBeInTheDocument();
  });
});

describe("Published winner lists", () => {
  const list = () => within(screen.getByRole("region", {name:"Winner list"}));
  const selectTab = (name:string) => fireEvent.click(screen.getByRole("tab",{name}));

  it("keeps task-specific submissions when the preceding task is collapsed", () => {
    openResults("quest-results");
    const first = list().getByRole("button",{name:/Quest 1/});
    fireEvent.click(first);
    expect(list().getAllByRole("table")).toHaveLength(1);
    expect(list().getByText("Noah Park")).toBeVisible();
    expect(list().getByText("250 points")).toBeVisible();
    click("View submission");
    const dialog = within(screen.getByRole("dialog",{name:/Noah Park/}));
    expect(dialog.getByText("Verify a payment receipt")).toBeVisible();
    expect(dialog.queryByText("Complete the Fiber multi-hop tutorial")).toBeNull();
    click("Close dialog");
    expect(first).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(first);
    expect(list().getAllByRole("table")).toHaveLength(2);
  });

  it.each(["reviewer-results","contributor-results"])("hides owner controls for %s across tabs", key => {
    openResults(key);
    expect(screen.queryByText("Unused quest funding")).toBeNull();
    expect(screen.getByRole("table",{name:"Campaign rankings"})).toBeVisible();
    if (key==="reviewer-results") {
      selectTab("Submissions");
      expect(screen.queryByRole("button",{name:/Approve |Conclude campaign/})).toBeNull();
    } else {
      expect(screen.getByText("You")).toBeVisible();
      expect(screen.queryByRole("tab",{name:"Submissions"})).toBeNull();
    }
    selectTab("Overview");
    expect(screen.queryByText("Unused quest funding")).toBeNull();
    expect(screen.queryByRole("button",{name:"Reclaim unused funds"})).toBeNull();
    expect(screen.queryByRole("button",{name:"Edit campaign"})).toBeNull();
    selectTab("Results");
    expect(list().getAllByRole("button",{name:"View submission"})).toHaveLength(2);
  });

  it("shows a separate campaign ranking for unranked awards", () => {
    openResults("unranked-results");
    expect(list().queryByText("Rank")).toBeNull();
    expect(list().getAllByText("500 points")).toHaveLength(2);
    expect(screen.getByRole("table",{name:"Campaign rankings"})).toHaveTextContent("#1");
  });

  it("keeps the owner's unused CKB outside the points-only task", () => {
    openResults("points-results");
    expect(list().getAllByText("Points claimable")).toHaveLength(2);
    expect(list().queryByText(/CKB/)).toBeNull();
    expect(screen.getByRole("button",{name:"Reclaim unused funds"})).toBeEnabled();
  });

  it("labels the organizer payout separately from claimable points", () => {
    openResults("mainnet-results");
    expect(list().getAllByText("Points claimable")).toHaveLength(2);
    expect(list().getAllByText("150 CKB (Mainnet)")).toHaveLength(2);
    expect(list().getAllByText(/paid by the organizer/)).toHaveLength(2);
  });
});
