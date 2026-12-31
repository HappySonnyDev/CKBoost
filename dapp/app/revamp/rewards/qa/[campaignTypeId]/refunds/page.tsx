import {notFound} from "next/navigation";
import {redirectReviewerCloseWrite} from "@/lib/revamp/reviewer-close-route";
import {RewardWorkflowRefunds} from "@/components/revamp/reward-workflow-refunds";
export default async function RewardRefundsPage({params}:{params:Promise<{campaignTypeId:string}>}){
  const {campaignTypeId}=await params;if(!/^0x[0-9a-f]{64}$/i.test(campaignTypeId))notFound();
  redirectReviewerCloseWrite(campaignTypeId);
  return <RewardWorkflowRefunds campaignTypeId={campaignTypeId.toLowerCase()}/>;
}
