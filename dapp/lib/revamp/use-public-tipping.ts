"use client";
import {useMemo,useEffect,useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {ccc} from "@ckb-ccc/connector-react";
import {usePublicProtocol} from "./use-public-protocol";
import {useHeaderAccount} from "./use-header-account";
import {readPublicContributors} from "./public-leaderboard-model";
import {readPublicTips,readProtocolTip,readProtocolTipPool,readProtocolTipHistory,buildProtocolTipRows,legacyTipSettings} from "./admin-tipping-model";
import {readProtocolAdminRegistry} from "./admin-registry-service";
import {readPersonalTipHistory,personalTipAssets} from "./personal-tip-transactions";
import {resolvePublicWallet} from "./public-wallet";
import {withProfileDeadline} from "./profile-model";
import {useTippingDescription} from "./use-tipping-description";
import {tippingVerificationHref} from "./qa-telegram";
import {canViewTip} from "./tip-review-queue";
import {useTipDeadline} from "./use-tip-deadline";

type VerificationStatus = "disconnected" | "checking" | "error" | "unverified" | "verified";

export function usePublicTipping(tipId?:string){
 const protocol=usePublicProtocol(),scope=protocol.scope,account=useHeaderAccount({protocolCell:scope?.protocolCell??null}),[clock,setNow]=useState(Date.now);
 // Only the detail page renders a countdown. Lists refresh at the actual deadline.
 useEffect(()=>{if(!tipId)return;const timer=setInterval(()=>setNow(Date.now()),30_000);return()=>clearInterval(timer);},[tipId]);
 const key=["revamp-public-tipping",scope?.network,scope?.protocolHash,scope?.protocolCell.outPoint.txHash],enabled=Boolean(scope);
 const records=useQuery({queryKey:[...key,"records",tipId??"all"],enabled,retry:false,staleTime:30_000,refetchOnWindowFocus:true,
  queryFn:context=>tipId?readProtocolTip(scope!,tipId,context.signal):withProfileDeadline(active=>readPublicTips(scope!,active),undefined,60_000)});
 const registry=useQuery({queryKey:[...key,"registry"],enabled,retry:false,staleTime:30_000,refetchOnWindowFocus:true,
  queryFn:()=>withProfileDeadline(active=>readProtocolAdminRegistry(scope!,active),undefined,120_000)});
 const people=useQuery({queryKey:[...key,"people"],enabled,retry:false,staleTime:60_000,refetchOnWindowFocus:false,
  queryFn:()=>withProfileDeadline(active=>readPublicContributors(scope!,active),undefined,60_000)});
 const pool=useQuery({queryKey:[...key,"pool"],enabled,retry:false,staleTime:30_000,refetchOnWindowFocus:true,
  queryFn:()=>withProfileDeadline(active=>readProtocolTipPool(scope!,active),undefined,60_000)});
 // A proposal can expire while the records or their active policy are loading.
 const now=Math.max(clock,records.dataUpdatedAt,registry.dataUpdatedAt);
 const built=useMemo(()=>{
   try {
     if(!scope||!records.data||!registry.isSuccess)return {rows:null,error:null};
     const settings=registry.data?.data?.tipping;
     const rows=buildProtocolTipRows(scope,records.data,settings??legacyTipSettings(scope),people.data,now);
     return {rows,error:null};
   } catch(e) {return {rows:null,error:e instanceof Error?e:new Error(String(e))};}
 },[scope,records.data,registry.isSuccess,registry.data,people.data,now]);
 useTipDeadline(built.rows,setNow);
 const viewer=account.isConnected?account.lockHash:null;
 const isAdmin=Boolean(scope&&viewer&&scope.protocol.protocol_config.admin_lock_hash_vec.some(h=>ccc.hexFrom(h)===viewer));
 const rows=useMemo(()=>built.rows?.filter(row=>canViewTip(row,viewer,isAdmin))??null,[built.rows,viewer,isAdmin]);
 const selected=tipId?rows?.find(r=>r.id===tipId)??null:null;
 const missing=selected?[...new Set([selected.recipient.lockHash,selected.proposer.lockHash])].filter(h=>!people.data?.has(h)):[];
 const resolved=useQuery({queryKey:[...key,"wallet-preimages",...missing],enabled:Boolean(scope&&selected&&people.data&&missing.length),retry:false,staleTime:300_000,refetchOnWindowFocus:false,queryFn:({signal})=>Promise.all(missing.map(h=>resolvePublicWallet(scope!,h,signal)))});
 const contributors=useMemo(()=>new Map([...(people.data??new Map()),...(resolved.data??[]).map(p=>[p.lockHash,p] as const)]),[people.data,resolved.data]);
 const recipient=selected?contributors.get(selected.recipient.lockHash)??null:null;
 const description=useTippingDescription(selected?.data.metadata.long_description);
 const history=useQuery({queryKey:[...key,"history",selected?.id,selected?.cell.outPoint.txHash],enabled:Boolean(scope&&selected),retry:false,staleTime:60_000,refetchOnWindowFocus:false,queryFn:({signal})=>withProfileDeadline(active=>readProtocolTipHistory(scope!,selected!,active),signal,60_000)});
 const personal=useQuery({queryKey:[...key,"personal",recipient?.lockHash,tipId],enabled:Boolean(scope&&recipient&&tipId),retry:false,staleTime:30_000,refetchOnWindowFocus:false,queryFn:({signal})=>withProfileDeadline(active=>readPersonalTipHistory(scope!,recipient!.lock,active),signal,120_000)});
 // Cached names remain useful for public rows, but a failed or incomplete
 // profile check is neither evidence of verification nor a reason to enrol.
 const verificationStatus: VerificationStatus = !account.isConnected ? "disconnected"
   : protocol.error || (!account.lockHash && account.error) ? "error"
   : !scope || !account.lockHash || people.isFetching ? "checking"
   : people.isError ? "error"
   : !people.data ? "checking"
   : people.data.get(account.lockHash)?.telegram ? "verified" : "unverified";
 const verificationHref=useMemo(()=>verificationStatus==="unverified" && typeof window!=="undefined"
   ? tippingVerificationHref(window.location.origin,account.lockHash,scope) : null,
   [verificationStatus,account.lockHash,scope]);
 async function retryVerification() {
   if (protocol.error || !scope) await protocol.refresh();
   else if (!account.lockHash) account.refresh();
   else await people.refetch({cancelRefetch:false});
 }
 return {scope,account,now,rows,selected,people:contributors,pool:pool.data??null,poolLoading:pool.isPending,poolError:pool.error,registry:registry.data??null,
  // A click can arrive before an overdue background timer runs. Re-evaluate the
  // same rows locally without requesting fresh data or reopening a wallet.
  recheckDeadlines:()=>setNow(Date.now()),
  verificationHref,verificationStatus,retryVerification,
  isAdmin,verifiedTelegram:verificationStatus==="verified",assets:scope?personalTipAssets(scope):[],
  loading:protocol.loading||enabled&&(records.isPending||registry.isPending),error:protocol.error??records.error??registry.error??built.error,peopleError:people.error??resolved.error,settingsError:registry.error,
  history:history.data??null,historyLoading:Boolean(selected&&history.isPending),historyError:history.error,
  description:description.data??null,localDescription:description.local,descriptionLoading:Boolean(selected&&description.isPending),descriptionError:description.error,retryDescription:description.refetch,
  personalTips:personal.data?.filter(e=>e.memo.proposalId===tipId)??null,personalLoading:Boolean(recipient&&personal.isPending),personalError:personal.error,
  refresh:async()=>{await protocol.refresh();await Promise.all([records.refetch(),registry.refetch(),people.refetch(),pool.refetch(),...(missing.length?[resolved.refetch()]:[]),...(selected?[history.refetch()]:[]),...(recipient && tipId?[personal.refetch()]:[])]);}};
}
