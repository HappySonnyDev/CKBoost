"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { creationDateInput } from "@/lib/revamp/creation-content";
import { CreationDateTimeField } from "./creation-schedule";
import { RevampButton, RevampInput, RevampSelect } from "./ui";
import { formatRewardAmount, newAdminRewardPeriodDraft, parseRewardAmount, validateAdminRewardPeriod, validateRewardPool, type AdminRewardPeriod, type AdminRewardPeriodDraft, type AdminRewardsAsset, type AdminRewardValidation } from "@/lib/revamp/admin-rewards-model";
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

function draftForPeriod(period?:AdminRewardPeriod|null):AdminRewardPeriodDraft {
  if(!period)return newAdminRewardPeriodDraft();
  const {name,timeZone,eligibility,asset,tiers}=period;
  return {
    name,timeZone,assetId:asset.id,totalAmount:formatRewardAmount(period.totalAmount,asset.decimals),
    start:creationDateInput(period.startAtMs/1000,timeZone),end:creationDateInput(period.endAtMs/1000,timeZone),
    shares:tiers.map(tier=>formatRewardAmount(BigInt(tier.shareBps),2)) as AdminRewardPeriodDraft["shares"],
    minimumPoints:eligibility.minimumPoints,minimumApprovedQuests:String(eligibility.minimumApprovedQuests),
    verification:eligibility.verification
  };
}

