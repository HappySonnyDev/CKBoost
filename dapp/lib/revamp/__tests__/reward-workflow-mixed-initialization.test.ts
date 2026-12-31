/** @jest-environment node */
import { ccc } from "@ckb-ccc/connector-react";
import { CampaignData, ProtocolData } from "ssri-ckboost/types";
import config from "@/config/reward-workflow-mixed-test.json";
import { CKB, h, rewardQaFixture } from "./reward-qa.fixture";
import {prepareWorkflowFunding, validateWorkflowFunding, workflowRewardContext} from "../reward-workflow-funding";
import { getCreationCapabilities, readCreationAuthorization } from "../creation-authorization";
import { encodeCampaignReviewers } from "../reviewer-access";
import { REWARD_WORKFLOW_OWNER } from "../reward-workflow-deployment";
import { assertMixedV2Pool, isMixedV2Campaign, isReviewerV2Campaign, mixedV2PointsScript, readMixedV2Pool, readConfirmedRewardWorkflowCode, workflowOperatorLock, workflowUnrankedOwner } from "../reward-workflow-code";
import { QA_D05_WIN_ADDRESS, QA_FIRST_WIN_ADDRESS } from "../qa-achievements-pins";
import { claimWorkflowAwards, concludeRewardWorkflow, encodeRewardWorkflow, fundWorkflowQuest, type WorkflowState } from "../reward-workflow-codec";
import {
  pointsInitialization, unrankedInitialization, reviewerInitialization, mixedInitialization as init,
  prepareWorkflowInitialization, validateWorkflowInitialization,
} from "../reward-workflow-initialization";

let mockRuntime: unknown;
import {assertCampaignMutable, assertCampaignResultsOpen, assertReviewerInvitationAcceptable, REVIEWER_CLOSE_READ_ONLY} from "../campaign-mutation";
jest.mock("@ckb-ccc/connector-react", () => ({ ccc: jest.requireActual("@ckb-ccc/core") }));
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({ getIsolatedRuntime: () => mockRuntime }));
jest.mock("@/lib/ckb/protocol-cells", () => ({ fetchProtocolCell: jest.fn() }));
jest.mock("@/lib/ckb/campaign-cells", () => ({ fetchCampaignByTypeId: jest.fn() }));
jest.mock("../creation-authorization", () => ({ ...jest.requireActual("../creation-authorization"), readCreationAuthorization: jest.fn() }));
jest.mock("../reward-workflow-code", () => ({ ...jest.requireActual("../reward-workflow-code"), readConfirmedRewardWorkflowCode: jest.fn() }));
jest.mock("@/lib/pending-transactions", () => ({ registerPendingTransaction: jest.fn() }));

