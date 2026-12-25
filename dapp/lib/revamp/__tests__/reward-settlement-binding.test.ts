import {ccc} from "@ckb-ccc/connector-react";
import {ProtocolData} from "ssri-ckboost/types";
import {assertRewardSettlementBinding,getRewardSettlementBinding,readRewardSettlementBinding,verifyRewardSettlementAssetCode,verifyRewardSettlementCode} from "../reward-settlement-binding";
import {adminUsersFixture,userHash as h} from "./admin-users-fixtures";
let mockCatalogue:{schema:string;bindings:unknown[]}={schema:"ckboost-reward-settlement-bindings/v1",bindings:[]};
let mockRuntime:Record<string,unknown>|null=null;
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/config/reward-settlement.json",()=>({get schema(){return mockCatalogue.schema;},get bindings(){return mockCatalogue.bindings;}}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime}));
const TYPE_ID="0x00000000000000000000000000000000000000000000000000545950455f4944";
function fixture(){
 const f=adminUsersFixture(),profileHash=h("e"),registryCode=ccc.Script.from({codeHash:TYPE_ID,hashType:"type",args:h("8")}),registryType=ccc.Script.from({codeHash:registryCode.hash(),hashType:"type",args:ccc.hexFrom(ccc.bytesConcat(h("7"),f.scope.protocolHash))});
 const makeCode=(seed:ccc.Hex,index:number,tag:number)=>{
  const first=ccc.CellInput.from({previousOutput:{txHash:seed,index:1},since:0}),type=ccc.Script.from({codeHash:TYPE_ID,hashType:"type",args:ccc.hashTypeId(first,index)});
  const bytes=new Uint8Array(96).fill(tag);bytes.set([0x7f,0x45,0x4c,0x46]);
  const outputs=Array.from({length:index+1},()=>ccc.CellOutput.from({capacity:100000000000n,lock:f.lock}));outputs[index]=ccc.CellOutput.from({capacity:100000000000n,lock:f.lock,type});
  const data=Array.from({length:index+1},()=>"0x" as ccc.Hex);data[index]=ccc.hexFrom(bytes);
  const transaction=ccc.Transaction.from({inputs:[first],outputs,outputsData:data}),outPoint={txHash:transaction.hash(),index:ccc.numToHex(index)},cell=ccc.Cell.from({outPoint,cellOutput:outputs[index],outputData:data[index]});
  return{transaction,cell,pin:{outPoint,typeScript:{codeHash:type.codeHash,hashType:type.hashType,args:type.args},typeHash:type.hash(),dataHash:ccc.hashCkb(data[index]),byteLength:bytes.length,creationInput:ccc.hexFrom(first.toBytes())}};
 };
 const executable=makeCode(h("4"),0,1),assetCode=makeCode(h("5"),1,2),assetScript=ccc.Script.from({codeHash:assetCode.pin.typeHash,hashType:"type",args:"0x010203"});
 const seedPoint={txHash:h("6"),index:"0x2"},expectedTypeId=ccc.hashTypeId(ccc.CellInput.from({previousOutput:seedPoint,since:0}),0),ledger=ccc.Script.from({codeHash:executable.pin.typeHash,hashType:"type",args:ccc.hexFrom(ccc.bytesConcat(expectedTypeId,f.scope.protocolHash,registryType.hash()))});
 const binding={profileHash,network:"testnet",protocolHash:f.scope.protocolHash,registryTypeScript:{codeHash:registryType.codeHash,hashType:registryType.hashType,args:registryType.args},code:executable.pin,seed:{outPoint:seedPoint,cellInputSince:"0",stateOutputIndex:0,expectedTypeId},ledgerTypeScript:{codeHash:ledger.codeHash,hashType:ledger.hashType,args:ledger.args},assetCodes:[{assetScript:{codeHash:assetScript.codeHash,hashType:assetScript.hashType,args:assetScript.args},code:assetCode.pin}]};
 mockRuntime={profileHash,network:"testnet",protocol:{typeHash:f.scope.protocolHash,typeScript:f.protocolCell.cellOutput.type},adminRegistry:{schema:"ckboost-admin-registry-deployment/v1",network:"testnet",protocolTypeHash:f.scope.protocolHash,typeScript:registryType,codeTypeScript:registryCode}};
 mockCatalogue={schema:"ckboost-reward-settlement-bindings/v1",bindings:[binding]};
 const lives=[executable.cell,assetCode.cell],parents=[executable.transaction,assetCode.transaction];
 f.client.getCellLiveNoCache=jest.fn(async point=>lives.find(cell=>cell.outPoint.eq(point)));
 f.client.getTransactionNoCache=jest.fn(async hash=>{const transaction=parents.find(tx=>tx.hash()===hash);return transaction?{transaction,status:"committed",blockNumber:10n} as ccc.ClientTransactionResponse:undefined;});
 f.client.getCellLive=jest.fn(()=>{throw Error("Cached cell read must not be used");});f.client.getTransaction=jest.fn(()=>{throw Error("Cached parent read must not be used");});f.client.findCellsPaged=jest.fn(()=>{throw Error("Indexer fallback must not be used");});
 return{...f,binding,executable,assetCode,assetScript,ledger,registryType};
}
beforeEach(()=>{mockCatalogue={schema:"ckboost-reward-settlement-bindings/v1",bindings:[]};mockRuntime=null;});
afterEach(()=>jest.restoreAllMocks());

