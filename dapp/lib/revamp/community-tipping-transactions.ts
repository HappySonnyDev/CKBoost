import {ccc,ssri} from "@ckb-ccc/connector-react";
import {ConnectedTypeID,TippingData,ProtocolData,UserData,type TippingDataLike} from "ssri-ckboost/types";
import {Tipping} from "ssri-ckboost";
import release from "@/config/community-tipping-release.json";
import {getIsolatedRuntime} from "@/lib/ckb/isolated-runtime.mjs";
import {deploymentManager} from "@/lib/ckb/deployment-manager";
import {TippingService} from "@/lib/services/tipping-service";
import {readProfileIdentity,withProfileDeadline,type ProfileReadScope} from "./profile-model";
import {personalTipScope,personalTipAssets} from "./personal-tip-transactions";
import {readProtocolAdminRegistry,type AdminRegistrySnapshot} from "./admin-registry-service";
import {decodeAdminRegistry} from "./admin-registry-model";
import {communityDeploymentError,readAdminTipCapability,makeAdminTipExecutionPolicy} from "./admin-tipping-capability";
import {adminTipId,tipExpirationTag,tipPoolLock,readProtocolTip,readProtocolTipTransactionInputs,validateAdminTipDraft,type AdminTipDraft,type AdminTipRow} from "./admin-tipping-model";
import {communityContributionTags,resolveCommunityRecipientHash,validateCommunityFields} from "./community-tip-fields";
import {parseRewardAmount} from "./admin-rewards-model";
import {createWorkflowSignedAction} from "./reward-workflow-signed-action";
import {workflowCellJson} from "./reward-workflow-code";
import type {WorkflowDeploymentCell} from "./reward-workflow-deployment";

