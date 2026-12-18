import {ccc} from "@ckb-ccc/connector-react";
import {encodeClaimablePoolData} from "ckb-claimable-pool-lock";
import {CampaignData,TransactionRecipe} from "ssri-ckboost/types";
import {readTaskClaimHistory,taskPoolSources} from "../profile-task-history";
import {makeProfileReadScope,profilePointsType} from "../profile-model";
import {QA_UDT_CODE_PIN,QA_UDT_TYPE_SCRIPT} from "../qa-udt-setup";
import {workflowWalletDeps} from "../reward-workflow-code";
import {rewardQaFixture,h,CKB} from "./reward-qa.fixture";

let mockRuntime: ReturnType<typeof rewardQaFixture>["runtime"] | null;
jest.mock("@ckb-ccc/connector-react",()=>({...jest.requireActual("@ckb-ccc/core"),ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime}));
jest.mock("@/lib/ckb/deployment-manager",()=>({deploymentManager:{getCurrentNetwork:()=>"testnet"}}));
jest.mock("@/lib/ckb/protocol-cells",()=>({fetchProtocolCell:jest.fn()}));
jest.mock("@/lib/ckb/campaign-cells",()=>({fetchCampaignByTypeId:jest.fn()}));
jest.mock("@/lib/pending-transactions",()=>({registerPendingTransaction:jest.fn()}));

const time = 1797558416614;
function fixture(asset:"points"|"ckb"|"qaudt"="ckb",foreign=false,withSource=true,wrongPayout=false) {
  const f = rewardQaFixture({codeHash:"0xf329effd1c475a2978453c8600e1eaf0bc2087ee093c3ee64cc96ec6847752cb",
    hashType:"type",args:"0x121eed0a14e8cc8d5f81e2a82abc4e8f70bc772d4400"});
  mockRuntime = f.runtime;
  const {client,protocolCell,runtime,actor} = f;
  const protocolTx = ccc.Transaction.from({outputs:[protocolCell.cellOutput],outputsData:[protocolCell.outputData]});
  protocolCell.outPoint.txHash = protocolTx.hash();
  const scope = makeProfileReadScope(client,protocolCell,ccc.Address.fromScript(actor,client),"testnet");
  const type = asset === "points" ? profilePointsType(scope) : asset === "qaudt" ? ccc.Script.from(QA_UDT_TYPE_SCRIPT) : undefined;
  const lock = ccc.Script.from({codeHash:runtime.claimablePool.typeHash,hashType:"type",args:h(78)});
  const amount = type ? 7n : 100n*CKB, old = 3n;
  const task=f.data.quests[0];
  task.accepted_submission_user_type_ids=[h(321),h(322)];
  task.rewards_on_completion[0].ckb_amount=(wrongPayout?1n:100n)*CKB;
  task.rewards_on_completion[0].udt_assets=[{udt_script:ccc.Script.from(QA_UDT_TYPE_SCRIPT),amount:7n}];
  f.campaignCell.outputData=ccc.hexFrom(CampaignData.encode(f.data));
  const second=actor.clone();
  second.args="0x121eed0a14e8cc8d5f81e2a82abc4e8f70bc772d4500";
  const others = [{claimantLockHash:second.hash(),amount}];
  const data = encodeClaimablePoolData([...others,{claimantLockHash:foreign?h(88):scope.lockHash,amount}]);
  const recipe = TransactionRecipe.encode({
    method_path:ccc.bytesFrom("CKBoostCampaign.approve_completion","utf8"),
    arguments:[{arg_type:2,data:"0x00000000"},{arg_type:0,data:"0x01000000"},{arg_type:0,data:ccc.mol.Byte32Vec.encode([h(321),h(322)])}],
  });
  const historical = ccc.Transaction.from({
    outputs:[f.campaignCell.cellOutput,{lock,type,capacity:500n*CKB},{lock:actor,capacity:1000n*CKB},
      {lock:actor,type,capacity:200n*CKB}],
    outputsData:[f.campaignCell.outputData,data,"0x",ccc.hexFrom(ccc.numToBytes(old,16))],
    witnesses:withSource?[ccc.hexFrom(ccc.WitnessArgs.from({outputType:ccc.hexFrom(recipe)}).toBytes())]:[],
  });
  const code=(p:{transactionHash:string;index:ccc.NumLike}):ccc.CellDepLike=>({
    outPoint:{txHash:p.transactionHash as ccc.Hex,index:p.index},depType:"code",
  });
  const inputs = (type?[1,3,2]:[1,2]).map(index=>({previousOutput:{txHash:historical.hash(),index}}));
  const signature = ccc.hexFrom(ccc.WitnessArgs.from({lock:ccc.hexFrom(new Uint8Array(85).fill(1))}).toBytes());
  const tx = ccc.Transaction.from({
    inputs,cellDeps:[code(runtime.claimablePool),...(asset==="points"?[code(runtime.current.testnet.ckboostPointsUdt!)]:
      asset==="qaudt"?[{outPoint:QA_UDT_CODE_PIN.outPoint,depType:"code" as const}]:[]),
      {outPoint:protocolCell.outPoint,depType:"code"},...workflowWalletDeps()],
    outputs:[{lock,type,capacity:500n*CKB-(type?0n:amount)},{lock:actor,type,capacity:type?200n*CKB:amount},
      {lock:actor,capacity:1000n*CKB-100000n}],
    outputsData:[encodeClaimablePoolData(others),type?ccc.hexFrom(ccc.numToBytes(old+amount,16)):"0x","0x"],
    witnesses:inputs.map((_,i)=>i===1?signature:"0x"),
  });
  const row=()=>({txHash:tx.hash(),blockNumber:100n,cells:[
    {isInput:true,cellIndex:1n},{isInput:false,cellIndex:1n},{isInput:false,cellIndex:2n},
  ]});
  const page=jest.fn(async()=>({transactions:[row(),row()]}));
  const get=jest.fn(async(hash:ccc.Hex)=>{
    const transaction=[tx,historical,protocolTx].find(t=>t.hash()===hash);
    return transaction?{transaction,blockNumber:transaction===tx?100n:80n,blockHash:h(65),status:"committed"}:undefined;
  });
  const header=jest.fn(async()=>({number:100n,timestamp:BigInt(time),hash:h(65)}));
  const tip=jest.fn(async()=>({number:105n}));
  Object.assign(client,{url:runtime.rpcUrl,findTransactionsPaged:page,getTipHeader:tip,getTransactionNoCache:get,getHeaderByNumberNoCache:header});
  return {scope,tx,page,get,header,tip,amount,campaign:f.campaignId,second,protocolCell,historical,protocolTx};
}

