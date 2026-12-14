import {ccc} from "@ckb-ccc/connector-react";
import {ProtocolData,CampaignData} from "ssri-ckboost/types";
import {getIsolatedRuntime} from "@/lib/ckb/isolated-runtime.mjs";
import type {CreationAuthorizationSnapshot} from "./creation-authorization";
import {verifyCampaignOwnership} from "./campaign-permissions";

// This functional rollout is explicitly bound to our reviewed independent QA
// namespace, rather than accepting any Testnet or a caller-supplied deployment.
export const REWARD_QA_PROFILE="0x4faf44b759bbcd6218fdb86acb3a27b28c1d41a867c21a60d0b169745563ee06";
export const REWARD_QA_PROTOCOL="0x4eacaf9b1a120d2bfd99f26fcedfdcfe6ef116484e9b478b0a104a872316e034";
export function assertRewardQaRuntime(){
 const runtime=getIsolatedRuntime();
 if(!runtime||runtime.network!=="testnet"||runtime.profileHash!==REWARD_QA_PROFILE||runtime.protocol.typeHash!==REWARD_QA_PROTOCOL)throw new Error("Reward functions require our exact independent Testnet QA profile. No shared deployment fallback is allowed.");
 return runtime;
}
export function assertRewardQaScope(snapshot:CreationAuthorizationSnapshot){
 const runtime=assertRewardQaRuntime(),type=snapshot.protocolCell.cellOutput.type;
 if(snapshot.client!==snapshot.signer.client||snapshot.client.addressPrefix!=="ckt"||!type?.eq(runtime.protocol.typeScript)||type.hash()!==REWARD_QA_PROTOCOL||ccc.hexFrom(ProtocolData.encode(snapshot.protocolData))!==snapshot.protocolCell.outputData)throw new Error("The wallet or current Protocol does not match this exact QA scope.");
 const codes=snapshot.protocolData.protocol_config.script_code_hashes;
 for(const [name,hash]of[["ckboostProtocolType",codes.ckb_boost_protocol_type_code_hash],["ckboostProtocolLock",codes.ckb_boost_protocol_lock_code_hash],["ckboostCampaignType",codes.ckb_boost_campaign_type_code_hash],["ckboostUserType",codes.ckb_boost_user_type_code_hash]]as const){
  if(!runtime.current.testnet[name]||runtime.current.testnet[name]!.typeHash.toLowerCase()!==ccc.hexFrom(hash).toLowerCase())throw new Error("The Protocol executable identities differ from the reviewed QA configuration.");
 }
 const lock=runtime.sources.protocolManifest.protocolLockScript;
 if(!lock||!snapshot.protocolCell.cellOutput.lock.eq(lock as ccc.ScriptLike))throw new Error("The QA Protocol controlling lock changed.");
 if(snapshot.campaignCell){
  const cell=snapshot.campaignCell;
  if(!snapshot.campaignTypeId||!snapshot.campaignData||!cell.cellOutput.type||ccc.hexFrom(CampaignData.encode(snapshot.campaignData))!==cell.outputData||!verifyCampaignOwnership({campaignTypeId:snapshot.campaignTypeId,protocolTypeHash:REWARD_QA_PROTOCOL,campaignTypeCodeHash:runtime.current.testnet.ckboostCampaignType!.typeHash,protocolLockCodeHash:runtime.current.testnet.ckboostProtocolLock!.typeHash,protocolLockHashType:snapshot.protocolCell.cellOutput.lock.hashType,cell}))throw new Error("The campaign data or controlling scripts are outside this QA scope.");
 }
 return runtime;
}
