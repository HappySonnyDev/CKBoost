import {act,renderHook,waitFor} from "@testing-library/react";
import {createRequire} from "node:module";
import {ccc} from "@ckb-ccc/connector-react";
import {ConnectedTypeID,ProtocolData} from "ssri-ckboost/types";
import {useAdminCampaignsApproval} from "../use-admin-campaigns-approval";
import type {useAdminCampaigns} from "../use-admin-campaigns";
import {readDiscoveryProtocol,readDiscoveryCampaignExact} from "../discovery-cells";
import {adminCampaignRows,readCampaignReviewRegistry} from "../admin-campaigns-model";
import {rejectionDecision,rejectionTarget} from "../admin-registry-model";
import {adminCampaignApprovalFixture} from "./admin-campaigns-fixtures";
import qaRuntime from "../../../scripts/qa-host/public-runtime.json";
import {QA_DECISION_TYPE} from "../qa-campaign-decision";
import {qaApprovalFixture} from "./qa-approval-fixtures";
import type {AdminCampaignApprovalPlan} from "../admin-campaigns-approval";
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/providers/pending-transaction-provider",()=>({usePendingTransactions:()=>({confirmationTarget:mockConfirmationTarget,...mockLedger})}));
jest.mock("../discovery-cells",()=>({readDiscoveryProtocol:jest.fn(),readDiscoveryCampaignExact:jest.fn()}));
jest.mock("../admin-campaigns-model",()=>({...jest.requireActual("../admin-campaigns-model"),readCampaignReviewRegistry:jest.fn().mockResolvedValue(null)}));
let mockConfirmationTarget=1;
let mockLedger:{scopeKey:string;pendingTransactions:{txHash:string;status:string;confirmations:number}[]}|undefined;
beforeEach(()=>{mockLedger=undefined;});
let mockDeps: readonly ccc.OutPoint[]|undefined;
let mockFixture:ReturnType<typeof adminCampaignApprovalFixture>,mockWritten:ReturnType<typeof ProtocolData.decode>|undefined,mockRuntime:unknown;
const mockHash=(v:string)=>`0x${v.repeat(64)}` as ccc.Hex;
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime}));
jest.mock("@/lib/services/protocol-service",()=>({ProtocolService:class{signer:ccc.Signer;constructor(signer:ccc.Signer){this.signer=signer;}async getProtocolCell(){return mockFixture.protocolCell;}async updateProtocol(data:ReturnType<typeof ProtocolData.decode>,deps?:ccc.OutPoint[]){
 mockWritten=data;
 mockDeps=deps;
 const tx=mockTransaction();
 if(deps)tx.cellDeps=deps.map(outPoint=>ccc.CellDep.from({outPoint,depType:"code"}));
 return this.signer.sendTransaction(tx);
}}}));
function mockTransaction(){return mockFixture.transaction(mockWritten??mockFixture.approved);}
function setup(){const f=mockFixture;let current=true,committed=false;const tx=mockTransaction();const client=f.client;
 const noCache=jest.fn(async(value:ccc.TransactionLike)=>{committed=true;return ccc.Transaction.from(value).hash();});client.sendTransactionNoCache=noCache;
 const send=jest.fn(async function(this:ccc.Client,value:ccc.TransactionLike){return this.sendTransactionNoCache(value);});client.sendTransaction=send;
 client.getCell=jest.fn(async point=>{const reference=ccc.OutPoint.from(point),parent=f.parents.get(reference.txHash)?.transaction;return parent?.outputs[Number(reference.index)]?ccc.Cell.from({outPoint:reference,cellOutput:parent.outputs[Number(reference.index)],outputData:parent.outputsData[Number(reference.index)]}):undefined;});
 client.getTransaction=jest.fn(async hash=>mockFixture.parents.get(ccc.hexFrom(hash))??({status:committed?"committed":"pending",transaction:mockTransaction(),blockNumber:10n})as Awaited<ReturnType<ccc.Client["getTransaction"]>>);
 client.waitTransaction=jest.fn(async()=>({})as Awaited<ReturnType<ccc.Client["waitTransaction"]>>);
 const address=jest.fn().mockResolvedValue(f.address);const signer={client,getRecommendedAddressObj:address,sendTransaction:async function(this:ccc.Signer,value:ccc.Transaction){return this.client.sendTransaction(value);}}as unknown as ccc.Signer;
 jest.mocked(readDiscoveryProtocol).mockImplementation(async()=>committed?ccc.Cell.from({...f.protocolCell,outPoint:{txHash:tx.hash(),index:0},outputData:ccc.hexFrom(ProtocolData.encode(mockWritten!))}):f.protocolCell);
 jest.mocked(readDiscoveryCampaignExact).mockResolvedValue(f.campaignCell);
 const reload=jest.fn(),data={scope:f.scope,signer,session:"test-session",isCurrent:()=>current,reload,access:"allowed",campaigns:{data:adminCampaignRows(f.scope,[f.campaign],f.now),loading:false,error:null}}as unknown as ReturnType<typeof useAdminCampaigns>;
 const hook=renderHook(({value})=>useAdminCampaignsApproval(value),{initialProps:{value:data}});return{...hook,data,address,send,noCache,client,tx,reload,replaceData:(value:ReturnType<typeof useAdminCampaigns>)=>hook.rerender({value}),setCurrent:(value:boolean)=>{current=value;}};
}
beforeEach(()=>{mockDeps=undefined;mockConfirmationTarget=1;localStorage.clear();jest.clearAllMocks();mockFixture=adminCampaignApprovalFixture();jest.spyOn(Date,"now").mockReturnValue(mockFixture.now);mockRuntime={network:"testnet",protocol:{typeHash:mockFixture.scope.protocolHash}};mockWritten=undefined;});
it("waits for CCC preparation before prompting and stops prompting during signed transaction checks",async()=>{
 const h=setup();
 let finishPrepare!:()=>void, finishSigning!:()=>void, finishCheck!:()=>void;
 const preparing=new Promise<void>(resolve=>{finishPrepare=resolve;});
 const signing=new Promise<void>(resolve=>{finishSigning=resolve;});
 const checking=new Promise<void>(resolve=>{finishCheck=resolve;});
 const prepare=jest.fn(async(tx:ccc.TransactionLike)=>{await preparing;return ccc.Transaction.from(tx);});
 const sign=jest.fn(async(tx:ccc.TransactionLike)=>{await signing;return ccc.Transaction.from(tx);});
 Object.assign(h.data.signer!,{
  sendTransaction:ccc.Signer.prototype.sendTransaction, signTransaction:ccc.Signer.prototype.signTransaction,
  prepareTransaction:prepare,signOnlyTransaction:sign,
 });
 const send=h.send.getMockImplementation()!;
 h.send.mockImplementation(async function(this:ccc.Client,value:ccc.TransactionLike){
  await checking;
  return send.call(this,value);
 });
 await act(async()=>{await h.result.current.preview(mockFixture.campaign);});
 let approval!:Promise<void>;
 act(()=>{approval=h.result.current.approve();});
 await waitFor(()=>expect(prepare).toHaveBeenCalledTimes(1));
 expect(h.result.current.operation?.phase).toBe("preparing");
 expect(sign).not.toHaveBeenCalled();
 await act(async()=>{finishPrepare();});
 await waitFor(()=>expect(sign).toHaveBeenCalledTimes(1));
 expect(h.result.current.operation?.phase).toBe("signing");
 expect(h.send).not.toHaveBeenCalled();
 await act(async()=>{finishSigning();});
 await waitFor(()=>expect(h.send).toHaveBeenCalledTimes(1));
 expect(h.result.current.operation?.phase).toBe("verifying");
 expect(h.noCache).not.toHaveBeenCalled();
 await act(async()=>{finishCheck();await approval;});
 expect(sign).toHaveBeenCalledTimes(1);
 expect(h.noCache).toHaveBeenCalledTimes(1);
 expect(h.result.current.operation?.phase).toBe("confirmed");
});
describe("isolated deployment decisions",()=>{
 function campaign(newId?:ccc.Hex){
  const f=qaApprovalFixture();
  if (newId) {
   f.campaign.id=newId;
   f.campaignCell.cellOutput.type!.args=ccc.hexFrom(ConnectedTypeID.encode({type_id:newId,connected_key:f.scope.protocolHash}));
   f.scope.protocol.protocol_config.admin_lock_hash_vec.unshift(f.targetLock.hash());
   f.protocolCell.cellOutput.capacity+=3200000000n;
   f.protocolCell.outputData=ccc.hexFrom(ProtocolData.encode(f.scope.protocol));
   const parent=ccc.Transaction.from({
    inputs:[{previousOutput:{txHash:mockHash("f"),index:0}}],
    outputs:[f.protocolCell.cellOutput,f.actorCell.cellOutput],outputsData:[f.protocolCell.outputData,"0x"],
   });
   f.parents.set(parent.hash(),{status:"committed",transaction:parent} as ccc.ClientTransactionResponse);
   f.protocolCell.outPoint.txHash=f.actorCell.outPoint.txHash=parent.hash();
  }
  mockRuntime=qaRuntime;
  const lock=ccc.Script.from(qaRuntime.adminRegistry.typeScript as ccc.ScriptLike);
  f.registry.cellOutput.lock=lock;
  f.registry.cellOutput.type=lock;
  const decision=ccc.Cell.from({outPoint:{txHash:mockHash("6"),index:0},
    cellOutput:{lock,type:QA_DECISION_TYPE,capacity:17000000000n},outputData:"0x"});
  f.live.mockImplementation(async point=>[f.registry,f.actorCell,f.protocolCell,f.campaignCell,decision].find(c=>c.outPoint.eq(point)));
  f.client.findCellsPagedNoCache=jest.fn().mockResolvedValue({cells:[decision]});
  const old=f.transaction;
  const transaction=(data=f.approved)=>{
   const tx=old(data);
   tx.outputs[0].capacity=f.protocolCell.cellOutput.capacity+3200000000n;
   tx.cellDeps.unshift(ccc.CellDep.from({depType:"code",outPoint:decision.outPoint}));
   return tx;
  };
  mockFixture={...f,transaction};
  jest.mocked(readCampaignReviewRegistry).mockResolvedValue({outPoint:f.registry.outPoint,rejections:[]});
  return {...f,transaction,decision};
 }
 afterEach(()=>{jest.mocked(readCampaignReviewRegistry).mockResolvedValue(null);});
 it("uses the common Type ID even for a historical campaign",async()=>{
  const f=campaign(),h=setup();
  await act(async()=>{await h.result.current.preview(f.campaign);});
  expect(h.result.current.plan?.campaignId).toBe(f.campaignId);
  expect(h.send).not.toHaveBeenCalled();
  await act(async()=>{await h.result.current.approve();});
  expect(h.result.current.operation?.phase).toBe("confirmed");
  expect(h.noCache).toHaveBeenCalledTimes(1);
  expect(f.live).toHaveBeenCalledWith(f.decision.outPoint,true,true);
  expect(f.client.estimateCycles).toHaveBeenCalledTimes(1);
 });
 it.each(["1","2"])("approves an unseen campaign %s as the second Admin without any campaign pins",async key=>{
  const f=campaign(mockHash(key)),h=setup();
  await act(async()=>{await h.result.current.preview(f.campaign);});
  expect(h.result.current.plan?.campaignId).toBe(f.campaign.id);
  await act(async()=>{await h.result.current.approve();});
  expect(mockDeps).toEqual([f.decision.outPoint,f.campaignCell.outPoint]);
  expect(h.result.current.operation?.error).toBeUndefined();
  expect(h.result.current.operation?.phase).toBe("confirmed");
  expect(h.noCache).toHaveBeenCalledTimes(1);
 });
 it.each(["missing","duplicate","unexpected lock","capacity","bad type","data","bad registry","rejection","simulation"])(
  "blocks an invalid decision before recording a receipt (%s)",async mode=>{
   const f=campaign(mockHash("4")),h=setup();
   if(mode==="missing"||mode==="duplicate")f.client.findCellsPagedNoCache=jest.fn().mockResolvedValue({cells:mode==="missing"?[]:[f.decision,f.decision]});
   if(mode==="unexpected lock")f.decision.cellOutput.lock=f.lock;
   if(mode==="capacity")f.decision.cellOutput.capacity--;
   if(mode==="bad type")f.decision.cellOutput.type=undefined;
   if(mode==="data")f.decision.outputData="0x12";
   if(mode==="bad registry")f.registry.cellOutput.lock=f.lock;
   if(mode==="simulation")f.client.estimateCycles=jest.fn().mockRejectedValue(Error("validation 66"));
   await act(async()=>{await h.result.current.preview(f.campaign);});
   if(mode==="rejection")f.client.findCellsPagedNoCache=jest.fn().mockResolvedValue({cells:[]});
   await act(async()=>{await h.result.current.approve();});
   expect(h.result.current.operation?.phase).toBe("error");
   if(mode==="simulation")expect(h.result.current.operation?.error).toMatch(/validation 66/);
   expect(h.noCache).not.toHaveBeenCalled();
   expect(h.result.current.pending).toHaveLength(0);
  });
 it("stops if an opposing decision spends the shared input while the wallet is open",async()=>{
  const f=campaign(),h=setup();
  await act(async()=>{await h.result.current.preview(f.campaign);});
  f.client.estimateCycles=jest.fn(async()=>{
   f.live.mockImplementation(async point=>[f.registry,f.protocolCell].find(c=>c.outPoint.eq(point)));
   return 1000n;
  });
  await act(async()=>{await h.result.current.approve();});
  expect(h.result.current.operation?.error).toMatch(/decision input changed/);
  expect(h.noCache).not.toHaveBeenCalled();
  expect(h.result.current.pending).toHaveLength(0);
 });
 it("recovers a committed approval after rotation without reading the spent decision inputs as live",async()=>{
  const f=campaign(), tx=f.transaction();
  const receipt={schema:"ckboost-admin-campaign-approval/v1",network:"testnet",protocolHash:f.scope.protocolHash,
   actorLockHash:f.scope.lockHash,campaignId:f.campaignId,transactionHash:tx.hash()};
  localStorage.setItem("ckboost-revamp:admin-campaign-approvals:v1",JSON.stringify([receipt]));
  f.scope.protocolCell=ccc.Cell.from({outPoint:{txHash:tx.hash(),index:0},cellOutput:tx.outputs[0],outputData:tx.outputsData[0]});
  f.scope.protocol=f.approved;
  f.parents.set(tx.hash(),{transaction:tx,status:"committed",blockNumber:10n} as ccc.ClientTransactionResponse);
  f.live.mockResolvedValue(undefined);
  const h=setup();
  jest.mocked(readDiscoveryProtocol).mockResolvedValue(f.scope.protocolCell);
  await waitFor(()=>expect(h.result.current.operation?.phase).toBe("confirmed"));
  expect(f.live).not.toHaveBeenCalled();
  expect(h.send).not.toHaveBeenCalled();
  expect(h.result.current.pending).toHaveLength(0);
 });
});
it("prepares without a wallet send; explicit approve signs once then verifies committed body and fresh membership before refreshing",async()=>{const h=setup();let plan:AdminCampaignApprovalPlan|undefined;await act(async()=>{plan=await h.result.current.preview(mockFixture.campaign);});expect(h.send).not.toHaveBeenCalled();await act(async()=>{await h.result.current.approve(plan);});expect(h.send).toHaveBeenCalledTimes(1);expect(mockWritten?.campaigns_approved).toEqual([mockFixture.campaignId]);expect(h.result.current.operation?.phase).toBe("confirmed");expect(h.reload).toHaveBeenCalledTimes(1);expect(h.result.current.pending).toEqual([]);});
it("blocks changed wallet and changed protocol snapshot before any send",async()=>{const h=setup();let plan:AdminCampaignApprovalPlan|undefined;await act(async()=>{plan=await h.result.current.preview(mockFixture.campaign);});h.address.mockResolvedValue(mockFixture.targetAddress);await act(async()=>{await h.result.current.approve(plan);});expect(h.send).not.toHaveBeenCalled();expect(h.result.current.operation?.error).toMatch(/wallet account changed/);h.address.mockResolvedValue(mockFixture.address);await act(async()=>{plan=await h.result.current.preview(mockFixture.campaign);});jest.mocked(readDiscoveryProtocol).mockResolvedValue(ccc.Cell.from({...mockFixture.protocolCell,outPoint:{txHash:mockHash("f"),index:0}}));await act(async()=>{await h.result.current.approve(plan);});expect(h.send).not.toHaveBeenCalled();expect(h.result.current.operation?.error).toMatch(/changed after review/);});
it("persists a public hash before an ambiguous network error and prevents repeat sends after remount; rejected check releases it",async()=>{const h=setup();h.noCache.mockRejectedValue(Error("RPC timed out"));let plan:AdminCampaignApprovalPlan|undefined;await act(async()=>{plan=await h.result.current.preview(mockFixture.campaign);await h.result.current.approve(plan);});expect(localStorage.getItem("ckboost-revamp:admin-campaign-approvals:v1")).toContain(h.tx.hash());expect(h.result.current.pending).toHaveLength(1);h.unmount();const resumed=setup();await waitFor(()=>expect(resumed.result.current.pending).toHaveLength(1));await act(async()=>{await resumed.result.current.preview(mockFixture.campaign);});expect(resumed.send).not.toHaveBeenCalled();expect(resumed.result.current.operation?.error).toMatch(/awaiting confirmation/);resumed.client.getTransaction=jest.fn().mockResolvedValue({status:"rejected"});await act(async()=>{await resumed.result.current.check(resumed.result.current.pending[0]);});expect(resumed.result.current.pending).toEqual([]);expect(resumed.send).not.toHaveBeenCalled();});
it("retains the pre-broadcast public receipt even if the page leaves while a send resolves ambiguously",async()=>{const h=setup();let reject!:(e:Error)=>void;h.noCache.mockImplementation(()=>new Promise<ccc.Hex>((_,no)=>{reject=no;}));let plan:AdminCampaignApprovalPlan|undefined;await act(async()=>{plan=await h.result.current.preview(mockFixture.campaign);});let pending!:Promise<void>;act(()=>{pending=h.result.current.approve(plan);});await waitFor(()=>expect(h.noCache).toHaveBeenCalledTimes(1));h.setCurrent(false);h.unmount();reject(Error("Late network timeout"));await act(async()=>{await pending;});expect(localStorage.getItem("ckboost-revamp:admin-campaign-approvals:v1")).toContain(h.tx.hash());});
it("does not confirm or clear a receipt for a wrong committed transaction body",async()=>{const h=setup();h.client.getTransaction=jest.fn().mockResolvedValue({status:"committed",transaction:ccc.Transaction.from({})});let plan:AdminCampaignApprovalPlan|undefined;await act(async()=>{plan=await h.result.current.preview(mockFixture.campaign);await h.result.current.approve(plan);});expect(h.result.current.operation?.error).toMatch(/body/);expect(h.result.current.pending).toHaveLength(1);expect(h.reload).not.toHaveBeenCalled();});
it("fails closed outside isolated Testnet QA before even starting the approval read",async()=>{mockRuntime=null;const h=setup();await act(async()=>{await h.result.current.preview(mockFixture.campaign);});expect(h.result.current.writeUnavailableReason).toMatch(/read-only/);expect(readDiscoveryProtocol).not.toHaveBeenCalled();expect(h.send).not.toHaveBeenCalled();});

