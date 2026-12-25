import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { QaAchievementClaimPage } from "@/components/revamp/qa-achievement-claim-page";
import { getIsolatedRuntime } from "@/lib/ckb/isolated-runtime.mjs";
import { QA_ACHIEVEMENTS_PROFILE, QA_ACHIEVEMENTS_PROTOCOL } from "@/lib/revamp/qa-achievements-pins";

export const dynamic = "force-dynamic";

export default async function Page() {
  if (process.env.NODE_ENV !== "development" || (await headers()).get("host") !== "localhost:9014") notFound();
  const runtime = getIsolatedRuntime();
  if (runtime?.network !== "testnet" || runtime.profileHash !== QA_ACHIEVEMENTS_PROFILE ||
    runtime.protocol?.typeHash !== QA_ACHIEVEMENTS_PROTOCOL) notFound();
  return <QaAchievementClaimPage telegramBadge />;
}
