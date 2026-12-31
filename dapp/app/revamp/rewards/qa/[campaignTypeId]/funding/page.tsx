import {notFound} from "next/navigation";
import {redirectReviewerCloseWrite} from "@/lib/revamp/reviewer-close-route";
import {RewardWorkflowFunding} from "@/components/revamp/reward-workflow-funding";
export default async function RewardFundingPage({params}:{params:Promise<{campaignTypeId:string}>}){
  const {campaignTypeId}=await params;if(!/^0x[0-9a-f]{64}$/i.test(campaignTypeId))notFound();
  redirectReviewerCloseWrite(campaignTypeId, "funding");
  return <RewardWorkflowFunding campaignTypeId={campaignTypeId.toLowerCase()}/>;
}
