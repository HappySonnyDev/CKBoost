import {ccc} from "@ckb-ccc/connector-react";
import {cccA} from "@ckb-ccc/core/advanced";
import {logProtocolCheck} from "../admin-protocol-diagnostics";
import {createAdminTipProtocolFreshReader,readAdminTipProtocolFresh} from "../admin-tipping-protocol";
import {makeProfileReadScope} from "../profile-model";
import {runDiscoveryRequest} from "../discovery-loader";
import {adminUsersFixture,userHash as h} from "./admin-users-fixtures";

jest.mock("@ckb-ccc/connector-react",()=>({ccc:{...jest.requireActual("@ckb-ccc/core"),ClientPublicTestnet:jest.fn()}}));
jest.mock("@/lib/services/udt-registry",()=>({udtRegistry:{getTokenByScriptHash:()=>null}}));
jest.mock("../admin-protocol-diagnostics",()=>({logProtocolCheck:jest.fn()}));

const URLS=["https://testnet.ckbapp.dev/","https://testnet.ckb.dev/"];
function deferred<T>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(yes=>{resolve=yes;});return {promise,resolve};}
function copy(cell:ccc.Cell){return ccc.Cell.from({outPoint:ccc.OutPoint.fromBytes(cell.outPoint.toBytes()),cellOutput:ccc.CellOutput.fromBytes(cell.cellOutput.toBytes()),outputData:cell.outputData});}
function fixture(){
  const f=adminUsersFixture(),parent=ccc.Transaction.from({inputs:[{previousOutput:{txHash:h("e"),index:0}}],outputs:[f.protocolCell.cellOutput],outputsData:[f.protocolCell.outputData]});
  const cell=ccc.Cell.from({outPoint:{txHash:parent.hash(),index:0},cellOutput:ccc.CellOutput.fromBytes(parent.outputs[0].toBytes()),outputData:parent.outputsData[0]});
  const response={status:"committed",transaction:parent,blockNumber:123n} as Awaited<ReturnType<ccc.Client["getTransactionNoCache"]>>;
  const live=jest.fn().mockImplementation(async()=>copy(cell)),transaction=jest.fn().mockResolvedValue(response);
  Object.assign(f.client,{getCellLiveNoCache:live,getTransactionNoCache:transaction,getCellLive:jest.fn(()=>{throw Error("Cached live reads are forbidden");}),getTransaction:jest.fn(()=>{throw Error("Cached parents are forbidden");}),findCellsPaged:jest.fn(()=>{throw Error("No indexer or discovery reads");}),sendTransaction:jest.fn(()=>{throw Error("No broadcasts");})});
  const scope=makeProfileReadScope(f.client,cell,f.address,"testnet"),factory=jest.fn<ccc.Client,[string]>(()=>f.client),read=createAdminTipProtocolFreshReader(factory);
  return {...f,scope,cell,parent,response,live,transaction,factory,read};
}
describe("independent Tip write protocol freshness",()=>{
  beforeEach(()=>jest.mocked(logProtocolCheck).mockClear());
  it("proves exact current live bytes and the committed raw parent without indexer or cached reads",async()=>{
    const f=fixture(),result=await f.read(f.scope);
    expect(result.client).toBe(f.client);expect(result.cell.outPoint.eq(f.cell.outPoint)).toBe(true);expect(result.cell.cellOutput.toBytes()).toEqual(f.cell.cellOutput.toBytes());expect(result.cell.outputData).toBe(f.cell.outputData);expect(result.cell).not.toBe(f.cell);
    expect(f.factory).toHaveBeenCalledWith(URLS[0]);expect(f.live).toHaveBeenCalledWith(f.cell.outPoint,true,true);expect(f.transaction).toHaveBeenCalledWith(f.parent.hash());expect(f.client.findCellsPaged).not.toHaveBeenCalled();expect(f.client.getCellLive).not.toHaveBeenCalled();expect(f.client.getTransaction).not.toHaveBeenCalled();expect(f.client.sendTransaction).not.toHaveBeenCalled();
  });
  it("does not wait for the UI discovery pool's four occupied physical slots",async()=>{
    const f=fixture(),gate=deferred<number>(),started=jest.fn();const reads=Array.from({length:4},()=>runDiscoveryRequest(f.client,()=>{started();return gate.promise;}));
    await Promise.resolve();expect(started).toHaveBeenCalledTimes(4);
    try{await expect(f.read(f.scope)).resolves.toMatchObject({client:f.client});expect(f.live).toHaveBeenCalledTimes(1);expect(f.transaction).toHaveBeenCalledTimes(1);}finally{gate.resolve(1);await Promise.all(reads);}
  });
  it("retries the complete proof at the second fixed endpoint after a transport failure",async()=>{
    const f=fixture(),second=fixture();f.transaction.mockRejectedValue(new TypeError("fetch failed"));f.factory.mockImplementation(url=>url===URLS[0]?f.client:second.client);
    const result=await f.read(f.scope);expect(result.client).toBe(second.client);expect(f.factory.mock.calls.map(([url])=>url)).toEqual(URLS);expect(f.live).toHaveBeenCalledTimes(1);expect(f.transaction).toHaveBeenCalledTimes(1);expect(second.live).toHaveBeenCalledTimes(1);expect(second.transaction).toHaveBeenCalledTimes(1);
  });
  it("recognizes a transport's native AbortError without reusing its signal at the next endpoint",async()=>{
    const f=fixture(),second=fixture();f.live.mockRejectedValue(new DOMException("signal is aborted without reason","AbortError"));f.factory.mockImplementation(url=>url===URLS[0]?f.client:second.client);
    await expect(f.read(f.scope)).resolves.toMatchObject({client:second.client});expect(f.factory.mock.calls.map(([url])=>url)).toEqual(URLS);expect(second.live).toHaveBeenCalledWith(f.cell.outPoint,true,true);
  });
  it("waits for both evidence results before considering transport failover",async()=>{
    const f=fixture(),parent=deferred<Awaited<ReturnType<ccc.Client["getTransactionNoCache"]>>>(),second=fixture();f.transaction.mockReturnValue(parent.promise);f.live.mockRejectedValue(new TypeError("Failed to fetch"));f.factory.mockImplementation(url=>url===URLS[0]?f.client:second.client);
    const pending=f.read(f.scope);await Promise.resolve();await Promise.resolve();expect(f.factory).toHaveBeenCalledTimes(1);parent.resolve(f.response);await expect(pending).resolves.toMatchObject({client:second.client});
  });
  it.each(["absent","point","lock","type","capacity","data"])("treats %s live evidence as terminal rather than searching another node",async mode=>{
    const f=fixture(),live=copy(f.cell);if(mode==="point")live.outPoint=ccc.OutPoint.from({txHash:h("d"),index:0});if(mode==="lock")live.cellOutput.lock=f.targetLock;if(mode==="type")live.cellOutput.type=ccc.Script.from({...live.cellOutput.type!,args:h("d")});if(mode==="capacity")live.cellOutput.capacity++;if(mode==="data")live.outputData="0x";
    f.live.mockResolvedValue(mode==="absent"?undefined:live);await expect(f.read(f.scope)).rejects.toThrow(/no longer live|changed/);expect(f.factory).toHaveBeenCalledTimes(1);
  });
  it.each(["pending","rejected","negative-height","hash","output-bytes","hash-no-height","bytes-no-height"])("rejects %s canonical parent proof without transport fallback",async mode=>{
    const f=fixture(),response={...f.response};
    if(mode==="pending"||mode==="rejected")response.status=mode;
    if(mode==="negative-height")response.blockNumber=-1n;
    if(mode.endsWith("no-height"))response.blockNumber=undefined;
    if(mode.startsWith("hash")){const tx=f.parent.clone();tx.outputs[0].capacity++;response.transaction=tx;}
    if(mode.includes("bytes")){f.cell.cellOutput.capacity++;f.live.mockResolvedValue(copy(f.cell));}
    f.transaction.mockResolvedValue(response);await expect(f.read(f.scope)).rejects.toThrow(/parent/);expect(f.factory).toHaveBeenCalledTimes(1);
    expect(logProtocolCheck).toHaveBeenCalledWith(expect.objectContaining({endpoint:URLS[0],stage:"parent",result:"conflict"}));
  });
  it.each(["missing-parent","missing-height"])("rechecks the full pair independently for %s and records both attempts",async reason=>{
    const f=fixture(),second=fixture();f.factory.mockImplementation(url=>url===URLS[0]?f.client:second.client);
    f.transaction.mockResolvedValue(reason==="missing-parent"?undefined:{...f.response,blockNumber:undefined});
    const result=await f.read(f.scope);
    expect(result.client).toBe(second.client);expect(f.factory.mock.calls.map(([url])=>url)).toEqual(URLS);
    for(const node of [f,second]){
      expect(node.live).toHaveBeenCalledWith(f.cell.outPoint,true,true);expect(node.transaction).toHaveBeenCalledWith(f.cell.outPoint.txHash);
      expect(node.client.sendTransaction).not.toHaveBeenCalled();
    }
    expect(logProtocolCheck).toHaveBeenNthCalledWith(1,expect.objectContaining({endpoint:URLS[0],attempt:1,stage:"parent",protocolTx:f.cell.outPoint.txHash,result:"retry",reason}));
    expect(logProtocolCheck).toHaveBeenNthCalledWith(2,expect.objectContaining({endpoint:URLS[1],attempt:2,blockNumber:123n,result:"ok"}));
  });
  it.each(["unknown","missing-height"])("uses the same pinned RPC to decode a raw %s and repeat the proof",async mode=>{
    const f=fixture(),second=fixture();f.factory.mockImplementation(url=>url===URLS[0]?f.client:second.client);
    const transaction={...cccA.JsonRpcTransformers.transactionFrom(f.parent),hash:f.parent.hash()};
    const request=jest.fn().mockResolvedValue(mode==="unknown"?{tx_status:{status:"unknown"},transaction:null}:{tx_status:{status:"committed",block_number:null},transaction});
    Object.assign(f.client,{requestor:{request}});
    const alternate=jest.fn().mockResolvedValue({tx_status:{status:"committed",block_number:"0x7b"},transaction});
    Object.assign(second.client,{requestor:{request:alternate}});
    const result=await f.read(f.scope);expect(result.client).toBe(second.client);
    for(const rpc of [request,alternate])expect(rpc).toHaveBeenCalledWith("get_transaction",[f.parent.hash()]);
    expect(f.transaction).not.toHaveBeenCalled();expect(second.transaction).not.toHaveBeenCalled();
  });
  it("does not retry a partial result with a rejection reason even when the body matches",async()=>{
    const f=fixture();
    const transaction={...cccA.JsonRpcTransformers.transactionFrom(f.parent),hash:f.parent.hash()};
    Object.assign(f.client,{requestor:{request:jest.fn().mockResolvedValue({tx_status:{status:"committed",reason:"rejected"},transaction})}});
    await expect(f.read(f.scope)).rejects.toThrow(/parent/);expect(f.factory).toHaveBeenCalledTimes(1);
  });
  it("fails closed on a malformed raw unknown carrying contradictory block information",async()=>{
    const f=fixture();
    Object.assign(f.client,{requestor:{request:jest.fn().mockResolvedValue({tx_status:{status:"unknown",block_number:"0x7b"},transaction:null})}});
    await expect(f.read(f.scope)).rejects.toThrow(/parent/);expect(f.factory).toHaveBeenCalledTimes(1);
  });
  it.each(["pending","rejected","proposed","committed",undefined])("stops on raw %s with null transaction even if live lookup also times out",async status=>{
    const f=fixture();f.live.mockRejectedValue(new TypeError("fetch failed"));
    Object.assign(f.client,{requestor:{request:jest.fn().mockResolvedValue({tx_status:{status},transaction:null})}});
    await expect(f.read(f.scope)).rejects.toThrow(/parent/);expect(f.factory).toHaveBeenCalledTimes(1);
  });
  it("rejects explicitly mismatched raw transaction hashes even when the height is missing",async()=>{
    const f=fixture();const transaction={...cccA.JsonRpcTransformers.transactionFrom(f.parent),hash:h("d")};
    Object.assign(f.client,{requestor:{request:jest.fn().mockResolvedValue({tx_status:{status:"committed"},transaction})}});
    await expect(f.read(f.scope)).rejects.toThrow(/parent/);expect(f.factory).toHaveBeenCalledTimes(1);
  });
  it.each(["missing","incomplete","unreachable","spent"])("does not combine primary live evidence with an alternate that is %s",async mode=>{
    const f=fixture(),second=fixture();f.factory.mockImplementation(url=>url===URLS[0]?f.client:second.client);
    f.transaction.mockResolvedValue(undefined);
    if(mode==="missing")second.transaction.mockResolvedValue(undefined);
    if(mode==="incomplete")second.transaction.mockResolvedValue({...second.response,blockNumber:null});
    if(mode==="unreachable")second.live.mockRejectedValue(new TypeError("fetch failed"));
    if(mode==="spent")second.live.mockResolvedValue(undefined);
    await expect(f.read(f.scope)).rejects.toThrow(mode==="spent"?/no longer live/:/Both official/);
    expect(f.factory).toHaveBeenCalledTimes(2);expect(second.client.sendTransaction).not.toHaveBeenCalled();
  });
  it.each(["height","block-hash"])("rejects differing %s evidence across retries",async mode=>{
    const f=fixture(),second=fixture();f.factory.mockImplementation(url=>url===URLS[0]?f.client:second.client);
    if(mode==="height"){f.live.mockRejectedValue(new TypeError("fetch failed"));f.transaction.mockResolvedValue({...f.response,blockNumber:124n});}
    else {f.transaction.mockResolvedValue({...f.response,blockNumber:null,blockHash:h("a")});second.transaction.mockResolvedValue({...second.response,blockHash:h("b")});}
    await expect(f.read(f.scope)).rejects.toThrow(/disagree/);expect(f.factory).toHaveBeenCalledTimes(2);
  });
  it("does not retry a missing parent if the live lookup failed decoding",async()=>{
    const f=fixture();f.transaction.mockResolvedValue(undefined);f.live.mockRejectedValue(new Error("Malformed cell"));
    await expect(f.read(f.scope)).rejects.toThrow(/Malformed cell/);expect(f.factory).toHaveBeenCalledTimes(1);
  });
  it("never discards conflicting available evidence because the other read failed in transport",async()=>{
    const f=fixture();f.live.mockResolvedValue(undefined);f.transaction.mockRejectedValue(new TypeError("fetch failed"));await expect(f.read(f.scope)).rejects.toThrow(/no longer live/);expect(f.factory).toHaveBeenCalledTimes(1);
  });
  it("does not treat RPC, decoder, or unknown thrown values as retryable network failures",async()=>{
    for(const error of [new Error("RPC invalid params"),new TypeError("Invalid molecule data"),{code:-32602,message:"Bad request"},undefined]){const f=fixture();f.transaction.mockRejectedValue(error);await expect(f.read(f.scope)).rejects.toBeDefined();expect(f.factory).toHaveBeenCalledTimes(1);}
  });
  it("fails closed when uncached APIs or the endpoint network are unavailable",async()=>{
    for(const change of [(f:ReturnType<typeof fixture>)=>{Object.defineProperty(f.client,"getTransactionNoCache",{value:undefined});},(f:ReturnType<typeof fixture>)=>{Object.defineProperty(f.client,"getCellLiveNoCache",{value:undefined});},(f:ReturnType<typeof fixture>)=>{Object.defineProperty(f.client,"addressPrefix",{value:"ckb"});}]){const f=fixture();change(f);await expect(f.read(f.scope)).rejects.toThrow(/scope|Testnet uncached/);expect(f.client.findCellsPaged).not.toHaveBeenCalled();expect(f.live).not.toHaveBeenCalled();}
  });
  it("rejects incoherent protocol/wallet scope before creating any read client",async()=>{
    const f=fixture();for(const scope of [{...f.scope,protocolHash:h("1")},{...f.scope,lockHash:h("2")},{...f.scope,protocol:{...f.scope.protocol,last_updated:1n}}])await expect(f.read(scope)).rejects.toThrow(/scope/);expect(f.factory).not.toHaveBeenCalled();
  });
  it("rejects a changed captured point rather than adopting a different protocol during the proof",async()=>{
    const f=fixture(),old=copy(f.cell);f.live.mockImplementation(async()=>{f.cell.outPoint=ccc.OutPoint.from({txHash:h("d"),index:0});return old;});await expect(f.read(f.scope)).rejects.toThrow(/scope changed/);expect(f.factory).toHaveBeenCalledTimes(1);
  });
  it("cancels before reads and ignores late results without starting the next endpoint",async()=>{
    const f=fixture(),cancel=new AbortController();cancel.abort();await expect(f.read(f.scope,cancel.signal)).rejects.toThrow(/cancel/i);expect(f.factory).not.toHaveBeenCalled();
    const active=new AbortController(),live=deferred<ccc.Cell|undefined>();f.live.mockReturnValue(live.promise);const pending=f.read(f.scope,active.signal);void pending.catch(()=>{});await Promise.resolve();active.abort();await expect(pending).rejects.toThrow(/cancel/i);live.resolve(copy(f.cell));await Promise.resolve();await Promise.resolve();expect(f.factory).toHaveBeenCalledTimes(1);
  });
  it("keeps a 12-second overall deadline even if a physical read never settles",async()=>{
    jest.useFakeTimers();try{const f=fixture(),live=deferred<ccc.Cell|undefined>();f.live.mockReturnValue(live.promise);const pending=f.read(f.scope);void pending.catch(()=>{});await jest.advanceTimersByTimeAsync(12_000);await expect(pending).rejects.toMatchObject({name:"DiscoveryTimeoutError"});expect(f.factory).toHaveBeenCalledTimes(1);live.resolve(copy(f.cell));await Promise.resolve();await Promise.resolve();expect(f.factory).toHaveBeenCalledTimes(1);}finally{jest.useRealTimers();}
  });
  it("reports both official endpoint transport failures with the original cause and never sends",async()=>{
    const f=fixture(),failure=new TypeError("fetch failed");f.transaction.mockRejectedValue(failure);await expect(f.read(f.scope)).rejects.toMatchObject({message:expect.stringContaining("Both official Testnet endpoints"),cause:failure});expect(f.factory.mock.calls.map(([url])=>url)).toEqual(URLS);expect(f.client.sendTransaction).not.toHaveBeenCalled();
  });
  it("constructs private single-endpoint clients with explicit HTTPS and no inherited fallback",async()=>{
    const f=fixture();jest.mocked(ccc.ClientPublicTestnet).mockImplementation(()=>f.client as ccc.ClientPublicTestnet);await readAdminTipProtocolFresh(f.scope);expect(ccc.ClientPublicTestnet).toHaveBeenCalledWith({url:URLS[0],fallbacks:[],timeout:4_000});
  });
});
