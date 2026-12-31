import {ccc} from "@ckb-ccc/connector-react";
import {fireEvent, render, screen, within} from "@testing-library/react";
import {createElement} from "react";
import {ProtocolData} from "ssri-ckboost/types";
import {ProfileWorkspace} from "@/components/revamp/profile-workspace";
import {makeProfileReadScope, profilePointsType, readProfileRewards} from "../profile-model";
import {readTaskClaimHistory} from "../profile-task-history";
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

const assets = ["ckb", "qaudt", "points"] as const;
function fixture(asset: typeof assets[number] = "ckb", refund = false, older = false, declaration?: bigint) {
  const f = rewardQaFixture(workflowOperatorLock());
  const {client,protocolCell,campaignCell,runtime,actor} = f;
  mockRuntime = runtime;
  const protocol = f.snapshot.protocolData;
  protocol.campaigns_approved = [f.campaignId];
  protocolCell.outputData = ccc.hexFrom(ProtocolData.encode(protocol));
  const scope = makeProfileReadScope(client,protocolCell,ccc.Address.fromScript(actor,client),"testnet");
  const script = rewardWorkflowPoolScript(campaignCell.cellOutput.type!);
  const token = asset !== "ckb", points = asset === "points";
  const qaudt = ccc.Script.from(QA_UDT_TYPE_SCRIPT);
  const type = points ? profilePointsType(scope) : qaudt;
  const code = runtime.current.testnet.ckboostPointsUdt!;
  const tokenDep = points ? {txHash:code.transactionHash as ccc.Hex,index:code.index} : QA_UDT_CODE_PIN.outPoint;
  // An unused token slot must not be interpreted as the winner's asset.
  const tokenAmounts = (n:bigint) => points ? [0n,0n,n] : [0n,n];
  const before:WorkflowState = {
    owner:actor.hash(), revision:2n, concluded:true, reviewers:[],
    assets:["0x",ccc.hexFrom(qaudt.toBytes()),...(points ? [ccc.hexFrom(type.toBytes())] : [])],
    quotas:[{quest:1,balances:token ? tokenAmounts(refund ? 5n : 10n) : [CKB,0n]}],
    awards:[{quest:1,user:h(321),rank:token ? 1 : 0, lock:ccc.hexFrom(actor.toBytes()),
      amounts:token ? tokenAmounts(5n) : [CKB,0n], mainnetCkb:declaration ?? (points ? 0n : 55n*CKB), claimed:refund}],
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
      ...(token ? [{outPoint:tokenDep,depType:"code" as const}] : []),...workflowWalletDeps()],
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
  return {scope,tx,parent,runtime,page,get,header,tip,campaign:f.campaignId};
}

test.each(assets)("verifies the winner and exact prize, ignoring mainnet and change (%s)",async asset => {
  const f = fixture(asset), token = asset !== "ckb";
  expect(await readWinnerClaimHistory(f.scope)).toEqual([expect.objectContaining({
    transactionHash:f.tx.hash(),amount:token ? 5n : CKB, amountLabel:token ? undefined : "1 tCKB",
    rewardLabel:token ? "1st place · Winner reward" : "Unranked · Winner reward",
    assetLabel:asset === "points" ? "Points" : token ? "QAUDT" : "tCKB",
    occurredAt:time,campaignId:f.campaign,campaignTitle:"QA campaign",explorerUrl:"https://pudge.explorer.nervos.org/transaction/"+f.tx.hash(),
  })]);
  expect(f.page).toHaveBeenCalledWith(expect.objectContaining({script:f.scope.walletLock,scriptType:"lock",scriptSearchMode:"exact"}),"desc",20);
  expect(f.get).toHaveBeenCalledTimes(2);
  expect(f.header).toHaveBeenCalledTimes(1);
});

test("older wallet history gets only one bounded continuation",async()=>{
  const f = fixture("qaudt",false,true);
  expect(await readWinnerClaimHistory(f.scope)).toHaveLength(1);
  expect(f.page).toHaveBeenCalledTimes(3);
  expect(f.page).toHaveBeenLastCalledWith(expect.objectContaining({script:f.scope.walletLock}),"desc",108,"0xfe");
});

test.each(assets)("does not mistake owner reclaim for a winner payout (%s)",async asset => {
  const f = fixture(asset,true);
  expect(await readWinnerClaimHistory(f.scope)).toEqual([]);
});

