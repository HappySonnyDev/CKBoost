import {readFileSync} from "node:fs";
import path from "node:path";
import {ccc} from '@ckb-ccc/connector-react';
import {Tipping} from 'ssri-ckboost';
import {ConnectedTypeID,ProtocolData,TippingData,UserData} from 'ssri-ckboost/types';
import base from './fixtures/community-base-v5.json';
import {makeCommunityTipData,prepareCommunityTipAction,readCommunityTipCapability,validateCommunityTipAction,type CommunityTipPrepared} from '../community-tipping-transactions';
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
jest.mock('../../ckb/isolated-runtime.mjs',()=>({...jest.requireActual('../../ckb/isolated-runtime.mjs'),getIsolatedRuntime:jest.fn(()=>require('./fixtures/community-base-v5.json'))}));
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
test.each(['owner-lock','state-capacity','change-recipient','fee','verification','protocol','missing-code','duplicate-input'])('rejects community action %s changes',mode=>{const {tx,value:v}=fixture();if(mode==='owner-lock')tx.outputs[0].lock=workflowOperatorLock();if(mode==='state-capacity')tx.outputs[0].capacity++;if(mode==='change-recipient')tx.outputs[1].lock=ccc.Script.from({...workflowOperatorLock(),args:'0x01'});if(mode==='fee')v.feeShannons='200000';if(mode==='verification'){const user=UserData.decode(v.user!.outputData);user.verification_data.telegram_personal_chat_id=0n;v.user!.outputData=ccc.hexFrom(UserData.encode(user));}if(mode==='protocol')v.protocol.cellOutput.type={...base.protocol.typeScript,args:h('1')};if(mode==='missing-code')tx.cellDeps=tx.cellDeps.slice(0,3);if(mode==='duplicate-input')tx.addInput(tx.inputs[0]);v.transactionHex=ccc.hexFrom(tx.toBytes());v.transactionHash=tx.hash();expect(()=>validateCommunityTipAction(v)).toThrow();});
test("resubmission preserves the original tip ID and cannot substitute the rejected input",()=>{
 const {tx,value}=fixture(),data=TippingData.decode(value.dataHex);
 const rejected=ccc.hexFrom(TippingData.encode({...data,status:"rejected:Provide more detail"}));
 const previous=ccc.Cell.from({outPoint:{txHash:h("5"),index:0},cellOutput:{lock:tx.outputs[0].lock,type:tx.outputs[0].type},outputData:rejected});
 tx.addInput(previous);
 tx.outputs[0].capacity=previous.cellOutput.capacity;
 tx.outputs[1].capacity=BigInt(value.inputs[0].cellOutput.capacity)-BigInt(value.feeShannons);
 const resubmission:CommunityTipPrepared={...value,action:"resubmit",previous:workflowCellJson(previous),storageShannons:"0",
  inputs:[...value.inputs,workflowCellJson(previous)],transactionHash:tx.hash(),transactionHex:ccc.hexFrom(tx.toBytes())};
 expect(()=>validateCommunityTipAction(resubmission)).not.toThrow();
 resubmission.previous!.outputData=value.dataHex;
 expect(()=>validateCommunityTipAction(resubmission)).toThrow(/differs from its reviewed input/);
 resubmission.inputs[1].outputData=value.dataHex;
 expect(()=>validateCommunityTipAction(resubmission)).toThrow(/Invalid original-proposer resubmission/);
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
 test("does not prepare a proposal with a switched wallet",async()=>{
  const {scope,signer,draft}=qa();
  await expect(prepareCommunityTipAction(scope,signer,"create",{draft,expectedActor:h("5")})).rejects.toThrow(/wallet changed/);
  expect(readProtocolAdminRegistry).not.toHaveBeenCalled();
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
  Object.assign(signer,{findCells:async function*(){yield fund;}});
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
  const sdk=(require(require.resolve("@ckb-ccc/core",{paths:[path.resolve(process.cwd(),"../packages/ssri-ckboost")]})) as typeof import("@ckb-ccc/core")).ccc;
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
  expect(preview.storageShannons).toBe("0");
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
  client.findCells=jest.fn().mockReturnValue([]);
  jest.spyOn(deploymentManager,"getContractOutPoint").mockImplementation((_,name)=>codeCells[name==="ckboostTippingType"?1:0].outPoint);
  jest.spyOn(deploymentManager,"getContractCodeHash").mockImplementation((_,name)=>codeCells[name==="ckboostTippingType"?1:0].cellOutput.type!.hash());
  jest.spyOn(ccc.Transaction.prototype,"addCellDepsOfKnownScripts").mockResolvedValue(undefined);
  jest.spyOn(ccc.Transaction.prototype,"completeInputsByCapacity").mockResolvedValue(0);
  jest.spyOn(ccc.Transaction.prototype,"completeFeeBy").mockResolvedValue([0,true]);
  jest.spyOn(Tipping.prototype,"updateTipping").mockImplementation(async(_signer,data,raw)=>{
   const tx=ccc.Transaction.fromBytes(raw!.toBytes()),encoded=ccc.hexFrom(TippingData.encode(data));
   tx.addInput({previousOutput:{txHash:parent.hash(),index:0}});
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
  expect(result.feeShannons).toBe("1000");
  expect(result.user).toEqual(workflowCellJson(user));
  expect(result.registry).toEqual(workflowCellJson(snapshot.cell));
  expect(readProtocolAdminRegistry).toHaveBeenCalledTimes(1);expect(read).toHaveBeenCalledTimes(1);
  expect(signer.prepareTransaction).toHaveBeenCalled();
  expect(signer.signTransaction).not.toHaveBeenCalled();expect(signer.sendTransaction).not.toHaveBeenCalled();
  expect(registerPendingTransaction).not.toHaveBeenCalled();
 });
});
