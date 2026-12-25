import React from "react";
import {act, fireEvent, render, screen, waitFor} from "@testing-library/react";
import {RevampThemeProvider} from "../theme";
import {LeaderboardClaimModal} from "../leaderboard-claim";
import {LeaderboardPoolClaims} from "../leaderboard-pool-claims";
import {leaderboardClaimReceiptKey} from "@/lib/revamp/leaderboard-claim-key";
import {ccc} from "@ckb-ccc/connector-react";
import {adminUsersFixture, userHash} from "@/lib/revamp/__tests__/admin-users-fixtures";
import type {AdminRewardPeriod} from "@/lib/revamp/admin-rewards-model";
import {
  confirmLeaderboardClaim, prepareLeaderboardClaim, readLeaderboardClaimReceipt,
  signAndSubmitLeaderboardClaim, submitLeaderboardClaim,
  type LeaderboardClaimReceipt, type PreparedLeaderboardClaim,
} from "@/lib/revamp/leaderboard-claims";

let mockSigner:unknown;
const mockRegister = jest.fn();
jest.mock("@/lib/providers/pending-transaction-provider",()=>({usePendingTransactions:()=>({register:mockRegister})}));
const cell={outPoint:ccc.OutPoint.from({txHash:userHash("1"),index:0})};
beforeEach(() => jest.resetAllMocks());
jest.mock("@ckb-ccc/connector-react",()=>({ccc:{...jest.requireActual("@ckb-ccc/core"),useSigner:()=>mockSigner}}));
jest.mock("../contributor-popover",()=>({ContributorPopover:()=>null}));
jest.mock("@/lib/revamp/leaderboard-claims",()=>({
  prepareLeaderboardClaim:jest.fn(),readLeaderboardClaimReceipt:jest.fn(),confirmLeaderboardClaim:jest.fn(),
  signAndSubmitLeaderboardClaim:jest.fn(),submitLeaderboardClaim:jest.fn(),
}));

test("confirmed Points replace the submitted and waiting notices without signing again",async()=>{
  const {scope,targetAddress}=adminUsersFixture();
  mockSigner={getRecommendedAddressObj:async()=>targetAddress};
  const period={id:"dec-15",name:"QA Points",asset:{decimals:0,symbol:"Points",kind:"points"}} as AdminRewardPeriod;
  const receipt={transactionHash:userHash("b"),phase:"broadcast-attempted"} as LeaderboardClaimReceipt;
  jest.mocked(readLeaderboardClaimReceipt).mockReturnValue(null);
  const allocation = {cell,recipient:targetAddress.script,payout:{amount:8n,storageCkbShannons:26900000000n}} as PreparedLeaderboardClaim["claim"];
  jest.mocked(prepareLeaderboardClaim).mockResolvedValue({transaction:ccc.Transaction.from({}),fee:1504n,claim:allocation,actor:targetAddress.script.hash(),periodId:period.id} as PreparedLeaderboardClaim);
  jest.mocked(signAndSubmitLeaderboardClaim).mockResolvedValue(receipt);
  jest.mocked(confirmLeaderboardClaim).mockImplementationOnce(async (_scope, _receipt, report) => { report?.("confirming"); return false; }).mockResolvedValueOnce(true);
  const onConfirmed=jest.fn(),onClose=jest.fn();
  render(<RevampThemeProvider><LeaderboardClaimModal scope={scope} period={period} allocation={allocation} address={targetAddress.toString()} onClose={onClose} onConfirmed={onConfirmed}/></RevampThemeProvider>);
  await waitFor(()=>expect(readLeaderboardClaimReceipt).toHaveBeenCalled());
  async function click(name:string){
    const button=await screen.findByRole("button",{name});
    await act(async()=>{fireEvent.click(button);});
  }
  await click("Review reward claim");
  expect(mockRegister).not.toHaveBeenCalled();
  await click("Continue to wallet");
  expect(mockRegister).toHaveBeenCalledWith(receipt.transactionHash,{label:"Claim reward"});
  expect(await screen.findByText(/Submitted. Check confirmation/)).toBeInTheDocument();
  await click("Check confirmation");
  expect(await screen.findByText(/Awaiting six/)).toBeInTheDocument();
  expect(onConfirmed).not.toHaveBeenCalled();
  await click("Check confirmation");
  expect(await screen.findByRole("heading",{name:"Reward claimed"})).toBeInTheDocument();
  expect(screen.getByText("8 Points")).toBeInTheDocument();
  expect(screen.queryByText(/Awaiting six|Check confirmation to continue/)).toBeNull();
  expect(screen.queryByRole("button",{name:"Check confirmation"})).toBeNull();
  expect(screen.getByRole("link",{name:/Transaction/})).toHaveAttribute("href",expect.stringContaining(receipt.transactionHash));
  expect(onConfirmed).toHaveBeenCalledTimes(1);
  expect(onConfirmed).toHaveBeenCalledWith("points");
  expect(signAndSubmitLeaderboardClaim).toHaveBeenCalledTimes(1);
  expect(submitLeaderboardClaim).not.toHaveBeenCalled();
  await click("Done");
  expect(onClose).toHaveBeenCalledTimes(1);
});

