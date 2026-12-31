import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { getIsolatedRuntime } from "@/lib/ckb/isolated-runtime.mjs";
import { QA_FUNDING_RELEASE as release } from "@/lib/ckb/qa-funding-release-pins.mjs";
import { QaQuestRefundSetup } from "@/components/revamp/qa-quest-refund-setup";

export const dynamic = "force-dynamic";

export default async function Page() {
  if (process.env.NODE_ENV !== "development" || (await headers()).get("host") !== "localhost:9014" ||
      process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA !== "1" || !release.verified) notFound();
  const runtime = getIsolatedRuntime();
  if (runtime?.network !== "testnet" ||
      (runtime.revisionHash !== release.parentRevisionHash && runtime.fundingReclaim?.parentRevisionHash !== release.parentRevisionHash))
    notFound();
  return <QaQuestRefundSetup active={!!runtime.fundingReclaim} />;
}
