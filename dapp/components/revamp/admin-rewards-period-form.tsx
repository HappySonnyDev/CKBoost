"use client";
import { SigningProgress } from "./signing-progress";

import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import {Breadcrumb} from "./breadcrumb";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { creationDateInput } from "@/lib/revamp/creation-content";
import { CreationDateTimeField } from "./creation-schedule";
import { RevampButton, RevampInput, RevampSelect } from "./ui";
import { formatRewardAmount, newAdminRewardPeriodDraft, parseRewardAmount, validateAdminRewardPeriod, validateRewardPool, type AdminRewardPeriod, type AdminRewardPeriodDraft, type AdminRewardsAsset, type AdminRewardValidation, type RewardPoolDraft, type AdminRewardPool } from "@/lib/revamp/admin-rewards-model";
import type { RewardsOperation, RewardsResource } from "./admin-rewards";
import styles from "./admin-rewards.module.css";

export interface AdminRewardPeriodFormProps {
  scopeKey:string;access:"checking"|"disconnected"|"denied"|"allowed"|"error";accessError:string|null;
  assets:RewardsResource<AdminRewardsAsset[]>;registryAvailable:boolean|null;registryUnavailableReason:string|null;registryLoading:boolean;registryError:string|null;
  periodInput?:AdminRewardPeriod|null;
  onCheckConfirmation?:()=>Promise<{periodId:string;transactionHash:string}>;
  operation:RewardsOperation;onSave:(period:AdminRewardPeriod)=>Promise<{transactionHash:string}>;onRetry:()=>void;onRetryConfiguration:()=>void;onConnect:()=>void;
}
export function AdminRewardPeriodForm(props:AdminRewardPeriodFormProps){
  return <ScopedPeriodForm key={props.scopeKey} {...props}/>;
}

function draftForPool({asset,totalAmount,tiers}:AdminRewardPool):RewardPoolDraft {
  return {
    assetId:asset.id,totalAmount:formatRewardAmount(totalAmount,asset.decimals),
    shares:tiers.map(tier=>formatRewardAmount(BigInt(tier.shareBps),2)) as RewardPoolDraft["shares"],
  };
}

function draftForPeriod(period?:AdminRewardPeriod|null):AdminRewardPeriodDraft {
  if(!period)return newAdminRewardPeriodDraft();
  const {name,timeZone,eligibility}=period;
  return {
    name,timeZone,...draftForPool(period),additionalPools:period.additionalPools?.map(draftForPool),
    start:creationDateInput(period.startAtMs/1000,timeZone),end:creationDateInput(period.endAtMs/1000,timeZone),
    minimumPoints:eligibility.minimumPoints,minimumApprovedQuests:String(eligibility.minimumApprovedQuests),
    verification:eligibility.verification
  };
}