test.each([0n,55n*CKB])("only the Points payout replaces the generic delta and receipt in Profile (declaration %s)",async declaration => {
  const {scope,tx} = fixture("points",false,false,declaration);
  const [claims,tasks,deltas] = await Promise.all([
    readWinnerClaimHistory(scope),readTaskClaimHistory(scope),
    readProfileRewards(scope,undefined,async () => ({ok:true,json:async () => ({
      address:scope.address,protocolTypeHash:scope.protocolHash,pointsTypeScript:profilePointsType(scope),
      transactions:[{txHash:tx.hash(),netPoints:"5"}],
    })} as Response)),
  ]);
  expect(tasks).toEqual([]);
  expect(deltas).toHaveLength(1);
  expect(claims).toEqual([expect.objectContaining({id:tx.hash(),transactionHash:deltas[0].transactionHash,amount:5n,assetLabel:"Points"})]);
  const ready = <T>(data:T) => ({data,loading:false,error:null});
  render(createElement(ProfileWorkspace,{
    status:"ready",identity:{address:scope.address,lockHash:scope.lockHash,userTypeId:h(321),displayName:"Winner",lastActiveAt:time},
    activities:ready([]),achievements:ready([]),campaigns:ready({participated:[],created:[]}),points:ready(5n),
    rewards:ready(deltas),taskClaimHistory:ready(tasks),winnerClaimHistory:ready(claims),confirmedClaims:deltas,
  }));
  fireEvent.click(screen.getByRole("tab",{name:"Rewards"}));
  const history=within(screen.getByRole("table",{name:"Reward history"}));
  expect(history.getAllByRole("row")).toHaveLength(2); // header and one payout
  expect(history.getByText(/1st place · Winner reward/).closest("tr")?.textContent).toContain("+5 Points");
  expect(history.queryByText(/55\s*CKB/)).toBeNull();
  expect(history.getByText("QA campaign")).toBeTruthy();
  expect(history.queryByText("Points received")).toBeNull();
});

test.each(["task claim","transfer","different protocol","wrong executable","wrong escrow","wrong payout","wrong recipient"])(
  "does not attribute a Points %s to a winner",async cause => {
    const {scope,tx,runtime} = fixture("points");
    if (cause === "task claim") tx.outputs[0].lock=ccc.Script.from({codeHash:runtime.claimablePool.typeHash,hashType:"type",args:h(78)});
    if (cause === "transfer") tx.outputs[0].lock=scope.walletLock.clone();
    if (cause === "different protocol") {
      for (const i of [1,2]) tx.outputs[i].type=ccc.Script.from({...profilePointsType(scope),args:h(999)});
    }
    if (cause === "wrong executable") tx.cellDeps[3].outPoint=ccc.OutPoint.from(QA_UDT_CODE_PIN.outPoint);
    if (cause === "wrong escrow") tx.outputsData[1]=units(4n);
    if (cause === "wrong payout") tx.outputsData[2]=units(6n);
    if (cause === "wrong recipient") tx.outputs[2].lock=ccc.Script.from({...scope.walletLock,args:"0x12"});
    expect(await readWinnerClaimHistory(scope)).toEqual([]);
  });

test.each(["current protocol","historical protocol","second asset balance","changed declaration"])(
  "rejects a Points winner with a mismatched %s", async cause => {
    const {scope,tx,parent} = fixture("points");
    if (cause === "current protocol") {
      scope.protocol.protocol_config.script_code_hashes.ckb_boost_points_udt_type_code_hash=h(999);
      scope.protocolCell.outputData=ccc.hexFrom(ProtocolData.encode(scope.protocol));
    } else if (cause === "historical protocol") {
      const historical=ProtocolData.decode(parent.outputsData[1]);
      historical.protocol_config.script_code_hashes.ckb_boost_points_udt_type_code_hash=h(999);
      parent.outputsData[1]=ccc.hexFrom(ProtocolData.encode(historical));
    } else {
      const before=decodeRewardWorkflow(parent.outputsData[0]);
      if (cause === "second asset balance") before.quotas[0].balances[1]=1n;
      parent.outputsData[0]=encodeRewardWorkflow(before);
      const after=claimWorkflowAwards(before,scope.lockHash);
      if (cause === "changed declaration") after.awards[0].mainnetCkb=CKB;
      tx.outputsData[0]=encodeRewardWorkflow(after);
    }
    // Keep parent links and transaction IDs valid so only the policy check fails.
    for (const input of tx.inputs) input.previousOutput.txHash=parent.hash();
    for (const dep of tx.cellDeps.slice(1,3)) dep.outPoint.txHash=parent.hash();
    expect(await readWinnerClaimHistory(scope)).toEqual([]);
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
  const f = fixture(["token","escrow"].includes(cause) ? "qaudt" : "ckb");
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
