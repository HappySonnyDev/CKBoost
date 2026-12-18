import {
  currentReviewFunding, markReviewedDeposit, returnAfterConfirmedDeposit,
  startReviewFunding, takeReviewFundingSelection,
} from "../submission-review-feedback";

test("the top-up quote gets an isolated copy only for the current unreturned wallet selection", () => {
  const signer = {};
  const viewer = {campaignTypeId:"campaign", actorLockHash:"actor"};
  const selection = {...viewer, questId:0, userTypeIds:["one","two"]};
  const deposit = {...viewer, transactionHash:"transaction"};
  const read = () => currentReviewFunding(signer, viewer.campaignTypeId, viewer.actorLockHash);
  startReviewFunding(signer, selection);
  expect(currentReviewFunding({}, "campaign", "actor")).toBeUndefined();
  expect(currentReviewFunding(signer, "other", "actor")).toBeUndefined();
  expect(currentReviewFunding(signer, "campaign", "other")).toBeUndefined();
  expect(read()).toEqual(selection);
  selection.userTypeIds.pop();
  read()!.userTypeIds.push("extra");
  markReviewedDeposit(signer, deposit);
  expect(read()?.userTypeIds).toEqual(["one","two"]);
  const clock = jest.spyOn(Date, "now").mockReturnValue(Date.now() + 600_000);
  try {expect(read()).toBeUndefined();} finally {clock.mockRestore();}
  returnAfterConfirmedDeposit(signer, deposit);
  expect(read()).toBeUndefined();
});

test.each(["old receipt","wallet","campaign","unreviewed","late return"])("an expired quote never restores a row for %s", scenario => {
  const signer = {};
  const viewer = {campaignTypeId:"campaign", actorLockHash:"actor"};
  const deposit = {...viewer, transactionHash:"transaction"};
  startReviewFunding(signer, {...viewer, questId:1, userTypeIds:["one"]});
  if (scenario !== "unreviewed") markReviewedDeposit(signer,deposit);
  const now=Date.now();
  const clock=jest.spyOn(Date,"now").mockReturnValue(now+14*60_000);
  try {
    returnAfterConfirmedDeposit(signer,{...deposit,
      transactionHash:scenario==="old receipt"?"previous":deposit.transactionHash,
      actorLockHash:scenario==="wallet"?"other":viewer.actorLockHash,
      campaignTypeId:scenario==="campaign"?"other":viewer.campaignTypeId});
    if (scenario === "late return") clock.mockReturnValue(now+25*60_000);
    expect(takeReviewFundingSelection(signer,viewer,()=>[{key:"one",userTypeId:"one"}])).toBeUndefined();
  } finally {clock.mockRestore();}
});

test.each(["unconfirmed", "old receipt"])("returns to the same selection without claiming a successful payment (%s)", scenario => {
  const signer = {};
  const viewer = {campaignTypeId:"campaign", actorLockHash:"actor"};
  startReviewFunding(signer, {...viewer, questId:1, userTypeIds:["one"]});
  markReviewedDeposit(signer, {...viewer, transactionHash:"transaction"});
  if (scenario === "old receipt") returnAfterConfirmedDeposit(signer, {...viewer, transactionHash:"previous"});
  const pending = () => [{key:"1:one", userTypeId:"one"}];
  expect(takeReviewFundingSelection(signer, viewer, pending)).toEqual({questId:1, key:"1:one", count:1, confirmed:false});
  expect(takeReviewFundingSelection(signer, viewer, pending)).toBeUndefined();
  expect(currentReviewFunding(signer, "campaign", "actor")).toBeUndefined();
});
