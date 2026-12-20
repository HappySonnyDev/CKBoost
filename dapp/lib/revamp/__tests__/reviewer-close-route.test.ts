/** @jest-environment node */
import pin from "@/config/reward-workflow-reviewer-test.json";
import mixed from "@/config/reward-workflow-mixed-test.json";
import { getIsolatedRuntime } from "@/lib/ckb/isolated-runtime.mjs";
import { redirect } from "next/navigation";
import { redirectReviewerCloseWrite } from "../reviewer-close-route";
import edit from "@/app/revamp/campaign/[campaignTypeId]/edit/page";
import manage from "@/app/revamp/campaign/[campaignTypeId]/manage/page";
import funding from "@/app/revamp/campaign/[campaignTypeId]/funding/page";
import claims from "@/app/revamp/rewards/qa/[campaignTypeId]/claims/page";
import refunds from "@/app/revamp/rewards/qa/[campaignTypeId]/refunds/page";
import topup from "@/app/revamp/rewards/qa/[campaignTypeId]/funding/page";
import tokenClaims from "@/app/revamp/rewards/qa/[campaignTypeId]/token-claims/page";
import tokenResults from "@/app/revamp/rewards/qa/[campaignTypeId]/token-results/page";
import tokens from "@/app/revamp/rewards/qa/[campaignTypeId]/tokens/page";
import results from "@/app/revamp/rewards/qa/[campaignTypeId]/results/page";
jest.mock("@/components/revamp/reward-workflow-conclusion", () => ({ RewardWorkflowConclusion: () => null }));

jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({ getIsolatedRuntime: jest.fn() }));
jest.mock("next/navigation", () => ({
  redirect: jest.fn(() => { throw Error("redirect"); }),
  notFound: jest.fn(() => { throw Error("not found"); }),
}));
jest.mock("@/components/revamp/creation-workspace", () => ({ CreationWorkspace: () => null }));
jest.mock("@/components/revamp/completion-funding", () => ({ CompletionFundingWorkspace: () => null }));
jest.mock("@/components/revamp/reward-workflow-claims", () => ({ RewardWorkflowClaims: () => null }));
jest.mock("@/components/revamp/reward-workflow-refunds", () => ({ RewardWorkflowRefunds: () => null }));
jest.mock("@/components/revamp/reward-workflow-funding", () => ({ RewardWorkflowFunding: () => null }));
jest.mock("@/components/revamp/reward-workflow-qaudt", () => ({ RewardWorkflowQaudt: () => null }));
jest.mock("@/components/revamp/reward-workflow-qaudt-results", () => ({ RewardWorkflowQaudtResults: () => null }));

const qa = {network: "testnet", profileHash: pin.profileHash, protocol: { typeHash: pin.protocolTypeHash }};
beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getIsolatedRuntime).mockReturnValue(qa as never);
});

test.each([edit, manage, funding, claims, refunds, topup, tokenClaims, tokenResults, tokens])(
  "stale write URL %# redirects only for the reviewer campaign", async page => {
    const params = Promise.resolve({campaignTypeId: pin.campaignTypeId.toUpperCase()});
    await expect(page({params})).rejects.toThrow("redirect");
    expect(redirect).toHaveBeenCalledWith(`/revamp/rewards/qa/${pin.campaignTypeId}`);
    const other = "0x" + "1".repeat(64);
    await expect(page({params: Promise.resolve({campaignTypeId: other})})).resolves.toMatchObject({
      props: {campaignTypeId: other},
    });
    expect(redirect).toHaveBeenCalledTimes(1);
  }
);
test.each([null, {...qa, network:"mainnet"}, {...qa, profileHash:"other"}, {...qa, protocol:{typeHash:"other"}}])(
  "does not intercept a different runtime %#", runtime => {
    jest.mocked(getIsolatedRuntime).mockReturnValue(runtime as never);
    redirectReviewerCloseWrite(pin.campaignTypeId);
    redirectReviewerCloseWrite(mixed.campaignTypeId);
    expect(redirect).not.toHaveBeenCalled();
  }
);

const mixedParams = Promise.resolve({campaignTypeId: mixed.campaignTypeId});
test.each([edit, manage, funding, claims, refunds, tokenClaims, tokenResults, tokens])(
  "stale or unsupported mixed route %# returns to the QA workspace", async page => {
    await expect(page({params:mixedParams})).rejects.toThrow("redirect");
    expect(redirect).toHaveBeenCalledWith(`/revamp/rewards/qa/${mixed.campaignTypeId}`);
  }
);
test.each([tokenClaims, tokenResults, tokens])("keeps the mixed Points route %#", async page => {
  await expect(page({params:mixedParams, searchParams:Promise.resolve({asset:"points"})})).resolves.toMatchObject({
    props:{campaignTypeId:mixed.campaignTypeId,tokenKind:"points"},
  });
});
test("keeps mixed pool funding and maps native-only results to the mixed result", async () => {
  await expect(topup({params:mixedParams})).resolves.toMatchObject({props:{campaignTypeId:mixed.campaignTypeId}});
  await expect(results({params:mixedParams})).rejects.toThrow("redirect");
  expect(redirect).toHaveBeenCalledWith(`/revamp/rewards/qa/${mixed.campaignTypeId}/token-results?asset=points`);
  await expect(results({params:Promise.resolve({campaignTypeId:pin.campaignTypeId})})).resolves.toMatchObject({
    props:{campaignTypeId:pin.campaignTypeId},
  });
});
