import {notFound} from "next/navigation";
import {RewardWorkflowQaudtResults} from "@/components/revamp/reward-workflow-qaudt-results";
export default async function RewardResultsPage({params}:{params:Promise<{campaignTypeId:string}>}){
  const {campaignTypeId}=await params;if(!/^0x[0-9a-f]{64}$/i.test(campaignTypeId))notFound();
  return <RewardWorkflowQaudtResults campaignTypeId={campaignTypeId.toLowerCase()}/>;
}
