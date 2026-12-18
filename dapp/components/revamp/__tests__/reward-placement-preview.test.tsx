import "@testing-library/jest-dom";
import {fireEvent, render, screen, within} from "@testing-library/react";
import {findRewardScreen} from "@/lib/revamp/reward-preview-screens";
import {RewardWorkflowPreview} from "../reward-workflow-preview";
import {RevampThemeProvider} from "../theme";

function openResults(key: string) {
  render(<RevampThemeProvider><RewardWorkflowPreview screen={findRewardScreen(key)} /></RevampThemeProvider>);
}
const click = (name: string) => fireEvent.click(screen.getByRole("button", {name}));

describe("Contributor reward placement and history", () => {
  it.each([
    ["first", "Fiber Builder", "1st place", 500, 200],
    ["second", "Jade Lin", "2nd place", 300, 100],
    ["third", "Noah Park", "3rd place", 100, 50],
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
