import {COMMUNITY_RELEASE} from "@/lib/ckb/community-release-pins.mjs";
import {reviewedCommunityRevision} from "@/lib/ckb/qa-funding-upgrade-runtime.mjs";
import {ccc} from "@ckb-ccc/connector-react";
import release from "@/config/reviewer-access-release.json";
import {assertRewardQaRuntime,REWARD_QA_PROFILE,REWARD_QA_PROTOCOL} from "./reward-qa-scope";
export const REVIEWER_RELEASE=release;
const check:(ok:unknown,message:string)=>asserts ok=(ok,message)=>{if(!ok)throw Error(message);};
function effectiveReviewerPins(){
 const r=assertRewardQaRuntime();if(r.schema!=="ckboost-isolated-testnet-runtime/v6")return release.codes;
 check(COMMUNITY_RELEASE.verified&&r.communityAuthorization?.releaseId===COMMUNITY_RELEASE.releaseId&&r.communityAuthorization.revisionHash===reviewedCommunityRevision(r),"The community upgrade has no exact reviewer compatibility proof.");
 return {...release.codes,ckboostProtocolLock:COMMUNITY_RELEASE.codes.ckboostProtocolLock};
}
export function reviewerPermissionsEnabled(){
 try {const r=assertRewardQaRuntime();return release.verified&&release.profileHash===REWARD_QA_PROFILE&&release.protocolTypeHash===REWARD_QA_PROTOCOL&&Object.entries(effectiveReviewerPins()).every(([name,p])=>r.current.testnet[name]?.dataHash===p.dataHash&&r.current.testnet[name]?.contractSize===p.byteLength);}catch{return false;}
}
export function reviewerCodePins(){
 const r=assertRewardQaRuntime();check(reviewerPermissionsEnabled(),"Reviewer permission updates are not available in this environment yet.");
 return (["ckboostProtocolLock","ckboostCampaignType"]as const).map(name=>{const pin=r.current.testnet[name]!;return{name,outPoint:{txHash:pin.transactionHash as ccc.Hex,index:pin.index},typeHash:pin.typeHash,dataHash:effectiveReviewerPins()[name].dataHash,byteLength:effectiveReviewerPins()[name].byteLength};});
}
export async function verifyReviewerCodes(client:ccc.Client,current:()=>void){
 const r=assertRewardQaRuntime();check(client.addressPrefix==="ckt"&&client.url.replace(/\/$/,"")===r.rpcUrl.replace(/\/$/,""),"Use the independent QA Testnet client.");const tip=await client.getTipHeader();current();
 await Promise.all(reviewerCodePins().map(async pin=>{
  const [live,parent]=await Promise.all([client.getCellLiveNoCache(pin.outPoint,true,true),client.getTransactionNoCache(pin.outPoint.txHash)]);current();
  check(live?.cellOutput.type?.hash()===pin.typeHash&&ccc.hashCkb(live.outputData)===pin.dataHash&&ccc.bytesFrom(live.outputData).length===pin.byteLength,"The reviewed reviewer authorization executable changed or is spent.");
  check(parent?.status==="committed"&&parent.blockNumber!=null&&parent.blockHash&&parent.transaction.hash()===pin.outPoint.txHash&&parent.transaction.outputs[Number(ccc.numFrom(pin.outPoint.index))]?.eq(live.cellOutput)&&parent.transaction.outputsData[Number(ccc.numFrom(pin.outPoint.index))]===live.outputData,"The reviewer executable differs from its canonical parent.");
  const header=await client.getHeaderByNumberNoCache(parent.blockNumber);current();check(header?.hash===parent.blockHash&&tip.number-parent.blockNumber+1n>=6n,"Reviewer authorization requires six canonical code confirmations.");
 }));
}
