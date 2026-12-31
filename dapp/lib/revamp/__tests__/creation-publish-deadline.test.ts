import {ccc} from "@ckb-ccc/connector-react";
import {CampaignData, ProtocolData, type CampaignDataLike} from "ssri-ckboost/types";
import {fetchProtocolCell} from "@/lib/ckb/protocol-cells";
import {fetchCampaignByTypeId} from "@/lib/ckb/campaign-cells";
import {createCreationCampaignService} from "../creation-service";
import {creationFromCampaign, newCreationQuest} from "../creation-model";
import {publishCreation} from "../creation-publish";
import unranked from "@/config/reward-workflow-unranked-test.json";
import {h, rewardQaFixture} from "./reward-qa.fixture";
import {rewardWorkflowPoolScript} from "../reward-workflow-code";
import {encodeRewardWorkflow} from "../reward-workflow-codec";

let mockRuntime: ReturnType<typeof rewardQaFixture>["runtime"];
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core"),ssri:{ExecutorJsonRpc:jest.fn()}}));
jest.mock("ssri-ckboost",()=>({Campaign:jest.fn()}),{virtual:true});
jest.mock("../../../../packages/ssri-ckboost/dist",()=>({Campaign:jest.fn()}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime}));
jest.mock("@/lib/ckb/deployment-manager",()=>({deploymentManager:{
  getCurrentNetwork:()=>"testnet", getContractOutPoint:()=>({txHash:"code",index:0}),
  getContractCodeHash:()=>mockRuntime.current.testnet.ckboostCampaignType!.typeHash,
}}));
jest.mock("@/lib/ckb/protocol-cells",()=>({fetchProtocolCell:jest.fn()}));
jest.mock("@/lib/ckb/campaign-cells",()=>({fetchCampaignByTypeId:jest.fn()}));
jest.mock("@/lib/pending-transactions",()=>({registerPendingTransaction:jest.fn()}));
jest.mock("../creation-service",()=>({createCreationCampaignService:jest.fn()}));

function setup(status=4){
  const f=rewardQaFixture();
  mockRuntime=f.runtime;
  f.data.status=status;
  const quest=f.data.quests[0];
  quest.metadata.long_description="Original quest";
  f.data.quests.push({...quest,quest_id:2,completion_deadline:1_999_999_999},{...quest,quest_id:3,completion_deadline:0});
  f.campaignCell.outputData=ccc.hexFrom(CampaignData.encode(f.data));
  const model=creationFromCampaign(f.data,"Independent QA",f.data.quests,"Asia/Shanghai");
  jest.mocked(fetchProtocolCell).mockResolvedValue(f.protocolCell);
  jest.mocked(fetchCampaignByTypeId).mockResolvedValue(f.campaignCell);
  const updateCampaign=jest.fn().mockResolvedValue(f.campaignCell.outPoint.txHash);
  jest.mocked(createCreationCampaignService).mockReturnValue({updateCampaign} as never);
  const input={model,signer:f.signer,expectedSignerLockHash:f.actorHash,campaignTypeId:f.campaignId,
    isCurrentAccount:()=>true,storeContent:jest.fn(async()=>"nevent1stored"),onStage:jest.fn()};
  return {input,updateCampaign,quest,f};
}

beforeEach(()=>{jest.clearAllMocks();jest.spyOn(Date,"now").mockReturnValue(1_800_000_000_000);});
afterEach(()=>jest.restoreAllMocks());

function mixedReopen(early = false){
  const {input, f}=setup();
  if (early) {
    jest.mocked(Date.now).mockReturnValue((2_000_000_000 - 46 * 3600) * 1000);
    f.campaignId = input.campaignTypeId = unranked.campaignTypeId as ccc.Hex;
    f.campaignCell.cellOutput.type = ccc.Script.fromBytes(unranked.campaignType);
  } else jest.mocked(Date.now).mockReturnValue(2_000_000_001_000);
  f.snapshot.protocolData.campaigns_approved=[f.campaignId];
  f.protocolCell.outputData=ccc.hexFrom(ProtocolData.encode(f.snapshot.protocolData));
  input.model.title="Edited and reopened";
  input.model.end="2034-01-01T10:00";
  const script=rewardWorkflowPoolScript(f.campaignCell.cellOutput.type!);
  const pool=ccc.Cell.from({outPoint:{txHash:h(90),index:0},
    cellOutput:{capacity:1000n*100_000_000n,type:script,lock:script},outputData:encodeRewardWorkflow({
      owner:f.actorHash,revision:1n,concluded:true,assets:["0x"],quotas:[{quest:1,balances:[0n]}],reviewers:[],awards:[],
    })});
  f.lives.set(f.point(pool.outPoint),pool);
  const cells:ccc.Cell[]=[];
  Object.assign(f.client,{url:f.runtime.rpcUrl,findCellsPagedNoCache:async()=>({cells,lastCursor:"0x"})});
  jest.mocked(createCreationCampaignService).mockImplementation(signer=>({
    updateCampaign:async(data:CampaignDataLike)=>signer.sendTransaction(f.txFor(data)),
  } as never));
  return {input,f,conclude:()=>cells.push(pool)};
}