function nativeClaim() {
  const {scope, targetAddress, targetLock} = adminUsersFixture();
  const period = {id:"dual", name:"Dual allocation", asset:{decimals:8, symbol:"CKB", kind:"ckb"}} as AdminRewardPeriod;
  const allocation = {
    recipient:targetLock, claimed:false,cell,
    payout:{amount:40000000n, storageCkbShannons:18760000000n},
  } as PreparedLeaderboardClaim["claim"];
  const prepared = {transaction:ccc.Transaction.from({}),actor:targetLock.hash(), periodId:period.id, fee:1228n, claim:allocation} as PreparedLeaderboardClaim;
  const receipt = {
    actor:targetLock.hash(), periodId:period.id, protocolHash:scope.protocolHash,
    pool:{txHash:userHash("1"),index:"0x0"},
    phase:"broadcast-attempted", transactionHash:userHash("b"),
  } as LeaderboardClaimReceipt;
  mockSigner = {getRecommendedAddressObj:async()=>targetAddress};
  jest.mocked(readLeaderboardClaimReceipt).mockReturnValue(null);
  jest.mocked(prepareLeaderboardClaim).mockResolvedValue(prepared);
  const props = {scope, period, allocation, address:targetAddress.toString(), onClose:jest.fn(), onConfirmed:jest.fn()};
  const mount = () => render(<RevampThemeProvider><LeaderboardClaimModal {...props}/></RevampThemeProvider>);
  return {mount, props, receipt, prepared};
}
const button = (name:string) => screen.getByRole("button", {name});

test("the reviewed ID is available before signing and yields to the saved receipt", async () => {
  const {mount,prepared,receipt} = nativeClaim();
  jest.mocked(signAndSubmitLeaderboardClaim).mockResolvedValue({...receipt,transactionHash:prepared.transaction.hash()});
  mount();
  expect(screen.queryByText("Transaction ID")).toBeNull();
  fireEvent.click(button("Review reward claim"));
  fireEvent.click(await screen.findByText("Transaction ID"));
  expect(screen.getByText(prepared.transaction.hash())).toBeVisible();
  expect(signAndSubmitLeaderboardClaim).not.toHaveBeenCalled();
  fireEvent.click(button("Continue to wallet"));
  expect(await screen.findByRole("link",{name:/Transaction/})).toHaveAttribute("href",expect.stringContaining(prepared.transaction.hash()));
  expect(screen.queryByText("Transaction ID")).toBeNull();
});

test("after a lost wallet reply, review the original ID without treating it as a signed transaction",async()=>{
  const {mount,prepared}=nativeClaim();
  jest.mocked(signAndSubmitLeaderboardClaim).mockRejectedValueOnce(new Error("Wallet disconnected"));
  mount();
  fireEvent.click(button("Review reward claim"));
  fireEvent.click(await screen.findByRole("button",{name:"Continue to wallet"}));
  expect(await screen.findByRole("alert")).toHaveTextContent("Wallet disconnected");
  expect(screen.queryByText("Continue to wallet")).toBeNull();
  jest.mocked(prepareLeaderboardClaim).mockResolvedValueOnce({...prepared,interruptedHash:userHash("d")});
  fireEvent.click(button("Review reward claim"));
  fireEvent.click(await screen.findByText("Previous transaction ID"));
  expect(screen.getByText(userHash("d"))).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent("No signed receipt");
  expect(screen.queryByText("Submit saved signature")).toBeNull();
  expect(screen.queryByText("Check confirmation")).toBeNull();
  expect(signAndSubmitLeaderboardClaim).toHaveBeenCalledTimes(1);
  expect(submitLeaderboardClaim).not.toHaveBeenCalled();
});

