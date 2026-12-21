"use client";

import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import {CopyGroup, useCopyField} from "./copy-feedback";
import Link from "next/link";
import {badgeArtwork} from "@/lib/revamp/badge-presentation";
import * as Dialog from "@radix-ui/react-dialog";
import { RevampButton, RevampInput } from "./ui";
import { useRevampTheme } from "./theme";
import { ContributorRichText } from "./contributor-rich-text";
import { formatCampaignSchedule } from "@/lib/revamp/campaign-discovery";
import { formatRewardAmount, periodStatus, type AdminAchievement, type AdminAchievementClaim, type AdminRewardPeriod } from "@/lib/revamp/admin-rewards-model";
import {periodAssetLabel,rewardPeriodPools} from "@/lib/revamp/reward-period-pools";
import type { AdminClaimProvenance } from "@/lib/revamp/admin-rewards-provenance";
import styles from "./admin-rewards.module.css";

export interface RewardsResource<T> {data:T|null;loading:boolean;error:string|null}
export interface RewardsOperation {phase:"idle"|"preparing"|"signing"|"confirming"|"confirmed"|"error";transactionHash:string|null;error:string|null}
export interface AdminRewardsProps {
  scopeKey:string;access:"checking"|"disconnected"|"denied"|"allowed"|"error";accessError:string|null;
  tab:"achievements"|"leaderboard";achievement:AdminAchievement|null;period:AdminRewardPeriod|null;
  achievements:RewardsResource<AdminAchievement[]>;periods:RewardsResource<AdminRewardPeriod[]>;
  registryAvailable:boolean|null;registryUnavailableReason:string|null;
  settlementPanel?:ReactNode;
  metadata:RewardsResource<string>;provenance:RewardsResource<AdminClaimProvenance>;
  users:RewardsResource<Map<string,{name:string|null;address:string;lockHash:string}>>;currentLockHash:string|null;network:"mainnet"|"testnet";
  bonusDays:string;bonusPoints:string;bonusOperation:RewardsOperation;
  onSaveBonus:(days:string,points:string)=>Promise<void>;
  onConnect:()=>void;onRetryAccess:()=>void;onRetryAchievements:()=>void;onRetryPeriods:()=>void;onRetryMetadata:()=>void;onRetryProvenance:()=>void;
}
function Icon({file,close=false}:{file:string;close?:boolean}){return <span aria-hidden="true" className={styles.icon} style={{"--rewards-icon":`url('/assets/revamp/${file}.svg')`,...(close?{width:24,height:24}:{})} as CSSProperties}/>;}
function short(value: string) {
  if (value.length <= 16) return value;
  return `${value.slice(0, value.startsWith("0x") ? 8 : 4)}…${value.slice(-4)}`;
}

function ClaimTransaction({hash, name, network}: {hash:string; name:string; network:AdminRewardsProps["network"]}) {
  const {current, copy} = useCopyField(hash);
  return <>
    <span className={styles.transaction}>
      <code title={hash}>{short(hash)}</code>
      <button type="button" className={styles.iconButton} data-copied={current?.copied}
        aria-label={`Copy claim transaction ID for ${name}`} onClick={copy}>
        <Icon file={current?.copied ? "contributor-check" : "creation-copy"}/>
      </button>
      {current?.copied && <span className={styles.srOnly} role="status">Transaction ID copied.</span>}
      <a className={styles.iconButton} href={`https://${network === "testnet" ? "testnet." : ""}explorer.nervos.org/transaction/${hash}`}
        target="_blank" rel="noopener noreferrer" aria-label={`View claim transaction for ${name} on explorer`}>
        <Icon file="admin-rewards-external"/>
      </a>
    </span>
    {current && !current.copied && <span className={styles.copyError} role="alert">The transaction ID could not be copied.</span>}
  </>;
}
function href(tab:"achievements"|"leaderboard",id?:string){const params=new URLSearchParams({tab});if(id)params.set(tab==="achievements"?"achievement":"period",id);return`/revamp/admin/rewards?${params}`;}
function date(value:number|null,mounted:boolean){
  if (value == null) return "—";
  return mounted ? formatCampaignSchedule(value).replace(/, (\d):/,", 0$1:") : "";
}

