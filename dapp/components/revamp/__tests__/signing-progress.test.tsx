/** @jest-environment jsdom */
import "@testing-library/jest-dom";
import {fireEvent, render, screen, within} from "@testing-library/react";
import {SigningProgress, type SigningStage} from "../signing-progress";
import {SigningTray} from "../signing-tray";

it("keeps actions and receipts independent when a second transaction is pending", () => {
  const next = jest.fn();
  const close = jest.fn();
  const view = (stage: SigningStage) => <SigningTray>
    <main>
      <button>Browse campaigns</button>
      <SigningProgress title="Claim reward" stage={stage} txHash="0xabc" onClose={close}>
        {stage === "confirmed" && <button onClick={next}>Review next reward</button>}
      </SigningProgress>
      <SigningProgress title="Update profile" stage="wallet"/>
    </main>
  </SigningTray>;
  const {rerender} = render(view("confirming"));
  const claim = within(screen.getByRole("region", {name: "Claim reward progress"}));
  const profile = within(screen.getByRole("region", {name: "Update profile progress"}));
  expect(within(screen.getByRole("main")).queryByRole("progressbar")).toBeNull();
  fireEvent.click(claim.getByRole("button", {name: "Minimize signing progress"}));
  expect(claim.queryByRole("list")).toBeNull();
  expect(profile.getByRole("list")).toBeVisible();
  screen.getByText("Browse campaigns").focus();
  rerender(view("confirmed"));
  expect(screen.getByText("Browse campaigns")).toHaveFocus();
  expect(claim.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "4");
  fireEvent.click(claim.getByRole("button", {name: "Expand signing progress"}));
  expect(claim.getByText("0xabc")).toBeVisible();
  expect(close).not.toHaveBeenCalled();
  expect(next).not.toHaveBeenCalled();
  fireEvent.click(claim.getByText("Review next reward"));
  expect(next).toHaveBeenCalledTimes(1);
});

it("surfaces an interrupted step when collapsed and resets wallet guidance on retry", () => {
  const flow = (error?: string) => <SigningProgress title="Update profile" stage="wallet" error={error}/>;
  const {rerender} = render(flow());
  fireEvent.click(screen.getByText("Cancel"));
  expect(screen.getByRole("status")).toHaveTextContent("Reject the signature request");
  fireEvent.click(screen.getByRole("button", {name: "Minimize signing progress"}));
  rerender(flow("Wallet declined"));
  expect(screen.getByRole("status")).toHaveTextContent("Expand for details");
  fireEvent.click(screen.getByRole("button", {name: "Expand signing progress"}));
  expect(screen.getByRole("alert")).toHaveTextContent("Wallet declined");
  expect(screen.getByText("Stopped").closest("li")).toHaveAttribute("aria-current", "step");
  rerender(flow());
  expect(screen.getByRole("status")).toHaveTextContent("Check the request in your wallet.");
});
