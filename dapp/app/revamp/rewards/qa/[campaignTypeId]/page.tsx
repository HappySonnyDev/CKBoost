import {notFound} from "next/navigation";
import {RewardQaWorkspace} from "@/components/revamp/reward-qa-workspace";
export default async function RewardQaCampaignPage({params}:{params:Promise<{campaignTypeId:string}>}){
 const {campaignTypeId}=await params;if(!/^0x[0-9a-f]{64}$/i.test(campaignTypeId))notFound();
 return <RewardQaWorkspace campaignTypeId={campaignTypeId}/>;
}
