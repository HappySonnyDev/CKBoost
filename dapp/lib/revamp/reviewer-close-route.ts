import { redirect } from "next/navigation";
import { getIsolatedRuntime } from "@/lib/ckb/isolated-runtime.mjs";
import pin from "@/config/reward-workflow-reviewer-test.json";
import mixed from "@/config/reward-workflow-mixed-test.json";

/** Guard stale links without loading wallet code. The mixed campaign still
 * uses the dedicated QA funding and Points escrow pages. */
export function redirectReviewerCloseWrite(id: string, route: "settings" | "funding" | "points" | "native-results" = "settings") {
  const target = [pin, mixed].find(test => test.campaignTypeId === id.toLowerCase());
  if (!target || (target === mixed && (route === "funding" || route === "points")) ||
      (target === pin && route === "native-results")) return;
  const runtime = getIsolatedRuntime();
  if (runtime?.network === "testnet" && runtime.profileHash === target.profileHash &&
      runtime.protocol.typeHash === target.protocolTypeHash)
    redirect(`/revamp/rewards/qa/${target.campaignTypeId}` + (route === "native-results" ? "/token-results?asset=points" : ""));
}
