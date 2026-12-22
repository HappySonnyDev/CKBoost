"use client";
import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import Link from "next/link";
import {useEffect,useState} from "react";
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
import {AdminCampaignDetail,isListedCampaign} from "./admin-campaigns-detail";
import {AdminCampaignApprovalStatus} from "./admin-campaigns-approval-status";
import {RevampButton} from "./ui";
import styles from "./admin-campaigns.module.css";
export function AdminCampaignDetailPage({campaignTypeId}:{campaignTypeId:string}) {
  // A new detail route must not inherit a preview from the previous campaign.
  return <CampaignReview key={campaignTypeId} campaignTypeId={campaignTypeId}/>;
}
function CampaignReview({campaignTypeId}:{campaignTypeId:string}){const data=useAdminCampaigns(),approval=useAdminCampaignsApproval(data),content=useAdminCampaignContent(data,campaignTypeId),params=useSearchParams(),router=useRouter(),pathname=usePathname(),row=data.campaigns.data?.find(row=>row.id===campaignTypeId.toLowerCase()),backHref=`/revamp/admin/campaigns?${adminCampaignReturnQuery(params.get("from"))}`;
const [rejecting, setRejecting] = useState<string|null>(null);
const [pendingReview,setPendingReview]=useState<string|null>(null);
const pendingApproval=approval.pending.some(receipt=>receipt.campaignId===row?.id);
const publishedCandidate=data.access==="allowed" && row && isListedCampaign(row) && !pendingApproval ? row : undefined;
const [now,setNow]=useState(Date.now);
const deadline=publishedCandidate?.endAt;
const deadlinePassed=publishedCandidate?.status==="completed" || (deadline!=null && now>=deadline);
// A pool can be concluded before the deadline. Recheck once when the open
// detail crosses it, even if neither the wallet nor campaign cell changed.
useEffect(()=>{
  if(process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA!=="1" || deadline==null || deadlinePassed) return;
  const timer=setTimeout(()=>setNow(Date.now()), Math.min(2_147_483_647, Math.max(0,deadline-Date.now())));
  return ()=>clearTimeout(timer);
},[deadline,deadlinePassed,now]);
const concluded=usePublishedCampaign(data.scope?.client, data.scope?.protocolCell,
  publishedCandidate?.record.cell, campaignTypeId, deadlinePassed);
if(data.access!=="allowed")return <AdminSectionShell activeTab="campaigns"><AdminCampaignAccessState access={data.access} error={data.error} onConnect={data.onConnect} onRetry={data.reload}/></AdminSectionShell>;
if(!row)return <AdminSectionShell activeTab="campaigns"><section className={styles.access}><h2>{data.campaigns.loading?<LoadingSkeleton label="Loading campaign…"/>:data.campaigns.error?"Campaign unavailable":"Campaign not found"}</h2>{data.campaigns.error&&<p role="alert">{data.campaigns.error}</p>}<RevampButton variant="secondary" onClick={data.reload}>Retry campaign</RevampButton><Link prefetch={false} href={backHref}>Return to campaigns</Link></section></AdminSectionShell>;
const version = `${data.session}:${row.record.cell.outPoint.txHash}:${row.record.cell.outPoint.index}`;
const rejectionControl = data.canReject && !approval.writeUnavailableReason && row.status==="under-review"
  ? <AdminCampaignRejection key={version+":"+(row.pendingRejection??"")} data={data} row={row} onPending={()=>setPendingReview(version)}
      onBusy={busy=>setRejecting(active => busy ? version : active===version ? null : active)}
      disabled={approval.busy||approval.pending.length>0||!!approval.plan}/> : undefined;
return <RevampSiteShell><main id="revamp-main"><AdminCampaignDetail row={row} concluded={concluded} rejectionControl={rejectionControl} rejectionPending={pendingReview===version || rejecting===version} rewardDisplay={content.rewardDisplay} pendingApproval={pendingApproval} backHref={backHref} tab={params.get("tab")==="quests"?"quests":"overview"} onTabChange={tab=>{const next=new URLSearchParams(params.toString());if(tab==="overview")next.delete("tab");else next.set("tab",tab);router.replace(`${pathname}?${next}`,{scroll:false});}} content={content.content} stats={content.stats} onRetryContent={content.retryContent} onRetryStats={content.retryStats} onApprove={()=>{void approval.preview(row.record);}} approvalStatus={<AdminCampaignApprovalStatus approval={approval} network={data.scope?.network} approvedCampaignId={isListedCampaign(row) ? row.id : undefined}/>} writeUnavailableReason={approval.writeUnavailableReason} busy={approval.busy||approval.pending.length>0||!!approval.plan}/></main></RevampSiteShell>;}
