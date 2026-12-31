/**
 * @jest-environment jsdom
 * @jest-environment-options {"url":"http://localhost:9014/revamp/admin/campaigns"}
 */
import {ccc} from "@ckb-ccc/connector-react";
import {ProtocolData} from "ssri-ckboost/types";
import {adminCampaignApprovalFixture} from "./admin-campaigns-fixtures";
import {qaApprovalFixture} from "./qa-approval-fixtures";
import {makeAdminCampaignApprovalPlan} from "../admin-campaigns-approval";
import {assertRecordedQaApproval,qaRejectionCheck} from "../qa-approval-compat";
import {approvalDependencies, assertQaApprovalBody, isFailedQaAttempt, qaDecision, readDecisionCells, verifyFailedAttempt} from "../qa-approval-compat";
import {REWARD_QA_PROFILE, REWARD_QA_PROTOCOL} from "../reward-qa-scope";
import type {AdminCampaignApprovalPlan, PendingAdminCampaignApproval} from "../admin-campaigns-approval";

jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime}));
const admin=ccc.Script.from({codeHash:"0xf329effd1c475a2978453c8600e1eaf0bc2087ee093c3ee64cc96ec6847752cb",hashType:"type",args:"0x1270de01d042a23bfab1dc06375138b48ea03d006900"});
const mockRuntime={
  network:"testnet",profileHash:REWARD_QA_PROFILE,protocol:{typeHash:REWARD_QA_PROTOCOL},adminRegistry:{typeScript:admin},
  rpcUrl:"https://testnet.ckbapp.dev/",revisionHash:"0x84c87f15bb874c15a8f0596823ad835238cbd861b746da2b9b0fbf0b5c6b3b44",
  current:{testnet:{ckboostProtocolLock:{dataHash:"0x5e5df69eec8e7874d049ee64816bd8ffb859d3cfcd46e06bf52448216c89bb5e"},
    ckboostProtocolType:{dataHash:"0x898cf68d889645a7aae925623273a2490e1506dd1fa37a62732f07270fdb4bfc"}}}
};
const receipt: PendingAdminCampaignApproval={
  schema:"ckboost-admin-campaign-approval/v1",network:"testnet",protocolHash:REWARD_QA_PROTOCOL,
  campaignId:"0x8206ed74ae944757b9cef7e30929614defaebe3994bb7ba34f09413326b23970",actorLockHash:admin.hash(),
  transactionHash:"0x1f8482381e67a455e3047b8affc618af14d4db607c0c2f4f0ffd8e3fd2d575d2"
};
const funding = ccc.Cell.from({outPoint:{txHash:"0x553e10524e7044caaa394880a236eab67da6dda9e67d409fde2e10301dbc7b8b",index:1},
  cellOutput:{capacity:18799998496n,lock:admin},outputData:"0x"});

function fixture(){
  const f=adminCampaignApprovalFixture();
  const registry=f.actorCell.outPoint;
  const target=f.campaignCell.outPoint;
  const live=jest.fn().mockResolvedValueOnce(ccc.Cell.from({outPoint:registry,cellOutput:{capacity:20000000000n,lock:admin,type:admin},outputData:"0x"}))
    .mockResolvedValueOnce(funding);
  const client={addressPrefix:"ckt",url:mockRuntime.rpcUrl,getCellLiveNoCache:live} as unknown as ccc.Client;
  const scope:typeof f.scope={...f.scope,client,protocolHash:REWARD_QA_PROTOCOL,lockHash:admin.hash()};
  scope.protocol.protocol_config.admin_lock_hash_vec=[admin.hash()];
  const plan={updated:f.approved,campaignId:receipt.campaignId} as AdminCampaignApprovalPlan;
  const tx=f.transaction().clone();
  tx.inputs[1].previousOutput=funding.outPoint;
  tx.outputs[0].capacity=scope.protocolCell.cellOutput.capacity+3200000000n;
  tx.outputs[1].lock=admin;
  tx.outputs[1].capacity=15599955276n;
  tx.addCellDeps({outPoint:target,depType:"code"});
  return {scope,tx,plan,target,registry,live};
}

