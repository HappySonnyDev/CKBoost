"use client";
import {useEffect,useMemo,useState} from "react";
import {usePathname,useSearchParams} from "next/navigation";
import {useAdminCampaigns} from "@/lib/revamp/use-admin-campaigns";
import {useAdminCampaignsApproval} from "@/lib/revamp/use-admin-campaigns-approval";
import {adminCampaignQueryString,parseAdminCampaignQuery,type AdminCampaignQuery} from "@/lib/revamp/admin-campaigns-model";
import {getDiscoveryStatus} from "@/lib/revamp/campaign-discovery";
import {useEarlyPublications} from "@/lib/revamp/use-early-publications";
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

  const rows = data.campaigns.data;
  const pendingIds = approval.pending.map(receipt=>receipt.campaignId).join(",");
  const candidates = useMemo(() => {
    const pending = new Set(pendingIds.split(","));
    return rows?.flatMap(row => row.status !== "under-review" && row.status !== "rejected" &&
      row.endAt != null && !pending.has(row.id) ? [{id:row.id, cell:row.record.cell, endAt:row.endAt}] : []) ?? [];
  }, [rows, pendingIds]);
  const scope = data.access === "allowed" ? data.scope : null;
  const states = useEarlyPublications(candidates, scope?.client, scope?.protocolCell);
  // Only the schedule changes as the clock advances. Retain the verified
  // rejection and its reason instead of re-decoding without the registry.
  const campaigns = {...data.campaigns, data:rows?.map(row => {
    if (row.status === "under-review" || row.status === "rejected" || row.startAt == null || row.endAt == null) return row;
    return {...row, status:getDiscoveryStatus({
      startDate:row.startAt, endDate:row.endAt, earlyPublication:states.get(row.id),
    }, now)};
  }) ?? null};
  return <AdminSectionShell title="Campaigns" description="Review and manage campaigns across the platform." activeTab="campaigns">
    {data.access === "allowed" && <AdminCampaignApprovalStatus approval={approval} network={data.scope?.network}/>}
    <AdminCampaignsWorkspace access={data.access} error={data.error} campaigns={campaigns} query={query}
      onQueryChange={changeQuery} onConnect={data.onConnect} onRetry={data.reload}
      onApprove={row => {void approval.preview(row.record);}} writeUnavailableReason={approval.writeUnavailableReason}
      approvingId={approval.busy ? approval.operation?.campaignId : approval.pending.length || approval.plan ? "pending" : null}/>
  </AdminSectionShell>;
}