function ScopedPeriodForm(props:AdminRewardPeriodFormProps){
  const router=useRouter(),uid=useId(),form=useRef<HTMLFormElement>(null),periodId=useRef("");
  const [draft,setDraft]=useState<AdminRewardPeriodDraft>(()=>draftForPeriod(props.periodInput)),[errors,setErrors]=useState<AdminRewardValidation>({}),[submitError,setSubmitError]=useState<string|null>(null);
  const request = useRef<symbol|null>(null);
  const draftVersion = useRef(0);
  // Keep unsaved amounts local to this wallet's form. Only the selected asset is submitted.
  const amounts = useRef(new Map<string,string>());
  const {phase,transactionHash} = props.operation;
  const waiting = phase==="preparing" || phase==="signing" || phase==="confirming";
  const canCheck = phase==="error" && Boolean(transactionHash);
  const busy = waiting || phase==="confirmed" || Boolean(transactionHash);
  useEffect(()=>{
    periodId.current=`period-${Array.from(crypto.getRandomValues(new Uint8Array(16)),byte=>byte.toString(16).padStart(2,"0")).join("")}`;
    return ()=>{request.current=null;};
  },[]);
  const assets=props.assets.data??[],asset=assets.find(item=>item.id===draft.assetId);
  const assetOptions=assets.map(({id,symbol})=>{
    const duplicate=assets.some(other=>other.id!==id && other.symbol===symbol);
    const identity=id==="ckb"?"native":`${id.slice(0,8)}…${id.slice(-6)}`;
    return {value:id,label:duplicate?`${symbol} · ${identity}`:symbol};
  });
  const configurationPending=props.registryLoading||props.registryAvailable===null&&!props.registryError;
  const configurationReady=props.registryAvailable===true&&!props.registryLoading&&!props.registryError&&!props.assets.loading&&!props.assets.error;
  const configurationError=props.registryError??props.assets.error??(props.registryAvailable===false?props.registryUnavailableReason??"Reward period storage is not configured for this protocol.":null);
  function change<K extends keyof AdminRewardPeriodDraft>(key:K,value:AdminRewardPeriodDraft[K]){
    const updated={...draft,[key]:value};
    if(key==="assetId" && updated.assetId!==draft.assetId){
      amounts.current.set(draft.assetId,draft.totalAmount);
      updated.totalAmount=amounts.current.get(updated.assetId)??"";
    }
    draftVersion.current++;
    setDraft(updated);
    setErrors(old=>{
      const next={...old};
      if(key==="assetId" || key==="totalAmount" || key==="shares"){
        // A base-unit error depends on the selected asset, total and percentage together.
        // Recheck the fields already flagged without reporting untouched fields on every keystroke.
        const {errors:pool}=validateRewardPool(updated,assets);
        for(const field of ["assetId","totalAmount","shares",...updated.shares.map((_,i)=>`share${i}`)]){
          if(!old[field])continue;
          if(pool[field] && !(field==="totalAmount" && key==="assetId" && !updated.totalAmount))next[field]=pool[field];
          else delete next[field];
        }
      }else delete next[key];
      return next;
    });
  }
  function preview(index:number){try{if(!asset)return"—";const total=parseRewardAmount(draft.totalAmount,asset.decimals),share=parseRewardAmount(draft.shares[index],2);if(total*share%10000n)return"—";return`${formatRewardAmount(total*share/10000n,asset.decimals)} ${asset.symbol}`;}catch{return"—";}}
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
  const input=(key:"name"|"totalAmount"|"minimumPoints"|"minimumApprovedQuests",label:string,required=false)=><div className={styles.field}><label htmlFor={`${uid}-${key}`}>{label}{required&&<> <span className={styles.required}>*</span></>}</label><RevampInput id={`${uid}-${key}`} name={key} value={draft[key]} disabled={busy} inputMode={key==="name"?"text":"decimal"} aria-invalid={Boolean(errors[key])} aria-describedby={errors[key]?`${uid}-${key}-error`:undefined} onChange={event=>change(key,event.target.value)}/>{error(key)}</div>;
  return <main id="revamp-main" className={styles.formPage}>
    <nav className={styles.breadcrumbs} aria-label="Breadcrumb">
      <Link prefetch={false} href="/revamp/admin">Platform admin</Link>
      <span aria-hidden="true" />
      <Link prefetch={false} href="/revamp/admin/rewards?tab=leaderboard">Rewards & Recognition</Link>
      <span aria-hidden="true" />
      <span aria-current="page">New reward period</span>
    </nav>
    <h1>New reward period</h1><p className={styles.formDescription}>Set the schedule, reward pool and distribution for a leaderboard period.</p>
    {props.access!=="allowed"?<section className={styles.notice} role="status"><p>{props.accessError??(props.access==="checking"?"Checking administrator access…":props.access==="disconnected"?"Connect your administrator wallet.":"Only current platform administrators can create reward periods.")}</p>{props.access==="disconnected"?<RevampButton onClick={props.onConnect}>Connect wallet</RevampButton>:props.access!=="checking"&&<button className={styles.retry} onClick={props.onRetry}>Retry access</button>}</section>:<form ref={form} className={styles.periodForm} onSubmit={event=>void submit(event)} noValidate>
      {(configurationPending||props.assets.loading||configurationError)&&<div className={styles.notice} role="status"><p>{configurationError??(configurationPending?"Checking reward period storage…":"Loading reward assets…")}</p><p>Your entries are kept while configuration loads or is retried. Nothing is saved until its transaction confirms.</p>{configurationError&&<button className={styles.retry} type="button" onClick={props.onRetryConfiguration}>Retry configuration</button>}</div>}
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
      <div className={styles.formRow}><div className={styles.field}><label>Reward asset</label><RevampSelect label="Reward asset" value={draft.assetId} disabled={busy||props.assets.loading} options={assetOptions} onValueChange={value=>change("assetId",value)}/>{error("assetId")}</div>{input("totalAmount","Total prize pool",true)}</div></section>
      <section className={styles.distribution}><h2>Reward tiers</h2>
      <div className={styles.tableScroll}><table className={styles.formTiers}><thead><tr><th scope="col">Rank</th><th scope="col">Share</th><th scope="col">Reward</th></tr></thead><tbody>{["1st place","2nd place","3rd place","4th–10th, combined"].map((label,index)=><tr key={label}><td>{label}</td><td><div className={styles.shareField}><RevampInput aria-label={`${label} share (%)`} inputMode="decimal" value={draft.shares[index]} disabled={busy} aria-invalid={Boolean(errors[`share${index}`])} aria-describedby={errors[`share${index}`]?`${uid}-share${index}-error`:undefined} onChange={event=>{const shares=[...draft.shares] as AdminRewardPeriodDraft["shares"];shares[index]=event.target.value.replace(/%$/,"");change("shares",shares);}}/>{draft.shares[index] && <span aria-hidden="true" className={styles.shareSuffix}><span>{draft.shares[index]}</span>%</span>}</div>{error(`share${index}`)}</td><td>{preview(index)}</td></tr>)}</tbody></table></div>{error("shares")}</section>
      <section className={styles.eligibility}><h2>Eligibility</h2><div className={styles.formRow}>{input("minimumPoints","Minimum points")}{input("minimumApprovedQuests","Approved quests")}</div><div className={styles.field}><label>Account verification</label><RevampSelect label="Account verification" value={draft.verification} disabled={busy} options={[{value:"none",label:"Not required"},{value:"telegram",label:"Required · Telegram verified"},{value:"manual",label:"Required · Manually verified"},{value:"any",label:"Required · Telegram or Manual"}]} onValueChange={value=>change("verification",value as AdminRewardPeriodDraft["verification"])}/>{error("verification")}</div></section>
      {!waiting && (submitError||props.operation.error) &&
        <p className={styles.error} role="alert">{submitError??props.operation.error}</p>}
      {transactionHash && <p className={styles.scopeNote}>Transaction <code>{transactionHash}</code></p>}
      {busy && <p className={styles.notice} role="status">
        {phase==="confirmed" ? "Reward period confirmed. Opening the period…" :
          canCheck ? "Check the saved transaction. No new signature is needed." :
          phase==="confirming" ? "Waiting for six confirmations. No further signature is needed." :
          phase==="preparing" ? "Checking administrator access…" :
          "Confirm the reward period in your wallet. Your form will be kept if it fails."}
      </p>}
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
