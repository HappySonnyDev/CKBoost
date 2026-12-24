import {ccc} from "@ckb-ccc/connector-react";
import {encodeClaimablePoolData} from "ckb-claimable-pool-lock";
import {CampaignData,ProtocolData,TransactionRecipe} from "ssri-ckboost/types";
import {fetchProtocolCell} from "@/lib/ckb/protocol-cells";
import {readPublishedPool} from "../campaign-results";
import {readManagedPools, readPoolSelection} from "../reward-pool-reader";
import {readRecoveryHistory} from "../reward-pool-history";
import {recoveryBody} from "../reward-pool-tx";
import {verifyQaAchievementClaimSignature} from "../qa-achievements-claim-transactions";
import type {PoolAsset} from "../reward-pool-model";
import {QA_UDT_CODE_PIN,QA_UDT_TYPE_SCRIPT} from "../qa-udt-setup";
import {workflowOperatorLock,workflowWalletDeps} from "../reward-workflow-code";
import {REWARD_QA_PROTOCOL} from "../reward-qa-scope";
import {CKB,h,rewardQaFixture} from "./reward-qa.fixture";

let mockRuntime: ReturnType<typeof rewardQaFixture>["runtime"];
jest.mock("@ckb-ccc/connector-react",()=>({...jest.requireActual("@ckb-ccc/core"),ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime}));
jest.mock("@/lib/ckb/deployment-manager",()=>({deploymentManager:{getCurrentNetwork:()=>"testnet"}}));
jest.mock("@/lib/ckb/protocol-cells",()=>({fetchProtocolCell:jest.fn()}));
jest.mock("@/lib/ckb/campaign-cells",()=>({fetchCampaignByTypeId:jest.fn()}));
jest.mock("@/lib/pending-transactions",()=>({registerPendingTransaction:jest.fn()}));
jest.mock("../campaign-results",()=>({readPublishedPool:jest.fn()}));
jest.mock("../qa-achievements-claim-transactions",()=>({verifyQaAchievementClaimSignature:jest.fn()}));
jest.mock("../reward-pool-deployment",()=>{
  const codes=()=>[mockRuntime.claimablePool,{...mockRuntime.claimablePool,
    typeHash:"0x"+"da".repeat(32),transactionHash:"0x"+"fe".repeat(32)}];
  return {recoveryPoolCodes:codes,poolCodesFor:codes};
});

type Options = {
  asset?:PoolAsset; claims?:number; count?:number; independent?:boolean;
  invalid?:"protocol"|"recipe"|"approval"|"recycler"|"funds"|"backing"|"claim"|"orphan"|"current";
};

