import "@testing-library/jest-dom";
import {act, fireEvent, render, screen, within} from "@testing-library/react";
import {usePendingTransactions, type PendingTransactionRecord} from "@/lib/providers/pending-transaction-provider";
import {SigningTray} from "../signing-tray";
import {ProgressDock, SigningProgress, type SigningStage} from "../signing-progress";
import {TransactionMonitor} from "../transaction-monitor";
import {CommunityModal} from "../community-shared";
import {OnboardingDialog} from "../onboarding-dialog";
import {ProposalProgress} from "../proposal-progress";
import {RevampThemeProvider} from "../theme";

jest.mock("@/lib/providers/pending-transaction-provider",()=>({usePendingTransactions:jest.fn()}));
const actor="0x"+"a".repeat(64);
const hash="0x"+"b".repeat(64);
const register=jest.fn(), refresh=jest.fn();
const record=(n:number,status:PendingTransactionRecord["status"]="finalized"):PendingTransactionRecord=>({
  txHash:n===1?hash:"0x"+n.toString(16).padStart(64,"0"),createdAt:Date.now()-n*60000,
  status,metadata:{label:"Transaction "+n},checkAttempts:1,confirmations:status==="finalized"?6:0
});
function setLedger(records: PendingTransactionRecord[]=[], owner=actor,storageUnavailable=false) {
  jest.mocked(usePendingTransactions).mockReturnValue({
    register,refresh,scopeKey:"testnet:protocol:"+owner,storageUnavailable,
    explorerBaseUrl:"https://pudge.explorer.nervos.org/transaction/",pendingTransactions:records,confirmationTarget:6,
  } as unknown as ReturnType<typeof usePendingTransactions>);
}
function view(child?:React.ReactNode, owner=actor) {
  return <SigningTray><TransactionMonitor lockHash={owner}/><main>{child}</main></SigningTray>;
}
const trigger=()=>screen.getByRole("button",{name:"Transactions"});
const dialog=()=>screen.getByRole("dialog",{name:"Transactions"});
const click=(text:string)=>fireEvent.click(screen.getByText(text));
beforeEach(()=>{jest.clearAllMocks();setLedger();});

it("keeps history and wallet controls separate and returns keyboard focus on Escape",()=>{
  render(view());
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(trigger());
  expect(dialog()).toHaveTextContent("No recent transactions");
  fireEvent.click(screen.getByRole("button",{name:/^In progress/}));
  expect(dialog()).toHaveTextContent("No transactions in progress");
  fireEvent.keyDown(document,{key:"Escape"});
  expect(trigger()).toHaveFocus();
  fireEvent.click(trigger());
  fireEvent.pointerDown(screen.getByRole("main"));
  expect(screen.queryByRole("dialog")).toBeNull();
});

function openAvatarEditor(){
  type Stage="edit"|"preparing"|"wallet";
  const review=jest.fn();
  const profile=(stage?:Stage)=><RevampThemeProvider>
    <TransactionMonitor lockHash={actor}/>
    <main id="revamp-main" tabIndex={-1}>
      <button>Edit picture</button>
      {stage && <OnboardingDialog initial={{name:"QA",avatar:"kai"}} avatarOnly busy={stage==="preparing"}
        onReview={review} onClose={()=>{}} progress={stage!=="edit" &&
          <SigningProgress title={stage==="preparing"?"Public profile":"Update profile"} stage={stage} paused={stage==="wallet"}>
            {stage==="wallet" && <button>Sign and submit</button>}
          </SigningProgress>}/>}
    </main>
  </RevampThemeProvider>;
  const r=render(profile());
  const opener=screen.getByRole("button",{name:"Edit picture"});
  opener.focus();
  r.rerender(profile("edit"));
  return {opener,review,show:(stage?:Stage)=>r.rerender(profile(stage))};
}

// Radix restores focus on the next task after unmounting the dialog.
const settleFocus=()=>act(async()=>{await new Promise(resolve=>setTimeout(resolve,0));});

