"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAdminTabSession } from "./admin-tab-session";
import { ccc } from "@ckb-ccc/connector-react";
import { useProtocol } from "@/lib/providers/protocol-provider";
import { usePendingTransactions } from "@/lib/providers/pending-transaction-provider";
import { useNostr, DEFAULT_NOSTR_RELAYS } from "@/lib/providers/nostr-provider";
import { currentDeployment } from "@/lib/ckb/current-deployment";
import { getDiscoveryReadClient } from "./discovery-read-client";
import { makeProfileReadScope, withProfileDeadline, type ProfileReadScope } from "./profile-model";
import { assertRewardsAdmin, readAdminAchievements, readAdminAchievementUsers, readAdminRewardsAssets, validateActivityBonus, type AdminRewardPeriod } from "./admin-rewards-model";
import { readAdminClaimProvenance } from "./admin-rewards-provenance";
import { readAdminRewardPeriods, saveAdminRewardPeriod } from "./admin-registry-service";
import { confirmAdminActivityBonus, saveAdminActivityBonus, type ActivityBonusReceipt } from "./admin-rewards-transactions";
import type { RewardsOperation, RewardsResource } from "@/components/revamp/admin-rewards";

const objects=new WeakMap<object,number>();let nextObject=1;
function objectId(value:object|undefined){if(!value)return 0;const existing=objects.get(value);if(existing)return existing;const id=nextObject++;objects.set(value,id);return id;}
const message=(error:unknown)=>error instanceof Error?error.message:"Rewards & Recognition could not be loaded.";
function resource<T>(query:{data:T|undefined;isPending:boolean;isFetching:boolean;error:Error|null},enabled:boolean):RewardsResource<T>{return{data:enabled&&!query.error?query.data??null:null,loading:enabled&&(query.isPending||query.isFetching),error:enabled&&query.error?message(query.error):null};}
const idle:RewardsOperation={phase:"idle",transactionHash:null,error:null};

