import {notFound} from "next/navigation";
import {RewardWorkflowQaudt} from "@/components/revamp/reward-workflow-qaudt";
export default async function Page({params}:{params:Promise<{campaignTypeId:string}>}){const {campaignTypeId}=await params;if(!/^0x[0-9a-f]{64}$/i.test(campaignTypeId))notFound();return <RewardWorkflowQaudt campaignTypeId={campaignTypeId.toLowerCase()} mode="claims"/>;}