it("keeps the avatar review expanded after the editor releases focus",async()=>{
  const {opener,review,show}=openAvatarEditor();
  fireEvent.click(screen.getByRole("button",{name:"Ren"}));
  const proceed=screen.getByRole("button",{name:"Continue to wallet"});
  proceed.focus();
  fireEvent.click(proceed);
  expect(review).toHaveBeenCalledTimes(1);
  show("preparing");
  await settleFocus();
  expect(trigger()).toHaveAttribute("aria-expanded","true");
  expect(within(dialog()).getByRole("region",{name:"Public profile progress"})).toHaveFocus();
  show("wallet");
  expect(within(dialog()).getByRole("button",{name:"Sign and submit"})).toBeVisible();
  act(()=>opener.focus());
  expect(trigger()).toHaveAttribute("aria-expanded","false");
  show("edit");
  expect(screen.getByRole("button",{name:"Ren"})).toHaveAttribute("aria-pressed","true");
  expect(register).not.toHaveBeenCalled();
});

it("fits an expanded profile review and restores the compact list on collapse",()=>{
  const {show}=openAvatarEditor();
  show("preparing");
  const row=within(dialog()).getByRole("region",{name:"Public profile progress"});
  const list=row.parentElement!;
  const rect=row.getBoundingClientRect();
  const bounds=jest.spyOn(row,"getBoundingClientRect").mockReturnValue({...rect,height:503.5});
  expect(list.style.getPropertyValue("--review-height")).toBe("");
  show("wallet");
  expect(list.style.getPropertyValue("--review-height")).toBe("504px");
  bounds.mockReturnValue({...rect,height:548});
  fireEvent(window,new Event("resize"));
  expect(list.style.getPropertyValue("--review-height")).toBe("548px");
  fireEvent.click(within(row).getByRole("button",{name:"Collapse details"}));
  expect(list.style.getPropertyValue("--review-height")).toBe("");
  fireEvent.click(within(row).getByRole("button",{name:"Expand details"}));
  expect(list.style.getPropertyValue("--review-height")).toBe("548px");
  bounds.mockRestore();
});

it.each(["directly","after returning from progress"])("restores the original opener when closing the avatar editor %s",async path=>{
  const {opener,show}=openAvatarEditor();
  if (path==="after returning from progress") {
    show("preparing");
    await settleFocus();
    show("edit");
  }
  expect(screen.getByRole("heading",{name:"Edit avatar"})).toHaveFocus();
  show();
  await settleFocus();
  expect(opener).toHaveFocus();
  expect(trigger()).toHaveAttribute("aria-expanded","false");
});

it("opens once before upload and never registers an unbroadcast signed receipt",()=>{
  const flow=(stage:SigningStage, signed=false)=>view(<SigningProgress title="Submit quest" stage={stage}
    txHash={signed?hash:undefined} paused={signed&&stage==="submitting"}/>);
  const r=render(flow("preparing"));
  expect(dialog()).toHaveTextContent("Prepare transaction");
  fireEvent.click(trigger());
  r.rerender(flow("wallet"));
  r.rerender(flow("submitting",true));
  expect(register).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).toBeNull();
  r.rerender(flow("confirming",true));
  expect(register).toHaveBeenCalledWith(hash,expect.objectContaining({label:"Submit quest"}));
  setLedger([record(1,"confirming")]);
  r.rerender(flow("confirmed",true));
  expect(register).toHaveBeenCalledTimes(1);
  fireEvent.click(trigger());
  expect(within(dialog()).getAllByRole("region")).toHaveLength(1);
  expect(dialog()).toHaveTextContent("Transaction confirmed.");
  r.rerender(view());
  click("Transaction 1");
  expect(screen.getByRole("link",{name:/View in Explorer/})).toHaveAttribute("href",expect.stringContaining(hash));
  click("Check confirmation");
  expect(refresh).toHaveBeenCalledTimes(1);
});

