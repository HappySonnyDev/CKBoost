import "@testing-library/jest-dom";
import {fireEvent, render, screen, waitFor, within} from "@testing-library/react";
import {findRewardScreen} from "@/lib/revamp/reward-preview-screens";
import {RewardWorkflowPreview} from "../reward-workflow-preview";
import {RevampThemeProvider} from "../theme";

function preview(key = "profile-badge") {
  render(<RevampThemeProvider><RewardWorkflowPreview screen={findRewardScreen(key)} /></RevampThemeProvider>);
}

describe("Reward profile badge preview", () => {
  it("5068:173973 anchors the read-only history to the claimed First Quest Win badge", async () => {
    preview();
    const trigger = screen.getByRole("button", {name: "View First Quest Win badge"});
    const popover = await screen.findByRole("dialog", {name: "First Quest Win"});
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(trigger).toHaveAttribute("aria-controls", popover.id);
    expect(trigger.querySelector("img")).toHaveAttribute("src", "/assets/revamp/reward-profile-first-win.png");
    expect(popover.querySelector("img")).toHaveAttribute("src", "/assets/revamp/reward-profile-first-win.png");
    const content = within(popover);
    expect(content.getByText("Awarded when you win your first quest.")).toBeInTheDocument();
    expect(content.getByText("History")).toBeInTheDocument();
    expect(content.getByText("Claimed").nextElementSibling).toHaveTextContent("Nov 18, 2026, 09:20 (UTC+08:00)");
    expect(content.getByText("Earned").nextElementSibling).toHaveTextContent("Nov 18, 2026, 09:18 (UTC+08:00)");
    expect(content.queryByRole("button")).not.toBeInTheDocument();
    fireEvent.keyDown(popover, {key: "Escape"});
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(trigger);
    expect(screen.getByRole("dialog", {name: "First Quest Win"})).toBeInTheDocument();
  });

  it("switches the active badge and dismisses outside without a claim dialog", async () => {
    preview();
    await screen.findByRole("dialog", {name: "First Quest Win"});
    fireEvent.click(screen.getByRole("button", {name: "View Telegram Verification badge"}));
    const popover = screen.getByRole("dialog", {name: "Telegram Verification"});
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(within(popover).queryByText("Earned")).not.toBeInTheDocument();
    await waitFor(() => expect(popover).toHaveFocus());
    fireEvent.pointerDown(document.body);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", {name: "View claimable badges"}));
    expect(screen.getByText("No claimable badges")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps the existing claimable example on the other reward profiles", () => {
    preview("profile-mainnet");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", {name: "View claimable badges"}));
    expect(screen.getByRole("button", {name: "Claim badge"})).toBeEnabled();
  });
});
