import fs from "node:fs";
import path from "node:path";
import {ccc} from "@ckb-ccc/connector-react";
import captured from "./fixtures/reward-workflow-deployed-code.json";
import {rewardQaFixture,h} from "./reward-qa.fixture";
import {WORKFLOW_CODE,readConfirmedRewardWorkflowCode} from "../reward-workflow-code";
let mockRuntime:unknown;
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime}));
jest.mock("@/lib/ckb/protocol-cells",()=>({fetchProtocolCell:jest.fn()}));
jest.mock("@/lib/ckb/campaign-cells",()=>({fetchCampaignByTypeId:jest.fn()}));
jest.mock("@/lib/pending-transactions",()=>({registerPendingTransaction:jest.fn()}));
function fixture(){
  const f=rewardQaFixture();mockRuntime=f.runtime;
  const elf=fs.readFileSync(path.resolve(process.cwd(),"public/qa/reward-workflow/v1.elf")).toString("hex");
  const tx=ccc.Transaction.fromBytes(captured.transaction.replace("ELF_BYTES",elf));
  const live=ccc.Cell.from({outPoint:WORKFLOW_CODE.codeOutPoint,cellOutput:tx.outputs[0],outputData:tx.outputsData[0]});
  const result={transaction:tx,status:"committed",blockHash:captured.blockHash,blockNumber:BigInt(captured.blockNumber)};
  const client={addressPrefix:"ckt",getTransactionNoCache:jest.fn(async()=>result),getHeaderByNumberNoCache:jest.fn(async()=>({hash:captured.blockHash})),getTipHeader:jest.fn(async()=>({number:result.blockNumber+5n})),getCellLiveNoCache:jest.fn(async()=>live)};
  return {client:client as unknown as ccc.Client,mock:client,result,tx,live};
}
test("reconstructs the real deployed transaction with the frozen ELF and verifies exact live code",async()=>{
  const f=fixture();expect(f.tx.hash()).toBe(WORKFLOW_CODE.transactionHash);expect(await readConfirmedRewardWorkflowCode(f.client)).toEqual({cell:f.live,confirmations:6});
});
test.each(["scope","network","uncommitted","reorg","confirmations","code","capacity","owner","type","spent"])("rejects wrong %s before initialization is enabled",async kind=>{
  const f=fixture();
  if(kind==="scope")mockRuntime=null;
  if(kind==="network")f.mock.addressPrefix="ckb";
  if(kind==="uncommitted")f.result.status="pending";
  if(kind==="reorg")f.mock.getHeaderByNumberNoCache.mockResolvedValue({hash:h(777)});
  if(kind==="confirmations")f.mock.getTipHeader.mockResolvedValue({number:f.result.blockNumber+4n});
  if(kind==="code")f.live.outputData="0x1234";
  if(kind==="capacity")f.live.cellOutput.capacity++;
  if(kind==="owner")f.live.cellOutput.lock.args="0x1234";
  if(kind==="type")f.live.cellOutput.type!.args=h(100);
  if(kind==="spent")f.mock.getCellLiveNoCache.mockResolvedValue(undefined as never);
  await expect(readConfirmedRewardWorkflowCode(f.client)).rejects.toThrow();
});