it("retains normal dependencies except for the exact isolated single-Admin deployment",async()=>{
  const {scope,plan,registry,target,live}=fixture();
  expect(qaDecision(scope,plan.campaignId)).toBe(true);
  expect(qaDecision({...scope,network:"mainnet"},plan.campaignId)).toBe(false);
  expect(qaDecision(scope,registry.txHash)).toBe(false);
  expect(approvalDependencies(false,registry,target)).toEqual([registry,target]);
  expect(approvalDependencies(true,registry,target)).toEqual([target]);
  expect(()=>approvalDependencies(true,undefined,target)).toThrow(/registry/);
  expect(await readDecisionCells(scope,registry)).toBe(funding);
  expect(live).toHaveBeenCalledWith(registry,true,true);
  await expect(readDecisionCells(scope,registry)).rejects.toThrow(/changed/);
  scope.protocol.protocol_config.admin_lock_hash_vec.push(target.txHash);
  expect(()=>qaDecision(scope,plan.campaignId)).toThrow(/binding/);
});
it.each(["registry","target","fee","funding","protocol","recipient"])("blocks a changed %s before signing and broadcasting",key=>{
  const {scope,plan,registry,target,tx}=fixture();
  const check=()=>assertQaApprovalBody(tx,scope,registry,target,plan);
  expect(check).not.toThrow();
  if(key==="registry")tx.addCellDeps({outPoint:registry,depType:"code"});
  if(key==="target")tx.cellDeps=[];
  if(key==="fee")tx.outputs[1].capacity-=1000000n;
  if(key==="funding")tx.inputs[1].previousOutput=registry;
  if(key==="protocol")tx.outputsData[0]=scope.protocolCell.outputData;
  if(key==="recipient")tx.outputs[1].lock=scope.walletLock;
  expect(check).toThrow();
});
it("only identifies the diagnosed local failure and still requires the live original state",async()=>{
  const {scope,plan,registry}=fixture();
  const env=jest.replaceProperty(process,"env",{...process.env,NODE_ENV:"development"});
  try{
    expect(isFailedQaAttempt(receipt)).toBe(true);
    expect(isFailedQaAttempt({...receipt,transactionHash:registry.txHash})).toBe(false);
    expect(isFailedQaAttempt({...receipt,actorLockHash:registry.txHash})).toBe(false);
    await expect(verifyFailedAttempt(scope,plan,receipt,registry)).rejects.toThrow(/cannot be archived/);
  }finally{env.restore();}
  expect(isFailedQaAttempt(receipt)).toBe(false);
});