function assetUpdateFixture(fault=""){
 const f=fixture(),original=f.assetCode,genesis=original.cell.outPoint;
 const data=ccc.hexFrom(new Uint8Array(100).fill(3));
 const update=ccc.Transaction.from({
  inputs:[{previousOutput:fault==="unrelated"?f.executable.cell.outPoint:genesis}],
  outputs:[original.cell.cellOutput],outputsData:[data],
 });
 const outPoint={txHash:update.hash(),index:"0x0"};
 Object.assign(original.pin,{genesisOutPoint:original.pin.outPoint,outPoint,byteLength:100,dataHash:ccc.hashCkb(data)});
 const live=ccc.Cell.from({outPoint,cellOutput:update.outputs[0],outputData:data});
 f.client.getCellLiveNoCache=jest.fn(async()=>live);
 f.client.getTransactionNoCache=jest.fn(async hash=>{
  if(hash===outPoint.txHash)return {transaction:update,status:"committed",blockHash:h("a"),blockNumber:20n} as ccc.ClientTransactionResponse;
  if(hash!==genesis.txHash||fault==="missing")return undefined;
  const transaction=fault==="wrong-body"?f.executable.transaction:original.transaction;
  return {transaction,status:"committed",blockHash:h("b"),blockNumber:10n} as ccc.ClientTransactionResponse;
 });
 f.client.getHeaderByNumberNoCache=jest.fn(async n=>({hash:ccc.numFrom(n)===20n?h("a"):fault==="orphan"?h("c"):h("b")} as ccc.ClientBlockHeader));
 f.client.getTipHeader=jest.fn(async()=>({number:fault==="shallow"?24n:25n} as ccc.ClientBlockHeader));
 return {...f,live,genesis};
}
it("proves an exact asset update from its pinned genesis even when the output index changes",async()=>{
 const f=assetUpdateFixture(),binding=assertRewardSettlementBinding(f.scope);
 expect(Object.isFrozen(binding.assetCodes![0].code.genesisOutPoint)).toBe(true);
 const verified=await verifyRewardSettlementAssetCode(f.scope,binding,f.assetScript);
 expect(verified.outPoint.eq(f.live.outPoint)).toBe(true);
 expect(verified.outputData).toBe(f.live.outputData);
 expect(f.client.getTransactionNoCache).toHaveBeenCalledWith(f.genesis.txHash);
});
it.each(["unrelated","missing","wrong-body","orphan","shallow"])("rejects %s evidence for a pinned asset code update",async fault=>{
 const f=assetUpdateFixture(fault);
 await expect(verifyRewardSettlementAssetCode(f.scope,assertRewardSettlementBinding(f.scope),f.assetScript)).rejects.toThrow(/asset/i);
});
it("keeps the Ledger genesis-only and binds the entire asset lineage to the local catalogue",async()=>{
 const f=assetUpdateFixture(),binding=assertRewardSettlementBinding(f.scope);
 const forged={...binding,assetCodes:[{assetScript:f.assetScript,code:{...binding.assetCodes![0].code,genesisOutPoint:f.executable.cell.outPoint}}]};
 await expect(verifyRewardSettlementAssetCode(f.scope,forged,f.assetScript)).rejects.toThrow(/binding changed/);
 Object.assign(f.binding.code,{genesisOutPoint:f.assetCode.pin.outPoint});
 expect(()=>assertRewardSettlementBinding(f.scope)).toThrow(/separate asset/);
 expect(f.client.getCellLiveNoCache).not.toHaveBeenCalled();
});

