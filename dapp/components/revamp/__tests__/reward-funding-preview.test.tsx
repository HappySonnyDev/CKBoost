import "@testing-library/jest-dom";
import {fireEvent, render, screen, within} from "@testing-library/react";
import {findRewardScreen} from "@/lib/revamp/reward-preview-screens";
import {RewardWorkflowPreview} from "../reward-workflow-preview";
import {RevampThemeProvider} from "../theme";

function openScreen(key: string) {
  render(<RevampThemeProvider><RewardWorkflowPreview screen={findRewardScreen(key)} /></RevampThemeProvider>);
}

function preview(key: string) {
  openScreen(key);
  return within(screen.getByRole("dialog"));
}

function click(name: string) {
  fireEvent.click(screen.getByRole("button", {name}));
}

function change(asset: string, value: string) {
  fireEvent.change(screen.getByLabelText("Reward top-up " + asset), {target: {value}});
}

describe("Reward 04 · Fund & approve preview", () => {
  it.each(["Approve", "Approve 1 submission", null])("4650:45782 shows the approved answers after %s", action => {
    openScreen(action ? "review" : "approved");
    if (action) {
      expect(screen.queryByRole("button", {name:/Conclude campaign/})).toBeNull();
      click(action);
    }
    expect(screen.getByRole("button",{name:"Approved (3)"})).toHaveAttribute("aria-pressed","true");
    expect(screen.getByRole("button",{name:/Fiber Builder/})).toHaveAttribute("aria-pressed","true");
    expect(screen.getByRole("button",{name:/Conclude campaign/})).toBeVisible();
    expect(screen.queryByRole("button",{name:"Approve"})).toBeNull();
    click("Pending review (0)");
    expect(screen.getByText("No pending submissions")).toBeVisible();
    click("View approved submissions");
    expect(screen.getByRole("button",{name:"Approved (3)"})).toHaveAttribute("aria-pressed","true");
  });

  it("sorts the approved examples without mixing contributor details", () => {
    openScreen("approved");
    const list = within(screen.getByRole("list",{name:"Contributors"}));
    const first = () => list.getAllByRole("button")[0];
    expect(first()).toHaveTextContent("Fiber Builder");
    expect(screen.getByText("https://example.com/fiber-payment")).toBeVisible();
    click("Sort by submission time");
    click("Sort by submission time");
    expect(first()).toHaveTextContent("Noah Park");
    expect(screen.getByText("Submitted Nov 17, 2026, 13:52 (UTC+08:00)")).toBeVisible();
    fireEvent.click(first());
    expect(screen.getByText("https://example.com/fiber-transaction")).toBeVisible();
    expect(screen.queryByText("https://example.com/fiber-payment")).toBeNull();
    click("Sort by contributor");
    expect(first()).toHaveTextContent("Fiber Builder");
    expect(screen.getByText("Submitted Nov 18, 2026, 16:12 (UTC+08:00)")).toBeVisible();
  });

  it("4689:50170 separates the wallet estimate from the deposit and reuses the 100 CKB and 5 RUSD left for Mina", () => {
    const modal = preview("fund-multiple");
    expect(modal.getByText("Suggested wallet total for 2 pending submissions")).toBeInTheDocument();
    expect(modal.getByText("201 CKB + 8 RUSD")).toBeInTheDocument();
    expect(modal.getByLabelText("Reward top-up CKB")).toHaveValue("200");
    expect(modal.getByLabelText("Reward top-up RUSD")).toHaveValue("8");
    expect(modal.getByText("500 CKB, 25 RUSD")).toBeInTheDocument();
    expect(modal.getByText("Approves 1 submission. The remaining 100 CKB and 5 RUSD stay available for future approvals.")).toBeInTheDocument();
    click("Funding calculation");
    expect(modal.getByRole("tooltip")).toHaveTextContent("2 × 100 CKB − 0 CKB available = 200 CKB");
    expect(modal.getByRole("tooltip")).toHaveTextContent("2 × 5 RUSD − 2 RUSD available = 8 RUSD");
    expect(modal.getByRole("tooltip")).toHaveTextContent("+ 1 CKB network fee buffer");
    expect(modal.getByRole("tooltip")).toHaveTextContent("Your wallet shows the actual network fee.");
    click("Fund & approve 1");
    expect(screen.getByText(/100 CKB · 5 RUSD/)).toBeInTheDocument();
    click("Approve");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button",{name:"Approved (3)"})).toHaveAttribute("aria-pressed","true");
    click("Pending review (0)");
    expect(screen.getByText("No pending submissions")).toBeInTheDocument();
  });

  it("does not apply an invalid top-up and recalculates both balances after a partial deposit", () => {
    const modal = preview("fund-multiple");
    for (const [amount, message] of [
      ["2.99999999", "RUSD top-up must cover the selected submissions."],
      ["25.00000001", "Insufficient sample wallet balance."],
      ["3.000000001", "Use at most 8 decimal places."],
      ["-1", "Enter a positive amount."],
    ]) {
      change("RUSD", amount);
      click("Fund & approve 1");
      expect(modal.getByRole("alert")).toHaveTextContent(message);
    }
    change("RUSD", "3.5");
    change("CKB", "150");
    expect(modal.getByText(/remaining 50 CKB and 0.5 RUSD/)).toBeInTheDocument();
    click("Fund & approve 1");
    click("Approve");
    expect(screen.getByText("350 CKB, 21.5 RUSD")).toBeInTheDocument();
    expect(screen.getByText("51 CKB + 4.5 RUSD")).toBeInTheDocument();
    expect(screen.getByLabelText("Reward top-up CKB")).toHaveValue("50");
    expect(screen.getByLabelText("Reward top-up RUSD")).toHaveValue("4.5");
    click("Fund & approve 1");
    expect(screen.getByRole("button",{name:"Approved (3)"})).toHaveAttribute("aria-pressed","true");
    click("Pending review (0)");
    expect(screen.getByText("No pending submissions")).toBeInTheDocument();
  });

  it("applies the existing 2 RUSD to either first approval and only once for both", () => {
    preview("fund-multiple");
    click("Close dialog");
    click("Mina Chen Nov 18, 2026, 16:12");
    click("Approve");
    expect(screen.getByText(/remaining 100 CKB and 5 RUSD/)).toBeInTheDocument();
    change("RUSD", "2");
    expect(screen.getByText("Minimum top-up for this selection is 100 CKB + 3 RUSD.")).toBeVisible();
    change("RUSD", "3");
    expect(screen.getByText(/remaining 100 CKB stays/)).toBeVisible();
    click("Close dialog");
    click("Approve 2 submissions");
    expect(screen.getByText("Funds and approves 2 submissions.")).toBeInTheDocument();
    change("RUSD", "7");
    click("Fund & approve 2");
    expect(screen.getByRole("alert")).toHaveTextContent("RUSD top-up must cover the selected submissions.");
    change("RUSD", "8");
    click("Fund & approve 2");
    expect(screen.getByRole("button",{name:"Approved (3)"})).toHaveAttribute("aria-pressed","true");
    click("Pending review (0)");
    expect(screen.getByText("No pending submissions")).toBeInTheDocument();
  });

  it("5164:34627 supports a transient hover, a pinned calculation and separate Escape targets", () => {
    const modal = preview("fund-approve");
    const info = modal.getByRole("button", {name:"Funding calculation"});
    fireEvent.mouseEnter(info);
    expect(modal.getByRole("tooltip")).toHaveTextContent("How we calculated this");
    expect(info).toHaveAttribute("aria-describedby", modal.getByRole("tooltip").id);
    fireEvent.mouseLeave(info);
    expect(modal.queryByRole("tooltip")).toBeNull();
    fireEvent.mouseEnter(info);
    fireEvent.click(info);
    fireEvent.mouseLeave(info);
    expect(modal.getByRole("tooltip")).not.toHaveTextContent("RUSD");
    fireEvent.click(info);
    expect(modal.queryByRole("tooltip")).toBeNull();
    fireEvent.click(info);
    fireEvent.keyDown(info, {key:"Escape"});
    expect(screen.getByRole("dialog")).toBeVisible();
    expect(modal.queryByRole("tooltip")).toBeNull();
    fireEvent.keyDown(info, {key:"Escape"});
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each([
    ["4591:43375", "fund-approve", "200", "Approves 1 submission. The remaining 100 CKB stays available for future approvals."],
    ["5164:34612", "fund-exact", "100", "Funds and approves 1 submission."],
  ])("%s suggests 201 CKB and applies only the entered CKB", (_id, key, amount, message) => {
    const modal = preview(key);
    expect(modal.getByText("201 CKB")).toBeInTheDocument();
    expect(modal.getByText("500 CKB")).toBeInTheDocument();
    expect(modal.getByLabelText("Reward top-up CKB")).toHaveValue(amount);
    expect(modal.queryByLabelText("Reward top-up RUSD")).toBeNull();
    expect(modal.getByText(message)).toBeInTheDocument();
    change("CKB", "99");
    click("Fund & approve 1");
    expect(modal.getByRole("alert")).toHaveTextContent("Top-up must cover the selected submissions.");
    change("CKB", "501");
    click("Fund & approve 1");
    expect(modal.getByRole("alert")).toHaveTextContent("Insufficient sample wallet balance.");
    change("CKB", amount);
    click("Fund & approve 1");
    click("Approve");
    if (amount === "100") {
      expect(screen.getByText("101 CKB")).toBeInTheDocument();
      expect(screen.getByText("400 CKB")).toBeInTheDocument();
      click("Fund & approve 1");
    }
    expect(screen.getByRole("button",{name:"Approved (3)"})).toHaveAttribute("aria-pressed","true");
    click("Pending review (0)");
    expect(screen.getByText("No pending submissions")).toBeInTheDocument();
  });
});
