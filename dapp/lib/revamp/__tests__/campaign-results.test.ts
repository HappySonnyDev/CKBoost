import {ccc} from "@ckb-ccc/connector-react";
import {ConnectedTypeID, ProtocolData, UserData} from "ssri-ckboost/types";
import type {CampaignDisplay} from "@/lib/utils/campaign-utils";
import {readCampaignResults} from "../campaign-results";
import {rewardWorkflowPoolScript, workflowOperatorLock} from "../reward-workflow-code";
import {encodeRewardWorkflow, type WorkflowState} from "../reward-workflow-codec";
import {QA_UDT_TYPE_SCRIPT} from "../qa-udt-setup";
import {CKB, h, rewardQaFixture} from "./reward-qa.fixture";

let mockRuntime: ReturnType<typeof rewardQaFixture>["runtime"];
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime}));
jest.mock("@/lib/ckb/protocol-cells",()=>({fetchProtocolCell:jest.fn()}));
jest.mock("@/lib/ckb/campaign-cells",()=>({fetchCampaignByTypeId:jest.fn()}));
jest.mock("@/lib/pending-transactions",()=>({registerPendingTransaction:jest.fn()}));
jest.mock("../reward-workflow-code",()=>({...jest.requireActual("../reward-workflow-code"),readConfirmedRewardWorkflowCode:jest.fn()}));

const original=process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
beforeEach(()=>{process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA="1";});
afterEach(()=>{
  if (original===undefined) delete process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
  else process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA=original;
});

function fixture(issue="") {
  const f=rewardQaFixture(workflowOperatorLock());
  mockRuntime=f.runtime;
  const {client,campaignCell,campaignId,protocolCell,actor}=f;
  const protocol=f.snapshot.protocolData;
  protocol.campaigns_approved=[campaignId];
  protocolCell.outputData=ccc.hexFrom(ProtocolData.encode(protocol));
  const campaign={...f.data,typeId:campaignId,cell:campaignCell} as unknown as CampaignDisplay;
  const script=rewardWorkflowPoolScript(campaignCell.cellOutput.type!),user=h(321);
  const codes=protocol.protocol_config.script_code_hashes;
  const points=ccc.Script.from({codeHash:codes.ckb_boost_points_udt_type_code_hash,hashType:"type",args:f.runtime.protocol.typeHash});
  const qaudt=ccc.Script.from(QA_UDT_TYPE_SCRIPT);
  const state:WorkflowState={
    owner:f.actorHash,revision:4n,concluded:true,reviewers:[],
    assets:["0x",ccc.hexFrom(qaudt.toBytes()),ccc.hexFrom(points.toBytes())],
    quotas:[{quest:1,balances:[0n,issue==="mixed pool"?1n:0n,15n]}],
    awards:[{quest:1,user,rank:1,amounts:[0n,0n,15n],claimed:issue==="claimed",
      mainnetCkb:issue==="external prize"?CKB:0n,lock:ccc.hexFrom(actor.toBytes())}],
  };
  const before=ccc.Transaction.from({outputs:[{lock:script,type:script,capacity:1000n*CKB}],
    outputsData:[encodeRewardWorkflow({...state, concluded:false,revision:3n,awards:[]})]});
  const parent=ccc.Transaction.from({inputs:[{previousOutput:{txHash:before.hash(),index:0}}],
    outputs:[{lock:script,type:script,capacity:1000n*CKB}],
    outputsData:[encodeRewardWorkflow(state)]});
  const pool=ccc.Cell.from({outPoint:{txHash:parent.hash(),index:0},cellOutput:parent.outputs[0],outputData:parent.outputsData[0]});
  const escrow=ccc.Cell.from({outPoint:{txHash:h(55),index:1},cellOutput:{capacity:300n*CKB,lock:script,
    type:issue==="wrong token"?qaudt:points},outputData:ccc.hexFrom(ccc.numToBytes(issue==="short escrow"?14n:15n,16))});
  const type={codeHash:codes.ckb_boost_user_type_code_hash,hashType:"type" as const,
    args:ccc.hexFrom(ConnectedTypeID.encode({type_id:user,connected_key:f.runtime.protocol.typeHash}))};
  const lock=actor.clone();
  if (issue==="profile moved") lock.args="0x12";
  const profile=ccc.Cell.from({outPoint:{txHash:user,index:0},cellOutput:{type,lock,capacity:1000n*CKB},
    outputData:ccc.hexFrom(UserData.encode({verification_data:{telegram_personal_chat_id:0,identity_verification_data:"0x"},
      total_points_earned:0,last_activity_timestamp:1,submission_records:[],profile_data:[],last_bonus_streak_at:0}))});
  const cells=[pool,escrow,...(issue==="profile missing"?[]:[profile])];
  for (const cell of cells) f.lives.set(f.point(cell.outPoint),cell);
  Object.assign(client,{
    getTransactionNoCache:async(hash:ccc.Hex)=>{
      if (hash===before.hash()) {
        if (issue==="pruned") throw Error("History unavailable");
        return {transaction:before,status:"committed",blockHash:h(89),blockNumber:99n};
      }
      return {transaction:parent,status:"committed",blockHash:h(90),blockNumber:100n};
    },
    getHeaderByNumberNoCache:async()=>({hash:h(90),number:100n,timestamp:1797747443000n}),getTipHeader:async()=>({number:105n}),
    findCells:async function*(key:{scriptType:"type"|"lock";script:ccc.ScriptLike}){
      for (const cell of cells) if (cell.cellOutput[key.scriptType]?.eq(key.script)) yield cell;
    },
  });
  return {campaignId,user,lockHash:f.actorHash,read:()=>readCampaignResults(client,protocolCell,campaign,()=>true)};
}

it("offers a verified single-asset Points claim without adding the bonus to quest rankings",async()=>{
  const f=fixture(),results=await f.read();
  expect(results?.publishedAt).toBe(1797747443000);
  expect(results?.groups[0].winners[0]).toMatchObject({id:f.user,awards:["15 Points"],claimed:false,
    pointsClaim:{campaignId:f.campaignId,lockHash:f.lockHash}});
  expect(results?.rankings[0]).toMatchObject({id:f.user,points:7n});
});

it("keeps a verified claim available when the publication history is pruned",async()=>{
  const results=await fixture("pruned").read();
  expect(results?.publishedAt).toBeUndefined();
  expect(results?.groups[0].winners[0].pointsClaim).toBeDefined();
});

it("preserves the independent declaration without hiding the verified Points claim or changing rank",async()=>{
  const f=fixture("external prize"),results=await f.read();
  expect(results?.groups[0].winners[0]).toMatchObject({id:f.user,awards:["15 Points"],outside:"1 CKB",
    pointsClaim:{campaignId:f.campaignId,lockHash:f.lockHash}});
  expect(results?.rankings[0].points).toBe(7n);
});

it.each(["claimed","mixed pool","wrong token","short escrow","profile moved","profile missing"])(
  "keeps the rankings but suppresses the claim link for %s",async issue=>{
    const results=await fixture(issue).read();
    expect(results?.groups[0].winners[0].awards).toEqual(["15 Points"]);
    expect(results?.groups[0].winners[0].pointsClaim).toBeUndefined();
    expect(results?.rankings[0].points).toBe(7n);
  });

it("does not enable the results workflow outside isolated QA",async()=>{
  process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA="0";
  expect(await fixture().read()).toBeNull();
});
