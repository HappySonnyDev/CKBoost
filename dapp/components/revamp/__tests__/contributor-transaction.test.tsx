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

it("marks the wallet step complete while checking a signed deletion before sending",()=>{
  const tx={operation:"delete" as const,signatureReceived:true,txHash:undefined,neventId:undefined};
  const view=render(<ContributorTransactionDock submission={dock({...tx,stage:"signing"})}/>);
  expect(screen.getByText("Checking your signed deletion…")).toBeInTheDocument();
  expect(screen.queryByText("Waiting for wallet signature")).not.toBeInTheDocument();
  expect(screen.getAllByText("Done")).toHaveLength(2);
  view.rerender(<ContributorTransactionDock submission={dock({...tx,stage:"error",error:"Nothing was sent."})}/>);
  expect(screen.getAllByText("Done")).toHaveLength(2);
  expect(screen.queryByRole("button",{name:"Check confirmation"})).not.toBeInTheDocument();
});

it("shows preparation, the actual wallet request and signed checks separately before sending",()=>{
  const tx={stage:"signing" as const,txHash:undefined};
  const view=render(<ContributorTransactionDock submission={dock({...tx,walletStarted:false})}/>);
  expect(screen.getByText("Preparing your submission…")).toBeVisible();
  expect(screen.getAllByText("Done")).toHaveLength(1);
  expect(screen.queryByText("Waiting for wallet signature")).not.toBeInTheDocument();
  view.rerender(<ContributorTransactionDock submission={dock(tx)}/>);
  expect(screen.getByText("Waiting for wallet signature")).toBeVisible();
  const signed=dock({...tx,signatureReceived:true});
  view.rerender(<ContributorTransactionDock submission={signed}/>);
  expect(screen.getByText("Checking your signed submission…")).toBeVisible();
  expect(screen.getAllByText("Done")).toHaveLength(2);
  expect(screen.queryByText("Waiting for wallet signature")).not.toBeInTheDocument();
  expect(screen.queryByText("Sending transaction to CKB…")).not.toBeInTheDocument();
  expect(screen.queryByText("CKB transaction ID")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button",{name:"Cancel"}));
  expect(signed.cancel).toHaveBeenCalledTimes(1);
  view.rerender(<ContributorTransactionDock submission={dock({...tx,signatureReceived:true,cancelling:true})}/>);
  expect(screen.getByText(/Nothing will be sent/)).toBeVisible();
  expect(screen.queryByText(/Reject any open request/)).not.toBeInTheDocument();
  view.rerender(<ContributorTransactionDock submission={dock({...tx,stage:"error",signatureReceived:true,error:"Nothing was sent."})}/>);
  expect(screen.getAllByText("Done")).toHaveLength(2);
  expect(screen.queryByRole("button",{name:"Retry confirmation"})).not.toBeInTheDocument();
});

it("links to the complete confirmed submission even when abbreviating its IDs", () => {
  render(<ContributorTransactionDock submission={dock()}/>);
  expect(screen.getByRole("link", {name: "View on Explorer"})).toHaveAttribute("href", `https://pudge.explorer.nervos.org/transaction/${txHash}`);
  expect(screen.getByRole("link", {name: "View on Nostr"})).toHaveAttribute("href", `https://njump.me/${eventId}`);
  expect(screen.getByTitle(txHash)).toBeVisible();
});

it("distinguishes sending a quest transaction from waiting for its confirmation", () => {
  const view = render(<ContributorTransactionDock submission={dock({stage:"broadcasting",txHash:undefined})}/>);
  expect(screen.getByText("Sending transaction to CKB…")).toBeVisible();
  expect(screen.getByText("2 / 4")).toBeVisible();
  expect(screen.queryByRole("link",{name:"View on Explorer"})).not.toBeInTheDocument();
  view.rerender(<ContributorTransactionDock submission={dock({stage:"submitted"})}/>);
  expect(screen.getByText("Waiting for CKB confirmation")).toBeVisible();
  expect(screen.getByText("3 / 4")).toBeVisible();
  expect(screen.queryByText("Sending transaction to CKB…")).not.toBeInTheDocument();
});

it("keeps the original transaction visible while checking without marking an uncertain send as done",()=>{
  const pending=dock({stage:"error"});
  const view=render(<ContributorTransactionDock submission={pending}/>);
  expect(screen.getByText("Unverified")).toBeVisible();
  expect(screen.getByText("2 / 4")).toBeVisible();
  fireEvent.click(screen.getByRole("button",{name:"Retry confirmation"}));
  expect(pending.retry).toHaveBeenCalledTimes(1);expect(pending.submit).not.toHaveBeenCalled();
  view.rerender(<ContributorTransactionDock submission={dock({stage:"submitted",checking:true})}/>);
  expect(screen.getByTitle(txHash)).toBeVisible();
  expect(screen.getByText("Checking confirmation…")).toBeVisible();
  expect(screen.queryByRole("button",{name:"Retry confirmation"})).not.toBeInTheDocument();
  view.rerender(<ContributorTransactionDock submission={dock({stage:"submitted",checking:false})}/>);
  expect(screen.getByText("3 / 4")).toBeVisible();
  expect(screen.getByRole("button",{name:"Retry confirmation"})).toBeVisible();
  view.rerender(<ContributorTransactionDock submission={dock({operation:"delete",stage:"submitted",unknown:true})}/>);
  expect(screen.getByText("Unverified")).toBeVisible();
});

it.each([false,true])("keeps keyboard focus on a manual receipt check until confirmation (deletion: %s)",deleting=>{
  const operation=deleting ? "delete" as const : undefined;
  const retryName=deleting ? "Check confirmation" : "Retry confirmation";
  const pending=dock({operation,stage:"error"});
  const view=render(<ContributorTransactionDock submission={pending}/>);
  const retry=screen.getByRole("button",{name:retryName});
  retry.focus();
  fireEvent.click(retry);
  const checking=dock({operation,stage:"submitted",checking:true});
  view.rerender(<ContributorTransactionDock submission={checking}/>);
  expect(retry).toHaveFocus();
  expect(retry).toHaveAttribute("aria-disabled","true");
  fireEvent.click(retry);
  expect(checking.retry).not.toHaveBeenCalled();
  view.rerender(<ContributorTransactionDock submission={pending}/>);
  expect(screen.getByRole("button",{name:retryName})).toHaveFocus();
  fireEvent.click(retry);
  view.rerender(<ContributorTransactionDock submission={checking}/>);
  view.rerender(<ContributorTransactionDock submission={dock({operation})}/>);
  expect(screen.getByRole("button",{name:"Close submission progress"})).toHaveFocus();
});

it("leaves focus with the user if they move away during a receipt check",()=>{
  const page=(submission:ReturnType<typeof dock>)=><><button>Other action</button><ContributorTransactionDock submission={submission}/></>;
  const view=render(page(dock({stage:"error"})));
  const retry=screen.getByRole("button",{name:"Retry confirmation"});
  retry.focus();
  fireEvent.click(retry);
  view.rerender(page(dock({stage:"submitted",checking:true})));
  const other=screen.getByRole("button",{name:"Other action"});
  other.focus();
  view.rerender(page(dock()));
  expect(other).toHaveFocus();
});

it("keeps the original confirmation reachable while a receipt is unresolved",()=>{
  const view=render(<ContributorTransactionDock submission={dock({stage:"error"})}/>);
  expect(screen.getByRole("button",{name:"Retry confirmation"})).toBeEnabled();
  expect(screen.getByRole("button",{name:"Minimize submission progress"})).toBeEnabled();
  expect(screen.queryByRole("button",{name:"Close submission progress"})).not.toBeInTheDocument();
  view.rerender(<ContributorTransactionDock submission={dock({stage:"error",receiptChanged:true})}/>);
  expect(screen.getByRole("button",{name:"Refresh campaign"})).toBeEnabled();
  expect(screen.queryByRole("button",{name:"Retry confirmation"})).not.toBeInTheDocument();
  view.rerender(<ContributorTransactionDock submission={dock({stage:"error",txHash:undefined})}/>);
  expect(screen.getByRole("button",{name:"Close submission progress"})).toBeEnabled();
});

it("allows a minimized confirmation to reopen without repeating the transaction", () => {
  const submission = dock({operation: "delete", minimized: true});
  render(<ContributorTransactionDock submission={submission}/>);
  fireEvent.click(screen.getByRole("button", {name: "Expand submission progress"}));
  expect(submission.minimize).toHaveBeenCalledTimes(1);
  expect(submission.deleteSubmission).not.toHaveBeenCalled();
});

it("offers cancellation before broadcast only, without cancelling a deletion or losing a receipt",()=>{
  const pending=dock({stage:"signing",txHash:undefined});
  const view=render(<ContributorTransactionDock submission={pending}/>);
  fireEvent.click(screen.getByRole("button",{name:"Cancel"}));
  expect(pending.cancel).toHaveBeenCalledTimes(1);
  view.rerender(<ContributorTransactionDock submission={dock({stage:"uploading",walletStarted:false,cancelling:true,txHash:undefined})}/>);
  expect(screen.getByText(/An upload already in progress may still finish/)).toBeVisible();
  expect(screen.queryByRole("button",{name:"Cancel"})).not.toBeInTheDocument();
  view.rerender(<ContributorTransactionDock submission={dock({stage:"signing",cancelling:true,txHash:undefined})}/>);
  expect(screen.getByText(/Reject any open request/)).toBeVisible();
  for(const tx of [
    {operation:"delete",stage:"signing",txHash:undefined},
    {stage:"broadcasting",txHash:undefined},
    {stage:"submitted"},
    {stage:"confirmed"},
  ] as const){
    view.rerender(<ContributorTransactionDock submission={dock(tx)}/>);
    expect(screen.queryByRole("button",{name:"Cancel"})).not.toBeInTheDocument();
  }
  expect(screen.getByTitle(txHash)).toBeVisible();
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
