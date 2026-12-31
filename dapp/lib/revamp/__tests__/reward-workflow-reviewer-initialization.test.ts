/** @jest-environment node */
import { ccc } from "@ckb-ccc/connector-react";
import { CampaignData, ProtocolData } from "ssri-ckboost/types";
import config from "@/config/reward-workflow-reviewer-test.json";
import type { CampaignDisplay } from "@/lib/utils/campaign-utils";
import { CKB, h, rewardQaFixture } from "./reward-qa.fixture";
import { readCampaignResults } from "../campaign-results";
import { confirmedWorkflowState, prepareWorkflowReviewer, readWorkflowReviewers } from "../reward-workflow-reviewers";
import { getCreationCapabilities, readCreationAuthorization } from "../creation-authorization";
import { encodeCampaignReviewers } from "../reviewer-access";
import { REWARD_WORKFLOW_OWNER } from "../reward-workflow-deployment";
import { WORKFLOW_CODE, readConfirmedRewardWorkflowCode, workflowOperatorLock, workflowUnrankedOwner } from "../reward-workflow-code";
import { decodeRewardWorkflow, encodeRewardWorkflow } from "../reward-workflow-codec";
import {
  pointsInitialization, unrankedInitialization, reviewerInitialization as init,
  prepareWorkflowInitialization, validateWorkflowInitialization,
} from "../reward-workflow-initialization";

let mockRuntime: unknown;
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
  const reviewers = [
    {lock:"0x3cbd9e0faea4ee297be2cf5290196ca2526fd9eeea812cd495246d757bb3cb5e", permission:"view" as const, accepted:true},
    {lock:"0xa8f9f2571e2e5880225907b2ea1b03a2a74d062f10c3922f768d6a2c92ee6f38", permission:"edit" as const, accepted:true},
  ];
  const data = f.data;
  Object.assign(data, {
    created_at: 1797694982, starting_time: 1797691260, ending_time: 1797694860, rules: ["QA accounts only"],
    status: 0, participants_count: 0, total_completions: 0,
  });
  Object.assign(data.metadata, {
    title: "CKBoost QA · D07 reviewer close 1219", short_description: "Close with no winners",
    long_description: "Independent QA only. No rewards or deposits.\n<!--ckboost-campaign-settings:v1:%7B%22timeZone%22%3A%22Asia%2FShanghai%22%7D-->",
    verification_requirements: [0], last_updated: 1797694982, categories: ["Education"],
  });
  data.metadata.total_rewards.points_amount = 0n;
  Object.assign(data.quests[0], {
    points: 0n, rewards_on_completion: [], accepted_submission_user_type_ids: [],
    completion_deadline: 1797694860, status: 0, completion_count: 0,
  });
  Object.assign(data.quests[0].metadata, {
    title: "Check reviewer permissions", short_description: "Check the result and ranking.", long_description: "Check the result and ranking.",
  });
  campaignCell.cellOutput.type = ccc.Script.fromBytes(config.campaignType);
  snapshot.campaignTypeId = id;
  const sync = () => {
    data.staff_lock_hash_vec = encodeCampaignReviewers(reviewers);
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
  const pages = jest.fn(async () => ({cells: [] as ccc.Cell[], lastCursor:"0x"}));
  Object.assign(client, {
    url: f.runtime.rpcUrl, findCellsPagedNoCache: pages, getTransactionNoCache: async () => undefined,
  });
  return {...f, sync, protocol, reviewers, pages, preview: () => init.prepare(signer, active)};
}

