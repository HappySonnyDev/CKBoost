import { notFound } from "next/navigation";
import { getIsolatedRuntime } from "@/lib/ckb/isolated-runtime.mjs";
import { QA_ACHIEVEMENTS_PROFILE, QA_ACHIEVEMENTS_PROTOCOL } from "@/lib/revamp/qa-achievements-pins";
import { QaFirstWinDefinitionPage } from "@/components/revamp/qa-first-win-definition-page";

export const dynamic = "force-dynamic";

export default function Page() {
  const runtime = getIsolatedRuntime();
  if (runtime?.network !== "testnet" || runtime.profileHash !== QA_ACHIEVEMENTS_PROFILE ||
    runtime.protocol?.typeHash !== QA_ACHIEVEMENTS_PROTOCOL) notFound();
  return <QaFirstWinDefinitionPage />;
}