it("blocks a stale approve button after another administrator rejected the same live version",async()=>{
 const h=setup(), {campaignCell, campaignId, scope}=mockFixture;
 jest.mocked(readCampaignReviewRegistry).mockResolvedValueOnce({outPoint:mockFixture.protocolCell.outPoint,rejections:[{
   campaignId, typeHash:campaignCell.cellOutput.type!.hash(), dataHash:ccc.hashCkb(campaignCell.outputData),
   outPoint:{txHash:campaignCell.outPoint.txHash,index:"0x0"}, adminLockHash:scope.lockHash, reason:"Missing proof",
 }]});
 await act(async()=>{await h.result.current.preview(mockFixture.campaign);});
 expect(h.result.current.operation?.error).toMatch(/was rejected/);
 expect(h.result.current.plan).toBeNull();
 expect(h.send).not.toHaveBeenCalled();
});
it("blocks a pending rejection recorded after the approval preview without treating it as a final review",async()=>{
 const h=setup();
 const entry={outPoint:ccc.OutPoint.from({txHash:mockHash("f"),index:0}),rejections:[]};
 const pending={target:rejectionTarget(rejectionDecision(mockFixture.campaign,mockFixture.scope.lockHash,"")),transactionHash:mockHash("c")};
 jest.mocked(readCampaignReviewRegistry).mockResolvedValueOnce(entry).mockResolvedValueOnce({...entry,pending});
 await act(async()=>{const plan=await h.result.current.preview(mockFixture.campaign);await h.result.current.approve(plan);});
 expect(h.result.current.operation?.error).toMatch(/rejection.*awaiting confirmation/);
 expect(h.send).not.toHaveBeenCalled();
 expect(h.noCache).not.toHaveBeenCalled();
});
it("does not broadcast when the reviewed registry is replaced during approval",async()=>{
 const h=setup();
 const entry={outPoint:ccc.OutPoint.from({txHash:mockHash("f"),index:0}),rejections:[]};
 jest.mocked(readCampaignReviewRegistry).mockResolvedValueOnce(entry).mockResolvedValueOnce(entry);
 h.client.getCellLive=jest.fn().mockResolvedValue(undefined);
 await act(async()=>{const plan=await h.result.current.preview(mockFixture.campaign);await h.result.current.approve(plan);});
 expect(h.result.current.operation?.error).toMatch(/decisions changed/);
 expect(h.send).not.toHaveBeenCalled();
 expect(h.noCache).not.toHaveBeenCalled();
});
it("blocks a different registry head even when the replacement has no rejections",async()=>{
 const h=setup();
 for(const char of ["f","e"]) jest.mocked(readCampaignReviewRegistry).mockResolvedValueOnce({
   outPoint:ccc.OutPoint.from({txHash:mockHash(char),index:0}),rejections:[]
 });
 await act(async()=>{const plan=await h.result.current.preview(mockFixture.campaign);await h.result.current.approve(plan);});
 expect(h.result.current.operation?.error).toMatch(/decisions changed/);
 expect(h.send).not.toHaveBeenCalled();
});
it("does not archive another approval when a node returns unknown",async()=>{
 const h=setup();
 h.noCache.mockRejectedValue(Error("RPC timeout"));
 await act(async()=>{const plan=await h.result.current.preview(mockFixture.campaign);await h.result.current.approve(plan);});
 h.client.getTransaction=jest.fn().mockResolvedValue(undefined);
 await act(async()=>{await h.result.current.check(h.result.current.pending[0]);});
 expect(h.result.current.operation?.phase).toBe("waiting");
 expect(h.result.current.pending).toHaveLength(1);
 expect(h.noCache).toHaveBeenCalledTimes(1);
});
it("keeps an included approval checkable without a failure or another signature, then verifies at the target",async()=>{
 mockConfirmationTarget=6;
 const h=setup();
 h.client.getTipHeader=jest.fn().mockResolvedValue({number:14n});
 await act(async()=>{const plan=await h.result.current.preview(mockFixture.campaign);await h.result.current.approve(plan);});
 expect(h.result.current.operation).toMatchObject({phase:"waiting",detail:"5 of 6 confirmations.",transactionHash:h.tx.hash()});
 expect(h.result.current.operation?.error).toBeUndefined();
 expect(h.result.current.busy).toBe(false);
 expect(h.result.current.pending).toHaveLength(1);
 expect(h.reload).not.toHaveBeenCalled();
 jest.mocked(h.client.getTipHeader).mockResolvedValue({number:15n}as Awaited<ReturnType<ccc.Client["getTipHeader"]>>);
 await act(async()=>{await h.result.current.check(h.result.current.pending[0]);});
 expect(h.result.current.operation?.phase).toBe("confirmed");
 expect(h.result.current.pending).toEqual([]);
 expect(h.send).toHaveBeenCalledTimes(1);
 expect(h.noCache).toHaveBeenCalledTimes(1);
});

