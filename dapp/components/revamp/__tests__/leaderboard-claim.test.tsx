import React from "react";
import {act, fireEvent, render, screen, waitFor} from "@testing-library/react";
import {RevampThemeProvider} from "../theme";
import {LeaderboardClaimModal} from "../leaderboard-claim";
import {adminUsersFixture, userHash} from "@/lib/revamp/__tests__/admin-users-fixtures";
import type {AdminRewardPeriod} from "@/lib/revamp/admin-rewards-model";
import {
  confirmLeaderboardClaim, prepareLeaderboardClaim, readLeaderboardClaimReceipt,
  signAndSubmitLeaderboardClaim, submitLeaderboardClaim,
  type LeaderboardClaimReceipt, type PreparedLeaderboardClaim,
} from "@/lib/revamp/leaderboard-claims";

let mockSigner:unknown;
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
  const allocation = {recipient:targetAddress.script,payout:{amount:8n,storageCkbShannons:26900000000n}} as PreparedLeaderboardClaim["claim"];
  jest.mocked(prepareLeaderboardClaim).mockResolvedValue({fee:1504n,claim:allocation,actor:targetAddress.script.hash(),periodId:period.id} as PreparedLeaderboardClaim);
  jest.mocked(signAndSubmitLeaderboardClaim).mockResolvedValue(receipt);
  jest.mocked(confirmLeaderboardClaim).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const onConfirmed=jest.fn(),onClose=jest.fn();
  render(<RevampThemeProvider><LeaderboardClaimModal scope={scope} period={period} allocation={allocation} address={targetAddress.toString()} onClose={onClose} onConfirmed={onConfirmed}/></RevampThemeProvider>);
  await waitFor(()=>expect(readLeaderboardClaimReceipt).toHaveBeenCalled());
  async function click(name:string){
    const button=await screen.findByRole("button",{name});
    await act(async()=>{fireEvent.click(button);});
  }
  await click("Review reward claim");
  await click("Continue to wallet");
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
  expect(signAndSubmitLeaderboardClaim).toHaveBeenCalledTimes(1);
  expect(submitLeaderboardClaim).not.toHaveBeenCalled();
  await click("Done");
  expect(onClose).toHaveBeenCalledTimes(1);
});

function nativeClaim() {
  const {scope, targetAddress, targetLock} = adminUsersFixture();
  const period = {id:"dual", name:"Dual allocation", asset:{decimals:8, symbol:"CKB", kind:"ckb"}} as AdminRewardPeriod;
  const allocation = {
    recipient:targetLock, claimed:false,
    payout:{amount:40000000n, storageCkbShannons:18760000000n},
  } as PreparedLeaderboardClaim["claim"];
  const prepared = {actor:targetLock.hash(), periodId:period.id, fee:1228n, claim:allocation} as PreparedLeaderboardClaim;
  const receipt = {
    actor:targetLock.hash(), periodId:period.id, protocolHash:scope.protocolHash,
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
  expect(button("Rechecking…")).toBeDisabled();
  act(()=>notify("wallet"));
  expect(screen.getByRole("status")).toHaveTextContent(/in your wallet/);
  expect(button("Waiting for wallet…")).toBeDisabled();
  expect(button("Close dialog")).toBeDisabled();
  act(()=>notify("submit"));
  expect(screen.getByRole("status")).toHaveTextContent("Signature saved");
  expect(button("Submitting…")).toBeDisabled();
  expect(screen.queryByText(/in your wallet/)).toBeNull();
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
  expect(confirmLeaderboardClaim).toHaveBeenLastCalledWith(props.scope,receipt);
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
  await act(async()=>{fireEvent.click(button("Submit saved signature"));});
  expect(submitLeaderboardClaim).toHaveBeenCalledTimes(1);
  expect(submitLeaderboardClaim).toHaveBeenCalledWith(props.scope,mockSigner,signed);
  expect(button("Check confirmation")).toBeEnabled();
  expect(screen.queryByRole("button",{name:/Submit/})).toBeNull();
  expect(signAndSubmitLeaderboardClaim).not.toHaveBeenCalled();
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
