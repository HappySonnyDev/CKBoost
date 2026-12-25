"use client";

import {useEffect,useRef,useState} from "react";
import {periodAssetLabel,rewardPeriodPools} from "@/lib/revamp/reward-period-pools";
import {RevampButton,RevampSelect} from "./ui";
import styles from "./admin-rewards.module.css";
import Link from "next/link";
import type {AdminRewardPeriod} from "@/lib/revamp/admin-rewards-model";
import {useRewardPeriodSettlement} from "@/lib/revamp/use-reward-period-settlement";
import {RewardPeriodSettlement} from "./reward-period-settlement";

export function RewardPeriodSettlementContainer({period,enabled,sessionKey}:{period:AdminRewardPeriod|null;enabled:boolean;sessionKey:string}) {
  const pools=period ? rewardPeriodPools(period) : [];
  const [selected,setSelected]=useState<{scope:string;pool:string;fromReceipt?:boolean}>();
  const panel=useRef<HTMLElement>(null);
  useEffect(()=>{
    // The chosen receipt button disappears. Continue from its labelled panel.
    if(selected?.fromReceipt)panel.current?.focus();
  },[selected]);
  const pool=(selected?.scope===sessionKey && pools.find(p=>p.id===selected.pool)) || period;
  const {pendingPoolIds,...settlement}=useRewardPeriodSettlement({period:pool,enabled,sessionKey});
  if(!enabled||!period||!pool)return null;
  const labels=pools.map(p=>periodAssetLabel(p.asset,pools));
  // Two different tokens can share both the ticker and the abbreviated hash.
  const options=pools.map((p,i)=>({
    value:p.id,label:labels.indexOf(labels[i])===labels.lastIndexOf(labels[i])?labels[i]:`${labels[i]} (#${i+1})`,
  }));
  const currentLabel=options[pools.indexOf(pool)].label;
  const busy=["preparing","validating","signing","signed","broadcasting","confirming"].includes(settlement.phase);
  const selectPool=(value:string)=>setSelected({scope:sessionKey,pool:value});
  const pending=options.filter(option=>option.value!==pool.id&&pendingPoolIds?.includes(option.value));
  return <div style={{minWidth:0}}>
    {pools.length>1 && <div className={styles.poolSelection}>
      <label>Settlement asset</label>
      <RevampSelect label="Settlement asset" value={pool.id} onValueChange={selectPool} disabled={busy} options={options}/>
      {currentLabel!==pool.asset.symbol&&<p>Selected asset ID <code>{pool.asset.id}</code></p>}
      {pending.length>0&&<>
        <p>Saved transactions need confirmation. No new signature is needed.</p>
        {pending.map(option=><RevampButton key={option.value} variant="secondary" size="small" disabled={busy}
          style={{alignSelf:"flex-start",maxWidth:"100%",height:"auto",minHeight:32,whiteSpace:"normal"}}
          onClick={()=>setSelected({scope:sessionKey,pool:option.value,fromReceipt:true})}>View {option.label} transaction</RevampButton>)}
      </>}
      <p>Each asset settles in a separate transaction. The {options[0].label} settlement sets the rankings for all assets.</p>
    </div>}
    <RewardPeriodSettlement key={pool.id} {...settlement} panelRef={panel} settlementAssetLabel={pools.length>1?currentLabel:undefined}/>{!settlement.setupReady&&<p style={{fontSize:14,lineHeight:"20px",margin:"16px 0 0"}}><Link href="/revamp/admin/rewards/setup" prefetch={false} style={{color:"var(--ckb-brand-text)",textDecoration:"underline"}}>Review settlement setup</Link></p>}</div>;
}