test("a timeout after signature preserves only the original transaction and reopening restores the correct allocation", async () => {
  const {mount,props,receipt} = nativeClaim();
  let rejectSubmission!:(reason:Error)=>void;
  let notify!: (phase: "wallet" | "submit") => void;
  jest.mocked(signAndSubmitLeaderboardClaim).mockImplementation((_scope,_signer,_prepared,onPhase)=>
    new Promise((_,reject)=>{notify=onPhase!; rejectSubmission=reject;}));
  const view = mount();
  fireEvent.click(button("Review reward claim"));
  const proceed = await screen.findByRole("button",{name:"Continue to wallet"});
  expect(screen.getByText("0.4 tCKB")).toBeInTheDocument();
  expect(screen.getByText(/Storage subsidy 187.6 tCKB/)).toBeInTheDocument();
  expect(screen.getByText(/Total to wallet 188 tCKB/)).toBeInTheDocument();
  expect(screen.getByText(/Network fee 0.00001228 tCKB/)).toBeInTheDocument();
  act(()=>{proceed.click();proceed.click();});
  expect(signAndSubmitLeaderboardClaim).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("status")).toHaveTextContent("Rechecking");
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow","0");
  act(()=>notify("wallet"));
  expect(screen.getByRole("status")).toHaveTextContent(/in your wallet/);
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow","1");
  expect(screen.queryByRole("dialog")).toBeNull();
  act(()=>notify("submit"));
  expect(screen.getByRole("status")).toHaveTextContent("Signature saved");
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow","2");
  expect(screen.getByRole("status")).not.toHaveTextContent(/in your wallet/);
  jest.mocked(readLeaderboardClaimReceipt).mockReturnValue(receipt);
  await act(async()=>rejectSubmission(new Error("Timed out.")));
  expect(screen.getByRole("alert")).toHaveTextContent("Timed out.");
  expect(screen.getByRole("status")).toHaveTextContent(/No further signature/);
  expect(screen.queryByRole("button",{name:/wallet|Submit/})).toBeNull();
  view.unmount();
  mount();
  expect(readLeaderboardClaimReceipt).toHaveBeenLastCalledWith(props.scope,props.period.id,props.allocation.recipient.hash());
  expect(screen.getByText("0.4 tCKB")).toBeInTheDocument();
  expect(screen.getByRole("link",{name:/Transaction/})).toHaveAttribute("href",expect.stringContaining(receipt.transactionHash));
  expect(screen.queryByRole("button",{name:/wallet|Submit|Review/})).toBeNull();
  jest.mocked(confirmLeaderboardClaim).mockRejectedValueOnce(new Error("Check timed out.")).mockResolvedValueOnce(true);
  await act(async()=>{fireEvent.click(button("Check confirmation"));});
  expect(screen.getByRole("alert")).toHaveTextContent("Check timed out.");
  await act(async()=>{fireEvent.click(button("Check confirmation"));});
  expect(confirmLeaderboardClaim).toHaveBeenCalledTimes(2);
  expect(confirmLeaderboardClaim).toHaveBeenLastCalledWith(props.scope,receipt,expect.any(Function));
  expect(props.onConfirmed).toHaveBeenCalledTimes(1);
  expect(prepareLeaderboardClaim).toHaveBeenCalledTimes(1);
  expect(signAndSubmitLeaderboardClaim).toHaveBeenCalledTimes(1);
  expect(submitLeaderboardClaim).not.toHaveBeenCalled();
});

test("an unreadable receipt blocks new claims and a retry recovers an existing signed claim without signing again", async () => {
  const {mount,props,receipt} = nativeClaim();
  const signed = {...receipt,phase:"signed" as const};
  jest.mocked(readLeaderboardClaimReceipt).mockImplementationOnce(()=>{throw Error("Storage unavailable");}).mockReturnValue(signed);
  jest.mocked(submitLeaderboardClaim).mockResolvedValue(signed);
  mount();
  expect(screen.getByRole("alert")).toHaveTextContent("could not be verified");
  expect(screen.queryByRole("button",{name:/Review|wallet|Submit/})).toBeNull();
  fireEvent.click(button("Retry saved claim"));
  expect(submitLeaderboardClaim).not.toHaveBeenCalled();
  expect(screen.queryByText("Submit saved signature")).toBeNull();
  jest.mocked(confirmLeaderboardClaim).mockImplementationOnce(async (_scope, _receipt, report) => { report?.("not-found"); return false; });
  await act(async()=>{fireEvent.click(button("Check confirmation"));});
  await act(async()=>{fireEvent.click(button("Submit saved signature"));});
  expect(submitLeaderboardClaim).toHaveBeenCalledTimes(1);
  expect(submitLeaderboardClaim).toHaveBeenCalledWith(props.scope,mockSigner,signed,expect.any(Function));
  expect(button("Check confirmation")).toBeEnabled();
  expect(screen.queryByRole("button",{name:/Submit/})).toBeNull();
  expect(signAndSubmitLeaderboardClaim).not.toHaveBeenCalled();
});

