import {ccc} from "@ckb-ccc/connector-react";
import {ProtocolData} from "ssri-ckboost/types";
import config from "@/config/qa/ckboost-testnet-admin-v4.json";
import official from "./fixtures/qa-udt-official-code.json";
import {QA_UDT_CODE_PIN,QA_UDT_TYPE_SCRIPT} from "../qa-udt-setup";
import {qaCompletionTokenDependency} from "../qa-completion-token";
let mockRuntime:any=null;
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core").ccc}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime}));
const key=(p:ccc.OutPointLike)=>ccc.hexFrom(ccc.OutPoint.from(p).toBytes());
function fixture(){
 const runtime=JSON.parse(JSON.stringify(config));mockRuntime=runtime;
 const parent=ccc.Transaction.fromBytes(official.transactionHex as ccc.Hex),block=BigInt(official.blockNumber),blockHash=`0x${"12".repeat(32)}`as ccc.Hex;
 const code=ccc.Cell.from({outPoint:QA_UDT_CODE_PIN.outPoint,cellOutput:parent.outputs[0],outputData:parent.outputsData[0]});
 const data=ProtocolData.decode(runtime.sources.protocolManifest.protocolDataHex);data.protocol_config.script_code_hashes.accepted_udt_type_scripts=[ccc.Script.from(QA_UDT_TYPE_SCRIPT)];
 const protocol=ccc.Cell.from({outPoint:{txHash:`0x${"34".repeat(32)}`,index:0},cellOutput:{capacity:2000n*100000000n,lock:runtime.sources.protocolManifest.protocolLockScript,type:runtime.protocol.typeScript},outputData:ccc.hexFrom(ProtocolData.encode(data))});
 const lives=new Map([[key(code.outPoint),code],[key(protocol.outPoint),protocol]]);
 const client={url:runtime.rpcUrl,addressPrefix:"ckt",getCellLiveNoCache:jest.fn(async(p:ccc.OutPointLike)=>lives.get(key(p))),getTransactionNoCache:jest.fn(async()=>({status:"committed",transaction:parent,blockNumber:block,blockHash})),getTipHeader:jest.fn(async()=>({number:block+10n})),getHeaderByNumberNoCache:jest.fn(async()=>({hash:blockHash})),sendTransaction:jest.fn()};
 return{runtime,protocol,code,lives,client,read:()=>qaCompletionTokenDependency(client as unknown as ccc.Client,protocol,ccc.Script.from(QA_UDT_TYPE_SCRIPT))};
}
afterEach(()=>{mockRuntime=null;});
test("returns only the exact pinned executable dependency for the accepted QA token",async()=>{const f=fixture();await expect(f.read()).resolves.toEqual({outPoint:QA_UDT_CODE_PIN.outPoint,depType:"code"});expect(f.client.sendTransaction).not.toHaveBeenCalled();});
test.each(["disabled","profile","protocol","asset"])("does not query chain or alter the shared token path for %s",async mode=>{const f=fixture();if(mode==="disabled")mockRuntime=null;if(mode==="profile")f.runtime.profileHash=`0x${"56".repeat(32)}`;if(mode==="protocol")f.protocol.cellOutput.type!.args="0x12";const script=ccc.Script.from({...QA_UDT_TYPE_SCRIPT,...mode==="asset"?{args:`0x${"78".repeat(32)}`}:{}});await expect(qaCompletionTokenDependency(f.client as unknown as ccc.Client,f.protocol,script)).resolves.toBeNull();expect(f.client.getCellLiveNoCache).not.toHaveBeenCalled();});
test("requires current acceptance of the full token script",async()=>{const f=fixture(),data=ProtocolData.decode(f.protocol.outputData);data.protocol_config.script_code_hashes.accepted_udt_type_scripts=[];f.protocol.outputData=ccc.hexFrom(ProtocolData.encode(data));await expect(f.read()).rejects.toThrow(/accepted asset/);expect(f.client.getCellLiveNoCache).not.toHaveBeenCalled();});
test("delisted exact QA assets retain their pinned withdrawal dependency",async()=>{const f=fixture(),data=ProtocolData.decode(f.protocol.outputData);data.protocol_config.script_code_hashes.accepted_udt_type_scripts=[];f.protocol.outputData=ccc.hexFrom(ProtocolData.encode(data));await expect(qaCompletionTokenDependency(f.client as unknown as ccc.Client,f.protocol,ccc.Script.from(QA_UDT_TYPE_SCRIPT),{requireAccepted:false})).resolves.toEqual({outPoint:QA_UDT_CODE_PIN.outPoint,depType:"code"});f.lives.delete(key(f.code.outPoint));await expect(qaCompletionTokenDependency(f.client as unknown as ccc.Client,f.protocol,ccc.Script.from(QA_UDT_TYPE_SCRIPT),{requireAccepted:false})).rejects.toThrow(/executable/);});
test("rejects another network or RPC before using code evidence",async()=>{const f=fixture();f.client.url="https://another.example/";await expect(f.read()).rejects.toThrow(/configured Testnet/);expect(f.client.getCellLiveNoCache).not.toHaveBeenCalled();});
test.each(["protocol-spent","protocol-changed","code-spent","code-changed","parent-changed","reorg","depth"])("fails closed for %s",async mode=>{const f=fixture();if(mode==="protocol-spent")f.lives.delete(key(f.protocol.outPoint));if(mode==="protocol-changed")f.lives.set(key(f.protocol.outPoint),ccc.Cell.from({...f.protocol,outputData:"0x00"}));if(mode==="code-spent")f.lives.delete(key(f.code.outPoint));if(mode==="code-changed")f.code.outputData="0x00";if(mode==="parent-changed")f.client.getTransactionNoCache.mockImplementation(async()=>({status:"committed",transaction:ccc.Transaction.from({}),blockNumber:BigInt(official.blockNumber),blockHash:`0x${"12".repeat(32)}`}));if(mode==="reorg")f.client.getHeaderByNumberNoCache.mockResolvedValue({hash:`0x${"56".repeat(32)}`});if(mode==="depth")f.client.getTipHeader.mockResolvedValue({number:BigInt(official.blockNumber)+4n});await expect(f.read()).rejects.toThrow();expect(f.client.sendTransaction).not.toHaveBeenCalled();});
