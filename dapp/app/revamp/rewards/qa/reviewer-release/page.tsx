import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { QaReviewerRelease } from "@/components/revamp/qa-reviewer-release";

export const dynamic = "force-dynamic";

// The parent QA layout also requires the dedicated Testnet profile and protocol.
export default async function Page() {
  if (process.env.NODE_ENV !== "development" ||
      process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA !== "1" ||
      (await headers()).get("host") !== "localhost:9014") notFound();
  return <QaReviewerRelease />;
}
