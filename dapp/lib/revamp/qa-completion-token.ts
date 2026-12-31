import {ccc} from "@ckb-ccc/connector-react";
import {ProtocolData} from "ssri-ckboost/types";
import {getIsolatedRuntime} from "@/lib/ckb/isolated-runtime.mjs";
import {REWARD_QA_PROFILE,REWARD_QA_PROTOCOL} from "./reward-qa-scope";
import {QA_UDT_TYPE_SCRIPT,QA_UDT_CODE_PIN} from "./qa-udt-setup";

/** Resolve only the privately configured QA asset, without registering it in
 * the shared token catalog. Ordinary deployments keep their existing lookup. */
export async function qaCompletionTokenDependency(client:ccc.Client,protocol:ccc.Cell|null,script:ccc.Script,{requireAccepted=true}:{requireAccepted?:boolean}={}):Promise<ccc.CellDepLike|null>{
 const runtime=getIsolatedRuntime();
 if(!runtime||runtime.network!=="testnet"||runtime.profileHash!==REWARD_QA_PROFILE||runtime.protocol.typeHash!==REWARD_QA_PROTOCOL||protocol?.cellOutput.type?.hash()!==REWARD_QA_PROTOCOL||!script.eq(QA_UDT_TYPE_SCRIPT))return null;
 if(client.addressPrefix!=="ckt"||client.url.replace(/\/$/,"")!==runtime.rpcUrl.replace(/\/$/,""))throw Error("QA reward approval requires the configured Testnet client.");
 // New deposits/approvals require allowlisting. Existing escrow liabilities
 // must remain withdrawable after delisting; executable/scope checks still apply.
 if(requireAccepted&&!ProtocolData.decode(protocol.outputData).protocol_config.script_code_hashes.accepted_udt_type_scripts.some(value=>ccc.Script.from(value).eq(script)))throw Error("QAUDT is no longer an accepted asset in the current QA Protocol.");
 const pin=QA_UDT_CODE_PIN;
 const [code,parent,currentProtocol,tip]=await Promise.all([client.getCellLiveNoCache(pin.outPoint,true,true),client.getTransactionNoCache(pin.outPoint.txHash),client.getCellLiveNoCache(protocol.outPoint,true,true),client.getTipHeader()]);
 if(!currentProtocol?.cellOutput.eq(protocol.cellOutput)||currentProtocol.outputData!==protocol.outputData)throw Error("The QA Protocol changed. Refresh the approval queue.");
 if(!code||code.cellOutput.type?.hash()!==pin.typeHash||ccc.hashCkb(code.outputData)!==pin.dataHash||ccc.bytesFrom(code.outputData).length!==pin.byteLength)throw Error("The pinned QAUDT executable changed or is no longer live.");
 const index=Number(ccc.numFrom(pin.outPoint.index));
 if(parent?.status!=="committed"||parent.blockNumber==null||!parent.blockHash||parent.transaction.hash()!==pin.outPoint.txHash||!parent.transaction.outputs[index]?.eq(code.cellOutput)||parent.transaction.outputsData[index]!==code.outputData)throw Error("The QAUDT code differs from its committed parent.");
 const header=await client.getHeaderByNumberNoCache(parent.blockNumber);
 if(header?.hash!==parent.blockHash||tip.number-parent.blockNumber+1n<6n)throw Error("QAUDT approval requires six canonical code confirmations.");
 return {outPoint:pin.outPoint,depType:"code"};
}
