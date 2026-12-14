import {ccc} from "@ckb-ccc/connector-react";
import type {QuestDataLike} from "ssri-ckboost/types";
import {readCompletionFunding} from "./completion-funding";
import {QA_UDT_TYPE_SCRIPT} from "./qa-udt-setup";

export interface CompletionFundingRequirement {
 campaignTypeId:string;questId:number;selectedCount:number;needsFunding:boolean;topupHref:string;
 assets:{symbol:"tCKB"|"QAUDT";decimals:number;required:string;available:string;shortfall:string;suggested:string}[];
 campaignOutPoint:string;protocolOutPoint:string;campaignDataHex:string;protocolDataHex:string;
}
const check:(ok:unknown,message:string)=>asserts ok=(ok,message)=>{if(!ok)throw Error(message);};
export function completionFundingRequirement(id:string,quest:QuestDataLike,count:number,available:{native:bigint;token:bigint},minimumNative:bigint):CompletionFundingRequirement{
 check(/^0x[0-9a-f]{64}$/.test(id)&&Number.isSafeInteger(count)&&count>0&&count<=0xffffffff&&available.native>=0n&&available.token>=0n&&minimumNative>0n,"Invalid campaign approval funding request.");
 let native=0n,token=0n;
 for(const reward of quest.rewards_on_completion){
  check(!reward.nft_assets.length,"NFT reward approval is unavailable.");native+=ccc.numFrom(reward.ckb_amount);
  for(const asset of reward.udt_assets){const amount=ccc.numFrom(asset.amount);if(amount===0n)continue;check(amount>0n&&ccc.Script.from(asset.udt_script).eq(QA_UDT_TYPE_SCRIPT),"This QA funding check supports tCKB and QAUDT.");token+=amount;}
 }
 native*=BigInt(count);token*=BigInt(count);check(native>=0n&&native<(1n<<64n)&&token>=0n&&token<(1n<<128n),"The selected rewards exceed their asset limits.");
 const assets:CompletionFundingRequirement["assets"]=[];
 if(native>0n){let shortfall=native>available.native?native-available.native:0n,suggested=0n;const change=available.native-native;
  if(shortfall>0n)suggested=shortfall<minimumNative?shortfall+minimumNative:shortfall;
  else if(change>0n&&change<minimumNative){shortfall=minimumNative-change;suggested=minimumNative;}
  assets.push({symbol:"tCKB",decimals:8,required:native.toString(),available:available.native.toString(),shortfall:shortfall.toString(),suggested:suggested.toString()});
 }
 if(token>0n){const shortfall=token>available.token?token-available.token:0n;assets.push({symbol:"QAUDT",decimals:0,required:token.toString(),available:available.token.toString(),shortfall:shortfall.toString(),suggested:shortfall.toString()});}
 const query=new URLSearchParams();for(const asset of assets)if(BigInt(asset.suggested)>0n)query.set(asset.symbol==="tCKB"?"native":"token",asset.decimals?ccc.fixedPointToString(BigInt(asset.suggested)):asset.suggested);
 const queryString=query.toString();
 return{campaignTypeId:id,questId:Number(quest.quest_id),selectedCount:count,needsFunding:assets.some(a=>BigInt(a.shortfall)>0n),topupHref:`/revamp/campaign/${id}/funding${queryString?`?${queryString}`:""}`,assets,campaignOutPoint:"",protocolOutPoint:"",campaignDataHex:"",protocolDataHex:""};
}
export async function readCompletionApprovalFunding(signer:ccc.Signer,id:string,questId:number,count:number,guard:()=>boolean){
 const loaded=await readCompletionFunding(signer,id,guard),snapshot=loaded.snapshot,quest=loaded.campaignData.quests.find(q=>Number(q.quest_id)===questId);
 check(quest,"The selected quest changed. Refresh the approval queue.");
 const result=completionFundingRequirement(id,quest,count,{native:loaded.nativeBalance,token:loaded.tokenBalance},ccc.CellOutput.from({lock:loaded.lock},"0x").capacity),point=(cell:ccc.Cell)=>`${cell.outPoint.txHash}:${cell.outPoint.index}`;
 return{...result,campaignOutPoint:point(snapshot.campaignCell!),protocolOutPoint:point(snapshot.protocolCell),campaignDataHex:snapshot.campaignCell!.outputData,protocolDataHex:snapshot.protocolCell.outputData};
}
