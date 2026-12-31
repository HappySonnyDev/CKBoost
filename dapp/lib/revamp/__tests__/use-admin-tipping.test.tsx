import React from "react";
import {act,renderHook,waitFor} from "@testing-library/react";
import {focusManager,QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {ccc} from "@ckb-ccc/connector-react";
import {ConnectedTypeID,ProtocolData,TippingData} from "ssri-ckboost/types";
import {useAdminTipping} from "../use-admin-tipping";
import {readAdminTips,readProtocolTip,readProtocolTipPool,readProtocolTipHistory,readAdminTipPool,readAdminTipHistory,adminTipAssets,type AdminTipDraft} from "../admin-tipping-model";
import {readAdminRegistry,readProtocolAdminRegistry,saveAdminTipSettings,checkAdminTipSettings,readPendingAdminTipSettings} from "../admin-registry-service";
import {communityDeploymentError,readAdminTipCapability,makeAdminTipExecutionPolicy,type AdminTipCapability} from "../admin-tipping-capability";
import {encodeAdminRegistry,type AdminRegistryData} from "../admin-registry-model";
import {makeProfileReadScope} from "../profile-model";
import {readAdminUsers} from "../admin-users-model";
import {resolveProtocolTipRecipient,TipRecipientUserNotFoundError} from "../admin-tip-recipient";
import {readAdminTipProtocolFresh} from "../admin-tipping-protocol";
import {adminUsersFixture,userHash as h} from "./admin-users-fixtures";
import {inspectInvalidAdminTipReceipt,type AdminTipInvalidCapacityProof} from "../admin-tipping-confirmation";
import qaScope from "@/config/qa/ckboost-testnet.json";
import actualCapacityProof from "./fixtures/tip-create-016c-invalid-capacity-proof.json";
import actualPublicTransaction from "./fixtures/tip-create-016c-public.json";
let mockFixture:ReturnType<typeof adminUsersFixture>,mockSigner:ccc.Signer|undefined,mockInfo:object|undefined,mockQa:{network:string;protocol:{typeHash:string}}|null;
let mockCapability:AdminTipCapability;
let mockCurrent:Awaited<ReturnType<typeof readAdminTips>>,mockTransaction:ccc.Transaction|null;
const mockPublish=jest.fn(),mockRefresh=jest.fn().mockResolvedValue(undefined),mockRegister=jest.fn(),mockRemove=jest.fn();
jest.mock("@ckb-ccc/connector-react",()=>({ccc:{...jest.requireActual("@ckb-ccc/core"),useSigner:()=>mockSigner,useCcc:()=>({client:mockFixture.client,signerInfo:mockInfo,open:()=>{}})},ssri:{ExecutorJsonRpc:jest.fn()}}));
jest.mock("@/lib/providers/protocol-provider",()=>({useProtocol:()=>({protocolCell:mockFixture.protocolCell,isLoading:false,error:null,refreshProtocolData:mockRefresh})}));
jest.mock("@/lib/providers/pending-transaction-provider",()=>({usePendingTransactions:()=>({confirmationTarget:0,register:mockRegister,remove:mockRemove})}));
jest.mock("@/lib/ckb/current-deployment",()=>({currentDeployment:{getCurrentNetwork:()=>"testnet"}}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockQa}));
jest.mock("@/lib/ckb/deployment-manager",()=>({deploymentManager:{getContractCodeHash:(_network:string,name:string)=>({ckboostTippingType:h("7"),ckboostProtocolLock:h("2"),ckboostFundingLock:h("4")})[name as "ckboostTippingType"],getContractOutPoint:()=>({txHash:h("e"),index:0})}}));
jest.mock("../discovery-read-client",()=>({getDiscoveryReadClient:()=>mockFixture.client}));
jest.mock("../admin-tipping-protocol",()=>({readAdminTipProtocolFresh:jest.fn()}));
jest.mock("../admin-users-model",()=>({...jest.requireActual("../admin-users-model"),readAdminUsers:jest.fn()}));
jest.mock("../admin-registry-service",()=>({readAdminRegistry:jest.fn(),readProtocolAdminRegistry:jest.fn(),saveAdminTipSettings:jest.fn(),checkAdminTipSettings:jest.fn(),readPendingAdminTipSettings:jest.fn()}));
jest.mock("../admin-tipping-model",()=>({...jest.requireActual("../admin-tipping-model"),readAdminTips:jest.fn(),readAdminTipPool:jest.fn(),readAdminTipHistory:jest.fn(),readProtocolTip:jest.fn(),readProtocolTipPool:jest.fn(),readProtocolTipHistory:jest.fn()}));
jest.mock("@/lib/services/udt-registry",()=>({udtRegistry:{getTokenByScriptHash:()=>undefined}}));
jest.mock("../admin-tip-recipient",()=>({...jest.requireActual("../admin-tip-recipient"),resolveProtocolTipRecipient:jest.fn()}));
const mockNativeDeposit=jest.fn().mockRejectedValue(new Error("Stopped before wallet"));
jest.mock("@/lib/services/tipping-service",()=>({TippingService:jest.fn().mockImplementation((signer:ccc.Signer,_tipping:unknown,_protocol:unknown,_policy:unknown,options?:{resolveRecipientLock?:(hash:ccc.Hex)=>Promise<ccc.Script|null>})=>({updateTipping:async(data:Parameters<typeof TippingData.encode>[0])=>{if(data.status==="granted"&&options?.resolveRecipientLock)await options.resolveRecipientLock(ccc.hexFrom(data.target_lock_hash));return mockPublish(signer,data);},fundProtocolWithCKB:mockNativeDeposit}))}));
jest.mock("../admin-tipping-capability",()=>({...jest.requireActual("../admin-tipping-capability"),communityDeploymentError:jest.fn(),readAdminTipCapability:jest.fn(),makeAdminTipExecutionPolicy:jest.fn()}));
jest.mock("../admin-tipping-confirmation",()=>({...jest.requireActual("../admin-tipping-confirmation"),inspectInvalidAdminTipReceipt:jest.fn()}));
function deferred<T>(){let resolve!:(value:T)=>void,reject!:(error:unknown)=>void;const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};}
function setup(options:{tipId?:string;historyRequested?:boolean}={},query=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}})){const wrapper=({children}:{children:React.ReactNode})=><QueryClientProvider client={query}>{children}</QueryClientProvider>;return renderHook(props=>useAdminTipping(props),{wrapper,initialProps:options});}
function registryFixture(registered=true,paired=true) {
  const f=mockFixture;
  const registryScript=ccc.Script.from({codeHash:h("e"),hashType:"type",args:ccc.hexFrom(ccc.bytesConcat(h("d"),f.scope.protocolHash))});
  const registry:AdminRegistryData={schema:"ckboost-admin-registry/v1",protocolTypeHash:f.scope.protocolHash,revision:"1",tipping:{expirationSeconds:"86400",thresholdsShannons:["10000000000"],approverLockHashes:registered?[f.scope.lockHash]:[]},attestations:[],periods:[]};
  const registryCell=ccc.Cell.from({outPoint:{txHash:h("d"),index:0},cellOutput:{capacity:100000000000n,lock:registryScript,type:registryScript},outputData:encodeAdminRegistry(registry)});
  const snapshot={available:true,unavailableReason:null,cell:registryCell,data:registry,transactionHash:registryCell.outPoint.txHash};
  jest.mocked(readAdminRegistry).mockResolvedValue(snapshot);jest.mocked(readProtocolAdminRegistry).mockResolvedValue(snapshot);
  mockCapability=paired?{available:true,unavailableReason:null,manifest:{schema:"ckboost-admin-tipping-deployment/v1",network:"testnet",releaseId:"offline-hook-test",protocolTypeHash:f.scope.protocolHash,registryTypeHash:registryScript.hash(),scripts:{tippingType:f.lock,fundingLock:f.lock,protocolLock:f.lock}}}:{available:false,unavailableReason:"Paired code proof unavailable",manifest:null};
  return {registry,snapshot};
}
function reviewerFixture({first=false,registered=true,paired=true}={}) {
  const f=mockFixture,data=ProtocolData.decode(f.protocolCell.outputData);
  data.protocol_config.admin_lock_hash_vec=[f.targetLock.hash()];
  f.protocolCell=ccc.Cell.from({...f.protocolCell,outputData:ccc.hexFrom(ProtocolData.encode(data))});
  f.scope=makeProfileReadScope(f.client,f.protocolCell,f.address,"testnet");
  const {registry,snapshot}=registryFixture(registered,paired);
  const id=h("b"),tipType=ccc.Script.from({codeHash:h("7"),hashType:"type",args:ccc.hexFrom(ConnectedTypeID.encode({type_id:id,connected_key:f.scope.protocolHash}))});
  const tip=TippingData.decode(TippingData.encode({target_lock_hash:f.targetLock.hash(),proposer_lock_hash:f.targetLock.hash(),supporter_lock_hashes:first?[]:[f.targetLock.hash()],metadata:{contribution_title:"Offline reviewer permission fixture",short_description:"No node or real wallet is used",long_description:"",contribution_type_tags:[],creation_timestamp:BigInt(Date.now())},rewards:{ckb_amount:10000000000n,points_amount:1n,udt_assets:[],nft_assets:[]},status:first?"created":"approved",granted_at:0n}));
  const tipLock=ccc.Script.from({codeHash:h("2"),hashType:"type",args:ccc.hexFrom(ConnectedTypeID.encode({type_id:f.targetLock.hash(),connected_key:f.scope.protocolHash}))});
  const parent=ccc.Transaction.from({inputs:[{previousOutput:{txHash:h("a"),index:1}}],outputs:[{capacity:50000000000n,lock:tipLock,type:tipType}],outputsData:[ccc.hexFrom(TippingData.encode(tip))]});
  const tipCell=ccc.Cell.from({outPoint:{txHash:parent.hash(),index:0},cellOutput:parent.outputs[0],outputData:parent.outputsData[0]});
  mockCurrent=[{id,cell:tipCell,data:tip}];
  const nativeParent=ccc.Transaction.from({inputs:[{previousOutput:{txHash:h("c"),index:1}}],outputs:[{capacity:100000000000n,lock:f.lock}],outputsData:["0x"]});
  const native=ccc.Cell.from({outPoint:{txHash:nativeParent.hash(),index:0},cellOutput:nativeParent.outputs[0],outputData:"0x"});
  const parentBytes=parent.toBytes(),parentHash=parent.hash(),nativeBytes=nativeParent.toBytes(),nativeHash=nativeParent.hash();
  f.client.getCell=jest.fn(async point=>ccc.OutPoint.from(point).eq(native.outPoint)?native:tipCell);
  f.client.getTransaction=jest.fn(async hash=>{const transaction=mockTransaction?.hash()===hash?mockTransaction:parentHash===hash?ccc.Transaction.fromBytes(parentBytes):nativeHash===hash?ccc.Transaction.fromBytes(nativeBytes):null;return transaction?{transaction,status:"committed",blockNumber:10n} as Awaited<ReturnType<ccc.Client["getTransaction"]>>:undefined;});
  f.client.getHeaderByNumber=jest.fn(async number=>({number:ccc.numFrom(number),hash:h("e"),timestamp:BigInt(Date.now())} as ccc.ClientBlockHeader));
  f.client.getCellLive=jest.fn(async point=>mockCurrent.find(row=>row.cell.outPoint.eq(point))?.cell);
  mockPublish.mockImplementation(async(signer:ccc.Signer,next:Parameters<typeof TippingData.encode>[0])=>signer.sendTransaction(ccc.Transaction.from({inputs:[{previousOutput:tipCell.outPoint},{previousOutput:native.outPoint}],outputs:[tipCell.cellOutput,{capacity:99900000000n,lock:f.lock}],outputsData:[ccc.hexFrom(TippingData.encode(next)),"0x"]})));
  return {id,registry,snapshot,tipCell,native,parent:ccc.Transaction.fromBytes(parentBytes),nativeParent:ccc.Transaction.fromBytes(nativeBytes)};
}
function revokedSnapshot(f:ReturnType<typeof reviewerFixture>){const data={...f.registry,tipping:{...f.registry.tipping,approverLockHashes:[]}};return {...f.snapshot,data,cell:ccc.Cell.from({...f.snapshot.cell,outputData:encodeAdminRegistry(data)})};}
const draft=():AdminTipDraft=>({title:"A real-scoped QA proposal",recipient:mockFixture.targetAddress.toString(),summary:"Synthetic offline transaction test",rewards:[{assetId:"points",amount:"1"}]});
beforeEach(()=>{jest.clearAllMocks();localStorage.clear();mockFixture=adminUsersFixture();mockCurrent=[];mockTransaction=null;mockCapability={available:false,unavailableReason:"Independent tip settings require the paired, reviewed Tipping/Funding contract and SDK deployment.",manifest:null};mockQa={network:"testnet",protocol:{typeHash:mockFixture.scope.protocolHash}};
  jest.mocked(readPendingAdminTipSettings).mockReset().mockResolvedValue(null);
  jest.mocked(checkAdminTipSettings).mockReset();
  jest.mocked(saveAdminTipSettings).mockReset();
  jest.mocked(communityDeploymentError).mockImplementation(jest.requireActual<typeof import("../admin-tipping-capability")>("../admin-tipping-capability").communityDeploymentError);
  jest.mocked(readAdminTipProtocolFresh).mockImplementation(async()=>({cell:mockFixture.protocolCell,client:mockFixture.client}));
  jest.mocked(resolveProtocolTipRecipient).mockImplementation(async()=>mockFixture.targetLock);
  jest.mocked(inspectInvalidAdminTipReceipt).mockImplementation(jest.requireActual<typeof import("../admin-tipping-confirmation")>("../admin-tipping-confirmation").inspectInvalidAdminTipReceipt);
  // New proposals and restored receipts use the same parent, header and live output proofs.
  const source=ccc.Transaction.from({inputs:[{previousOutput:{txHash:h("c"),index:0}}],outputs:[{capacity:120000000000n,lock:mockFixture.lock}],outputsData:["0x"]});
  const native=ccc.Cell.from({outPoint:{txHash:source.hash(),index:0},cellOutput:source.outputs[0],outputData:"0x"});
  mockFixture.client.getCell=jest.fn(async()=>native);
  mockFixture.client.waitTransaction=jest.fn().mockResolvedValue({});
  mockFixture.client.getTransaction=jest.fn(async hash=>{
    const transaction=hash===source.hash()?source:mockTransaction;
    return transaction?{transaction,status:"committed",blockNumber:10n,blockHash:h("e")} as Awaited<ReturnType<ccc.Client["getTransaction"]>>:undefined;
  });
  mockFixture.client.getTransactionNoCache=jest.fn(hash=>mockFixture.client.getTransaction(hash));
  mockFixture.client.getHeaderByNumberNoCache=jest.fn(async number=>({number:ccc.numFrom(number),hash:h("e")} as ccc.ClientBlockHeader));
  mockFixture.client.getCellLive=jest.fn(async point=>mockCurrent.find(row=>row.cell.outPoint.eq(point))?.cell);
  mockFixture.client.sendTransaction=jest.fn(async value=>{mockTransaction=ccc.Transaction.from(value);const cell=ccc.Cell.from({outPoint:{txHash:mockTransaction.hash(),index:0},cellOutput:mockTransaction.outputs[0],outputData:mockTransaction.outputsData[0]});const data=TippingData.decode(cell.outputData),id=ccc.hexFrom(ConnectedTypeID.decode(cell.cellOutput.type!.args).type_id);mockCurrent=[{id,cell,data}];return mockTransaction.hash();});
  mockSigner={client:mockFixture.client,getRecommendedAddressObj:jest.fn().mockResolvedValue(mockFixture.address),sendTransaction:jest.fn(async function(this:ccc.Signer,tx:ccc.TransactionLike){return this.client.sendTransaction(tx);})} as unknown as ccc.Signer;mockInfo={signer:mockSigner};
  jest.mocked(readAdminTips).mockImplementation(async()=>mockCurrent);jest.mocked(readProtocolTip).mockImplementation(async()=>mockCurrent);jest.mocked(readProtocolTipPool).mockResolvedValue({ckb:100000000000n,udts:[],cells:[]});jest.mocked(readProtocolTipHistory).mockResolvedValue([]);jest.mocked(readProtocolAdminRegistry).mockImplementation(async scope=>readAdminRegistry(scope));jest.mocked(readAdminTipCapability).mockImplementation(async()=>mockCapability);jest.mocked(makeAdminTipExecutionPolicy).mockImplementation(async(scope,registry)=>mockCapability.available?{protocolTypeHash:scope.protocolHash,registryTypeHash:mockCapability.manifest!.registryTypeHash,registryCell:registry.cell!,declaredAtMs:BigInt(Date.now())}:null);jest.mocked(readAdminTipPool).mockResolvedValue({ckb:0n,udts:[],cells:[]});jest.mocked(readAdminTipHistory).mockResolvedValue([]);jest.mocked(readAdminUsers).mockResolvedValue([]);jest.mocked(readAdminRegistry).mockResolvedValue({available:false,unavailableReason:"Registry upgrade pending",cell:null,data:null,transactionHash:null});
  mockPublish.mockImplementation(async(signer:ccc.Signer,data:Parameters<typeof TippingData.encode>[0])=>{const input=ccc.CellInput.from({previousOutput:native.outPoint}),id=ccc.hashTypeId(input,0),type={codeHash:h("7"),hashType:"type" as const,args:ccc.hexFrom(ConnectedTypeID.encode({type_id:id,connected_key:mockFixture.scope.protocolHash}))};const tx=ccc.Transaction.from({cellDeps:data.metadata.contribution_type_tags.length?[{depType:"code",outPoint:{txHash:h("d"),index:0}}]:[],inputs:[input],outputs:[{capacity:50000000000n,lock:{codeHash:h("2"),hashType:"type",args:ccc.hexFrom(ConnectedTypeID.encode({type_id:mockFixture.scope.lockHash,connected_key:mockFixture.scope.protocolHash}))},type},{capacity:49900000000n,lock:mockFixture.lock}],outputsData:[ccc.hexFrom(TippingData.encode(data)),"0x"]});return signer.sendTransaction(tx);});
});
/** Actual public016c receipt/proof identity, with offline mocked RPC/scope. The
 * independent backend suite replays the complete raw body with connector CCC;
 * this suite exercises persistence and UI state without top-core rehashing. */