it.each(["pending","proposed","unknown",undefined])("keeps a %s response neutral and checks only the saved transaction",async status=>{
 const h=setup();
 h.client.getTransaction=jest.fn().mockResolvedValue(status ? {status,transaction:h.tx} : undefined);
 await act(async()=>{const plan=await h.result.current.preview(mockFixture.campaign);await h.result.current.approve(plan);});
 const [receipt]=h.result.current.pending;
 expect(receipt.transactionHash).toBe(h.tx.hash());
 await act(async()=>{await h.result.current.check(receipt);});
 expect(h.result.current.operation).toMatchObject({phase:"waiting",transactionHash:h.tx.hash()});
 expect(h.result.current.operation?.error).toBeUndefined();
 expect(h.result.current.busy).toBe(false);
 expect(h.result.current.pending).toEqual([receipt]);
 expect(h.reload).not.toHaveBeenCalled();
 await act(async()=>{await h.result.current.preview(mockFixture.campaign);});
 expect(h.result.current.plan).toBeNull();
 expect(h.noCache).toHaveBeenCalledTimes(1);
});

const receiptKey="ckboost-revamp:admin-campaign-approvals:v1";
function seedApproval(actorLockHash=mockFixture.scope.lockHash){
 const receipt={schema:"ckboost-admin-campaign-approval/v1",network:"testnet",protocolHash:mockFixture.scope.protocolHash,
  campaignId:mockFixture.campaignId,actorLockHash,transactionHash:mockTransaction().hash()};
 localStorage.setItem(receiptKey,JSON.stringify([receipt]));
 return receipt;
}
function approvedData(h:ReturnType<typeof setup>){
 const scope={...mockFixture.scope,protocol:mockFixture.approved,protocolCell:ccc.Cell.from({
  ...mockFixture.protocolCell,outPoint:{txHash:h.tx.hash(),index:0},outputData:h.tx.outputsData[0],
 })};
 return {...h.data,session:"approved-cell",scope,campaigns:{
  ...h.data.campaigns,data:adminCampaignRows(scope,[mockFixture.campaign],mockFixture.now),
 }};
}
function mockCommittedApproval(h:ReturnType<typeof setup>){
 const response={status:"committed",transaction:h.tx,blockNumber:10n} as ccc.ClientTransactionResponse;
 jest.mocked(h.client.getTransaction).mockImplementation(async hash=>mockFixture.parents.get(ccc.hexFrom(hash))??response);
 jest.mocked(readDiscoveryProtocol).mockResolvedValue(approvedData(h).scope.protocolCell);
}
it.each(["acknowledgement","confirmation"])("reconciles once when the protocol cell changes during %s",async stage=>{
 const h=setup();
 let finish!:()=>void;
 if(stage==="acknowledgement")h.noCache.mockImplementation(()=>new Promise(resolve=>{finish=()=>resolve(h.tx.hash());}));
 else jest.mocked(h.client.waitTransaction).mockImplementation(()=>new Promise(resolve=>{
  finish=()=>resolve({} as Awaited<ReturnType<ccc.Client["waitTransaction"]>>);
 }));
 await act(async()=>{await h.result.current.preview(mockFixture.campaign);});
 let sending!:Promise<void>;
 act(()=>{sending=h.result.current.approve();});
 await waitFor(()=>expect(finish).toBeDefined());
 mockCommittedApproval(h);
 h.setCurrent(false);
 h.replaceData({...approvedData(h),isCurrent:()=>true});
 expect(h.result.current.pending).toHaveLength(1);
 expect(h.result.current.busy).toBe(true);
 expect(h.client.getTransaction).not.toHaveBeenCalled();
 await act(async()=>{finish();await sending;});
 await waitFor(()=>expect(h.result.current.operation?.phase).toBe("confirmed"));
 expect(h.noCache).toHaveBeenCalledTimes(1);
 expect(h.send).toHaveBeenCalledTimes(1);
 expect(h.client.waitTransaction).toHaveBeenCalledTimes(stage==="acknowledgement"?0:1);
 expect(h.reload).toHaveBeenCalledTimes(1);
 expect(h.result.current.pending).toEqual([]);
 expect(localStorage.getItem(receiptKey)).toBe("[]");
});

