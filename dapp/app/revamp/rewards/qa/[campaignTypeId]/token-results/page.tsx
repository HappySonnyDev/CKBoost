import { notFound } from "next/navigation";
import { redirectReviewerCloseWrite } from "@/lib/revamp/reviewer-close-route";
import { RewardWorkflowQaudtResults } from "@/components/revamp/reward-workflow-qaudt-results";

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ campaignTypeId: string }>;
  searchParams?: Promise<{ asset?: string | string[] }>;
}) {
  const { campaignTypeId } = await params;
  const asset = (await searchParams)?.asset ?? "qaudt";
  if (!/^0x[0-9a-f]{64}$/i.test(campaignTypeId) || (asset !== "points" && asset !== "qaudt")) notFound();
  redirectReviewerCloseWrite(campaignTypeId, asset === "points" ? "points" : "settings");
  return <RewardWorkflowQaudtResults campaignTypeId={campaignTypeId.toLowerCase()} tokenKind={asset} />;
}