beforeEach(() => jest.clearAllMocks());
afterEach(() => jest.restoreAllMocks());
test("initializes only R134 with one native zero quota after both campaign reviewer acceptances", async () => {
  const f = fixture();
  const value = await f.preview();
  const {tx} = init.validate(value);
  expect(readConfirmedRewardWorkflowCode).toHaveBeenCalledWith(f.client, active, f.campaignCell.cellOutput.type);
  expect(tx.cellDeps[0].outPoint.eq(config.codeOutPoint)).toBe(true);
  expect(tx.inputs).toHaveLength(1);
  expect(tx.inputs[0].previousOutput.eq(config.initializationSeed)).toBe(true);
  expect(tx.outputs).toHaveLength(2);
  expect(tx.outputs[0].type?.hash()).toBe(config.stateTypeHash);
  expect(tx.outputs[0].lock.eq(tx.outputs[0].type!)).toBe(true);
  expect(tx.outputs[0].capacity).toBe(349n * CKB);
  expect(tx.outputs[1].capacity).toBe(150198753310n);
  expect(tx.outputs[1].lock.eq(f.actor)).toBe(true);
  expect(decodeRewardWorkflow(tx.outputsData[0])).toEqual({
    owner: f.actorHash, revision: 0n, concluded: false, assets: ["0x"],
    quotas: [{quest: 1, balances: [0n]}], reviewers: [], awards: [],
  });
  await expect(init.fresh(f.signer, value, active)).resolves.toMatchObject({version: 0n});
  await expect(prepareWorkflowInitialization(f.signer, id)).rejects.toThrow(/reviewer initialization/);
  for (const validate of [validateWorkflowInitialization, pointsInitialization.validate, unrankedInitialization.validate])
    expect(() => validate(value)).toThrow(/reviewer initialization/);
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
});
test.each(["view", "edit", "revoked", "rewards", "authority", "approval", "seed", "spent", "code", "index"])(
  "blocks a changed %s before the wallet", async reason => {
    const f = fixture();
    if (reason === "view") f.reviewers[0].accepted = false;
    if (reason === "edit") f.reviewers[1].accepted = false;
    if (reason === "revoked") f.reviewers.pop();
    if (reason === "rewards") f.data.quests[0].points = 1n;
    if (reason === "authority") f.protocol.endorsers_whitelist = [];
    if (reason === "approval") f.protocol.campaigns_approved = [];
    if (reason === "seed") f.plain.cellOutput.capacity++;
    if (reason === "spent") f.lives.delete(f.point(f.plain.outPoint));
    if (reason === "code") jest.mocked(readConfirmedRewardWorkflowCode).mockRejectedValue(Error("Stale V2 code"));
    if (reason === "index") f.pages.mockRejectedValue(Error("Index unavailable"));
    f.sync();
    await expect(f.preview()).rejects.toThrow();
    expect(f.signOnly).not.toHaveBeenCalled();
    expect(f.rawSend).not.toHaveBeenCalled();
  },
);
test("rejects a V1 dependency, different seed or a populated reviewers vector even after rehash", async () => {
  const f = fixture(), value = await f.preview();
  for (const change of ["dep", "seed", "reviewers"]) {
    const tx = ccc.Transaction.fromBytes(value.transactionHex);
    if (change === "dep") tx.cellDeps[0].outPoint = ccc.OutPoint.from(WORKFLOW_CODE.codeOutPoint);
    if (change === "seed") tx.inputs[0].previousOutput = ccc.OutPoint.from(WORKFLOW_CODE.initializationSeed);
    if (change === "reviewers") {
      const state = decodeRewardWorkflow(tx.outputsData[0]);
      state.reviewers.push({lock: f.reviewers[1].lock as ccc.Hex, accepted:true, edit:true});
      tx.outputsData[0] = encodeRewardWorkflow(state);
    }
    expect(() => init.validate({...value, transactionHash:tx.hash(), transactionHex:ccc.hexFrom(tx.toBytes())})).toThrow();
  }
});

