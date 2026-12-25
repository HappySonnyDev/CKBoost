import { Suspense } from "react";
import { CampaignDetailLoading, ContributorCampaignPage } from "@/components/revamp/contributor-page";

export default async function CampaignPage({params}:{params:Promise<{campaignTypeId:string}>}) {
  const {campaignTypeId}=await params;
  return <Suspense fallback={<CampaignDetailLoading />}><ContributorCampaignPage campaignTypeId={campaignTypeId}/></Suspense>;
}
