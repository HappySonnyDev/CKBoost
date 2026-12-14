"use client";
import type {CreationErrors,CreationModel,CreationQuest} from "@/lib/revamp/creation-model";
import {formatCreationReward,summarizeCreationRewards,type CreationRewardAsset,type CreationRewardRow} from "@/lib/revamp/creation-rewards";
import {RevampButton,RevampInput,RevampSelect} from "./ui";
import {CreationAsset,CreationField} from "./creation-quest-editor";
import styles from "./creation-workspace.module.css";

export function CreationQuestRewards({quest,index,assets,errors,disabled,onChange}:{quest:CreationQuest;index:number;assets:CreationRewardAsset[];errors:CreationErrors;disabled:boolean;onChange:(rows:CreationRewardRow[])=>void}){
  const rows=quest.rewards??[],set=(id:number,patch:Partial<CreationRewardRow>)=>onChange(rows.map(row=>row.id===id?{...row,...patch}:row));
  return <div className={styles.fixedRewards}>
    <div className={styles.rewardHeading}><h3>Fixed token reward{rows.length>1?"s":""}</h3><span>(optional)</span></div>
    <p className={styles.caption}>Set a reward per approved submission. You can fund more submissions later.</p>
    {rows.map((row,rowIndex)=>{const key=`quest.${quest.id}.reward.${row.id}`,label=`Quest ${index+1} reward ${rowIndex+1}`;return <div className={styles.rewardRow} key={row.id}>
      <CreationField label="Reward asset" error={errors[`${key}.asset`]}><RevampSelect label={`${label} asset`} value={row.asset} disabled={disabled} options={assets.map(a=>({value:a.id,label:a.symbol}))} onValueChange={asset=>set(row.id,{asset})}/></CreationField>
      <CreationField label="Reward per approved submission" error={errors[`${key}.amount`]}><RevampInput aria-label={`${label} amount`} value={row.amount} inputMode="decimal" disabled={disabled} onChange={event=>set(row.id,{amount:event.target.value})}/></CreationField>
      <CreationField label="Submissions to fund upfront" error={errors[`${key}.count`]}><RevampInput aria-label={`${label} upfront submissions`} value={row.count} inputMode="numeric" disabled={disabled} onChange={event=>set(row.id,{count:event.target.value})}/></CreationField>
      <RevampButton variant="secondary" className={styles.removeReward} aria-label={`Remove ${label.toLowerCase()}`} disabled={disabled} onClick={()=>onChange(rows.filter(item=>item.id!==row.id))}><CreationAsset name="trash"/></RevampButton>
    </div>;})}
    <button className={styles.textButton} type="button" disabled={disabled||assets.every(asset=>rows.some(row=>row.asset===asset.id))} onClick={()=>{const available=assets.find(asset=>!rows.some(row=>row.asset===asset.id));if(available)onChange([...rows,{id:Math.max(0,...rows.map(row=>row.id))+1,asset:available.id,amount:available.id==="ckb"?"100":"1",count:"1"}]);}}><CreationAsset name="plus"/>Add token reward</button>
  </div>;
}
export function CreationFundingSummary({model,assets}:{model:CreationModel;assets:CreationRewardAsset[]}){
  const summary=summarizeCreationRewards(model.quests,assets);if(!model.quests.some(q=>q.rewards?.length))return null;
  return <section className={styles.fundingSummary} aria-label="Upfront funding">
    <h3>Upfront funding</h3>
    {summary.valid?<>
      <p className={styles.fundingTotal}>{[...summary.totals].map(([id,total])=>{const asset=assets.find(a=>a.id===id)!;return <span key={id}>{formatCreationReward(total,asset.decimals)} {asset.symbol}</span>;})}</p>
      {summary.rows.map(row=><div className={styles.fundingBreakdown} key={`${row.quest}:${row.row}`}><div><p>Quest {model.quests.findIndex(q=>q.id===row.quest)+1}</p><small>{row.count.toString()} rewards × {formatCreationReward(row.amount,row.asset.decimals)} {row.asset.symbol}</small></div><strong>{formatCreationReward(row.total,row.asset.decimals)} {row.asset.symbol}</strong></div>)}
      <p className={styles.caption}>Token-cell storage and the network fee are additional CKB costs shown by your wallet. Upfront submissions set the initial funding, not a participation limit.</p>
    </>:<p className={styles.fieldError}>Complete the reward amounts to see upfront funding.</p>}
  </section>;
}
