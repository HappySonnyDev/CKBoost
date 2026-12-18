import {ccc} from "@ckb-ccc/connector-react";
import {ProtocolData} from "ssri-ckboost/types";
import {makeProfileReadScope} from "../profile-model";
import {readWinnerClaimHistory} from "../profile-winner-history";
import {QA_UDT_CODE_PIN, QA_UDT_TYPE_SCRIPT} from "../qa-udt-setup";
import {rewardWorkflowPoolScript, WORKFLOW_CODE, workflowOperatorLock, workflowWalletDeps} from "../reward-workflow-code";
import {claimWorkflowAwards, decodeRewardWorkflow, encodeRewardWorkflow, reclaimWorkflowUnused, type WorkflowState} from "../reward-workflow-codec";
import {rewardQaFixture, h, CKB} from "./reward-qa.fixture";

let mockRuntime: ReturnType<typeof rewardQaFixture>["runtime"] | null;
jest.mock("@ckb-ccc/connector-react",()=>({...jest.requireActual("@ckb-ccc/core"),ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime}));
jest.mock("@/lib/ckb/deployment-manager",()=>({deploymentManager:{getCurrentNetwork:()=>"testnet"}}));
jest.mock("@/lib/ckb/protocol-cells",()=>({fetchProtocolCell:jest.fn()}));
jest.mock("@/lib/ckb/campaign-cells",()=>({fetchCampaignByTypeId:jest.fn()}));
jest.mock("@/lib/pending-transactions",()=>({registerPendingTransaction:jest.fn()}));

const time = 1797409872165;
const units = (amount:bigint) => ccc.hexFrom(ccc.numToBytes(amount,16));

function fixture(token = false, refund = false, older = false) {
  const f = rewardQaFixture(workflowOperatorLock());
  const {client,protocolCell,campaignCell,runtime,actor} = f;
  mockRuntime = runtime;
  const protocol = f.snapshot.protocolData;
  protocol.campaigns_approved = [f.campaignId];
  protocolCell.outputData = ccc.hexFrom(ProtocolData.encode(protocol));
  const scope = makeProfileReadScope(client,protocolCell,ccc.Address.fromScript(actor,client),"testnet");
  const script = rewardWorkflowPoolScript(campaignCell.cellOutput.type!);
  const type = ccc.Script.from(QA_UDT_TYPE_SCRIPT);
  const before:WorkflowState = {
    owner:actor.hash(), revision:2n, concluded:true, reviewers:[], assets:["0x",ccc.hexFrom(type.toBytes())],
    quotas:[{quest:1,balances:token ? [0n,refund ? 5n : 10n] : [CKB,0n]}],
    awards:[{quest:1,user:h(321),rank:token ? 1 : 0, lock:ccc.hexFrom(actor.toBytes()),
      amounts:token ? [0n,5n] : [CKB,0n], mainnetCkb:55n*CKB, claimed:refund}],
  };
  const after = refund ? reclaimWorkflowUnused(before) : claimWorkflowAwards(before,actor.hash());
  const parent = ccc.Transaction.from({
    outputs:[{lock:script,type:script,capacity:(token ? 1200n : 1201n)*CKB},protocolCell.cellOutput,campaignCell.cellOutput,
      {lock:actor,capacity:1000n*CKB},{lock:script,type,capacity:300n*CKB}],
    outputsData:[encodeRewardWorkflow(before),protocolCell.outputData,campaignCell.outputData,"0x",units(refund ? 5n : 10n)],
  });
  const point = (index:number) => ({txHash:parent.hash(),index});
  const body = ccc.CellOutput.from({lock:actor,type},units(5n));
  const inputs = (token ? [0,4,3] : [0,3]).map(i => ({previousOutput:point(i)}));
  const witness = ccc.hexFrom(ccc.WitnessArgs.from({lock:ccc.hexFrom(new Uint8Array(85).fill(1))}).toBytes());
  const tx = ccc.Transaction.from({
    inputs, cellDeps:[{outPoint:WORKFLOW_CODE.codeOutPoint,depType:"code"},
      {outPoint:point(1),depType:"code"},{outPoint:point(2),depType:"code"},
      ...(token ? [{outPoint:QA_UDT_CODE_PIN.outPoint,depType:"code" as const}] : []),...workflowWalletDeps()],
    outputs:[{lock:script,type:script,capacity:1200n*CKB},...(token ? [parent.outputs[4],body] : []),
      {lock:actor,capacity:1000n*CKB+(token ? -body.capacity : CKB)-100_000n}],
    outputsData:[encodeRewardWorkflow(after),...(token ? [units(refund ? 0n : 5n),units(5n)] : []),"0x"],
    witnesses:inputs.map((_,i) => i === inputs.length-1 ? witness : "0x"),
  });
  const wallet = () => ({txHash:tx.hash(),blockNumber:100n,cells:[
    {isInput:true,cellIndex:token ? 2n : 1n},{isInput:false,cellIndex:token ? 2n : 1n},
    ...(token ? [{isInput:false,cellIndex:3n}] : []),
  ]});
  const state = () => ({txHash:tx.hash(),blockNumber:100n,cells:[
    {isInput:true,cellIndex:0n},{isInput:false,cellIndex:0n},
  ]});
  const page = jest.fn(async (key:{scriptType:string},_order:string,_limit:number,cursor?:string) => {
    if (key.scriptType === "type") return {transactions:[state()]};
    if (older && !cursor) return {transactions:Array.from({length:20},(_,i) => ({...wallet(),txHash:h(i),blockNumber:110n})),lastCursor:"0xfe"};
    return {transactions:[wallet(),wallet()]};
  });
  const get = jest.fn(async (hash:ccc.Hex) => {
    const transaction = [tx,parent].find(t => t.hash() === hash);
    return transaction ? {transaction,blockNumber:transaction === tx ? 100n : 80n,blockHash:h(65),status:"committed"} : undefined;
  });
  const header = jest.fn(async () => ({number:100n,timestamp:BigInt(time),hash:h(65)}));
  const tip = jest.fn(async () => ({number:older ? 120n : 105n}));
  Object.assign(client,{url:runtime.rpcUrl,findTransactionsPaged:page,getTipHeader:tip,getTransactionNoCache:get,getHeaderByNumberNoCache:header});
  return {scope,tx,page,get,header,tip,campaign:f.campaignId};
}