it("keeps the submitted proposal distinct from older and revised entries and links the full hash",()=>{
  const now=Date.UTC(2026,11,24,3,51);
  const clock=jest.spyOn(Date,"now").mockReturnValue(now);
  try {
    setLedger(["Submit tip proposal","Resubmit proposal","Reject proposal","Community tip proposal"].map((label,i)=>({
      ...record(i+1),createdAt:now-(i+1)*86_400_000,metadata:{label},
    })));
    render(view());
    fireEvent.click(trigger());
    const creation=screen.getByRole("button",{name:"Create proposal Yesterday Confirmed"});
    fireEvent.click(creation);
    expect(screen.getByRole("button",{name:"Copy transaction hash"})).toHaveTextContent("0xbbbbbb…bbbbbb");
    expect(screen.getByRole("button",{name:"Copy transaction hash"})).toHaveAttribute("title",hash);
    expect(screen.getByRole("link",{name:"View in Explorer"})).toHaveAttribute("href","https://pudge.explorer.nervos.org/transaction/"+hash);
    expect(dialog()).toHaveTextContent("Dec 23, 03:51 UTC");
    for (const title of ["Resubmit proposal","Reject proposal","Community tip proposal"]) expect(screen.getByText(title)).toBeVisible();
    fireEvent.click(creation);
    expect(screen.queryByRole("link",{name:"View in Explorer"})).toBeNull();
    expect(register).not.toHaveBeenCalled();
  } finally {clock.mockRestore();}
});

it("keeps a recovered authorization actionable, with one panel across distinct signature steps",()=>{
  const flow=(stage:SigningStage)=>view(<SigningProgress flowId="proposal-12" key={stage} title="Submit tip proposal" stage={stage}
    paused={stage==="submitting"} txHash={stage==="submitting"?hash:undefined}>
    <button>Review saved signature</button>
  </SigningProgress>);
  const r=render(flow("wallet"));
  click("Cancel");
  expect(dialog()).toHaveTextContent("Reject the signature request in your wallet");
  fireEvent.click(trigger());
  r.rerender(flow("submitting"));
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(trigger());
  expect(screen.getByText("Review saved signature")).toBeVisible();
  expect(register).not.toHaveBeenCalled();
});

it.each(["open", "trigger", "escape", "outside", "collapse"] as const)(
  "restores proposal progress after transaction review only if left expanded (%s)", dismissal => {
    const flowId="edit-1", title="Resubmit proposal";
    const wrap=(child:React.ReactNode)=>(
      <RevampThemeProvider>
        <TransactionMonitor lockHash={actor}/>
        <main>{child}</main>
      </RevampThemeProvider>
    );
    const proposal=(step:0|1|"preparing"|2|3)=>wrap(
      <ProposalProgress title={title} flowId={flowId} step={step} onCancel={()=>{}} txHash={step===3?hash:undefined}/>
    );
    const r=render(proposal(0));
    r.rerender(proposal(1));
    expect(dialog()).toHaveTextContent("Storing and checking the description");
    if (dismissal==="trigger") fireEvent.click(trigger());
    if (dismissal==="escape") fireEvent.keyDown(document,{key:"Escape"});
    if (dismissal==="outside") fireEvent.pointerDown(screen.getByRole("main"));
    if (dismissal==="collapse") fireEvent.click(screen.getByRole("button",{name:"Collapse details"}));
    r.rerender(wrap(<CommunityModal title="Review proposal transaction" onClose={()=>{}}>
      <button>Continue to wallet</button>
    </CommunityModal>));
    const proceed=screen.getByRole("button",{name:"Continue to wallet"});
    fireEvent.focusIn(proceed);
    fireEvent.pointerDown(proceed);
    fireEvent.click(proceed);
    r.rerender(proposal("preparing"));
    r.rerender(proposal(2));
    if (dismissal==="open") {
      expect(dialog()).toHaveTextContent("Confirm the transaction in your wallet");
      expect(within(dialog()).getAllByRole("region")).toHaveLength(1);
      expect(screen.getByRole("button",{name:"Collapse details"})).toBeVisible();
    } else {
      expect(trigger()).toHaveAttribute("aria-expanded","false");
    }
    r.rerender(proposal(3));
    expect(register).not.toHaveBeenCalled();
    r.rerender(wrap(<SigningProgress title={title} stage="confirming" flowId={flowId} txHash={hash}/>));
    expect(register).toHaveBeenCalledTimes(1);
    expect(trigger()).toHaveAttribute("aria-expanded",String(dismissal==="open"));
  }
);

