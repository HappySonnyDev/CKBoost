import {ccc} from "@ckb-ccc/connector-react";
import {workflowCheck as check,workflowCurrent as current} from "./reward-workflow-code";
export interface CompletionClaimCodePin{outPoint:ccc.OutPointLike;typeHash:string;dataHash:string;byteLength:number}
/** Only called with pins derived from the exact reviewed QA runtime. */
export async function verifyOriginalClaimPins(client:ccc.Client,pins:CompletionClaimCodePin[],guard:()=>boolean){
 await Promise.all(pins.map(async pin=>{
  check(/^0x[0-9a-f]{64}$/.test(pin.dataHash)&&pin.byteLength>0&&pin.byteLength<1_000_000,"The original reward code pin is incomplete.");
  const [cell,parent,tip]=await Promise.all([client.getCellLiveNoCache(pin.outPoint,true,true),client.getTransactionNoCache(ccc.OutPoint.from(pin.outPoint).txHash),client.getTipHeader()]);current(guard);
  check(cell?.cellOutput.type?.hash()===pin.typeHash&&ccc.hashCkb(cell.outputData)===pin.dataHash&&ccc.bytesFrom(cell.outputData).length===pin.byteLength,"A pinned original claim executable changed or was spent.");
  const point=ccc.OutPoint.from(pin.outPoint),index=Number(point.index);check(parent?.status==="committed"&&parent.blockNumber!=null&&parent.blockHash&&parent.transaction.hash()===point.txHash&&parent.transaction.outputs[index]?.eq(cell.cellOutput)&&parent.transaction.outputsData[index]===cell.outputData,"The original claim executable differs from its committed parent.");
  const header=await client.getHeaderByNumberNoCache(parent.blockNumber);current(guard);check(header?.hash===parent.blockHash&&tip.number-parent.blockNumber+1n>=6n,"Original claim code requires six canonical confirmations.");
 }));
}
