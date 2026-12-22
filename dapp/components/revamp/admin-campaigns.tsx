"use client";
import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import {approvalTriggerId} from "./admin-campaigns-approval-status";
import {useSyncExternalStore} from "react";
import Link from "next/link";
import {RevampButton, RevampSelect, RevampTag} from "./ui";
import type {TagTone} from "./tokens";
import {ADMIN_CAMPAIGN_FILTERS, ADMIN_CAMPAIGN_LABELS, adminCampaignCounts, adminCampaignDetailHref, selectAdminCampaignRows, type AdminCampaignQuery, type AdminCampaignRow, type AdminCampaignSort} from "@/lib/revamp/admin-campaigns-model";
import type {AdminResource} from "./admin-overview";
import styles from "./admin-campaigns.module.css";
export type AdminCampaignAccess = "checking" | "disconnected" | "denied" | "allowed" | "error";
export function AdminCampaignAccessState({access,error,onConnect,onRetry}:{access:AdminCampaignAccess;error?:string|null;onConnect?:()=>void;onRetry?:()=>void}) {
  return <section className={styles.access}><h2>{access==="checking"?<LoadingSkeleton label="Checking administrator access…"/>:access==="disconnected"?"Connect your administrator wallet":access==="error"?"Administrator access unavailable":"Platform administrator access required"}</h2><p>{error || (access==="disconnected"?"Connect a wallet to verify its current platform role.":access==="checking"?"Reading the current protocol permissions.":"Only current platform administrators can review and approve campaigns.")}</p>{access==="disconnected"&&onConnect&&<RevampButton onClick={onConnect}>Connect wallet</RevampButton>}{(access==="error"||access==="denied")&&onRetry&&<RevampButton variant="secondary" onClick={onRetry}>Retry access</RevampButton>}</section>;
}
export function AdminCampaignStatusTag({status}:{status:AdminCampaignRow["status"]}) {const tones:Record<AdminCampaignRow["status"],TagTone>={"under-review":"amber",rejected:"rose",active:"green",upcoming:"cyan",completed:"neutral","ending-soon":"rose"};return <RevampTag pill tone={tones[status]}>{ADMIN_CAMPAIGN_LABELS[status]}</RevampTag>;}
export function adminCampaignDate(ms:number|null,mounted:boolean,full=false) {if(ms==null)return "Unknown";if(!mounted)return "";return new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",hour:"2-digit",minute:"2-digit",hourCycle:"h23",...(full?{year:"numeric" as const,timeZoneName:"longOffset" as const}:{})}).format(ms);}
export type AdminCampaignsWorkspaceProps={access:AdminCampaignAccess;error?:string|null;campaigns:AdminResource<AdminCampaignRow[]>;query:AdminCampaignQuery;onQueryChange:(query:AdminCampaignQuery)=>void;onRetry:()=>void;onConnect?:()=>void;onApprove?:(row:AdminCampaignRow)=>void;approvingId?:string|null;writeUnavailableReason?:string|null;};
const subscribeToClient = () => () => {};
export function AdminCampaignsWorkspace(props:AdminCampaignsWorkspaceProps){
  const mounted = useSyncExternalStore(subscribeToClient, () => true, () => false);
  const rows=props.campaigns.data,counts=rows?adminCampaignCounts(rows):null,selected=selectAdminCampaignRows(rows??[],props.query);
  function patch(value:Partial<AdminCampaignQuery>){props.onQueryChange({...props.query,...value,page:value.page??1});}
  function sort(key:AdminCampaignSort){patch({sort:key,direction:props.query.sort===key&&props.query.direction==="asc"?"desc":"asc"});}
  const offset=-new Date().getTimezoneOffset(),zone=mounted?`UTC${offset<0?"-":"+"}${String(Math.floor(Math.abs(offset)/60)).padStart(2,"0")}:${String(Math.abs(offset)%60).padStart(2,"0")}`:"local";
  const empty=props.query.search?"No campaigns match your search":props.query.status==="ending-soon"?"No campaigns ending soon":props.query.status==="under-review"?"No campaigns under review":`No ${props.query.status==="all"?"":ADMIN_CAMPAIGN_LABELS[props.query.status].toLowerCase()+" "}campaigns`;
  if(props.access!=="allowed")return <AdminCampaignAccessState access={props.access} error={props.error} onConnect={props.onConnect} onRetry={props.onRetry}/>;
  return <div className={styles.workspace}>
    <dl className={styles.metrics}>
      {([["Total campaigns",counts?.total,"all"],["Under review",counts?.underReview,"under-review"],["Active",counts?.active,"active"],["Completed",counts?.completed,"completed"]] as const).map(([label,value,status])=>
        <div key={status}>
          <dt><button type="button" aria-pressed={props.query.status===status} onClick={()=>patch({status})}>{label}</button></dt>
          <dd>{value?.toLocaleString("en-US")??"—"}</dd>
        </div>)}
    </dl>
    <section className={styles.queue} aria-label="Campaign review queue" aria-busy={props.campaigns.loading}>
      <div className={styles.filters}><label className={styles.search}><span className={styles.searchIcon} aria-hidden="true"/><input type="search" aria-label="Search campaign or organizer" placeholder="Search campaign or organizer…" value={props.query.search} onChange={e=>patch({search:e.target.value})}/></label><div className={styles.statusFilter}><RevampSelect label="Campaign status" value={props.query.status} active={props.query.status !== "all"} displayValue={`Status: ${ADMIN_CAMPAIGN_LABELS[props.query.status]}`} onValueChange={value=>patch({status:value as AdminCampaignQuery["status"]})} options={ADMIN_CAMPAIGN_FILTERS.filter(status=>status!=="rejected"||props.query.status==="rejected"||rows?.some(row=>row.status==="rejected")).map(status=>({value:status,label:ADMIN_CAMPAIGN_LABELS[status]}))}/></div></div>
      {props.writeUnavailableReason&&<p className={styles.notice}>{props.writeUnavailableReason}</p>}
      {props.campaigns.error&&<div role="alert" className={styles.error}><span>{props.campaigns.error}</span><RevampButton variant="secondary" size="small" onClick={props.onRetry}>Retry campaigns</RevampButton></div>}
      {props.campaigns.loading && <LoadingSkeleton label="Loading current campaigns…" lines={rows?.length ? 1 : 6}/>}
      {(!props.campaigns.loading || !!rows?.length) && <div className={styles.results}>
        <table className={styles.table} aria-label="Campaigns">
          <colgroup>{[280,80,200,176,224,160,144].map((width,i)=><col key={i} style={{width:width/1264*100+"%"}}/>)}</colgroup>
          <thead><tr>
            {([["Name","name"],["Quests","quests"],["Created by","organizer"],[`Created at (${zone})`,"created"],[`Start time (${zone})`,"start"]] as const).map(([label,key])=>
              <th scope="col" key={key} aria-sort={props.query.sort===key?props.query.direction==="asc"?"ascending":"descending":"none"}>
                <button type="button" onClick={()=>sort(key)}>{label}<span className={styles.sort} data-direction={props.query.sort===key?props.query.direction:"none"} aria-hidden="true"/></button>
              </th>)}
            <th scope="col">Status</th><th scope="col">Actions</th>
          </tr></thead>
          <tbody>{rows&&!props.campaigns.error&&selected.rows.map(row=>{
            const href=adminCampaignDetailHref(row.id,props.query);
            return <tr key={row.id}>
              <td><Link prefetch={false} href={href} className={styles.nameLink}><strong>{row.title}</strong></Link></td>
              <td data-label="Quests">{row.questCount}</td>
              <td data-label="Created by">
                <span className={styles.organizer}>{row.organizerName}</span>
                <span className={styles.owner} title={row.ownerLockHash?`Organizer lock hash: ${row.ownerLockHash}`:"Campaign ownership could not be verified"}>
                  {row.ownerLockHash?`${row.ownerLockHash.slice(0,8)}…${row.ownerLockHash.slice(-4)}`:"Owner unavailable"}
                </span>
              </td>
              <td data-label="Created at" title={adminCampaignDate(row.createdAt,mounted,true)}>{adminCampaignDate(row.createdAt,mounted) || <LoadingSkeleton label="Loading local time…"/>}</td>
              <td data-label="Start time" title={adminCampaignDate(row.startAt,mounted,true)}>{adminCampaignDate(row.startAt,mounted) || <LoadingSkeleton label="Loading local time…"/>}</td>
              <td><AdminCampaignStatusTag status={row.status}/></td>
              <td><div className={styles.rowActions}>
                {row.status==="under-review"&&!row.pendingRejection&&props.onApprove&&<button type="button" id={approvalTriggerId(row.id)} disabled={!!props.approvingId||!!props.writeUnavailableReason}
                  title={props.writeUnavailableReason??undefined} onClick={()=>props.onApprove?.(row)}>{props.approvingId===row.id?"Checking…":"Approve"}</button>}
                <Link prefetch={false} href={href}>{row.pendingRejection?"Check rejection":"View"}</Link>
              </div></td>
            </tr>;
          })}</tbody>
        </table>
      {rows&&!props.campaigns.loading&&!props.campaigns.error&&selected.total===0&&<div className={styles.empty}><h2>{empty}</h2><button type="button" onClick={()=>patch({status:"all",search:""})}>View all campaigns</button></div>}</div>}
      {rows&&!props.campaigns.error&&selected.pages>1&&<nav className={styles.pagination} aria-label="Campaign pages"><span>{selected.total.toLocaleString("en-US")} campaigns · Page {selected.page} of {selected.pages}</span><RevampButton size="small" variant="secondary" disabled={selected.page===1} onClick={()=>patch({page:selected.page-1})}>Previous</RevampButton><RevampButton size="small" variant="secondary" disabled={selected.page===selected.pages} onClick={()=>patch({page:selected.page+1})}>Next</RevampButton></nav>}
    </section>
  </div>;
}
