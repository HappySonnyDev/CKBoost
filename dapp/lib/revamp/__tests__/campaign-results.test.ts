import {ccc} from "@ckb-ccc/connector-react";
import {QueryClient} from "@tanstack/react-query";
import {ConnectedTypeID, ProtocolData, UserData} from "ssri-ckboost/types";
import type {CampaignDisplay} from "@/lib/utils/campaign-utils";
import {readCampaignResults,readPublishedPool} from "../campaign-results";
import {readCreationAuthorization} from "../creation-authorization";
import {makeProfileReadScope} from "../profile-model";
import {readProfileWinnerBonuses} from "../profile-winner-bonuses";
import {readConfirmedRewardWorkflowCode,rewardWorkflowPoolScript, workflowOperatorLock} from "../reward-workflow-code";
import {encodeRewardWorkflow, type WorkflowState} from "../reward-workflow-codec";
import {QA_UDT_TYPE_SCRIPT} from "../qa-udt-setup";
import {CKB, h, rewardQaFixture} from "./reward-qa.fixture";

let mockRuntime: ReturnType<typeof rewardQaFixture>["runtime"];
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime}));
jest.mock("@/lib/ckb/protocol-cells",()=>({fetchProtocolCell:jest.fn()}));
jest.mock("@/lib/ckb/campaign-cells",()=>({fetchCampaignByTypeId:jest.fn()}));
jest.mock("@/lib/pending-transactions",()=>({registerPendingTransaction:jest.fn()}));
jest.mock("../creation-authorization",()=>({...jest.requireActual("../creation-authorization"),readCreationAuthorization:jest.fn()}));
jest.mock("../reward-workflow-code",()=>({...jest.requireActual("../reward-workflow-code"),readConfirmedRewardWorkflowCode:jest.fn()}));

const original=process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
beforeEach(()=>{process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA="1";});
afterEach(()=>{
  if (original===undefined) delete process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
  else process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA=original;
});

function fixture(issue="",asset:"points"|"native"|"qaudt"="points") {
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
  const amounts=asset==="points"?[0n,0n,15n]:asset==="native"?[CKB,0n]:[0n,15n];
  if (issue==="unused Points") amounts.push(0n);
  if (issue==="external only") amounts.fill(0n);
  const balances=[...amounts];
  if (issue==="mixed pool") balances[asset==="qaudt"?0:1]=1n;
  const frozen=actor.clone();
  if (issue==="unsupported lock") frozen.args="0x12";
  const state:WorkflowState={
    owner:f.actorHash,revision:4n,concluded:true,reviewers:[],
    assets:["0x",ccc.hexFrom(qaudt.toBytes()),...(amounts.length===3?[ccc.hexFrom(points.toBytes())]:[])],
    quotas:[{quest:1,balances}],
    awards:[{quest:1,user,rank:1,amounts,claimed:issue==="claimed",
      mainnetCkb:issue.startsWith("external")?CKB:0n,lock:ccc.hexFrom(frozen.toBytes())}],
  };
  const data=encodeRewardWorkflow(state);
  const capacity=issue==="short pool"
    ? ccc.CellOutput.from({lock:script,type:script},data).capacity+balances[0]-1n : 1000n*CKB;
  const before=ccc.Transaction.from({outputs:[{lock:script,type:script,capacity:1000n*CKB}],
    outputsData:[encodeRewardWorkflow({...state, concluded:false,revision:3n,awards:[]})]});
  const parent=ccc.Transaction.from({inputs:[{previousOutput:{txHash:before.hash(),index:0}}],
    outputs:[{lock:script,type:script,capacity}],outputsData:[data]});
  const pool=ccc.Cell.from({outPoint:{txHash:parent.hash(),index:0},cellOutput:parent.outputs[0],outputData:parent.outputsData[0]});
  const token=asset==="points"?points:qaudt;
  const escrow=ccc.Cell.from({outPoint:{txHash:h(55),index:1},cellOutput:{capacity:300n*CKB,lock:script,
    type:issue==="wrong token"?(token===points?qaudt:points):token},outputData:ccc.hexFrom(ccc.numToBytes(issue==="short escrow"?14n:15n,16))});
  if (issue==="short storage") escrow.cellOutput.capacity=CKB;
  const type={codeHash:codes.ckb_boost_user_type_code_hash,hashType:"type" as const,
    args:ccc.hexFrom(ConnectedTypeID.encode({type_id:user,connected_key:f.runtime.protocol.typeHash}))};
  const lock=frozen.clone();
  if (issue==="profile moved") lock.args="0x12";
  const profile=ccc.Cell.from({outPoint:{txHash:user,index:0},cellOutput:{type,lock,capacity:1000n*CKB},
    outputData:ccc.hexFrom(UserData.encode({verification_data:{telegram_personal_chat_id:0,identity_verification_data:"0x"},
      total_points_earned:0,last_activity_timestamp:1,submission_records:[],profile_data:[],last_bonus_streak_at:0}))});
  const hasEscrow=asset==="native"?issue==="unexpected token":issue!=="missing escrow";
  const cells=[pool,...(hasEscrow?[escrow]:[]),...(issue==="profile missing"?[]:[profile])];
  for (const cell of cells) f.lives.set(f.point(cell.outPoint),cell);
  if (issue==="stale escrow") f.lives.delete(f.point(escrow.outPoint));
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
  const address=ccc.Address.fromScript(actor,client);
  f.signer.getRecommendedAddressObj=async()=>address;
  jest.mocked(readCreationAuthorization).mockResolvedValue(f.snapshot);
  jest.mocked(readConfirmedRewardWorkflowCode).mockResolvedValue({cell:f.plain,confirmations:6});
  const scope=makeProfileReadScope({addressPrefix:"ckt"} as ccc.Client,protocolCell,address,"testnet");
  return {client,protocolCell,campaignCell,pool,campaignId,user,lockHash:f.actorHash,read:()=>readCampaignResults(client,protocolCell,campaign,()=>true),
    readBonuses:()=>readProfileWinnerBonuses(f.signer,scope,user,[campaignId,campaignId],()=>true),
    sign:f.signOnly,send:f.rawSend};
}

