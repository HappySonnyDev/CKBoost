import {notFound} from "next/navigation";
import {RewardWorkflowClaims} from "@/components/revamp/reward-workflow-claims";
export default async function RewardClaimsPage({params}:{params:Promise<{campaignTypeId:string}>}){
  const {campaignTypeId}=await params;if(!/^0x[0-9a-f]{64}$/i.test(campaignTypeId))notFound();
  return <RewardWorkflowClaims campaignTypeId={campaignTypeId.toLowerCase()}/>;
}