describe.each([["QAUDT", "udt"], ["Points", "points"]] as const)("%s receipt recovery", (symbol, kind) => {
  function recover(phase: LeaderboardClaimReceipt["phase"] = "signed") {
    const {props, receipt, mount} = nativeClaim();
    Object.assign(props.period.asset, {kind, symbol, decimals: 0, id: userHash("7")});
    jest.mocked(readLeaderboardClaimReceipt).mockReturnValue({...receipt, phase});
    mount();
    return props;
  }
  const check = () => act(async () => { fireEvent.click(button("Check confirmation")); });

  test.each(["pending", "confirming", "rejected", "unknown"] as const)("a %s original cannot be submitted again", async status => {
    const props = recover();
    expect(screen.queryByText("Submit saved signature")).toBeNull();
    jest.mocked(confirmLeaderboardClaim).mockImplementationOnce(async (_scope, _receipt, report) => {
      report?.(status);
      if (status === "rejected") throw Error("The node rejected this claim.");
      return false;
    });
    await check();
    if (status === "rejected") expect(screen.getByRole("alert")).toHaveTextContent("rejected");
    else expect(screen.getByRole("status")).toHaveTextContent({
      pending: /waiting for a block/i, confirming: /Awaiting six/, unknown: /cannot verify/,
    }[status]);
    if (status !== "confirming") expect(screen.queryByText(/Awaiting six/)).toBeNull();
    expect(button("Check confirmation")).toBeEnabled();
    expect(screen.queryByRole("button", {name: /Submit|Review|wallet|Done/})).toBeNull();
    expect(props.onConfirmed).not.toHaveBeenCalled();
    expect(submitLeaderboardClaim).not.toHaveBeenCalled();
    expect(signAndSubmitLeaderboardClaim).not.toHaveBeenCalled();
  });

  test.each(["signed", "broadcast-attempted"] as const)("a node miss with a %s receipt never implies inclusion", async phase => {
    recover(phase);
    jest.mocked(confirmLeaderboardClaim).mockImplementationOnce(async (_scope, _receipt, report) => {
      report?.("not-found");
      return false;
    });
    await check();
    expect(screen.getByRole("status")).toHaveTextContent(/not found/i);
    expect(screen.queryByText(/Awaiting six/)).toBeNull();
    expect(screen.queryByText("Submit saved signature") !== null).toBe(phase === "signed");
    expect(submitLeaderboardClaim).not.toHaveBeenCalled();
    expect(signAndSubmitLeaderboardClaim).not.toHaveBeenCalled();
  });

  test("another tab clearing the checked receipt immediately retires the submit button", async () => {
    const {scope, allocation, period} = recover();
    jest.mocked(confirmLeaderboardClaim).mockImplementationOnce(async (_scope, _receipt, report) => {
      report?.("not-found");
      return false;
    });
    await check();
    const key = leaderboardClaimReceiptKey(scope, period.id, allocation.recipient.hash());
    fireEvent(window, new StorageEvent("storage", {key: key + "-other"}));
    expect(button("Submit saved signature")).toBeEnabled();
    jest.mocked(readLeaderboardClaimReceipt).mockReturnValue(null);
    fireEvent(window, new StorageEvent("storage", {key}));
    expect(screen.getByRole("alert")).toHaveTextContent(/refresh/i);
    expect(screen.queryByRole("button", {name: /Submit|Check confirmation|Review|wallet|Done/})).toBeNull();
    expect(submitLeaderboardClaim).not.toHaveBeenCalled();
  });

  test("a receipt cleared in another tab cannot be resurrected on failure", async () => {
    const props = recover();
    jest.mocked(confirmLeaderboardClaim).mockImplementationOnce(async () => {
      jest.mocked(readLeaderboardClaimReceipt).mockReturnValue(null);
      throw Error("Claim changed");
    });
    await check();
    expect(screen.getByRole("alert")).toHaveTextContent(/refresh/i);
    expect(screen.queryByRole("button", {name: /Submit|Check confirmation|Review|wallet|Done/})).toBeNull();
    expect(screen.queryByRole("link", {name: /Transaction/})).toBeNull();
    expect(props.onConfirmed).not.toHaveBeenCalled();
  });
});