describe("Isolated D08 claims and D04 reopen campaigns",()=>{
  function claimsFixture(reopen=false) {
    const f=qaApprovalFixture();
    const {protocolCell,actorCell,registry}=f;
    const d08="0x6cd8be1821a7d2467aa40b682ca7893dd141eb3bac4d79040e70a0c1f74f770b";
    const campaignId: ccc.Hex = reopen ? "0x83d3ce4c8c555d22bfd59fd7fee6e3800f1c7e6b6977296243ff4c7f2a12d2d6" : d08;
    const target=ccc.OutPoint.from({txHash:reopen?"0x7d1ec7dba873a93805edb88ff885c10b19a4ff2ae3393c5433afcf9fcf5c6620":"0xf80dabe69585dd5859d816e5e4104926837e46910ccbaa39bc19d3cda890e1cc",index:0});
    const decision="0xb33a8d2a4c6fe74777b50c11ff41c949b02084464d54129308f6a983758d50c7";
    // Reconstruct the R142 protocol from its actual predecessor, then pair
    // it with the independently advanced R172 decision and change cells.
    protocolCell.outPoint.txHash="0x0a3fd26e05b1ead31c49803497c688cd516a9d108cf00b0daf35b03e1a41ac96";
    protocolCell.cellOutput.capacity=144400000000n;
    protocolCell.outputData=ccc.hexFrom(ProtocolData.encode({...f.approved,last_updated:1797705050n}));
    registry.outPoint.txHash=decision;
    actorCell.outPoint.txHash=decision;
    actorCell.cellOutput.capacity=12399731096n;
    const protocol=ProtocolData.decode(protocolCell.outputData);
    if(reopen){
      protocol.campaigns_approved.push(d08);
      protocol.protocol_config.admin_lock_hash_vec.push("0x27b20519661fd3eb61287c49dddc3b0987ee2887a31a3d7b6b8a062ab243f31c","0x02c93173368ec56f72ec023f63148461b80e7698eddd62cbd9dbe31a13f2b330");
      protocol.last_updated=1797909407n;
      protocolCell.outPoint.txHash="0x0a6c8ea5bd7341619d3307bfa13cd3e6ea5a70937ee785fbee0e453108a9e67a";
      protocolCell.cellOutput.capacity=154000000000n;
      protocolCell.outputData=ccc.hexFrom(ProtocolData.encode(protocol));
      actorCell.outPoint.txHash="0x5e65113430dc81b11474a6c1b3eeb5b0e55b5e1c66b1b06db75ecadacb6ae5ea";
      actorCell.cellOutput.capacity=656147440378n;
    }
    const scope={...f.scope,protocolCell,protocol};
    const updated={...protocol,campaigns_approved:[...protocol.campaigns_approved,campaignId],last_updated:reopen?1797935100n:1797909600n};
    const plan:AdminCampaignApprovalPlan={campaignId,campaignTitle:reopen?"CKBoost QA · D04 reopen 1222":"CKBoost QA · D08 two-step claims 1222",
      actorLockHash:scope.lockHash,protocolHash:scope.protocolHash,updated,
      protocolOutPoint:protocolCell.outPoint.txHash+":0",protocolDataHash:ccc.hashCkb(protocolCell.outputData),
      campaignOutPoint:target.txHash+":0",campaignDataHash:reopen?"0xe395ac69ab42bd9dcba79467fa77483f3613cc93ad2d48928b89d1879a0b63e4":"0x3779816e734e5b499b1e5040df641aa2c4ce07820b65b4e330ae86e6df8dc664"};
    const tx=ccc.Transaction.from({
      inputs:[protocolCell,actorCell].map(cell=>({previousOutput:cell.outPoint})),
      cellDeps:[{outPoint:target,depType:"code"}],
      outputs:[{...protocolCell.cellOutput,capacity:protocolCell.cellOutput.capacity+3200000000n},{capacity:actorCell.cellOutput.capacity-3200000000n-(reopen?45000n:44500n),lock:f.lock}],
      outputsData:[ccc.hexFrom(ProtocolData.encode(updated)),"0x"],
    });
    const saved={...receipt,campaignId,transactionHash:tx.hash()};
    return {tx,saved,plan,scope,registry,target,actorCell,campaignId};
  }
  it.each([false,true])("uses only the reviewed change and registry and appends the chosen campaign (reopen %s)",async reopen=>{
    const {tx,saved,scope,plan,registry,target,actorCell,campaignId}=claimsFixture(reopen);
    expect(await readDecisionCells(scope,registry.outPoint,campaignId)).toBe(actorCell);
    expect(()=>assertQaApprovalBody(tx,scope,registry.outPoint,target,plan)).not.toThrow();
    expect(()=>assertRecordedQaApproval(tx,saved)).not.toThrow();
    expect(qaDecision({...scope,network:"mainnet"},campaignId)).toBe(false);
    expect(qaDecision({...scope,protocolHash:target.txHash},campaignId)).toBe(false);
    expect(isFailedQaAttempt(saved)).toBe(false);
    expect(qaRejectionCheck(scope,campaignId,registry,registry.cellOutput,"0x",target)).toBeDefined();
    await expect(readDecisionCells(scope,target,campaignId)).rejects.toThrow(/registry/);
    actorCell.cellOutput.capacity--;
    await expect(readDecisionCells(scope,registry.outPoint,campaignId)).rejects.toThrow(/funding/);
  });
  it.each(["wrong input","expired head","no target","registry dep","high fee","recipient"])("blocks %s on approval and receipt verification",key=>{
   for(const reopen of [false,true]){
    const {tx,saved,scope,plan,registry,target}=claimsFixture(reopen);
    if(key==="wrong input")tx.inputs[1].previousOutput=funding.outPoint;
    if(key==="expired head")tx.inputs[0].previousOutput=registry.outPoint;
    if(key==="no target")tx.cellDeps=[];
    if(key==="registry dep")tx.addCellDeps({outPoint:registry.outPoint,depType:"code"});
    if(key==="high fee")tx.outputs[1].capacity-=1000000n;
    if(key==="recipient")tx.outputs[1].lock=scope.protocolCell.cellOutput.lock;
    expect(()=>assertQaApprovalBody(tx,scope,registry.outPoint,target,plan)).toThrow();
    expect(()=>assertRecordedQaApproval(tx,saved)).toThrow();
   }
  });
  it("restricts the new three-admin head to its reviewed signer, protocol, and target",()=>{
    const {scope,plan,registry,target,tx}=claimsFixture(true);
    const admins=scope.protocol.protocol_config.admin_lock_hash_vec;
    expect(plan.protocolDataHash).toBe("0x150563c8e126499c3913886d424a682dde783f14f00ce7cde1e11cef4b189387");
    for (const other of admins.slice(1)) expect(()=>qaDecision({...scope,lockHash:ccc.hexFrom(other)},plan.campaignId)).toThrow();
    expect(()=>assertQaApprovalBody(tx,scope,registry.outPoint,target,{...plan,campaignDataHash:target.txHash})).toThrow(/campaign/);
    expect(()=>qaRejectionCheck(scope,plan.campaignId,registry,registry.cellOutput,"0x",funding.outPoint)).toThrow(/campaign/);
    [admins[1],admins[2]]=[admins[2],admins[1]];
    expect(()=>qaDecision(scope,plan.campaignId)).toThrow();
    admins.pop();
    expect(()=>qaDecision(scope,plan.campaignId)).toThrow();
  });
  it("does not accept a replacement campaign even if the plan references it",()=>{
    const {tx,scope,plan,registry,target}=claimsFixture();
    expect(()=>assertQaApprovalBody(tx,scope,registry.outPoint,target,{...plan,campaignDataHash:target.txHash})).toThrow(/campaign/);
    expect(()=>qaRejectionCheck(scope,plan.campaignId,registry,registry.cellOutput,"0x",funding.outPoint)).toThrow(/campaign/);
    scope.protocolCell.outputData="0x";
    expect(()=>qaDecision(scope,plan.campaignId)).toThrow(/head/);
  });
});