export type CommunityTipAction="create"|"reject"|"resubmit";
export interface CommunityTipDraft extends AdminTipDraft {
 expirationSeconds:string;
 descriptionNevent?:string;
 fullDescription?:string;
 contributionType?:string;
 additionalTags?:string[];
 recipientMode?:"address"|"lockHash";
}
const check:(v:unknown,m:string)=>asserts v=(v,m)=>{if(!v)throw new Error(m);};
export async function readCommunityTipCapability(scope:ProfileReadScope,signal?:AbortSignal){
 const reason=communityDeploymentError(scope);
 if(reason)return {available:false,reason};
 const registry=await readProtocolAdminRegistry(scope,signal),capability=await readAdminTipCapability(scope,registry,signal);
 return capability.available?{available:true,reason:null}:{available:false,reason:capability.unavailableReason};
}
export async function makeCommunityTipData(scope:ProfileReadScope,draft:CommunityTipDraft,now:bigint):Promise<{data:TippingDataLike;user:ccc.Cell}>{
 return buildCommunityTipData(scope,draft,now,await readProtocolAdminRegistry(scope));
}
async function buildCommunityTipData(scope:ProfileReadScope,draft:CommunityTipDraft,now:bigint,registry:AdminRegistrySnapshot){
 const identity=await readProfileIdentity(scope);check(identity.userCell&&identity.verifiedTelegram,"Verify your Telegram identity before submitting a community proposal.");
 const assets=personalTipAssets(scope),points={id:"points",kind:"points" as const,symbol:"Points",decimals:0},all=[points,...assets];
 const errors={...validateAdminTipDraft(draft,all),...validateCommunityFields(draft)};
 check(!Object.keys(errors).length,Object.values(errors)[0]);
 check(registry.available&&registry.data,"The current proposal policy is unavailable.");
 const expirationTag=tipExpirationTag(draft.expirationSeconds,registry.data.tipping.expirationSeconds);
 check(draft.fullDescription===undefined || draft.descriptionNevent,"Save the signed full description before submitting this proposal.");
 check(!draft.descriptionNevent||/^nevent1[023456789acdefghjklmnpqrstuvwxyz]+$/.test(draft.descriptionNevent),"The saved description reference is invalid.");
 const recipientHash=draft.recipientMode==="lockHash"
   ? await resolveCommunityRecipientHash(scope,draft.recipient)
   : (await ccc.Address.fromString(draft.recipient.trim(),scope.client)).script.hash();
 check(recipientHash!==tipPoolLock(scope).hash(),"A tip recipient cannot be the community pool.");
 const data:TippingDataLike={target_lock_hash:recipientHash,proposer_lock_hash:scope.lockHash,supporter_lock_hashes:[],metadata:{
   contribution_title:draft.title.trim(),short_description:draft.summary.trim(),long_description:draft.descriptionNevent??"",
   contribution_type_tags:[...communityContributionTags(draft),expirationTag],creation_timestamp:now,
 },rewards:{points_amount:0n,ckb_amount:0n,udt_assets:[],nft_assets:[]},status:"created",granted_at:0n};
 for(const r of draft.rewards){const asset=all.find(a=>a.id===r.assetId)!,amount=parseRewardAmount(r.amount,asset.decimals,true);if(asset.kind==="points")data.rewards.points_amount=amount;else if(asset.kind==="ckb")data.rewards.ckb_amount=amount;else if(amount>0n)data.rewards.udt_assets.push({udt_script:asset.typeScript!,amount});}
 check(ccc.numFrom(data.rewards.ckb_amount)<=0xffffffffffffffffn,"The requested CKB reward exceeds the maximum cell capacity.");
 return {data,user:identity.userCell};
}
export interface CommunityTipPrepared {schema:"ckboost-community-tip-prepared/v1";profileHash:string;campaignTypeId:ccc.Hex;actorLockHash:ccc.Hex;action:CommunityTipAction;transactionHash:ccc.Hex;transactionHex:ccc.Hex;dataHex:ccc.Hex;stateIndex:number;previous:WorkflowDeploymentCell|null;protocol:WorkflowDeploymentCell;registry:WorkflowDeploymentCell;user:WorkflowDeploymentCell|null;inputs:WorkflowDeploymentCell[];feeShannons:string;storageShannons:string;expiresAt?:number|null}
export interface CommunityTipReceipt extends Omit<CommunityTipPrepared,"schema">{schema:"ckboost-community-tip-receipt/v1";phase:"signed"|"broadcast-attempted"}
export async function prepareCommunityTipAction(scope:ProfileReadScope,signer:ccc.Signer,action:CommunityTipAction,options:{draft?:CommunityTipDraft;row?:AdminTipRow;reason?:string;expectedActor?:ccc.Hex}):Promise<CommunityTipPrepared>{
 const fresh=await personalTipScope(scope,signer);
 // Public reads use the protocol lock as an inert scope. Only the connected
 // signer can supply the actor, checked against the account shown in the UI.
 const expectedActor=options.expectedActor??(scope.walletLock.eq(scope.protocolCell.cellOutput.lock)?undefined:scope.lockHash);
 check(!expectedActor||expectedActor===fresh.lockHash,"The wallet changed. Review the proposal again.");
 const unavailable=communityDeploymentError(fresh);if(unavailable)throw new Error(unavailable);
 const row=options.row;
 if(action==="create")check(!row,"A new proposal cannot replace an existing proposal.");
 if(action==="resubmit")check(row&&row.status==="rejected"&&row.proposer.lockHash===fresh.lockHash,"Only the original proposer can resubmit a rejected proposal.");
 // The execution policy runs readAdminTipCapability on this same registry.
 // Reuse it for expiration checks only within this unsigned preparation.
 const registry=await readProtocolAdminRegistry(fresh),policy=await makeAdminTipExecutionPolicy(fresh,registry);check(policy,"The reviewed community contract policy is unavailable.");
 let data:TippingDataLike,user:ccc.Cell|null=null;
 if(action==="create"||action==="resubmit"){
  check(options.draft,"Enter the proposal details.");
  const built=await buildCommunityTipData(fresh,options.draft,policy.declaredAtMs,registry);
  data=built.data;user=built.user;
 }else{
  check(row&&row.status==="pending"&&fresh.protocol.protocol_config.admin_lock_hash_vec.some(h=>ccc.hexFrom(h)===fresh.lockHash),"Only a current platform admin can reject a pending proposal.");
  check(row.expiresAt===null||policy.declaredAtMs<BigInt(row.expiresAt),"This proposal has expired. Reload before reviewing.");
  const reason=options.reason?.trim();check(reason&&reason.length<=1000,"Enter a reason for rejection of 1–1,000 characters.");
  data=TippingData.decode(row.cell.outputData);data.status=`rejected:${reason}`;
 }
 if(row){const actual=(await readProtocolTip(fresh,row.id))[0];check(actual?.cell.outPoint.eq(row.cell.outPoint)&&actual.cell.outputData===row.cell.outputData,"The proposal changed. Reload before preparing this action.");}
 const point=deploymentManager.getContractOutPoint(fresh.network,"ckboostTippingType");check(point,"The QA tipping executable is unavailable.");const type=row?.cell.cellOutput.type??ccc.Script.from({codeHash:ccc.hexFrom(fresh.protocol.protocol_config.script_code_hashes.ckb_boost_tipping_type_code_hash),hashType:"type",args:ccc.hexFrom(ConnectedTypeID.encode({type_id:`0x${"00".repeat(32)}`,connected_key:fresh.protocolHash}))});
 let captured:ccc.Transaction|null=null;
 const capture=new Proxy(signer,{get(target,key){
  if(["sendTransaction","signTransaction","signOnlyTransaction","signMessage"].includes(String(key)))return()=>{throw new Error("Read-only proposal preparation cannot sign or send transactions.");};
  // CCC's default signer collector may also spend from related Omni/PW locks.
  // Proposal creation and fee completion must both use the reviewed address.
  if(key==="findCells")return async function*(){
   const cells=target.client.findCells({
    script:fresh.walletLock,scriptType:"lock",scriptSearchMode:"exact",withData:true,
    filter:{scriptLenRange:[0,1],outputDataLenRange:[0,1]},
   });
   for await(const cell of cells){
    if(cell.cellOutput.lock.eq(fresh.walletLock)&&!cell.cellOutput.type&&cell.outputData==="0x")yield cell;
   }
   // Both CCC collectors stop early once funded. Exhaustion means a shortfall.
   throw new Error("Not enough spendable tCKB. Add plain tCKB to the current wallet address to cover proposal storage and fees.");
  };
  // With no new storage, the first wallet input arrives inside the SDK's
  // fee loop. Its older CCC expects in-place preparation, but a connector
  // from a separate CCC instance returns a copy with the lock dep and witness.
  if(key==="prepareTransaction")return async(tx:ccc.Transaction)=>{
   const prepared=await target.prepareTransaction(tx);
   if(prepared!==tx)tx.copy(prepared);
   return tx;
  };
  const v=Reflect.get(target,key,target);
  return typeof v==="function"?v.bind(target):v;
 }});
 const handler=new TippingService(capture,new Tipping(point,type,fresh.protocolCell,{executor:new ssri.ExecutorJsonRpc(process.env.NEXT_PUBLIC_SSRI_EXECUTOR_URL||"http://127.0.0.1:9091/")}),fresh.protocolCell,policy,{
  allowFeeRetry:false,
  captureUnsignedTipping(tx){
   check(!captured,"The construction returned multiple proposals.");
   captured=ccc.Transaction.fromBytes(tx.toBytes());
  },
 });
 await handler.updateTipping(data,ccc.Transaction.from({cellDeps:user?[{outPoint:user.outPoint,depType:"code"}]:[]}));check(captured,"No unsigned proposal transaction was returned.");const tx:ccc.Transaction=captured,indices=tx.outputs.flatMap((o,i)=>o.type?.codeHash===type.codeHash?[i]:[]);check(indices.length===1,"The proposal state output is ambiguous.");const index=indices[0],cell=ccc.Cell.from({outPoint:{txHash:tx.hash(),index},cellOutput:tx.outputs[index],outputData:tx.outputsData[index]}),id=adminTipId(fresh,cell);check(id,"The proposal identity is invalid.");
 const inputs=await readProtocolTipTransactionInputs(fresh,tx),fee=inputs.reduce((n,c)=>n+c.cellOutput.capacity,0n)-tx.getOutputsCapacity(),value:CommunityTipPrepared={schema:"ckboost-community-tip-prepared/v1",profileHash:release.profileHash,campaignTypeId:id,actorLockHash:fresh.lockHash,action,transactionHash:tx.hash(),transactionHex:ccc.hexFrom(tx.toBytes()),dataHex:ccc.hexFrom(TippingData.encode(data)),stateIndex:index,previous:row?workflowCellJson(row.cell):null,protocol:workflowCellJson(fresh.protocolCell),registry:workflowCellJson(registry.cell!),user:user?workflowCellJson(user):null,inputs:inputs.map(workflowCellJson),feeShannons:fee.toString(),storageShannons:(tx.outputs[index].capacity-(row?.cell.cellOutput.capacity??0n)).toString()};
 const {expiresAt}=validateCommunityTipAction(value);
 if(action==="reject")check(expiresAt===row?.expiresAt,"The proposal deadline changed. Reload before reviewing.");
 // Verify the exact serialized preview through the same wallet path used at sign time.
 const checked=await signer.prepareTransaction(ccc.Transaction.fromBytes(value.transactionHex));
 check(checked.hash()===value.transactionHash,"Wallet preparation changed the proposal. Refresh the preview before signing.");
 return {...value,expiresAt};
}
export function validateCommunityTipAction(value:CommunityTipPrepared|CommunityTipReceipt){
 const r=getIsolatedRuntime();check(r&&r.network==="testnet"&&r.profileHash===release.profileHash&&r.protocol.typeHash===release.protocolHash&&value.profileHash===r.profileHash,"Community proposal writes are confined to the exact independent QA profile.");const tx=ccc.Transaction.fromBytes(value.transactionHex),index=value.stateIndex,actor=value.actorLockHash,previous=value.previous?ccc.Cell.from(value.previous):null,inputs=value.inputs.map(c=>ccc.Cell.from(c));
 check(tx.version===0n&&tx.toBytes().length<200_000&&Number.isSafeInteger(index)&&index>=0&&index<tx.outputs.length&&tx.outputs.length===tx.outputsData.length&&new Set(tx.inputs.map(i=>ccc.hexFrom(i.toBytes()))).size===tx.inputs.length&&tx.inputs.every(i=>i.since===0n)&&tx.hash()===value.transactionHash&&tx.inputs.length===inputs.length&&tx.outputsData[index]===value.dataHex&&inputs.every((c,i)=>tx.inputs[i].previousOutput.eq(c.outPoint))&&inputs.filter(c=>previous&&c.outPoint.eq(previous.outPoint)).length===(previous?1:0),"The proposal transaction, state or inputs changed.");
 check(inputs.filter(c=>!previous||!c.outPoint.eq(previous.outPoint)).every(c=>c.cellOutput.lock.hash()===actor&&!c.cellOutput.type&&c.outputData==="0x"),"Only the signing wallet's plain capacity can fund this action.");
 const data=TippingData.decode(value.dataHex),protocol=ccc.Cell.from(value.protocol),type=tx.outputs[index]?.type,registry=ccc.Cell.from(value.registry),configuration=ProtocolData.decode(protocol.outputData);
 const policy=decodeAdminRegistry(registry.outputData);
 check(protocol.cellOutput.type?.eq(r.protocol.typeScript)&&ccc.hexFrom(ProtocolData.encode(configuration))===protocol.outputData&&registry.cellOutput.type?.hash()===release.registryTypeHash&&registry.cellOutput.lock.eq(registry.cellOutput.type)&&policy.protocolTypeHash===release.protocolHash,"The complete QA protocol or policy registry changed.");
 check(type&&type.hashType==="type"&&type.codeHash===r.current.testnet.ckboostTippingType!.typeHash&&ccc.hexFrom(ConnectedTypeID.decode(type.args).connected_key)===r.protocol.typeHash&&ccc.hexFrom(ConnectedTypeID.decode(type.args).type_id)===value.campaignTypeId&&ccc.hexFrom(TippingData.encode(data))===value.dataHex,"The proposal has a different complete QA identity.");
 const lock=ccc.Script.from({codeHash:r.current.testnet.ckboostProtocolLock!.typeHash,hashType:"type",args:ccc.hexFrom(ConnectedTypeID.encode({type_id:data.proposer_lock_hash,connected_key:release.protocolHash}))}),occupied=ccc.CellOutput.from({lock,type},value.dataHex).capacity,minimum=previous&&previous.cellOutput.capacity>occupied?previous.cellOutput.capacity:occupied;
 check(tx.outputs[index].lock.eq(lock)&&tx.outputs[index].capacity===minimum&&value.storageShannons===(minimum-(previous?.cellOutput.capacity??0n)).toString(),"The proposal owner lock or reviewed storage changed.");
 for(const name of ["ckboostTippingType","ckboostProtocolLock"] as const){const code=r.current.testnet[name]!;check(tx.cellDeps.some(d=>d.depType==="code"&&d.outPoint.eq({txHash:code.transactionHash,index:code.index})),"A reviewed QA executable dependency is missing.");}
 if(value.action!=="reject"){
  check(value.user,"Verified Telegram identity evidence is required.");const cell=ccc.Cell.from(value.user),link=cell.cellOutput.type,identity=UserData.decode(cell.outputData);
  check(link?.hashType==="type"&&link.codeHash===r.current.testnet.ckboostUserType!.typeHash&&ccc.hexFrom(ConnectedTypeID.decode(link.args).connected_key)===release.protocolHash&&cell.cellOutput.lock.hash()===actor&&identity.verification_data.telegram_personal_chat_id>0n&&ccc.hexFrom(UserData.encode(identity))===cell.outputData,"The proposal lacks this wallet's canonical Telegram verification.");
 }else check(configuration.protocol_config.admin_lock_hash_vec.some(h=>ccc.hexFrom(h)===actor),"Only a current platform admin can reject a proposal.");
 check(tx.outputs.every((o,i)=>i===index||o.lock.hash()===actor&&!o.type&&tx.outputsData[i]==="0x"),"Only the signing wallet may receive change.");tx.outputs.forEach((o,i)=>check(o.capacity>=ccc.CellOutput.from({lock:o.lock,type:o.type},tx.outputsData[i]).capacity,"A proposal output is below occupied capacity."));
 check(BigInt(value.feeShannons)>0n&&BigInt(value.feeShannons)<=100_000000n&&inputs.reduce((n,c)=>n+c.cellOutput.capacity,0n)-tx.getOutputsCapacity()===BigInt(value.feeShannons),"The proposal fee changed or exceeds the QA limit.");
 check([protocol,ccc.Cell.from(value.registry),...(value.user?[ccc.Cell.from(value.user)]:[])].every(c=>tx.cellDeps.some(d=>d.depType==="code"&&d.outPoint.eq(c.outPoint))),"A reviewed proposal prerequisite is missing.");
 check(!data.supporter_lock_hashes.length&&data.granted_at===0n,"A community proposal cannot include approvals or a grant.");
 if(previous){
  const consumed=inputs.find(cell=>cell.outPoint.eq(previous.outPoint));
  check(consumed?.cellOutput.eq(previous.cellOutput)&&consumed.outputData===previous.outputData,"The previous proposal differs from its reviewed input.");
  check(tx.outputs[index].type?.eq(previous.cellOutput.type!)&&tx.outputs[index].lock.eq(previous.cellOutput.lock)&&tx.outputs[index].capacity>=previous.cellOutput.capacity,"The original proposal identity or capacity was replaced.");
  const before=TippingData.decode(previous.outputData);
  check(!before.supporter_lock_hashes.length&&before.granted_at===0n,"A supported or granted proposal cannot be rejected or resubmitted.");
  check(ccc.hexFrom(data.proposer_lock_hash)===ccc.hexFrom(before.proposer_lock_hash),"Resubmission cannot change the original proposer.");
  if(value.action==="reject"){
   check(before.status==="created"&&data.status.startsWith("rejected:")&&data.status.slice(9).trim()&&data.status.slice(9).length<=1000&&ccc.hexFrom(TippingData.encode({...data,status:before.status}))===previous.outputData,"The rejection changes unrelated proposal fields or lacks a reason.");
  }else check(value.action==="resubmit"&&before.status.startsWith("rejected:")&&before.status.slice(9).trim()&&actor===ccc.hexFrom(before.proposer_lock_hash)&&data.status==="created","Invalid original-proposer resubmission.");
 }else check(value.action==="create"&&ccc.hashTypeId(tx.inputs[0],index)===value.campaignTypeId&&ccc.hexFrom(data.proposer_lock_hash)===actor&&data.status==="created","Invalid proposal creation.");
 // A rejection preserves the original creation time and metadata. Legacy
 // proposals without an expiry tag use the reviewed registry. A resubmission
 // starts a new term from its own output, independent of the rejected input.
 let expiresAt:number|null=null;
 if(value.schema==="ckboost-community-tip-prepared/v1"||value.phase==="signed"){
  const prefix="ckboost:expiration-seconds:";
  const tags=data.metadata.contribution_type_tags.filter(t=>t.startsWith(prefix));
  const maximum=policy.tipping.expirationSeconds;
  const seconds=tags[0]?.slice(prefix.length)??maximum;
  const requireTag=value.schema==="ckboost-community-tip-prepared/v1"&&value.action!=="reject";
  check(tags.length<=1&&(!requireTag||tags.length===1)&&/^\d{1,10}$/.test(seconds),"The proposal expiration is missing or ambiguous.");
  if(tags.length)tipExpirationTag(seconds,maximum);
  if(BigInt(seconds)>0n){
   // The contract accepts legacy Unix seconds as well as milliseconds.
   const timestamp=data.metadata.creation_timestamp;
   const created=timestamp>=946684800n&&timestamp<=4102444800n?timestamp*1000n:timestamp;
   check(created>=946684800000n&&created<=4102444800000n,"Invalid proposal creation time.");
   expiresAt=Number(created+BigInt(seconds)*1000n);
   check(Number.isSafeInteger(expiresAt)&&expiresAt<=8_640_000_000_000_000,"Invalid proposal deadline.");
  }
  // Saved receipts may have a missing, null or stale deadline. Only the
  // validated output and registry above determine whether a send is allowed.
  if(value.schema==="ckboost-community-tip-prepared/v1")check(value.expiresAt===undefined||value.expiresAt===expiresAt,"The reviewed proposal deadline changed.");
 }
 return {tx,expiresAt};
}
async function freshAction(signer:ccc.Signer,value:CommunityTipPrepared|CommunityTipReceipt,guard:()=>boolean){
 check(guard(),"The wallet or operation changed.");
 const {tx,expiresAt}=validateCommunityTipAction(value);
 const expiredMessage=value.action==="reject"?"This proposal has expired. No rejection can be submitted."
  :value.schema==="ckboost-community-tip-receipt/v1"?"This signed proposal has expired. Keep its receipt and check confirmation."
  :"This proposal preview has expired. Refresh the preview before signing.";
 const checkDeadline=()=>check(expiresAt===null||Date.now()<expiresAt,expiredMessage);
 checkDeadline();
 const protocol=ccc.Cell.from(value.protocol),scope=await personalTipScope({client:signer.client,protocolCell:protocol,protocolHash:release.protocolHash as ccc.Hex,network:"testnet"} as ProfileReadScope,signer);check(scope.lockHash===value.actorLockHash&&(await readCommunityTipCapability(scope)).available,"The wallet or reviewed QA contract changed.");
 await Promise.all([...value.inputs,value.protocol,value.registry,...(value.user?[value.user]:[])].map(async snapshot=>{
  const c=ccc.Cell.from(snapshot),live=await withProfileDeadline(()=>scope.client.getCellLiveNoCache(c.outPoint,true,true));
  check(live?.outPoint.eq(c.outPoint)&&live.cellOutput.eq(c.cellOutput)&&live.outputData===c.outputData,"A reviewed proposal prerequisite or input changed.");
 }));
 const wallet=await signer.getRecommendedAddressObj();
 check(guard()&&signer.client===scope.client&&wallet.script.hash()===value.actorLockHash,"The wallet or operation changed.");
 checkDeadline();
 return tx;
}
const proposalLabels: Record<CommunityTipAction, string> = {
  create: "Create proposal",
  resubmit: "Resubmit proposal",
  reject: "Reject proposal",
};
export const communityTipTransport=createWorkflowSignedAction<CommunityTipPrepared,CommunityTipReceipt>({
  receiptSchema:"ckboost-community-tip-receipt/v1",
  key:(id,actor)=>`ckboost:community-tip:${release.profileHash}:${id}:${actor}`,
  label:receipt=>proposalLabels[receipt.action],
  validate:validateCommunityTipAction,fresh:freshAction,
  receipt:(value,signedHex)=>({...value,schema:"ckboost-community-tip-receipt/v1",phase:"signed",transactionHex:signedHex}),
});
export async function confirmCommunityTipAction(scope:ProfileReadScope,receipt:CommunityTipReceipt){const {tx}=validateCommunityTipAction(receipt),parent=await scope.client.getTransactionNoCache(receipt.transactionHash);if(parent?.status!=="committed"||parent.blockNumber==null)return false;check(parent.transaction.hash()===tx.hash()&&ccc.hexFrom(parent.transaction.toBytes())===receipt.transactionHex,"The confirmed proposal differs from the saved public receipt.");const [header,tip]=await Promise.all([scope.client.getHeaderByNumberNoCache(parent.blockNumber),scope.client.getTipHeader()]);check(header?.hash===parent.blockHash,"The proposal transaction is not canonical.");return tip.number-parent.blockNumber+1n>=6n;}
