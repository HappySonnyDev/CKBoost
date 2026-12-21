"use client";
import {useEffect,useState} from "react";
import {usePathname,useSearchParams} from "next/navigation";
import {useAdminCampaigns} from "@/lib/revamp/use-admin-campaigns";
import {useAdminCampaignsApproval} from "@/lib/revamp/use-admin-campaigns-approval";
import {adminCampaignQueryString,adminCampaignRows,parseAdminCampaignQuery,type AdminCampaignQuery} from "@/lib/revamp/admin-campaigns-model";
import {AdminSectionShell} from "./admin-section-shell";
import {AdminCampaignsWorkspace} from "./admin-campaigns";
import {AdminCampaignApprovalStatus} from "./admin-campaigns-approval-status";
export function AdminCampaignsPage() {
  const data = useAdminCampaigns(), approval = useAdminCampaignsApproval(data);
  const pathname = usePathname(), params = useSearchParams().toString();
  const [query, setQuery] = useState(() => parseAdminCampaignQuery(new URLSearchParams(params)));
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  // Restore external navigation without replaying a slower router render
  // over newer keystrokes in this controlled input.
  useEffect(() => {
    function restore() {
      const restored = parseAdminCampaignQuery(new URLSearchParams(window.location.search));
      setQuery(current => adminCampaignQueryString(current) === adminCampaignQueryString(restored) ? current : restored);
    }
    restore();
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [params]);
  function changeQuery(next: AdminCampaignQuery) {
    const updated = {...next, search:next.search.slice(0, 200)};
    setQuery(updated);
    window.history.replaceState(null, "", pathname + "?" + adminCampaignQueryString(updated));
  }

  let campaigns = data.campaigns;
  try {
    if (data.scope && data.campaigns.data) campaigns = {...campaigns,
      data:adminCampaignRows(data.scope, data.campaigns.data.map(row => row.record), now)};
  } catch { /* Retain the last validated rows. */ }
  return <AdminSectionShell title="Campaigns" description="Review and manage campaigns across the platform." activeTab="campaigns">
    {data.access === "allowed" && <AdminCampaignApprovalStatus approval={approval} network={data.scope?.network}/>}
    <AdminCampaignsWorkspace access={data.access} error={data.error} campaigns={campaigns} query={query}
      onQueryChange={changeQuery} onConnect={data.onConnect} onRetry={data.reload}
      onApprove={row => {void approval.preview(row.record);}} writeUnavailableReason={approval.writeUnavailableReason}
      approvingId={approval.busy ? approval.operation?.campaignId : approval.pending.length || approval.plan ? "pending" : null}/>
  </AdminSectionShell>;
}