const active = () => true;
const id = config.campaignTypeId;
function fixture() {
  const f = rewardQaFixture(workflowUnrankedOwner());
  mockRuntime = f.runtime;
  const { snapshot, protocolCell, campaignCell, plain, client, signer } = f;
  const protocol = snapshot.protocolData;
  protocol.campaigns_approved = [id];
  protocol.protocol_config.admin_lock_hash_vec = [REWARD_WORKFLOW_OWNER];
  protocol.endorsers_whitelist = [{ endorser_lock_hash: f.actorHash, endorser_name: "QA", endorser_description: "", verified: 1, social_links: [], website: "" }];
  protocol.protocol_config.script_code_hashes.ckb_boost_points_udt_type_code_hash=f.runtime.current.testnet.ckboostPointsUdt!.typeHash;
  const data = f.data;
  Object.assign(data, {
    created_at: 1797704270, starting_time: 1797704220, ending_time: 1797747420, rules: ["QA only"],
    status: 0, participants_count: 0, total_completions: 0,
  });
  Object.assign(data.metadata, {
    title: "QA mixed R142", short_description: "Two answers",
    long_description: "Mixed awards test.\n<!--ckboost-campaign-settings:v1:%7B%22timeZone%22%3A%22Asia%2FShanghai%22%7D-->",
    verification_requirements: [0], last_updated: 1797704270, categories: ["Education"],
  });
  data.metadata.total_rewards.points_amount = 0n;
  Object.assign(data.quests[0], {
    points: 0n, rewards_on_completion: [], accepted_submission_user_type_ids: [],
    completion_deadline: 1797747420, status: 0, completion_count: 0,
  });
  Object.assign(data.quests[0].metadata, {
    time_estimate: 1, title: "Quick sum", short_description: "What is 2 + 3?", long_description: "What is 2 + 3?",
  });
  campaignCell.cellOutput.type = ccc.Script.fromBytes(config.campaignType);
  f.lives.delete(f.point(campaignCell.outPoint));
  campaignCell.outPoint = ccc.OutPoint.from({...config.initializationSeed, index: 0});
  campaignCell.cellOutput.capacity = 847n * CKB;
  f.lives.set(f.point(campaignCell.outPoint), campaignCell);
  data.staff_lock_hash_vec = encodeCampaignReviewers([]);
  snapshot.campaignTypeId = id;
  const sync = () => {

    campaignCell.outputData = ccc.hexFrom(CampaignData.encode(data));
    protocolCell.outputData = ccc.hexFrom(ProtocolData.encode(protocol));
    snapshot.capabilities = getCreationCapabilities(f.actorHash, protocolCell, protocol, {id, cell: campaignCell, data});
  };
  sync();
  f.lives.delete(f.point(plain.outPoint));
  plain.outPoint = ccc.OutPoint.from(config.initializationSeed);
  plain.cellOutput.capacity = BigInt(config.seedCapacityShannons);
  f.lives.set(f.point(plain.outPoint), plain);
  jest.mocked(readCreationAuthorization).mockResolvedValue(snapshot);
  jest.mocked(readConfirmedRewardWorkflowCode).mockResolvedValue({cell: plain, confirmations: 6});
  const pages = jest.fn(async (query: {script: {codeHash: string}}) => ({
    cells: [...f.lives.values()].filter(c => c.cellOutput.type?.codeHash === query.script.codeHash), lastCursor:"0x",
  }));
  Object.assign(client, {
    url: f.runtime.rpcUrl, findCellsPagedNoCache: pages, getTransactionNoCache: async () => undefined,
  });
  return {...f, sync, protocol, pages, preview: () => init.prepare(signer, active)};
}

beforeEach(() => jest.clearAllMocks());

const users = [
  "0xd6ea96930252bb6b8df227848fae5a243812d18fcaa2bd182e2f580effb54e17",
  "0x1ebb0f39fe72115ae97077300f5d03d71b11661fcd11cf62cfc0189df0ebb3d6",
] as const;
test("R142 uses only the organizer's :1 and V2, no invitations, no extra assets", async () => {
  const f = fixture();
  expect(ccc.hashCkb(f.campaignCell.outputData)).toBe(config.campaignDataHash);
  const type = f.campaignCell.cellOutput.type!;
  expect(isMixedV2Campaign(type)).toBe(true);
  expect(isReviewerV2Campaign(type)).toBe(false);
  expect(() => isMixedV2Campaign({...type,codeHash:h(900)})).toThrow();
  const value = await f.preview();
  const {tx,state} = init.validate(value);
  expect(readConfirmedRewardWorkflowCode).toHaveBeenCalledWith(f.client, active, type);
  expect(tx.cellDeps[0].outPoint.eq(config.codeOutPoint)).toBe(true);
  expect(tx.inputs).toHaveLength(1);
  expect(tx.inputs[0].previousOutput.eq(config.initializationSeed)).toBe(true);
  expect(tx.outputs).toHaveLength(2);
  expect(tx.outputs[0].type?.hash()).toBe(config.stateTypeHash);
  expect(tx.outputs[0].lock.eq(tx.outputs[0].type!)).toBe(true);
  expect(tx.outputs[0].capacity).toBe(452n * CKB);
  expect(tx.outputs[1].capacity).toBe(20298622750n);
  expect(tx.outputs[1].lock.eq(f.actor)).toBe(true);
  expect(state).toEqual({owner: f.actorHash, revision: 0n, concluded: false,
    assets: ["0x",ccc.hexFrom(mixedV2PointsScript().toBytes())],
    quotas: [{quest: 1, balances: [0n,0n]}], reviewers: [], awards: []});
  await expect(init.fresh(f.signer, value, active)).resolves.toMatchObject({version: 0n});
  await expect(prepareWorkflowInitialization(f.signer,id)).rejects.toThrow(/mixed initialization/);
  for (const validate of [validateWorkflowInitialization, pointsInitialization.validate,
    unrankedInitialization.validate,reviewerInitialization.validate]) expect(() => validate(value)).toThrow(/mixed initialization/);
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
});
test.each(["reviewer","owner","grant","approval","Points","template","seed","origin","spent","code","index"])(
  "blocks changed %s before the wallet", async reason => {
    const f = fixture();
    if (reason === "reviewer") f.data.staff_lock_hash_vec = encodeCampaignReviewers([{lock:h(1),permission:"edit",accepted:true}]);
    if (reason === "owner") f.snapshot.lockHash = workflowOperatorLock().hash();
    if (reason === "grant") f.protocol.endorsers_whitelist = [];
    if (reason === "approval") f.protocol.campaigns_approved = [];
    if (reason === "Points") f.protocol.protocol_config.script_code_hashes.ckb_boost_points_udt_type_code_hash = h(8);
    if (reason === "template") f.data.quests[0].points = 1n;
    if (reason === "seed") f.plain.cellOutput.capacity++;
    if (reason === "origin") f.campaignCell.outPoint.txHash = h(99);
    if (reason === "spent") f.lives.delete(f.point(f.plain.outPoint));
    if (reason === "code") jest.mocked(readConfirmedRewardWorkflowCode).mockRejectedValue(Error("Stale V2 code"));
    if (reason === "index") f.pages.mockRejectedValue(Error("Incomplete pool index"));
    f.sync();
    await expect(f.preview()).rejects.toThrow();
    expect(f.signOnly).not.toHaveBeenCalled();
    expect(f.rawSend).not.toHaveBeenCalled();
  });