it("shares the list index and code proof but still checks each pool against the live chain",async()=>{
  const {client,protocolCell,campaignCell,campaignId,pool}=fixture();
  const cache=new QueryClient({defaultOptions:{queries:{gcTime:Infinity}}});
  const scan=jest.fn().mockResolvedValue({cells:[pool]});
  client.findCellsPagedNoCache=scan;
  const proof=jest.mocked(readConfirmedRewardWorkflowCode);
  proof.mockClear();
  const read=()=>readPublishedPool(client,protocolCell,campaignCell,campaignId,()=>true,cache);
  await expect(Promise.all([read(),read()])).resolves.toHaveLength(2);
  expect(scan).toHaveBeenCalledTimes(1);
  expect(proof).toHaveBeenCalledTimes(1);
  client.getCellLiveNoCache=async()=>undefined;
  await expect(read()).rejects.toThrow(/stale/);
  cache.clear();
});

it("falls back to the exact campaign reader when the shared index may be incomplete",async()=>{
  const {client,protocolCell,campaignCell,campaignId,pool}=fixture();
  const cache=new QueryClient({defaultOptions:{queries:{gcTime:Infinity}}});
  client.findCellsPagedNoCache=jest.fn().mockResolvedValue({cells:Array(128).fill(pool)});
  const exact=jest.spyOn(client,"findCells");
  await expect(readPublishedPool(client,protocolCell,campaignCell,campaignId,()=>true,cache)).resolves.toMatchObject({pool});
  expect(exact).toHaveBeenCalledTimes(1);
  cache.clear();
});

describe("profile winner routes",()=>{
  it.each(["native","points","qaudt"] as const)("shows the mainnet declaration separately from the verified %s claim",async asset=>{
    const f=fixture("external prize",asset);
    const route=asset==="native"?"claims":"token-claims?asset="+asset;
    expect(await f.readBonuses()).toEqual({incomplete:false,bonuses:[{
      id:f.campaignId,title:"QA campaign",rank:1,pending:false,mainnetCkb:CKB,
      href:"/revamp/rewards/qa/"+f.campaignId+"/"+route,
      native:asset==="native"?CKB:0n,points:asset==="points"?15n:0n,qaudt:asset==="qaudt"?15n:0n,
    }]});
    expect(f.sign).not.toHaveBeenCalled();
    expect(f.send).not.toHaveBeenCalled();
  });
  it.each(["short escrow","missing escrow","short storage","profile moved","profile missing",
    "external only","claimed","wrong token","unsupported lock","stale escrow","short pool","unexpected token"])
  ("does not expose a claim for %s",async issue=>{
    const f=fixture(issue,["short pool","unexpected token"].includes(issue)?"native":"points");
    expect((await f.readBonuses()).bonuses).toEqual([]);
    expect(f.sign).not.toHaveBeenCalled();
    expect(f.send).not.toHaveBeenCalled();
  });
});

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

describe.each(["native","qaudt"] as const)("%s results",asset=>{
  it.each(["no Points slot","unused Points","external prize"])("exposes only the verified payout route with %s",async issue=>{
    const f=fixture(issue,asset);
    const results=await f.read();
    const winner=results!.groups[0].winners[0];
    expect(winner).toMatchObject({id:f.user,awards:[asset==="native"?"1 tCKB":"15 QAUDT"],
      payoutClaim:{campaignId:f.campaignId,lockHash:f.lockHash,asset}});
    expect(winner.pointsClaim).toBeUndefined();
    expect(winner.outside).toBe(issue==="external prize"?"1 CKB":undefined);
    expect(results!.rankings[0].points).toBe(7n);
  });

  it.each(["claimed","external only","mixed pool","profile moved","profile missing","unsupported lock",
    ...(asset==="native"?["short pool","unexpected token"]:["wrong token","short escrow","stale escrow","missing escrow","short storage"])])(
    "keeps the rankings and closes all routes for %s",async issue=>{
      const results=await fixture(issue,asset).read();
      const winner=results!.groups[0].winners[0];
      expect(winner.payoutClaim).toBeUndefined();
      expect(winner.pointsClaim).toBeUndefined();
      expect(results!.rankings[0].points).toBe(7n);
    });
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