export function useAdminRewards({tab="achievements",achievementId=null,periodId=null,formOnly=false}:{tab?:"achievements"|"leaderboard";achievementId?:string|null;periodId?:string|null;formOnly?:boolean}={}){
  const signer=ccc.useSigner(),{client:walletClient,signerInfo,open}=ccc.useCcc();
  const protocol=useProtocol(),{nostr}=useNostr(),{confirmationTarget}=usePendingTransactions(),queries=useQueryClient();
  const [revision,setRevision]=useState(0);
  const [bonusStates,setBonusStates]=useState<Record<string,{operation:RewardsOperation;receipt?:ActivityBonusReceipt}>>({});
  const [periodStates,setPeriodStates]=useState<Record<string,{period:AdminRewardPeriod;operation:RewardsOperation}>>({});
  const busy=useRef(new Set<string>()),bonusPending=useRef(new Map<string,ActivityBonusReceipt>());
  const periodAttempts=useRef(new Map<string,{period:AdminRewardPeriod;hash:ccc.Hex;status:"pending"|"verified"|"complete"}>());
  const mounted=useRef(true);
  useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;};},[]);
  const configuration=useMemo(()=>{try{const network=currentDeployment.getCurrentNetwork();return{network,client:getDiscoveryReadClient(network),error:null};}catch(error){return{network:null,client:null,error:message(error)};}},[walletClient]);
  const cell=protocol.protocolCell,protocolKey=cell?`${cell.cellOutput.type?.hash()}:${cell.outPoint.txHash}:${cell.outPoint.index}:${ccc.hashCkb(cell.outputData)}`:"pending";
  const tabSession=useAdminTabSession();
  const sessionKey=[objectId(tabSession??undefined),objectId(signer),objectId(signerInfo),objectId(walletClient),objectId(configuration.client??undefined),configuration.network,protocolKey,revision].join(":");
  const session=useRef(sessionKey);session.current=sessionKey;
  useEffect(()=>tabSession?undefined:signer?.onReplaced?.(()=>setRevision(value=>value+1)),[tabSession,signer,revision]);
  const scopeEnabled=Boolean(signer&&cell&&!protocol.isLoading&&!protocol.error&&configuration.client);
  const rootKey=["revamp-admin-rewards",sessionKey] as const;
  const scopeQuery=useQuery<ProfileReadScope,Error>({queryKey:[...rootKey,"scope"],enabled:scopeEnabled,retry:false,staleTime:30_000,refetchOnWindowFocus:true,
    queryFn:({signal})=>withProfileDeadline(async()=>{if(!signer||!cell||!configuration.client||!configuration.network)throw new Error("Connect an administrator wallet and load the protocol.");const address=await signer.getRecommendedAddressObj();if(session.current!==sessionKey)throw new Error("The wallet or protocol changed.");return makeProfileReadScope(configuration.client,cell,address,configuration.network);},signal,12_000)});
  const scope=scopeEnabled&&!scopeQuery.error?scopeQuery.data??null:null;
  let allowed=false;try{if(scope){assertRewardsAdmin(scope);allowed=true;}}catch{/* A role label is never authorization. */}
  const error=protocol.error??configuration.error??(scopeQuery.error?message(scopeQuery.error):null);
  const access=!signer?"disconnected":error?"error":!scope?"checking":allowed?"allowed":"denied";
  const key=[...rootKey,scope?.protocolHash??null,scope?.lockHash??null] as const;
  const operationKey=scope?`${scope.network}:${scope.protocolHash}:${scope.lockHash}`:"unresolved";
  // The same Signer can change its recommended address without being replaced.
  // Keep attempts by owner, but invalidate old callbacks even across A → B → A.
  const formSession=useMemo(()=>({key:`${sessionKey}:${operationKey}`}),[sessionKey,operationKey]);
  const current=useRef({sessionKey,scope,signer,allowed,formSession});current.current={sessionKey,scope,signer,allowed,formSession};
  const periodState=allowed?periodStates[operationKey]:undefined;
  const bonusState=allowed?bonusStates[operationKey]:undefined;
  async function guard(captured=current.current){
    if(!captured.scope||!captured.signer||!captured.allowed||current.current.sessionKey!==captured.sessionKey||current.current.signer!==captured.signer)throw new Error("The administrator wallet or protocol changed.");
    const hash=(await captured.signer.getRecommendedAddressObj()).script.hash().toLowerCase();
    if(current.current.sessionKey!==captured.sessionKey||hash!==captured.scope.lockHash.toLowerCase()){if(current.current.sessionKey===captured.sessionKey)setRevision(value=>value+1);throw new Error("The wallet account changed. Reload Rewards & Recognition.");}
    assertRewardsAdmin(captured.scope);
  }
  const definitions=useQuery({queryKey:[...key,"achievements"],enabled:allowed&&!formOnly,retry:false,staleTime:30_000,refetchOnWindowFocus:false,
    queryFn:({signal})=>withProfileDeadline(async signal=>{const captured=current.current;await guard(captured);const result=await readAdminAchievements(scope!,signal);await guard(captured);return result;},signal)});
  const achievements=resource(definitions,allowed&&!formOnly);
  const achievement=achievements.data?(achievementId?achievements.data.find(row=>row.id===achievementId)??null:achievements.data[0]??null):null;
  const registry=useQuery({queryKey:[...key,"periods"],enabled:allowed,retry:false,staleTime:30_000,refetchOnWindowFocus:false,
    queryFn:({signal})=>withProfileDeadline(async signal=>{const captured=current.current;await guard(captured);const result=await readAdminRewardPeriods(scope!,signal);await guard(captured);return result;},signal)});
  const periodList=resource(registry,allowed),periods:RewardsResource<AdminRewardPeriod[]>={...periodList,data:periodList.data?.available?periodList.data.periods:null};
  const period=periods.data?(periodId?periods.data.find(row=>row.id===periodId)??null:periods.data[0]??null):null;
  const assetsQuery=useQuery({queryKey:[...key,"assets"],enabled:allowed,retry:false,staleTime:30_000,refetchOnWindowFocus:false,
    queryFn:async()=>{const captured=current.current;await guard(captured);const assets=await readAdminRewardsAssets(scope!);await guard(captured);return assets;}});
  const receiverQuery=useQuery({queryKey:[...key,"claim-users",definitions.dataUpdatedAt],enabled:Boolean(allowed&&achievements.data?.some(row=>row.claims.length)),retry:false,staleTime:30_000,refetchOnWindowFocus:false,
    queryFn:({signal})=>withProfileDeadline(async signal=>{const captured=current.current;await guard(captured);const result=await readAdminAchievementUsers(scope!,achievements.data!,signal);await guard(captured);return result;},signal)});
  const metadataQuery=useQuery({queryKey:[...key,"metadata",achievement?.id,achievement?.metadataNeventId],enabled:Boolean(allowed&&tab==="achievements"&&achievement?.metadataNeventId),retry:false,staleTime:60_000,refetchOnWindowFocus:false,
    queryFn:({signal})=>withProfileDeadline(async()=>{const captured=current.current;await guard(captured);const {fetchNeventWithCache}=await import("@/lib/nostr/browser-fetch");const result=await fetchNeventWithCache({nostr,neventId:achievement!.metadataNeventId,configuredRelays:DEFAULT_NOSTR_RELAYS});await guard(captured);if(result.event.content.length>65_536)throw new Error("The achievement description exceeds the supported size.");let content=result.event.content;try{const payload=JSON.parse(content);if(typeof payload.description_html==="string")content=payload.description_html;else if(typeof payload.content==="string")content=payload.content;else throw new Error("The achievement description format is unavailable.");}catch(error){if(content.trim().startsWith("{"))throw error;}return content;},signal,12_000)});
  const proofQuery=useQuery({queryKey:[...key,"claim-provenance",achievement?.id,achievement?.cell.outPoint.txHash],enabled:Boolean(allowed&&tab==="achievements"&&achievement?.claims.length),retry:false,staleTime:60_000,refetchOnWindowFocus:false,
    queryFn:({signal})=>withProfileDeadline(async signal=>{const captured=current.current;await guard(captured);const result=await readAdminClaimProvenance(scope!,achievement!,signal);await guard(captured);return result;},signal,22_000)});
  async function onSaveBonus(days:string,points:string){
    if(!mounted.current||current.current.formSession!==formSession||!current.current.allowed)throw new Error("The administrator wallet or protocol changed.");
    if(busy.current.has(`bonus:${operationKey}`))throw new Error("An activity bonus update is already in progress.");
    const values=validateActivityBonus(days,points),captured=current.current,stable=operationKey,pending=bonusPending.current.get(stable);
    if(bonusState?.receipt&&pending?.transactionHash!==bonusState.receipt.transactionHash)throw new Error("This receipt has already been checked. Reopen activity bonus settings.");
    if(pending&&(pending.seconds!==values.seconds.toString()||pending.points!==values.points.toString()))throw new Error("Confirm the previous activity bonus update before saving different values.");
    busy.current.add(`bonus:${stable}`);
    const publish=(operation:RewardsOperation)=>{
      const receipt=bonusPending.current.get(stable);
      setBonusStates(previous=>({...previous,[stable]:{operation,receipt}}));
    };
    try{
      publish({phase:pending?"confirming":"preparing",transactionHash:pending?.transactionHash??null,error:null});
      await guard(captured);
      if(pending)await confirmAdminActivityBonus(captured.scope!,captured.signer!,pending,()=>guard(captured),confirmationTarget);
      else await saveAdminActivityBonus({scope:captured.scope!,signer:captured.signer!,days,points,isCurrent:()=>guard(captured),confirmationTarget,
        onBroadcast:receipt=>{bonusPending.current.set(stable,receipt);},
        onStage:stage=>publish({phase:stage==="wallet"?"signing":stage,transactionHash:bonusPending.current.get(stable)?.transactionHash??null,error:null})
      });
      const receipt=bonusPending.current.get(stable);bonusPending.current.delete(stable);
      publish({phase:"confirmed",transactionHash:receipt?.transactionHash??pending?.transactionHash??null,error:null});
      // The confirmed receipt is authoritative even if the subsequent UI refresh fails.
      try{await protocol.refreshProtocolData();}catch{setRevision(value=>value+1);}
    }catch(error){publish({phase:"error",transactionHash:bonusPending.current.get(stable)?.transactionHash??null,error:message(error)});throw error;}finally{busy.current.delete(`bonus:${stable}`);}
  }
  async function updatePeriod(value:AdminRewardPeriod,confirmOnly?:ccc.Hex){
    const captured=current.current,stable=operationKey,requestKey=`period:${stable}`;
    const checkSession=()=>{
      if(!mounted.current || current.current.formSession!==formSession || !current.current.allowed)
        throw new Error("The administrator wallet or protocol changed.");
    };
    const checkOwner=async()=>{checkSession();await guard(captured);checkSession();};
    checkSession();
    if(busy.current.has(requestKey))throw new Error("A reward period update is already in progress.");
    const attempt=periodAttempts.current.get(stable);
    if(!confirmOnly&&attempt)throw new Error("Check the original reward period transaction first.");
    busy.current.add(requestKey);
    function publish(operation:RewardsOperation){
      // A late rejection must resolve the original account's busy state without
      // replacing an operation started by the newly connected administrator.
      setPeriodStates(previous=>({...previous,[stable]:{period:value,operation}}));
    }
    try{
      publish({phase:confirmOnly?"confirming":"preparing",transactionHash:confirmOnly??null,error:null});
      await checkOwner();
      const result=attempt?.status==="verified"?{transactionHash:attempt.hash}:await saveAdminRewardPeriod(captured.scope!,captured.signer!,value,checkOwner,{
        confirmOnly,
        onStage(stage){
          publish({phase:stage==="wallet"?"signing":stage,transactionHash:periodAttempts.current.get(stable)?.hash??confirmOnly??null,error:null});
        },
        onPending(hash){
          periodAttempts.current.set(stable,{period:value,hash,status:"pending"});
          publish({phase:confirmOnly?"confirming":"submitting",transactionHash:hash,error:null});
        }
      });
      const original=periodAttempts.current.get(stable);
      if(original && original.hash!==result.transactionHash)throw new Error("The confirmed transaction does not match the saved period.");
      // The service has proven the transaction and cleared its receipt. If the
      // wallet changes now, resume only the owner check, never the write.
      const verified={period:value,hash:result.transactionHash as ccc.Hex};
      periodAttempts.current.set(stable,{...verified,status:"verified"});
      await checkOwner();
      periodAttempts.current.set(stable,{...verified,status:"complete"});
      publish({phase:"confirmed",transactionHash:result.transactionHash,error:null});
      void queries.invalidateQueries({queryKey:[...key,"periods"]});
      return result;
    }catch(error){
      publish({phase:"error",transactionHash:periodAttempts.current.get(stable)?.hash??null,error:message(error)});
      throw error;
    }finally{busy.current.delete(requestKey);}
  }
  async function onSavePeriod(value:AdminRewardPeriod){return updatePeriod(value);}
  async function onCheckPeriod(){
    const pending=periodAttempts.current.get(operationKey);
    if(!pending||pending.status==="complete")throw new Error("No saved reward period transaction was found.");
    const result=await updatePeriod(pending.period,pending.hash);
    return {...result,periodId:pending.period.id};
  }
  return{scopeKey:formSession.key,access:access as "checking"|"disconnected"|"denied"|"allowed"|"error",accessError:error,tab,achievement,period,achievements,periods,
    registryAvailable:periodList.data?.available??null,registryUnavailableReason:periodList.data?.available===false?periodList.data.unavailableReason:null,
    registryLoading:periodList.loading,registryError:periodList.error,assets:resource(assetsQuery,allowed),
    metadata:resource(metadataQuery,Boolean(allowed&&tab==="achievements"&&achievement?.metadataNeventId)),provenance:resource(proofQuery,Boolean(allowed&&tab==="achievements"&&achievement?.claims.length)),users:resource(receiverQuery,Boolean(allowed&&achievements.data?.some(row=>row.claims.length))),
    currentLockHash:scope?.lockHash??null,network:configuration.network??"testnet",
    bonusDays:bonusState?.receipt ? (BigInt(bonusState.receipt.seconds)/86400n).toString()
      : scope&&BigInt(scope.protocol.protocol_config.streak_bonus_interval)%86400n===0n?(BigInt(scope.protocol.protocol_config.streak_bonus_interval)/86400n).toString():"",
    bonusPoints:bonusState?.receipt?.points??(scope?BigInt(scope.protocol.protocol_config.streak_bonus_amount).toString():""),
    bonusOperation:bonusState?.operation??idle,periodOperation:periodState?.operation??idle,periodInput:periodState?.period??null,
    onSaveBonus,onSavePeriod,onCheckPeriod,onConnect:open,onRetryAccess:()=>{setRevision(value=>value+1);void protocol.refreshProtocolData().catch(()=>{});},
    // Configuration reads have independent query state. Retrying them must not
    // change the identity/session key used by the form's draft and period id.
    onRetryConfiguration:()=>{if(allowed){void registry.refetch();void assetsQuery.refetch();}},
    onRetryAchievements:()=>{if(allowed)void definitions.refetch();},onRetryPeriods:()=>{if(allowed)void registry.refetch();},onRetryMetadata:()=>{if(allowed&&achievement?.metadataNeventId)void metadataQuery.refetch();},onRetryProvenance:()=>{if(allowed&&achievement?.claims.length)void proofQuery.refetch();},
  };
}
