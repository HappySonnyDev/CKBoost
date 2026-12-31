import {readFileSync} from "node:fs";
import path from "node:path";
import {ccc} from '@ckb-ccc/connector-react';
import {neventEncode} from 'nostr-tools/nip19';
import {Tipping} from 'ssri-ckboost';
import {ConnectedTypeID,ProtocolData,TippingData,UserData} from 'ssri-ckboost/types';
import base from './fixtures/community-base-v5.json';
import {communityTipTransport,confirmCommunityTipAction,makeCommunityTipData,prepareCommunityTipAction,readCommunityTipCapability,validateCommunityTipAction,type CommunityTipPrepared,type CommunityTipReceipt} from '../community-tipping-transactions';
import {decodeAdminRegistry,encodeAdminRegistry} from '../admin-registry-model';
import {readProtocolAdminRegistry} from '../admin-registry-service';
import {reviewedQaDeploymentReaders} from '../reviewed-qa-deployment';
import {makeProfileReadScope} from '../profile-model';
import {COMMUNITY_RELEASE} from '../../ckb/community-release-pins.mjs';
import {getIsolatedRuntime,type IsolatedRuntimeConfig} from '../../ckb/isolated-runtime.mjs';
import {deploymentManager} from '../../ckb/deployment-manager';
import {registerPendingTransaction} from '../../pending-transactions';
import {workflowCellJson,workflowOperatorLock} from '../reward-workflow-code';
import {adminUsersFixture} from './admin-users-fixtures';
import {decodeTippingContent} from '../tipping-content';
import {buildProtocolTipRows} from '../admin-tipping-model';
jest.mock('@ckb-ccc/connector-react',()=>({ccc:jest.requireActual('@ckb-ccc/core'),ssri:{ExecutorJsonRpc:jest.fn()},KnownScript:{Secp256k1Blake160:'secp'}}));
jest.mock('../../ckb/isolated-runtime.mjs',()=>({...jest.requireActual('../../ckb/isolated-runtime.mjs'),getIsolatedRuntime:jest.fn(()=>jest.requireActual('./fixtures/community-base-v5.json'))}));
jest.mock('../admin-registry-service',()=>({readProtocolAdminRegistry:jest.fn()}));
jest.mock('../reviewed-qa-deployment',()=>({reviewedQaDeploymentReaders:jest.fn()}));
jest.mock('../../pending-transactions',()=>({registerPendingTransaction:jest.fn()}));
const h=(x:string)=>`0x${x.repeat(64)}` as ccc.Hex;
function fixture(){
 const owner=workflowOperatorLock(),fund=ccc.Cell.from({outPoint:{txHash:h('a'),index:0},cellOutput:{lock:owner,capacity:10000n*100_000_000n},outputData:'0x'}),input=ccc.CellInput.from({previousOutput:fund.outPoint}),id=ccc.hashTypeId(input,0),type=ccc.Script.from({codeHash:base.current.testnet.ckboostTippingType.typeHash,hashType:'type',args:ccc.hexFrom(ConnectedTypeID.encode({type_id:id,connected_key:base.protocol.typeHash}))}),lock=ccc.Script.from({codeHash:base.current.testnet.ckboostProtocolLock.typeHash,hashType:'type',args:ccc.hexFrom(ConnectedTypeID.encode({type_id:owner.hash(),connected_key:base.protocol.typeHash}))});
 const p=ProtocolData.decode(base.sources.protocolManifest.protocolDataHex);p.protocol_config.script_code_hashes.ckb_boost_tipping_type_code_hash=type.codeHash;p.protocol_config.script_code_hashes.ckb_boost_funding_lock_code_hash=base.current.testnet.ckboostFundingLock.typeHash as ccc.Hex;
 p.protocol_config.script_code_hashes.ckb_boost_user_type_code_hash=base.current.testnet.ckboostUserType.typeHash as ccc.Hex;
 const protocol=ccc.Cell.from({outPoint:{txHash:h('b'),index:0},cellOutput:{lock:ccc.Script.from(base.sources.protocolManifest.protocolLockScript),type:base.protocol.typeScript},outputData:ccc.hexFrom(ProtocolData.encode(p))}),registry=ccc.Cell.from({outPoint:{txHash:h('c'),index:0},cellOutput:{lock:base.adminRegistry.typeScript,type:base.adminRegistry.typeScript},outputData:encodeAdminRegistry({schema:'ckboost-admin-registry/v1',protocolTypeHash:base.protocol.typeHash as ccc.Hex,revision:'0',tipping:{expirationSeconds:'2592000',approverLockHashes:[],thresholdsShannons:[]},attestations:[],periods:[]})});
 const data=TippingData.decode(ccc.hexFrom(TippingData.encode({target_lock_hash:h('d'),proposer_lock_hash:owner.hash(),supporter_lock_hashes:[],metadata:{contribution_title:'Actual contribution',short_description:'Description',long_description:'',contribution_type_tags:['ckboost:expiration-seconds:604800'],creation_timestamp:1800000000000n},rewards:{points_amount:1,ckb_amount:0,udt_assets:[],nft_assets:[]},status:'created',granted_at:0}))),dataHex=ccc.hexFrom(TippingData.encode(data)),output=ccc.CellOutput.from({lock,type},dataHex),user=ccc.Cell.from({outPoint:{txHash:h('e'),index:0},cellOutput:{lock:owner,type:{codeHash:base.current.testnet.ckboostUserType.typeHash,hashType:'type',args:ccc.hexFrom(ConnectedTypeID.encode({type_id:h('f'),connected_key:base.protocol.typeHash}))}},outputData:ccc.hexFrom(UserData.encode(adminUsersFixture().data))});
 const tx=ccc.Transaction.from({inputs:[input],outputs:[output,{lock:owner,capacity:fund.cellOutput.capacity-output.capacity-100000n}],outputsData:[dataHex,'0x'],cellDeps:[protocol,registry,user].map(c=>({outPoint:c.outPoint,depType:'code' as const})).concat(['ckboostTippingType','ckboostProtocolLock'].map(n=>({outPoint:ccc.OutPoint.from({txHash:base.current.testnet[n as 'ckboostTippingType'].transactionHash as ccc.Hex,index:base.current.testnet[n as 'ckboostTippingType'].index}),depType:'code' as const}))) });
 const value:CommunityTipPrepared={schema:'ckboost-community-tip-prepared/v1',profileHash:base.profileHash,campaignTypeId:id,actorLockHash:owner.hash(),action:'create',transactionHash:tx.hash(),transactionHex:ccc.hexFrom(tx.toBytes()),dataHex,stateIndex:0,previous:null,protocol:workflowCellJson(protocol),registry:workflowCellJson(registry),user:workflowCellJson(user),inputs:[workflowCellJson(fund)],feeShannons:'100000',storageShannons:output.capacity.toString()};return {tx,value};
}
test('accepts a canonical verified-creator proposal with only the actor funding its exact storage',()=>{expect(()=>validateCommunityTipAction(fixture().value)).not.toThrow();});
test("derives the author deadline from the proposal bytes without expiring historical receipts",()=>{
 const {value}=fixture();
 const deadline=1_800_000_000_000+604800000;
 expect(validateCommunityTipAction(value).expiresAt).toBe(deadline);
 expect(()=>validateCommunityTipAction({...value,expiresAt:deadline+1})).toThrow(/deadline changed/);
 expect(()=>validateCommunityTipAction({...value,expiresAt:null})).toThrow(/deadline changed/);
 expect(validateCommunityTipAction({...value,schema:"ckboost-community-tip-receipt/v1",phase:"broadcast-attempted"}).expiresAt).toBeNull();
});
function rejection(tags = ["ckboost:expiration-seconds:60"], created = 1800000000000n, maximum = "2592000") {
 const {tx,value} = fixture();
 const data = TippingData.decode(value.dataHex);
 data.metadata.contribution_type_tags = tags;
 data.metadata.creation_timestamp = created;
 const protocol = ProtocolData.decode(value.protocol.outputData);
 protocol.protocol_config.admin_lock_hash_vec = [value.actorLockHash];
 value.protocol.outputData = ccc.hexFrom(ProtocolData.encode(protocol));
 const registry = decodeAdminRegistry(value.registry.outputData);
 registry.tipping.expirationSeconds = maximum;
 value.registry.outputData = encodeAdminRegistry(registry);
 const previous = ccc.Cell.from({outPoint:{txHash:h("5"),index:0},
  cellOutput:{lock:tx.outputs[0].lock,type:tx.outputs[0].type},outputData:ccc.hexFrom(TippingData.encode(data))});
 tx.addInput(previous);
 const dataHex = ccc.hexFrom(TippingData.encode({...data,status:"rejected:Provide more detail"}));
 tx.outputsData[0] = dataHex;
 tx.outputs[0] = ccc.CellOutput.from({lock:previous.cellOutput.lock,type:previous.cellOutput.type},dataHex);
 const added = tx.outputs[0].capacity - previous.cellOutput.capacity;
 tx.outputs[1].capacity = BigInt(value.inputs[0].cellOutput.capacity) - added - BigInt(value.feeShannons);
 const prepared: CommunityTipPrepared = {...value,action:"reject",dataHex,previous:workflowCellJson(previous),user:null,
  storageShannons:added.toString(),inputs:[...value.inputs,workflowCellJson(previous)],
  transactionHash:tx.hash(),transactionHex:ccc.hexFrom(tx.toBytes())};
 return prepared;
}
test("rejection uses the original proposal time and tag or the reviewed legacy policy",()=>{
 const expiresAt = 1800000060000;
 expect(validateCommunityTipAction(rejection()).expiresAt).toBe(expiresAt);
 expect(validateCommunityTipAction(rejection(["another"],1800000000n,"60")).expiresAt).toBe(expiresAt);
 expect(validateCommunityTipAction(rejection([],1800000000n,"0")).expiresAt).toBeNull();
 expect(()=>validateCommunityTipAction({...rejection(),expiresAt:null})).toThrow(/deadline changed/);
 expect(()=>validateCommunityTipAction({...rejection(),expiresAt:expiresAt+1})).toThrow(/deadline changed/);
});
test.each([["60","60"],[""],["2e3"],["0"],["2592001"]])("invalid rejection expiration %s is blocked",(...values)=>{
 expect(()=>validateCommunityTipAction(rejection(values.map(s=>"ckboost:expiration-seconds:"+s)))).toThrow(/expiration/);
});
test("transport blocks an expired rejection both before signing and when reopening an old unsent signature",async()=>{
 const value = rejection();
 const receipt: CommunityTipReceipt = {...value,schema:"ckboost-community-tip-receipt/v1",phase:"signed",expiresAt:null};
 const signer = {signTransaction:jest.fn(),client:{sendTransaction:jest.fn()}} as unknown as ccc.Signer;
 const storage = {getItem:jest.fn<null|string, [string]>().mockReturnValue(null),setItem:jest.fn(),removeItem:jest.fn()};
 const clock = jest.spyOn(Date,"now").mockReturnValue(1800000060000);
 try {
  storage.getItem.mockImplementation(key=>key.endsWith(":probe")?"0".repeat(200000):null);
  await expect(communityTipTransport.sign(signer,value,()=>true,storage)).rejects.toThrow(/has expired/);
  storage.getItem.mockReturnValue(JSON.stringify(receipt));
  await expect(communityTipTransport.broadcast(signer,value.campaignTypeId,value.actorLockHash,()=>true,storage)).rejects.toThrow(/has expired/);
  expect(signer.signTransaction).not.toHaveBeenCalled();
  expect(signer.client.sendTransaction).not.toHaveBeenCalled();
  const client = {
   getTransactionNoCache:jest.fn().mockResolvedValue({status:"committed",transaction:ccc.Transaction.fromBytes(value.transactionHex),blockNumber:1n,blockHash:h("3")}),
   getHeaderByNumberNoCache:jest.fn().mockResolvedValue({hash:h("3")}), getTipHeader:jest.fn().mockResolvedValue({number:6n}),
  };
  await expect(confirmCommunityTipAction({client} as unknown as ReturnType<typeof makeProfileReadScope>,
   {...receipt,phase:"broadcast-attempted"})).resolves.toBe(true);
 } finally {clock.mockRestore();}
});
test.each(['owner-lock','state-capacity','change-recipient','fee','verification','protocol','missing-code','duplicate-input'])('rejects community action %s changes',mode=>{const {tx,value:v}=fixture();if(mode==='owner-lock')tx.outputs[0].lock=workflowOperatorLock();if(mode==='state-capacity')tx.outputs[0].capacity++;if(mode==='change-recipient')tx.outputs[1].lock=ccc.Script.from({...workflowOperatorLock(),args:'0x01'});if(mode==='fee')v.feeShannons='200000';if(mode==='verification'){const user=UserData.decode(v.user!.outputData);user.verification_data.telegram_personal_chat_id=0n;v.user!.outputData=ccc.hexFrom(UserData.encode(user));}if(mode==='protocol')v.protocol.cellOutput.type={...base.protocol.typeScript,args:h('1')};if(mode==='missing-code')tx.cellDeps=tx.cellDeps.slice(0,3);if(mode==='duplicate-input')tx.addInput(tx.inputs[0]);v.transactionHex=ccc.hexFrom(tx.toBytes());v.transactionHash=tx.hash();expect(()=>validateCommunityTipAction(v)).toThrow();});
function revision(){
 const {tx,value}=fixture(),data=TippingData.decode(value.dataHex);
 const rejected=ccc.hexFrom(TippingData.encode({...data,status:"rejected:Provide more detail",
  metadata:{...data.metadata,creation_timestamp:1700000000000n,contribution_type_tags:["ckboost:expiration-seconds:86400"]}}));
 const previous=ccc.Cell.from({outPoint:{txHash:h("5"),index:0},cellOutput:{lock:tx.outputs[0].lock,type:tx.outputs[0].type},outputData:rejected});
 tx.addInput(previous);
 tx.outputs[0].capacity=previous.cellOutput.capacity;
 tx.outputs[1].capacity=BigInt(value.inputs[0].cellOutput.capacity)-BigInt(value.feeShannons);
 const resubmission:CommunityTipPrepared={...value,action:"resubmit",previous:workflowCellJson(previous),storageShannons:"0",
  inputs:[...value.inputs,workflowCellJson(previous)],transactionHash:tx.hash(),transactionHex:ccc.hexFrom(tx.toBytes())};
 return {value,resubmission};
}
test("resubmission preserves the original tip ID and cannot substitute the rejected input",()=>{
 const {value,resubmission}=revision();
 expect(()=>validateCommunityTipAction(resubmission)).not.toThrow();
 resubmission.previous!.outputData=value.dataHex;
 expect(()=>validateCommunityTipAction(resubmission)).toThrow(/differs from its reviewed input/);
 resubmission.inputs[1].outputData=value.dataHex;
 expect(()=>validateCommunityTipAction(resubmission)).toThrow(/Invalid original-proposer resubmission/);
});
test.each(["create","resubmit"] as const)("recovered %s uses the signed output deadline, blocks late or cancelled sends and keeps confirmation",async action=>{
 const value=action==="create"?fixture().value:revision().resubmission;
 const deadline=1_800_000_000_000+604800000;
 const signed:CommunityTipReceipt={...value,schema:"ckboost-community-tip-receipt/v1",phase:"signed"};
 for(const cached of [undefined,null,deadline-1,deadline+60_000]){
  expect(validateCommunityTipAction({...signed,expiresAt:cached}).expiresAt).toBe(deadline);
 }
 const signer={getRecommendedAddressObj:jest.fn(),signTransaction:jest.fn(),client:{
  estimateCycles:jest.fn(),sendTransaction:jest.fn(),sendTransactionNoCache:jest.fn(),
  getTransactionNoCache:jest.fn().mockResolvedValue({status:"committed",transaction:ccc.Transaction.fromBytes(value.transactionHex),blockNumber:1n,blockHash:h("3")}),
  getHeaderByNumberNoCache:jest.fn().mockResolvedValue({hash:h("3")}), getTipHeader:jest.fn().mockResolvedValue({number:6n}),
 }} as unknown as ccc.Signer;
 const storage={getItem:()=>JSON.stringify({...signed,expiresAt:deadline+60_000}),setItem:jest.fn(),removeItem:jest.fn()};
 const send=(guard:()=>boolean)=>communityTipTransport.broadcast(signer,value.campaignTypeId,value.actorLockHash,guard,storage);
 const clock=jest.spyOn(Date,"now").mockReturnValue(deadline-1);
 try {
  await expect(send(()=>false)).rejects.toThrow(/operation changed/);
  clock.mockReturnValue(deadline);
  await expect(send(()=>true)).rejects.toThrow(/signed proposal has expired/);
  expect(signer.getRecommendedAddressObj).not.toHaveBeenCalled();
  expect(signer.signTransaction).not.toHaveBeenCalled();
  expect(signer.client.estimateCycles).not.toHaveBeenCalled();
  expect(signer.client.sendTransaction).not.toHaveBeenCalled();
  expect(signer.client.sendTransactionNoCache).not.toHaveBeenCalled();
  expect(storage.setItem).not.toHaveBeenCalled();
  expect(storage.removeItem).not.toHaveBeenCalled();
  const scope={client:signer.client} as ReturnType<typeof makeProfileReadScope>;
  await expect(confirmCommunityTipAction(scope,signed)).resolves.toBe(true);
  await expect(confirmCommunityTipAction(scope,{...signed,phase:"broadcast-attempted"})).resolves.toBe(true);
 } finally {clock.mockRestore();}
});
test("a legacy untagged signed proposal uses its registry duration without relaxing current previews",()=>{
 const {value,tx}=fixture(),data=TippingData.decode(value.dataHex);
 data.metadata.contribution_type_tags=["other"];
 value.dataHex=tx.outputsData[0]=ccc.hexFrom(TippingData.encode(data));
 const output=ccc.CellOutput.from({lock:tx.outputs[0].lock,type:tx.outputs[0].type},value.dataHex);
 tx.outputs[1].capacity+=tx.outputs[0].capacity-output.capacity;
 tx.outputs[0]=output;
 value.storageShannons=output.capacity.toString();
 value.transactionHash=tx.hash();
 value.transactionHex=ccc.hexFrom(tx.toBytes());
 expect(()=>validateCommunityTipAction(value)).toThrow(/expiration is missing/);
 const legacy:CommunityTipReceipt={...value,schema:"ckboost-community-tip-receipt/v1",phase:"signed"};
 expect(validateCommunityTipAction(legacy).expiresAt).toBe(1800000000000+2592000000);
 const policy=decodeAdminRegistry(value.registry.outputData);
 policy.tipping.expirationSeconds="0";
 legacy.registry.outputData=encodeAdminRegistry(policy);
 expect(validateCommunityTipAction(legacy).expiresAt).toBeNull();
});
test('supports both original rich metadata and new plain descriptions without interpreting their content',()=>{expect(decodeTippingContent(JSON.stringify({format:'ckboost-tipping-metadata',contentHtml:'<p>Original</p>'}))).toBe('<p>Original</p>');expect(decodeTippingContent(JSON.stringify({contentText:'New **text**'}))).toBe('New **text**');expect(decodeTippingContent('Direct legacy text')).toBe('Direct legacy text');});