function secondClaim(invalidFirst=false) {
  const f=fixture();
  const {tx:first,second,protocolCell,scope:{client}}=f;
  if(invalidFirst)first.outputs[1].capacity--;
  const funds=ccc.Transaction.from({outputs:[{lock:second,capacity:1000n*CKB}],outputsData:["0x"]});
  const tx=first.clone();
  tx.outputs[1].capacity=f.amount;
  tx.inputs[0].previousOutput=ccc.OutPoint.from({txHash:first.hash(),index:0});
  tx.inputs[1].previousOutput=ccc.OutPoint.from({txHash:funds.hash(),index:0});
  tx.outputs[0].capacity-=f.amount;
  tx.outputsData[0]=encodeClaimablePoolData([]);
  tx.outputs[1].lock=second;
  tx.outputs[2].lock=second;
  f.page.mockResolvedValue({transactions:[{txHash:tx.hash(),blockNumber:100n,cells:[
    {isInput:true,cellIndex:1n},{isInput:false,cellIndex:1n},{isInput:false,cellIndex:2n},
  ]}]});
  f.get.mockImplementation(async hash=>{
    const transaction=[tx,first,funds,f.historical,f.protocolTx].find(t=>t.hash()===hash);
    return transaction?{transaction,blockNumber:transaction===tx?100n:transaction===first?90n:80n,blockHash:h(65),status:"committed"}:undefined;
  });
  const scope=makeProfileReadScope(client,protocolCell,ccc.Address.fromScript(second,client),"testnet");
  return {...f,scope,first,tx};
}

test("the second recipient sees the original campaign in both the surviving pool and history",async()=>{
  const f=secondClaim();
  const resolve=taskPoolSources(f.scope,hash=>f.scope.client.getTransactionNoCache(hash),()=>true);
  const pool={asset:"ckb" as const,outPoint:f.tx.inputs[0].previousOutput};
  expect(await resolve([pool],h(322))).toMatchObject({
    campaignId:f.campaign,campaignTitle:"QA campaign",questTitle:"Existing quest",approval:f.historical.hash(),
  });
  expect(await resolve([pool],h(999))).toBeUndefined();
  expect(await resolve([pool],h(322),89n)).toBeUndefined();
  expect(f.get).toHaveBeenCalledTimes(3);
  expect(await readTaskClaimHistory(f.scope)).toMatchObject([{
    transactionHash:f.tx.hash(),amount:f.amount,campaignId:f.campaign,campaignTitle:"QA campaign",
  }]);
});