test("a spent allocation only permits checking the saved receipt even with a signed marker", async () => {
  const {mount,props,receipt} = nativeClaim();
  props.allocation.claimed=true;
  const signed={...receipt,phase:"signed" as const};
  jest.mocked(readLeaderboardClaimReceipt).mockReturnValue(signed);
  jest.mocked(confirmLeaderboardClaim).mockImplementationOnce(async (_scope, _receipt, report) => { report?.("confirming"); return false; }).mockResolvedValueOnce(true);
  mount();
  expect(screen.queryByRole("button",{name:/Submit|Review|wallet/})).toBeNull();
  fireEvent.click(button("Check confirmation"));
  expect(await screen.findByText(/Awaiting six/)).toBeVisible();
  expect(props.onConfirmed).not.toHaveBeenCalled();
  fireEvent.click(button("Check confirmation"));
  expect(await screen.findByRole("heading",{name:"Reward claimed"})).toBeVisible();
  expect(confirmLeaderboardClaim).toHaveBeenLastCalledWith(props.scope,signed,expect.any(Function));
  expect(prepareLeaderboardClaim).not.toHaveBeenCalled();
  expect(submitLeaderboardClaim).not.toHaveBeenCalled();
  expect(signAndSubmitLeaderboardClaim).not.toHaveBeenCalled();
});

test("a saved receipt for another allocation cannot confirm a spent reward",()=>{
  const {mount,props,receipt}=nativeClaim();
  props.allocation.claimed=true;
  jest.mocked(readLeaderboardClaimReceipt).mockReturnValue({...receipt,pool:{...receipt.pool,index:"0x1"}});
  mount();
  expect(screen.getByRole("alert")).toHaveTextContent("could not be verified");
  expect(screen.queryByRole("button",{name:/Check confirmation|Submit|Review|wallet/})).toBeNull();
  expect(confirmLeaderboardClaim).not.toHaveBeenCalled();
});

test.each(["recipient","period","amount","storage"])("changed %s invalidates the review before a wallet action", async kind => {
  const {mount,prepared} = nativeClaim();
  const mismatch = {...prepared, claim:{...prepared.claim,payout:{...prepared.claim.payout}}};
  if(kind==="recipient")mismatch.actor=userHash("c");
  if(kind==="period")mismatch.periodId="other";
  if(kind==="amount")mismatch.claim.payout.amount=25000000n;
  if(kind==="storage")mismatch.claim.payout.storageCkbShannons=18775000000n;
  jest.mocked(prepareLeaderboardClaim).mockResolvedValue(mismatch);
  mount();
  fireEvent.click(button("Review reward claim"));
  expect(await screen.findByRole("alert")).toHaveTextContent(/wallet or reward changed/);
  expect(screen.queryByRole("button",{name:"Continue to wallet"})).toBeNull();
  expect(signAndSubmitLeaderboardClaim).not.toHaveBeenCalled();
});

test("late confirmation after the recipient dialog unmounts does not refresh a different recipient", async () => {
  const {mount,props,receipt} = nativeClaim();
  jest.mocked(readLeaderboardClaimReceipt).mockReturnValue(receipt);
  let finish!:(value:boolean)=>void;
  jest.mocked(confirmLeaderboardClaim).mockReturnValue(new Promise(resolve=>{finish=resolve;}));
  const view = mount();
  fireEvent.click(button("Check confirmation"));
  view.unmount();
  await act(async()=>finish(true));
  expect(props.onConfirmed).not.toHaveBeenCalled();
});

test("declining the wallet restores the reviewed amount for a manual retry only", async () => {
  const {mount} = nativeClaim();
  jest.mocked(signAndSubmitLeaderboardClaim).mockImplementation(async (_scope,_signer,_review,onPhase) => {
    onPhase?.("wallet");
    throw Error("Wallet declined this request.");
  });
  mount();
  fireEvent.click(button("Review reward claim"));
  fireEvent.click(await screen.findByRole("button",{name:"Continue to wallet"}));
  expect(await screen.findByRole("alert")).toHaveTextContent("Wallet declined");
  expect(button("Continue to wallet")).toBeEnabled();
  expect(screen.getByText("0.4 tCKB")).toBeInTheDocument();
  expect(screen.queryByRole("button",{name:/Check confirmation|Submit saved/})).toBeNull();
  expect(screen.queryByRole("status")).toBeNull();
  expect(signAndSubmitLeaderboardClaim).toHaveBeenCalledTimes(1);
  expect(submitLeaderboardClaim).not.toHaveBeenCalled();
});

