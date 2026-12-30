import {ccc} from "@ckb-ccc/connector-react";
import {cccA} from "@ckb-ccc/core/advanced";
import {logProtocolCheck} from "./admin-protocol-diagnostics";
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
async function readParent(client:ccc.Client,hash:ccc.Hex) {
  // CCC's standard decoder maps *all* null transaction bodies to undefined,
  // even a rejection. Inspect the same uncached RPC before decoding so only
  // an actual unknown can be retried. Injected offline readers have no RPC.
  if(!("requestor" in client))return client.getTransactionNoCache(hash);
  type RawParent=Parameters<typeof cccA.JsonRpcTransformers.transactionResponseTo>[0];
  const raw=await (client as ccc.ClientPublicTestnet).requestor.request("get_transaction",[hash]) as RawParent;
  const status=raw?.tx_status;
  if(raw?.transaction===null&&status?.status==="unknown"&&status.block_hash==null&&status.block_number==null&&status.tx_index==null&&!status.reason)return undefined;
  if(!raw?.transaction||status?.reason||("hash" in raw.transaction&&raw.transaction.hash!==hash))
    throw new Error("The reviewed protocol's committed parent transaction could not be verified.");
  return cccA.JsonRpcTransformers.transactionResponseTo(raw);
}
type Parent=NonNullable<Awaited<ReturnType<typeof readParent>>>;
function assertParent(parent:Parent,expected:ccc.Cell,previous?:Pick<Parent,"blockNumber"|"blockHash">):void {
  const index=Number(expected.outPoint.index);
  // A missing height does not excuse a conflicting body or block identity.
  if(parent.status!=="committed"||(parent.blockNumber!=null&&ccc.numFrom(parent.blockNumber)<0n)||!parent.transaction||parent.transaction.hash()!==expected.outPoint.txHash)
    throw new Error("The reviewed protocol's committed parent transaction could not be verified.");
  const output=parent.transaction.outputs[index],data=parent.transaction.outputsData[index];
  if(!Number.isSafeInteger(index)||index<0||!output||data===undefined||!sameOutput(output,expected.cellOutput)||data!==expected.outputData)
    throw new Error("The reviewed protocol differs from its exact canonical parent output. Reload Tipping.");
  if((previous?.blockNumber!=null&&parent.blockNumber!=null&&previous.blockNumber!==parent.blockNumber)||
     (previous?.blockHash!=null&&parent.blockHash!=null&&previous.blockHash!==parent.blockHash))
    throw new Error("The Testnet endpoints disagree on the protocol parent block. Reload Tipping.");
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
      let previous:Pick<Parent,"blockNumber"|"blockHash">|undefined;
      for(const [offset,url] of RPC_URLS.entries()){
        if(active.aborted)throw new Error("Protocol freshness verification was cancelled.");
        const check={flow:"tipping" as const,endpoint:url,attempt:offset+1,protocolTx:expected.outPoint.txHash,index:expected.outPoint.index};
        const client=createClient(url);
        if(client.addressPrefix!=="ckt"||typeof client.getCellLiveNoCache!=="function"||typeof client.getTransactionNoCache!=="function"){
          logProtocolCheck({...check,stage:"client",result:"error",reason:"invalid-client"});
          throw new Error("Protocol freshness requires the exact Testnet uncached live-cell and transaction APIs. Cached or indexer fallback is forbidden.");
        }
        // No discovery queue, coalesced in-flight result or indexer is used.
        // Complete both reads before deciding whether transport retry is safe.
        const cancelled=()=>logProtocolCheck({...check,stage:"protocol-read",result:"unavailable",reason:signal?.aborted?"cancelled":"deadline"});
        active.addEventListener("abort",cancelled,{once:true});
        const [live,parent]=await Promise.allSettled([
          Promise.resolve().then(()=>client.getCellLiveNoCache(expected.outPoint,true,true)),
          readParent(client,expected.outPoint.txHash),
        ]);
        active.removeEventListener("abort",cancelled);
        if(active.aborted)throw new Error("Protocol freshness verification was cancelled.");
        // Any available conflicting evidence is terminal, even if the other
        // read failed in transport. Never shop another node for a nicer state.
        const tx=parent.status==="fulfilled"?parent.value:undefined;
        const evidence={...check,blockNumber:tx?.blockNumber};
        let stage="live-cell";
        try {
          if(live.status==="fulfilled")assertLive(live.value,expected);
          stage="parent";
          if(tx!==undefined)assertParent(tx,expected,previous);
          stage="scope";
          assertTippingProtocolScope(scope);
          if(!scope.protocolCell.outPoint.eq(expected.outPoint)||!sameOutput(scope.protocolCell.cellOutput,expected.cellOutput)||scope.protocolCell.outputData!==expected.outputData)
            throw new Error("The reviewed protocol scope changed during freshness verification. Reload Tipping.");
        } catch(error) {
          logProtocolCheck({...evidence,stage,result:"conflict"});
          throw error;
        }
        for(const [stage,result] of [["live-cell",live],["parent",parent]] as const){
          if(result.status==="rejected"&&!transportFailure(result.reason)){
            logProtocolCheck({...evidence,stage,result:"error",reason:"invalid-response"});
            throw result.reason instanceof Error?result.reason:new Error("An unrecognized protocol proof error stopped verification.",{cause:result.reason});
          }
        }
        if(live.status==="rejected"||parent.status==="rejected"||tx?.blockNumber==null){
          const failure=live.status==="rejected"?live:parent.status==="rejected"?parent:null;
          const reason=failure?"transport":tx?"missing-height":"missing-parent";
          logProtocolCheck({...evidence,stage:failure===live?"live-cell":"parent",reason,result:offset+1<RPC_URLS.length?"retry":"unavailable"});
          lastFailure=failure?.reason??new Error("The committed protocol parent transaction or its block height is unavailable.");
          // Keep only contradictory-evidence guards. Never complete a proof
          // by combining one endpoint's live cell with the other's parent.
          if(tx)previous={blockNumber:tx.blockNumber,blockHash:tx.blockHash};
          continue;
        }
        logProtocolCheck({...evidence,stage:"protocol-proof",result:"ok"});
        // Copy the proved bytes rather than retaining mutable RPC objects.
        return {cell:ccc.Cell.from({outPoint:ccc.OutPoint.fromBytes(expected.outPoint.toBytes()),cellOutput:ccc.CellOutput.fromBytes(expected.cellOutput.toBytes()),outputData:expected.outputData}),client};
      }
      throw new Error("Both official Testnet endpoints failed during protocol freshness verification. Nothing was retried with a wallet.",{cause:lastFailure});
    },signal,DEADLINE_MS);
  };
}

export const readAdminTipProtocolFresh=createAdminTipProtocolFreshReader(endpointClient);