it("drops a declined proposal signature without adding it to the two existing receipts",()=>{
  setLedger([record(1),record(2)]);
  const proposal=(step:0|1|2)=>view(
    <ProposalProgress title="Submit tip proposal" flowId="new-proposal" step={step} onCancel={()=>{}}/>
  );
  const flow=render(proposal(0));
  flow.rerender(proposal(1));
  flow.rerender(view());
  flow.rerender(proposal(2));
  expect(dialog()).toHaveTextContent("Confirm the transaction in your wallet");
  click("Cancel");
  expect(dialog()).toHaveTextContent("Reject the signature request in your wallet to cancel.");
  // The wallet declined before a receipt existed. The form returns to review.
  flow.rerender(view());
  expect(register).not.toHaveBeenCalled();
  expect(trigger()).not.toHaveAttribute("aria-describedby");
  if (trigger().getAttribute("aria-expanded")==="false") fireEvent.click(trigger());
  expect(within(dialog()).getAllByRole("region")).toHaveLength(2);
  expect(within(dialog()).getAllByText("Confirmed")).toHaveLength(2);
  expect(dialog()).not.toHaveTextContent("Submit tip proposal");
  fireEvent.click(screen.getByRole("button",{name:/^In progress/}));
  expect(dialog()).toHaveTextContent("No transactions in progress");
});

it("keeps the eleventh receipt in the ledger only, without retrying rejected transactions",()=>{
  const records=[...Array.from({length:10},(_,i)=>record(i+1,i===0?"rejected":"finalized")),record(11,"rpc_seen")];
  setLedger(records);
  render(view());
  expect(trigger()).not.toHaveTextContent("1");
  expect(trigger()).not.toHaveAttribute("aria-describedby");
  fireEvent.click(trigger());
  expect(within(dialog()).getAllByRole("region")).toHaveLength(10);
  click("Transaction 1");
  expect(dialog()).toHaveTextContent("Transaction rejected");
  expect(screen.queryByText("Retry")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:/^In progress/}));
  expect(dialog()).not.toHaveTextContent("Transaction 11");
  expect(dialog()).toHaveTextContent("No transactions in progress");
  expect(within(dialog()).queryAllByRole("region")).toHaveLength(0);
  expect(records).toHaveLength(11);
  expect(register).not.toHaveBeenCalled();
});

it("keeps recovery for older receipts on their original page without changing the last ten",()=>{
  const recent=Array.from({length:10},(_,i)=>record(i+1));
  const older=record(11,"rpc_seen");
  const check=jest.fn();
  const flow=<SigningProgress title="Old receipt" stage="confirming" txHash={older.txHash}>
    <button onClick={check}>Check older receipt</button></SigningProgress>;
  setLedger([...recent,older]);
  const r=render(view(flow));
  const page=within(screen.getByRole("main"));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(page.getByRole("region",{name:"Old receipt progress"})).toHaveAttribute("data-inline");
  expect(check).not.toHaveBeenCalled();
  fireEvent.click(page.getByRole("button",{name:"Check older receipt"}));
  expect(check).toHaveBeenCalledTimes(1);
  fireEvent.click(trigger());
  expect(within(dialog()).getAllByRole("region")).toHaveLength(10);
  expect(dialog()).not.toHaveTextContent("Old receipt");
  expect(trigger()).not.toHaveAttribute("aria-describedby");
  // The ledger removes older entries after confirmation. A mounted page may
  // still need to independently verify the receipt before it can continue.
  setLedger(recent);
  r.rerender(view(flow));
  expect(page.getByText("Check older receipt")).toBeVisible();
  expect(dialog()).not.toHaveTextContent("Old receipt");
  r.rerender(view());
  r.rerender(view(flow));
  expect(page.getByText("Check older receipt")).toBeVisible();
  expect(dialog()).not.toHaveTextContent("Old receipt");
  expect(register).not.toHaveBeenCalled();
  setLedger([],"other");
  r.rerender(view(flow,"other"));
  expect(screen.queryByText("Check older receipt")).toBeNull();
});

it("returns a new receipt from the same flow to Transactions after an inline recovery",()=>{
  const older=record(11,"rpc_seen");
  const flow=(txHash:string)=>view(<SigningProgress title="Claim reward" stage="confirming" txHash={txHash}>
    <button>Review receipt</button></SigningProgress>);
  setLedger([...Array.from({length:10},(_,i)=>record(i+1)),older]);
  const r=render(flow(older.txHash));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(register).not.toHaveBeenCalled();
  const next=record(12).txHash;
  r.rerender(flow(next));
  expect(screen.getByRole("main")).toBeEmptyDOMElement();
  expect(within(dialog()).getByText("Review receipt")).toBeVisible();
  expect(register).toHaveBeenCalledTimes(1);
  expect(register).toHaveBeenCalledWith(next,expect.objectContaining({label:"Claim reward"}));
});

