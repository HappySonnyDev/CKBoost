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
  jest.mocked(prepareLeaderboardClaim).mockResolvedValue({fee:1504n,claim:{payout:{amount:8n}}} as PreparedLeaderboardClaim);
  jest.mocked(signAndSubmitLeaderboardClaim).mockResolvedValue(receipt);
  jest.mocked(confirmLeaderboardClaim).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const onConfirmed=jest.fn(),onClose=jest.fn();
  render(<RevampThemeProvider><LeaderboardClaimModal scope={scope} period={period} onClose={onClose} onConfirmed={onConfirmed}/></RevampThemeProvider>);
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
