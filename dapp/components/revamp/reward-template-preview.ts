import {rewardCreationExample, type RewardCreationDraft} from "@/lib/revamp/reward-creation";

export const appliedPreviewTemplateKey = "ckboost:reward-ui-applied-template:v1";

/** The picker and the standalone template-applied screen use the same example. */
export function buildOnCkbPreviewTemplate(): RewardCreationDraft {
  const fiber = rewardCreationExample();
  return {
    ...fiber, reviewers: [], start: "", end: "",
    description: "Practice sending a multi-hop payment on Fiber Testnet, reverse the payment, and explain how liquidity changes in each direction.",
    rules: "Submit original work and include a publicly accessible proof link.",
    quests: fiber.quests.map(quest => ({...quest, rewards: []})),
  };
}
