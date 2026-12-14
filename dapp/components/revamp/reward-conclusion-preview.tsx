"use client";
import {useState} from "react";
import type {RewardScreen} from "@/lib/revamp/reward-preview-screens";
import {blankPreviewAward,initialPreviewAwards,previewAssetOptions,previewAwardText,previewAwardTokens,previewAwardsTotal,previewAwardLabel,previewCandidates,previewQuestTitles,type PreviewAward,type PreviewAwardAsset,type PreviewQuestAwards} from "@/lib/revamp/reward-preview-model";
import {formatRewardPreviewAmount as units} from "@/lib/revamp/reward-creation";
import {RevampButton,RevampInput,RevampIcon} from "./ui";
import {RewardPreviewSelect as RevampSelect,RewardPreviewField as Field,RewardPreviewModal} from "./reward-preview-ui";
import styles from "./reward-workflow-preview.module.css";

export function RewardConclusionPreview({screen,approvedNames=previewCandidates,onClose,onConclude}:{screen:RewardScreen;approvedNames?:string[];onClose:()=>void;onConclude:(quests:PreviewQuestAwards[])=>void}){
 const key=screen.key;
 const [step,setStep]=useState(()=>key.includes("review")?3:key.includes("awards")||key.includes("network-options")?2:1);
 const [quest,setQuest]=useState(0);
 const [query,setQuery]=useState(key==="winner-search"?"Jade":"");
 const [expanded,setExpanded]=useState([0]);
 const [awards,setAwards]=useState<PreviewQuestAwards[]>(()=>{
   const data=initialPreviewAwards(screen.view==="wizard"&&key!=="winners-empty");
   if(key==="winner-one")data[0].winners=[previewCandidates[0]];
   if(key.includes("ranked"))data[0].ranked=true;
   if(key.includes("mainnet"))data[0].same.asset="ckb-mainnet";
   if(key.includes("points")){data[0].same.token=false;Object.values(data[0].placements).forEach(value=>value.token=false);}
   return data;
 });
 const total=previewAwardsTotal(awards),selected=awards.reduce((sum,item)=>sum+item.winners.length,0);
 const patchQuest=(index:number,patch:Partial<PreviewQuestAwards>)=>setAwards(previous=>previous.map((item,i)=>i===index?{...item,...patch}:item));
 const patchAward=(index:number,name:string|null,patch:Partial<PreviewAward>)=>setAwards(previous=>previous.map((item,i)=>i!==index?item:name?{...item,placements:{...item.placements,[name]:{...item.placements[name],...patch}}}:{...item,same:{...item.same,...patch}}));
 const toggle=(index:number)=>setExpanded(previous=>previous.includes(index)?previous.filter(i=>i!==index):[...previous,index]);
 const addToken=(index:number,name:string|null,award:PreviewAward)=>{if(!award.token)patchAward(index,name,{token:true,amount:"0",asset:"ckb-testnet"});else if((award.extra?.length??0)<2)patchAward(index,name,{extra:[...(award.extra??[]),{asset:"rusd",amount:"0"}]});};
 const editAward=(index:number,name:string|null,award:PreviewAward)=> <div className={styles.awardFields}>
   <Field label="Bonus Points"><RevampInput aria-label={`Quest ${index+1} ${name??"all winners"} bonus Points`} inputMode="numeric" value={award.points} onChange={event=>patchAward(index,name,{points:event.target.value})}/></Field>
   {previewAwardTokens(award).map((token,tokenIndex)=>{
     const isPrimary=award.token&&tokenIndex===0,extraIndex=tokenIndex-(award.token?1:0);
     const change=(patch:Partial<{asset:PreviewAwardAsset;amount:string}>)=>isPrimary?patchAward(index,name,patch):patchAward(index,name,{extra:award.extra?.map((value,i)=>i===extraIndex?{...value,...patch}:value)});
     return <div className={styles.tokenRow} key={tokenIndex}>
       <Field label="Reward asset"><RevampSelect label={`Quest ${index+1} ${name??"all winners"} token ${tokenIndex+1} asset`} value={token.asset} options={previewAssetOptions} defaultOpen={key.includes("network-options")&&index===0&&tokenIndex===0&&(name===null||name===awards[index].winners[0])} onValueChange={value=>change({asset:value as PreviewAwardAsset})}/></Field>
       <Field label="Amount"><RevampInput aria-label={`Quest ${index+1} ${name??"all winners"} token ${tokenIndex+1} amount`} inputMode="decimal" value={token.amount} onChange={event=>change({amount:event.target.value})}/></Field>
       <RevampButton variant="secondary" size="icon" className={styles.danger} aria-label={`Remove token ${tokenIndex+1} for Quest ${index+1} ${name??"all winners"}`} onClick={()=>isPrimary?patchAward(index,name,{token:false}):patchAward(index,name,{extra:award.extra?.filter((_,i)=>i!==extraIndex)})}><span className={styles.trash}/></RevampButton>
     </div>;
   })}
   {previewAwardTokens(award).some(token=>token.asset==="ckb-mainnet")&&<p className={styles.info}>Mainnet CKB is paid separately by the organizer. Contributors claim their Points in CKBoost.</p>}
   <RevampButton variant="secondary" size="small" disabled={previewAwardTokens(award).length>=3} onClick={()=>addToken(index,name,award)}>+ Add token award</RevampButton>
 </div>;
 return <RewardPreviewModal wide title="Conclude campaign" description={step===1?"Choose winners from approved submissions for each quest.":step===2?"Expand a quest to set bonus points and token awards.":"Expand each quest to check its awards before publishing all campaign results."} onClose={onClose}>
   <ol className={styles.steps}>{["Winners","Rewards","Review"].map((label,index)=><li key={label} data-active={step===index+1} data-complete={step>index+1}><button disabled={step<index+1} onClick={()=>setStep(index+1)}><span>{step>index+1?"✓":index+1}</span>{label}</button></li>)}</ol>
   {step===1?<div className={styles.winnerSelection}>
     <div className={styles.pills}>{previewQuestTitles.map((title,index)=><button key={title} aria-pressed={quest===index} onClick={()=>setQuest(index)}>Quest {index+1} · {index===0?"Multi-hop tutorial":"Payment receipt"}<small>{awards[index].winners.length} selected</small></button>)}</div>
     <div className={styles.search}><RevampIcon name="search"/><RevampInput aria-label="Search contributors" placeholder="Search contributors" value={query} onChange={event=>setQuery(event.target.value)}/></div>
     <div className={styles.candidates}>{approvedNames.filter(name=>name.toLowerCase().includes(query.toLowerCase())).map(name=><label key={name}><input type="checkbox" checked={awards[quest].winners.includes(name)} onChange={event=>patchQuest(quest,{winners:event.target.checked?[...awards[quest].winners,name]:awards[quest].winners.filter(value=>value!==name)})}/><span>{name}</span></label>)}{!approvedNames.some(name=>name.toLowerCase().includes(query.toLowerCase()))&&<p className={styles.empty}>No contributors match this search.</p>}</div>
   </div>:<div className={styles.awardColumns}><div className={styles.awardQuests}>{awards.map((item,index)=><section className={styles.awardQuest} key={index}>
     <button className={styles.accordion} aria-expanded={expanded.includes(index)} onClick={()=>toggle(index)}><span>{expanded.includes(index)?"▾":"▸"} Quest {index+1} · {previewQuestTitles[index]}</span><small>{item.winners.length?`${item.winners.length} winners`:"No winners"}</small></button>
     {expanded.includes(index)&&<div className={styles.awardBody}>{!item.winners.length?<p className={styles.muted}>No winners selected for this quest. No bonus rewards will be assigned.</p>:step===2?<>
       <div className={styles.radioGroup}><label><input type="radio" name={`mode-${index}`} checked={!item.ranked} onChange={()=>patchQuest(index,{ranked:false})}/>Same award for all winners</label><label><input type="radio" name={`mode-${index}`} checked={item.ranked} onChange={()=>patchQuest(index,{ranked:true})}/>Awards by placement</label></div>
       {item.ranked?item.winners.map((name,rank)=><div className={styles.rankAward} key={name}><Field label={`${rank+1}${rank===0?"st":rank===1?"nd":rank===2?"rd":"th"} place`}><RevampSelect label={`Quest ${index+1} placement ${rank+1} winner`} value={name} options={item.winners.map(value=>({value,label:value}))} onValueChange={value=>{const winners=[...item.winners],other=winners.indexOf(value);[winners[rank],winners[other]]=[winners[other],winners[rank]];patchQuest(index,{winners});}}/></Field>{editAward(index,name,item.placements[name]??blankPreviewAward())}</div>):editAward(index,null,item.same)}
     </>:<div className={styles.tableScroll}><table><thead><tr><th>Winner</th><th>Bonus points</th><th>Token awards</th></tr></thead><tbody>{item.winners.map((name,rank)=>{const award=item.ranked?item.placements[name]:item.same;return <tr key={name}><td>{item.ranked?`${rank+1}. `:""}{name}</td><td>{award.points}</td><td>{previewAwardText({...award,points:"0"}).replace(/^0 Points(?: \+ )?/,"")||"—"}</td></tr>;})}</tbody></table></div>}</div>}
   </section>)}</div><aside className={styles.awardTotal}><h3>Total quest reward bonus</h3>{total.valid?<><strong>{total.points.toLocaleString("en-US")} Points</strong>{[...total.assets].map(([asset,amount])=><strong key={asset}>{units(amount)} {previewAwardLabel(asset)}</strong>)}</>:<p className={styles.error}>Complete the highlighted reward values.</p>}{total.assets.has("ckb-mainnet")&&<p className={styles.muted}>Mainnet CKB is paid by the organizer, outside CKBoost.</p>}</aside></div>}
   {step>1&&!total.valid&&<p role="alert" className={styles.error}>{[...new Set(total.errors)].join(" ")}</p>}
   <div className={styles.modalActions}>{step>1&&<RevampButton variant="secondary" onClick={()=>setStep(step-1)}>Back</RevampButton>}<RevampButton disabled={!selected||(step>1&&!total.valid)} onClick={()=>step<3?setStep(step+1):onConclude(awards)}>{step===1?"Continue":step===2?"Review rewards":[...total.assets].some(([asset,amount])=>asset!=="ckb-mainnet"&&amount>0n)?"Fund & conclude":"Conclude campaign"}</RevampButton></div>
 </RewardPreviewModal>;
}
