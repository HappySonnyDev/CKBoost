import "@testing-library/jest-dom";
import {fireEvent, render, screen, within} from "@testing-library/react";
import {findRewardScreen} from "@/lib/revamp/reward-preview-screens";
import {RewardWorkflowPreview} from "../reward-workflow-preview";
import {RevampThemeProvider} from "../theme";

function preview(key: string) {
  render(<RevampThemeProvider><RewardWorkflowPreview screen={findRewardScreen(key)} /></RevampThemeProvider>);
  return within(screen.getByRole("dialog"));
}

function click(name: string) {
  fireEvent.click(screen.getByRole("button", {name}));
}

function change(asset: string, value: string) {
  fireEvent.change(screen.getByLabelText("Reward top-up " + asset), {target: {value}});
}

describe("Reward 04 · Fund & approve preview", () => {
  it("4689:50170 separates the wallet estimate from the deposit and reuses the 100 CKB and 5 RUSD left for Mina", () => {
    const modal = preview("fund-multiple");
    expect(modal.getByText("Suggested wallet total for 2 pending submissions")).toBeInTheDocument();
    expect(modal.getByText("201 CKB + 8 RUSD")).toBeInTheDocument();
    expect(modal.getByLabelText("Reward top-up CKB")).toHaveValue("200");
    expect(modal.getByLabelText("Reward top-up RUSD")).toHaveValue("8");
    expect(modal.getByText("500 CKB, 25 RUSD")).toBeInTheDocument();
    expect(modal.getByText("Approves 1 submission. The remaining 100 CKB and 5 RUSD stay available for future approvals.")).toBeInTheDocument();
    click("Funding calculation");
    expect(modal.getByRole("tooltip")).toHaveTextContent("Minimum top-up for this selection is 100 CKB + 3 RUSD.");
    click("Fund & approve 1");
    expect(screen.getByText(/100 CKB · 5 RUSD/)).toBeInTheDocument();
    click("Approve");
    expect(screen.queryByRole("dialog")).toBeNull();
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
    expect(screen.getByText("No pending submissions")).toBeInTheDocument();
  });

  it("charges 5 RUSD for Mina when she is reviewed first and 8 RUSD for both", () => {
    preview("fund-multiple");
    click("Close dialog");
    click("Mina Chen Nov 18, 2026, 16:12");
    click("Approve");
    expect(screen.getByText(/remaining 100 CKB and 3 RUSD/)).toBeInTheDocument();
    click("Close dialog");
    click("Approve 2 submissions");
    expect(screen.getByText("Funds and approves 2 submissions.")).toBeInTheDocument();
    change("RUSD", "7");
    click("Fund & approve 2");
    expect(screen.getByRole("alert")).toHaveTextContent("RUSD top-up must cover the selected submissions.");
    change("RUSD", "8");
    click("Fund & approve 2");
    expect(screen.getByText("No pending submissions")).toBeInTheDocument();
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
    expect(screen.getByText("No pending submissions")).toBeInTheDocument();
  });
});