it("finishes the on-chain count while retaining the flow's own verification and recovery",()=>{
  const check=jest.fn();
  const flow=<SigningProgress title="Send direct tip" stage="confirming" txHash={hash}
    detail="Awaiting six confirmations."><button onClick={check}>Check confirmation</button></SigningProgress>;
  setLedger([record(1,"confirming")]);
  const r=render(view(flow));
  expect(trigger()).toHaveTextContent("1");
  expect(trigger()).toHaveAccessibleDescription("1 transaction in progress");
  expect(dialog()).toHaveTextContent("Awaiting six confirmations.");
  setLedger([record(1,"finalized")]);
  r.rerender(view(flow));
  expect(trigger()).not.toHaveTextContent("1");
  expect(trigger()).not.toHaveAttribute("aria-describedby");
  expect(dialog()).toHaveTextContent("Confirmed on CKB. Check the result on the original page.");
  expect(dialog()).not.toHaveTextContent("Awaiting six confirmations.");
  expect(screen.queryByRole("progressbar")).toBeNull();
  expect(check).not.toHaveBeenCalled();
  click("Check confirmation");
  expect(check).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button",{name:/^In progress/}));
  expect(dialog()).toHaveTextContent("No transactions in progress");
});

it("does not mark a second authorization as submitted just because the hash is known",()=>{
  setLedger([record(1,"finalized")]);
  render(view(<SigningProgress title="Link Telegram" stage="submitting" txHash={hash} paused
    detail="Waiting for QA verification."><button>Continue verification</button></SigningProgress>));
  expect(trigger()).toHaveTextContent("1");
  expect(dialog()).toHaveTextContent("Waiting for QA verification.");
  expect(dialog()).not.toHaveTextContent(/Confirmed|Submitted|Explorer/);
  expect(screen.getByText("Continue verification")).toBeVisible();
  expect(register).not.toHaveBeenCalled();
});

it("prioritizes network rejection over the mounted page's stale progress",()=>{
  setLedger([record(1,"rejected")]);
  render(view(<SigningProgress title="Claim reward" stage="confirming" txHash={hash}>
    <button>Review receipt</button></SigningProgress>));
  expect(trigger()).not.toHaveTextContent("1");
  expect(dialog()).toHaveTextContent("Transaction rejected by the network.");
  expect(dialog()).not.toHaveTextContent(/Waiting for CKB confirmation|Transaction confirmed/);
  expect(screen.getByText("Review receipt")).toBeVisible();
});

it("only retries an upload after a user click, retaining other actions independently",()=>{
  const retry=jest.fn();
  render(view(<><ProgressDock title="Campaign launch" label="Publish" controlsLabel="publish" count={0} status="Upload failed"
    steps={["Upload","Sign","Submit","Confirm"]} error="Could not upload." onRetry={retry} minimized={false} onMinimize={()=>{}}/>
    <SigningProgress title="Send personal tip" stage="wallet"/></>));
  fireEvent.click(screen.getByText(/Campaign upload failed/));
  expect(screen.getByRole("alert")).toHaveTextContent("Could not upload.");
  expect(retry).not.toHaveBeenCalled();
  click("Retry");
  expect(retry).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button",{name:/^In progress/}));
  expect(dialog()).not.toHaveTextContent("Campaign launch");
  click("Send personal tip");
  expect(within(dialog()).getByRole("progressbar")).toHaveAttribute("aria-valuemax","3");
});

it("hides stale callbacks and history when the owner changes and reports storage errors",()=>{
  const flow=<SigningProgress title="Sensitive" stage="wallet"/>;
  const r=render(view(flow));
  expect(dialog()).toHaveTextContent("Sensitive");
  setLedger([record(1)],"other",true);
  r.rerender(view(flow,"other"));
  expect(screen.queryByText("Sensitive")).toBeNull();
  fireEvent.click(trigger());
  expect(dialog()).not.toHaveTextContent("Sensitive");
  expect(dialog()).toHaveTextContent("Browser storage is unavailable");
  expect(register).not.toHaveBeenCalled();
});
