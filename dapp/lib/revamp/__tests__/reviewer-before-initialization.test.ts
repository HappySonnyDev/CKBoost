/** @jest-environment node */
import {ccc} from "@ckb-ccc/connector-react";
import {CampaignData, ProtocolData} from "ssri-ckboost/types";
import pin from "@/config/reward-workflow-reviewer-test.json";
import {prepareCampaignReviewers, validateCampaignReviewer} from "../campaign-reviewer-actions";
import {assertCampaignMutable, assertReviewerInvitationAcceptable} from "../campaign-mutation";
import {assertCampaignCanReopen, assertCampaignNotConcluded} from "../campaign-reopen-check";
import {getCreationCapabilities, readCreationAuthorization} from "../creation-authorization";
import {acceptCampaignReviewer, encodeCampaignReviewers} from "../reviewer-access";
import {WORKFLOW_CODE, rewardWorkflowPoolScript, workflowOperatorLock, workflowUnrankedOwner} from "../reward-workflow-code";
import {encodeRewardWorkflow} from "../reward-workflow-codec";
import {h, rewardQaFixture} from "./reward-qa.fixture";

let mockRuntime: unknown;
jest.mock("@ckb-ccc/connector-react", () => ({ccc: jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({getIsolatedRuntime: () => mockRuntime}));
jest.mock("@/lib/ckb/protocol-cells", () => ({fetchProtocolCell: jest.fn()}));
jest.mock("@/lib/ckb/campaign-cells", () => ({fetchCampaignByTypeId: jest.fn()}));
jest.mock("@/lib/pending-transactions", () => ({registerPendingTransaction: jest.fn()}));
jest.mock("../creation-authorization", () => ({...jest.requireActual("../creation-authorization"), readCreationAuthorization: jest.fn()}));
jest.mock("../reviewer-access-code", () => ({reviewerCodePins: () => [], verifyReviewerCodes: async () => {}}));

const active = () => true;
const id = pin.campaignTypeId;
beforeEach(() => jest.useFakeTimers({now: 1797696000000}));
afterEach(() => { jest.useRealTimers(); });

function fixture(role: "view" | "edit" = "edit") {
  const f = rewardQaFixture(workflowUnrankedOwner());
  mockRuntime = f.runtime;
  const {campaignCell, data, protocolCell, snapshot, plain, client} = f;
  const protocol = snapshot.protocolData;
  protocol.campaigns_approved = [id];
  protocol.protocol_config.admin_lock_hash_vec = [workflowOperatorLock().hash()];
  const viewer = ccc.Script.from({...workflowOperatorLock(), args: "0x1235411d04b68b64ef6ab702c0e2bafaa24ba191d000"});
  const editor = ccc.Script.from({...workflowOperatorLock(), args: "0x127df38a45da9580f1168633a64f7f227ba43d442700"});
  const actor = role === "edit" ? editor : viewer;
  const rows = [
    {lock: viewer.hash(), permission: "view" as const, accepted: false},
    {lock: editor.hash(), permission: "edit" as const, accepted: role === "view"},
  ];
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
  campaignCell.cellOutput.type = ccc.Script.fromBytes(pin.campaignType);
  snapshot.campaignTypeId = id;
  snapshot.lockHash = actor.hash();
  plain.cellOutput.lock = actor;
  Object.assign(f.signer, {getRecommendedAddressObj: async () => ({script: actor})});
  const sync = () => {
    data.staff_lock_hash_vec = encodeCampaignReviewers(rows);
    campaignCell.outputData = ccc.hexFrom(CampaignData.encode(data));
    protocolCell.outputData = ccc.hexFrom(ProtocolData.encode(protocol));
    snapshot.capabilities = getCreationCapabilities(snapshot.lockHash, protocolCell, protocol, {id, cell: campaignCell, data});
  };
  sync();
  const parents = new Map<string, ccc.Transaction>();
  for (const cell of [campaignCell, protocolCell, plain]) {
    f.lives.delete(f.point(cell.outPoint));
    const tx = ccc.Transaction.from({outputs: [cell.cellOutput], outputsData: [cell.outputData]});
    cell.outPoint.txHash = tx.hash();
    parents.set(tx.hash(), tx);
    f.lives.set(f.point(cell.outPoint), cell);
  }
  const seed = ccc.Cell.from({outPoint: pin.initializationSeed,
    cellOutput: {capacity: BigInt(pin.seedCapacityShannons), lock: workflowUnrankedOwner()}, outputData: "0x"});
  f.lives.set(f.point(seed.outPoint), seed);
  const pools: ccc.Cell[] = [];
  Object.assign(client, {
    url: f.runtime.rpcUrl,
    findCellsPagedNoCache: async ({script}: {script: ccc.ScriptLike}) => ({
      cells: pools.filter(c => c.cellOutput.type!.codeHash === script.codeHash), lastCursor: "0x",
    }),
    findCells: async function* () { yield plain; },
    getHeaderByNumberNoCache: async () => ({hash: h(90)}),
    getTransactionNoCache: async (hash: string) => parents.has(hash)
      ? {status: "committed", blockNumber: 100n, blockHash: h(90), transaction: parents.get(hash)} : undefined,
  });
  jest.mocked(readCreationAuthorization).mockResolvedValue(snapshot);
  const next = acceptCampaignReviewer(encodeCampaignReviewers(rows), actor.hash());
  const preview = (words = next) => prepareCampaignReviewers(f.signer, id, words, "accept", active, f.storage);
  return {...f, actor, rows, seed, protocol, sync, preview, pools};
}

test.each(["edit", "view"] as const)("only the original pending %s wallet may preview acceptance with no pool", async role => {
  const f = fixture(role);
  const result = await f.preview();
  const {tx} = validateCampaignReviewer(result);
  expect(ccc.hashCkb(tx.outputsData[0])).toBe(role === "edit"
    ? "0xce597213061a44e6d2f806ada5e298392c9bc9135915fde6680c227c0ef08057" : pin.acceptedCampaignDataHash);
  expect(tx.inputs.some(i => i.previousOutput.eq(pin.initializationSeed))).toBe(false);
  await expect(assertCampaignNotConcluded(f.snapshot, active)).rejects.toThrow(/configured/);
  await expect(assertCampaignMutable(f.snapshot, active)).rejects.toThrow();
  await expect(assertCampaignCanReopen(f.snapshot, active)).rejects.toThrow();
  await expect(prepareCampaignReviewers(f.signer, id, result.nextWords, "manage", active, f.storage)).rejects.toThrow();
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
});

test("the Edit reviewer cannot also accept the View invitation in one preview", async () => {
  const f = fixture();
  await expect(f.preview(encodeCampaignReviewers(f.rows.map(row => ({...row, accepted: true})))))
    .rejects.toThrow(/only your own/i);
  expect(f.signOnly).not.toHaveBeenCalled();
});

test("a seed spent during preparation invalidates the preview before any wallet request", async () => {
  const f = fixture();
  Object.assign(f.client, {findCells: async function* () {
    f.lives.delete(f.point(f.seed.outPoint));
    yield f.plain;
  }});
  await expect(f.preview()).rejects.toThrow(/missing, spent or changed/);
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
});

test.each(["spent", "outpoint", "owner", "capacity", "typed", "data", "unapproved", "admin", "accepted",
  "other invitation", "campaign", "campaign lock", "V1", "V2"])("rejects pre-initialization acceptance on %s", async kind => {
  const f = fixture();
  if (kind === "spent") f.lives.delete(f.point(f.seed.outPoint));
  if (kind === "outpoint") f.seed.outPoint.index = 9n;
  if (kind === "owner") f.seed.cellOutput.lock = f.actor;
  if (kind === "capacity") f.seed.cellOutput.capacity--;
  if (kind === "typed") f.seed.cellOutput.type = f.actor;
  if (kind === "data") f.seed.outputData = "0x01";
  if (kind === "unapproved") f.protocol.campaigns_approved = [];
  if (kind === "admin") f.protocol.protocol_config.admin_lock_hash_vec = [f.actor.hash()];
  if (kind === "accepted") f.rows[1].accepted = true;
  if (kind === "other invitation") f.rows[0].lock = h(456);
  if (kind === "campaign") f.data.metadata.title += " changed";
  if (kind === "campaign lock") f.campaignCell.cellOutput.lock = f.actor;
  if (kind === "V1" || kind === "V2") {
    const script = rewardWorkflowPoolScript(f.campaignCell.cellOutput.type!);
    if (kind === "V1") script.codeHash = WORKFLOW_CODE.codeDataHash as ccc.Hex;
    const outputData = encodeRewardWorkflow({owner: f.actorHash, revision: 0n, concluded: false,
      assets: ["0x"], quotas: [{quest: 1, balances: [0n]}], reviewers: [], awards: []});
    const pool = ccc.Cell.from({outPoint: {txHash: h(321), index: 0}, outputData,
      cellOutput: ccc.CellOutput.from({type: script, lock: script}, outputData)});
    f.lives.set(f.point(pool.outPoint), pool);
    f.pools.push(pool);
  }
  f.sync();
  await expect(assertReviewerInvitationAcceptable(f.snapshot, active)).rejects.toThrow();
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
});