test("a combined title edit and active deadline extension cannot bypass published QA results", async () => {
  const {input, f, conclude} = mixedReopen(true);
  conclude();
  await expect(publishCreation(input)).rejects.toThrow(/changes are locked/);
  expect(input.storeContent).not.toHaveBeenCalled();
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
});

test.each(["before editing","during storage","during signing"])("combined edits respect QA results concluded %s",async stage=>{
  const {input,f,conclude}=mixedReopen();
  if(stage==="before editing")conclude();
  if(stage==="during storage")input.storeContent.mockImplementationOnce(async()=>{conclude();return "nevent1stored";});
  if(stage==="during signing")f.signOnly.mockImplementationOnce(async tx=>{conclude();return tx;});
  await expect(publishCreation(input)).rejects.toThrow(/pool is concluded/);
  if(stage==="before editing")expect(input.storeContent).not.toHaveBeenCalled();
  expect(f.signOnly).toHaveBeenCalledTimes(stage==="during signing"?1:0);
  expect(f.rawSend).not.toHaveBeenCalled();
});

test("an expired approved QA campaign with no pool can still be edited and reopened together",async()=>{
  const {input,f}=mixedReopen();
  await publishCreation(input);
  expect(f.rawSend).toHaveBeenCalledTimes(1);
  const tx=ccc.Transaction.from(f.rawSend.mock.calls[0][0]);
  const edited=CampaignData.decode(tx.outputsData[0]);
  expect(edited.metadata.title).toBe(input.model.title);
  expect(edited.quests[0].completion_deadline).toBe(edited.ending_time);
});

test("extending in the editor follows the live QA campaign deadline by quest ID and preserves separate deadlines",async()=>{
  const {input,updateCampaign,quest}=setup();
  input.model.end="2034-01-01T10:00";
  input.model.quests.reverse();
  input.model.quests.push({...newCreationQuest(4),title:"New quest"});
  await publishCreation(input);
  const sent=CampaignData.decode(CampaignData.encode(updateCampaign.mock.calls[0][0] as CampaignDataLike));
  const end=BigInt(Date.parse("2034-01-01T02:00:00Z")/1000);
  expect(sent.ending_time).toBe(end);
  expect(sent.quests.map(q=>[Number(q.quest_id),q.completion_deadline])).toEqual([[3,0n],[2,1_999_999_999n],[1,end],[4,end]]);
  expect(sent.quests[2].accepted_submission_user_type_ids).toEqual(quest.accepted_submission_user_type_ids);
  expect(Number(sent.quests[2].completion_count)).toBe(2);
  expect(quest.completion_deadline).toBe(2_000_000_000);
});

test.each(["", "2033-01-01T10:00"])("an unrelated edit or shorter end (%s) keeps the original quest deadlines",async end=>{
  const {input,updateCampaign}=setup();
  input.model.title="Edited";
  if(end)input.model.end=end;
  await publishCreation(input);
  const sent=updateCampaign.mock.calls[0][0] as CampaignDataLike;
  expect(sent.quests.map(q=>q.completion_deadline)).toEqual([2_000_000_000n,1_999_999_999n,0n]);
});

test.each(["concluded","different profile"])("rejects a QA extension before storage or signing for %s",async reason=>{
  const {input,updateCampaign}=setup(reason==="concluded"?5:4);
  if(reason==="different profile")mockRuntime={...mockRuntime,profileHash:ccc.hashCkb("0x")};
  input.model.end="2034-01-01T10:00";
  await expect(publishCreation(input)).rejects.toThrow(reason==="concluded"?/concluded/:/exact independent/);
  expect(input.storeContent).not.toHaveBeenCalled();
  expect(updateCampaign).not.toHaveBeenCalled();
});