function setup({asset="ckb",claims=0,count=2,independent=false,invalid}:Options={}) {
  const f = rewardQaFixture(workflowOperatorLock());
  const {client,protocolCell,campaignCell,actor,data,actorHash,campaignId,point,lives} = f;
  mockRuntime = f.runtime;
  const records = new Map<string,{transaction:ccc.Transaction;blockNumber:bigint;status:string}>();
  function add(tx:ccc.Transaction) {
    records.set(tx.hash(),{transaction:tx,blockNumber:BigInt(records.size+1),status:"committed"});
    return (index:number)=>ccc.Cell.from({outPoint:{txHash:tx.hash(),index},cellOutput:tx.outputs[index],outputData:tx.outputsData[index]});
  }
  const protocol = ProtocolData.decode(protocolCell.outputData);
  // Current admin status is deliberately absent. The recycler is set in the
  // lock at approval and does not change with later role assignments.
  protocol.protocol_config.admin_lock_hash_vec = [h(900)];
  protocol.campaigns_approved = [campaignId];
  const latest = add(ccc.Transaction.from({outputs:[protocolCell.cellOutput],outputsData:[ccc.hexFrom(ProtocolData.encode(protocol))]}))(0);
  lives.set(point(latest.outPoint),latest);
  jest.mocked(fetchProtocolCell).mockResolvedValue(latest);
  jest.mocked(readPublishedPool).mockResolvedValue({state:{concluded:true}} as NonNullable<Awaited<ReturnType<typeof readPublishedPool>>>);

  const users = Array.from({length:count},(_,i)=>h(500+i));
  const recipients = users.map((_,i)=>ccc.Script.from({codeHash:actor.codeHash,hashType:"type",
    args:ccc.hexFrom([0x12,...new Uint8Array(20).fill(i+1),0])}));
  const amount = asset === "ckb" ? 100n*CKB : 7n;
  const entries = recipients.map(r=>({claimantLockHash:r.hash(),amount}));
  const task = data.quests[0];
  task.accepted_submission_user_type_ids = invalid === "approval" ? [users[0]] : [];
  task.rewards_on_completion[0].ckb_amount = 100n*CKB;
  task.rewards_on_completion[0].udt_assets = [{udt_script:ccc.Script.from(QA_UDT_TYPE_SCRIPT),amount:7n}];
  const previous = add(ccc.Transaction.from({
    outputs:[campaignCell.cellOutput,{lock:invalid === "funds" ? recipients[0] : actor,capacity:800n*CKB}],
    outputsData:[ccc.hexFrom(CampaignData.encode(data)),"0x"],
  }));
  task.accepted_submission_user_type_ids = users;
  const recipe = TransactionRecipe.encode({
    method_path:ccc.bytesFrom(invalid === "recipe" ? "CKBoostCampaign.update" : "CKBoostCampaign.approve_completion","utf8"),
    arguments:[{arg_type:2,data:"0x00000000"},{arg_type:0,data:"0x01000000"},{arg_type:0,data:ccc.mol.Byte32Vec.encode(users)}],
  });
  const pin = mockRuntime.claimablePool;
  const lock = ccc.Script.from({codeHash:independent ? "0x"+"da".repeat(32) : pin.typeHash,hashType:"type",args:invalid === "recycler" ? h(98) : actorHash});
  const pointsCode = mockRuntime.current.testnet.ckboostPointsUdt!;
  const type = asset === "points" ? ccc.Script.from({codeHash:pointsCode.typeHash,hashType:"type",args:REWARD_QA_PROTOCOL}) :
    asset === "qaudt" ? ccc.Script.from(QA_UDT_TYPE_SCRIPT) : undefined;
  const initial = encodeClaimablePoolData(entries);
  const storage = ccc.CellOutput.from({lock,type},initial).capacity;
  const pool = (size:number) => ({lock,type,capacity:storage+(type ? 0n : amount*BigInt(size))-(invalid === "backing" ? 1n : 0n)});
  const approval = add(ccc.Transaction.from({
    inputs:[{previousOutput:previous(0).outPoint},{previousOutput:previous(1).outPoint}],
    cellDeps:[{outPoint:{txHash:h(40),index:0},depType:"code"},{outPoint:invalid === "protocol" ? previous(0).outPoint : latest.outPoint,depType:"code"}],
    outputs:[campaignCell.cellOutput,pool(count)],outputsData:[ccc.hexFrom(CampaignData.encode(data)),initial],
    witnesses:["0x","0x",ccc.hexFrom(ccc.WitnessArgs.from({outputType:ccc.hexFrom(recipe)}).toBytes())],
  }));
  const campaign = approval(0);
  lives.set(point(campaign.outPoint),campaign);
  let live = approval(1);
  for (let i=0;i<claims;i++) {
    const recipient = recipients[i];
    const funds = add(ccc.Transaction.from({outputs:[{lock:recipient,capacity:800n*CKB}],outputsData:["0x"]}))(0);
    const payoutData = type ? ccc.hexFrom(ccc.numToBytes(amount,16)) : "0x";
    const payout = ccc.CellOutput.from({lock:recipient,type},payoutData);
    if (!type) payout.capacity=amount;
    const tokenDep = asset === "points" ? {txHash:pointsCode.transactionHash,index:pointsCode.index} : QA_UDT_CODE_PIN.outPoint;
    const tx = ccc.Transaction.from({
      cellDeps:[{outPoint:{txHash:independent ? "0x"+"fe".repeat(32) : pin.transactionHash,index:pin.index},depType:"code"},
        ...(type ? [{outPoint:tokenDep,depType:"code" as const}] : []),{outPoint:latest.outPoint,depType:"code"},...workflowWalletDeps()],
      inputs:[{previousOutput:live.outPoint},{previousOutput:funds.outPoint}],
      outputs:[pool(count-i-1),payout,{lock:recipient,capacity:funds.cellOutput.capacity-(type?payout.capacity:0n)-100000n}],
      outputsData:[encodeClaimablePoolData(entries.slice(i+1)),payoutData,"0x"],
      witnesses:["0x",ccc.hexFrom(ccc.WitnessArgs.from({lock:ccc.hexFrom(new Uint8Array(85))}).toBytes())],
    });
    if (invalid === "claim" && !i) tx.outputs[2].capacity--;
    live=add(tx)(0);
  }
  if (invalid === "orphan") records.delete(approval(1).outPoint.txHash);
  if (invalid !== "current") lives.set(point(live.outPoint),live);
  const feed = [live,live]; // exact duplicates must never double the balance
  const get = jest.fn(async (hash:string)=>records.get(hash));
  const pages = jest.fn(async ({scriptType,script}:{scriptType:string;script:ccc.ScriptLike})=>
    ({cells:scriptType === "type" ? [campaign] : script.codeHash === lock.codeHash ? feed : []}));
  Object.assign(client,{url:mockRuntime.rpcUrl,getTransactionNoCache:get,findCellsPaged:pages});
  return {...f,amount,storage,pages,get,feed,records,add,latest,live,request:{signer:f.signer,actor:actorHash},read:()=>readManagedPools({signer:f.signer,actor:actorHash},()=>true,false)};
}

