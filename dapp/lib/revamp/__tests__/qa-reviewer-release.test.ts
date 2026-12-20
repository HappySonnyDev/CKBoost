/** @jest-environment node */
import fs from "node:fs";
import {ccc} from "@ckb-ccc/connector-react";
import {reviewReviewerRelease, reviewerRelease, validateReviewerRelease, REVIEWER_RELEASE as pin} from "../qa-reviewer-release";
import {readCreationAuthorization} from "../creation-authorization";
import {workflowOperatorLock} from "../reward-workflow-code";
import {rewardQaFixture,h} from "./reward-qa.fixture";

let mockRuntime:unknown;
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime}));
jest.mock("@/lib/ckb/protocol-cells",()=>({fetchProtocolCell:jest.fn()}));
jest.mock("@/lib/ckb/campaign-cells",()=>({fetchCampaignByTypeId:jest.fn()}));
jest.mock("../creation-authorization",()=>({...jest.requireActual("../creation-authorization"),readCreationAuthorization:jest.fn()}));
jest.mock("@/lib/pending-transactions",()=>({registerPendingTransaction:jest.fn()}));
const bytes=fs.readFileSync("public/qa/reward-workflow/v2.elf");
function setup(){
  const f=rewardQaFixture(workflowOperatorLock());
  mockRuntime={...f.runtime,revisionHash:"0x84c87f15bb874c15a8f0596823ad835238cbd861b746da2b9b0fbf0b5c6b3b44"};
  f.snapshot.capabilities.roles.admin=true;
  f.snapshot.campaignCell=undefined;
  f.snapshot.campaignData=undefined;
  f.snapshot.campaignTypeId=undefined;
  jest.mocked(readCreationAuthorization).mockResolvedValue(f.snapshot);
  const funds=ccc.Cell.from({outPoint:pin.input,cellOutput:{capacity:pin.inputCapacity,lock:workflowOperatorLock()},outputData:"0x"});
  f.lives.set(f.point(pin.input),funds);
  const known=jest.fn(async()=>undefined as unknown);
  Object.assign(f.client,{url:"https://testnet.ckbapp.dev/",getTransactionNoCache:known,
    getHeaderByNumberNoCache:async()=>({hash:"0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606"})});
  const review=(code=bytes)=>reviewReviewerRelease(f.signer,()=>true,f.storage,code);
  return {...f,known,review,funds};
}
test("a single plain QA input creates just a new code cell and returns the precise change to the same wallet",async()=>{
  const f=setup();
  const review=await f.review();
  const {tx}=validateReviewerRelease(review);
  expect(tx.inputs).toHaveLength(1);
  expect(tx.inputs[0].previousOutput.eq(pin.input)).toBe(true);
  expect(tx.outputs).toHaveLength(2);
  expect(tx.outputs.every(o=>o.lock.eq(workflowOperatorLock()))).toBe(true);
  expect(tx.outputs[1].type).toBeFalsy();
  expect(tx.outputs[1].capacity).toBe(732747657496n);
  expect(tx.outputs[0].capacity).toBe(6524000000000n);
  expect(pin.inputCapacity-tx.getOutputsCapacity()).toBe(200000n);
  expect(tx.hash()).toBe("0x799560787b91aeaf58b867c4a44809033e727bdeb852a8c64accf5837dd934b5");
  expect(ccc.hashCkb(tx.outputsData[0])).toBe(pin.codeHash);
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
  expect(f.values.size).toBe(0);
});
test.each(["network","genesis","profile","origin","owner","admin","code","spent","known","typed","balance"])(
  "blocks a changed %s before the wallet",async reason=>{
    const f=setup();
    const code=Buffer.from(bytes);
    if(reason==="network")Object.assign(f.client,{addressPrefix:"ckb"});
    if(reason==="genesis")Object.assign(f.client,{getHeaderByNumberNoCache:async()=>({hash:h(7)})});
    if(reason==="profile")mockRuntime=null;
    if(reason==="origin")Object.assign(f.client,{url:"https://example.test"});
    if(reason==="owner")Object.assign(f.signer,{getRecommendedAddressObj:async()=>({script:ccc.Script.from({...workflowOperatorLock(),args:"0x"})})});
    if(reason==="admin")f.snapshot.capabilities.roles.admin=false;
    if(reason==="code")code[code.length-1]^=1;
    if(reason==="spent")f.lives.delete(f.point(pin.input));
    if(reason==="known")f.known.mockResolvedValue({status:"pending"});
    if(reason==="typed")f.funds.cellOutput.type=workflowOperatorLock();
    if(reason==="balance")f.funds.cellOutput.capacity-=1n;
    await expect(f.review(code)).rejects.toThrow();
    expect(f.signOnly).not.toHaveBeenCalled();
    expect(f.rawSend).not.toHaveBeenCalled();
  });