function finalizedLedger(txHash:string) {
 const scope = mockFixture.scope;
 return {scopeKey:[scope.network,scope.protocolHash,scope.lockHash].join(":"),
  pendingTransactions:[{txHash,status:"finalized",confirmations:6}]};
}

it("rechecks the original receipt when the ledger reaches six blocks after the page wait expires",async()=>{
 mockConfirmationTarget=6;
 const h=setup();
 h.client.waitTransaction=jest.fn().mockRejectedValue(Error("timed out"));
 h.client.getTipHeader=jest.fn().mockResolvedValueOnce({number:14n}).mockResolvedValue({number:15n});
 await act(async()=>{const plan=await h.result.current.preview(mockFixture.campaign);await h.result.current.approve(plan);});
 const [receipt]=h.result.current.pending;
 expect(h.client.waitTransaction).toHaveBeenCalledWith(receipt.transactionHash,5,60_000,2_000);
 expect(h.result.current.operation).toMatchObject({phase:"waiting",detail:"5 of 6 confirmations."});
 mockLedger=finalizedLedger(receipt.transactionHash);
 h.replaceData(h.data);
 await waitFor(()=>expect(h.result.current.operation?.phase).toBe("confirmed"));
 expect(h.reload).toHaveBeenCalledTimes(1);
 expect(h.result.current.pending).toEqual([]);
 expect(h.send).toHaveBeenCalledTimes(1);
 expect(h.noCache).toHaveBeenCalledTimes(1);
});

