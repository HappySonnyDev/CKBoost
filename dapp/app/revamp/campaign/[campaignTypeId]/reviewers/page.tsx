import {notFound}from"next/navigation";
import {getIsolatedRuntime}from"@/lib/ckb/isolated-runtime.mjs";
import {CampaignReviewersWorkspace}from"@/components/revamp/campaign-reviewers-workspace";
export const dynamic="force-dynamic";
export default async function CampaignReviewersPage({params}:{params:Promise<{campaignTypeId:string}>}){
 const r=getIsolatedRuntime(),{campaignTypeId}=await params;
 if(r?.network!=="testnet"||r.profileHash!=="0x4faf44b759bbcd6218fdb86acb3a27b28c1d41a867c21a60d0b169745563ee06"||r.protocol.typeHash!=="0x4eacaf9b1a120d2bfd99f26fcedfdcfe6ef116484e9b478b0a104a872316e034"||!/^0x[0-9a-f]{64}$/i.test(campaignTypeId))notFound();
 return <CampaignReviewersWorkspace campaignTypeId={campaignTypeId.toLowerCase()}/>;
}
