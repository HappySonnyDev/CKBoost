"use client";
import {useMemo,useState} from "react";
import Link from "next/link";
import {ccc} from "@ckb-ccc/connector-react";
import {usePublicTipping} from "@/lib/revamp/use-public-tipping";
import {useAdminTipping} from "@/lib/revamp/use-admin-tipping";
import {formatRewardAmount} from "@/lib/revamp/admin-rewards-model";
import type {AdminTipHistory} from "@/lib/revamp/admin-tipping-model";
import type {PersonalTipEvent} from "@/lib/revamp/personal-tip-transactions";
import {CommunityModal,ContributorIdentity,CopyWallet,shortWallet} from "./community-shared";
import {ContributorRichText} from "./contributor-rich-text";
import {RevampSiteShell} from "./site-shell";
import {RevampButton} from "./ui";
import {FigmaIcon} from "./figma-icon";
import {CommunityTipStatus,TipRewardAmounts} from "./public-tipping";
import {TipRejectionModal} from "./tip-rejection";
import {DirectTipModal} from "./personal-tip";
import common from "./public-community.module.css";
import styles from "./public-tipping.module.css";

const eventTitle={created:"Proposal submitted",approved:"Approved and published",endorsed:"Proposal endorsed",granted:"Community tip paid out",rejected:"Proposal rejected",resubmitted:"Proposal resubmitted"};
type Event={at:number;id:string;proposal?:AdminTipHistory;personal?:PersonalTipEvent};
const date=(at:number)=>new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",hour:"2-digit",minute:"2-digit",hour12:false}).format(at);
export function PublicTipDetail({tipId}:{tipId:string}){
 const state=usePublicTipping(tipId),review=useAdminTipping({tipId}),{open}=ccc.useCcc(),[tipping,setTipping]=useState(false),[direct,setDirect]=useState<import("@/lib/revamp/public-leaderboard-model").PublicContributor|null>(null),[event,setEvent]=useState<Event|null>(null),[approve,setApprove]=useState(false),[reject,setReject]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null);
 const row=state.selected,recipient=row?state.people.get(row.recipient.lockHash):null,proposer=row?state.people.get(row.proposer.lockHash):null,own=Boolean(row&&row.proposer.lockHash===state.account.lockHash),canTip=Boolean(row?.status==="endorsing"&&recipient?.lockHash!==state.account.lockHash);
 const events=useMemo<Event[]>(()=>[...(state.history??[]).map(e=>({at:e.at,id:e.id,proposal:e} as Event)),...(state.personalTips??[]).map(e=>({at:e.at,id:e.id,personal:e} as Event))].sort((a,b)=>b.at-a.at||a.id.localeCompare(b.id)),[state.history,state.personalTips]);
 const personalTotals=useMemo(()=>{const totals=new Map<string,bigint>();for(const e of state.personalTips??[])if(e.memo.sender===state.account.lockHash)totals.set(e.memo.assetId,(totals.get(e.memo.assetId)??0n)+BigInt(e.memo.amount));return [...totals].map(([id,amount])=>{const asset=state.assets.find(a=>a.id===id);return asset?`${formatRewardAmount(amount,asset.decimals)} ${asset.symbol}`:`${amount} base units`;});},[state.personalTips,state.account.lockHash,state.assets]);
 function addTip(){if(!state.account.isConnected){open();return;}setTipping(true);}
 return <RevampSiteShell><main id="revamp-main" className={common.main}><div className={common.body}><nav className={styles.breadcrumb} aria-label="Breadcrumb"><Link prefetch={false} href="/revamp/tipping">Tipping</Link><span>›</span><span>{row?.title??"Proposal"}</span></nav><header className={styles.detailHeading}><h1>{row?.title??"Tip proposal"}</h1><p>Contribution, community reward and endorsement progress</p></header>{state.loading&&<p className={common.notice} role="status">Loading proposal…</p>}{state.peopleError&&<p className={common.error} role="alert">{state.peopleError.message} <button type="button" onClick={()=>void state.refresh()}>Retry contributor</button></p>}{state.error&&<p className={common.error} role="alert">{state.error.message} <button type="button" onClick={()=>void state.refresh()}>Retry</button></p>}{!state.loading&&!state.error&&!row&&<p className={common.notice}>This proposal is unavailable in the current protocol.</p>}
 {row&&<div className={styles.detailColumns}><article className={styles.proposal}><div className={styles.statusBar}><CommunityTipStatus row={row}/>{row.expiresAt&&<time>Expires {new Intl.DateTimeFormat("en-US",{timeZone:"UTC",month:"short",day:"numeric",year:"numeric",hour:"2-digit",minute:"2-digit",hour12:false}).format(row.expiresAt)} UTC</time>}</div><div className={styles.proposalBody}>
 {row.rejectionReason&&<div className={styles.reason}><strong>Reason for rejection</strong>{row.rejectionReason}</div>}{row.status==="pending"&&<p>Pending platform admin review. This proposal will appear publicly after approval.</p>}
 <section>{row.data.metadata.contribution_type_tags.some(t=>!t.startsWith("ckboost:"))&&<h2>{row.data.metadata.contribution_type_tags.find(t=>!t.startsWith("ckboost:"))}</h2>}<p>{row.summary}</p></section><div className={styles.people}><div><p>Proposed by</p>{proposer?<ContributorIdentity person={proposer} own={proposer.lockHash===state.account.lockHash} onTip={p=>setDirect(p)}/>:<span title={row.proposer.lockHash}>{row.proposer.name??"Anonymous"}</span>}</div><div><p>Recipient</p>{recipient?<ContributorIdentity person={recipient} own={recipient.lockHash===state.account.lockHash} onTip={p=>setDirect(p)}/>:<span title={row.recipient.lockHash}>{row.recipient.name??"Anonymous"}</span>}</div></div>
 {row.data.metadata.long_description && <section><h2>Contribution</h2><div className={styles.contribution}>{state.descriptionLoading?<p role="status">Loading contribution…</p>:state.descriptionError?<p className={common.error} role="alert">The contribution could not be loaded. <button type="button" onClick={()=>void state.retryDescription()}>Retry</button></p>:<ContributorRichText content={state.description||"No full description provided."}/>}</div></section>}
 <section className={styles.requested}><h2>Requested community tip</h2><TipRewardAmounts rewards={row.rewards}/></section>
 {own&&row.status==="rejected"&&<div className={styles.reviewActions}><RevampButton asChild><Link prefetch={false} href={`/revamp/tipping/${row.id}/edit`}>Edit and resubmit</Link></RevampButton></div>}
 {review.canApprove&&["pending","endorsing"].includes(row.status)&&!row.supporters.includes(state.account.lockHash as ccc.Hex)&&<div className={styles.reviewActions}><RevampButton onClick={()=>setApprove(true)}>{row.status==="pending"?"Approve proposal":"Endorse proposal"}</RevampButton>{state.isAdmin&&row.status==="pending"&&<RevampButton variant="secondary" onClick={()=>setReject(true)}>Reject proposal</RevampButton>}</div>}
 {error&&<p className={common.error} role="alert">{error}</p>}</div></article><aside className={styles.detailAside}><section className={styles.personal}><div><h2>Personal tip</h2><p>{row.status==="granted"?"Community rewards have been paid out. You can still send a direct tip from the contributor’s profile.":row.status==="pending"?"Personal tips open after platform approval.":row.status==="rejected"?"This proposal was rejected.":row.status==="expired"?"This proposal has expired.":personalTotals.length?`You’ve tipped ${recipient?.name??"this recipient"} ${personalTotals.join(" and ")}.`:"Send CKB or a supported UDT directly to this recipient."}</p></div>{canTip&&<RevampButton variant="secondary" onClick={addTip}>{personalTotals.length?"Add another tip":"Add personal tip"}</RevampButton>}{state.personalError&&<p className={common.error}>Personal tip history unavailable. <button type="button" onClick={()=>void state.refresh()}>Retry</button></p>}</section><section className={styles.history}><h2>Proposal history</h2>{state.historyLoading&&<p className={common.note} role="status">Loading confirmed history…</p>}{state.historyError&&<p className={common.error} role="alert">{state.historyError.message} <button type="button" onClick={()=>void state.refresh()}>Retry history</button></p>}{events.map(item=>{const e=item.proposal,actor=e?.actorLockHash??item.personal?.memo.sender,person=actor?state.people.get(actor):null;return <div className={styles.event} key={item.id}><button type="button" onClick={()=>setEvent(item)}><span className={styles.eventIcon} data-kind={e?.kind??"personal"}>{e?.kind==="rejected"?"×":e?.kind==="granted"?<FigmaIcon name="trophy" size={18}/>:<img src={`/assets/revamp/${e?.kind==="approved"?"tip-event-approved.svg":e?.kind==="endorsed"?"tip-event-endorsement.svg":e?"admin-tip-edit.svg":"tip-event-personal.svg"}`} width="18" height="18" alt=""/>}</span><span><strong>{e?eventTitle[e.kind]:"Personal tip sent"}</strong><small>{item.personal&&(()=>{const a=state.assets.find(a=>a.id===item.personal!.memo.assetId);return `${a?`${formatRewardAmount(item.personal!.memo.amount,a.decimals)} ${a.symbol}`:`${item.personal!.memo.amount} base units`} from `;})()}{person?.name??(actor?shortWallet(actor):"Actor unavailable")}</small></span><time>{date(item.at)}</time></button></div>;})}{!state.historyLoading&&!events.length&&!state.historyError&&<p className={common.note}>No confirmed events yet.</p>}</section></aside></div>}
 </div></main>{tipping&&recipient&&state.scope&&<DirectTipModal scope={state.scope} recipient={recipient} proposalId={row!.id} onClose={()=>setTipping(false)} onConfirmed={()=>void state.refresh()}/>} {direct&&state.scope&&<DirectTipModal scope={state.scope} recipient={direct} onClose={()=>setDirect(null)} onConfirmed={()=>void state.refresh()}/>} {event&&<CommunityModal title={event.proposal?eventTitle[event.proposal.kind]:"Personal tip sent"} onClose={()=>setEvent(null)}><div className={common.modalText}><p>{date(event.at)}</p>{event.personal&&<><p>{(()=>{const a=state.assets.find(a=>a.id===event.personal!.memo.assetId);return a?`${formatRewardAmount(event.personal!.memo.amount,a.decimals)} ${a.symbol}`:`${event.personal!.memo.amount} base units`;})()}</p><p>From {state.people.get(event.personal.memo.sender)?.name??shortWallet(event.personal.memo.sender)}</p><p>To {state.people.get(event.personal.memo.recipient)?.name??shortWallet(event.personal.memo.recipient)}</p>{event.personal.memo.message&&<p>{event.personal.memo.message}</p>}</>}{event.proposal?.data&&<><p>{event.proposal.data.metadata.contribution_title}</p><p>{event.proposal.kind==="rejected"?event.proposal.data.status.slice(9):`${event.proposal.data.supporter_lock_hashes.length} recorded approvals`}</p></>}</div><a className={common.textLink} href={`https://pudge.explorer.nervos.org/transaction/${event.proposal?.transactionHash??event.personal?.transactionHash}`} target="_blank" rel="noopener noreferrer">View transaction</a></CommunityModal>}
 {reject&&row&&state.scope&&<TipRejectionModal scope={state.scope} row={row} onClose={()=>setReject(false)} onConfirmed={()=>void state.refresh()}/>}
 {approve && row && review.canApprove && (
   <CommunityModal title={row.status === "pending" ? "Approve proposal" : "Endorse proposal"} onClose={() => setApprove(false)} busy={busy}>
     <div className={`${common.modalText} ${styles.approvalSummary}`}>
       <p>{row.title}</p>
       <p>Recipient:<br />{row.recipient.address ?? row.recipient.lockHash}</p>
       <TipRewardAmounts rewards={row.rewards} />
       <p>{row.supporters.length} / {row.requiredApprovals} recorded approvals. Community rewards are paid only when all approvals and funding checks pass.</p>
     </div>
     {error && <p className={common.error} role="alert">{error}</p>}
     <div className={common.modalActions}>
       <RevampButton loading={busy} onClick={() => {
         if (busy) return;
         setBusy(true);
         setError(null);
         void review.approve(row).then(() => {
           setApprove(false);
           void state.refresh();
         }, e => setError(e instanceof Error ? e.message : String(e))).finally(() => setBusy(false));
       }}>
         Continue to wallet
       </RevampButton>
     </div>
   </CommunityModal>
 )}</RevampSiteShell>;
}
