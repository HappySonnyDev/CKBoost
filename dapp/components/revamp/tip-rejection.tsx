"use client";
import {useEffect,useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {ccc} from "@ckb-ccc/connector-react";
import type {ProfileReadScope} from "@/lib/revamp/profile-model";
import type {AdminTipRow} from "@/lib/revamp/admin-tipping-model";
import {readCommunityTipCapability,prepareCommunityTipAction,communityTipTransport,confirmCommunityTipAction,type CommunityTipPrepared,type CommunityTipReceipt} from "@/lib/revamp/community-tipping-transactions";
import {formatRewardAmount} from "@/lib/revamp/admin-rewards-model";
import {CommunityModal} from "./community-shared";
import {RevampButton,RevampTextarea} from "./ui";
import common from "./public-community.module.css";

export function TipRejectionModal({scope,row,onClose,onConfirmed}:{scope:ProfileReadScope;row:AdminTipRow;onClose:()=>void;onConfirmed:()=>void}){
 const signer=ccc.useSigner(),[reason,setReason]=useState(""),[prepared,setPrepared]=useState<CommunityTipPrepared|null>(null),[receipt,setReceipt]=useState<CommunityTipReceipt|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[notice,setNotice]=useState<string|null>(null);
 const capability=useQuery({queryKey:["community-tip-capability",scope.protocolHash,scope.protocolCell.outPoint.txHash],retry:false,queryFn:()=>readCommunityTipCapability(scope)});
 useEffect(()=>{let active=true;if(signer)void signer.getRecommendedAddressObj().then(a=>{if(active)setReceipt(communityTipTransport.read(row.id,a.script.hash()));}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[row.id,signer]);
 async function run(action:()=>Promise<void>){if(busy)return;setBusy(true);setError(null);try{await action();}catch(e){setError(e instanceof Error?e.message:"The rejection could not be completed.");if(signer)try{const a=await signer.getRecommendedAddressObj();setReceipt(communityTipTransport.read(row.id,a.script.hash()));}catch{}}finally{setBusy(false);}}
 return <CommunityModal title="Reject proposal?" busy={busy} onClose={onClose}>{receipt?<p className={common.note}>The signed rejection is saved. Check confirmation before another action.</p>:<label className={common.formField}>Reason for rejection <span style={{color:"var(--ckb-status-error-text)"}}>*</span><RevampTextarea aria-label="Reason for rejection" required maxLength={1000} value={reason} disabled={busy} onChange={e=>{setReason(e.target.value);setPrepared(null);setError(null);}} style={{minHeight:80}}/></label>}{prepared&&!receipt&&(
   <div className={common.modalText}>
    <p>Additional proposal storage: {formatRewardAmount(prepared.storageShannons,8)} tCKB</p>
    <p>Network fee: {formatRewardAmount(prepared.feeShannons,8)} tCKB</p>
    <p>Paid by: Signing admin wallet</p>
   </div>
 )}{error&&<p role="alert" className={common.error}>{error}</p>}{notice&&<p role="status" className={common.note}>{notice}</p>}{!capability.data?.available&&<p className={common.note}>{capability.data?.reason??"Checking QA contract…"}</p>}<div className={common.modalActions}>{receipt?<>{receipt.phase==="signed"&&<RevampButton disabled={busy} onClick={()=>void run(async()=>{setReceipt(await communityTipTransport.broadcast(signer!,receipt.campaignTypeId,receipt.actorLockHash));})}>Submit saved signature</RevampButton>}<RevampButton loading={busy} onClick={()=>void run(async()=>{if(await confirmCommunityTipAction(scope,receipt)){await communityTipTransport.archiveConfirmed(scope.client,receipt);onConfirmed();onClose();}else setNotice("Awaiting six canonical confirmations. No further signature is needed.");})}>Check confirmation</RevampButton></>:<RevampButton loading={busy} disabled={!signer||!reason.trim()||!capability.data?.available} style={{background:"#b91c1c",borderColor:"#b91c1c"}} onClick={()=>void run(async()=>{if(!prepared){setPrepared(await prepareCommunityTipAction(scope,signer!,"reject",{row,reason}));return;}const saved=await communityTipTransport.sign(signer!,prepared);setReceipt(saved);setReceipt(await communityTipTransport.broadcast(signer!,saved.campaignTypeId,saved.actorLockHash));setNotice("Submitted. Check confirmation to continue.");})}>{prepared?"Continue to wallet":"Reject proposal"}</RevampButton>}</div></CommunityModal>;
}