it("declares the checked-in empty catalogue unavailable without wallet/network work or a historical fallback",()=>{
 const f=fixture();mockCatalogue.bindings=[];mockRuntime=null;
 expect(getRewardSettlementBinding(f.scope)).toBeNull();expect(readRewardSettlementBinding(f.scope)).toMatchObject({available:false,binding:null,unavailableReason:expect.stringMatching(/No reviewed.*no shared or historical/i)});
 expect(()=>assertRewardSettlementBinding(f.scope)).toThrow(/Settlement is unavailable/);expect(f.client.getCellLiveNoCache).not.toHaveBeenCalled();expect(f.client.findCellsPaged).not.toHaveBeenCalled();
});
it("normalizes the one exact QA binding, keeping the code creation input distinct from the reserved state seed",()=>{
 const f=fixture(),binding=assertRewardSettlementBinding(f.scope);
 expect(binding.profileHash).toBe(f.binding.profileHash);expect(binding.code.typeScript.hash()).toBe(binding.code.typeHash);expect(binding.seed.expectedTypeId).not.toBe(binding.code.typeScript.args);expect(binding.ledgerTypeScript.eq(f.ledger)).toBe(true);expect(binding.code.outPoint.index).toBe(0n);expect(binding.seed.outPoint.index).toBe(2n);expect(binding.assetCodes?.[0].code.outPoint.index).toBe(1n);expect(Object.isFrozen(binding)).toBe(true);expect(Object.isFrozen(binding.code.typeScript)).toBe(true);expect(readRewardSettlementBinding(f.scope).available).toBe(true);expect(f.client.getCellLiveNoCache).not.toHaveBeenCalled();
});
it.each(["mainnet","missing-runtime","wrong-profile","wrong-protocol","wrong-full-protocol","wrong-registry"])("never selects a binding through %s fallback",change=>{
 const f=fixture();
 if(change==="mainnet")f.scope.network="mainnet";
 if(change==="missing-runtime")mockRuntime=null;
 if(change==="wrong-profile")mockRuntime!.profileHash=h("d");
 if(change==="wrong-protocol")f.scope.protocolHash=h("d");
 if(change==="wrong-full-protocol")f.scope.protocolCell=ccc.Cell.from({...f.protocolCell,cellOutput:{...f.protocolCell.cellOutput,type:{...f.protocolCell.cellOutput.type!,args:h("d")}}});
 if(change==="wrong-registry")f.binding.registryTypeScript.args=ccc.hexFrom(ccc.bytesConcat(h("d"),f.scope.protocolHash));
 if(change==="wrong-profile")expect(getRewardSettlementBinding(f.scope)).toBeNull();else expect(()=>getRewardSettlementBinding(f.scope)).toThrow();
 expect(f.client.getCellLiveNoCache).not.toHaveBeenCalled();expect(f.client.findCellsPaged).not.toHaveBeenCalled();
});
it("rejects tampered catalogue, duplicated profile bindings and a protocol object that differs from the captured cell",()=>{
 const f=fixture();mockCatalogue.schema="wrong";expect(()=>getRewardSettlementBinding(f.scope)).toThrow(/catalogue/);
 mockCatalogue.schema="ckboost-reward-settlement-bindings/v1";mockCatalogue.bindings.push({...f.binding});expect(()=>getRewardSettlementBinding(f.scope)).toThrow(/Multiple/);
 mockCatalogue.bindings=[f.binding];f.scope.protocol=ProtocolData.decode(f.protocolCell.outputData);f.scope.protocol.last_updated=2n;expect(()=>getRewardSettlementBinding(f.scope)).toThrow(/canonical QA protocol/);
});
it("checks TypeID creation proof, full code identity, seed bytes and every component of the 96-byte state Script",()=>{
 const mutations=[
  (f:ReturnType<typeof fixture>)=>{f.binding.code.typeHash=h("d");},
  (f:ReturnType<typeof fixture>)=>{f.binding.code.typeScript.codeHash=h("d");},
  (f:ReturnType<typeof fixture>)=>{f.binding.code.typeScript.hashType="data";},
  (f:ReturnType<typeof fixture>)=>{f.binding.code.creationInput=ccc.hexFrom(ccc.CellInput.from({previousOutput:{txHash:h("d"),index:0}}).toBytes());},
  (f:ReturnType<typeof fixture>)=>{f.binding.seed.expectedTypeId=h("d");},
  (f:ReturnType<typeof fixture>)=>{f.binding.seed.cellInputSince="1";},
  (f:ReturnType<typeof fixture>)=>{f.binding.seed.stateOutputIndex=1;},
  (f:ReturnType<typeof fixture>)=>{f.binding.seed.outPoint={...f.binding.code.outPoint};},
  (f:ReturnType<typeof fixture>)=>{const spent=ccc.CellInput.fromBytes(f.binding.code.creationInput).previousOutput;f.binding.seed.outPoint={txHash:spent.txHash,index:ccc.numToHex(spent.index)};},
  (f:ReturnType<typeof fixture>)=>{f.binding.ledgerTypeScript.args=ccc.hexFrom(ccc.bytesConcat(f.binding.seed.expectedTypeId,f.scope.protocolHash,h("d")));},
  (f:ReturnType<typeof fixture>)=>{f.binding.ledgerTypeScript.codeHash=h("d");},
  (f:ReturnType<typeof fixture>)=>{f.binding.code.byteLength=0;},
  (f:ReturnType<typeof fixture>)=>{f.binding.code.outPoint.index="0x00";},
 ];
 for(const mutate of mutations){const f=fixture();mutate(f);expect(()=>getRewardSettlementBinding(f.scope)).toThrow();expect(f.client.getCellLiveNoCache).not.toHaveBeenCalled();}
});
it("proves actual uncached live code and its complete committed genesis body, without using indexer/cache APIs",async()=>{
 const f=fixture(),binding=assertRewardSettlementBinding(f.scope);
 const code=await verifyRewardSettlementCode(f.scope,binding);
 expect(code.outPoint.eq(f.executable.cell.outPoint)).toBe(true);expect(code.cellOutput.eq(f.executable.cell.cellOutput)).toBe(true);expect(code.outputData).toBe(f.executable.cell.outputData);
 expect(f.client.getCellLiveNoCache).toHaveBeenCalledWith(binding.code.outPoint,true,false);expect(f.client.getTransactionNoCache).toHaveBeenCalledWith(binding.code.outPoint.txHash);expect(f.client.getCellLive).not.toHaveBeenCalled();expect(f.client.getTransaction).not.toHaveBeenCalled();expect(f.client.findCellsPaged).not.toHaveBeenCalled();
 await verifyRewardSettlementCode(f.scope,binding);expect(f.client.getCellLiveNoCache).toHaveBeenCalledTimes(2);expect(f.client.getTransactionNoCache).toHaveBeenCalledTimes(2);
});
it.each(["spent","wrong-bytes","wrong-type","wrong-point","wrong-capacity","pending","wrong-body","wrong-genesis"])("refuses %s executable evidence",async change=>{
 const f=fixture(),binding=assertRewardSettlementBinding(f.scope);
 if(change==="spent")jest.mocked(f.client.getCellLiveNoCache).mockResolvedValue(undefined);
 if(change==="wrong-bytes")jest.mocked(f.client.getCellLiveNoCache).mockResolvedValue(ccc.Cell.from({...f.executable.cell,outputData:"0x0102"}));
 if(change==="wrong-type")jest.mocked(f.client.getCellLiveNoCache).mockResolvedValue(ccc.Cell.from({...f.executable.cell,cellOutput:{...f.executable.cell.cellOutput,type:{...f.executable.cell.cellOutput.type!,args:h("d")}}}));
 if(change==="wrong-point")jest.mocked(f.client.getCellLiveNoCache).mockResolvedValue(ccc.Cell.from({...f.executable.cell,outPoint:{txHash:h("d"),index:0}}));
 if(change==="wrong-capacity")jest.mocked(f.client.getCellLiveNoCache).mockResolvedValue(ccc.Cell.from({...f.executable.cell,cellOutput:{...f.executable.cell.cellOutput,capacity:f.executable.cell.cellOutput.capacity+1n}}));
 if(change==="pending")jest.mocked(f.client.getTransactionNoCache).mockResolvedValue({transaction:f.executable.transaction,status:"pending"} as ccc.ClientTransactionResponse);
 if(change==="wrong-body")jest.mocked(f.client.getTransactionNoCache).mockResolvedValue({transaction:f.assetCode.transaction,status:"committed",blockNumber:10n} as ccc.ClientTransactionResponse);
 if(change==="wrong-genesis"){
  const transaction=f.executable.transaction.clone();transaction.inputs[0].since=1n;
  f.binding.code.outPoint.txHash=transaction.hash();jest.mocked(f.client.getCellLiveNoCache).mockResolvedValue(ccc.Cell.from({...f.executable.cell,outPoint:f.binding.code.outPoint}));jest.mocked(f.client.getTransactionNoCache).mockResolvedValue({transaction,status:"committed",blockNumber:10n} as ccc.ClientTransactionResponse);
 }
 if(change==="wrong-genesis")await expect(verifyRewardSettlementCode(f.scope)).rejects.toThrow(/TypeID genesis/);else await expect(verifyRewardSettlementCode(f.scope,binding)).rejects.toThrow();
});
it("does not let a forged caller binding bypass the static code hash or unavailable capability",async()=>{
 const f=fixture(),binding=assertRewardSettlementBinding(f.scope),forged={...binding,code:{...binding.code,dataHash:h("d")}};
 await expect(verifyRewardSettlementCode(f.scope,forged)).rejects.toThrow(/binding changed/);expect(f.client.getCellLiveNoCache).not.toHaveBeenCalled();
 mockCatalogue.bindings=[];await expect(verifyRewardSettlementCode(f.scope,binding)).rejects.toThrow(/unavailable/);expect(f.client.getCellLiveNoCache).not.toHaveBeenCalled();
});
it("invalidates an in-flight code proof when the isolated profile, catalogue or read client changes",async()=>{
 for(const change of ["profile","catalogue","client"]){
  const f=fixture(),binding=assertRewardSettlementBinding(f.scope);let release!:(value:ccc.Cell)=>void;
  jest.mocked(f.client.getCellLiveNoCache).mockImplementation(()=>new Promise(resolve=>{release=resolve;}));const promise=verifyRewardSettlementCode(f.scope,binding);
  if(change==="profile")mockRuntime!.profileHash=h("d");
  if(change==="catalogue")f.binding.code.dataHash=h("d");
  if(change==="client")f.scope.client={...f.client} as ccc.Client;
  release(f.executable.cell);await expect(promise).rejects.toThrow(/unavailable|changed/);
 }
});
it("fails closed on cancelled, failed, unavailable and time-bounded NoCache reads without a retry",async()=>{
 const f=fixture(),binding=assertRewardSettlementBinding(f.scope),controller=new AbortController();controller.abort();await expect(verifyRewardSettlementCode(f.scope,binding,controller.signal)).rejects.toThrow(/cancelled/);expect(f.client.getCellLiveNoCache).not.toHaveBeenCalled();
 jest.mocked(f.client.getTransactionNoCache).mockRejectedValue(Error("public RPC unavailable"));await expect(verifyRewardSettlementCode(f.scope,binding)).rejects.toThrow(/public RPC unavailable/);expect(f.client.getTransactionNoCache).toHaveBeenCalledTimes(1);
 const missing=fixture();Object.defineProperty(missing.client,"getCellLiveNoCache",{value:undefined});await expect(verifyRewardSettlementCode(missing.scope)).rejects.toThrow(/APIs are unavailable/);
 const slow=fixture();jest.mocked(slow.client.getCellLiveNoCache).mockImplementation(()=>new Promise(()=>{}));jest.useFakeTimers();
 try{const promise=verifyRewardSettlementCode(slow.scope);const rejected=expect(promise).rejects.toThrow(/timed out/);await jest.advanceTimersByTimeAsync(12_000);await rejected;expect(slow.client.getCellLiveNoCache).toHaveBeenCalledTimes(1);}finally{jest.useRealTimers();}
});
it("requires additional UDT executables to match their reviewed complete asset script and actual creation output index",async()=>{
 const f=fixture(),binding=assertRewardSettlementBinding(f.scope);
 const cell=await verifyRewardSettlementAssetCode(f.scope,binding,f.assetScript);expect(cell.outPoint.index).toBe(1n);expect(cell.outPoint.eq(f.assetCode.cell.outPoint)).toBe(true);
 expect(f.client.getTransactionNoCache).toHaveBeenCalledWith(f.assetCode.transaction.hash());
 await expect(verifyRewardSettlementAssetCode(f.scope,binding,{...f.assetScript,args:"0xother"})).rejects.toThrow();
 await expect(verifyRewardSettlementAssetCode(f.scope,binding,{...f.assetScript,args:"0x99"})).rejects.toThrow(/No reviewed/);
 const wrong=fixture();wrong.binding.assetCodes[0].assetScript.codeHash=h("d");expect(()=>getRewardSettlementBinding(wrong.scope)).toThrow(/matching their pinned code/);
 const duplicate=fixture();duplicate.binding.assetCodes.push({...duplicate.binding.assetCodes[0]});expect(()=>getRewardSettlementBinding(duplicate.scope)).toThrow(/unique full type Scripts/);
});