function ScopedPeriodForm(props:AdminRewardPeriodFormProps){
  const router=useRouter(),uid=useId(),form=useRef<HTMLFormElement>(null),periodId=useRef("");
  const [draft,setDraft]=useState<AdminRewardPeriodDraft>(()=>draftForPeriod(props.periodInput)),[errors,setErrors]=useState<AdminRewardValidation>({}),[submitError,setSubmitError]=useState<string|null>(null);
  const request = useRef<symbol|null>(null);
  const draftVersion = useRef(0);
  // Keep unsaved amounts local to this wallet's form. Unselected options never enter the transaction.
  const amounts = useRef(new Map<string,string>());
  const {phase,transactionHash} = props.operation;
  const waiting = phase==="preparing" || phase==="signing" || phase==="submitting" || phase==="confirming";
  const canCheck = phase==="error" && Boolean(transactionHash);
  const busy = waiting || phase==="confirmed" || Boolean(transactionHash);
  useEffect(()=>{
    periodId.current=`period-${Array.from(crypto.getRandomValues(new Uint8Array(16)),byte=>byte.toString(16).padStart(2,"0")).join("")}`;
    return ()=>{request.current=null;};
  },[]);
  const assets=props.assets.data??[];
  const pools:RewardPoolDraft[]=[draft,...draft.additionalPools??[]];
  const unused=assets.find(a=>!pools.some(pool=>pool.assetId===a.id));
  const assetOptions=assets.map(({id,symbol})=>{
    const duplicate=assets.some(other=>other.id!==id && other.symbol===symbol);
    const identity=id==="ckb"?"native":`${id.slice(0,8)}…${id.slice(-6)}`;
    return {value:id,label:duplicate?`${symbol} · ${identity}`:symbol};
  });
  const configurationPending=props.registryLoading||props.registryAvailable===null&&!props.registryError;
  const configurationReady=props.registryAvailable===true&&!props.registryLoading&&!props.registryError&&!props.assets.loading&&!props.assets.error;
  const configurationError=props.registryError??props.assets.error??(props.registryAvailable===false?props.registryUnavailableReason??"Reward period storage is not configured for this protocol.":null);
  function change<K extends keyof AdminRewardPeriodDraft>(key:K,value:AdminRewardPeriodDraft[K]){
    draftVersion.current++;
    setDraft({...draft,[key]:value});
    setErrors(old=>{const next={...old};delete next[key];return next;});
  }
  function changePools(additionalPools:RewardPoolDraft[]){
    change("additionalPools",additionalPools);
    setErrors(old=>Object.fromEntries(Object.entries(old).filter(([field])=>!field.startsWith("pool"))));
  }
  function addPool(){
    if(!unused || busy)return;
    const pool={assetId:unused.id,totalAmount:amounts.current.get(unused.id)??"",shares:newAdminRewardPeriodDraft().shares};
    changePools([...draft.additionalPools??[],pool]);
    requestAnimationFrame(()=>document.getElementById(uid+"-pool"+(pools.length-1)+"-totalAmount")?.focus());
  }
  function updatePool(index:number,patch:Partial<RewardPoolDraft>){
    const previous=pools[index],updated={...previous,...patch};
    if(updated.assetId!==previous.assetId){
      amounts.current.set(previous.assetId,previous.totalAmount);
      updated.totalAmount=amounts.current.get(updated.assetId)??"";
    }
    const prefix=index ? `pool${index-1}-` : "";
    draftVersion.current++;
    setDraft(index ? {...draft,additionalPools:draft.additionalPools?.map((pool,i)=>i===index-1?updated:pool)} : {...draft,...updated});
    setErrors(old=>{
      const next={...old};
      const {errors:pool}=validateRewardPool(updated,assets);
      for(const field of ["assetId","totalAmount","shares",...updated.shares.map((_,i)=>`share${i}`)]){
        const id=prefix+field;
        if(!old[id])continue;
        if(pool[field] && !(field==="totalAmount" && patch.assetId && !updated.totalAmount))next[id]=pool[field];
        else delete next[id];
      }
      return next;
    });
  }
  async function submit(event?:FormEvent){
    event?.preventDefault();
    // Only the explicit confirmation control can recheck an existing attempt.
    const recheck = !event && canCheck && props.onCheckConfirmation;
    if(request.current || (!recheck && (busy || !event)))return;
    if(!recheck && !configurationReady){if(configurationError)setSubmitError(configurationError);return;}
    const token=Symbol();
    request.current=token;
    setSubmitError(null);
    const current=()=>request.current===token;
    let navigating=false;
    try{
      let id:string;
      if(recheck){
        const result=await recheck();
        if(result.transactionHash!==transactionHash)throw new Error("The confirmed transaction does not match the saved period.");
        id=result.periodId;
      }else{
        const version=draftVersion.current;
        const result=await validateAdminRewardPeriod(draft,assets,periodId.current);
        if(!current() || version!==draftVersion.current)return;
        setErrors(result.errors);
        if(!result.period){
          requestAnimationFrame(()=>form.current?.querySelector<HTMLElement>("[aria-invalid='true']")?.focus());
          return;
        }
        id=result.period.id;
        await props.onSave(result.period);
      }
      if(!current())return;
      router.push(`/revamp/admin/rewards?${new URLSearchParams({tab:"leaderboard",period:id})}`);
      navigating=true;
    }catch(error){
      if(current())setSubmitError(error instanceof Error?error.message:"The reward period could not be saved.");
    }finally{
      if(current() && !navigating)request.current=null;
    }
  }
  const error=(key:string)=>errors[key]?<p id={`${uid}-${key}-error`} className={styles.fieldError} role="alert">{errors[key]}</p>:null;
  const input=(key:"name"|"minimumPoints"|"minimumApprovedQuests",label:string,required=false)=><div className={styles.field}><label htmlFor={`${uid}-${key}`}>{label}{required&&<> <span className={styles.required}>*</span></>}</label><RevampInput id={`${uid}-${key}`} name={key} value={draft[key]} disabled={busy} inputMode={key==="name"?"text":"decimal"} aria-invalid={Boolean(errors[key])} aria-describedby={errors[key]?`${uid}-${key}-error`:undefined} onChange={event=>change(key,event.target.value)}/>{error(key)}</div>;
  function poolFields(pool:RewardPoolDraft,index:number){
    const prefix=index ? `pool${index-1}-` : "";
    const label=assetOptions.find(option=>option.value===pool.assetId)?.label;
    const choices=assetOptions.filter(option=>option.value===pool.assetId || !pools.some(other=>option.value===other.assetId));
    const key=prefix+"totalAmount",labelId=uid+"-"+key;
    return <div className={styles.formRow}>
      <div className={styles.field}>
        <label>Reward asset{index ? " "+(index+1) : ""}</label>
        <RevampSelect label={index ? "Reward asset "+(index+1) : "Reward asset"} value={pool.assetId}
          disabled={busy||props.assets.loading} options={choices} onValueChange={assetId=>{
            // Removing another selector can reset the native form control.
            if(assetId!==pool.assetId && choices.some(choice=>choice.value===assetId))updatePool(index,{assetId});
          }}/>
        {error(prefix+"assetId")}
      </div>
      <div className={styles.field}>
        <label htmlFor={labelId}>Total prize pool{index ? " · "+(label??(index+1)) : ""} <span className={styles.required}>*</span></label>
        <RevampInput id={labelId} name={key} value={pool.totalAmount} disabled={busy} inputMode="decimal"
          aria-invalid={Boolean(errors[key])} aria-describedby={errors[key]?labelId+"-error":undefined}
          onChange={event=>updatePool(index,{totalAmount:event.target.value})}/>{error(key)}
      </div>
    </div>;
  }
  function distribution(pool:RewardPoolDraft,index:number){
    const prefix=index ? `pool${index-1}-` : "";
    const asset=assets.find(a=>a.id===pool.assetId);
    const label=assetOptions.find(option=>option.value===pool.assetId)?.label??"Unknown asset";
    function preview(tier:number){
      if(!asset)return "—";
      try{
        const total=parseRewardAmount(pool.totalAmount,asset.decimals),share=parseRewardAmount(pool.shares[tier],2);
        if(total*share%10000n || share>10000n)return "—";
        return formatRewardAmount(total*share/10000n,asset.decimals)+" "+asset.symbol;
      }catch{return "—";}
    }
    return <section className={styles.distribution} key={index}>
      {index>0 && poolFields(pool,index)}
      <div className={styles.poolTitle}>
        <h2>Reward tiers{pools.length>1 ? " · "+label : ""}</h2>
        {index===0 && unused && <button className={styles.retry} type="button" disabled={busy || !configurationReady} onClick={addPool}>Add asset</button>}
        {index>0 && <button className={styles.retry} type="button" disabled={busy} aria-label={"Remove "+label}
          onClick={()=>changePools(draft.additionalPools!.filter((_,i)=>i!==index-1))}>Remove</button>}
      </div>
      <div className={styles.tableScroll}>
        <table className={styles.formTiers} aria-label={label+" reward tiers"}>
          <thead><tr><th scope="col">Rank</th><th scope="col">Share</th><th scope="col">Reward</th></tr></thead>
          <tbody>{["1st place","2nd place","3rd place","4th–10th, combined"].map((rank,i)=>{
            const key=prefix+"share"+i;
            return <tr key={rank}><td>{rank}</td><td><div className={styles.shareField}>
              <RevampInput aria-label={(index ? label+" " : "")+rank+" share (%)"} inputMode="decimal" value={pool.shares[i]} disabled={busy}
                aria-invalid={Boolean(errors[key])} aria-describedby={errors[key]?uid+"-"+key+"-error":undefined}
                onChange={event=>{
                  const shares=[...pool.shares] as RewardPoolDraft["shares"];
                  shares[i]=event.target.value.replace(/%$/,"");
                  updatePool(index,{shares});
                }}/>
              {pool.shares[i] && <span aria-hidden="true" className={styles.shareSuffix}><span>{pool.shares[i]}</span>%</span>}
            </div>{error(key)}</td><td>{preview(i)}</td></tr>;
          })}</tbody>
        </table>
      </div>{error(prefix+"shares")}
    </section>;
  }
  return <main id="revamp-main" className={styles.formPage}>
    <Breadcrumb parents={[{label:"Platform admin", href:"/revamp/admin"}, {label:"Rewards & Recognition", href:"/revamp/admin/rewards?tab=leaderboard"}]} current={"New reward period"} />
    <h1>New reward period</h1>
    {props.access!=="allowed"?<section className={styles.notice} role="status"><p>{props.accessError??(props.access==="checking"?<LoadingSkeleton label="Checking administrator access…"/>:props.access==="disconnected"?"Connect your administrator wallet.":"Only current platform administrators can create reward periods.")}</p>{props.access==="disconnected"?<RevampButton onClick={props.onConnect}>Connect wallet</RevampButton>:props.access!=="checking"&&<button className={styles.retry} onClick={props.onRetry}>Retry access</button>}</section>:<form ref={form} className={styles.periodForm} onSubmit={event=>void submit(event)} noValidate>
      {(configurationPending||props.assets.loading||configurationError)&&<div className={styles.notice} role="status"><p>{configurationError??(configurationPending?<LoadingSkeleton label="Checking reward period storage…"/>:<LoadingSkeleton label="Loading reward assets…"/>)}</p><p>Your entries are kept while configuration loads or is retried. Nothing is saved until its transaction confirms.</p>{configurationError&&<button className={styles.retry} type="button" onClick={props.onRetryConfiguration}>Retry configuration</button>}</div>}
      <section className={styles.formBasics} aria-label="Period schedule and reward asset">{input("name","Period name",true)}
      <div className={styles.formRow}>{(["start","end"] as const).map(key=>{
        const label=key==="start"?"Start time":"End time", inputId=`${uid}-${key}`;
        return <div key={key} className={styles.field} data-invalid={Boolean(errors[key])}>
          <label htmlFor={inputId}>{label} <span className={styles.required}>*</span></label>
          <CreationDateTimeField inputId={inputId} errorId={errors[key]?`${inputId}-error`:undefined}
            twoDigitHour label={label} value={draft[key]} timeZone={draft.timeZone}
            disabled={busy} onChange={value=>change(key,value)}/>
          {error(key)}
        </div>;
      })}</div>
      {poolFields(draft,0)}</section>
      {pools.map(distribution)}
      {pools.length>1 && <p className={styles.scopeNote}>One leaderboard, {pools.length} reward assets. Save all pools together. After the period ends, publish each asset separately using the same final rankings.</p>}
      <section className={styles.eligibility}><h2>Eligibility</h2><div className={styles.formRow}>{input("minimumPoints","Minimum points")}{input("minimumApprovedQuests","Approved quests")}</div><div className={styles.field}><label>Account verification</label><RevampSelect label="Account verification" value={draft.verification} disabled={busy} options={[{value:"none",label:"Not required"},{value:"telegram",label:"Required · Telegram verified"},{value:"manual",label:"Required · Manually verified"},{value:"any",label:"Required · Telegram or Manual"}]} onValueChange={value=>change("verification",value as AdminRewardPeriodDraft["verification"])}/>{error("verification")}</div></section>
      {!waiting && (submitError||props.operation.error) &&
        <p className={styles.error} role="alert">{submitError??props.operation.error}</p>}
      {canCheck && <>
        <p className={styles.scopeNote}>Transaction <code>{transactionHash}</code></p>
        <p className={styles.notice} role="status">Check the saved transaction. No new signature is needed.</p>
      </>}
      {(waiting || phase==="confirmed") && <SigningProgress title="Add reward period"
        stage={phase==="signing"?"wallet":phase} txHash={transactionHash??undefined}
        detail={phase==="confirmed" ? "Reward period confirmed. Opening the period…" :
          phase==="confirming" ? "Waiting for six confirmations. No further signature is needed." :
          phase==="signing" ? "Confirm the reward period in your wallet. Your form will be kept if it fails." : undefined}/>}
      <div className={styles.actions}>
        {!busy && <RevampButton variant="secondary" asChild>
          <Link prefetch={false} href="/revamp/admin/rewards?tab=leaderboard">Cancel</Link>
        </RevampButton>}
        {canCheck ? <RevampButton type="button" disabled={!props.onCheckConfirmation}
          onClick={()=>void submit()}>Check confirmation</RevampButton> :
          <RevampButton type="submit" loading={waiting} disabled={busy||!configurationReady}>
            {phase==="confirming" ? "Waiting for confirmation" : phase==="confirmed" ? "Period confirmed" : "Add reward period"}
          </RevampButton>}
      </div>
    </form>}
  </main>;
}