test.each(["ckb","points","qaudt"] as const)("verifies exact %s amounts and storage after a partial claim",async asset=>{
  const f=setup({asset,claims:1});
  expect(await f.read()).toEqual([expect.objectContaining({asset,remaining:f.amount,storage:f.storage,claimed:1,total:2,
    campaignId:f.campaignId,campaignTitle:"QA campaign",questId:1,questTitle:"Existing quest",concluded:true,
    members:[expect.objectContaining({amount:f.amount,claimed:true}),expect.objectContaining({amount:f.amount,claimed:false})]})]);
  expect(f.rawSend).not.toHaveBeenCalled();
  expect(f.signOnly).not.toHaveBeenCalled();
});

test("supports both deployment pins and only the original approving wallet",async()=>{
  const f=setup({independent:true});
  expect(await f.read()).toMatchObject([{claimed:0,total:2,remaining:2n*f.amount,storage:f.storage}]);
  expect(f.pages.mock.calls.slice(0,2).every(([query])=>query.script.args===f.actorHash)).toBe(true);
  await expect(readManagedPools({...f.request,actor:h(777)},()=>true)).rejects.toThrow(/recycler/);
  expect(await readManagedPools({...f.request,campaignId:h(777)},()=>true,false)).toEqual([]);
  expect(await setup({independent:true,claims:1}).read()).toMatchObject([{claimed:1,total:2}]);
});

test("traces more than four linked claims through to a fully empty, recoverable pool",async()=>{
  const f=setup({count:6,claims:6});
  expect(await f.read()).toMatchObject([{claimed:6,total:6,remaining:0n,storage:f.storage,concluded:true}]);
  expect(new Set(f.get.mock.calls.map(([hash])=>hash)).size).toBe(f.get.mock.calls.length);
});