async function initialized() {
  const f = fixture();
  const {tx,state} = init.validate(await f.preview());
  const pool = ccc.Cell.from({outPoint:{txHash:tx.hash(),index:0},cellOutput:tx.outputs[0],outputData:tx.outputsData[0]});
  f.lives.set(f.point(pool.outPoint),pool);
  const context = (actor=f.actorHash) => workflowRewardContext(pool,f.protocolCell,f.campaignCell,id,actor);
  const approve = () => {
    f.data.participants_count = f.data.total_completions = f.data.quests[0].completion_count = 2;
    f.data.quests[0].accepted_submission_user_type_ids = [...users];
    f.campaignCell.cellOutput.capacity += 64n*CKB;
    f.sync();
  };
  return {...f,tx,state,pool,context,approve};
}
test("a second pool, pooled grants and an unapproved recipient are rejected",async()=>{
  const f=await initialized();
  await expect(f.preview()).rejects.toThrow(/already exists/);
  const second=ccc.Cell.from({outPoint:{txHash:h(20),index:0},cellOutput:f.pool.cellOutput.clone(),outputData:f.pool.outputData});
  f.lives.set(f.point(second.outPoint),second);
  await expect(readMixedV2Pool(f.client,f.campaignCell)).rejects.toThrow(/another pool/);
  f.state.reviewers=[{edit:true,accepted:true,lock:h(50)}];
  f.pool.outputData=encodeRewardWorkflow(f.state);
  expect(()=>assertMixedV2Pool(f.pool,f.campaignCell)).toThrow(/no reviewers/);
  f.approve();
  f.data.quests[0].accepted_submission_user_type_ids[1]=h(9);
  f.sync();
  expect(()=>f.context()).toThrow(/approvals/);
});
test("locked QA settings do not block the original two approvals or the independent publication checks",async()=>{
  const f=await initialized();
  const snapshot={...f.snapshot,campaignData:f.data,client:{...f.client,addressPrefix:"ckt"} as typeof f.client};
  jest.spyOn(Date,"now").mockReturnValue(Number(f.data.ending_time)*1000-1);
  try {
    await expect(assertCampaignMutable(snapshot,active)).rejects.toThrow(REVIEWER_CLOSE_READ_ONLY);
    await expect(assertReviewerInvitationAcceptable(snapshot,active)).rejects.toThrow(REVIEWER_CLOSE_READ_ONLY);
    await expect(assertCampaignMutable(snapshot,active,[users[0],users[0]])).rejects.toThrow(REVIEWER_CLOSE_READ_ONLY);
    await expect(assertCampaignMutable(snapshot,active,users)).resolves.toBeUndefined();
    f.approve();
    await expect(assertCampaignMutable(snapshot,active,users)).rejects.toThrow(REVIEWER_CLOSE_READ_ONLY);
    await expect(assertCampaignResultsOpen(snapshot,active)).resolves.toBeUndefined();
  } finally { jest.restoreAllMocks(); }
});

