import {notFound} from "next/navigation";
import {getIsolatedRuntime} from "@/lib/ckb/isolated-runtime.mjs";
import {CompletionFundingWorkspace} from "@/components/revamp/completion-funding";
import {redirectReviewerCloseWrite} from "@/lib/revamp/reviewer-close-route";
// Keep the server route guard independent of wallet/client modules.
const REWARD_QA_PROFILE="0x4faf44b759bbcd6218fdb86acb3a27b28c1d41a867c21a60d0b169745563ee06";
const REWARD_QA_PROTOCOL="0x4eacaf9b1a120d2bfd99f26fcedfdcfe6ef116484e9b478b0a104a872316e034";
export const dynamic="force-dynamic";
export default async function CompletionFundingPage({params,searchParams}:{params:Promise<{campaignTypeId:string}>;searchParams?:Promise<Record<string,string|string[]|undefined>>}){
 const r=getIsolatedRuntime(),{campaignTypeId}=await params;
 if(r?.network!=="testnet"||r.profileHash!==REWARD_QA_PROFILE||r.protocol.typeHash!==REWARD_QA_PROTOCOL||!/^0x[0-9a-f]{64}$/i.test(campaignTypeId))notFound();
 redirectReviewerCloseWrite(campaignTypeId);
 const query=await searchParams??{},native=query.native,token=query.token;
 return <CompletionFundingWorkspace campaignTypeId={campaignTypeId.toLowerCase()} initialNative={typeof native==="string"&&/^(?:0|[1-9]\d{0,11})(?:\.\d{1,8})?$/.test(native)?native:""} initialToken={typeof token==="string"&&/^(?:0|[1-9]\d{0,38})$/.test(token)?token:""}/>;
}
