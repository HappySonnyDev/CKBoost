import {ccc} from "@ckb-ccc/connector-react";
import {getIsolatedRuntime} from "@/lib/ckb/isolated-runtime.mjs";
import {COMMUNITY_RELEASE} from "@/lib/ckb/community-release-pins.mjs";
import {QA_FUNDING_RELEASE} from "@/lib/ckb/qa-funding-release-pins.mjs";
import {reviewedCommunityRevision} from "@/lib/ckb/qa-funding-upgrade-runtime.mjs";
import {REVIEWER_ACCESS_RELEASE} from "@/lib/ckb/reviewer-access-release-pins.mjs";
import {withProfileDeadline,type ProfileReadScope} from "./profile-model";

interface DeploymentCodePin {
 path:string;
 byteLength:number;
 dataHash:string;
}

export function reviewedQaDeploymentReaders(scope:ProfileReadScope,signal?:AbortSignal) {
 const readers=new Map<ccc.Hex,()=>Promise<{transaction:ccc.Transaction;blockNumber:bigint}>>();
 const runtime=getIsolatedRuntime();
 if(!runtime||scope.network!==runtime.network||scope.protocolHash!==runtime.protocol.typeHash)return readers;

 function add(
  binding:{transactionHash:string;blockNumber:string},
  skeleton:unknown,
  pins:readonly DeploymentCodePin[],
  rpcUrl:string,
 ) {
  if(typeof skeleton!=="string")return;
  const hash=binding.transactionHash as ccc.Hex,blockNumber=BigInt(binding.blockNumber);
  let verified:Promise<{transaction:ccc.Transaction;blockNumber:bigint}>|undefined;
  readers.set(hash,()=>verified??=withProfileDeadline(async active=>{
   const tx=ccc.Transaction.fromBytes(skeleton);
   // Authenticate the compact reviewed skeleton with exact executable bytes
   // and the node's canonical inclusion status before using any output.
   const [data,header,response]=await Promise.all([
    Promise.all(pins.map(async pin=>{
     const asset=await fetch(pin.path,{signal:active});
     if(!asset.ok)throw new Error("The reviewed QA executable is unavailable.");
     const bytes=new Uint8Array(await asset.arrayBuffer());
     if(bytes.length!==pin.byteLength||ccc.hashCkb(bytes)!==pin.dataHash)throw new Error("The reviewed QA executable changed.");
     return ccc.hexFrom(bytes);
    })),
    scope.client.getHeaderByNumberNoCache(blockNumber),
    fetch(rpcUrl,{method:"POST",redirect:"error",cache:"no-store",headers:{"Content-Type":"application/json"},
     body:JSON.stringify({jsonrpc:"2.0",id:1,method:"get_transaction",params:[hash,"0x1"]}),signal:active}),
   ]);
   if(!response.ok)throw new Error("QA deployment status could not be read.");
   const result=await response.json(),status=result.result?.tx_status;
   if(result.id!==1||result.error||status?.status!=="committed"||!status.block_number||
    BigInt(status.block_number)!==blockNumber||!header||header.hash!==status.block_hash){
    throw new Error("The reviewed QA deployment is no longer canonical.");
   }
   tx.outputsData=[...data,"0x"];
   if(tx.hash()!==hash||tx.witnesses.length!==tx.inputs.length)throw new Error("The reviewed QA deployment does not match the confirmed transaction.");
   return {transaction:tx,blockNumber};
  },signal));
 }

 const reviewer=runtime.reviewerAuthorization;
 if((runtime.schema==="ckboost-isolated-testnet-runtime/v5"||runtime.schema==="ckboost-isolated-testnet-runtime/v6")&&
  reviewer?.releaseId===REVIEWER_ACCESS_RELEASE.schema) {
  add(reviewer,runtime.sources.reviewerUpgradeBundle?.transactionSkeletonHex,[
   REVIEWER_ACCESS_RELEASE.codes.ckboostProtocolLock,REVIEWER_ACCESS_RELEASE.codes.ckboostCampaignType,
  ],runtime.rpcUrl);
 }
 const community=runtime.communityAuthorization;
 if(runtime.schema==="ckboost-isolated-testnet-runtime/v6"&&community?.releaseId===COMMUNITY_RELEASE.releaseId) {
  add(community,runtime.sources.communityUpgradeBundle?.transactionSkeletonHex,[
   COMMUNITY_RELEASE.codes.ckboostProtocolLock,COMMUNITY_RELEASE.codes.ckboostTippingType,
   COMMUNITY_RELEASE.codes.ckboostFundingLock,COMMUNITY_RELEASE.claimCode,
  ],runtime.rpcUrl);
 }
 if(runtime.fundingReclaim && reviewedCommunityRevision(runtime)===QA_FUNDING_RELEASE.parentRevisionHash) {
  add(runtime.fundingReclaim,runtime.sources.fundingUpgradeBundle?.transactionSkeletonHex,[QA_FUNDING_RELEASE],runtime.rpcUrl);
 }
 return readers;
}