describe("R142",()=>{
  it("binds the two outputs of the confirmed R138 parent and cannot archive R142 as the diagnosed R134 failure",async()=>{
    const f=qaApprovalFixture();
    expect(f.protocolCell.outPoint.txHash).toBe("0xa6dc7bdf9953eac98e218dd45564f413d9ff5ea68c44d900d73e64b5526ae8dc");
    expect(ccc.hashCkb(f.protocolCell.outputData)).toBe("0xde693283c38a3f3831d4651a51bd00ea89d2c67065b6858dc1540b7dbbaa86ef");
    expect(f.actorCell.outPoint.eq({txHash:f.protocolCell.outPoint.txHash,index:1})).toBe(true);
    expect(f.actorCell.cellOutput.capacity).toBe(15599955276n);
    expect(await readDecisionCells(f.scope,f.registry.outPoint,f.campaignId)).toBe(f.actorCell);
    const env=jest.replaceProperty(process,"env",{...process.env,NODE_ENV:"development"});
    try {
      expect(isFailedQaAttempt({...receipt,campaignId:f.campaignId})).toBe(false);
    } finally {env.restore();}
    expect(qaDecision({...f.scope,network:"mainnet"},f.campaignId)).toBe(false);
    expect(qaDecision(f.scope,f.registry.outPoint.txHash)).toBe(false);
  });
  it.each(["outpoint","data","admin","capacity","type","lock","spent","live protocol","runtime"])("refuses a changed %s before deciding",async key=>{
    const f=qaApprovalFixture();
    if(key==="outpoint") f.scope.protocolCell.outPoint.index=1n;
    if(key==="data") f.scope.protocolCell.outputData="0x";
    if(key==="admin") f.scope.protocol.protocol_config.admin_lock_hash_vec.push(f.targetLock.hash());
    if(key==="capacity") f.actorCell.cellOutput.capacity--;
    if(key==="type") f.actorCell.cellOutput.type=f.lock;
    if(key==="lock") f.actorCell.cellOutput.lock=f.targetLock;
    if(key==="spent") f.live.mockResolvedValueOnce(f.registry).mockResolvedValueOnce(undefined);
    if(key==="live protocol") f.live.mockResolvedValueOnce(f.registry).mockResolvedValueOnce(f.actorCell).mockResolvedValueOnce(undefined);
    if(key==="runtime") f.client.url="https://invalid.example";
    await expect(readDecisionCells(f.scope,f.registry.outPoint,f.campaignId)).rejects.toThrow();
  });
  it.each(["fee","extra input","recipient","campaign","registry","shared input","extra output","target"])("checks approval %s before signing and submission",key=>{
    const f=qaApprovalFixture(),tx=f.transaction();
    const plan=makeAdminCampaignApprovalPlan(f.scope,f.campaign,f.now);
    const check=()=>assertQaApprovalBody(tx,f.scope,f.registry.outPoint,f.campaignCell.outPoint,plan);
    expect(check).not.toThrow();
    const saved={...receipt,campaignId:f.campaignId,transactionHash:tx.hash()};
    expect(()=>assertRecordedQaApproval(tx,saved)).not.toThrow();
    if(key==="fee") tx.outputs[1].capacity-=1000000n;
    if(key==="extra input") tx.addInput(f.registry);
    if(key==="recipient") tx.outputs[1].lock=f.targetLock;
    if(key==="campaign") tx.outputsData[0]=f.scope.protocolCell.outputData;
    if(key==="registry") tx.addCellDeps({outPoint:f.registry.outPoint,depType:"code"});
    if(key==="shared input") tx.inputs[1].previousOutput=funding.outPoint;
    if(key==="extra output") tx.addOutput({lock:f.lock,capacity:8000000000n},"0x");
    if(key==="target") tx.cellDeps=[];
    expect(check).toThrow();
  });
  it.each(["fee","wrong lock","typed funds","data","shared input","registry","no dep","duplicate"])("guards rejection storage, fee and shared input against %s changes",async key=>{
    const f=qaApprovalFixture();
    const extra=funding.clone(), registry=f.registry, output=registry.cellOutput.clone();
    output.capacity+=20000000000n;
    const tx=ccc.Transaction.from({
      inputs:[registry,f.actorCell,extra].map(c=>({previousOutput:c.outPoint})),
      cellDeps:[f.protocolCell,f.campaignCell].map(c=>({outPoint:c.outPoint,depType:"code"})),
      outputs:[output,{lock:f.lock,capacity:f.actorCell.cellOutput.capacity+extra.cellOutput.capacity-20000000000n-50000n}],
      outputsData:["0x12","0x"],
    });
    const check=qaRejectionCheck(f.scope,f.campaignId,registry,output,"0x12",f.campaignCell.outPoint)!;
    f.live.mockResolvedValue(extra);
    await expect(check(tx)).resolves.toBeUndefined();
    if(key==="fee") tx.outputs[1].capacity-=1000000n;
    if(key==="wrong lock") extra.cellOutput.lock=f.targetLock;
    if(key==="typed funds") extra.cellOutput.type=f.lock;
    if(key==="data") extra.outputData="0x12";
    if(key==="shared input") tx.inputs.splice(1,1);
    if(key==="registry") tx.outputsData[0]="0x00";
    if(key==="no dep") tx.cellDeps=[];
    if(key==="duplicate") tx.addInput(extra);
    await expect(check(tx)).rejects.toThrow();
  });
});
