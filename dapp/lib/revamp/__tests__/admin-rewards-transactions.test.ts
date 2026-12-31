import {ccc} from "@ckb-ccc/connector-react";
import {ProtocolData} from "ssri-ckboost/types";
import {fetchProtocolCell} from "@/lib/ckb/protocol-cells";
import {assertIsolatedRewardsWrite,confirmAdminActivityBonus,saveAdminActivityBonus} from "../admin-rewards-transactions";
import {rewardsFixture} from "@/test/fixtures/admin-rewards";
import {userHash as h} from "./admin-users-fixtures";
let mockRuntime:{protocol:{typeHash:string}}|null=null;
let mockBeforeSend:(()=>void)|null=null;
const mockUpdate=jest.fn();
const mockProtocolServiceConstructor=jest.fn();
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime}));
jest.mock("@/lib/ckb/protocol-cells",()=>({fetchProtocolCell:jest.fn()}));
jest.mock("@/lib/services/protocol-service",()=>({ProtocolService:class{signer:ccc.Signer;constructor(signer:ccc.Signer){mockProtocolServiceConstructor();this.signer=signer;}async updateProtocol(data:unknown){mockBeforeSend?.();return mockUpdate(this.signer,data);}}}));
function setup(){const f=rewardsFixture();let current=f.protocolCell,captured:ccc.Transaction|undefined;
 const signer={client:f.client,getRecommendedAddressObj:jest.fn().mockResolvedValue(f.address),sendTransaction:jest.fn(async function(this:ccc.Signer,tx:ccc.TransactionLike){return this.client.sendTransaction(tx);})} as unknown as ccc.Signer;
 f.client.sendTransaction=jest.fn(async tx=>{captured=ccc.Transaction.from(tx);current=ccc.Cell.from({outPoint:{txHash:captured.hash(),index:0},cellOutput:captured.outputs[0],outputData:captured.outputsData[0]});return captured.hash();});
 f.client.waitTransaction=jest.fn(async()=>captured?{transaction:captured,status:"committed",blockNumber:10n} as ccc.ClientTransactionResponse:undefined);
 jest.mocked(fetchProtocolCell).mockImplementation(async()=>current);
 mockUpdate.mockImplementation(async(s:ccc.Signer,data:unknown)=>s.sendTransaction(ccc.Transaction.from({inputs:[{previousOutput:current.outPoint}],outputs:[current.cellOutput],outputsData:[ccc.hexFrom(ProtocolData.encode(data as Parameters<typeof ProtocolData.encode>[0]))]})));
 mockRuntime={protocol:{typeHash:f.scope.protocolHash}};mockBeforeSend=null;
 return {...f,signer,captured:()=>captured,current:()=>current,setCurrent:(cell:ccc.Cell)=>{current=cell;}};}