function pools(recoverSpent=false) {
  const {scope,targetAddress}=adminUsersFixture();
  mockSigner={getRecommendedAddressObj:async()=>targetAddress};
  const allocations=["Points","CKB","QAUDT"].map((symbol,index)=>({
    saved:recoverSpent && index===2,
    period:{id:"period-"+index,name:"QA mixed rewards",asset:{
      id:index===1?"ckb":userHash(String(index+2)),decimals:index===1?8:0,symbol,kind:["points","ckb","udt"][index],
    }} as AdminRewardPeriod,
    allocation:{
      cell:{outPoint:ccc.OutPoint.from({txHash:userHash("1"),index})},recipient:targetAddress.script,
      payout:{amount:index===1?40000000n:20n,storageCkbShannons:26900000000n},claimed:index===0 || (recoverSpent && index===2),
    } as PreparedLeaderboardClaim["claim"],
  }));
  const props={scope,allocations,address:targetAddress.toString(),onClose:jest.fn(),onConfirmed:jest.fn(),publishing:false};
  jest.mocked(readLeaderboardClaimReceipt).mockReturnValue(null);
  render(<RevampThemeProvider><LeaderboardPoolClaims {...props}/></RevampThemeProvider>);
  return props;
}

test("single-pool review checks the exact allocation outpoint even if the amount and wallet are unchanged",async()=>{
  const {allocations}=pools();
  fireEvent.click(screen.getByRole("button",{name:"Claim QAUDT"}));
  expect(screen.queryByText(/^Reward \d+ of/)).toBeNull();
  const {period,allocation}=allocations[2];
  const claim={...allocation,cell:allocations[1].allocation.cell};
  jest.mocked(prepareLeaderboardClaim).mockResolvedValue({transaction:ccc.Transaction.from({}),fee:1100n,claim,actor:allocation.recipient.hash(),periodId:period.id} as PreparedLeaderboardClaim);
  fireEvent.click(screen.getByRole("button",{name:"Review reward claim"}));
  expect(await screen.findByRole("alert")).toHaveTextContent("wallet or reward changed");
  expect(screen.queryByText("Continue to wallet")).toBeNull();
  expect(signAndSubmitLeaderboardClaim).not.toHaveBeenCalled();
});

