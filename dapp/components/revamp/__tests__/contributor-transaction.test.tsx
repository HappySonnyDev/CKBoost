import { fireEvent, render, screen } from "@testing-library/react";
import type { ContributorTransaction } from "@/lib/revamp/contributor-hooks";
import { ContributorTransactionDock } from "../contributor-transaction";
import { ContributorEvidencePanel } from "../contributor-evidence";

jest.mock("@/lib/providers/pending-transaction-provider", () => ({
  usePendingTransactions: () => ({ explorerBaseUrl: "https://pudge.explorer.nervos.org/transaction/" }),
}));

const txHash = `0x${"b".repeat(64)}` as const;
const eventId = "nevent1" + "x".repeat(105);
function dock(overrides: Partial<ContributorTransaction> = {}) {
  const transaction: ContributorTransaction = {
    stage: "confirmed", questId: 1, minimized: false, walletStarted: true, txHash, neventId: eventId, ...overrides,
  };
  return {
    transaction, busy: false, deleteEnabled: true, deleteSubmission: jest.fn(), submit: jest.fn(),
    minimize: jest.fn(), retry: jest.fn(), cancel: jest.fn(), dismiss: jest.fn(),
  };
}

it("links to the complete confirmed submission even when abbreviating its IDs", () => {
  render(<ContributorTransactionDock submission={dock()}/>);
  expect(screen.getByRole("link", {name: "View on Explorer"})).toHaveAttribute("href", `https://pudge.explorer.nervos.org/transaction/${txHash}`);
  expect(screen.getByRole("link", {name: "View on Nostr"})).toHaveAttribute("href", `https://njump.me/${eventId}`);
  expect(screen.getByTitle(txHash)).toBeVisible();
});

it("allows a minimized confirmation to reopen without repeating the transaction", () => {
  const submission = dock({operation: "delete", minimized: true});
  render(<ContributorTransactionDock submission={submission}/>);
  fireEvent.click(screen.getByRole("button", {name: "Expand submission progress"}));
  expect(submission.minimize).toHaveBeenCalledTimes(1);
  expect(submission.deleteSubmission).not.toHaveBeenCalled();
});

it("keeps an unconfirmed deletion distinct from an upload, and only rechecks the existing hash", () => {
  const submission = dock({operation: "delete", stage:"submitted"});
  const view = render(<ContributorTransactionDock submission={submission}/>);
  expect(screen.queryByText(/Nostr/)).not.toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", {name: "Check confirmation"}));
  expect(submission.retry).toHaveBeenCalledTimes(1);
  expect(submission.deleteSubmission).not.toHaveBeenCalled();
  view.rerender(<ContributorTransactionDock submission={dock({operation:"delete", stage:"submitted", checking:true})}/>);
  expect(screen.getByRole("status")).toHaveTextContent("Checking confirmation…");
  expect(screen.queryByRole("button",{name:"Check confirmation"})).not.toBeInTheDocument();
  view.rerender(<ContributorTransactionDock submission={dock({operation:"delete"})}/>);
  expect(screen.getByText("Submission deleted")).toBeVisible();
  expect(screen.queryByText(/Nostr/)).not.toBeInTheDocument();
});

it("does not claim a verified event without evidence or lose the full reference", () => {
  render(<ContributorEvidencePanel reference={eventId} verified={false}/>);
  expect(screen.queryByText("Storage verified")).not.toBeInTheDocument();
  expect(screen.getByLabelText("Event ID")).toHaveValue(eventId);
  expect(screen.getByRole("link", {name:"Open on njump.me"})).toHaveAttribute("href", `https://njump.me/${eventId}`);
});