test("review verifies only the selected indexed outpoints and still requires the live approval proof", async () => {
  const f = setup({claims: 2});
  const other = f.live.clone();
  other.outPoint.txHash = h(830);
  f.feed.push(other);
  const selected = new Set([f.point(f.live.outPoint)]);
  const result = await readPoolSelection(f.request, () => true, selected);
  expect(result.pools).toMatchObject([{id: f.point(f.live.outPoint), concluded: true}]);
  expect(f.get).not.toHaveBeenCalledWith(other.outPoint.txHash);
  expect(f.pages.mock.calls.slice(0, 2).map(([q]) => q.script.codeHash)).toEqual([
    mockRuntime.claimablePool.typeHash, "0x" + "da".repeat(32),
  ]);
  f.lives.delete(f.point(f.live.outPoint));
  await expect(readPoolSelection(f.request, () => true, selected)).rejects.toThrow(/changed/);
});

test("an approval without published results remains locked even after all claims",async()=>{
  const f=setup({claims:2});
  jest.mocked(readPublishedPool).mockResolvedValue(null);
  expect(await f.read()).toMatchObject([{claimed:2,total:2,concluded:false}]);
});

test.each(["protocol","recipe","approval","recycler","funds","backing","claim","orphan"] as const)(
  "excludes an unverified origin or linked claim (%s)",async invalid=>{
    const f=setup({invalid,claims:invalid==="claim"||invalid==="orphan"?2:0});
    expect(await f.read()).toEqual([]);
  });

test("stale live cells and contradictory duplicates cannot become a recovery preview",async()=>{
  const stale=setup({invalid:"current"});
  await expect(stale.read()).rejects.toThrow(/changed/);
  const f=setup();
  const fake=f.feed[0].clone();
  fake.cellOutput.capacity--;
  f.feed.push(fake);
  await expect(f.read()).rejects.toThrow(/disagrees/);
});

test("does not scan a different network, canceled request or unrelated protocol",async()=>{
  const f=setup();
  await expect(readManagedPools(f.request,()=>false)).rejects.toThrow(/changed/);
  Object.assign(f.client,{url:"https://other.invalid/"});
  await expect(f.read()).rejects.toThrow(/Testnet/);
  Object.assign(f.client,{url:mockRuntime.rpcUrl});
  mockRuntime.protocol.typeHash=h(42);
  await expect(f.read()).rejects.toThrow(/independent/);
  expect(f.pages).not.toHaveBeenCalled();
});

// Use actual approval and claim transactions above to verify history after the
// pool is spent. The wallet signature verifier is the only mocked proof.
function history(options:Options={}, batch=false, mutate?:(tx:ccc.Transaction)=>void) {
  const f=setup(options);
  const pools=[f.live];
  if (batch) {
    const next=setup({asset:"points",independent:true,claims:2});
    for (const [hash,record] of next.records) f.records.set(hash,record);
    pools.push(next.live);
    jest.mocked(fetchProtocolCell).mockResolvedValue(f.latest);
  }
  const funds=f.add(ccc.Transaction.from({outputs:[{lock:f.actor,capacity:700n*CKB}],outputsData:["0x"]}))(0);
  const force=(options.claims??0)<(options.count??2);
  const body=recoveryBody(f.latest,pools,funds,force);
  const tx=body.tx.clone();
  tx.witnesses[pools.length]=ccc.hexFrom(ccc.WitnessArgs.from({lock:ccc.hexFrom(new Uint8Array(85).fill(1))}).toBytes());
  mutate?.(tx);
  const hash=tx.hash(),blockNumber=100n,blockHash=h(99);
  const recovery={transaction:tx,blockNumber,blockHash,status:"committed"};
  f.records.set(hash,recovery);
  f.lives.delete(f.point(f.live.outPoint));
  const tip={number:105n};
  const header={hash:blockHash,number:blockNumber,timestamp:1797558416614n};
  const pages=jest.fn(async ({script}:{script:ccc.ScriptLike})=>{
    const cells=pools.flatMap((p,index)=>p.cellOutput.lock.codeHash===script.codeHash?[{isInput:true,cellIndex:BigInt(index)}]:[]);
    if(!cells.length)return {transactions:[]};
    const row={txHash:hash,blockNumber,cells};
    return {transactions:[row,row,{...row,txHash:h(999),cells:[...cells,{isInput:false,cellIndex:0n}]}]};
  });
  Object.assign(f.client,{findTransactionsPaged:pages,getTipHeader:async()=>tip,getHeaderByNumberNoCache:async()=>header});
  return {...f,pages,recovery,hash,tip,header,body,readHistory:()=>readRecoveryHistory(f.request,()=>true)};
}

