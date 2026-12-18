import { readFile } from "node:fs/promises";
import path from "node:path";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { qaNameEnabled } from "@/lib/revamp/qa-profile-name-scope";
import type { QaNamePlan } from "@/lib/revamp/qa-profile-name-transactions";
import { QaProfileNamePage } from "@/components/revamp/qa-profile-name-page";

export const dynamic = "force-dynamic";

// Only operator-signed plans from the offline QA runner, never wallet keys.
// No published navigation or web API for creating or replacing plans.
export default async function Page({params}: {params: Promise<{mode: string}>}) {
  const {mode} = await params;
  if (process.env.NODE_ENV !== "development" || !qaNameEnabled((await headers()).get("host") ?? "")
    || (mode !== "create" && mode !== "rename")) notFound();
  const file = path.join(process.cwd(), ".qa-local", "profile-name", mode + ".json");
  const raw = await readFile(file, "utf8").catch(() => null);
  if (!raw || raw.length > 65_536) notFound();
  let plan: QaNamePlan;
  try { plan = JSON.parse(raw); } catch { notFound(); }
  if (!plan || plan.mode !== mode || plan.name !== (mode === "create" ? "Yuqi" : "QA Operator")
    || plan.previousName !== (mode === "create" ? null : "Yuqi")
    || typeof plan.address !== "string" || !/^ckt1[a-z0-9]{50,110}$/.test(plan.address)
    || typeof plan.transactionHex !== "string" || !/^0x[0-9a-f]+$/.test(plan.transactionHex)
    || typeof plan.transactionHash !== "string" || !/^0x[0-9a-f]{64}$/.test(plan.transactionHash)
    || ![plan.feeShannons, plan.storageShannons, plan.adminRefundShannons]
      .every(v => typeof v === "string" && /^[0-9]{1,20}$/.test(v))) notFound();
  return <QaProfileNamePage key={plan.transactionHash} plan={plan}/>;
}
