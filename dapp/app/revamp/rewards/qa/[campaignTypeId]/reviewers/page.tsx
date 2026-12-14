import {notFound} from "next/navigation";
import {RewardWorkflowReviewers} from "@/components/revamp/reward-workflow-reviewers";
export default async function RewardReviewersPage({params}:{params:Promise<{campaignTypeId:string}>}){
  const {campaignTypeId}=await params;if(!/^0x[0-9a-f]{64}$/i.test(campaignTypeId))notFound();
  return <RewardWorkflowReviewers campaignTypeId={campaignTypeId.toLowerCase()}/>;
}