beforeEach(()=>jest.clearAllMocks());
describe("Activity bonus explicit isolated-QA transaction",()=>{
 it("fails closed outside isolated testnet before any wallet or protocol reads",async()=>{const f=setup();mockRuntime=null;await expect(saveAdminActivityBonus({scope:f.scope,signer:f.signer,days:"7",points:"2",isCurrent:async()=>{},onBroadcast:()=>{}})).rejects.toThrow(/explicitly isolated QA/);expect(fetchProtocolCell).not.toHaveBeenCalled();expect(f.signer.getRecommendedAddressObj).not.toHaveBeenCalled();mockRuntime={protocol:{typeHash:h("e")}};expect(()=>assertIsolatedRewardsWrite(f.scope)).toThrow();mockRuntime={protocol:{typeHash:f.scope.protocolHash}};expect(()=>assertIsolatedRewardsWrite({...f.scope,network:"mainnet"})).toThrow();});
 it.each([["0","0"],["7","2"]])("does not construct a service, sign, send or record an unchanged fresh %s-day/%s-Point configuration",async(days,points)=>{
  const f=setup(),data=ProtocolData.decode(f.protocolCell.outputData),onBroadcast=jest.fn();
  data.protocol_config.streak_bonus_interval=BigInt(days)*86400n;data.protocol_config.streak_bonus_amount=BigInt(points);
  f.setCurrent(ccc.Cell.from({...f.protocolCell,outPoint:{txHash:h("d"),index:0},outputData:ccc.hexFrom(ProtocolData.encode(data))}));
  await expect(saveAdminActivityBonus({scope:f.scope,signer:f.signer,days,points,isCurrent:async()=>{},onBroadcast})).rejects.toThrow("No changes to save.");
  expect(fetchProtocolCell).toHaveBeenCalledTimes(1);expect(f.signer.getRecommendedAddressObj).toHaveBeenCalledTimes(1);
  expect(mockProtocolServiceConstructor).not.toHaveBeenCalled();expect(mockUpdate).not.toHaveBeenCalled();expect(f.signer.sendTransaction).not.toHaveBeenCalled();expect(f.client.sendTransaction).not.toHaveBeenCalled();expect(onBroadcast).not.toHaveBeenCalled();expect(f.client.waitTransaction).not.toHaveBeenCalled();expect(f.captured()).toBeUndefined();
 });
 it("checks fresh Admin authority before treating a zero-pair request as a no-op",async()=>{
  const f=setup(),data=ProtocolData.decode(f.protocolCell.outputData),onBroadcast=jest.fn();data.protocol_config.admin_lock_hash_vec=[];
  f.setCurrent(ccc.Cell.from({...f.protocolCell,outputData:ccc.hexFrom(ProtocolData.encode(data))}));
  await expect(saveAdminActivityBonus({scope:f.scope,signer:f.signer,days:"0",points:"0",isCurrent:async()=>{},onBroadcast})).rejects.toThrow(/current platform administrator/);
  expect(mockProtocolServiceConstructor).not.toHaveBeenCalled();expect(mockUpdate).not.toHaveBeenCalled();expect(f.signer.sendTransaction).not.toHaveBeenCalled();expect(f.client.sendTransaction).not.toHaveBeenCalled();expect(onBroadcast).not.toHaveBeenCalled();
 });
 it("restores enabled bonuses to zero/zero using the fresh protocol without minting Points",async()=>{
  const f=setup(),enabled=ProtocolData.decode(f.protocolCell.outputData),onBroadcast=jest.fn();enabled.protocol_config.streak_bonus_interval=604800n;enabled.protocol_config.streak_bonus_amount=7n;
  const fresh=ccc.Cell.from({...f.protocolCell,outPoint:{txHash:h("d"),index:0},outputData:ccc.hexFrom(ProtocolData.encode(enabled))});f.setCurrent(fresh);
  // The displayed snapshot is still disabled. The save must compare against
  // the current enabled state, rather than incorrectly rejecting as a no-op.
  expect(f.scope.protocol.protocol_config.streak_bonus_interval).toBe(0n);
  const receipt=await saveAdminActivityBonus({scope:f.scope,signer:f.signer,days:"0",points:"0",isCurrent:async()=>{},onBroadcast});
  expect(receipt).toEqual({transactionHash:f.captured()!.hash(),seconds:"0",points:"0"});expect(mockProtocolServiceConstructor).toHaveBeenCalledTimes(1);expect(mockUpdate).toHaveBeenCalledTimes(1);expect(onBroadcast).toHaveBeenCalledTimes(1);
  const tx=f.captured()!,updated=ProtocolData.decode(tx.outputsData[0]);expect(tx.inputs[0].previousOutput.eq(fresh.outPoint)).toBe(true);expect(updated.protocol_config.streak_bonus_interval).toBe(0n);expect(updated.protocol_config.streak_bonus_amount).toBe(0n);
  expect({...updated,last_updated:enabled.last_updated,protocol_config:{...updated.protocol_config,streak_bonus_interval:enabled.protocol_config.streak_bonus_interval,streak_bonus_amount:enabled.protocol_config.streak_bonus_amount}}).toEqual(enabled);
  const pointsType=ccc.Script.from({codeHash:ccc.hexFrom(enabled.protocol_config.script_code_hashes.ckb_boost_points_udt_type_code_hash),hashType:"type",args:f.scope.protocolHash});expect(tx.outputs).toHaveLength(1);expect(tx.outputs[0].type?.eq(f.protocolCell.cellOutput.type!)).toBe(true);expect(tx.outputs.some(output=>output.type?.eq(pointsType))).toBe(false);
 });
 it("preserves all other protocol fields and records the exact public hash before broadcast, then requires confirmation/readback",async()=>{const f=setup(),events:string[]=[];const send=jest.mocked(f.client.sendTransaction).getMockImplementation()!;jest.mocked(f.client.sendTransaction).mockImplementation(async(...args)=>{events.push("send");return send(...args);});const result=await saveAdminActivityBonus({scope:f.scope,signer:f.signer,days:"7",points:"9007199254740993",isCurrent:async()=>{},onBroadcast:receipt=>{events.push("receipt");expect(receipt.transactionHash).toBe(f.captured()?.hash()??receipt.transactionHash);}});expect(events).toEqual(["receipt","send"]);expect(result.transactionHash).toBe(f.captured()!.hash());const updated=ProtocolData.decode(f.captured()!.outputsData[0]);expect(updated.protocol_config.streak_bonus_interval).toBe(604800n);expect(updated.protocol_config.streak_bonus_amount).toBe(9007199254740993n);expect(updated.campaigns_approved).toEqual(f.scope.protocol.campaigns_approved);expect(updated.protocol_config.script_code_hashes).toEqual(f.scope.protocol.protocol_config.script_code_hashes);});
 it("rejects the same Signer changing account and Admin revocation before broadcast",async()=>{const f=setup();mockBeforeSend=()=>jest.mocked(f.signer.getRecommendedAddressObj).mockResolvedValue(f.targetAddress);await expect(saveAdminActivityBonus({scope:f.scope,signer:f.signer,days:"7",points:"2",isCurrent:async()=>{},onBroadcast:()=>{}})).rejects.toThrow(/wallet changed/);expect(f.client.sendTransaction).not.toHaveBeenCalled();const revoked=setup();mockBeforeSend=()=>{const data=ProtocolData.decode(revoked.protocolCell.outputData);data.protocol_config.admin_lock_hash_vec=[];jest.mocked(fetchProtocolCell).mockResolvedValue(ccc.Cell.from({...revoked.protocolCell,outputData:ccc.hexFrom(ProtocolData.encode(data))}));};await expect(saveAdminActivityBonus({scope:revoked.scope,signer:revoked.signer,days:"7",points:"2",isCurrent:async()=>{},onBroadcast:()=>{}})).rejects.toThrow(/protocol changed/);expect(revoked.client.sendTransaction).not.toHaveBeenCalled();});
 it("keeps the exact receipt when broadcast acknowledgement is lost without inventing confirmation",async()=>{const f=setup(),receipt=jest.fn();jest.mocked(f.client.sendTransaction).mockRejectedValue(new Error("Acknowledgement lost"));await expect(saveAdminActivityBonus({scope:f.scope,signer:f.signer,days:"7",points:"2",isCurrent:async()=>{},onBroadcast:receipt})).rejects.toThrow(/Acknowledgement/);expect(receipt).toHaveBeenCalledWith(expect.objectContaining({transactionHash:expect.stringMatching(/^0x[0-9a-f]{64}$/),seconds:"604800",points:"2"}));expect(f.client.waitTransaction).not.toHaveBeenCalled();});
 it("never confirms an unrelated transaction, wrong body, pending result, or different requested settings",async()=>{const f=setup(),tx=ccc.Transaction.from({outputs:[f.protocolCell.cellOutput],outputsData:[f.protocolCell.outputData]});jest.mocked(f.client.waitTransaction).mockResolvedValue({transaction:tx,status:"committed",blockNumber:10n} as ccc.ClientTransactionResponse);await expect(confirmAdminActivityBonus(f.scope,f.signer,{transactionHash:h("e"),seconds:"0",points:"0"},async()=>{})).rejects.toThrow(/does not match/);await expect(confirmAdminActivityBonus(f.scope,f.signer,{transactionHash:tx.hash(),seconds:"604800",points:"2"},async()=>{})).rejects.toThrow(/does not contain/);jest.mocked(f.client.waitTransaction).mockResolvedValue(undefined);await expect(confirmAdminActivityBonus(f.scope,f.signer,{transactionHash:tx.hash(),seconds:"0",points:"0"},async()=>{})).rejects.toThrow(/not confirmed/);expect(f.client.sendTransaction).not.toHaveBeenCalled();});
});
