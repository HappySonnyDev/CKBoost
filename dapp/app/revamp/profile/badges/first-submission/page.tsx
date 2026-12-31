import { notFound } from "next/navigation";
import { getIsolatedRuntime } from "@/lib/ckb/isolated-runtime.mjs";
import { QaAchievementClaimPage } from "@/components/revamp/qa-achievement-claim-page";

export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<{ address?: string | string[] }> }) {
  const runtime = getIsolatedRuntime();
  if (!runtime || runtime.network !== "testnet" || runtime.profileHash !== "0x4faf44b759bbcd6218fdb86acb3a27b28c1d41a867c21a60d0b169745563ee06") notFound();
  const query = await searchParams;
  return <QaAchievementClaimPage initialTargetAddress={typeof query.address === "string" ? query.address : undefined} />;
}