it("rechecks once after an early restore and keeps the receipt when the live protocol does not prove approval",async()=>{
 mockConfirmationTarget=6;
 const receipt=seedApproval(), h=setup();
 mockCommittedApproval(h);
 h.client.getTipHeader=jest.fn().mockResolvedValueOnce({number:14n}).mockResolvedValue({number:15n});
 h.replaceData(approvedData(h));
 await waitFor(()=>expect(h.result.current.operation?.phase).toBe("waiting"));
 jest.mocked(readDiscoveryProtocol).mockResolvedValue(mockFixture.protocolCell);
 mockLedger=finalizedLedger(receipt.transactionHash);
 h.replaceData(approvedData(h));
 await waitFor(()=>expect(h.result.current.operation?.phase).toBe("error"));
 h.replaceData(approvedData(h));
 expect(jest.mocked(h.client.getTransaction).mock.calls.filter(([hash])=>hash===receipt.transactionHash)).toHaveLength(2);
 expect(h.result.current.pending).toEqual([receipt]);
 expect(h.reload).not.toHaveBeenCalled();
 expect(h.send).not.toHaveBeenCalled();
});

it.each(["other scope","other hash","other actor","too early","not finalized"])("ignores an unrelated ledger update for an unlisted campaign: %s",async reason=>{
 mockConfirmationTarget=6;
 const receipt=seedApproval(reason==="other actor"?mockFixture.targetLock.hash():mockFixture.scope.lockHash);
 mockLedger=finalizedLedger(receipt.transactionHash);
 const [entry]=mockLedger.pendingTransactions;
 if(reason==="other scope")mockLedger.scopeKey="mainnet:"+mockLedger.scopeKey;
 if(reason==="other hash")entry.txHash=mockHash("f");
 if(reason==="too early")entry.confirmations=5;
 if(reason==="not finalized")entry.status="confirming";
 const h=setup();
 await act(async()=>{});
 expect(h.client.getTransaction).not.toHaveBeenCalled();
 expect(h.send).not.toHaveBeenCalled();
 expect(h.result.current.pending).toEqual([receipt]);
});

