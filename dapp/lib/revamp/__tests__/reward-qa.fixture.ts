import {ccc} from "@ckb-ccc/connector-react";
import {CampaignData,ProtocolData,ConnectedTypeID,type CampaignDataLike} from "ssri-ckboost/types";
import {getCreationCapabilities,type CreationAuthorizationSnapshot} from "../creation-authorization";
import type {IsolatedRuntimeConfig} from "@/lib/ckb/isolated-runtime.mjs";
import config from "@/config/qa/ckboost-testnet-admin-v4.json";

export const h=(value:number)=>`0x${value.toString(16).padStart(64,"0")}` as ccc.Hex;
export const CKB=100_000_000n;
export function rewardQaFixture(actorScript?:ccc.ScriptLike){
 const runtime=JSON.parse(JSON.stringify(config)) as IsolatedRuntimeConfig;
 const actor=ccc.Script.from(actorScript??{codeHash:h(100),hashType:"type",args:"0x1234"}),actorHash=actor.hash(),campaignId=h(123);
 const protocol=ProtocolData.decode(runtime.sources.protocolManifest.protocolDataHex as string);
 protocol.protocol_config.admin_lock_hash_vec=[actorHash];
 for(const [name,key]of [["ckboostProtocolType","ckb_boost_protocol_type_code_hash"],["ckboostProtocolLock","ckb_boost_protocol_lock_code_hash"],["ckboostCampaignType","ckb_boost_campaign_type_code_hash"],["ckboostUserType","ckb_boost_user_type_code_hash"]] as const)protocol.protocol_config.script_code_hashes[key]=runtime.current.testnet[name]!.typeHash as ccc.Hex;
 const protocolCell=ccc.Cell.from({outPoint:{txHash:h(1),index:0},cellOutput:{capacity:2000n*CKB,lock:runtime.sources.protocolManifest.protocolLockScript as ccc.ScriptLike,type:runtime.protocol.typeScript},outputData:ccc.hexFrom(ProtocolData.encode(protocol))});
 const reward={points_amount:7n,ckb_amount:0n,udt_assets:[],nft_assets:[]};
 const data:CampaignDataLike={endorser_lock_hash:actorHash,staff_lock_hash_vec:[],created_at:100,starting_time:100,ending_time:2_000_000_000,rules:[],metadata:{title:"QA campaign",short_description:"Test deadline",long_description:"nevent1content",total_rewards:reward,verification_requirements:[],last_updated:100,categories:[],difficulty:1,image_url:""},status:4,quests:[{quest_id:1,metadata:{title:"Existing quest",short_description:"Short",long_description:"nevent1quest",requirements:"",difficulty:1,time_estimate:30},points:7n,rewards_on_completion:[reward],accepted_submission_user_type_ids:[h(321)],completion_deadline:2_000_000_000,status:1,completion_count:2,sub_tasks:[]}],participants_count:3,total_completions:2};
 const campaignCell=ccc.Cell.from({outPoint:{txHash:h(2),index:0},cellOutput:{capacity:3000n*CKB,lock:{codeHash:runtime.current.testnet.ckboostProtocolLock!.typeHash,hashType:"type",args:ccc.hexFrom(ConnectedTypeID.encode({type_id:actorHash,connected_key:runtime.protocol.typeHash}))},type:{codeHash:runtime.current.testnet.ckboostCampaignType!.typeHash,hashType:"type",args:ccc.hexFrom(ConnectedTypeID.encode({type_id:campaignId,connected_key:runtime.protocol.typeHash}))}},outputData:ccc.hexFrom(CampaignData.encode(data))});
 const plain=ccc.Cell.from({outPoint:{txHash:h(3),index:0},cellOutput:{capacity:100n*CKB,lock:actor},outputData:"0x"});
 const lives=new Map<string,ccc.Cell>();const point=(value:ccc.OutPointLike)=>{const p=ccc.OutPoint.from(value);return `${p.txHash}:${p.index}`;};
 for(const cell of [campaignCell,protocolCell,plain])lives.set(point(cell.outPoint),cell);
 for(const name of ["ckboostCampaignType","ckboostProtocolLock"]){const code=runtime.current.testnet[name]!;code.dataHash=ccc.hashCkb("0x123456");code.contractSize=3;const cell=ccc.Cell.from({outPoint:{txHash:code.transactionHash,index:code.index},cellOutput:{capacity:1000n*CKB,lock:actor,type:code.typeScript},outputData:"0x123456"});lives.set(point(cell.outPoint),cell);}
 const rawSend=jest.fn(async(tx:ccc.TransactionLike)=>ccc.Transaction.from(tx).hash());
 const client={addressPrefix:"ckt",getCellLiveNoCache:jest.fn(async(value:ccc.OutPointLike)=>lives.get(point(value))),sendTransactionNoCache:rawSend,async sendTransaction(this:ccc.Client,tx:ccc.TransactionLike){return this.sendTransactionNoCache(tx);}} as unknown as ccc.Client;
 const signOnly=jest.fn(async(tx:ccc.Transaction)=>tx),prepare=jest.fn(async(tx:ccc.Transaction)=>tx);
 const signer={client,getRecommendedAddressObj:async()=>({script:actor}),prepareTransaction:prepare,signOnlyTransaction:signOnly,async signTransaction(this:ccc.Signer,tx:ccc.Transaction){return this.signOnlyTransaction(await this.prepareTransaction(tx));},async sendTransaction(this:ccc.Signer,tx:ccc.Transaction){return this.client.sendTransaction(await this.signTransaction(tx));}} as unknown as ccc.Signer;
 const snapshot:CreationAuthorizationSnapshot={signer,client,campaignTypeId:campaignId,lockHash:actorHash,protocolCell,protocolData:protocol,campaignCell,campaignData:data,capabilities:getCreationCapabilities(actorHash,protocolCell,protocol,{id:campaignId,cell:campaignCell,data})};
 const txFor=(next:CampaignDataLike)=>ccc.Transaction.from({inputs:[{previousOutput:campaignCell.outPoint},{previousOutput:plain.outPoint}],outputs:[campaignCell.cellOutput.clone(),{capacity:100n*CKB-10000n,lock:actor}],outputsData:[ccc.hexFrom(CampaignData.encode(next)),"0x"]});
 const values=new Map<string,string>(),storage={getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value);},removeItem:(key:string)=>{values.delete(key);}};
 return {runtime,actor,actorHash,campaignId,protocolCell,campaignCell,plain,lives,point,client,signer,signOnly,prepare,rawSend,snapshot,data,txFor,storage,values};
}
