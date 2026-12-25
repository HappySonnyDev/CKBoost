import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import {Suspense} from "react";
import {AdminCampaignDetailPage} from "@/components/revamp/admin-campaigns-detail-page";
export default async function Page({params}:{params:Promise<{id:string}>}){const{id}=await params;return <Suspense fallback={<LoadingSkeleton label="Loading campaign review…" lines={3} />}><AdminCampaignDetailPage campaignTypeId={id}/></Suspense>;}
