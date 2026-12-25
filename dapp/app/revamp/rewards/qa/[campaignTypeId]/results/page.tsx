import {notFound} from "next/navigation";
import {redirectReviewerCloseWrite} from "@/lib/revamp/reviewer-close-route";
import {RewardWorkflowConclusion} from "@/components/revamp/reward-workflow-conclusion";
export default async function RewardResultsPage({params}:{params:Promise<{campaignTypeId:string}>}){
  const {campaignTypeId}=await params;if(!/^0x[0-9a-f]{64}$/i.test(campaignTypeId))notFound();
  redirectReviewerCloseWrite(campaignTypeId, "native-results");
  return <RewardWorkflowConclusion campaignTypeId={campaignTypeId.toLowerCase()}/>;
}