test("repeat checks before signing reject a changed fee, output or a transaction seen by the node",async()=>{
  const f=setup(),review=await f.review();
  const {tx}=validateReviewerRelease(review);
  tx.outputs[1].capacity--;
  expect(()=>validateReviewerRelease({...review,transactionHex:ccc.hexFrom(tx.toBytes())})).toThrow();
  expect(()=>validateReviewerRelease({...review,feeShannons:"0"})).toThrow();
  f.known.mockResolvedValue({status:"committed"});
  await expect(reviewerRelease.sign(f.signer,review,()=>true,f.storage)).rejects.toThrow();
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
});
test("resuming an unverifiable signature keeps the receipt without broadcasting",async()=>{
  const f=setup(),review=await f.review();
  // The fixture returns an unchanged placeholder witness, never a valid signature.
  const saved=await reviewerRelease.sign(f.signer,review,()=>true,f.storage);
  const load=()=>reviewerRelease.read(review.campaignTypeId,review.actorLockHash,{...f.storage});
  expect(load()).toEqual(saved);
  await expect(reviewerRelease.broadcast(f.signer,review.campaignTypeId,review.actorLockHash,()=>true,f.storage)).rejects.toThrow();
  expect(load()).toEqual(saved);
  await expect(reviewerRelease.sign(f.signer,review,()=>true,f.storage)).rejects.toThrow(/already saved/);
  expect(f.signOnly).toHaveBeenCalledTimes(1);
  expect(f.rawSend).not.toHaveBeenCalled();
});
test("confirmation requires six canonical blocks, exact witness and a live code output",async()=>{
  const f=setup(),review=await f.review(),{tx}=validateReviewerRelease(review);
  const receipt={...review,schema:"ckboost-qa-reviewer-receipt/v2",phase:"broadcast-attempted"} as const;
  const confirm=()=>reviewerRelease.confirmation(f.client,receipt);
  const outPoint={txHash:pin.transactionHash,index:0};
  f.known.mockResolvedValue({status:"committed",transaction:tx,blockHash:h(60),blockNumber:60n});
  let tip=64n,canonical=h(60);
  Object.assign(f.client,{getTipHeader:async()=>({number:tip}),getHeaderByNumberNoCache:async()=>({hash:canonical})});
  f.lives.set(f.point(outPoint),ccc.Cell.from({outPoint,cellOutput:tx.outputs[0],outputData:tx.outputsData[0]}));
  await expect(confirm()).resolves.toEqual({status:"pending",confirmations:5});
  tip=65n;
  await expect(confirm()).resolves.toEqual({status:"confirmed",confirmations:6});
  canonical=h(61);
  await expect(confirm()).resolves.toMatchObject({status:"unknown"});
  canonical=h(60);
  f.lives.delete(f.point(outPoint));
  await expect(confirm()).rejects.toThrow(/not live/);
  tx.witnesses[0]="0x";
  await expect(confirm()).rejects.toThrow(/exact signed bytes/);
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
});