describe("community proposals on the isolated v6 release",()=>{
 const originalManifest=process.env.NEXT_PUBLIC_CKBOOST_ADMIN_TIPPING;
 afterEach(()=>{
  jest.mocked(getIsolatedRuntime).mockReturnValue(base as IsolatedRuntimeConfig);
  jest.restoreAllMocks();jest.clearAllMocks();
  if(originalManifest===undefined)delete process.env.NEXT_PUBLIC_CKBOOST_ADMIN_TIPPING;
  else process.env.NEXT_PUBLIC_CKBOOST_ADMIN_TIPPING=originalManifest;
 });

 // Keep the real v6 capability checks. Only the canonical deployment lookup,
 // registry read and node results are substituted with offline fixtures.
 function qa(){
  const {value}=fixture(),protocol=ccc.Cell.from(value.protocol),registry=ccc.Cell.from(value.registry),user=ccc.Cell.from(value.user!);
  const names=["ckboostProtocolLock","ckboostTippingType","ckboostFundingLock"] as const;
  const outputs=names.map(name=>({lock:workflowOperatorLock(),type:base.current.testnet[name].typeScript}));
  const outputsData=names.map(name=>ccc.hexFrom(readFileSync(path.join(process.cwd(),"public",COMMUNITY_RELEASE.codes[name].path))));
  const deployment=ccc.Transaction.from({outputs,outputsData}),transactionHash=deployment.hash(),revisionHash=h("7");
  const codes=names.map((name,i)=>({name,...base.current.testnet[name],transactionHash,index:ccc.numToHex(i),
   dataHash:COMMUNITY_RELEASE.codes[name].dataHash,contractSize:COMMUNITY_RELEASE.codes[name].byteLength}));
  const runtime={...base,schema:"ckboost-isolated-testnet-runtime/v6",revisionHash,
   current:{...base.current,testnet:{...base.current.testnet,...Object.fromEntries(codes.map(c=>[c.name,c]))}},
   communityAuthorization:{releaseId:COMMUNITY_RELEASE.releaseId,revisionHash,transactionHash,blockNumber:"0x64",codes}};
  jest.mocked(getIsolatedRuntime).mockReturnValue(runtime as IsolatedRuntimeConfig);
  process.env.NEXT_PUBLIC_CKBOOST_ADMIN_TIPPING=JSON.stringify(base.adminTipping);
  const snapshot={available:true,unavailableReason:null,cell:registry,data:decodeAdminRegistry(registry.outputData),transactionHash:registry.outPoint.txHash};
  jest.mocked(readProtocolAdminRegistry).mockResolvedValue(snapshot);
  const read=jest.fn(async()=>({transaction:deployment,blockNumber:100n}));
  jest.mocked(reviewedQaDeploymentReaders).mockReturnValue(new Map([[transactionHash,read]]));
  const codeCells=deployment.outputs.map((cellOutput,index)=>ccc.Cell.from({outPoint:{txHash:transactionHash,index},cellOutput,outputData:"0x"}));
  const client=adminUsersFixture().client;
  const live=jest.fn(async(point:ccc.OutPointLike)=>codeCells.find(c=>c.outPoint.eq(point)));
  const indexed=jest.fn(async(search:Parameters<ccc.Client["findCellsPaged"]>[0])=>({
   cells:search.scriptType==="lock"?[user]:[...codeCells,protocol].filter(c=>c.cellOutput.type?.eq(search.script)),lastCursor:"done"
  }));
  client.getCellLiveNoCache=live;client.findCellsPaged=indexed;
  client.getTipHeader=jest.fn().mockResolvedValue({timestamp:BigInt(Date.now())});
  const address=ccc.Address.fromScript(user.cellOutput.lock,client);
  const scope=makeProfileReadScope(client,protocol,address,"testnet");
  const signer={client,getRecommendedAddressObj:jest.fn().mockResolvedValue(address),prepareTransaction:jest.fn(async tx=>tx),sendTransaction:jest.fn(),signTransaction:jest.fn()} as unknown as ccc.Signer;
  const draft={title:"Community proposal",summary:"QA",recipient:address.toString(),expirationSeconds:"604800",rewards:[{assetId:"points",amount:"1"}]};
  return {runtime,scope,client,read,live,indexed,codeCells,deployment,signer,draft,user,snapshot};
 }
 function withLiveInputs(value:CommunityTipPrepared) {
  const {client,signer,live,codeCells}=qa();
  const tx=ccc.Transaction.fromBytes(value.transactionHex);
  tx.cellDeps=tx.cellDeps.slice(0,3);
  tx.addCellDeps(...codeCells.slice(0,2).map(c=>({outPoint:c.outPoint,depType:"code" as const})));
  const cells=[...codeCells,...value.inputs.map(c=>ccc.Cell.from(c)),ccc.Cell.from(value.protocol),
   ccc.Cell.from(value.registry),...(value.user?[ccc.Cell.from(value.user)]:[])];
  live.mockImplementation(async point=>cells.find(c=>c.outPoint.eq(point)));
  return {client,signer,tx,value:{...value,transactionHex:ccc.hexFrom(tx.toBytes()),transactionHash:tx.hash()}};
 }
 test.each([
  ["create","Create proposal"], ["resubmit","Resubmit proposal"], ["reject","Reject proposal"],
 ] as const)("records the verified %s action in history exactly once",async (action,label)=>{
  jest.spyOn(Date,"now").mockReturnValue(1_800_000_000_001);
  const prepared=action==="create"?fixture().value:action==="resubmit"?revision().resubmission:rejection();
  const {client,signer,tx,value}=withLiveInputs(prepared);
  let saved=JSON.stringify({...value,schema:"ckboost-community-tip-receipt/v1",phase:"signed"});
  const storage={getItem:()=>saved,setItem:(_key:string,raw:string)=>{saved=raw;},removeItem:jest.fn()};
  client.estimateCycles=jest.fn().mockResolvedValue(1n);
  client.sendTransactionNoCache=jest.fn().mockResolvedValue(value.transactionHash);
  client.sendTransaction=jest.fn(async function (this:ccc.Client){return this.sendTransactionNoCache(tx);});
  const send=()=>communityTipTransport.broadcast(signer,value.campaignTypeId,value.actorLockHash,()=>true,storage);
  await expect(send()).resolves.toMatchObject({phase:"broadcast-attempted"});
  await expect(send()).rejects.toThrow(/Check confirmation/);
  expect(registerPendingTransaction).toHaveBeenCalledTimes(1);
  expect(registerPendingTransaction).toHaveBeenCalledWith(value.transactionHash,expect.objectContaining({label,actorLockHash:value.actorLockHash}));
  expect(client.sendTransactionNoCache).toHaveBeenCalledTimes(1);
  expect(signer.signTransaction).not.toHaveBeenCalled();
 });
 test.each(["ready","invalid preparation","expired","expired during preparation","stale guard"])(
  "announces a new proposal wallet request exactly at the signing handoff (%s)", async mode=>{
   const {signer,value}=withLiveInputs(fixture().value);
   const entries=new Map<string,string>();
   const storage={getItem:(key:string)=>entries.get(key)??null,setItem:(key:string,v:string)=>{entries.set(key,v);},
    removeItem:(key:string)=>{entries.delete(key);}};
   const deadline=1_800_000_000_000+604800000;
   const clock=jest.spyOn(Date,"now").mockReturnValue(mode==="expired"?deadline:deadline-1);
   const events:string[]=[];
   let active=true;
   const guard=()=>{
    const current=active;
    if(current&&events.length===1&&jest.mocked(readProtocolAdminRegistry).mock.calls.length===2){
     events.push("second verification");
     if(mode==="stale guard")active=false;
    }
    return current;
   };
   jest.mocked(signer.prepareTransaction).mockImplementation(async raw=>{
    expect(readProtocolAdminRegistry).toHaveBeenCalledTimes(1);
    events.push("prepared");
    const tx=ccc.Transaction.from(raw);
    if(mode==="invalid preparation")tx.outputs[1].capacity--;
    if(mode==="expired during preparation")clock.mockReturnValue(deadline);
    return tx;
   });
   const onWalletRequest=jest.fn(()=>{events.push("request");});
   jest.mocked(signer.signTransaction).mockImplementation(async raw=>{
    events.push("sign");
    return ccc.Transaction.from(raw);
   });
   const result=communityTipTransport.sign(signer,value,guard,storage,onWalletRequest);
   if(mode==="ready"){
    await expect(result).resolves.toMatchObject({phase:"signed",transactionHash:value.transactionHash});
    expect(events).toEqual(["prepared","second verification","request","sign"]);
    expect(onWalletRequest).toHaveBeenCalledTimes(1);
    expect(signer.signTransaction).toHaveBeenCalledTimes(1);
    await expect(communityTipTransport.sign(signer,value,guard,storage,onWalletRequest)).rejects.toThrow(/already saved/);
    expect(onWalletRequest).toHaveBeenCalledTimes(1);
   }else{
    await expect(result).rejects.toThrow(mode==="stale guard"?/wallet or page changed/i:
     mode==="invalid preparation"?/preparation changed/:/expired/);
    expect(onWalletRequest).not.toHaveBeenCalled();
    expect(signer.signTransaction).not.toHaveBeenCalled();
    expect(entries.size).toBe(0);
   }
   expect(signer.sendTransaction).not.toHaveBeenCalled();
  });
 test.each(["expiry","account switch"])("rechecks a recovered revision at the final send boundary after %s", async change=>{
  const {client,signer,tx,value}=withLiveInputs(revision().resubmission);
  const receipt:CommunityTipReceipt={...value,schema:"ckboost-community-tip-receipt/v1",phase:"signed"};
  const deadline=1_800_000_000_000+604800000;
  const clock=jest.spyOn(Date,"now").mockReturnValue(deadline-1);
  let active=true;
  client.estimateCycles=jest.fn().mockResolvedValue(1n);
  client.sendTransactionNoCache=jest.fn();
  client.sendTransaction=jest.fn(async function (this:ccc.Client){
   if(change==="expiry")clock.mockReturnValue(deadline);
   else active=false;
   return this.sendTransactionNoCache(tx);
  });
  const storage={getItem:()=>JSON.stringify(receipt),setItem:jest.fn(),removeItem:jest.fn()};
  await expect(communityTipTransport.broadcast(signer,value.campaignTypeId,value.actorLockHash,()=>active,storage))
   .rejects.toThrow(change==="expiry"?/signed proposal has expired/:/operation changed/);
  expect(client.sendTransaction).toHaveBeenCalledTimes(1);
  expect(client.sendTransactionNoCache).not.toHaveBeenCalled();
  expect(storage.setItem).not.toHaveBeenCalled();
  expect(signer.signTransaction).not.toHaveBeenCalled();
  expect(registerPendingTransaction).not.toHaveBeenCalled();
 });
 test("uses one reviewed deployment and only data-free exact live code reads",async()=>{
  const {scope,read,live,indexed,codeCells}=qa();
  await expect(readCommunityTipCapability(scope)).resolves.toEqual({available:true,reason:null});
  expect(read).toHaveBeenCalledTimes(1);expect(indexed).toHaveBeenCalledTimes(3);expect(live).toHaveBeenCalledTimes(3);
  for(const cell of codeCells)expect(live).toHaveBeenCalledWith(cell.outPoint,false,true);
  for(const [search] of indexed.mock.calls)expect(search).toMatchObject({withData:false,scriptSearchMode:"exact"});
 });
 test("fails closed for v5, a different network, changed revision or mismatched code identity",async()=>{
  const {scope,runtime,live}=qa();
  const unavailable={available:false};
  jest.mocked(getIsolatedRuntime).mockReturnValue(base as IsolatedRuntimeConfig);
  await expect(readCommunityTipCapability(scope)).resolves.toMatchObject(unavailable);
  jest.mocked(getIsolatedRuntime).mockReturnValue(runtime as IsolatedRuntimeConfig);
  await expect(readCommunityTipCapability({...scope,network:"mainnet"})).resolves.toMatchObject(unavailable);
  runtime.communityAuthorization.revisionHash=h("5");
  await expect(readCommunityTipCapability(scope)).resolves.toMatchObject(unavailable);
  runtime.communityAuthorization.revisionHash=runtime.revisionHash;
  runtime.current.testnet.ckboostTippingType.typeHash=h("1");
  await expect(readCommunityTipCapability(scope)).resolves.toMatchObject(unavailable);
  expect(readProtocolAdminRegistry).not.toHaveBeenCalled();expect(live).not.toHaveBeenCalled();
 });
 test("does not accept stale live code or changed executable bytes",async()=>{
  const {scope,live,deployment}=qa();
  live.mockResolvedValueOnce(undefined);
  await expect(readCommunityTipCapability(scope)).rejects.toThrow(/no longer live/);
  deployment.outputsData[0]="0x01";
  await expect(readCommunityTipCapability(scope)).rejects.toThrow(/differs from the reviewed release/);
 });
 test("only accepts verified actors, policy expiration and representable CKB rewards",async()=>{
  const {scope,draft,user}=qa(),now=BigInt(Date.now());
  await expect(makeCommunityTipData(scope,draft,now)).resolves.toMatchObject({data:{status:"created",rewards:{points_amount:1n}}});
  await expect(makeCommunityTipData(scope,{...draft,expirationSeconds:"0"},now)).rejects.toThrow(/expiration/);
  await expect(makeCommunityTipData(scope,{...draft,expirationSeconds:"invalid"},now)).rejects.toThrow(/expiration/);
  await expect(makeCommunityTipData(scope,{...draft,rewards:[{assetId:"ckb",amount:"184467440737.09551616"}]},now)).rejects.toThrow(/maximum cell capacity/);
  const data=UserData.decode(user.outputData);data.verification_data.telegram_personal_chat_id=0n;user.outputData=ccc.hexFrom(UserData.encode(data));
  await expect(makeCommunityTipData(scope,draft,now)).rejects.toThrow(/Telegram/);
 });
 test("encodes the category and unique tags before the expiration, with only a short description and a pointer on chain",async()=>{
  const {scope,draft}=qa(),now=BigInt(Date.now());
  const extra={...draft,contributionType:"Analysis",additionalTags:["CKB"," 文档 ","ckb","analysis"],
   fullDescription:"Full text kept in the signed event",recipientMode:"address" as const};
  await expect(makeCommunityTipData(scope,extra,now)).rejects.toThrow(/signed full description/);
  const descriptionNevent=neventEncode({id:"ab".repeat(32)});
  const {data}=await makeCommunityTipData(scope,{...extra,descriptionNevent},now);
  const decoded=TippingData.decode(TippingData.encode(data));
  expect(decoded.metadata).toEqual({contribution_title:draft.title,short_description:draft.summary,
   long_description:descriptionNevent,contribution_type_tags:["Analysis","CKB","文档","ckboost:expiration-seconds:604800"],
   creation_timestamp:now});
  expect(ccc.hexFrom(decoded.target_lock_hash)).toBe(scope.lockHash);
  const legacy=await makeCommunityTipData(scope,draft,now);
  expect(legacy.data.metadata.contribution_type_tags).toEqual(["ckboost:expiration-seconds:604800"]);
  for(const change of [{contributionType:"Other"},{additionalTags:["ckboost:expiration-seconds:5"]},
    {fullDescription:" "},{recipientMode:"lockHash" as const,recipient:h("0")}]){
   await expect(makeCommunityTipData(scope,{...extra,descriptionNevent,...change},now)).rejects.toThrow();
  }
 });
 test("a lock hash resolves through a committed and live User Cell and rejects stale evidence without a public fallback",async()=>{
  const {scope,draft,user,client,indexed,live}=qa();
  const target=adminUsersFixture().targetLock;
  const parent=ccc.Transaction.from({outputs:[{...user.cellOutput,lock:target}],outputsData:[user.outputData]});
  const cell=ccc.Cell.from({outPoint:{txHash:parent.hash(),index:0},cellOutput:parent.outputs[0],outputData:user.outputData});
  indexed.mockImplementation(async search=>({cells:search.scriptType==="lock"?[user]:[cell],lastCursor:"done"}));
  client.getTransactionNoCache=jest.fn().mockResolvedValue({status:"committed",transaction:parent,blockNumber:1n});
  live.mockResolvedValueOnce(cell).mockResolvedValueOnce(undefined);
  const input={...draft,recipientMode:"lockHash" as const,recipient:"0x"+target.hash().slice(2).toUpperCase()};
  const {data}=await makeCommunityTipData(scope,input,BigInt(Date.now()));
  expect(data.target_lock_hash).toBe(target.hash());
  await expect(makeCommunityTipData(scope,input,BigInt(Date.now()))).rejects.toThrow(/no longer live/);
 });
 test("only a missing profile may use the exact public script and a mismatched preimage cannot become a recipient",async()=>{
  const {scope,draft,client}=qa(), target=adminUsersFixture().targetLock;
  client.getTransactionNoCache=jest.fn();
  const original=global.fetch,timeout=AbortSignal.timeout;
  // This Jest DOM version omits the static timeout constructor.
  if(!timeout) AbortSignal.timeout=()=>new AbortController().signal;
  const request=jest.fn().mockResolvedValue({ok:true,json:async()=>({code_hash:target.codeHash,hash_type:target.hashType,args:target.args})});
  global.fetch=request;
  try{
   const input={...draft,recipientMode:"lockHash" as const,recipient:target.hash()};
   const {data}=await makeCommunityTipData(scope,input,BigInt(Date.now()));
   expect(data.target_lock_hash).toBe(target.hash());
   expect(request).toHaveBeenCalledWith("/api/resolve-lock-script?hash="+target.hash(),expect.anything());
   await expect(makeCommunityTipData(scope,{...input,recipient:h("5")},BigInt(Date.now()))).rejects.toThrow(/does not match/);
  }finally{
   global.fetch=original;
   if(!timeout) Reflect.deleteProperty(AbortSignal,"timeout");
  }
 });
 test("does not prepare a proposal with a switched wallet",async()=>{
  const {scope,signer,draft}=qa();
  await expect(prepareCommunityTipAction(scope,signer,"create",{draft,expectedActor:h("5")})).rejects.toThrow(/wallet changed/);
  expect(readProtocolAdminRegistry).not.toHaveBeenCalled();
 });
 function mockFundingCandidates(signer:ccc.Signer,lock:ccc.Script,...eligible:ccc.Cell[]){
  const other=ccc.Script.from({...lock,args:h("2")});
  const candidate=(index:number,owner:ccc.Script,type?:ccc.Script,outputData:ccc.Hex="0x")=>ccc.Cell.from({
   outPoint:{txHash:h("3"),index},cellOutput:{lock:owner,type,capacity:10_000n*100_000_000n},outputData,
  });
  signer.findCells=jest.fn(()=>{throw new Error("Do not collect from all wallet addresses");});
  signer.client.findCells=jest.fn(async function*(){
   yield candidate(0,other);
   yield candidate(1,lock,other);
   yield candidate(2,lock,undefined,"0x01");
   yield* eligible;
  });
 }
 test.each(["empty","too small","network failure"])("stops unsigned proposal funding with the correct error (%s)",async mode=>{
  const {scope,signer,client,draft,codeCells}=qa();
  const small=ccc.Cell.from({outPoint:{txHash:h("4"),index:0},cellOutput:{lock:scope.walletLock,capacity:100n*100_000_000n},outputData:"0x"});
  mockFundingCandidates(signer,scope.walletLock,...(mode==="too small"?[small]:[]));
  if(mode==="network failure")client.findCells=jest.fn(()=>{throw new Error("Indexer unavailable");});
  client.getKnownScript=jest.fn().mockResolvedValue({codeHash:h("9"),hashType:"type",cellDeps:[]});
  client.sendTransaction=jest.fn();
  jest.spyOn(deploymentManager,"getContractOutPoint").mockReturnValue(codeCells[1].outPoint);
  jest.spyOn(Tipping.prototype,"updateTipping").mockImplementation(async(funder,_next,raw)=>{
   const tx=ccc.Transaction.fromBytes(raw!.toBytes());
   await tx.completeInputsAtLeastOne(funder);
   tx.addOutput({lock:scope.walletLock,capacity:500n*100_000_000n},"0x");
   await tx.completeInputsByCapacity(funder);
   throw new Error("Unexpected funding success");
  });
  await expect(prepareCommunityTipAction(scope,signer,"create",{draft})).rejects.toThrow(
   mode==="network failure"?/Indexer unavailable/:/Add plain tCKB to the current wallet address/);
  expect(signer.findCells).not.toHaveBeenCalled();
  expect(signer.signTransaction).not.toHaveBeenCalled();
  expect(signer.sendTransaction).not.toHaveBeenCalled();
  expect(client.sendTransaction).not.toHaveBeenCalled();
  expect(registerPendingTransaction).not.toHaveBeenCalled();
 });
 test("zero-storage resubmission includes the fee input's wallet dependency and witness before review",async()=>{
  const {scope,client,signer,codeCells,draft,snapshot,user}=qa();
  const {tx,value}=fixture(),data=TippingData.decode(value.dataHex);
  data.status="rejected:Provide the profile update reference";
  const encoded=ccc.hexFrom(TippingData.encode(data));
  const parent=ccc.Transaction.from({
   outputs:[{...tx.outputs[0],capacity:676n*100_000_000n},ccc.Cell.from(value.inputs[0]).cellOutput],
   outputsData:[encoded,"0x"],
  });
  const [previous,fund]=parent.outputs.map((cellOutput,index)=>ccc.Cell.from({
   outPoint:{txHash:parent.hash(),index},cellOutput,outputData:parent.outputsData[index],
  }));
  const [row]=buildProtocolTipRows(scope,[{id:value.campaignTypeId as ccc.Hex,cell:previous,data}],snapshot.data.tipping);
  client.findCellsPaged=jest.fn(async search=>({
   cells:search.scriptType==="lock"?[user]:[...codeCells,scope.protocolCell,previous].filter(c=>c.cellOutput.type?.eq(search.script)),lastCursor:"done"
  }));
  client.getTransaction=jest.fn().mockResolvedValue({status:"committed",transaction:parent});
  client.getFeeRate=jest.fn().mockResolvedValue(20000n);
  client.getKnownScript=jest.fn().mockResolvedValue({codeHash:h("9"),hashType:"type",cellDeps:[]});
  const walletDep={outPoint:ccc.OutPoint.from({txHash:h("8"),index:0}),depType:"code" as const};
  mockFundingCandidates(signer,scope.walletLock,fund);
  jest.mocked(signer.prepareTransaction).mockImplementation(async raw=>{
   // The connector returns its own instance, never mutating the SDK transaction.
   const prepared=ccc.Transaction.from(raw).clone();
   if(prepared.inputs.some(i=>i.previousOutput.eq(fund.outPoint))){
    prepared.addCellDeps(walletDep);
    prepared.witnesses=["0x",ccc.hexFrom(ccc.WitnessArgs.from({lock:ccc.hexFrom(new Uint8Array(85))}).toBytes())];
   }
   return prepared;
  });
  jest.spyOn(deploymentManager,"getContractOutPoint").mockImplementation((_,name)=>codeCells[name==="ckboostTippingType"?1:0].outPoint);
  jest.spyOn(deploymentManager,"getContractCodeHash").mockImplementation((_,name)=>codeCells[name==="ckboostTippingType"?1:0].cellOutput.type!.hash());
  // Resolve the SDK's own CCC, as the real SSRI response does. Keep its actual fee loop.
  const sdk=jest.requireActual<typeof import("@ckb-ccc/core")>(require.resolve("@ckb-ccc/core",{paths:[path.resolve(process.cwd(),"../packages/ssri-ckboost")]})).ccc;
  jest.spyOn(sdk.Transaction.prototype,"addCellDepsOfKnownScripts").mockResolvedValue(undefined);
  jest.spyOn(Tipping.prototype,"updateTipping").mockImplementation(async(_signer,next,raw)=>{
   const body=sdk.Transaction.fromBytes(raw!.toBytes());
   body.addInput(previous);
   body.addOutput(previous.cellOutput,ccc.hexFrom(TippingData.encode(next)));
   body.addCellDeps({outPoint:codeCells[1].outPoint,depType:"code"},{outPoint:scope.protocolCell.outPoint,depType:"code"});
   return {res:body} as never;
  });
  const preview=await prepareCommunityTipAction(scope,signer,"resubmit",{draft,row,expectedActor:scope.lockHash});
  const reviewed=validateCommunityTipAction(preview).tx;
  expect(preview.expiresAt).toBe(Number(TippingData.decode(preview.dataHex).metadata.creation_timestamp)+Number(draft.expirationSeconds)*1000);
  expect(preview.storageShannons).toBe("0");
  expect(signer.findCells).not.toHaveBeenCalled();
  expect(reviewed.inputs.map(i=>i.previousOutput)).toEqual([previous.outPoint,fund.outPoint]);
  expect(reviewed.cellDeps.some(d=>d.outPoint.eq(walletDep.outPoint))).toBe(true);
  expect(ccc.bytesFrom(ccc.WitnessArgs.fromBytes(reviewed.witnesses[1]).lock!)).toHaveLength(85);
  expect(preview.feeShannons).toBe(reviewed.estimateFee(20000n).toString());
  expect((await signer.prepareTransaction(reviewed)).hash()).toBe(preview.transactionHash);
  expect(signer.signTransaction).not.toHaveBeenCalled();
  expect(signer.sendTransaction).not.toHaveBeenCalled();
  expect(registerPendingTransaction).not.toHaveBeenCalled();
 });
 test.each([false,true])("verifies the final unsigned preview without signing or sending (wallet changed: %s)",async changed=>{
  const {scope,signer,client,draft,codeCells,read,user,snapshot}=qa();
  const fund=ccc.Cell.from(fixture().value.inputs[0]);
  const parent=ccc.Transaction.from({outputs:[fund.cellOutput],outputsData:["0x"]});
  client.getTransaction=jest.fn().mockResolvedValue({status:"committed",transaction:parent});
  client.getFeeRate=jest.fn().mockResolvedValue(1000n);
  mockFundingCandidates(signer,scope.walletLock,ccc.Cell.from({outPoint:{txHash:parent.hash(),index:0},cellOutput:fund.cellOutput,outputData:"0x"}));
  jest.spyOn(deploymentManager,"getContractOutPoint").mockImplementation((_,name)=>codeCells[name==="ckboostTippingType"?1:0].outPoint);
  jest.spyOn(deploymentManager,"getContractCodeHash").mockImplementation((_,name)=>codeCells[name==="ckboostTippingType"?1:0].cellOutput.type!.hash());
  jest.spyOn(ccc.Transaction.prototype,"addCellDepsOfKnownScripts").mockResolvedValue(undefined);
  jest.spyOn(ccc.Transaction.prototype,"completeInputsByCapacity").mockResolvedValue(0);
  jest.spyOn(ccc.Transaction.prototype,"completeFeeBy").mockResolvedValue([0,true]);
  jest.spyOn(Tipping.prototype,"updateTipping").mockImplementation(async(funder,data,raw)=>{
   const tx=ccc.Transaction.fromBytes(raw!.toBytes()),encoded=ccc.hexFrom(TippingData.encode(data));
   await tx.completeInputsAtLeastOne(funder);
   tx.addCellDeps({outPoint:codeCells[1].outPoint,depType:"code"},{outPoint:scope.protocolCell.outPoint,depType:"code"});
   const type=ccc.Script.from({codeHash:codeCells[1].cellOutput.type!.hash(),hashType:"type",args:ccc.hexFrom(ConnectedTypeID.encode({type_id:ccc.hashTypeId(tx.inputs[0],0),connected_key:scope.protocolHash}))});
   const lock=ccc.Script.from({codeHash:codeCells[0].cellOutput.type!.hash(),hashType:"type",args:ccc.hexFrom(ConnectedTypeID.encode({type_id:scope.lockHash,connected_key:scope.protocolHash}))});
   tx.addOutput({lock,type},encoded);
   tx.addOutput({lock:scope.walletLock,capacity:fund.cellOutput.capacity-tx.outputs[0].capacity-1000n},"0x");
   return {res:tx} as never;
  });
  const publicScope=makeProfileReadScope(client,scope.protocolCell,ccc.Address.fromScript(scope.protocolCell.cellOutput.lock,client),"testnet");
  if(changed){
   jest.mocked(signer.prepareTransaction)
    .mockImplementationOnce(async raw=>ccc.Transaction.from(raw))
    .mockImplementationOnce(async raw=>{
     const modified=ccc.Transaction.from(raw).clone();
     modified.addCellDeps({outPoint:{txHash:h("8"),index:0},depType:"code"});
     return modified;
    });
   await expect(prepareCommunityTipAction(publicScope,signer,"create",{draft,expectedActor:scope.lockHash})).rejects.toThrow(/Wallet preparation changed/);
   expect(signer.signTransaction).not.toHaveBeenCalled();
   expect(signer.sendTransaction).not.toHaveBeenCalled();
   expect(registerPendingTransaction).not.toHaveBeenCalled();
   return;
  }
  const result=await prepareCommunityTipAction(publicScope,signer,"create",{draft,expectedActor:scope.lockHash});
  expect(client.findCells).toHaveBeenCalledWith({
   script:scope.walletLock,scriptType:"lock",scriptSearchMode:"exact",withData:true,
   filter:{scriptLenRange:[0,1],outputDataLenRange:[0,1]},
  });
  expect(signer.findCells).not.toHaveBeenCalled();
  expect(validateCommunityTipAction(result).tx.inputs[0].previousOutput.txHash).toBe(parent.hash());
  expect(()=>validateCommunityTipAction({...result,inputs:[{...result.inputs[0],outputData:"0x01"}]})).toThrow(/plain capacity/);
  expect(result.expiresAt).toBe(Number(TippingData.decode(result.dataHex).metadata.creation_timestamp)+Number(draft.expirationSeconds)*1000);
  expect(result.feeShannons).toBe("1000");
  expect(result.user).toEqual(workflowCellJson(user));
  expect(result.registry).toEqual(workflowCellJson(snapshot.cell));
  expect(readProtocolAdminRegistry).toHaveBeenCalledTimes(1);expect(read).toHaveBeenCalledTimes(1);
  expect(signer.prepareTransaction).toHaveBeenCalled();
  expect(signer.signTransaction).not.toHaveBeenCalled();expect(signer.sendTransaction).not.toHaveBeenCalled();
  expect(registerPendingTransaction).not.toHaveBeenCalled();
 });
});
