import { notFound } from "next/navigation";
import { getIsolatedRuntime } from "@/lib/ckb/isolated-runtime.mjs";
import { QaUdtSetupPage } from "@/components/revamp/qa-udt-setup-page";

export const dynamic = "force-dynamic";
export default function Page() {
  const runtime = getIsolatedRuntime();
  if (!runtime || runtime.network !== "testnet" || runtime.profileHash !== "0x4faf44b759bbcd6218fdb86acb3a27b28c1d41a867c21a60d0b169745563ee06") notFound();
  return <QaUdtSetupPage />;
}