it("waits for all six confirmations on restore and leaves an early receipt manually checkable",async()=>{
 mockConfirmationTarget=6;
 const receipt=seedApproval(),h=setup();
 mockCommittedApproval(h);
 h.client.getTipHeader=jest.fn().mockResolvedValueOnce({number:14n}).mockResolvedValue({number:15n});
 h.replaceData(approvedData(h));
 await waitFor(()=>expect(h.result.current.operation).toMatchObject({phase:"waiting",detail:"5 of 6 confirmations."}));
 h.replaceData(approvedData(h));
 expect(h.client.getTransaction).toHaveBeenCalledTimes(1);
 expect(h.result.current.pending).toEqual([receipt]);
 expect(h.result.current.busy).toBe(false);
 await act(async()=>{await h.result.current.check(h.result.current.pending[0]);});
 expect(h.result.current.operation?.phase).toBe("confirmed");
 expect(h.result.current.pending).toEqual([]);
 expect(h.send).not.toHaveBeenCalled();
 expect(h.client.waitTransaction).not.toHaveBeenCalled();
});

it.each(["rejection","timeout","wrong body","missing parent","stale membership"])("retains a saved receipt after %s without polling or signing",async failure=>{
 const receipt=seedApproval(),h=setup();
 mockCommittedApproval(h);
 if(failure==="rejection")h.client.getTransaction=jest.fn().mockResolvedValue({status:"rejected"});
 if(failure==="timeout")h.client.getTransaction=jest.fn().mockRejectedValue(Error("RPC timeout"));
 if(failure==="wrong body")h.client.getTransaction=jest.fn().mockResolvedValue({status:"committed",transaction:ccc.Transaction.from({})});
 if(failure==="missing parent")mockFixture.parents.clear();
 if(failure==="stale membership")jest.mocked(readDiscoveryProtocol).mockResolvedValue(mockFixture.protocolCell);
 h.replaceData(approvedData(h));
 await waitFor(()=>expect(h.result.current.operation?.phase).toBe("error"));
 h.replaceData(approvedData(h));
 h.replaceData({...approvedData(h),session:"refresh"});
 expect(jest.mocked(h.client.getTransaction).mock.calls.filter(([hash])=>hash===receipt.transactionHash)).toHaveLength(1);
 expect(h.result.current.pending).toEqual([receipt]);
 expect(localStorage.getItem(receiptKey)).toContain(receipt.transactionHash);
 expect(h.result.current.busy).toBe(false);
 expect(h.reload).not.toHaveBeenCalled();
 expect(h.send).not.toHaveBeenCalled();
});

it.each(["different wallet","shared deployment","not approved","no access"])("does not restore automatically for %s",async reason=>{
 const receipt=seedApproval(reason==="different wallet"?mockFixture.targetLock.hash():mockFixture.scope.lockHash);
 if(reason==="shared deployment")mockRuntime=null;
 const h=setup();
 if(reason!=="not approved")h.replaceData({...approvedData(h),access:reason==="no access"?"denied":"allowed"});
 await act(async()=>{});
 expect(h.address).not.toHaveBeenCalled();
 expect(h.client.getTransaction).not.toHaveBeenCalled();
 expect(h.send).not.toHaveBeenCalled();
 expect(h.result.current.pending).toEqual([receipt]);
 expect(h.result.current.plan).toBeNull();
});

it("discards a late restore response after a wallet switch without clearing or retrying the receipt",async()=>{
 const receipt=seedApproval(),h=setup();
 let finish!:(response:ccc.ClientTransactionResponse)=>void;
 h.client.getTransaction=jest.fn(()=>new Promise(resolve=>{finish=resolve;}));
 h.replaceData(approvedData(h));
 await waitFor(()=>expect(h.client.getTransaction).toHaveBeenCalledTimes(1));
 const next=approvedData(h),address=mockFixture.targetAddress;
 next.scope.protocol.protocol_config.admin_lock_hash_vec.push(address.script.hash());
 h.address.mockResolvedValue(address);
 h.replaceData({...next,session:"another-admin",scope:{...next.scope,lockHash:address.script.hash(),walletLock:address.script}});
 await act(async()=>{finish({status:"committed",transaction:h.tx,blockNumber:10n} as ccc.ClientTransactionResponse);});
 expect(h.client.getTransaction).toHaveBeenCalledTimes(1);
 expect(h.result.current.operation).toBeNull();
 expect(h.result.current.pending).toEqual([receipt]);
 expect(h.send).not.toHaveBeenCalled();
 expect(h.reload).not.toHaveBeenCalled();
});

it.each(["account","network","protocol","logout"] as const)("keeps the verified receipt across the query refresh but clears it for %s",async change=>{
 const h=setup();
 await act(async()=>{const plan=await h.result.current.preview(mockFixture.campaign);await h.result.current.approve(plan);});
 expect(h.reload).toHaveBeenCalledTimes(1);
 h.replaceData({...h.data,session:"refresh",scope:null,access:"checking"});
 expect(h.result.current.operation).toBeNull();
 const scope={...mockFixture.scope,protocol:mockFixture.approved,protocolCell:ccc.Cell.from({
   ...mockFixture.protocolCell,outPoint:{txHash:h.tx.hash(),index:0},outputData:h.tx.outputsData[0],
 })};
 const refreshed={...h.data,session:"updated-cell",scope,campaigns:{
   ...h.data.campaigns,data:adminCampaignRows(scope,[mockFixture.campaign],mockFixture.now),
 }};
 h.replaceData(refreshed);
 expect(h.result.current.operation).toMatchObject({phase:"confirmed",transactionHash:h.tx.hash(),campaignId:mockFixture.campaignId});
 expect(h.result.current.plan).toBeNull();
 expect(h.result.current.pending).toEqual([]);
 h.replaceData({...refreshed,session:change,access:change==="logout"?"disconnected":"allowed",
   scope:change==="logout"?null:{...scope,
    network:change==="network"?"mainnet":scope.network,
    protocolHash:change==="protocol"?mockHash("f"):scope.protocolHash,
    lockHash:change==="account"?mockFixture.targetAddress.script.hash():scope.lockHash,
   }});
 expect(h.result.current.operation).toBeNull();
 h.replaceData(refreshed);
 expect(h.result.current.operation).toBeNull();
 expect(h.send).toHaveBeenCalledTimes(1);
});

