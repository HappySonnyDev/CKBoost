import { CreationWorkspace } from "@/components/revamp/creation-workspace";
import { redirectReviewerCloseWrite } from "@/lib/revamp/reviewer-close-route";

export default async function ManageCampaignPage({params}: {params: Promise<{campaignTypeId: string}>}) {
  const {campaignTypeId} = await params;
  redirectReviewerCloseWrite(campaignTypeId);
  return <CreationWorkspace campaignTypeId={campaignTypeId} manage />;
}
