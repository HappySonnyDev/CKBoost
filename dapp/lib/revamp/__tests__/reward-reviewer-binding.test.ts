/** @jest-environment node */
import fs from "node:fs";
import {ccc} from "@ckb-ccc/connector-react";
import {CampaignData, ProtocolData} from "ssri-ckboost/types";
import pin from "@/config/reward-workflow-reviewer-test.json";
import mixed from "@/config/reward-workflow-mixed-test.json";
import {assertCampaignCanReopen, CampaignConcludedError} from "../campaign-reopen-check";
import {assertCampaignMutable, assertCampaignResultsOpen, REVIEWER_CLOSE_READ_ONLY} from "../campaign-mutation";
import {getCreationCapabilities} from "../creation-authorization";
import {
  WORKFLOW_CODE, isReviewerV2Campaign, readConfirmedRewardWorkflowCode, readReviewerV2Pool, rewardWorkflowPoolScript,
  workflowCodeOutPoint, workflowInitializationSeed, workflowOperatorLock, workflowUnrankedOwner, workflowWalletDeps,
} from "../reward-workflow-code";
import {encodeRewardWorkflow} from "../reward-workflow-codec";
import {h, rewardQaFixture} from "./reward-qa.fixture";

let mockRuntime: unknown;
jest.mock("@ckb-ccc/connector-react", () => ({ccc: jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({getIsolatedRuntime: () => mockRuntime}));
jest.mock("@/lib/ckb/protocol-cells", () => ({fetchProtocolCell: jest.fn()}));
jest.mock("@/lib/ckb/campaign-cells", () => ({fetchCampaignByTypeId: jest.fn()}));
jest.mock("@/lib/pending-transactions", () => ({registerPendingTransaction: jest.fn()}));

const type = ccc.Script.fromBytes(pin.campaignType);
const genesis = "0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606";
const elf = fs.readFileSync("public/qa/reward-workflow/v2.elf");
function deployment(campaignType = type) {
  const f = rewardQaFixture();
  mockRuntime = f.runtime;
  const lock = workflowOperatorLock();
  const tx = ccc.Transaction.from({
    inputs: [{previousOutput: {txHash: "0xd17e077b38c14cc1ef0cae126dcfdd499311da94a7cf4c3fbe02806fdc06787a", index: 2}}],
    cellDeps: workflowWalletDeps(),
    outputs: [{capacity: BigInt(pin.codeCapacityShannons), type: pin.codeTypeScript as ccc.ScriptLike, lock},
      {capacity: 732747657496n, lock}],
    outputsData: [ccc.hexFrom(elf), "0x"],
  });
  const live = ccc.Cell.from({outPoint: pin.codeOutPoint, cellOutput: tx.outputs[0].clone(), outputData: tx.outputsData[0]});
  const result = {status: "committed", transaction: tx, blockNumber: BigInt(pin.verifiedBlockNumber), blockHash: pin.verifiedBlockHash};
  const mock = {
    addressPrefix: "ckt", url: f.runtime.rpcUrl, getTransactionNoCache: jest.fn(async () => result),
    getTipHeader: jest.fn(async () => ({number: result.blockNumber + 5n})),
    getHeaderByNumberNoCache: jest.fn(async (n: number | bigint) => ({hash: n ? pin.verifiedBlockHash : genesis})),
    getCellLiveNoCache: jest.fn(async () => live),
  };
  const read = () => readConfirmedRewardWorkflowCode(mock as unknown as ccc.Client, () => true, campaignType);
  return {mock, result, live, tx, read};
}

test("the dedicated mixed campaign requires the same confirmed V2 bytes and genesis", async () => {
  const {read, live, mock} = deployment(ccc.Script.fromBytes(mixed.campaignType));
  await expect(read()).resolves.toEqual({cell: live, confirmations: 6});
  mock.getHeaderByNumberNoCache.mockResolvedValueOnce({hash: h(1)});
  await expect(read()).rejects.toThrow(/genesis/);
  live.outputData = "0x";
  await expect(read()).rejects.toThrow(/live QA code/);
});

test("the reviewer campaign selects the reviewed deployment and first-output seed", () => {
  const f = rewardQaFixture();
  mockRuntime = f.runtime;
  const legacy = f.campaignCell.cellOutput.type!;
  expect(isReviewerV2Campaign(legacy)).toBe(false);
  expect(workflowCodeOutPoint(legacy)).toEqual(WORKFLOW_CODE.codeOutPoint);
  expect(workflowInitializationSeed(legacy)).toEqual(WORKFLOW_CODE.initializationSeed);
  expect(rewardWorkflowPoolScript(legacy).codeHash).toBe(WORKFLOW_CODE.codeDataHash);
  expect(isReviewerV2Campaign(type)).toBe(true);
  expect(workflowCodeOutPoint(type)).toEqual(pin.codeOutPoint);
  expect(workflowInitializationSeed(type)).toEqual(pin.initializationSeed);
  const pool = rewardWorkflowPoolScript(type);
  expect(pool.codeHash).toBe(pin.codeDataHash);
  expect(pool.hash()).toBe(pin.stateTypeHash);
  expect(pool.args.slice(0, 66)).toBe(ccc.hashTypeId(ccc.CellInput.from({previousOutput: pin.initializationSeed}), 0));
  const wrong = type.clone();
  wrong.codeHash = h(9);
  expect(() => workflowCodeOutPoint(wrong)).toThrow();
  wrong.codeHash = type.codeHash;
  wrong.args = ccc.hexFrom(ccc.bytesConcat(type.args.slice(0, -64), h(12)));
  expect(() => workflowInitializationSeed(wrong)).toThrow();
});

test("rebuilds the deployed V2 transaction and checks six canonical confirmations plus its live output", async () => {
  const {mock, tx, live, read} = deployment();
  expect(tx.hash()).toBe(pin.transactionHash);
  await expect(read()).resolves.toEqual({cell: live, confirmations: 6});
  expect(mock.getTransactionNoCache).toHaveBeenCalledWith(pin.transactionHash);
  expect(mock.getCellLiveNoCache).toHaveBeenCalledWith(pin.codeOutPoint, true, true);
});

test.each(["genesis", "rpc", "depth", "reorg", "pending", "wrong output", "spent", "code", "lock", "type", "capacity"])(
  "rejects reviewer deployment with changed %s", async kind => {
    const {mock, result, live, read} = deployment();
    if (kind === "genesis") mock.getHeaderByNumberNoCache.mockResolvedValueOnce({hash: h(1)});
    if (kind === "rpc") mock.url = "https://example.test";
    if (kind === "depth") mock.getTipHeader.mockResolvedValue({number: result.blockNumber + 4n});
    if (kind === "reorg") result.blockHash = h(3);
    if (kind === "pending") result.status = "pending";
    if (kind === "wrong output") live.outPoint.index = 1n;
    if (kind === "spent") mock.getCellLiveNoCache.mockResolvedValue(undefined as never);
    if (kind === "code") live.outputData = "0x1234";
    if (kind === "lock") live.cellOutput.lock.args = "0x";
    if (kind === "type") live.cellOutput.type!.args = h(4);
    if (kind === "capacity") live.cellOutput.capacity++;
    await expect(read()).rejects.toThrow();
  });

function reviewerPool() {
  const f = rewardQaFixture(workflowUnrankedOwner());
  mockRuntime = f.runtime;
  const {campaignCell, data, protocolCell, snapshot} = f;
  const id = pin.campaignTypeId as ccc.Hex;
  campaignCell.cellOutput.type = type.clone();
  data.ending_time = 1000;
  campaignCell.outputData = ccc.hexFrom(CampaignData.encode(data));
  snapshot.protocolData.campaigns_approved = [id];
  snapshot.protocolData.protocol_config.admin_lock_hash_vec = [f.actorHash];
  protocolCell.outputData = ccc.hexFrom(ProtocolData.encode(snapshot.protocolData));
  snapshot.campaignTypeId = id;
  snapshot.capabilities = getCreationCapabilities(f.actorHash, protocolCell, snapshot.protocolData, {id, cell: campaignCell, data});
  const cells: ccc.Cell[] = [];
  const scan = jest.fn(async ({script}: {script: {codeHash: string}}) => ({
    cells: cells.filter(c => c.cellOutput.type!.codeHash === script.codeHash), lastCursor: "0x",
  }));
  Object.assign(f.client, {url: f.runtime.rpcUrl, findCellsPagedNoCache: scan});
  function add(concluded = false, codeHash = pin.codeDataHash, seed?: string) {
    const script = rewardWorkflowPoolScript(type);
    script.codeHash = codeHash as ccc.Hex;
    if (seed) script.args = (seed + script.args.slice(66)) as ccc.Hex;
    const outputData = encodeRewardWorkflow({
      owner: f.actorHash, revision: concluded ? 1n : 0n, concluded, assets: ["0x"],
      quotas: [{quest: 1, balances: [0n]}], reviewers: [], awards: [],
    });
    const cell = ccc.Cell.from({outPoint: {txHash: h(901 + cells.length), index: 0},
      cellOutput: ccc.CellOutput.from({type: script, lock: script}, outputData), outputData});
    cells.push(cell);
    f.lives.set(f.point(cell.outPoint), cell);
    return cell;
  }
  return {...f, scan, add, read: () => readReviewerV2Pool(f.client, campaignCell),
    reopen: () => assertCampaignCanReopen(snapshot, () => true)};
}

test("only initialization may observe an absent pool, both versions are scanned", async () => {
  const f = reviewerPool();
  await expect(f.read()).resolves.toBeUndefined();
  expect(f.scan.mock.calls.map(([q]) => q.script.codeHash)).toEqual([pin.codeDataHash, WORKFLOW_CODE.codeDataHash]);
  await expect(f.reopen()).rejects.toThrow(/configured/);
  const cell = f.add();
  await expect(f.read()).resolves.toBe(cell);
  await expect(f.reopen()).rejects.toThrow(/cannot be reopened/);
  await expect(assertCampaignMutable(f.snapshot, () => true)).rejects.toThrow(REVIEWER_CLOSE_READ_ONLY);
  await expect(assertCampaignResultsOpen(f.snapshot, () => true)).resolves.toBeUndefined();
});
test("the unique published no-winners result remains readable and blocks mutations", async () => {
  const f = reviewerPool(), cell = f.add(true);
  await expect(f.read()).resolves.toBe(cell);
  await expect(f.reopen()).rejects.toBeInstanceOf(CampaignConcludedError);
  await expect(assertCampaignResultsOpen(f.snapshot, () => true)).rejects.toBeInstanceOf(CampaignConcludedError);
});
test.each(["V1", "another seed", "duplicate", "spent", "capacity", "data", "offline"])(
  "denies reads and reopening when the reviewer pool is ambiguous or invalid (%s)", async kind => {
    const f = reviewerPool(), cell = f.add();
    if (kind === "V1") f.add(true, WORKFLOW_CODE.codeDataHash, h(303));
    if (kind === "another seed") f.add(false, pin.codeDataHash, h(304));
    if (kind === "duplicate") f.add();
    if (kind === "spent") f.lives.delete(f.point(cell.outPoint));
    if (kind === "capacity") cell.cellOutput.capacity++;
    if (kind === "data") cell.outputData = "0x";
    if (kind === "offline") f.scan.mockRejectedValue(Error("offline"));
    await expect(f.read()).rejects.toThrow();
    await expect(f.reopen()).rejects.toThrow();
  });