it.each(["wallet-b","logout"])("discards a late confirmation error after the session changes to %s",async nextSession=>{const receipt={schema:"ckboost-admin-campaign-approval/v1",network:"testnet",protocolHash:mockFixture.scope.protocolHash,campaignId:mockFixture.campaignId,actorLockHash:mockFixture.scope.lockHash,transactionHash:mockTransaction().hash()};localStorage.setItem("ckboost-revamp:admin-campaign-approvals:v1",JSON.stringify([receipt]));const h=setup();await waitFor(()=>expect(h.result.current.pending).toHaveLength(1));let reject!:(error:Error)=>void;h.client.getTransaction=jest.fn(()=>new Promise((_,no)=>{reject=no;}));let checking!:Promise<void>;act(()=>{checking=h.result.current.check(h.result.current.pending[0]);});await waitFor(()=>expect(h.client.getTransaction).toHaveBeenCalledTimes(1));h.setCurrent(false);h.replaceData({...h.data,session:nextSession,isCurrent:()=>true,...(nextSession==="logout"?{scope:null,signer:undefined}:{})}as unknown as ReturnType<typeof useAdminCampaigns>);expect(h.result.current.operation).toBeNull();await act(async()=>{reject(Error("Old account RPC timeout"));await checking;});expect(h.result.current.operation).toBeNull();expect(h.send).not.toHaveBeenCalled();expect(h.reload).not.toHaveBeenCalled();expect(localStorage.getItem("ckboost-revamp:admin-campaign-approvals:v1")).toContain(receipt.transactionHash);});

/** The actual connector exports CCC 1.12.4 here. Its real send implementation
 * awaits getFeeRate, calls this.sendTransactionNoCache, then updates its cache.
 * Only fee reads, the raw RPC and cache side effects are mocked: no network. */
function realCccSend(h:ReturnType<typeof setup>){
 // Resolve through connector's dependency graph, not the different hoisted
 // core version. Load that exact core's published CommonJS entry in Jest.
 const connector=createRequire(require.resolve("@ckb-ccc/connector-react")).resolve("@ckb-ccc/connector");
 const actual=jest.requireActual<typeof ccc>(createRequire(connector).resolve("@ckb-ccc/core"));
 const markTransactions=jest.fn(async()=>{});
 Object.defineProperty(h.client,"cache",{value:{markTransactions},configurable:true});
 h.send.mockImplementation(function(this:ccc.Client,value:ccc.TransactionLike){return actual.Client.prototype.sendTransaction.call(this,value);});
 return{actual,markTransactions};
}
it.each(["account","scope","client","session"]as const)("blocks the actual CCC raw send when %s changes during its deferred fee read",async change=>{
 const h=setup(),{actual,markTransactions}=realCccSend(h);let release!:()=>void,entered!:()=>void;
 const paused=new Promise<void>(resolve=>{release=resolve;}),feeEntered=new Promise<void>(resolve=>{entered=resolve;});
 const feeRead=jest.spyOn(actual.Transaction.prototype,"getFeeRate").mockImplementation(async()=>{entered();await paused;return 1000n;});
 let plan:AdminCampaignApprovalPlan|undefined;await act(async()=>{plan=await h.result.current.preview(mockFixture.campaign);});
 let sending!:Promise<void>;act(()=>{sending=h.result.current.approve(plan);});await act(async()=>{await feeEntered;});
 if(change==="account")h.address.mockResolvedValue(mockFixture.targetAddress);
 if(change==="scope")h.setCurrent(false);
 if(change==="client")Object.defineProperty(h.data.signer!,"client",{value:{...h.client},configurable:true});
 if(change==="session")h.replaceData({...h.data,session:"another-protocol-session"});
 await act(async()=>{release();await sending;});
 expect(feeRead).toHaveBeenCalledTimes(1);expect(h.send).toHaveBeenCalledTimes(1);expect(h.noCache).not.toHaveBeenCalled();expect(markTransactions).not.toHaveBeenCalled();expect(h.reload).not.toHaveBeenCalled();
 expect(localStorage.getItem("ckboost-revamp:admin-campaign-approvals:v1")).toBeNull();
 if(change==="session")expect(h.result.current.operation).toBeNull();
});
it("preserves real CCC fee validation/cache and durably records the exact signed transaction before its one raw send",async()=>{
 const h=setup(),{actual,markTransactions}=realCccSend(h),feeRead=jest.spyOn(actual.Transaction.prototype,"getFeeRate").mockResolvedValue(1000n),rawSend=h.noCache.getMockImplementation()!;
 h.noCache.mockImplementation(async value=>{const tx=ccc.Transaction.from(value);expect(localStorage.getItem("ckboost-revamp:admin-campaign-approvals:v1")).toContain(tx.hash());expect(ccc.hexFrom(tx.toBytes())).toBe(ccc.hexFrom(mockTransaction().toBytes()));return rawSend(value);});
 await act(async()=>{const plan=await h.result.current.preview(mockFixture.campaign);await h.result.current.approve(plan);});
 expect(feeRead).toHaveBeenCalledTimes(1);expect(h.noCache).toHaveBeenCalledTimes(1);expect(markTransactions).toHaveBeenCalledTimes(1);expect(h.result.current.operation?.phase).toBe("confirmed");
});
it("retains CCC excessive-fee rejection before raw send, persistence or cache effects",async()=>{
 const h=setup(),{actual,markTransactions}=realCccSend(h);jest.spyOn(actual.Transaction.prototype,"getFeeRate").mockResolvedValue(1n<<100n);
 await act(async()=>{const plan=await h.result.current.preview(mockFixture.campaign);await h.result.current.approve(plan);});
 expect(h.noCache).not.toHaveBeenCalled();expect(markTransactions).not.toHaveBeenCalled();expect(h.result.current.operation?.phase).toBe("error");expect(localStorage.getItem("ckboost-revamp:admin-campaign-approvals:v1")).toBeNull();
});
it("rejects witness mutation during the real CCC fee await even when the raw hash remains unchanged",async()=>{
 const h=setup(),{actual,markTransactions}=realCccSend(h);jest.spyOn(actual.Transaction.prototype,"getFeeRate").mockImplementation(async function(this:ccc.Transaction){const raw=this.hash();this.witnesses.push("0x1234");expect(this.hash()).toBe(raw);return 1000n;});
 await act(async()=>{const plan=await h.result.current.preview(mockFixture.campaign);await h.result.current.approve(plan);});
 expect(h.noCache).not.toHaveBeenCalled();expect(markTransactions).not.toHaveBeenCalled();expect(h.result.current.operation?.error).toMatch(/signed approval body changed/);expect(localStorage.getItem("ckboost-revamp:admin-campaign-approvals:v1")).toBeNull();
});
it.each(["throw","wrong-readback"]as const)("does not broadcast if the approval receipt storage %s",async failure=>{
 const h=setup();const set=Storage.prototype.setItem;
 jest.spyOn(Storage.prototype,"setItem").mockImplementation(function(this:Storage,key,value){if(key==="ckboost-revamp:admin-campaign-approvals:v1"){if(failure==="throw")throw Error("Receipt storage unavailable");return;}return set.call(this,key,value);});
 await act(async()=>{const plan=await h.result.current.preview(mockFixture.campaign);await h.result.current.approve(plan);});
 expect(h.send).toHaveBeenCalledTimes(1);expect(h.noCache).not.toHaveBeenCalled();expect(h.reload).not.toHaveBeenCalled();expect(h.result.current.operation?.error).toMatch(/storage unavailable|durably verified/);
});
it("keeps the actual receipt when a node acknowledges a different hash and never retries the raw send",async()=>{
 const h=setup();h.noCache.mockResolvedValue(mockHash("a"));
 await act(async()=>{const plan=await h.result.current.preview(mockFixture.campaign);await h.result.current.approve(plan);});
 expect(h.noCache).toHaveBeenCalledTimes(1);expect(h.result.current.pending).toHaveLength(1);expect(h.result.current.pending[0].transactionHash).toBe(h.tx.hash());expect(h.result.current.operation?.error).toMatch(/acknowledgement/);expect(h.client.waitTransaction).not.toHaveBeenCalled();expect(h.reload).not.toHaveBeenCalled();
});