async function confirmedPool(concluded = false) {
  jest.replaceProperty(process, "env", {...process.env, NEXT_PUBLIC_CKBOOST_ISOLATED_QA: "1"});
  const f = fixture();
  const {tx, state} = init.validate(await f.preview());
  if (concluded) {
    state.revision = 1n;
    state.concluded = true;
    tx.outputsData[0] = encodeRewardWorkflow(state);
  }
  const pool = ccc.Cell.from({outPoint: {txHash: tx.hash(), index: 0}, cellOutput: tx.outputs[0], outputData: tx.outputsData[0]});
  f.lives.set(f.point(pool.outPoint), pool);
  Object.assign(f.client, {
    findCellsPagedNoCache: async (key: {script: ccc.ScriptLike}) => ({
      cells: key.script.codeHash === config.codeDataHash ? [pool] : [], lastCursor: "0x",
    }),
    getTransactionNoCache: async () => ({transaction: tx, status: "committed", blockHash: h(90), blockNumber: 100n}),
    getHeaderByNumberNoCache: async () => ({hash: h(90)}), getTipHeader: async () => ({number: 105n}),
  });
  jest.mocked(readConfirmedRewardWorkflowCode).mockClear();
  const campaign = {...f.data, typeId: id, cell: f.campaignCell} as unknown as CampaignDisplay;
  return {...f, pool, state, results: () => readCampaignResults(f.client, f.protocolCell, campaign, active)};
}

test("the confirmed reviewer workspace keeps both grants on the campaign and blocks pool invitations even for the QA admin", async () => {
  const f = await confirmedPool();
  const loaded = await readWorkflowReviewers(f.signer, id, active);
  expect(readConfirmedRewardWorkflowCode).toHaveBeenCalledWith(f.client, active, f.campaignCell.cellOutput.type);
  expect(loaded.state.reviewers).toEqual([]);
  expect(loaded.snapshot.campaignData?.staff_lock_hash_vec).toEqual(encodeCampaignReviewers(f.reviewers));
  f.snapshot.lockHash = REWARD_WORKFLOW_OWNER;
  f.snapshot.capabilities.roles.admin = true;
  f.signer.getRecommendedAddressObj = async () => ({script: workflowOperatorLock()}) as ccc.Address;
  const address = ccc.Address.fromScript({codeHash: h(77), hashType: "type", args: "0xabcdef"}, f.client).toString();
  await expect(prepareWorkflowReviewer(f.signer, id, address, true)).rejects.toThrow(/Manage reviewers on the campaign/);
  expect(f.prepare).not.toHaveBeenCalled();
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
});

test.each(["pool grant", "legacy staff", "wrong pool lock"])("rejects a conflicting %s before trusting V2 results", async issue => {
  const f = await confirmedPool(true);
  if (issue === "pool grant") {
    f.state.reviewers.push({lock: h(12), edit: true, accepted: true});
    f.pool.outputData = encodeRewardWorkflow(f.state);
  }
  if (issue === "legacy staff") f.campaignCell.outputData = ccc.hexFrom(CampaignData.encode({...f.data, staff_lock_hash_vec: []}));
  if (issue === "wrong pool lock") f.pool.cellOutput.lock = workflowOperatorLock();
  await expect(confirmedWorkflowState(f.client, f.protocolCell, f.campaignCell, id, f.pool, active)).rejects.toThrow(/reviewer/);
  await expect(f.results()).rejects.toThrow(/reviewer/);
});

test.each([false, true])("public results check the selected V2 code and canonical depth before returning a no-winner result (concluded %s)", async concluded => {
  const f = await confirmedPool(concluded);
  await expect(f.results()).resolves.toEqual(concluded ? {
    rankings: [], groups: [{id: 1, title: "Quest 1 · Check reviewer permissions", winners: []}],
  } : null);
  expect(readConfirmedRewardWorkflowCode).toHaveBeenCalledWith(f.client, active, f.campaignCell.cellOutput.type);
  Object.assign(f.client, {getTipHeader: async () => ({number: 104n})});
  await expect(f.results()).rejects.toThrow(/six canonical/);
  jest.mocked(readConfirmedRewardWorkflowCode).mockRejectedValue(Error("Stale V2 code"));
  await expect(f.results()).rejects.toThrow(/Stale V2 code/);
});