test("after both approvals only the organizer can fund, once, then add a Point and publish",async()=>{
  const f=await initialized();
  expect(f.context()).toMatchObject({canFund:false,canPublish:false});
  f.approve();
  expect(f.context()).toMatchObject({canFund:true,canPublish:false,access:{canManageReviewers:false,canAccept:false,canReclaim:false}});
  expect(f.context(workflowOperatorLock().hash())).toMatchObject({canFund:false,canPublish:false,access:{canEdit:false}});
  const other=f.plain.clone();
  other.cellOutput.lock=workflowOperatorLock();
  f.signer.getRecommendedAddressObj=async()=>ccc.Address.fromScript(f.actor,f.client);
  Object.assign(f.client,{
    getTransactionNoCache:async(hash:ccc.Hex)=>hash===f.tx.hash()?{transaction:f.tx,status:"committed",blockHash:h(90),blockNumber:100n}:undefined,
    getHeaderByNumberNoCache:async()=>({hash:h(90)}),getTipHeader:async()=>({number:105n}),
    findCells:async function*(){yield f.pool;yield other;yield f.plain;},
  });
  const preview = (amount:string) => prepareWorkflowFunding(f.signer,id,1,amount);
  await expect(preview("1")).rejects.toThrow(/2 tCKB/);
  const p=await preview("2");
  const {tx,next}=validateWorkflowFunding(p);
  expect(tx.cellDeps[0].outPoint.eq(config.codeOutPoint)).toBe(true);
  expect(tx.inputs[1].previousOutput.eq(f.plain.outPoint)).toBe(true);
  expect(next.quotas[0].balances).toEqual([2n*CKB,0n]);
  f.pool.cellOutput=tx.outputs[0];
  f.pool.outputData=tx.outputsData[0];
  expect(f.context()).toMatchObject({canFund:true,canPublish:false});
  next.quotas[0].balances[1]=1n;
  next.revision=2n;
  f.pool.outputData=encodeRewardWorkflow(next);
  expect(f.context()).toMatchObject({canFund:false,canPublish:true});
  next.quotas[0].balances[1]=2n;
  f.pool.outputData=encodeRewardWorkflow(next);
  expect(()=>f.context()).toThrow(/1 Point/);
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
});
test.each([0,1])("mixed winner %i can claim first without changing the other winner or the rank binding",async first=>{
  const f=await initialized();
  f.approve();
  const locks=await Promise.all([QA_FIRST_WIN_ADDRESS,QA_D05_WIN_ADDRESS].map(async address=>
    (await ccc.Address.fromString(address,f.client)).script));
  const funded=fundWorkflowQuest(fundWorkflowQuest(f.state,1,0,2n*CKB),1,1,1n);
  const awards=users.map((user,index)=>({quest:1,rank:index+1,user,lock:ccc.hexFrom(locks[index].toBytes()),
    amounts:[CKB,index===0?1n:0n],mainnetCkb:0n}));
  const assertPool=(state:WorkflowState)=>{
    f.pool.outputData=encodeRewardWorkflow(state);
    const script=f.pool.cellOutput.type!;
    f.pool.cellOutput.capacity=ccc.CellOutput.from({type:script,lock:script},f.pool.outputData).capacity+state.quotas[0].balances[0];
    assertMixedV2Pool(f.pool,f.campaignCell);
  };
  const published=concludeRewardWorkflow(funded,awards);
  assertPool(published);
  expect(f.context()).toMatchObject({canPublish:false,canFund:false,access:{canReclaim:false}});
  const one=claimWorkflowAwards(published,locks[first].hash());
  assertPool(one);
  expect(()=>claimWorkflowAwards(one,locks[first].hash())).toThrow();
  assertPool(claimWorkflowAwards(one,locks[1-first].hash()));
  expect(()=>assertPool(concludeRewardWorkflow(funded,[]))).toThrow(/recipients/);
  expect(()=>assertPool(concludeRewardWorkflow(funded,awards.map(a=>({...a,rank:3-a.rank}))))).toThrow(/recipients/);
  expect(()=>assertPool(concludeRewardWorkflow(funded,awards.map(a=>({...a,mainnetCkb:1n}))))).toThrow(/recipients/);
  expect(()=>assertPool(concludeRewardWorkflow(funded,awards.map((a,i)=>({...a,lock:awards[1-i].lock}))))).toThrow(/recipients/);
});