function sharedOffset(times: string[]) {
  // A list may span daylight saving transitions. Keep individual offsets in that case.
  const offset = times[0]?.match(/ \(UTC[+-]\d{2}:\d{2}\)$/)?.[0];
  return offset && times.every(time => time.endsWith(offset)) ? offset : "";
}
function PeriodSchedule({period,mounted}:{period:AdminRewardPeriod;mounted:boolean}) {
  if (!mounted) return <LoadingSkeleton label="Loading local time…"/>;
  const start = date(period.startAtMs,mounted), end = date(period.endAtMs,mounted);
  const shared = sharedOffset([start, end]);
  return <div className={styles.section}>
    <h3>Schedule{shared || " (local time)"}</h3>
    <p className={styles.caption}>{shared ? start.slice(0,-shared.length) : start} - {shared ? end.slice(0,-shared.length) : end}</p>
  </div>;
}
function Notice({resource,retry}:{resource:{loading:boolean;error:string|null};retry?:()=>void}){return resource.error?<div className={styles.error} role="alert"><p>{resource.error}</p>{retry&&<button className={styles.retry} onClick={retry}>Retry</button>}</div>:resource.loading?<p className={styles.notice}><LoadingSkeleton label="Loading…" lines={3}/></p>:null;}
function Sort({label,active,direction,onClick}:{label:string;active:boolean;direction:"ascending"|"descending";onClick:()=>void}){return <button type="button" className={styles.sort} aria-pressed={active} data-direction={direction} onClick={onClick}>{label}<span className={styles.sortIcon} aria-hidden="true"/></button>;}

type ActivityBonusDialogProps = {trigger?:RefObject<HTMLButtonElement|null>;open:boolean;onOpenChange:(open:boolean)=>void;days:string;points:string;operation:RewardsOperation;onSave:(days:string,points:string)=>Promise<void>;scopeKey:string};

export function ActivityBonusDialog(props:ActivityBonusDialogProps){
  return props.open ? <ActivityBonusForm key={props.scopeKey} {...props}/> : null;
}

function ActivityBonusForm({trigger,open,onOpenChange,days:initialDays,points:initialPoints,operation,onSave}:ActivityBonusDialogProps){
  const {portalContainer}=useRevampTheme(),[days,setDays]=useState(initialDays),[points,setPoints]=useState(initialPoints),[validation,setValidation]=useState<string|null>(null);
  const busy=["preparing","signing","confirming"].includes(operation.phase),id=useId();
  const checkingReceipt=operation.phase==="error"&&!!operation.transactionHash;
  async function save(){setValidation(null);try{await onSave(days,points);}catch(error){setValidation(error instanceof Error?error.message:"The bonus could not be saved.");}}
  return <Dialog.Root open={open} onOpenChange={next=>{if(!busy)onOpenChange(next);}}><Dialog.Portal container={portalContainer??undefined}><Dialog.Overlay className={styles.overlay}/><Dialog.Content className={styles.dialog} onCloseAutoFocus={event=>{
    if (trigger?.current?.isConnected) {
      event.preventDefault();
      trigger.current.focus({preventScroll:true});
    }
  }} onEscapeKeyDown={event=>{if(busy)event.preventDefault();}} onPointerDownOutside={event=>{if(busy)event.preventDefault();}}>
    <div><div className={styles.dialogTitleRow}><Dialog.Title>Activity bonus settings</Dialog.Title><Dialog.Close className={styles.close} disabled={busy} aria-label="Close activity bonus settings"><Icon file="admin-rewards-close" close/></Dialog.Close></div><Dialog.Description className={styles.dialogDescription}>Set the interval between qualifying rewards and the points awarded for an activity bonus. Set both values to 0 to turn bonuses off.</Dialog.Description></div>
    <div className={styles.field}><label htmlFor={`${id}-days`}>Days between bonuses <span className={styles.required}>*</span></label><RevampInput id={`${id}-days`} inputMode="numeric" value={days} disabled={busy||checkingReceipt} onChange={event=>setDays(event.target.value)}/></div>
    <div className={styles.field}><label htmlFor={`${id}-points`}>Bonus points <span className={styles.required}>*</span></label><RevampInput id={`${id}-points`} inputMode="numeric" value={points} disabled={busy||checkingReceipt} onChange={event=>setPoints(event.target.value)}/></div>
    {(validation||operation.error)&&<div role="alert" className={styles.error}>{validation||operation.error}</div>}
    {operation.phase==="confirming"&&<p role="status" className={styles.notice}>Transaction submitted. Waiting for confirmation.</p>}
    {operation.transactionHash&&<p className={styles.scopeNote}>Transaction: <code>{operation.transactionHash}</code></p>}
    {operation.phase==="confirmed"&&<p role="status" className={styles.notice}>Activity bonus saved and confirmed.</p>}
    <div className={styles.actions}><RevampButton loading={busy} disabled={!checkingReceipt&&days===initialDays&&points===initialPoints} onClick={()=>void save()}>{operation.phase==="confirming"?"Confirming…":operation.phase==="preparing"?"Preparing…":operation.phase==="signing"?"Check wallet":checkingReceipt?"Check transaction":"Save"}</RevampButton></div>
  </Dialog.Content></Dialog.Portal></Dialog.Root>;
}