test.each([true,false])("verifies the winner and exact prize, ignoring mainnet and change (QAUDT %s)",async token => {
  const f = fixture(token);
  expect(await readWinnerClaimHistory(f.scope)).toEqual([expect.objectContaining({
    transactionHash:f.tx.hash(),amount:token ? 5n : CKB, amountLabel:token ? undefined : "1 tCKB",
    rewardLabel:token ? "1st place · Winner reward" : "Unranked · Winner reward",assetLabel:token ? "QAUDT" : "tCKB",
    occurredAt:time,campaignId:f.campaign,campaignTitle:"QA campaign",explorerUrl:"https://pudge.explorer.nervos.org/transaction/"+f.tx.hash(),
  })]);
  expect(f.page).toHaveBeenCalledWith(expect.objectContaining({script:f.scope.walletLock,scriptType:"lock",scriptSearchMode:"exact"}),"desc",20);
  expect(f.get).toHaveBeenCalledTimes(2);
  expect(f.header).toHaveBeenCalledTimes(1);
});

test("older wallet history gets only one bounded continuation",async()=>{
  const f = fixture(true,false,true);
  expect(await readWinnerClaimHistory(f.scope)).toHaveLength(1);
  expect(f.page).toHaveBeenCalledTimes(3);
  expect(f.page).toHaveBeenLastCalledWith(expect.objectContaining({script:f.scope.walletLock}),"desc",108,"0xfe");
});

test.each([true,false])("does not mistake owner reclaim for a winner payout (QAUDT %s)",async token => {
  const f = fixture(token,true);
  expect(await readWinnerClaimHistory(f.scope)).toEqual([]);
});

test.each(["mainnet","unbound runtime","different RPC","different wallet","different protocol"])("no queries on %s",async cause => {
  const f = fixture();
  if (cause === "mainnet") f.scope.network="mainnet";
  if (cause === "unbound runtime") mockRuntime=null;
  if (cause === "different RPC") Object.assign(f.scope.client,{url:"https://example.invalid"});
  if (cause === "different wallet") f.scope.lockHash=h(99);
  if (cause === "different protocol") f.scope.protocolHash=h(99);
  expect(await readWinnerClaimHistory(f.scope)).toEqual([]);
  expect(f.page).not.toHaveBeenCalled();
  expect(f.tip).not.toHaveBeenCalled();
});

test.each(["transfer","wrong claimant","altered rank","protocol","changed fee","token","escrow","wrong time","short chain","reorg","wrong code"])("rejects %s",async cause => {
  const f = fixture(["token","escrow"].includes(cause));
  if (cause === "transfer") f.tx.outputs[0].lock=f.scope.walletLock.clone();
  if (cause === "wrong claimant") f.tx.outputs[1].lock.args="0x12";
  if (cause === "altered rank") {
    const state = decodeRewardWorkflow(f.tx.outputsData[0]);
    state.awards[0].rank=3;
    f.tx.outputsData[0]=encodeRewardWorkflow(state);
  }
  if (cause === "protocol") f.tx.cellDeps[1].outPoint.index=2n;
  if (cause === "changed fee") f.tx.outputs[1].capacity--;
  if (cause === "token") f.tx.outputs[2].type!.args=h(987);
  if (cause === "escrow") f.tx.outputsData[1]=units(0n);
  if (cause === "wrong time") f.header.mockResolvedValue({number:100n,timestamp:0n,hash:h(65)});
  if (cause === "short chain") f.tip.mockResolvedValue({number:104n});
  if (cause === "reorg") f.header.mockResolvedValue({number:100n,timestamp:BigInt(time),hash:h(66)});
  if (cause === "wrong code") f.tx.cellDeps[0].outPoint.txHash=h(999);
  expect(await readWinnerClaimHistory(f.scope)).toEqual([]);
  if (cause === "short chain") expect(f.get).not.toHaveBeenCalled();
});

test("aborts before reads and propagates transport errors",async()=>{
  const f = fixture(), ctrl = new AbortController();
  ctrl.abort();
  await expect(readWinnerClaimHistory(f.scope,ctrl.signal)).rejects.toMatchObject({name:"AbortError"});
  expect(f.page).not.toHaveBeenCalled();
  f.page.mockRejectedValue(new Error("offline"));
  await expect(readWinnerClaimHistory(f.scope)).rejects.toThrow("offline");
});