test.each(["points","qaudt","ckb"] as const)("cross-browser %s recovery proves the spent inputs, payout, fee, timestamp and actor",async asset=>{
  const f=history({asset,claims:1});
  localStorage.clear();
  expect(await f.readHistory()).toEqual([{
    actor:f.actorHash,txHash:f.hash,status:"confirmed",mode:"force",createdAt:Number(f.header.timestamp),
    fee:100_000n,tokenStorage:f.body.tokenStorage,returnedCkb:f.live.cellOutput.capacity-f.body.tokenStorage-100_000n,
    pools:[{campaignId:f.campaignId,campaignTitle:"QA campaign",id:f.point(f.live.outPoint),asset,remaining:f.amount,storage:f.storage}],
  }]);
  expect(f.pages).toHaveBeenCalledWith(expect.objectContaining({script:expect.objectContaining({args:f.actorHash}),
    scriptSearchMode:"exact",scriptType:"lock",groupByTransaction:true}),"desc",64);
  expect(f.get).not.toHaveBeenCalledWith(h(999));
  expect(verifyQaAchievementClaimSignature).toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
  expect(f.signOnly).not.toHaveBeenCalled();
});

test("one committed batch across two lock releases is counted only once",async()=>{
  const f=history({claims:2},true);
  expect(await f.readHistory()).toMatchObject([{mode:"all",pools:[{asset:"ckb",remaining:0n},{asset:"points",remaining:0n}]}]);
  expect(await readRecoveryHistory({...f.request,campaignId:h(999)},()=>true)).toEqual([]);
});

test("an empty pool is recovered without an unclaimed payout",async()=>{
  expect(await history({claims:2}).readHistory()).toMatchObject([{mode:"recover",pools:[{remaining:0n}]}]);
});

test.each(["depth","reorg","uncommitted","timestamp","parent","unknown approval","signature"])("no historical credit for %s",async cause=>{
  const f=history({claims:1,invalid:cause==="unknown approval"?"recipe":undefined});
  if(cause==="depth")f.tip.number--;
  if(cause==="reorg")f.header.hash=h(100);
  if(cause==="uncommitted")f.recovery.status="pending";
  if(cause==="timestamp")f.header.timestamp=0n;
  if(cause==="parent")f.records.delete(f.live.outPoint.txHash);
  if(cause==="signature")jest.mocked(verifyQaAchievementClaimSignature).mockRejectedValueOnce(new Error("Wrong wallet signature"));
  expect(await f.readHistory()).toEqual([]);
});

test.each(["fee","destination","token amount","protocol","dependency"])("a changed %s cannot count as a recovery",async cause=>{
  const f=history({asset:"qaudt"},false,tx=>{
    if(cause==="fee")tx.outputs[1].capacity--;
    if(cause==="destination")tx.outputs[0].lock.args="0x12";
    if(cause==="token amount")tx.outputsData[0]=ccc.hexFrom(ccc.numToBytes(1n,16));
    if(cause==="protocol")tx.cellDeps[2].outPoint.txHash=h(100);
    if(cause==="dependency")tx.cellDeps[0].outPoint.txHash=h(100);
  });
  expect(await f.readHistory()).toEqual([]);
});
