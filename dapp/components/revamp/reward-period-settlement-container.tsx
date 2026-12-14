"use client";

import Link from "next/link";
import type {AdminRewardPeriod} from "@/lib/revamp/admin-rewards-model";
import {useRewardPeriodSettlement} from "@/lib/revamp/use-reward-period-settlement";
import {RewardPeriodSettlement} from "./reward-period-settlement";

export function RewardPeriodSettlementContainer({period,enabled,sessionKey}:{period:AdminRewardPeriod|null;enabled:boolean;sessionKey:string}) {
  const settlement=useRewardPeriodSettlement({period,enabled,sessionKey});
  if(!enabled||!period)return null;
  return <div style={{minWidth:0}}><RewardPeriodSettlement {...settlement}/>{!settlement.setupReady&&<p style={{fontSize:14,lineHeight:"20px",margin:"16px 0 0"}}><Link href="/revamp/admin/rewards/setup" prefetch={false} style={{color:"var(--ckb-brand-text)",textDecoration:"underline"}}>Review settlement setup</Link></p>}</div>;
}
