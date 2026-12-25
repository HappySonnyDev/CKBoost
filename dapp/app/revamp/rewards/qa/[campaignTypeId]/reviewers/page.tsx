import {notFound, redirect} from "next/navigation";
import reviewerTest from "@/config/reward-workflow-reviewer-test.json";
import {RewardWorkflowReviewers} from "@/components/revamp/reward-workflow-reviewers";
export default async function RewardReviewersPage({params}:{params:Promise<{campaignTypeId:string}>}){
  const {campaignTypeId}=await params;if(!/^0x[0-9a-f]{64}$/i.test(campaignTypeId))notFound();
  // This pool has no reviewer list. Even old QA links must use the live campaign permissions.
  if(campaignTypeId.toLowerCase()===reviewerTest.campaignTypeId)redirect(`/revamp/campaign/${reviewerTest.campaignTypeId}/reviewers`);
  return <RewardWorkflowReviewers campaignTypeId={campaignTypeId.toLowerCase()}/>;
}