afterEach(()=>jest.restoreAllMocks());

it("cannot sign a cancelled, superseded or unreviewed plan", async () => {
 const h = setup();
 await act(async () => { await h.result.current.approve(); });
 await act(async () => { await h.result.current.preview(mockFixture.campaign); });
 const cancelled = h.result.current;
 act(() => cancelled.cancel());
 await act(async () => { await cancelled.approve(); });
 await act(async () => { await h.result.current.preview(mockFixture.campaign); });
 const superseded = h.result.current.plan!;
 await act(async () => { await h.result.current.preview(mockFixture.campaign); });
 await act(async () => { await h.result.current.approve(superseded); });
 expect(h.result.current.plan).not.toBe(superseded);
 expect(h.send).not.toHaveBeenCalled();
 expect(mockWritten).toBeUndefined();
});

it("consumes the preview before checking the chain and does not retry if the wallet fails", async () => {
 const h = setup();
 await act(async () => { await h.result.current.preview(mockFixture.campaign); });
 const reviewed = h.result.current;
 h.send.mockRejectedValue(Error("User cancelled"));
 await act(async () => { await Promise.all([reviewed.approve(), reviewed.approve()]); });
 expect(h.result.current.plan).toBeNull();
 expect(h.result.current.operation?.error).toMatch(/user cancelled/i);
 await act(async () => { await reviewed.approve(); });
 expect(h.send).toHaveBeenCalledTimes(1);
 expect(h.noCache).not.toHaveBeenCalled();
});

it.each(["session", "cell", "permission", "missing"] as const)("expires a preview on a %s change before confirmation", async change => {
 const h = setup();
 await act(async () => { await h.result.current.preview(mockFixture.campaign); });
 const reviewed = h.result.current;
 expect(reviewed.plan).toBeTruthy();
 const replacement = ccc.Cell.from({...mockFixture.campaignCell, outPoint:{txHash:mockHash("f"), index:0}});
 const rows = adminCampaignRows(mockFixture.scope, [{...mockFixture.campaign, cell:replacement}], mockFixture.now);
 h.replaceData({...h.data,
   session:change==="session"?"different":h.data.session,
   access:change==="permission"?"denied":"allowed",
   campaigns:{...h.data.campaigns,data:change==="missing"?[]:change==="cell"?rows:h.data.campaigns.data},
 });
 expect(h.result.current.plan).toBeNull();
 h.replaceData(h.data);
 await act(async () => { await reviewed.approve(); });
 expect(h.result.current.plan).toBeNull();
 expect(h.send).not.toHaveBeenCalled();
 expect(mockWritten).toBeUndefined();
});

it("blocks a changed campaign while the confirmed review is being rechecked", async () => {
 const h = setup();
 await act(async () => { await h.result.current.preview(mockFixture.campaign); });
 let resolve!: (value: ccc.Cell) => void;
 jest.mocked(readDiscoveryCampaignExact).mockImplementationOnce(() => new Promise<ccc.Cell>(done => {resolve=done;}));
 let sending!: Promise<void>;
 act(() => { sending = h.result.current.approve(); });
 await waitFor(() => expect(resolve).toBeDefined());
 expect(h.result.current.plan).toBeNull();
 expect(h.result.current.busy).toBe(true);
 h.replaceData({...h.data, campaigns:{...h.data.campaigns,data:[]}});
 await act(async () => { resolve(mockFixture.campaignCell); await sending; });
 expect(h.result.current.operation?.error).toMatch(/campaign or administrator changed/i);
 expect(mockWritten).toBeUndefined();
 expect(h.send).not.toHaveBeenCalled();
});