function actualLegacyPending(){
  const proof=JSON.parse(JSON.stringify(actualCapacityProof)) as AdminTipInvalidCapacityProof,f=mockFixture,lock=ccc.Script.from(qaScope.sources.protocolCodeManifest.lockScript),data=ProtocolData.decode(f.protocolCell.outputData);
  data.protocol_config.admin_lock_hash_vec=[lock.hash()];data.protocol_config.script_code_hashes.ckb_boost_tipping_type_code_hash=actualPublicTransaction.outputs[0].type!.codeHash as ccc.Hex;
  data.protocol_config.script_code_hashes.ckb_boost_protocol_lock_code_hash=qaScope.current.testnet.ckboostProtocolLock.typeHash as ccc.Hex;
  f.lock=lock;f.address=ccc.Address.fromScript(lock,f.client);f.protocolCell=ccc.Cell.from({...f.protocolCell,cellOutput:{...f.protocolCell.cellOutput,type:qaScope.protocol.typeScript},outputData:ccc.hexFrom(ProtocolData.encode(data))});f.scope=makeProfileReadScope(f.client,f.protocolCell,f.address,"testnet");
  jest.mocked(mockSigner!.getRecommendedAddressObj).mockResolvedValue(f.address);mockQa={network:"testnet",protocol:{typeHash:f.scope.protocolHash}};
  const key=`ckboost:admin-tip-pending:testnet:${f.scope.protocolHash}:${f.scope.lockHash}`,saved={schema:"ckboost-admin-tip-pending/v1" as const,action:proof.action,transactionHash:proof.transactionHash};localStorage.setItem(key,JSON.stringify(saved));
  return {proof,key,saved,publicText:JSON.stringify(actualPublicTransaction),archiveKey:`ckboost:admin-tip-invalid-capacity:testnet:${f.scope.protocolHash}:${f.scope.lockHash}:${proof.transactionHash}`};
}
describe("Admin tip settings receipt recovery",()=>{
  const draft={expirationDays:"3",approverLockHashes:[],thresholdsCkb:[]};
  it("publishes the attempted hash before confirmation, survives a lost acknowledgement and checks it after remount",async()=>{
    registryFixture();
    const hash=h("f"),acknowledgement=deferred<{transactionHash:string}>();
    jest.mocked(saveAdminTipSettings).mockImplementationOnce(async(_scope,_signer,_settings,_check,_reviewed,options)=>{
      options?.onPending?.(hash);
      options?.onStage?.("confirming");
      return acknowledgement.promise;
    });
    const first=setup();
    await waitFor(()=>expect(first.result.current.settingsAvailable).toBe(true));
    let saving!:Promise<string>;
    act(()=>{saving=first.result.current.saveSettings(draft);});
    await waitFor(()=>expect(first.result.current.settingsPendingHash).toBe(hash));
    expect(first.result.current.operation).toMatchObject({phase:"confirming",transactionHash:hash});
    expect(mockRegister).toHaveBeenCalledWith(hash,{label:"Save tip settings"});
    await expect(first.result.current.checkSettingsConfirmation()).rejects.toThrow(/already in progress/);
    await act(async()=>{
      acknowledgement.reject(Error("offline"));
      await expect(saving).rejects.toThrow(/offline/);
    });
    expect(first.result.current.settingsPendingHash).toBe(hash);
    first.unmount();
    jest.mocked(readPendingAdminTipSettings).mockResolvedValue(hash);
    jest.mocked(checkAdminTipSettings).mockRejectedValueOnce(Error("pending")).mockResolvedValueOnce({transactionHash:hash});
    const {result}=setup();
    await waitFor(()=>expect(result.current.settingsPendingHash).toBe(hash));
    await expect(result.current.saveSettings(draft)).rejects.toThrow(/Check the saved/);
    await expect(result.current.checkSettingsConfirmation()).rejects.toThrow("pending");
    expect(result.current.settingsPendingHash).toBe(hash);
    await act(async()=>{await expect(result.current.checkSettingsConfirmation()).resolves.toBe(hash);});
    await waitFor(()=>expect(result.current.settingsPendingHash).toBeNull());
    expect(checkAdminTipSettings).toHaveBeenCalledWith(expect.objectContaining({lockHash:mockFixture.scope.lockHash}),mockSigner,hash,expect.any(Function));
    expect(saveAdminTipSettings).toHaveBeenCalledTimes(1);
    expect(mockSigner!.sendTransaction).not.toHaveBeenCalled();
  });
  it("returns the confirmed hash after an ordinary save and clears only this receipt",async()=>{
    registryFixture();
    const hash=h("e");
    jest.mocked(saveAdminTipSettings).mockImplementationOnce(async(_scope,_signer,_settings,_check,_reviewed,options)=>{
      options?.onPending?.(hash);
      return {transactionHash:hash};
    });
    const {result}=setup();
    await waitFor(()=>expect(result.current.settingsAvailable).toBe(true));
    await act(async()=>{await expect(result.current.saveSettings(draft)).resolves.toBe(hash);});
    await waitFor(()=>expect(result.current.settingsPendingHash).toBeNull());
    await expect(result.current.checkSettingsConfirmation()).rejects.toThrow(/No saved/);
    expect(checkAdminTipSettings).not.toHaveBeenCalled();
  });
  it("retries receipt reads on refresh, rejects a different returned hash and blocks stale wallet checks",async()=>{
    registryFixture();
    const hash=h("f");
    jest.mocked(readPendingAdminTipSettings).mockRejectedValueOnce(Error("receipt unavailable")).mockResolvedValue(hash);
    const {result}=setup();
    await waitFor(()=>expect(result.current.settingsReceiptError).toBe("receipt unavailable"));
    await expect(result.current.saveSettings(draft)).rejects.toThrow(/receipt unavailable/);
    act(()=>{result.current.onRefresh();});
    await waitFor(()=>expect(result.current.settingsPendingHash).toBe(hash));
    expect(result.current.settingsReceiptError).toBeNull();
    jest.mocked(checkAdminTipSettings).mockResolvedValueOnce({transactionHash:h("e")});
    await expect(result.current.checkSettingsConfirmation()).rejects.toThrow(/changed/);
    expect(result.current.settingsPendingHash).toBe(hash);
    jest.mocked(mockSigner!.getRecommendedAddressObj).mockResolvedValue(ccc.Address.fromScript({...mockFixture.lock,args:"0x99"},mockFixture.client));
    await act(async()=>{await expect(result.current.checkSettingsConfirmation()).rejects.toThrow(/wallet account changed/i);});
    await waitFor(()=>expect(result.current.settingsPendingHash).toBeNull());
    expect(checkAdminTipSettings).toHaveBeenCalledTimes(1);
    expect(saveAdminTipSettings).not.toHaveBeenCalled();
  });
});
describe("Admin proposal expiration on the verified community deployment",()=>{
  async function ready(){
    const {snapshot}=registryFixture();
    jest.mocked(communityDeploymentError).mockReturnValue(null);
    const {result}=setup();
    await waitFor(()=>expect(result.current.canChooseExpiration).toBe(true));
    return {snapshot,result};
  }
  it("keeps the choice unavailable on older paired deployments and never silently falls back",async()=>{
    registryFixture();
    const {result}=setup();
    await waitFor(()=>expect(result.current.settingsAvailable).toBe(true));
    expect(result.current.canChooseExpiration).toBe(false);
    await act(async()=>{await expect(result.current.createProposal({...draft(),expirationSeconds:"123"})).rejects.toThrow(/verified independent QA/);});
    expect(mockPublish).not.toHaveBeenCalled();
    expect(mockSigner!.sendTransaction).not.toHaveBeenCalled();
  });
  it("binds one reviewed tag to the persisted proposal and applies the policy maximum",async()=>{
    const {result}=await ready();
    expect(result.current.settings?.expirationSeconds).toBe("86400");
    for(const expirationSeconds of ["86401","0",""]){
      await act(async()=>{await expect(result.current.createProposal({...draft(),expirationSeconds})).rejects.toThrow(/expiration/);});
    }
    expect(mockPublish).not.toHaveBeenCalled();
    await act(async()=>{await result.current.createProposal({...draft(),expirationSeconds:"3600"});});
    expect(mockCurrent[0].data.metadata.contribution_type_tags).toEqual(["ckboost:expiration-seconds:3600"]);
    expect(mockFixture.client.sendTransaction).toHaveBeenCalledTimes(1);
  });
  it("stops a draft when the registry changed after the displayed policy was read",async()=>{
    const {result,snapshot}=await ready();
    jest.mocked(readAdminRegistry).mockResolvedValue({...snapshot,cell:ccc.Cell.from({...snapshot.cell,outPoint:{txHash:h("3"),index:0}})});
    await act(async()=>{await expect(result.current.createProposal({...draft(),expirationSeconds:"3600"})).rejects.toThrow(/policy changed/);});
    expect(mockPublish).not.toHaveBeenCalled();
    expect(mockSigner!.sendTransaction).not.toHaveBeenCalled();
  });
  it.each(["upgrade","registry","deadline","duplicate tag"])("blocks a changed %s at the wallet boundary",async(change)=>{
    const {result,snapshot}=await ready();
    const publish=mockPublish.getMockImplementation()!;
    const now=Date.now();
    const clock=jest.spyOn(Date,"now").mockReturnValue(now);
    mockPublish.mockImplementationOnce((signer:ccc.Signer,data:Parameters<typeof TippingData.encode>[0])=>{
      if(change==="upgrade")mockCapability={available:false,unavailableReason:"No live code proof",manifest:null};
      if(change==="registry")jest.mocked(readAdminRegistry).mockResolvedValue({...snapshot,cell:ccc.Cell.from({...snapshot.cell,outPoint:{txHash:h("6"),index:1}})});
      if(change==="deadline")clock.mockReturnValue(now+3600_000);
      if(change==="duplicate tag")data.metadata.contribution_type_tags.push("ckboost:expiration-seconds:3600");
      return publish(signer,data);
    });
    try {
      await act(async()=>{await expect(result.current.createProposal({...draft(),expirationSeconds:"3600"})).rejects.toThrow(/expiration|expired/);});
      expect(mockPublish).toHaveBeenCalledTimes(1);
      expect(mockSigner!.sendTransaction).not.toHaveBeenCalled();
      expect(mockFixture.client.sendTransaction).not.toHaveBeenCalled();
      expect(mockRegister).not.toHaveBeenCalled();
    } finally {clock.mockRestore();}
  });
});
describe("Read-only verification of created proposals",()=>{
  it("waits for the block and the exact indexed proposal without asking the wallet again",async()=>{
    const {result}=setup();
    await waitFor(()=>expect(result.current.access).toBe("allowed"));
    const header=jest.mocked(mockFixture.client.getHeaderByNumberNoCache);
    header.mockResolvedValueOnce(undefined);
    jest.mocked(readProtocolTip).mockResolvedValueOnce([]);
    jest.useFakeTimers();
    try {
      let creation!:Promise<string>;
      await act(async()=>{ creation=result.current.createProposal(draft()); await jest.advanceTimersByTimeAsync(0); });
      expect(result.current.operation).toMatchObject({phase:"confirming",waiting:"block"});
      expect(result.current.pendingReceipt?.transactionHash).toBe(mockTransaction!.hash());
      await act(async()=>{await jest.advanceTimersByTimeAsync(1500);});
      expect(result.current.operation).toMatchObject({phase:"confirming",waiting:"proposal"});
      await act(async()=>{await jest.advanceTimersByTimeAsync(3000);await expect(creation).resolves.toBe(mockCurrent[0].id);});
      expect(result.current.operation?.phase).toBe("confirmed");
      expect(result.current.pendingReceipt).toBeNull();
      expect(header).toHaveBeenCalledTimes(3);
      expect(mockSigner!.sendTransaction).toHaveBeenCalledTimes(1);
      expect(mockFixture.client.sendTransaction).toHaveBeenCalledTimes(1);
      expect(mockRegister).toHaveBeenCalledTimes(1);
    } finally { jest.useRealTimers(); }
  });
  it("stops automatic reads after three retries, then recovers the saved proposal without resubmitting",async()=>{
    const {result}=setup();
    await waitFor(()=>expect(result.current.access).toBe("allowed"));
    const read=jest.mocked(readProtocolTip);
    read.mockResolvedValue([]);
    jest.useFakeTimers();
    try {
      await act(async()=>{
        const stopped=expect(result.current.createProposal(draft())).rejects.toMatchObject({stage:"proposal"});
        await jest.advanceTimersByTimeAsync(12000);
        await stopped;
      });
      expect(read).toHaveBeenCalledTimes(4);
      expect(result.current.operation).toMatchObject({phase:"waiting",waiting:"proposal"});
      expect(result.current.operation?.error).toBeUndefined();
      const saved=result.current.pendingReceipt!;
      expect(saved.transactionHash).toBe(mockTransaction!.hash());
      read.mockImplementation(async()=>mockCurrent);
      await act(async()=>{await expect(result.current.checkPendingConfirmation(saved)).resolves.toBe(mockCurrent[0].id);});
      expect(result.current.pendingReceipt).toBeNull();
      expect(result.current.operation?.proposalId).toBe(mockCurrent[0].id);
      expect(mockSigner!.sendTransaction).toHaveBeenCalledTimes(1);
      expect(mockFixture.client.sendTransaction).toHaveBeenCalledTimes(1);
    } finally { jest.useRealTimers(); }
  });
  it("stops a delayed recheck if another tab replaced the receipt",async()=>{
    const {result}=setup();
    await waitFor(()=>expect(result.current.access).toBe("allowed"));
    const {protocolHash,lockHash}=mockFixture.scope;
    const key=`ckboost:admin-tip-pending:testnet:${protocolHash}:${lockHash}`;
    jest.mocked(readProtocolTip).mockResolvedValueOnce([]);
    jest.useFakeTimers();
    try {
      let creation!:Promise<string>;
      await act(async()=>{creation=result.current.createProposal(draft());await jest.advanceTimersByTimeAsync(0);});
      const saved=localStorage.getItem(key)!;
      const replacement=JSON.stringify({schema:"ckboost-admin-tip-pending/v1",action:JSON.parse(saved).action,transactionHash:h("3")});
      localStorage.setItem(key,replacement);
      await act(async()=>{
        const stopped=expect(creation).rejects.toThrow(/Conflicting tipping receipts/);
        await jest.advanceTimersByTimeAsync(1500);
        await stopped;
      });
      expect(localStorage.getItem(key)).toBe(replacement);
      expect(readProtocolTip).toHaveBeenCalledTimes(1);
      localStorage.setItem(key,saved);
      await act(async()=>{await result.current.checkPendingConfirmation();});
      expect(mockFixture.client.sendTransaction).toHaveBeenCalledTimes(1);
    } finally { jest.useRealTimers(); }
  });
  it("retains a conflicting block proof for inspection instead of retrying it",async()=>{
    const {result}=setup();
    await waitFor(()=>expect(result.current.access).toBe("allowed"));
    const header=jest.mocked(mockFixture.client.getHeaderByNumberNoCache);
    header.mockResolvedValueOnce({number:10n,hash:h("b")} as ccc.ClientBlockHeader);
    await act(async()=>{await expect(result.current.createProposal(draft())).rejects.toThrow(/block could not be independently verified/);});
    expect(header).toHaveBeenCalledTimes(1);
    expect(result.current.operation?.waiting).toBeUndefined();
    const saved=result.current.pendingReceipt!;
    expect(saved.transactionHash).toBe(mockTransaction!.hash());
    await act(async()=>{await expect(result.current.checkPendingConfirmation({...saved,transactionHash:h("3")})).rejects.toThrow(/receipt changed/);});
    expect(header).toHaveBeenCalledTimes(1);
    await act(async()=>{await result.current.checkPendingConfirmation(saved);});
    expect(mockFixture.client.sendTransaction).toHaveBeenCalledTimes(1);
    expect(result.current.pendingReceipt).toBeNull();
  });
});
describe("Durable public Tip diagnostics and explicit invalid-capacity recovery",()=>{
  it("stops a failed uncached protocol proof before any wallet send, transaction construction or receipt",async()=>{
    const abort=new DOMException("signal is aborted without reason","AbortError");jest.mocked(readAdminTipProtocolFresh).mockRejectedValueOnce(abort);
    const{result}=setup();await waitFor(()=>expect(result.current.access).toBe("allowed"));
    await act(async()=>{await expect(result.current.createProposal(draft())).rejects.toMatchObject({message:expect.stringMatching(/Current protocol verification.*timed out or was cancelled/),cause:abort});});
    expect(readAdminTipProtocolFresh).toHaveBeenCalledTimes(1);expect(mockPublish).not.toHaveBeenCalled();expect(mockSigner!.sendTransaction).not.toHaveBeenCalled();expect(mockFixture.client.sendTransaction).not.toHaveBeenCalled();expect(mockRegister).not.toHaveBeenCalled();expect(localStorage.length).toBe(0);expect(result.current.pendingReceipt).toBeNull();
  });
  it("rechecks the actual account after uncached protocol proof even when the Signer object stays the same",async()=>{
    const proof=deferred<Awaited<ReturnType<typeof readAdminTipProtocolFresh>>>();jest.mocked(readAdminTipProtocolFresh).mockReturnValueOnce(proof.promise);
    const{result}=setup();await waitFor(()=>expect(result.current.access).toBe("allowed"));const original=mockSigner;let writing!:Promise<string>;
    act(()=>{writing=result.current.createProposal(draft());void writing.catch(()=>{});});await waitFor(()=>expect(readAdminTipProtocolFresh).toHaveBeenCalledTimes(1));
    jest.mocked(mockSigner!.getRecommendedAddressObj).mockResolvedValue(mockFixture.targetAddress);
    await act(async()=>{proof.resolve({cell:mockFixture.protocolCell,client:mockFixture.client});await expect(writing).rejects.toThrow(/wallet account changed/);});
    expect(mockSigner).toBe(original);expect(mockPublish).not.toHaveBeenCalled();expect(mockSigner!.sendTransaction).not.toHaveBeenCalled();expect(mockFixture.client.sendTransaction).not.toHaveBeenCalled();expect(mockRegister).not.toHaveBeenCalled();expect(localStorage.length).toBe(0);expect(result.current.pendingReceipt).toBeNull();
  });
  it("keeps code-proof preparation separate from wallet entry and preserves an abort cause without sending or saving a receipt",async()=>{
    const policy=deferred<Awaited<ReturnType<typeof makeAdminTipExecutionPolicy>>>(),abort=new DOMException("signal is aborted without reason","AbortError");
    jest.mocked(makeAdminTipExecutionPolicy).mockReturnValueOnce(policy.promise);
    const{result}=setup();await waitFor(()=>expect(result.current.access).toBe("allowed"));let writing!:Promise<string>;
    act(()=>{writing=result.current.createProposal(draft());void writing.catch(()=>{});});
    await waitFor(()=>expect(makeAdminTipExecutionPolicy).toHaveBeenCalledTimes(1));
    expect(result.current.operation?.phase).toBe("preparing");expect(mockSigner!.sendTransaction).not.toHaveBeenCalled();
    await act(async()=>{policy.reject(abort);await expect(writing).rejects.toMatchObject({message:expect.stringMatching(/Contract code verification.*timed out or was cancelled/),cause:abort});});
    const key=`ckboost:admin-tip-pending:testnet:${mockFixture.scope.protocolHash}:${mockFixture.scope.lockHash}`;
    expect(localStorage.getItem(key)).toBeNull();expect(result.current.pendingReceipt).toBeNull();expect(mockPublish).not.toHaveBeenCalled();expect(mockFixture.client.sendTransaction).not.toHaveBeenCalled();expect(mockRegister).not.toHaveBeenCalled();
  });
  it("labels a Registry abort before construction without initiating a wallet send",async()=>{
    const{result}=setup();await waitFor(()=>expect(result.current.access).toBe("allowed"));await waitFor(()=>expect(readAdminRegistry).toHaveBeenCalled());
    const abort=new DOMException("signal is aborted without reason","AbortError");jest.mocked(readAdminRegistry).mockRejectedValueOnce(abort);
    await act(async()=>{await expect(result.current.createProposal(draft())).rejects.toMatchObject({message:expect.stringMatching(/Registry verification.*timed out or was cancelled/),cause:abort});});
    expect(mockPublish).not.toHaveBeenCalled();expect(mockSigner!.sendTransaction).not.toHaveBeenCalled();expect(result.current.pendingReceipt).toBeNull();
  });
  it("retains the V2 receipt after a broadcast timeout and retries only confirmation",async()=>{
    const accepted=mockFixture.client.sendTransaction,abort=new DOMException("signal is aborted without reason","AbortError");
    mockFixture.client.sendTransaction=jest.fn(async(...args)=>{await accepted(...args);throw abort;});
    const{result}=setup();await waitFor(()=>expect(result.current.access).toBe("allowed"));
    await act(async()=>{await expect(result.current.createProposal(draft())).rejects.toMatchObject({message:expect.stringMatching(/Transaction broadcast.*timed out or was cancelled.*Pending transaction/),cause:abort});});
    const key=`ckboost:admin-tip-pending:testnet:${mockFixture.scope.protocolHash}:${mockFixture.scope.lockHash}`,saved=JSON.parse(localStorage.getItem(key)!);
    expect(saved.schema).toBe("ckboost-admin-tip-pending/v2");expect(saved.transactionHash).toBe(mockTransaction!.hash());expect(saved.transactionHex).toBe(ccc.hexFrom(mockTransaction!.toBytes()));expect(result.current.pendingReceipt?.transactionHash).toBe(saved.transactionHash);
    expect(mockRegister).toHaveBeenCalledWith(saved.transactionHash,{label:"Submit tip proposal"});
    expect(mockRegister).toHaveBeenCalledTimes(1);
    await act(async()=>{await expect(result.current.createProposal(draft())).resolves.toBe(mockCurrent[0].id);});
    expect(mockPublish).toHaveBeenCalledTimes(1);expect(mockSigner!.sendTransaction).toHaveBeenCalledTimes(1);expect(mockFixture.client.sendTransaction).toHaveBeenCalledTimes(1);expect(localStorage.getItem(key)).toBeNull();expect(result.current.operation?.phase).toBe("confirmed");
  });
  it.each(["capacity","account"])("retains a local %s diagnostic without adding a submission to the monitor",async reason=>{
    const f=mockFixture,type=ccc.Script.from({...f.protocolCell.cellOutput.type!,args:h(reason==="capacity"?"8":"9")});
    f.protocolCell=ccc.Cell.from({...f.protocolCell,cellOutput:{...f.protocolCell.cellOutput,type}});
    f.scope=makeProfileReadScope(f.client,f.protocolCell,f.address,"testnet");
    mockQa={network:"testnet",protocol:{typeHash:f.scope.protocolHash}};
    const key="ckboost:admin-tip-pending:testnet:"+f.scope.protocolHash+":"+f.scope.lockHash;
    // CCC normalizes undersized outputs during construction. Model the
    // pre-dispatch occupancy check without mutating the saved transaction.
    const from=ccc.CellOutput.from;
    let saved=false;
    const capacity=jest.spyOn(ccc.CellOutput,"from").mockImplementation((output,data)=>{
      const actual=from(output,data);
      if(reason==="capacity"&&saved&&output.capacity===undefined&&output.type&&data)
        actual.capacity=100000000000n;
      return actual;
    });
    const set=Storage.prototype.setItem;
    const spy=jest.spyOn(Storage.prototype,"setItem").mockImplementation(function(this:Storage,k,v){
      set.call(this,k,v);
      if(k===key)saved=true;
      if(k===key&&reason==="account")
        jest.mocked(mockSigner!.getRecommendedAddressObj).mockResolvedValue(ccc.Address.fromScript({...f.lock,args:"0x99"},f.client));
    });
    try {
      const {result}=setup();
      await waitFor(()=>expect(result.current.access).toBe("allowed"));
      await act(async()=>{await expect(result.current.createProposal(draft())).rejects.toThrow(
        reason==="capacity"?/requires .*Submission stopped/:/wallet account changed/);});
      const diagnostic=JSON.parse(localStorage.getItem(key)!);
      expect(diagnostic.schema).toBe("ckboost-admin-tip-pending/v2");
      if(reason==="capacity")expect(result.current.pendingReceipt?.transactionHash).toBe(diagnostic.transactionHash);
      else expect(result.current.pendingReceipt).toBeNull();
      expect(f.client.sendTransaction).not.toHaveBeenCalled();
      expect(mockRegister).not.toHaveBeenCalled();
      expect(mockRemove).not.toHaveBeenCalled();
    } finally {spy.mockRestore();capacity.mockRestore();}
  });
  it("does not publish an untracked receipt to the monitor during a read-only check",async()=>{
    const f=actualLegacyPending();
    const late=deferred<undefined>();
    mockFixture.client.getTransaction=jest.fn().mockReturnValue(late.promise);
    const {result}=setup();
    await waitFor(()=>expect(result.current.pendingReceipt?.transactionHash).toBe(f.saved.transactionHash));
    let checking!:Promise<string>;
    act(()=>{checking=result.current.checkPendingConfirmation();});
    await waitFor(()=>expect(result.current.operation?.phase).toBe("confirming"));
    expect(result.current.operation?.transactionHash).toBeUndefined();
    await act(async()=>{late.resolve(undefined);await expect(checking).rejects.toThrow(/pending or unavailable/);});
    expect(result.current.pendingReceipt?.transactionHash).toBe(f.saved.transactionHash);
    expect(mockRegister).not.toHaveBeenCalled();
    expect(mockFixture.client.sendTransaction).not.toHaveBeenCalled();
  });
  it("captures V2 public bytes before the client sends, with verified storage readback",async()=>{
    const send=mockFixture.client.sendTransaction;mockFixture.client.sendTransaction=jest.fn(async(...args)=>{const key=`ckboost:admin-tip-pending:testnet:${mockFixture.scope.protocolHash}:${mockFixture.scope.lockHash}`,saved=JSON.parse(localStorage.getItem(key)!);expect(saved.schema).toBe("ckboost-admin-tip-pending/v2");expect(saved.transactionHash).toBe(ccc.Transaction.from(args[0]).hash());expect(saved.transactionHex).toBe(ccc.hexFrom(ccc.Transaction.from(args[0]).toBytes()));return send(...args);});
    const{result}=setup();await waitFor(()=>expect(result.current.access).toBe("allowed"));await act(async()=>{await result.current.createProposal(draft());});expect(mockFixture.client.sendTransaction).toHaveBeenCalledTimes(1);
  });
  it("archives the real016c public capacity proof before removing only its pending entry",async()=>{
    const f=actualLegacyPending();localStorage.setItem("unrelated-wallet-entry","keep");jest.mocked(inspectInvalidAdminTipReceipt).mockResolvedValue(f.proof);const events:string[]=[],set=Storage.prototype.setItem,remove=Storage.prototype.removeItem;
    const setSpy=jest.spyOn(Storage.prototype,"setItem").mockImplementation(function(this:Storage,k,v){if(k===f.archiveKey)events.push("archive");return set.call(this,k,v);}),removeSpy=jest.spyOn(Storage.prototype,"removeItem").mockImplementation(function(this:Storage,k){if(k===f.key){expect(localStorage.getItem(f.archiveKey)).toBe(JSON.stringify(f.proof));events.push("clear");}return remove.call(this,k);});
    try{const{result}=setup();await waitFor(()=>expect(result.current.pendingReceipt).not.toBeNull());await act(async()=>{await expect(result.current.archiveInvalidPending(f.publicText)).resolves.toEqual(f.proof);});expect(events).toEqual(["archive","clear"]);expect(localStorage.getItem(f.key)).toBeNull();expect(localStorage.getItem("unrelated-wallet-entry")).toBe("keep");expect(result.current.archivedCapacityDiagnostic?.transactionHash).toBe("0x016c855dec9d49f1e250bf83ae9bfe0a169146bfa5f46fbaf590dbcef825f441");expect(result.current.operation?.phase).toBe("invalid");expect(mockRemove).toHaveBeenCalledTimes(1);expect(mockRemove).toHaveBeenCalledWith(f.proof.transactionHash);expect(result.current.pendingReceipt).toBeNull();expect(mockPublish).not.toHaveBeenCalled();expect(mockFixture.client.sendTransaction).not.toHaveBeenCalled();}finally{setSpy.mockRestore();removeSpy.mockRestore();}
  });
  it("keeps legacy unknown pending when its actual public body was not imported",async()=>{
    const f=actualLegacyPending();mockFixture.client.getTransactionNoCache=jest.fn().mockResolvedValue(undefined);const{result}=setup();await waitFor(()=>expect(result.current.pendingReceipt).not.toBeNull());await act(async()=>{await expect(result.current.archiveInvalidPending()).rejects.toThrow(/legacy receipt has no transaction body/);});expect(localStorage.getItem(f.key)).not.toBeNull();expect(localStorage.getItem(f.archiveKey)).toBeNull();expect(mockFixture.client.getTransactionNoCache).not.toHaveBeenCalled();expect(mockFixture.client.sendTransaction).not.toHaveBeenCalled();expect(mockRemove).not.toHaveBeenCalled();
  });
  it("retains pending if the diagnostic cannot be durably saved",async()=>{
    const f=actualLegacyPending();jest.mocked(inspectInvalidAdminTipReceipt).mockResolvedValue(f.proof);const set=Storage.prototype.setItem,spy=jest.spyOn(Storage.prototype,"setItem").mockImplementation(function(this:Storage,k,v){if(k===f.archiveKey)throw Error("Diagnostic quota unavailable");return set.call(this,k,v);});
    try{const{result}=setup();await waitFor(()=>expect(result.current.pendingReceipt).not.toBeNull());await act(async()=>{await expect(result.current.archiveInvalidPending(f.publicText)).rejects.toThrow(/quota unavailable/);});expect(localStorage.getItem(f.key)).not.toBeNull();expect(result.current.archivedCapacityDiagnostic).toBeNull();expect(mockPublish).not.toHaveBeenCalled();expect(mockFixture.client.sendTransaction).not.toHaveBeenCalled();expect(mockRemove).not.toHaveBeenCalled();}finally{spy.mockRestore();}
  });
  it("retains pending on failed archive readback or a conflicting stored receipt",async()=>{
    const f=actualLegacyPending();jest.mocked(inspectInvalidAdminTipReceipt).mockResolvedValue(f.proof);const get=Storage.prototype.getItem;let archiveReads=0;const spy=jest.spyOn(Storage.prototype,"getItem").mockImplementation(function(this:Storage,k){if(k===f.archiveKey&&++archiveReads>1)return "unverified-readback";return get.call(this,k);});
    try{const{result}=setup();await waitFor(()=>expect(result.current.pendingReceipt).not.toBeNull());await act(async()=>{await expect(result.current.archiveInvalidPending(f.publicText)).rejects.toThrow(/durably verified/);});expect(localStorage.getItem(f.key)).not.toBeNull();expect(result.current.archivedCapacityDiagnostic).toBeNull();expect(mockFixture.client.sendTransaction).not.toHaveBeenCalled();expect(mockRemove).not.toHaveBeenCalled();}finally{spy.mockRestore();}
  });
  it("cannot archive or clear when the wallet changes during the read-only proof",async()=>{
    const f=actualLegacyPending(),late=deferred<AdminTipInvalidCapacityProof>();jest.mocked(inspectInvalidAdminTipReceipt).mockReturnValue(late.promise);const{result,rerender}=setup();await waitFor(()=>expect(result.current.pendingReceipt).not.toBeNull());let checking!:Promise<AdminTipInvalidCapacityProof>;act(()=>{checking=result.current.archiveInvalidPending(f.publicText);});await waitFor(()=>expect(inspectInvalidAdminTipReceipt).toHaveBeenCalled());mockSigner=undefined;mockInfo=undefined;rerender({});await act(async()=>{late.resolve(f.proof);await expect(checking).rejects.toThrow(/wallet or protocol changed/);});expect(localStorage.getItem(f.key)).not.toBeNull();expect(localStorage.getItem(f.archiveKey)).toBeNull();expect(result.current.archivedCapacityDiagnostic).toBeNull();expect(result.current.operation).toBeNull();expect(mockFixture.client.sendTransaction).not.toHaveBeenCalled();expect(mockRemove).not.toHaveBeenCalled();
  });
  it("keeps the pending record if the node still reports pending or committed",async()=>{
    const f=actualLegacyPending();jest.mocked(inspectInvalidAdminTipReceipt).mockRejectedValue(Error("The transaction is pending, proposed, committed or otherwise not terminally unavailable."));const{result}=setup();await waitFor(()=>expect(result.current.pendingReceipt).not.toBeNull());await act(async()=>{await expect(result.current.archiveInvalidPending(f.publicText)).rejects.toThrow(/not terminally unavailable/);});expect(localStorage.getItem(f.key)).not.toBeNull();expect(localStorage.getItem(f.archiveKey)).toBeNull();expect(mockPublish).not.toHaveBeenCalled();expect(mockFixture.client.sendTransaction).not.toHaveBeenCalled();expect(mockRemove).not.toHaveBeenCalled();
  });
  it("keeps a conflicting replacement receipt instead of clearing another hash",async()=>{
    const f=actualLegacyPending();jest.mocked(inspectInvalidAdminTipReceipt).mockImplementation(async()=>{localStorage.setItem(f.key,JSON.stringify({...f.saved,transactionHash:h("e")}));return f.proof;});const{result}=setup();await waitFor(()=>expect(result.current.pendingReceipt).not.toBeNull());await act(async()=>{await expect(result.current.archiveInvalidPending(f.publicText)).rejects.toThrow(/receipt changed during inspection/);});expect(JSON.parse(localStorage.getItem(f.key)!).transactionHash).toBe(h("e"));expect(localStorage.getItem(f.archiveKey)).toBeNull();expect(mockRemove).not.toHaveBeenCalled();expect(mockFixture.client.sendTransaction).not.toHaveBeenCalled();
  });
  it("retries a saved unknown archive after clear fails and the node later says rejected, without overwriting it",async()=>{
    const f=actualLegacyPending(),unknown={...f.proof,nodeStatus:"unknown" as const},rejected={...f.proof,nodeStatus:"rejected" as const};jest.mocked(inspectInvalidAdminTipReceipt).mockResolvedValueOnce(unknown).mockResolvedValueOnce(rejected);const remove=Storage.prototype.removeItem;let fail=true;const removeSpy=jest.spyOn(Storage.prototype,"removeItem").mockImplementation(function(this:Storage,k){if(k===f.key&&fail)throw Error("Pending removal failed");return remove.call(this,k);}),setSpy=jest.spyOn(Storage.prototype,"setItem");
    try{const{result}=setup();await waitFor(()=>expect(result.current.pendingReceipt).not.toBeNull());await act(async()=>{await expect(result.current.archiveInvalidPending(f.publicText)).rejects.toThrow(/removal failed/);});const firstArchive=localStorage.getItem(f.archiveKey);expect(firstArchive).toBe(JSON.stringify(unknown));expect(localStorage.getItem(f.key)).not.toBeNull();expect(mockRemove).not.toHaveBeenCalled();fail=false;await act(async()=>{await result.current.archiveInvalidPending(f.publicText);});expect(localStorage.getItem(f.archiveKey)).toBe(firstArchive);expect(setSpy.mock.calls.filter(([key])=>key===f.archiveKey)).toHaveLength(1);expect(localStorage.getItem(f.key)).toBeNull();expect(result.current.operation?.phase).toBe("invalid");expect(mockRemove).toHaveBeenCalledTimes(1);expect(mockRemove).toHaveBeenCalledWith(f.proof.transactionHash);expect(mockFixture.client.sendTransaction).not.toHaveBeenCalled();}finally{removeSpy.mockRestore();setSpy.mockRestore();}
  });
  it("does not accept immutable diagnostic changes merely because unknown changed to rejected",async()=>{
    const f=actualLegacyPending(),old={...f.proof,nodeStatus:"unknown" as const,deficits:f.proof.deficits.map(value=>({...value,deficitShannons:"1"}))};localStorage.setItem(f.archiveKey,JSON.stringify(old));jest.mocked(inspectInvalidAdminTipReceipt).mockResolvedValue({...f.proof,nodeStatus:"rejected"});const{result}=setup();await waitFor(()=>expect(result.current.pendingReceipt).not.toBeNull());await act(async()=>{await expect(result.current.archiveInvalidPending(f.publicText)).rejects.toThrow(/different diagnostic/);});expect(localStorage.getItem(f.archiveKey)).toBe(JSON.stringify(old));expect(localStorage.getItem(f.key)).not.toBeNull();expect(mockRemove).not.toHaveBeenCalled();expect(mockFixture.client.sendTransaction).not.toHaveBeenCalled();
  });
  it("treats an empty existing archive as corrupt storage and retains pending",async()=>{
    const f=actualLegacyPending();localStorage.setItem(f.archiveKey,"");jest.mocked(inspectInvalidAdminTipReceipt).mockResolvedValue(f.proof);const{result}=setup();await waitFor(()=>expect(result.current.pendingReceipt).not.toBeNull());await act(async()=>{await expect(result.current.archiveInvalidPending(f.publicText)).rejects.toBeInstanceOf(SyntaxError);});expect(localStorage.getItem(f.archiveKey)).toBe("");expect(localStorage.getItem(f.key)).not.toBeNull();expect(mockRemove).not.toHaveBeenCalled();expect(mockFixture.client.sendTransaction).not.toHaveBeenCalled();
  });
  it("does not occupy a pending slot when the actual wallet changes during actor-spend verification",async()=>{
    const f=mockFixture,type=ccc.Script.from({...f.protocolCell.cellOutput.type!,args:h("c")});f.protocolCell=ccc.Cell.from({...f.protocolCell,cellOutput:{...f.protocolCell.cellOutput,type}});f.scope=makeProfileReadScope(f.client,f.protocolCell,f.address,"testnet");mockQa={network:"testnet",protocol:{typeHash:f.scope.protocolHash}};const readCell=f.client.getCell;let actorReads=0;f.client.getCell=jest.fn(async(...args:Parameters<ccc.Client["getCell"]>)=>{actorReads++;if(actorReads===2)jest.mocked(mockSigner!.getRecommendedAddressObj).mockResolvedValue(ccc.Address.fromScript({...f.lock,args:"0x99"},f.client));return readCell(...args);});
    const{result}=setup();await waitFor(()=>expect(result.current.access).toBe("allowed"));await act(async()=>{await expect(result.current.createProposal(draft())).rejects.toThrow(/wallet account changed/);});expect(actorReads).toBe(2);const key=`ckboost:admin-tip-pending:testnet:${f.scope.protocolHash}:${f.scope.lockHash}`;expect(localStorage.getItem(key)).toBeNull();expect(result.current.pendingReceipt).toBeNull();expect(mockRegister).not.toHaveBeenCalled();expect(mockFixture.client.sendTransaction).not.toHaveBeenCalled();
  });
  it.each(["quota","readback"] as const)("blocks client send and retains V2 in memory when pre-send receipt storage fails (%s)",async mode=>{
    const f=mockFixture,type=ccc.Script.from({...f.protocolCell.cellOutput.type!,args:h(mode==="quota"?"a":"b")});f.protocolCell=ccc.Cell.from({...f.protocolCell,cellOutput:{...f.protocolCell.cellOutput,type}});f.scope=makeProfileReadScope(f.client,f.protocolCell,f.address,"testnet");mockQa={network:"testnet",protocol:{typeHash:f.scope.protocolHash}};
    const key=`ckboost:admin-tip-pending:testnet:${f.scope.protocolHash}:${f.scope.lockHash}`,set=Storage.prototype.setItem,get=Storage.prototype.getItem;let wrote=false;const setSpy=jest.spyOn(Storage.prototype,"setItem").mockImplementation(function(this:Storage,k,v){if(k===key){if(mode==="quota")throw Error("Public receipt quota failure");wrote=true;}return set.call(this,k,v);}),getSpy=jest.spyOn(Storage.prototype,"getItem").mockImplementation(function(this:Storage,k){if(k===key&&wrote&&mode==="readback")return null;return get.call(this,k);});
    try{const{result}=setup();await waitFor(()=>expect(result.current.access).toBe("allowed"));await act(async()=>{await expect(result.current.createProposal(draft())).rejects.toThrow(/quota failure|durably verified/);});expect(result.current.pendingReceipt?.schema).toBe("ckboost-admin-tip-pending/v2");expect(result.current.pendingReceipt&&"transactionHex" in result.current.pendingReceipt?result.current.pendingReceipt.transactionHex:null).toMatch(/^0x[0-9a-f]+$/);expect(mockFixture.client.sendTransaction).not.toHaveBeenCalled();expect(mockRegister).not.toHaveBeenCalled();expect(mockRemove).not.toHaveBeenCalled();}finally{setSpy.mockRestore();getSpy.mockRestore();}
  });
});
describe("Tipping scope, unknown attempts and independent capability",()=>{
  it("does not read while disconnected and keeps history lazy for the list",async()=>{mockSigner=undefined;mockInfo=undefined;const first=setup();expect(first.result.current.access).toBe("disconnected");expect(readAdminTips).not.toHaveBeenCalled();first.unmount();});
  it("discards late records when the same Signer account changes",async()=>{const old=deferred<Awaited<ReturnType<typeof readAdminTips>>>();jest.mocked(readAdminTips).mockReturnValue(old.promise);const{result}=setup();await waitFor(()=>expect(readAdminTips).toHaveBeenCalledTimes(1));jest.mocked(mockSigner!.getRecommendedAddressObj).mockResolvedValue(ccc.Address.fromScript({...mockFixture.lock,args:"0x99"},mockFixture.client));await act(async()=>old.resolve([]));await waitFor(()=>expect(result.current.access).toBe("denied"));expect(result.current.rows).toBeNull();});
  it("blocks creation outside the explicit exact QA profile without requesting a signature",async()=>{const{result}=setup();await waitFor(()=>expect(result.current.access).toBe("allowed"));mockQa=null;await expect(result.current.createProposal(draft())).rejects.toThrow(/isolated Testnet QA protocol/);expect(mockPublish).not.toHaveBeenCalled();});
  it("captures a lost acknowledgement and restores a creation fingerprint across a new timestamp without rebroadcast",async()=>{const{result}=setup();await waitFor(()=>expect(result.current.access).toBe("allowed"));const accepted=mockFixture.client.sendTransaction;mockFixture.client.sendTransaction=jest.fn(async(...args)=>{await accepted(...args);throw Error("Acknowledgement lost");});
    await act(async()=>{await expect(result.current.createProposal(draft())).rejects.toThrow(/Acknowledgement lost.*Pending transaction/);});expect(mockTransaction).not.toBeNull();const receiptKey=`ckboost:admin-tip-pending:testnet:${mockFixture.scope.protocolHash}:${mockFixture.scope.lockHash}`;expect(JSON.parse(localStorage.getItem(receiptKey)!).transactionHash).toBe(mockTransaction!.hash());
    await act(async()=>{await expect(result.current.createProposal(draft())).resolves.toBe(mockCurrent[0].id);});expect(mockPublish).toHaveBeenCalledTimes(1);expect(mockFixture.client.sendTransaction).toHaveBeenCalledTimes(1);expect(localStorage.getItem(receiptKey)).toBeNull();
  });
  it("blocks under-minimum deposits before the SDK can increase the requested CKB amount",async()=>{
    const {result}=setup();
    await waitFor(()=>expect(result.current.access).toBe("allowed"));
    const asset=adminTipAssets(mockFixture.scope)[1];
    await act(async()=>{
      for(const amount of ["25","72.99999999"]){
        await expect(result.current.fund(asset,amount)).rejects.toThrow(/minimum pool deposit is 73 CKB/);
      }
    });
    expect(mockNativeDeposit).not.toHaveBeenCalled();
    await act(async()=>{
      await expect(result.current.fund(asset,"73")).rejects.toThrow(/Stopped before wallet/);
      await expect(result.current.fund(asset,"101")).rejects.toThrow(/Stopped before wallet/);
    });
    expect(mockNativeDeposit.mock.calls).toEqual([[7300000000n],[10100000000n]]);
    expect(mockSigner!.sendTransaction).not.toHaveBeenCalled();
  });
  it("rejects a forged asset object before funding or balance queries",async()=>{const{result}=setup();await waitFor(()=>expect(result.current.access).toBe("allowed"));const fake={...adminTipAssets(mockFixture.scope)[1],decimals:0};await expect(result.current.fund(fake,"10")).rejects.toThrow(/complete configured asset/);await expect(result.current.walletBalance(fake)).rejects.toThrow(/complete configured asset/);expect(mockPublish).not.toHaveBeenCalled();});
  it("does not expose new settings merely because a registry was deployed beside the old Tip VM",async()=>{jest.mocked(readAdminRegistry).mockResolvedValue({available:true,unavailableReason:null,cell:null,data:{schema:"ckboost-admin-registry/v1",protocolTypeHash:mockFixture.scope.protocolHash,revision:"1",tipping:{expirationSeconds:"123",approverLockHashes:[],thresholdsShannons:[]},attestations:[],periods:[]},transactionHash:h("d")});const{result}=setup();await waitFor(()=>expect(result.current.access).toBe("allowed"));expect(result.current.settingsAvailable).toBe(false);expect(result.current.settings?.expirationSeconds).toBe("86400");await expect(result.current.saveSettings({expirationDays:"3",approverLockHashes:[],thresholdsCkb:[]})).rejects.toThrow(/paired, reviewed/);expect(saveAdminTipSettings).not.toHaveBeenCalled();expect(readAdminTipHistory).not.toHaveBeenCalled();});
});
function seedPublicTips(query:QueryClient,id:string){
  const {network,protocolHash,protocolCell}=mockFixture.scope;
  const root=["revamp-public-tipping",network,protocolHash,protocolCell.outPoint.txHash];
  const affected=[
    [...root,"records","all"],[...root,"records",id],[...root,"pool"],
    [...root,"history",id,h("1")],[...root,"proposal-grant",id],
  ];
  const unrelated=[
    [...root,"people"],[...root,"registry"],
    ["revamp-public-tipping",network,h("9"),protocolCell.outPoint.txHash,"records","all"],
  ];
  for(const key of [...affected,...unrelated])query.setQueryData(key,[]);
  return (confirmed:boolean)=>{
    for(const key of affected)expect(query.getQueryState(key)?.isInvalidated).toBe(confirmed);
    for(const key of unrelated)expect(query.getQueryState(key)?.isInvalidated).toBe(false);
  };
}
describe("Standalone Registry Approver detail",()=>{
  it.each(["admin","approver"])("drops expired %s detail and history on same-signer replacements and on remount",async role=>{
    const f=reviewerFixture(),query=new QueryClient();
    const options={tipId:f.id,historyRequested:true};
    const authorized=role==="admin"?mockFixture.targetAddress:mockFixture.address;
    const readDetail=role==="admin"?readAdminTips:readProtocolTip;
    jest.mocked(mockSigner!.getRecommendedAddressObj).mockResolvedValue(authorized);
    const ordinary=ccc.Address.fromScript({...mockFixture.lock,args:"0x99"},mockFixture.client);
    mockCurrent[0].data.metadata.creation_timestamp=BigInt(Date.now()-86400_001);
    let replace!:()=>void;
    mockSigner!.onReplaced=jest.fn(callback=>{replace=callback;return ()=>{};});
    const {result,unmount}=setup(options,query);
    await waitFor(()=>expect(result.current.history).toEqual([]));
    expect(result.current.selected?.status).toBe("expired");
    expect(result.current.isAdmin).toBe(role==="admin");
    expect(result.current.canApprove).toBe(false);
    expect(query.isFetching()).toBe(0);
    jest.mocked(mockSigner!.getRecommendedAddressObj).mockResolvedValue(ordinary);
    act(()=>replace());
    expect(result.current.selected).toBeNull();
    expect(result.current.history).toBeNull();
    await waitFor(()=>expect(result.current.access).toBe("denied"));
    expect(result.current.viewerLockHash).toBe(ordinary.script.hash());
    expect(result.current.rows).toBeNull();
    expect(readDetail).toHaveBeenCalledTimes(1);
    jest.mocked(mockSigner!.getRecommendedAddressObj).mockResolvedValue(authorized);
    act(()=>replace());
    await waitFor(()=>expect(result.current.selected?.status).toBe("expired"));
    unmount();
    jest.mocked(mockSigner!.getRecommendedAddressObj).mockResolvedValue(ordinary);
    const second=setup(options,query);
    expect(second.result.current.selected).toBeNull();
    await waitFor(()=>expect(second.result.current.access).toBe("denied"));
    expect(second.result.current.history).toBeNull();
    expect(readDetail).toHaveBeenCalledTimes(2);
  });
  it("invalidates the public list and detail only in the confirmed proposal's protocol",async()=>{
    const f=reviewerFixture(),query=new QueryClient(),check=seedPublicTips(query,f.id);
    const {result}=setup({tipId:f.id},query);
    await waitFor(()=>expect(result.current.canApprove).toBe(true));
    check(false);
    await act(async()=>{await expect(result.current.approve(result.current.selected!)).resolves.toBe(f.id);});
    check(true);
  });
  it("requires another review when a fallback deadline changed after preview",async()=>{
    const f=reviewerFixture(),{result}=setup({tipId:f.id});
    await waitFor(()=>expect(result.current.canApprove).toBe(true));
    const reviewed={...result.current.selected!,expiresAt:null};
    await act(async()=>{await expect(result.current.approve(reviewed)).rejects.toThrow(/expiration changed/i);});
    expect(mockPublish).not.toHaveBeenCalled();
  });
  it("leaves signing when the wallet returns and validates the vote before recording or submitting it",async()=>{
    const f=reviewerFixture(),{result}=setup({tipId:f.id});
    await waitFor(()=>expect(result.current.canApprove).toBe(true));
    const wallet=deferred<void>(),protocol=deferred<void>(),spend=deferred<void>();
    const getCell=mockFixture.client.getCell;
    const readInput=jest.fn(async(...args:Parameters<ccc.Client["getCell"]>)=>{
      await spend.promise;
      return getCell(...args);
    });
    const recheck=jest.fn(async()=>{
      await protocol.promise;
      return {cell:mockFixture.protocolCell,client:mockFixture.client};
    });
    jest.mocked(mockSigner!.sendTransaction).mockImplementationOnce(async function(this:ccc.Signer,tx){
      await wallet.promise;
      jest.mocked(readAdminTipProtocolFresh).mockImplementationOnce(recheck);
      mockFixture.client.getCell=readInput;
      return this.client.sendTransaction(tx);
    });
    let approval!:Promise<string>;
    act(()=>{approval=result.current.approve(result.current.selected!);});
    await waitFor(()=>expect(result.current.operation?.phase).toBe("signing"));
    await act(async()=>wallet.resolve(undefined));
    expect(recheck).toHaveBeenCalledTimes(1);
    expect(result.current.operation?.phase).toBe("validating");
    await act(async()=>protocol.resolve(undefined));
    expect(readInput).toHaveBeenCalled();
    expect(result.current.operation?.phase).toBe("validating");
    expect(result.current.operation?.transactionHash).toBeUndefined();
    expect(result.current.pendingReceipt).toBeNull();
    expect(mockFixture.client.sendTransaction).not.toHaveBeenCalled();
    expect(mockRegister).not.toHaveBeenCalled();
    await act(async()=>{spend.resolve(undefined);await expect(approval).resolves.toBe(f.id);});
    expect(result.current.operation?.phase).toBe("confirmed");
    expect(mockSigner!.sendTransaction).toHaveBeenCalledTimes(1);
    expect(mockFixture.client.sendTransaction).toHaveBeenCalledTimes(1);
  });
  it.each(["construction","signing"])("stops an approval expiring during %s without recording or broadcasting",async stage=>{
    const f=reviewerFixture(),{result}=setup({tipId:f.id});
    await waitFor(()=>expect(result.current.canApprove).toBe(true));
    const row=result.current.selected!,deadline=row.expiresAt!;
    expect(deadline).toBeGreaterThan(Date.now());
    const clock=jest.spyOn(Date,"now");
    try{
      if(stage==="construction"){
        const publish=mockPublish.getMockImplementation()!;
        mockPublish.mockImplementationOnce((...args)=>{clock.mockReturnValue(deadline);return publish(...args);});
      }else{
        jest.mocked(mockSigner!.sendTransaction).mockImplementationOnce(async function(this:ccc.Signer,tx){
          clock.mockReturnValue(deadline);
          return this.client.sendTransaction(tx);
        });
      }
      await act(async()=>{await expect(result.current.approve(row)).rejects.toThrow(/proposal expired/i);});
      expect(mockSigner!.sendTransaction).toHaveBeenCalledTimes(stage==="construction"?0:1);
      expect(mockFixture.client.sendTransaction).not.toHaveBeenCalled();
      expect(mockRegister).not.toHaveBeenCalled();
      expect(result.current.pendingReceipt).toBeNull();
      expect(localStorage.length).toBe(0);
    }finally{clock.mockRestore();}
  });
  it.each([false,true])("checks a lost support acknowledgement after refresh changes the row and removes its Approve button (role revoked=%s)",async revoked=>{
    const f=reviewerFixture(),first=setup({tipId:f.id});await waitFor(()=>expect(first.result.current.canApprove).toBe(true));
    const accepted=mockFixture.client.sendTransaction;mockFixture.client.sendTransaction=jest.fn(async(...args)=>{await accepted(...args);throw Error("Acknowledgement lost");});
    await act(async()=>{await expect(first.result.current.approve(first.result.current.selected!)).rejects.toThrow(/Acknowledgement lost.*Pending transaction/);});
    const key=`ckboost:admin-tip-pending:testnet:${mockFixture.scope.protocolHash}:${mockFixture.scope.lockHash}`,saved=JSON.parse(localStorage.getItem(key)!);expect(saved.action).toContain(f.tipCell.outPoint.txHash);expect(mockCurrent[0].cell.outPoint.txHash).not.toBe(f.tipCell.outPoint.txHash);first.unmount();
    expect(mockTransaction!.inputs.map(input=>input.previousOutput.txHash)).toEqual([f.parent.hash(),f.nativeParent.hash()]);
    if(revoked)jest.mocked(readProtocolAdminRegistry).mockResolvedValue(revokedSnapshot(f));
    const query=new QueryClient(),check=seedPublicTips(query,f.id);
    const second=setup({tipId:f.id},query);await waitFor(()=>expect(second.result.current.pendingReceipt?.transactionHash).toBe(saved.transactionHash));
    await waitFor(()=>expect(second.result.current.canApprove).toBe(false));if(revoked)await waitFor(()=>expect(second.result.current.access).toBe("denied"));
    check(false);
    await act(async()=>{await expect(second.result.current.checkPendingConfirmation()).resolves.toBe(f.id);});
    check(true);
    expect(localStorage.getItem(key)).toBeNull();expect(mockPublish).toHaveBeenCalledTimes(1);expect(mockFixture.client.sendTransaction).toHaveBeenCalledTimes(1);expect(second.result.current.operation?.phase).toBe("confirmed");
  });
  it("confirms a saved exact CKB deposit with canonical parent and actor proof after Admin management access is gone",async()=>{
    const f=reviewerFixture(),pool=ccc.Script.from({codeHash:h("4"),hashType:"type",args:mockFixture.scope.protocolHash});
    mockTransaction=ccc.Transaction.from({inputs:[{previousOutput:f.native.outPoint}],outputs:[{capacity:10000000000n,lock:pool},{capacity:89900000000n,lock:mockFixture.lock}],outputsData:["0x","0x"]});
    const key=`ckboost:admin-tip-pending:testnet:${mockFixture.scope.protocolHash}:${mockFixture.scope.lockHash}`;localStorage.setItem(key,JSON.stringify({schema:"ckboost-admin-tip-pending/v1",action:"fund:ckb:10000000000",transactionHash:mockTransaction.hash()}));
    const{result}=setup();await waitFor(()=>expect(result.current.access).toBe("denied"));await waitFor(()=>expect(result.current.pendingReceipt).not.toBeNull());
    await act(async()=>{await expect(result.current.checkPendingConfirmation()).resolves.toBe(mockTransaction!.hash());});
    expect(localStorage.getItem(key)).toBeNull();expect(result.current.canManage).toBe(false);expect(mockPublish).not.toHaveBeenCalled();expect(mockFixture.client.sendTransaction).not.toHaveBeenCalled();expect(mockRemove).not.toHaveBeenCalled();
  });
  it("keeps an unconfirmed saved transaction available without signing, resending or clearing its receipt",async()=>{
    const f=reviewerFixture(),hash=h("a"),key=`ckboost:admin-tip-pending:testnet:${mockFixture.scope.protocolHash}:${mockFixture.scope.lockHash}`;
    localStorage.setItem(key,JSON.stringify({schema:"ckboost-admin-tip-pending/v1",action:`support:${f.id}:${f.tipCell.outPoint.txHash}:0`,transactionHash:hash}));
    mockFixture.client.getTransaction=jest.fn().mockResolvedValue(undefined);
    const{result}=setup({tipId:f.id});await waitFor(()=>expect(result.current.pendingReceipt).not.toBeNull());
    await act(async()=>{await expect(result.current.checkPendingConfirmation()).rejects.toThrow(/pending or unavailable/);});
    expect(localStorage.getItem(key)).not.toBeNull();expect(mockPublish).not.toHaveBeenCalled();expect(mockFixture.client.sendTransaction).not.toHaveBeenCalled();expect(mockRemove).not.toHaveBeenCalled();
  });
  it("does not clear an imported receipt when the RPC returns another committed body",async()=>{
    const f=reviewerFixture(),hash=h("a"),key=`ckboost:admin-tip-pending:testnet:${mockFixture.scope.protocolHash}:${mockFixture.scope.lockHash}`;
    localStorage.setItem(key,JSON.stringify({schema:"ckboost-admin-tip-pending/v1",action:`support:${f.id}:${f.tipCell.outPoint.txHash}:0`,transactionHash:hash}));
    mockFixture.client.getTransaction=jest.fn().mockResolvedValue({transaction:f.parent,status:"committed",blockNumber:10n});
    const{result}=setup({tipId:f.id});await waitFor(()=>expect(result.current.pendingReceipt).not.toBeNull());
    await act(async()=>{await expect(result.current.checkPendingConfirmation()).rejects.toThrow(/body or committed block/);});expect(localStorage.getItem(key)).not.toBeNull();expect(mockPublish).not.toHaveBeenCalled();
  });
  it("retains the old wallet's receipt and hides late confirmation state after disconnect",async()=>{
    const f=reviewerFixture(),hash=h("a"),key=`ckboost:admin-tip-pending:testnet:${mockFixture.scope.protocolHash}:${mockFixture.scope.lockHash}`,late=deferred<Awaited<ReturnType<ccc.Client["getTransaction"]>>>();
    localStorage.setItem(key,JSON.stringify({schema:"ckboost-admin-tip-pending/v1",action:`support:${f.id}:${f.tipCell.outPoint.txHash}:0`,transactionHash:hash}));mockFixture.client.getTransaction=jest.fn().mockReturnValue(late.promise);
    const{result,rerender}=setup({tipId:f.id});await waitFor(()=>expect(result.current.pendingReceipt).not.toBeNull());let checking!:Promise<string>;
    act(()=>{checking=result.current.checkPendingConfirmation();});await waitFor(()=>expect(mockFixture.client.getTransaction).toHaveBeenCalledWith(hash));mockSigner=undefined;mockInfo=undefined;rerender({tipId:f.id});
    await act(async()=>{late.resolve(undefined);await expect(checking).rejects.toThrow(/wallet or protocol changed/);});expect(result.current.access).toBe("disconnected");expect(result.current.pendingReceipt).toBeNull();expect(result.current.operation).toBeNull();expect(localStorage.getItem(key)).not.toBeNull();expect(mockFixture.client.sendTransaction).not.toHaveBeenCalled();expect(mockRemove).not.toHaveBeenCalled();
  });
  it("allows a registered non-Admin to endorse only its scoped detail, with no Users read or management capability",async()=>{
    const f=reviewerFixture(),privateReader=Object.create(mockFixture.client) as ccc.Client;
    jest.mocked(readAdminTipProtocolFresh).mockImplementation(async()=>({cell:mockFixture.protocolCell,client:privateReader}));
    const{result}=setup({tipId:f.id,historyRequested:true});
    await waitFor(()=>expect(result.current.selected?.id).toBe(f.id));
    expect(result.current).toMatchObject({access:"allowed",isAdmin:false,canManage:false,canApprove:true,settingsAvailable:false});
    expect(readAdminUsers).not.toHaveBeenCalled();expect(readAdminTips).not.toHaveBeenCalled();expect(readProtocolTipHistory).toHaveBeenCalled();expect(mockPublish).not.toHaveBeenCalled();
    await act(async()=>{await expect(result.current.approve(result.current.selected!)).resolves.toBe(f.id);});
    expect(mockPublish).toHaveBeenCalledTimes(1);expect(mockFixture.client.sendTransaction).toHaveBeenCalledTimes(1);expect(jest.requireMock("@/lib/services/tipping-service").TippingService.mock.calls[0][4]).toEqual({allowFeeRetry:false,resolveRecipientLock:expect.any(Function)});
    expect(resolveProtocolTipRecipient).toHaveBeenCalledTimes(1);expect(resolveProtocolTipRecipient).toHaveBeenCalledWith(expect.objectContaining({client:privateReader,protocolHash:mockFixture.scope.protocolHash,lockHash:mockFixture.scope.lockHash}),mockFixture.targetLock.hash());
    expect(readProtocolAdminRegistry).toHaveBeenCalledWith(expect.objectContaining({client:privateReader}),expect.anything());expect(readAdminTipCapability).toHaveBeenCalledWith(expect.objectContaining({client:privateReader}),expect.anything(),expect.anything());
    expect(readProtocolTip).toHaveBeenCalledWith(expect.objectContaining({client:mockFixture.client}),f.id,expect.anything());expect(mockSigner!.client).toBe(mockFixture.client);
    expect(mockCurrent[0].data.supporter_lock_hashes).toEqual([mockFixture.targetLock.hash(),mockFixture.scope.lockHash]);
    await expect(result.current.createProposal(draft())).rejects.toThrow(/administrators/);
    await expect(result.current.fund(adminTipAssets(mockFixture.scope)[1],"100")).rejects.toThrow(/administrators/);
    await expect(result.current.saveSettings({expirationDays:"3",approverLockHashes:[],thresholdsCkb:[]})).rejects.toThrow(/administrators/);
    expect(saveAdminTipSettings).not.toHaveBeenCalled();
  });
  it("requires another review when a previously intermediate endorsement would now pay out",async()=>{
    const f=reviewerFixture(),{result}=setup({tipId:f.id});
    await waitFor(()=>expect(result.current.selected?.requiredApprovals).toBe(2));
    const reviewed={...result.current.selected!,requiredApprovals:3};
    await act(async()=>{await expect(result.current.approve(reviewed)).rejects.toThrow(/approval requirements changed/i);});
    expect(mockPublish).not.toHaveBeenCalled();
    expect(mockFixture.client.sendTransaction).not.toHaveBeenCalled();
  });
  it("stops a final endorsement before wallet publication when recipient chain evidence fails",async()=>{
    const f=reviewerFixture(),{result}=setup({tipId:f.id});await waitFor(()=>expect(result.current.canApprove).toBe(true));
    jest.mocked(resolveProtocolTipRecipient).mockRejectedValue(Error("The exact recipient User Cell is no longer live"));
    await act(async()=>{await expect(result.current.approve(result.current.selected!)).rejects.toThrow(/recipient User Cell is no longer live/);});
    expect(mockPublish).not.toHaveBeenCalled();expect(mockFixture.client.sendTransaction).not.toHaveBeenCalled();expect(mockRegister).not.toHaveBeenCalled();expect(localStorage.length).toBe(0);
  });
  it("preserves unregistered recipients only for an explicit complete not-found lookup",async()=>{
    const f=reviewerFixture(),{result}=setup({tipId:f.id});await waitFor(()=>expect(result.current.canApprove).toBe(true));
    jest.mocked(resolveProtocolTipRecipient).mockRejectedValue(new TipRecipientUserNotFoundError());
    await act(async()=>{await expect(result.current.approve(result.current.selected!)).resolves.toBe(f.id);});
    const resolve=jest.requireMock("@/lib/services/tipping-service").TippingService.mock.calls[0][4].resolveRecipientLock;
    await expect(resolve(mockFixture.targetLock.hash())).resolves.toBeNull();
  });
  it("never gives an Approver access to the Admin list, creation or settings workspace",async()=>{
    reviewerFixture();const{result}=setup();await waitFor(()=>expect(result.current.access).toBe("denied"));
    expect(readProtocolAdminRegistry).not.toHaveBeenCalled();expect(readProtocolTip).not.toHaveBeenCalled();expect(readAdminTips).not.toHaveBeenCalled();expect(readAdminUsers).not.toHaveBeenCalled();
  });
  it.each([{registered:false,paired:true},{registered:true,paired:false}])("refuses an unregistered wallet or an unproven release: %p",async options=>{
    const f=reviewerFixture(options),{result}=setup({tipId:f.id});await waitFor(()=>expect(result.current.access).toBe("denied"));
    expect(result.current.canApprove).toBe(false);expect(readProtocolTip).not.toHaveBeenCalled();expect(mockPublish).not.toHaveBeenCalled();
  });
  it("keeps the first approval Admin-only even for a fully verified configured Approver",async()=>{
    const f=reviewerFixture({first:true}),{result}=setup({tipId:f.id});await waitFor(()=>expect(result.current.selected?.id).toBe(f.id));
    expect(result.current.canApprove).toBe(false);expect(result.current.supportUnavailableReason).toMatch(/first approval.*Admin/);
    await act(async()=>{await expect(result.current.approve(result.current.selected!)).rejects.toThrow(/first approval.*Admin/);});expect(mockPublish).not.toHaveBeenCalled();
  });
  it("removes cached endorsement controls on return to a tab and restores them only after a new registry check",async()=>{
    const f=reviewerFixture(),{result}=setup({tipId:f.id});
    await waitFor(()=>expect(result.current.canApprove).toBe(true));
    const focus=()=>act(()=>{focusManager.setFocused(false);focusManager.setFocused(true);});
    try{
      jest.mocked(readProtocolAdminRegistry).mockResolvedValue(revokedSnapshot(f));
      focus();
      await waitFor(()=>expect(result.current.access).toBe("denied"));
      expect(result.current.canApprove).toBe(false);
      expect(result.current.selected).toBeNull();
      jest.mocked(readProtocolAdminRegistry).mockResolvedValue(f.snapshot);
      focus();
      await waitFor(()=>expect(result.current.canApprove).toBe(true));
      expect(mockPublish).not.toHaveBeenCalled();
    }finally{act(()=>focusManager.setFocused(undefined));}
  });
  it("hides stale approval controls when a policy recheck fails",async()=>{
    const f=reviewerFixture(),{result}=setup({tipId:f.id});
    await waitFor(()=>expect(result.current.canApprove).toBe(true));
    jest.mocked(readProtocolAdminRegistry).mockRejectedValue(new Error("Registry timed out"));
    act(()=>result.current.onRefresh());
    await waitFor(()=>expect(result.current.access).toBe("error"));
    expect(result.current.canApprove).toBe(false);
    expect(result.current.selected).toBeNull();
    expect(mockPublish).not.toHaveBeenCalled();
  });
  it("rechecks revoked Registry membership before constructing or requesting a wallet transaction",async()=>{
    const f=reviewerFixture(),{result}=setup({tipId:f.id});await waitFor(()=>expect(result.current.canApprove).toBe(true));
    jest.mocked(readProtocolAdminRegistry).mockResolvedValue(revokedSnapshot(f));
    await act(async()=>{await expect(result.current.approve(result.current.selected!)).rejects.toThrow(/not a current verified tip approver/);});expect(mockPublish).not.toHaveBeenCalled();
    await waitFor(()=>expect(result.current.access).toBe("denied"));
    expect(result.current.canApprove).toBe(false);
  });
  it("rechecks role revocation at the actual client send boundary and never records a broadcast attempt",async()=>{
    const f=reviewerFixture(),{result}=setup({tipId:f.id});await waitFor(()=>expect(result.current.canApprove).toBe(true));
    mockPublish.mockImplementation(async(signer:ccc.Signer)=>{jest.mocked(readProtocolAdminRegistry).mockResolvedValue(revokedSnapshot(f));return signer.sendTransaction(ccc.Transaction.from({inputs:[{previousOutput:f.native.outPoint}],outputs:[{capacity:99900000000n,lock:mockFixture.lock}],outputsData:["0x"]}));});
    await act(async()=>{await expect(result.current.approve(result.current.selected!)).rejects.toThrow(/not a current verified tip approver/);});expect(mockFixture.client.sendTransaction).not.toHaveBeenCalled();expect(mockRemove).not.toHaveBeenCalled();expect(mockRegister).not.toHaveBeenCalled();expect(localStorage.length).toBe(0);
  });
  it("does not use a late old-wallet policy result to admit the next account",async()=>{
    const f=reviewerFixture(),old=deferred<Awaited<ReturnType<typeof readProtocolAdminRegistry>>>();jest.mocked(readProtocolAdminRegistry).mockReturnValueOnce(old.promise);
    const{result}=setup({tipId:f.id});await waitFor(()=>expect(readProtocolAdminRegistry).toHaveBeenCalled());
    jest.mocked(mockSigner!.getRecommendedAddressObj).mockResolvedValue(ccc.Address.fromScript({...mockFixture.lock,args:"0x99"},mockFixture.client));
    await act(async()=>old.resolve(f.snapshot));await waitFor(()=>expect(result.current.access).toBe("denied"));expect(result.current.rows).toBeNull();expect(mockPublish).not.toHaveBeenCalled();
  });
  it("does not let a detail Approver invoke support for a different full proposal ID",async()=>{
    const f=reviewerFixture(),{result}=setup({tipId:f.id});await waitFor(()=>expect(result.current.selected).not.toBeNull());
    await expect(result.current.approve({...result.current.selected!,id:h("e")})).rejects.toThrow(/exact proposal detail/);expect(mockPublish).not.toHaveBeenCalled();
  });
});

test("an open proposal expires at its own deadline without refetching or signing", async () => {
  jest.useFakeTimers();
  try {
    const f = reviewerFixture();
    const start = Date.now();
    mockCurrent[0].data.metadata.contribution_type_tags = ["ckboost:expiration-seconds:259200"];
    mockCurrent[0].data.metadata.creation_timestamp = BigInt(start);
    const {result,unmount} = setup({tipId:f.id});
    await waitFor(()=>expect(result.current.canApprove).toBe(true));
    const deadline = start + 259200000;
    expect(result.current.selected?.expiresAt).toBe(deadline);
    const calls = jest.mocked(readProtocolTip).mock.calls.length;
    act(()=>{jest.advanceTimersByTime(deadline - Date.now() - 1);});
    expect(result.current.selected?.status).toBe("endorsing");
    act(()=>{jest.advanceTimersByTime(1);});
    expect(result.current.selected?.status).toBe("expired");
    expect(result.current.canApprove).toBe(false);
    expect(readProtocolTip).toHaveBeenCalledTimes(calls);
    expect(mockPublish).not.toHaveBeenCalled();
    unmount();
  } finally { jest.useRealTimers(); }
});