test.each(["invalid earlier payment","missing ancestor","transport failure"])("keeps the second payment unattributed on %s",async cause=>{
  const f=secondClaim(cause==="invalid earlier payment");
  const get=f.get.getMockImplementation()!;
  if(cause!=="invalid earlier payment")f.get.mockImplementation(async hash=>{
    if(hash!==f.historical.hash())return get(hash);
    if(cause==="transport failure")throw Error("Historical data unavailable");
    return undefined;
  });
  expect(await readTaskClaimHistory(f.scope)).toMatchObject([{
    transactionHash:f.tx.hash(),amount:f.amount,campaignId:null,campaignTitle:"Quest reward claimed",
  }]);
});

test.each(["points","ckb","qaudt"] as const)("proves a single canonical %s claim and keeps other pool entries",async asset=>{
  const f=fixture(asset);
  expect(await readTaskClaimHistory(f.scope)).toEqual([expect.objectContaining({
    transactionHash:f.tx.hash(),amount:f.amount,amountLabel:asset==="ckb"?"100 tCKB":undefined,
    assetLabel:asset==="ckb"?"tCKB":asset==="points"?"points":"QAUDT",
    occurredAt:time,campaignId:f.campaign,campaignTitle:"QA campaign",explorerUrl:"https://pudge.explorer.nervos.org/transaction/"+f.tx.hash(),
  })]);
  expect(f.page).toHaveBeenCalledWith(expect.objectContaining({script:f.scope.walletLock,scriptSearchMode:"exact",scriptType:"lock"}),"desc",20);
  expect(f.get).toHaveBeenCalledTimes(3);
  expect(f.header).toHaveBeenCalledTimes(1);
});

test.each(["missing approval","wrong payout"])("no campaign attribution for %s",async cause=>{
  const f=fixture("ckb",false,cause!=="missing approval",cause==="wrong payout");
  expect(await readTaskClaimHistory(f.scope)).toEqual([expect.objectContaining({campaignId:null,campaignTitle:"Quest reward claimed"})]);
});

test.each(["mainnet","other runtime","other RPC","different wallet","other protocol"])("no queries on %s",async cause=>{
  const f=fixture();
  if(cause==="mainnet")f.scope.network="mainnet";
  if(cause==="other runtime")mockRuntime=null;
  if(cause==="other RPC")Object.assign(f.scope.client,{url:"https://example.invalid"});
  if(cause==="different wallet")f.scope.lockHash=h(99);
  if(cause==="other protocol")f.scope.protocolHash=h(99);
  expect(await readTaskClaimHistory(f.scope)).toEqual([]);
  expect(f.page).not.toHaveBeenCalled();
  expect(f.tip).not.toHaveBeenCalled();
});

test.each(["ordinary transfer","recipient","different claimant","pool entries","fee","protocol","amount","token","pending","reorg","time"])("rejects %s",async cause=>{
  const f=fixture(cause==="token"?"qaudt":"ckb",cause==="different claimant");
  if(cause==="ordinary transfer")f.tx.outputs[0].lock=f.scope.walletLock.clone();
  if(cause==="recipient")f.tx.outputs[1].lock.args="0x12";
  if(cause==="pool entries")f.tx.outputsData[0]=encodeClaimablePoolData([]);
  if(cause==="fee")f.tx.outputs[2].capacity--;
  if(cause==="protocol")f.tx.cellDeps[1].outPoint.txHash=h(999);
  if(cause==="amount")f.tx.outputs[1].capacity--;
  if(cause==="token")f.tx.outputs[1].type!.args=h(987);
  if(cause==="pending")f.tip.mockResolvedValue({number:104n});
  if(cause==="reorg")f.header.mockResolvedValue({number:100n,hash:h(66),timestamp:BigInt(time)});
  if(cause==="time")f.header.mockResolvedValue({number:100n,hash:h(65),timestamp:0n});
  expect(await readTaskClaimHistory(f.scope)).toEqual([]);
  if(cause==="pending")expect(f.get).not.toHaveBeenCalled();
});

test("does not start an aborted query or hide a real transport failure",async()=>{
  const f=fixture(),ctrl=new AbortController();
  ctrl.abort();
  await expect(readTaskClaimHistory(f.scope,ctrl.signal)).rejects.toMatchObject({name:"AbortError"});
  expect(f.page).not.toHaveBeenCalled();
  f.page.mockRejectedValue(new Error("offline"));
  await expect(readTaskClaimHistory(f.scope)).rejects.toThrow("offline");
});
