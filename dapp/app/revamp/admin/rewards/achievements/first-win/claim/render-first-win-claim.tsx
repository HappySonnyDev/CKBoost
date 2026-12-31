import { notFound } from "next/navigation";
import { getIsolatedRuntime } from "@/lib/ckb/isolated-runtime.mjs";
import { QA_ACHIEVEMENTS_PROFILE, QA_ACHIEVEMENTS_PROTOCOL } from "@/lib/revamp/qa-achievements-pins";
import { QaAchievementClaimPage } from "@/components/revamp/qa-achievement-claim-page";

// Each route selects its reviewed recipient. Never take the target from URL parameters.
export function renderFirstWinClaim(firstWin: true | "d05" | "d08") {
  const runtime = getIsolatedRuntime();
  if (!runtime || runtime.network !== "testnet" || runtime.profileHash !== QA_ACHIEVEMENTS_PROFILE ||
    runtime.protocol?.typeHash !== QA_ACHIEVEMENTS_PROTOCOL) notFound();
  return <QaAchievementClaimPage firstWin={firstWin} />;
}