export function AdminRewards(props:AdminRewardsProps){
  const [settingsOpen,setSettingsOpen]=useState(false),[mounted,setMounted]=useState(false),[now,setNow]=useState(0);
  const [periodSort,setPeriodSort]=useState<"ascending"|"descending">("descending");
  const [registrySort,setRegistrySort]=useState<{key:"name"|"count"|null;direction:"ascending"|"descending"}>({key:null,direction:"ascending"});
  const [claimSort,setClaimSort]=useState<{key:"user"|"date";direction:"ascending"|"descending"}>({key:"date",direction:"descending"});
  const settingsTrigger = useRef<HTMLButtonElement>(null);
  useEffect(()=>{setMounted(true);setNow(Date.now());const timer=setInterval(()=>setNow(Date.now()),60_000);return()=>clearInterval(timer);},[]);
  useEffect(()=>{setSettingsOpen(false);},[props.scopeKey]);
  const ready=props.access==="allowed",achievement=ready?props.achievement:null,period=ready?props.period:null;
  const pools=period ? rewardPeriodPools(period) : [];
  const badges=[...(props.achievements.data??[])].sort((a,b)=>{if(!registrySort.key)return 0;const value=registrySort.key==="count"?a.claims.length-b.claims.length:a.title.localeCompare(b.title);return(registrySort.direction==="ascending"?value:-value)||a.id.localeCompare(b.id);});
  const periods=[...(props.periods.data??[])].sort((a,b)=>
    (periodSort==="ascending"?a.startAtMs-b.startAtMs:b.startAtMs-a.startAtMs)||a.id.localeCompare(b.id));
  const enrich=(claim:AdminAchievementClaim)=>({...claim,...props.users.data?.get(claim.receiverTypeHash)});
  const claims=achievement?[...achievement.claims].map(enrich).sort((a,b)=>{const value=claimSort.key==="user"?(a.name??a.address??a.receiverTypeHash).localeCompare(b.name??b.address??b.receiverTypeHash):(a.grantedAt??0)-(b.grantedAt??0);return(claimSort.direction==="ascending"?value:-value)||a.id.localeCompare(b.id);}):[];
  const dates = claims.map(claim => date(claim.grantedAt, mounted));
  const offset = sharedOffset(dates);
  const dateLabel = `Claimed${offset || " (local)"}`;
  if(!ready)return <section className={styles.emptyRegistry}><div><h2>{props.access==="disconnected"?"Connect your administrator wallet":props.access==="checking"?<LoadingSkeleton label="Checking administrator access…"/>:props.access==="denied"?"Platform administrator access required":"Administrator access unavailable"}</h2><p>{props.accessError}</p>{props.access==="disconnected"?<RevampButton onClick={props.onConnect}>Connect wallet</RevampButton>:props.access!=="checking"&&<RevampButton variant="secondary" onClick={props.onRetryAccess}>Retry access</RevampButton>}</div></section>;
  return <div className={styles.content}>
    <div className={styles.toolbar}><nav className={styles.segmented} aria-label="Recognition categories"><Link prefetch={false} href={href("achievements")} aria-current={props.tab==="achievements"?"page":undefined}>Achievements ({props.achievements.data?badges.length:"—"})</Link><Link prefetch={false} href={href("leaderboard")} aria-current={props.tab==="leaderboard"?"page":undefined}>Leaderboard ({props.registryAvailable&&props.periods.data?periods.length:"—"})</Link></nav><div className={styles.toolbarActions}>{props.tab==="leaderboard"&&<RevampButton asChild><Link prefetch={false} href="/revamp/admin/rewards/new">New reward period</Link></RevampButton>}<button ref={settingsTrigger} className={styles.settings} type="button" aria-label="Activity bonus settings" onClick={()=>setSettingsOpen(true)}><Icon file="admin-rewards-settings"/></button></div></div>
    {props.tab==="achievements"?<>
      <Notice resource={props.achievements} retry={props.onRetryAchievements}/>
      {props.achievements.data&&!badges.length?<section className={styles.emptyRegistry}><h2>No achievements yet</h2></section>:badges.length>0&&<div className={styles.workspace}>
        <aside className={styles.registry} aria-label="Published achievement registry"><table className={styles.registryTable}><thead><tr><th scope="col" aria-sort={registrySort.key==="name"?registrySort.direction:undefined}><Sort label="Achievement" active={registrySort.key==="name"} direction={registrySort.direction} onClick={()=>setRegistrySort(previous=>({key:"name",direction:previous.key==="name"&&previous.direction==="ascending"?"descending":"ascending"}))}/></th><th scope="col" aria-sort={registrySort.key==="count"?registrySort.direction:undefined}><Sort label="Claims" active={registrySort.key==="count"} direction={registrySort.direction} onClick={()=>setRegistrySort(previous=>({key:"count",direction:previous.key==="count"&&previous.direction==="ascending"?"descending":"ascending"}))}/></th></tr></thead><tbody>{badges.map(badge=><tr key={badge.id} data-selected={achievement?.id===badge.id}><td><Link prefetch={false} href={href("achievements",badge.id)} aria-current={achievement?.id===badge.id?"true":undefined}>{badge.title}</Link></td><td>{badge.claims.length}</td></tr>)}</tbody></table></aside>
        <section className={styles.detail} aria-label="Published achievement details">{achievement?<>
          <div className={styles.badgeHeading} data-compact={achievement.classification==="first-submission"}>{achievement.classification!=="other"&&<img src={badgeArtwork[achievement.classification].card} width={achievement.classification==="first-submission"?64:80} height={achievement.classification==="first-submission"?64:80} alt=""/>}<h2>{achievement.title}</h2></div>
          <div className={styles.section}>
            <h3>Description</h3>
            <Notice resource={props.metadata} retry={props.onRetryMetadata}/>
            {props.metadata.data?.trim() ? <div className={styles.description}><ContributorRichText content={props.metadata.data}/></div> :
              !props.metadata.loading && !props.metadata.error && <p>
                {achievement.classification === "other" ? "Description unavailable." : badgeArtwork[achievement.classification].description}
              </p>}
          </div>
          <div className={styles.section}><h3>Recorded claims ({achievement.claims.length})</h3><p className={styles.caption}>{achievement.claims.length?"Eligible users claim achievements from their dashboard.":"Claims appear here after eligible users claim this achievement."}</p>
            {claims.length>0&&<><Notice resource={props.provenance} retry={props.onRetryProvenance}/>{props.provenance.data?.unavailableReason&&<p className={styles.scopeNote}>{props.provenance.data.unavailableReason}</p>}{props.users.error&&<p className={styles.scopeNote}>Some profile names and wallets could not be loaded. Receiver identities remain available.</p>}
              <CopyGroup key={`${props.scopeKey}:${props.currentLockHash}:${props.network}:${achievement.id}`}>
              <div className={styles.claimTable}><table className={styles.claims}><thead><tr><th scope="col" aria-sort={claimSort.key==="user"?claimSort.direction:undefined}><Sort label="User" active={claimSort.key==="user"} direction={claimSort.direction} onClick={()=>setClaimSort(previous=>({key:"user",direction:previous.key==="user"&&previous.direction==="ascending"?"descending":"ascending"}))}/></th><th scope="col" aria-sort={claimSort.key==="date"?claimSort.direction:undefined}><Sort label={dateLabel} active={claimSort.key==="date"} direction={claimSort.direction} onClick={()=>setClaimSort(previous=>({key:"date",direction:previous.key==="date"&&previous.direction==="ascending"?"descending":"ascending"}))}/></th><th scope="col">Claim transaction ID</th></tr></thead>
                <tbody>{claims.map((claim,index)=>{const proof=props.provenance.data?.proofs.get(claim.id),name=claim.name??(claim.address?short(claim.address):short(claim.receiverTypeHash));return <tr key={claim.id}>
                  <td><div className={styles.user}><span className={styles.avatar} aria-hidden="true">{claim.name?claim.name.split(/\s+/).slice(0,2).map(part=>part[0]).join("").toUpperCase():"?"}</span><span className={styles.userText}><span><strong data-person-name title={name}>{name}</strong>{claim.lockHash&&claim.lockHash.toLowerCase()===props.currentLockHash?.toLowerCase()&&<span className={styles.you}>You</span>}</span><small title={claim.address??claim.receiverTypeHash}>{short(claim.address??claim.receiverTypeHash)}</small></span></div></td>
                  <td title={dates[index]}>
                    <span className={styles.claimLabel} aria-hidden="true">{dateLabel}</span>
                    {!mounted ? <LoadingSkeleton label="Loading local time…"/> : offset ? dates[index].slice(0, -offset.length) : dates[index]}
                  </td>
                  <td>
                    <span className={styles.claimLabel} aria-hidden="true">Claim transaction ID</span>
                    {proof ? <ClaimTransaction hash={proof.transactionHash} name={name} network={props.network}/> : <span title="The confirmed claim transaction has not been proven.">—</span>}
                  </td>
                </tr>;})}</tbody>
              </table></div>
              </CopyGroup>
            </>}
          </div>
        </>:<p className={styles.notice}>The selected published achievement is unavailable.</p>}</section>
      </div>}
    </>:<>
      <Notice resource={props.periods} retry={props.onRetryPeriods}/>
      {props.registryAvailable===false&&<div className={styles.notice} role="status"><p>{props.registryUnavailableReason??"Reward periods are not available in this environment yet."}</p><button type="button" className={styles.retry} onClick={props.onRetryPeriods}>Retry reward periods</button></div>}
      {props.registryAvailable&&props.periods.data&&!periods.length?<section className={styles.emptyRegistry}><h2>No reward periods yet</h2></section>:props.registryAvailable&&periods.length>0&&<div className={styles.workspace}>
        <aside className={styles.registry} aria-label="Leaderboard reward periods">
          <table className={`${styles.registryTable} ${styles.periodTable}`}>
            <thead><tr>
              <th scope="col" aria-sort={periodSort}>
                <Sort label="Reward period" active direction={periodSort}
                  onClick={()=>setPeriodSort(previous=>previous==="ascending"?"descending":"ascending")}/>
              </th>
              <th scope="col">Pool</th><th scope="col">Status</th>
            </tr></thead>
            <tbody>{periods.map(item=><tr key={item.id} data-selected={period?.id===item.id}>
              <td><Link prefetch={false} aria-current={period?.id===item.id?"true":undefined} href={href("leaderboard",item.id)}>{item.name}</Link></td>
              <td>{rewardPeriodPools(item).map(pool=><div key={pool.id}>
                {formatRewardAmount(pool.totalAmount,pool.asset.decimals)} {periodAssetLabel(pool.asset,rewardPeriodPools(item))}
              </div>)}</td>
              <td><span className={styles.periodStatus} data-status={mounted?periodStatus(item,now):undefined}>{mounted?periodStatus(item,now):"—"}</span></td>
            </tr>)}</tbody>
          </table>
        </aside>
        <section className={styles.detail} aria-label="Reward period details">{period?<>
          <div className={styles.periodHeading}><h2>{period.name}</h2><span className={styles.periodStatus} data-status={mounted?periodStatus(period,now):undefined}>{mounted?periodStatus(period,now):"—"}</span></div>
          <PeriodSchedule period={period} mounted={mounted}/>
          <div className={styles.section}><h3>Total rewards</h3>
            {pools.map(pool=><p key={pool.id} className={styles.prize} title={pool.asset.id}>
              {formatRewardAmount(pool.totalAmount,pool.asset.decimals)} {periodAssetLabel(pool.asset,pools)}
            </p>)}
          </div>
          {pools.map(pool=><div key={pool.id} className={`${styles.section} ${styles.allocation}`}>
            <h3>Reward allocation{pools.length>1 ? " · "+periodAssetLabel(pool.asset,pools) : ""}</h3>
            <table className={styles.tiers}>
              <thead><tr><th scope="col">Rank</th><th scope="col">Share</th><th scope="col">Reward</th></tr></thead>
              <tbody>{pool.tiers.map((tier,index)=><tr key={tier.fromRank}>
                <td>{["1st place","2nd place","3rd place","4th–10th, combined"][index]}</td>
                <td>{tier.shareBps/100}%</td>
                <td>{formatRewardAmount(BigInt(pool.totalAmount)*BigInt(tier.shareBps)/10000n,pool.asset.decimals)} {pool.asset.symbol}</td>
              </tr>)}</tbody>
            </table>
          </div>)}
          <div className={styles.section}><h3>Eligibility</h3><p className={styles.caption}>{period.eligibility.minimumPoints} {period.eligibility.minimumPoints==="1"?"point":"points"} · {period.eligibility.minimumApprovedQuests} approved {period.eligibility.minimumApprovedQuests===1?"quest":"quests"}{period.eligibility.verification!=="none"?` · ${period.eligibility.verification==="telegram"?"Telegram verified":period.eligibility.verification==="manual"?"Manually verified":"Verified account"}`:""}</p></div>
          {props.settlementPanel}
        </>:<p className={styles.notice}>The selected reward period is unavailable.</p>}</section>
      </div>}
    </>}
    <ActivityBonusDialog trigger={settingsTrigger} open={settingsOpen} onOpenChange={setSettingsOpen} days={props.bonusDays} points={props.bonusPoints} operation={props.bonusOperation} onSave={props.onSaveBonus} scopeKey={props.scopeKey}/>
  </div>;
}
