import {ccc} from "@ckb-ccc/connector-react";
import {assertTippingProtocolScope} from "./admin-tipping-model";
import {withProfileDeadline,type ProfileReadScope} from "./profile-model";

const RPC_URLS=["https://testnet.ckbapp.dev/","https://testnet.ckb.dev/"] as const;
const clients=new Map<string,ccc.Client>();
const DEADLINE_MS=12_000;
type ClientFactory=(url:string)=>ccc.Client;
export type AdminTipProtocolReader=(scope:ProfileReadScope,signal?:AbortSignal)=>Promise<{cell:ccc.Cell;client:ccc.Client}>;

function endpointClient(url:string):ccc.Client {
  let client=clients.get(url);
  if(!client){
    // Connector CCC 1.12 shares its fallback cursor across concurrent requests.
    // Keep each client's transport at one endpoint and retry the complete proof
    // ourselves, so live/parent reads cannot skip the second official endpoint.
    client=new ccc.ClientPublicTestnet({url,fallbacks:[],timeout:4_000});
    clients.set(url,client);
  }
  return client;
}
function transportFailure(error:unknown):boolean {
  if(!(error instanceof Error))return false;
  if(error.name==="AbortError"||error.name==="TimeoutError")return true;
  return /^(?:failed to fetch|fetch failed|network request failed|load failed|networkerror when attempting to fetch resource)/i.test(error.message);
}
function sameOutput(a:ccc.CellOutput,b:ccc.CellOutput):boolean {
  return ccc.hexFrom(a.toBytes())===ccc.hexFrom(b.toBytes());
}
function assertLive(live:ccc.Cell|undefined,expected:ccc.Cell):asserts live is ccc.Cell {
  if(!live||!live.outPoint.eq(expected.outPoint)||!sameOutput(live.cellOutput,expected.cellOutput)||live.outputData!==expected.outputData)
    throw new Error("The reviewed protocol Cell is no longer live or has changed. Reload Tipping before another wallet action.");
}
function assertParent(parent:Awaited<ReturnType<ccc.Client["getTransactionNoCache"]>>,expected:ccc.Cell):void {
  const index=Number(expected.outPoint.index);
  if(!parent||parent.status!=="committed"||parent.blockNumber==null||ccc.numFrom(parent.blockNumber)<0n||!parent.transaction||parent.transaction.hash()!==expected.outPoint.txHash)
    throw new Error("The reviewed protocol's committed parent transaction could not be verified.");
  const output=parent.transaction.outputs[index],data=parent.transaction.outputsData[index];
  if(!Number.isSafeInteger(index)||index<0||!output||data===undefined||!sameOutput(output,expected.cellOutput)||data!==expected.outputData)
    throw new Error("The reviewed protocol differs from its exact canonical parent output. Reload Tipping.");
}

/** The injectable factory is for offline transport/proof tests. Application
 * writes use the fixed default below; no endpoint or timeout comes from a
 * wallet, environment override or UI argument. This reader grants no role. */
export function createAdminTipProtocolFreshReader(createClient:ClientFactory):AdminTipProtocolReader {
  return async(scope,signal)=>{
    assertTippingProtocolScope(scope);
    if(scope.network!=="testnet")throw new Error("Tipping write freshness is limited to Testnet.");
    const expected=ccc.Cell.from({outPoint:ccc.OutPoint.fromBytes(scope.protocolCell.outPoint.toBytes()),cellOutput:ccc.CellOutput.fromBytes(scope.protocolCell.cellOutput.toBytes()),outputData:scope.protocolCell.outputData});
    return withProfileDeadline(async active=>{
      let lastFailure:unknown;
      for(const url of RPC_URLS){
        if(active.aborted)throw new Error("Protocol freshness verification was cancelled.");
        const client=createClient(url);
        if(client.addressPrefix!=="ckt"||typeof client.getCellLiveNoCache!=="function"||typeof client.getTransactionNoCache!=="function")
          throw new Error("Protocol freshness requires the exact Testnet uncached live-cell and transaction APIs. Cached or indexer fallback is forbidden.");
        // No discovery queue, coalesced in-flight result or indexer is used.
        // Complete both reads before deciding whether transport retry is safe.
        const [live,parent]=await Promise.allSettled([
          Promise.resolve().then(()=>client.getCellLiveNoCache(expected.outPoint,true,true)),
          Promise.resolve().then(()=>client.getTransactionNoCache(expected.outPoint.txHash)),
        ]);
        if(active.aborted)throw new Error("Protocol freshness verification was cancelled.");
        // Any available conflicting evidence is terminal, even if the other
        // read failed in transport. Never shop another node for a nicer state.
        if(live.status==="fulfilled")assertLive(live.value,expected);
        if(parent.status==="fulfilled")assertParent(parent.value,expected);
        const failures=[live,parent].flatMap(result=>result.status==="rejected"?[result.reason]:[]);
        if(failures.length){
          const terminal=failures.findIndex(error=>!transportFailure(error));
          if(terminal!==-1)throw failures[terminal] instanceof Error?failures[terminal]:new Error("An unrecognized protocol proof error stopped verification.",{cause:failures[terminal]});
          lastFailure=failures[0];continue;
        }
        assertTippingProtocolScope(scope);
        if(!scope.protocolCell.outPoint.eq(expected.outPoint)||!sameOutput(scope.protocolCell.cellOutput,expected.cellOutput)||scope.protocolCell.outputData!==expected.outputData)
          throw new Error("The reviewed protocol scope changed during freshness verification. Reload Tipping.");
        // Copy the proved bytes rather than retaining mutable RPC objects.
        return {cell:ccc.Cell.from({outPoint:ccc.OutPoint.fromBytes(expected.outPoint.toBytes()),cellOutput:ccc.CellOutput.fromBytes(expected.cellOutput.toBytes()),outputData:expected.outputData}),client};
      }
      throw new Error("Both official Testnet endpoints failed during protocol freshness verification. Nothing was retried with a wallet.",{cause:lastFailure});
    },signal,DEADLINE_MS);
  };
}

export const readAdminTipProtocolFresh=createAdminTipProtocolFreshReader(endpointClient);
