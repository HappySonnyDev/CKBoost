import { ccc } from "@ckb-ccc/connector-react";
import audit from "@/config/qa-original-funding-audit.json";
import { auditPoint, auditedFundingInputs, findOriginalRefund, originalRefundBody, matchOriginalRefund, ORIGINAL_REFUND_TAG } from "../original-funding-refund";
import { workflowOperatorLock } from "../reward-workflow-code";
import { QA_UDT_TYPE_SCRIPT } from "../qa-udt-setup";
jest.mock("@ckb-ccc/connector-react", () => ({ ccc: jest.requireActual("@ckb-ccc/core") }));
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({ getIsolatedRuntime: () => null }));

const code = {txHash: ccc.hexFrom(new Uint8Array(32).fill(7)), index:0};
const fee = () => ccc.Cell.from({
  outPoint:{...code,index:1},cellOutput:{capacity:10000000000n,lock:workflowOperatorLock()},outputData:"0x",
});
const hex = (tx:ccc.Transaction) => ccc.hexFrom(tx.toBytes());
describe.each(audit.records)("Legacy QA refund · $id",row=>{
  it("recovers the exact refund for a browser without a receipt and rejects another spend",async()=>{
    const funds=fee(), point=ccc.OutPoint.from(code);
    const parent=ccc.Transaction.from({outputs:[funds.cellOutput],outputsData:["0x"]});
    funds.outPoint=ccc.OutPoint.from({txHash:parent.hash(),index:0});
    const {tx,walletIndex}=originalRefundBody(row.id,point,funds);
    tx.witnesses[walletIndex]=ccc.hexFrom(ccc.WitnessArgs.from({lock:ccc.hexFrom(new Uint8Array(85).fill(1))}).toBytes());
    const client={
      findTransactionsPaged:async()=>({transactions:[{txHash:tx.hash(),cells:[{cellIndex:0n,isInput:true}]}]}),
      getTransactionNoCache:async(hash:string)=>({status:"committed",transaction:hash===tx.hash()?tx:parent}),
    } as unknown as ccc.Client;
    await expect(findOriginalRefund(client,row.id,point,()=>true)).resolves.toMatchObject({
      transactionHex:hex(tx),transactionHash:tx.hash(),capacity:auditedFundingInputs(row.id).capacity,
    });
    await expect(findOriginalRefund(client,row.id,point,()=>false)).rejects.toThrow();
    tx.outputs[0].capacity--;
    await expect(findOriginalRefund(client,row.id,point,()=>true)).rejects.toThrow();
    tx.inputs[0].previousOutput=funds.outPoint;
    await expect(findOriginalRefund(client,row.id,point,()=>true)).resolves.toBeUndefined();
  });
  it("uses only the exact funding inputs, preserves storage and returns everything to the original funder",()=>{
    const {tx,walletIndex,inputs,units,capacity}=originalRefundBody(row.id,code,fee());
    expect(walletIndex).toBe(row.funding.length);
    expect(tx.cellDeps[1].outPoint.eq(auditPoint(audit.protocolOutpoint))).toBe(true);
    expect(tx.cellDeps[2].outPoint.eq(auditPoint(row.outpoint))).toBe(true);
    expect(tx.cellDeps[3].outPoint.eq(auditPoint(row.pool))).toBe(true);
    expect(tx.inputs.length).toBe(row.funding.length+1);
    expect(tx.outputs).toHaveLength(tx.inputs.length);
    expect(tx.witnesses[0]).toBe(ORIGINAL_REFUND_TAG);
    expect(tx.getOutputsCapacity()).toBe(capacity+fee().cellOutput.capacity-100000n);
    expect(tx.outputs.at(-1)?.capacity).toBe(fee().cellOutput.capacity-100000n);
    expect(tx.outputs.every(c=>c.lock.eq(workflowOperatorLock()))).toBe(true);
    for(const [i,item] of row.funding.entries()){
      expect(tx.inputs[i].since).toBe(0x4000000000000000n|BigInt(row.endingTime));
      expect(tx.inputs[i].previousOutput.eq(auditPoint(item.outpoint))).toBe(true);
      expect(tx.outputs[i].capacity).toBe(inputs[i].cellOutput.capacity);
      expect(tx.outputsData[i]).toBe(inputs[i].outputData);
      if(units) {
        expect(tx.outputs[i].type?.eq(QA_UDT_TYPE_SCRIPT)).toBe(true);
        expect(ccc.numFromBytes(tx.outputsData[i])).toBe(BigInt(item.units));
      }else expect(tx.outputs[i].type).toBeFalsy();
    }
    expect(matchOriginalRefund(tx,hex(tx),false).hash()).toBe(tx.hash());
    expect(()=>matchOriginalRefund(tx,hex(tx),true)).toThrow();
  });
  it("fails closed on a different payee, outpoint, asset, fee, deadline, dependency or witness",()=>{
    const {tx}=originalRefundBody(row.id,code,fee());
    for(const mutate of [
      (t:ccc.Transaction)=>{t.outputs[0].capacity--},
      (t:ccc.Transaction)=>{t.outputs[0].lock.args="0x12"},
      (t:ccc.Transaction)=>{t.outputsData[0]="0x01"},
      (t:ccc.Transaction)=>{t.inputs.reverse()},
      (t:ccc.Transaction)=>{t.inputs[0].since=0n},
      (t:ccc.Transaction)=>{t.cellDeps.splice(3,1)},
      (t:ccc.Transaction)=>{t.witnesses[0]="0x"},
      (t:ccc.Transaction)=>{t.witnesses.push("0x")},
    ]){const copy=ccc.Transaction.fromBytes(tx.toBytes()); mutate(copy);expect(()=>matchOriginalRefund(tx,hex(copy),false)).toThrow();}
  });
  it("refuses other campaigns, mixed inputs and unverified funding wallets",()=>{
    expect(()=>auditedFundingInputs("0x00")).toThrow();
    const wrong=fee();wrong.cellOutput.lock.args="0x";
    expect(()=>originalRefundBody(row.id,code,wrong)).toThrow();
    const linked=fee();linked.outPoint=auditPoint(row.funding[0].outpoint);
    expect(()=>originalRefundBody(row.id,code,linked)).toThrow();
    const typed=fee();typed.cellOutput.type=ccc.Script.from(QA_UDT_TYPE_SCRIPT);
    expect(()=>originalRefundBody(row.id,code,typed)).toThrow();
  });
});
