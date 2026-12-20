"use client";
import Link from "next/link";
import {useState} from "react";
import {AdminCampaignRejection} from "./admin-campaigns-rejection";
import {usePathname,useRouter,useSearchParams} from "next/navigation";
import {useAdminCampaigns} from "@/lib/revamp/use-admin-campaigns";
import {useAdminCampaignsApproval} from "@/lib/revamp/use-admin-campaigns-approval";
import {useAdminCampaignContent} from "@/lib/revamp/use-admin-campaigns-content";
import {adminCampaignReturnQuery} from "@/lib/revamp/admin-campaigns-model";
import {RevampSiteShell} from "./site-shell";
import {AdminSectionShell} from "./admin-section-shell";
import {AdminCampaignAccessState} from "./admin-campaigns";
import {usePublishedCampaign} from "@/lib/revamp/use-campaign-results";
import {AdminCampaignDetail} from "./admin-campaigns-detail";
import {AdminCampaignApprovalStatus} from "./admin-campaigns-approval-status";
import {RevampButton} from "./ui";
import styles from "./admin-campaigns.module.css";
export function AdminCampaignDetailPage({campaignTypeId}:{campaignTypeId:string}) {
  // A new detail route must not inherit a preview from the previous campaign.
  return <CampaignReview key={campaignTypeId} campaignTypeId={campaignTypeId}/>;
}
function CampaignReview({campaignTypeId}:{campaignTypeId:string}){const data=useAdminCampaigns(),approval=useAdminCampaignsApproval(data),content=useAdminCampaignContent(data,campaignTypeId),params=useSearchParams(),router=useRouter(),pathname=usePathname(),row=data.campaigns.data?.find(row=>row.id===campaignTypeId.toLowerCase()),backHref=`/revamp/admin/campaigns?${adminCampaignReturnQuery(params.get("from"))}`;
const [pendingReview,setPendingReview]=useState<string|null>(null);
const concluded=usePublishedCampaign(data.scope?.client, data.scope?.protocolCell,
  row?.status==="completed" ? row.record.cell : undefined, campaignTypeId);
if(data.access!=="allowed")return <AdminSectionShell title="Campaigns" description="Review and manage campaigns across the platform." activeTab="campaigns"><AdminCampaignAccessState access={data.access} error={data.error} onConnect={data.onConnect} onRetry={data.reload}/></AdminSectionShell>;
if(!row)return <AdminSectionShell title="Campaigns" description="Review and manage campaigns across the platform." activeTab="campaigns"><section className={styles.access}><h2>{data.campaigns.loading?"Loading campaign…":data.campaigns.error?"Campaign unavailable":"Campaign not found"}</h2>{data.campaigns.error&&<p role="alert">{data.campaigns.error}</p>}<RevampButton variant="secondary" onClick={data.reload}>Retry campaign</RevampButton><Link prefetch={false} href={backHref}>Return to campaigns</Link></section></AdminSectionShell>;
const version = `${data.session}:${row.record.cell.outPoint.txHash}:${row.record.cell.outPoint.index}`;
const rejectionControl = data.canReject && !approval.writeUnavailableReason && row.status==="under-review"
  ? <AdminCampaignRejection key={version} data={data} row={row} onPending={()=>setPendingReview(version)}
      disabled={approval.busy||approval.pending.length>0||!!approval.plan}/> : undefined;
return <RevampSiteShell><main id="revamp-main"><AdminCampaignDetail row={row} concluded={concluded} rejectionControl={rejectionControl} rejectionPending={pendingReview===version} rewardDisplay={content.rewardDisplay} pendingApproval={approval.pending.some(receipt=>receipt.campaignId===row.id)} backHref={backHref} tab={params.get("tab")==="quests"?"quests":"overview"} onTabChange={tab=>{const next=new URLSearchParams(params.toString());if(tab==="overview")next.delete("tab");else next.set("tab",tab);router.replace(`${pathname}?${next}`,{scroll:false});}} content={content.content} stats={content.stats} onRetryContent={content.retryContent} onRetryStats={content.retryStats} onApprove={()=>{void approval.preview(row.record);}} approvalStatus={<AdminCampaignApprovalStatus approval={approval} network={data.scope?.network} approvedCampaignId={row.status === "under-review" || row.status === "rejected" ? undefined : row.id}/>} writeUnavailableReason={approval.writeUnavailableReason} busy={approval.busy||approval.pending.length>0||!!approval.plan}/></main></RevampSiteShell>;}
