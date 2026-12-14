import {act,renderHook,waitFor} from "@testing-library/react";
import {createRequire} from "node:module";
import {ccc} from "@ckb-ccc/connector-react";
import {ProtocolData} from "ssri-ckboost/types";
import {useAdminCampaignsApproval} from "../use-admin-campaigns-approval";
import type {useAdminCampaigns} from "../use-admin-campaigns";
import {readDiscoveryProtocol,readDiscoveryCampaignExact} from "../discovery-cells";
import {adminCampaignApprovalFixture} from "./admin-campaigns-fixtures";
import type {AdminCampaignApprovalPlan} from "../admin-campaigns-approval";
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/providers/pending-transaction-provider",()=>({usePendingTransactions:()=>({confirmationTarget:mockConfirmationTarget})}));
jest.mock("../discovery-cells",()=>({readDiscoveryProtocol:jest.fn(),readDiscoveryCampaignExact:jest.fn()}));
let mockConfirmationTarget=1;
let mockFixture:ReturnType<typeof adminCampaignApprovalFixture>,mockWritten:ReturnType<typeof ProtocolData.decode>|undefined,mockRuntime:unknown;
const mockHash=(v:string)=>`0x${v.repeat(64)}` as ccc.Hex;
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime}));
jest.mock("@/lib/services/protocol-service",()=>({ProtocolService:class{signer:ccc.Signer;constructor(signer:ccc.Signer){this.signer=signer;}async getProtocolCell(){return mockFixture.protocolCell;}async updateProtocol(data:ReturnType<typeof ProtocolData.decode>){mockWritten=data;return this.signer.sendTransaction(mockTransaction());}}}));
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
 const reload=jest.fn(),data={scope:f.scope,signer,session:"test-session",isCurrent:()=>current,reload}as unknown as ReturnType<typeof useAdminCampaigns>;
 const hook=renderHook(({value})=>useAdminCampaignsApproval(value),{initialProps:{value:data}});return{...hook,data,address,send,noCache,client,tx,reload,replaceData:(value:ReturnType<typeof useAdminCampaigns>)=>hook.rerender({value}),setCurrent:(value:boolean)=>{current=value;}};
}
beforeEach(()=>{mockConfirmationTarget=1;localStorage.clear();jest.clearAllMocks();mockFixture=adminCampaignApprovalFixture();jest.spyOn(Date,"now").mockReturnValue(mockFixture.now);mockRuntime={network:"testnet",protocol:{typeHash:mockFixture.scope.protocolHash}};mockWritten=undefined;});
it("prepares without a wallet send; explicit approve signs once then verifies committed body and fresh membership before refreshing",async()=>{const h=setup();let plan:AdminCampaignApprovalPlan|undefined;await act(async()=>{plan=await h.result.current.preview(mockFixture.campaign);});expect(h.send).not.toHaveBeenCalled();await act(async()=>{await h.result.current.approve(plan);});expect(h.send).toHaveBeenCalledTimes(1);expect(mockWritten?.campaigns_approved).toEqual([mockFixture.campaignId]);expect(h.result.current.operation?.phase).toBe("confirmed");expect(h.reload).toHaveBeenCalledTimes(1);expect(h.result.current.pending).toEqual([]);});
it("blocks changed wallet and changed protocol snapshot before any send",async()=>{const h=setup();let plan:AdminCampaignApprovalPlan|undefined;await act(async()=>{plan=await h.result.current.preview(mockFixture.campaign);});h.address.mockResolvedValue(mockFixture.targetAddress);await act(async()=>{await h.result.current.approve(plan);});expect(h.send).not.toHaveBeenCalled();expect(h.result.current.operation?.error).toMatch(/wallet account changed/);h.address.mockResolvedValue(mockFixture.address);jest.mocked(readDiscoveryProtocol).mockResolvedValue(ccc.Cell.from({...mockFixture.protocolCell,outPoint:{txHash:mockHash("f"),index:0}}));await act(async()=>{await h.result.current.approve(plan);});expect(h.send).not.toHaveBeenCalled();expect(h.result.current.operation?.error).toMatch(/changed after review/);});
it("persists a public hash before an ambiguous network error and prevents repeat sends after remount; rejected check releases it",async()=>{const h=setup();h.noCache.mockRejectedValue(Error("RPC timed out"));let plan:AdminCampaignApprovalPlan|undefined;await act(async()=>{plan=await h.result.current.preview(mockFixture.campaign);await h.result.current.approve(plan);});expect(localStorage.getItem("ckboost-revamp:admin-campaign-approvals:v1")).toContain(h.tx.hash());expect(h.result.current.pending).toHaveLength(1);h.unmount();const resumed=setup();await waitFor(()=>expect(resumed.result.current.pending).toHaveLength(1));await act(async()=>{await resumed.result.current.preview(mockFixture.campaign);});expect(resumed.send).not.toHaveBeenCalled();expect(resumed.result.current.operation?.error).toMatch(/awaiting confirmation/);resumed.client.getTransaction=jest.fn().mockResolvedValue({status:"rejected"});await act(async()=>{await resumed.result.current.check(resumed.result.current.pending[0]);});expect(resumed.result.current.pending).toEqual([]);expect(resumed.send).not.toHaveBeenCalled();});
it("retains the pre-broadcast public receipt even if the page leaves while a send resolves ambiguously",async()=>{const h=setup();let reject!:(e:Error)=>void;h.noCache.mockImplementation(()=>new Promise<ccc.Hex>((_,no)=>{reject=no;}));let plan:AdminCampaignApprovalPlan|undefined;await act(async()=>{plan=await h.result.current.preview(mockFixture.campaign);});let pending!:Promise<void>;act(()=>{pending=h.result.current.approve(plan);});await waitFor(()=>expect(h.noCache).toHaveBeenCalledTimes(1));h.setCurrent(false);h.unmount();reject(Error("Late network timeout"));await act(async()=>{await pending;});expect(localStorage.getItem("ckboost-revamp:admin-campaign-approvals:v1")).toContain(h.tx.hash());});
it("does not confirm or clear a receipt for a wrong committed transaction body",async()=>{const h=setup();h.client.getTransaction=jest.fn().mockResolvedValue({status:"committed",transaction:ccc.Transaction.from({})});let plan:AdminCampaignApprovalPlan|undefined;await act(async()=>{plan=await h.result.current.preview(mockFixture.campaign);await h.result.current.approve(plan);});expect(h.result.current.operation?.error).toMatch(/body/);expect(h.result.current.pending).toHaveLength(1);expect(h.reload).not.toHaveBeenCalled();});
it("fails closed outside isolated Testnet QA before even starting the approval read",async()=>{mockRuntime=null;const h=setup();await act(async()=>{await h.result.current.preview(mockFixture.campaign);});expect(h.result.current.writeUnavailableReason).toMatch(/read-only/);expect(readDiscoveryProtocol).not.toHaveBeenCalled();expect(h.send).not.toHaveBeenCalled();});

it("keeps committed approvals pending until the configured confirmation target is verified",async()=>{mockConfirmationTarget=6;const h=setup();h.client.getTipHeader=jest.fn().mockResolvedValue({number:14n});let plan:AdminCampaignApprovalPlan|undefined;await act(async()=>{plan=await h.result.current.preview(mockFixture.campaign);await h.result.current.approve(plan);});expect(h.result.current.operation?.error).toMatch(/6 confirmations/);expect(h.result.current.pending).toHaveLength(1);expect(h.reload).not.toHaveBeenCalled();jest.mocked(h.client.getTipHeader).mockResolvedValue({number:15n}as Awaited<ReturnType<ccc.Client["getTipHeader"]>>);await act(async()=>{await h.result.current.check(h.result.current.pending[0]);});expect(h.result.current.operation?.phase).toBe("confirmed");expect(h.send).toHaveBeenCalledTimes(1);});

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