test("Claim all skips the claimed asset, recovers each receipt, and waits for explicit next review",async()=>{
  const {allocations,onConfirmed,onClose}=pools();
  expect(screen.getByText("Claimed")).toBeVisible();
  expect(screen.queryByRole("button",{name:"Claim Points"})).toBeNull();
  const receipt={transactionHash:userHash("c"),phase:"broadcast-attempted",pool:{txHash:userHash("1"),index:"0x1"}} as LeaderboardClaimReceipt;
  jest.mocked(readLeaderboardClaimReceipt).mockImplementation((_,id)=>id===allocations[1].period.id?receipt:null);
  jest.mocked(confirmLeaderboardClaim).mockImplementationOnce(async (_scope, _receipt, report) => { report?.("confirming"); return false; }).mockResolvedValueOnce(true);
  fireEvent.click(screen.getByRole("button",{name:"Claim all"}));
  expect(screen.getByText("Reward 1 of 2 · tCKB")).toBeVisible();
  expect(screen.getByText("0.4 tCKB")).toBeVisible();
  fireEvent.click(screen.getByRole("button",{name:"Check confirmation"}));
  expect(await screen.findByText(/Awaiting six/)).toBeVisible();
  expect(screen.queryByText("Review next reward")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Check confirmation"}));
  fireEvent.click(await screen.findByRole("button",{name:"Review next reward"}));
  expect(screen.getByRole("dialog")).toHaveAccessibleDescription("Reward 2 of 2 · QAUDT");
  expect(screen.getByText("20 QAUDT")).toBeVisible();
  expect(onConfirmed).toHaveBeenCalledTimes(1);
  expect(onConfirmed).toHaveBeenCalledWith("ckb");
  expect(prepareLeaderboardClaim).not.toHaveBeenCalled();
  expect(signAndSubmitLeaderboardClaim).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});

test("the last queued reward requires a fresh review and its own confirmation before Done",async()=>{
  const {allocations,scope,onConfirmed,onClose}=pools();
  const first={transactionHash:userHash("c"),phase:"broadcast-attempted",pool:{txHash:userHash("1"),index:"0x1"}} as LeaderboardClaimReceipt;
  const last={...first,transactionHash:userHash("d"),pool:{...first.pool,index:"0x2"}} as LeaderboardClaimReceipt;
  jest.mocked(readLeaderboardClaimReceipt).mockImplementation((_,id)=>id===allocations[1].period.id?first:null);
  jest.mocked(confirmLeaderboardClaim).mockResolvedValue(true);
  const {allocation,period}=allocations[2];
  const review={transaction:ccc.Transaction.from({}),fee:1504n,claim:allocation,actor:allocation.recipient.hash(),periodId:period.id} as PreparedLeaderboardClaim;
  jest.mocked(prepareLeaderboardClaim).mockResolvedValue(review);
  jest.mocked(signAndSubmitLeaderboardClaim).mockResolvedValue(last);
  fireEvent.click(button("Claim all"));
  fireEvent.click(button("Check confirmation"));
  fireEvent.click(await screen.findByRole("button",{name:"Review next reward"}));
  expect(screen.queryByRole("link",{name:/Transaction/})).toBeNull();
  expect(prepareLeaderboardClaim).not.toHaveBeenCalled();
  fireEvent.click(button("Review reward claim"));
  const proceed=await screen.findByRole("button",{name:"Continue to wallet"});
  expect(prepareLeaderboardClaim).toHaveBeenCalledWith(scope,mockSigner,period.id);
  expect(signAndSubmitLeaderboardClaim).not.toHaveBeenCalled();
  fireEvent.click(proceed);
  const check=await screen.findByRole("button",{name:"Check confirmation"});
  expect(screen.getByRole("link",{name:/Transaction/})).toHaveAttribute("href","https://pudge.explorer.nervos.org/transaction/"+last.transactionHash);
  expect(screen.queryByRole("button",{name:"Done"})).toBeNull();
  fireEvent.click(check);
  const done=await screen.findByRole("button",{name:"Done"});
  expect(confirmLeaderboardClaim).toHaveBeenNthCalledWith(1,scope,first,expect.any(Function));
  expect(confirmLeaderboardClaim).toHaveBeenNthCalledWith(2,scope,last,expect.any(Function));
  expect(onConfirmed.mock.calls).toEqual([["ckb"],["udt"]]);
  expect(screen.queryByText("Review next reward")).toBeNull();
  expect(signAndSubmitLeaderboardClaim).toHaveBeenCalledTimes(1);
  expect(submitLeaderboardClaim).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.click(done);
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("Claim all completes three distinct reviews without carrying an earlier transaction into the next asset",async()=>{
  const {scope,targetAddress}=adminUsersFixture();
  mockSigner={getRecommendedAddressObj:async()=>targetAddress};
  const actor=targetAddress.script.hash(),onConfirmed=jest.fn(),onClose=jest.fn();
  const allocations=["CKB","Points","QAUDT"].map((symbol,i)=>({
    saved:false,
    period:{id:"prize-"+i,name:"QA mixed rewards",asset:{
      id:i===0?"ckb":userHash(String(i+2)),decimals:i===0?8:0,symbol,kind:["ckb","points","udt"][i],
    }} as AdminRewardPeriod,
    allocation:{cell:{outPoint:ccc.OutPoint.from({txHash:userHash(String(i+4)),index:1})},recipient:targetAddress.script,
      payout:{amount:i===0?40000000n:8n,storageCkbShannons:i===0?18760000000n:26900000000n},claimed:false,
    } as PreparedLeaderboardClaim["claim"],
  }));
  jest.mocked(readLeaderboardClaimReceipt).mockReturnValue(null);
  jest.mocked(confirmLeaderboardClaim).mockResolvedValue(true);
  render(<RevampThemeProvider><LeaderboardPoolClaims scope={scope} allocations={allocations} publishing={false}
    address={targetAddress.toString()} onConfirmed={onConfirmed} onClose={onClose}/></RevampThemeProvider>);
  fireEvent.click(button("Claim all"));
  for(const [i,{period,allocation}] of allocations.entries()){
    const symbol=i===0?"tCKB":period.asset.symbol;
    expect(screen.getByRole("dialog")).toHaveAccessibleDescription(`Reward ${i+1} of 3 · ${symbol}`);
    expect(screen.getByText((i===0?"0.4 ":"8 ")+symbol)).toBeVisible();
    expect(screen.queryByRole("link",{name:/Transaction/})).toBeNull();
    expect(prepareLeaderboardClaim).toHaveBeenCalledTimes(i);
    const review={actor,periodId:period.id,claim:allocation,fee:1504n,transaction:ccc.Transaction.from({})} as PreparedLeaderboardClaim;
    const receipt={actor,periodId:period.id,transactionHash:userHash(["a","b","c"][i]),phase:"broadcast-attempted",
      pool:{txHash:allocation.cell.outPoint.txHash,index:"0x1"}} as LeaderboardClaimReceipt;
    jest.mocked(prepareLeaderboardClaim).mockResolvedValueOnce(review);
    jest.mocked(signAndSubmitLeaderboardClaim).mockResolvedValueOnce(receipt);
    fireEvent.click(button("Review reward claim"));
    const proceed=await screen.findByRole("button",{name:"Continue to wallet"});
    expect(prepareLeaderboardClaim).toHaveBeenLastCalledWith(scope,mockSigner,period.id);
    expect(signAndSubmitLeaderboardClaim).toHaveBeenCalledTimes(i);
    fireEvent.click(proceed);
    const check=await screen.findByRole("button",{name:"Check confirmation"});
    expect(signAndSubmitLeaderboardClaim).toHaveBeenLastCalledWith(scope,mockSigner,review,expect.any(Function),expect.any(Function));
    expect(screen.getByRole("link",{name:/Transaction/})).toHaveAttribute("href","https://pudge.explorer.nervos.org/transaction/"+receipt.transactionHash);
    expect(screen.queryByRole("button",{name:/Review next reward|Done/})).toBeNull();
    fireEvent.click(check);
    const next=await screen.findByRole("button",{name:i===2?"Done":"Review next reward"});
    expect(confirmLeaderboardClaim).toHaveBeenLastCalledWith(scope,receipt,expect.any(Function));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(next);
  }
  expect(onConfirmed.mock.calls).toEqual([["ckb"],["points"],["udt"]]);
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(signAndSubmitLeaderboardClaim).toHaveBeenCalledTimes(3);
  expect(submitLeaderboardClaim).not.toHaveBeenCalled();
});

test("a mixed queue checks a spent asset's saved receipt before a new wallet review",async()=>{
  const {allocations,scope,onConfirmed}=pools(true);
  const receipt={transactionHash:userHash("c"),phase:"signed",pool:{txHash:userHash("1"),index:"0x2"}} as LeaderboardClaimReceipt;
  jest.mocked(readLeaderboardClaimReceipt).mockImplementation((_,id)=>id===allocations[2].period.id?receipt:null);
  jest.mocked(confirmLeaderboardClaim).mockImplementationOnce(async (_scope, _receipt, report) => { report?.("confirming"); return false; }).mockResolvedValueOnce(true);
  expect(button("Check QAUDT confirmation")).toBeVisible();
  expect(screen.getByText("Check saved claims first. Only new claims need a signature.")).toBeVisible();
  fireEvent.click(button("Review all"));
  expect(screen.getByText("Reward 1 of 2 · QAUDT")).toBeVisible();
  expect(screen.getByText("20 QAUDT")).toBeVisible();
  expect(readLeaderboardClaimReceipt).toHaveBeenLastCalledWith(scope,allocations[2].period.id,allocations[2].allocation.recipient.hash());
  expect(screen.queryByRole("button",{name:/Review|Submit|wallet/})).toBeNull();
  fireEvent.click(button("Check confirmation"));
  expect(await screen.findByText(/Awaiting six/)).toBeVisible();
  expect(screen.queryByText("Review next reward")).toBeNull();
  fireEvent.click(button("Check confirmation"));
  fireEvent.click(await screen.findByRole("button",{name:"Review next reward"}));
  expect(screen.getByText("0.4 tCKB")).toBeVisible();
  expect(button("Review reward claim")).toBeEnabled();
  expect(onConfirmed).toHaveBeenCalledTimes(1);
  expect(prepareLeaderboardClaim).not.toHaveBeenCalled();
  expect(signAndSubmitLeaderboardClaim).not.toHaveBeenCalled();
  expect(submitLeaderboardClaim).not.toHaveBeenCalled();
});
