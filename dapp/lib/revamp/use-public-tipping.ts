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
import {isLocalQa, MEMBER_LOCK, QA_TELEGRAM_PAGE} from "./qa-telegram";

export function usePublicTipping(tipId?:string){
 const protocol=usePublicProtocol(),scope=protocol.scope,account=useHeaderAccount({protocolCell:scope?.protocolCell??null}),[now,setNow]=useState(Date.now());
 useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),30_000);return()=>clearInterval(timer);},[]);
 const key=["revamp-public-tipping",scope?.network,scope?.protocolHash,scope?.protocolCell.outPoint.txHash],enabled=Boolean(scope);
 const records=useQuery({queryKey:[...key,"records",tipId??"all"],enabled,retry:false,staleTime:30_000,refetchOnWindowFocus:false,queryFn:({signal})=>tipId?readProtocolTip(scope!,tipId,signal):readPublicTips(scope!,signal)});
 const registry=useQuery({queryKey:[...key,"registry"],enabled,retry:false,staleTime:30_000,refetchOnWindowFocus:false,queryFn:({signal})=>readProtocolAdminRegistry(scope!,signal)});
 const people=useQuery({queryKey:[...key,"people"],enabled,retry:false,staleTime:60_000,refetchOnWindowFocus:false,queryFn:({signal})=>readPublicContributors(scope!,signal)});
 const pool=useQuery({queryKey:[...key,"pool"],enabled,retry:false,staleTime:30_000,refetchOnWindowFocus:false,queryFn:({signal})=>readProtocolTipPool(scope!,signal)});
 const built=useMemo(()=>{try{return {rows:scope&&records.data?buildProtocolTipRows(scope,records.data,registry.data?.data?.tipping??legacyTipSettings(scope),people.data,now):null,error:null};}catch(e){return {rows:null,error:e instanceof Error?e:new Error(String(e))};}},[scope,records.data,registry.data,people.data,now]);
 const selected=tipId?built.rows?.find(r=>r.id===tipId)??null:null;
 const missing=selected?[...new Set([selected.recipient.lockHash,selected.proposer.lockHash])].filter(h=>!people.data?.has(h)):[];
 const resolved=useQuery({queryKey:[...key,"wallet-preimages",...missing],enabled:Boolean(scope&&selected&&people.data&&missing.length),retry:false,staleTime:300_000,refetchOnWindowFocus:false,queryFn:({signal})=>Promise.all(missing.map(h=>resolvePublicWallet(scope!,h,signal)))});
 const contributors=useMemo(()=>new Map([...(people.data??new Map()),...(resolved.data??[]).map(p=>[p.lockHash,p] as const)]),[people.data,resolved.data]);
 const recipient=selected?contributors.get(selected.recipient.lockHash)??null:null;
 const description=useTippingDescription(selected?.data.metadata.long_description);
 const history=useQuery({queryKey:[...key,"history",selected?.id,selected?.cell.outPoint.txHash],enabled:Boolean(scope&&selected),retry:false,staleTime:60_000,refetchOnWindowFocus:false,queryFn:({signal})=>withProfileDeadline(active=>readProtocolTipHistory(scope!,selected!,active),signal,60_000)});
 const personal=useQuery({queryKey:[...key,"personal",recipient?.lockHash,tipId],enabled:Boolean(scope&&recipient&&tipId),retry:false,staleTime:30_000,refetchOnWindowFocus:false,queryFn:({signal})=>withProfileDeadline(active=>readPersonalTipHistory(scope!,recipient!.lock,active),signal,120_000)});
 const isAdmin=Boolean(scope&&account.lockHash&&scope.protocol.protocol_config.admin_lock_hash_vec.some(h=>ccc.hexFrom(h)===account.lockHash));
 const verificationHref=useMemo(()=>account.lockHash===MEMBER_LOCK && scope?.network==="testnet" && isLocalQa()
   ? QA_TELEGRAM_PAGE : "/revamp/profile/badges", [account.lockHash,scope?.network]);
 return {scope,account,rows:built.rows,selected,people:contributors,pool:pool.data??null,poolLoading:pool.isPending,poolError:pool.error,registry:registry.data??null,
  verificationHref,
  isAdmin,verifiedTelegram:Boolean(account.lockHash&&people.data?.get(account.lockHash)?.telegram),assets:scope?personalTipAssets(scope):[],
  loading:protocol.loading||enabled&&records.isPending,error:protocol.error??records.error??built.error,peopleError:people.error??resolved.error,settingsError:registry.error,
  history:history.data??null,historyLoading:Boolean(selected&&history.isPending),historyError:history.error,
  description:description.data??null,descriptionLoading:Boolean(selected&&description.isPending),descriptionError:description.error,retryDescription:description.refetch,
  personalTips:personal.data?.filter(e=>e.memo.proposalId===tipId)??null,personalLoading:Boolean(recipient&&personal.isPending),personalError:personal.error,
  refresh:async()=>{await protocol.refresh();await Promise.all([records.refetch(),registry.refetch(),people.refetch(),pool.refetch(),...(missing.length?[resolved.refetch()]:[]),...(selected?[history.refetch(),personal.refetch()]:[])]);}};
}
