/**
 * @jest-environment jsdom
 * @jest-environment-options {"url":"http://localhost:9014/revamp/admin/campaigns"}
 */
import {ccc} from "@ckb-ccc/connector-react";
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
