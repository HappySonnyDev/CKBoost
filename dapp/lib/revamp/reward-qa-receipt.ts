import {ccc} from "@ckb-ccc/connector-react";
import {CampaignData,ConnectedTypeID} from "ssri-ckboost/types";
import {assertRewardQaRuntime,REWARD_QA_PROFILE,REWARD_QA_PROTOCOL} from "./reward-qa-scope";

export type RewardQaReceiptStorage=Pick<Storage,"getItem"|"setItem"|"removeItem">;
export interface RewardQaDeadlineReceipt {
 version:1;profileHash:string;actor:string;campaignTypeId:string;transactionHash:string;newEndSeconds:string;
}
const hash=(value:unknown):value is string=>typeof value==="string"&&/^0x[0-9a-f]{64}$/i.test(value);
function key(actor:string,campaign:string){
 if(!hash(actor)||!hash(campaign))throw Error("Invalid QA receipt scope.");
 return `ckboost:reward-qa:deadline:${REWARD_QA_PROFILE}:${actor.toLowerCase()}:${campaign.toLowerCase()}`;
}
export function readRewardQaDeadlineReceipt(actor:string,campaign:string,storage:RewardQaReceiptStorage):RewardQaDeadlineReceipt|null {
 const raw=storage.getItem(key(actor,campaign));if(raw===null)return null;
 try{
  if(raw.length>2048)throw Error();const receipt=JSON.parse(raw) as RewardQaDeadlineReceipt;
  if(receipt.version!==1||receipt.profileHash!==REWARD_QA_PROFILE||receipt.actor!==actor||receipt.campaignTypeId!==campaign||!hash(receipt.transactionHash)||typeof receipt.newEndSeconds!=="string"||!/^[1-9]\d{0,15}$/.test(receipt.newEndSeconds))throw Error();
  if(!Number.isFinite(new Date(Number(receipt.newEndSeconds)*1000).getTime()))throw Error();
  return receipt;
 }catch{throw Error("The saved QA transaction receipt is invalid. Check the wallet transaction history before resetting browser storage.");}
}
export function saveRewardQaDeadlineReceipt(receipt:RewardQaDeadlineReceipt,storage:RewardQaReceiptStorage){
 const receiptKey=key(receipt.actor,receipt.campaignTypeId);
 if(storage.getItem(receiptKey)!==null)throw Error("A QA deadline submission is already saved. Check its status first.");
 const raw=JSON.stringify(receipt);storage.setItem(receiptKey,raw);
 if(storage.getItem(receiptKey)!==raw)throw Error("The QA transaction receipt could not be saved. No broadcast was made.");
}
/** Call only after authoritative confirmation or rejection, never after timeout. */
export function clearRewardQaDeadlineReceipt(receipt:RewardQaDeadlineReceipt,storage:RewardQaReceiptStorage){
 const stored=readRewardQaDeadlineReceipt(receipt.actor,receipt.campaignTypeId,storage);
 if(stored?.transactionHash===receipt.transactionHash)storage.removeItem(key(receipt.actor,receipt.campaignTypeId));
}

export async function checkRewardQaDeadlineReceipt(client:ccc.Client,receipt:RewardQaDeadlineReceipt,isCurrent:()=>boolean=()=>true):Promise<{status:"unknown"|"pending"|"confirmed"|"rejected";confirmations:number}> {
 const runtime=assertRewardQaRuntime();
 const current=()=>{if(!isCurrent()||client.addressPrefix!=="ckt"||receipt.profileHash!==REWARD_QA_PROFILE)throw Error("The QA transaction check changed scope.");};current();
 const result=await client.getTransactionNoCache(receipt.transactionHash as ccc.Hex);current();
 if(!result)return {status:"unknown",confirmations:0};
 if(result.transaction.hash()!==receipt.transactionHash)throw Error("The returned transaction does not match the saved QA receipt.");
 if(result.status==="rejected")return {status:"rejected",confirmations:0};
 if(result.status!=="committed"||result.blockNumber==null||!result.blockHash)return {status:"pending",confirmations:0};
 const [canonical,tip]=await Promise.all([client.getHeaderByNumberNoCache(result.blockNumber),client.getTipHeader()]);current();
 if(canonical?.hash!==result.blockHash)return {status:"unknown",confirmations:0};
 const expectedType=ccc.Script.from({codeHash:runtime.current.testnet.ckboostCampaignType!.typeHash as ccc.Hex,hashType:"type",args:ccc.hexFrom(ConnectedTypeID.encode({type_id:receipt.campaignTypeId,connected_key:REWARD_QA_PROTOCOL}))});
 const matches=result.transaction.outputs.flatMap((output,index)=>output.type?.eq(expectedType)?[index]:[]);
 if(matches.length!==1||ccc.numFrom(CampaignData.decode(result.transaction.outputsData[matches[0]]).ending_time).toString()!==receipt.newEndSeconds)throw Error("The committed transaction does not contain the reviewed QA deadline.");
 const confirmations=Number(tip.number-result.blockNumber+1n);
 return {status:confirmations>=6?"confirmed":"pending",confirmations:Math.max(0,confirmations)};
}
