import { ccc } from "@ckb-ccc/connector-react";
import { ConnectedTypeID, ProtocolData } from "ssri-ckboost/types";
import { CKB, h, rewardQaFixture } from "./reward-qa.fixture";
import { getCreationCapabilities, readCreationAuthorization } from "../creation-authorization";
import { QA_UDT_TYPE_SCRIPT } from "../qa-udt-setup";
import { REWARD_WORKFLOW_OWNER } from "../reward-workflow-deployment";
import { readConfirmedRewardWorkflowCode, rewardWorkflowPoolScript, workflowOperatorLock, WORKFLOW_CODE } from "../reward-workflow-code";
import { prepareWorkflowInitialization, signWorkflowInitialization, workflowInitializationReceiptKey } from "../reward-workflow-initialization";
import {
  WORKFLOW_UNRANKED_TEST as config, validateWorkflowUnrankedTest, readWorkflowUnrankedTest, prepareWorkflowUnrankedTest,
  readWorkflowUnrankedTestReceipt, signWorkflowUnrankedTest, broadcastWorkflowUnrankedTest, checkWorkflowUnrankedTest,
} from "../reward-workflow-unranked-test";

let mockRuntime: unknown;
jest.mock("@ckb-ccc/connector-react", () => ({ ccc: jest.requireActual("@ckb-ccc/core") }));
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({ getIsolatedRuntime: () => mockRuntime }));
jest.mock("@/lib/ckb/protocol-cells", () => ({ fetchProtocolCell: jest.fn() }));
jest.mock("@/lib/ckb/campaign-cells", () => ({ fetchCampaignByTypeId: jest.fn() }));
jest.mock("../creation-authorization", () => ({ ...jest.requireActual("../creation-authorization"), readCreationAuthorization: jest.fn() }));
jest.mock("../reward-workflow-code", () => ({ ...jest.requireActual("../reward-workflow-code"), readConfirmedRewardWorkflowCode: jest.fn() }));
jest.mock("@/lib/pending-transactions", () => ({ registerPendingTransaction: jest.fn() }));

function fixture() {
  const f = rewardQaFixture(ccc.Script.fromBytes(config.ownerScript));
  mockRuntime = f.runtime;
  const { snapshot, protocolCell, campaignCell, plain, client, signer } = f;
  const protocol = snapshot.protocolData;
  campaignCell.cellOutput.type = ccc.Script.fromBytes(config.campaignType);
  snapshot.campaignTypeId = config.campaignTypeId;
  protocol.campaigns_approved = [config.campaignTypeId];
  protocol.protocol_config.admin_lock_hash_vec = [REWARD_WORKFLOW_OWNER];
  protocol.protocol_config.script_code_hashes.accepted_udt_type_scripts = [ccc.Script.from(QA_UDT_TYPE_SCRIPT)];
  protocol.endorsers_whitelist = [{ endorser_lock_hash: f.actorHash, endorser_name: "QA", endorser_description: "", verified: 1, social_links: [], website: "" }];
  const sync = () => { protocolCell.outputData = ccc.hexFrom(ProtocolData.encode(protocol)); };
  sync();
  snapshot.capabilities = getCreationCapabilities(f.actorHash, protocolCell, protocol, { id: config.campaignTypeId, cell: campaignCell, data: f.data });
  plain.outPoint = ccc.OutPoint.from(config.initializationSeed);
  plain.cellOutput.capacity = BigInt(config.seedCapacityShannons);
  f.lives.set(f.point(plain.outPoint), plain);
  jest.mocked(readCreationAuthorization).mockResolvedValue(snapshot);
  jest.mocked(readConfirmedRewardWorkflowCode).mockResolvedValue({ cell: plain, confirmations: 6 });
  const indexed: ccc.Cell[] = [];
  const findCells = jest.fn(async function* () { yield* indexed; });
  const getTransactionNoCache = jest.fn(async () => undefined as ccc.ClientTransactionResponse | undefined);
  Object.assign(client, {
    findCells, getTransactionNoCache, estimateCycles: jest.fn(async () => 1n),
    getTipHeader: jest.fn(async () => ({ number: 105n })), getHeaderByNumberNoCache: jest.fn(async () => ({ hash: h(98) })),
  });
  const addPool = (script: ccc.Script) => {
    const cell = ccc.Cell.from({ outPoint: { txHash: h(22), index: 0 }, cellOutput: { capacity: 555n * CKB, type: script, lock: script }, outputData: "0x" });
    indexed.push(cell);
    f.lives.set(f.point(cell.outPoint), cell);
    return cell;
  };
  return {
    ...f, sync, protocol, addPool, findCells, getTransactionNoCache, pool: rewardWorkflowPoolScript(campaignCell.cellOutput.type),
    preview: () => prepareWorkflowUnrankedTest(signer), read: () => readWorkflowUnrankedTest(signer),
  };
}
beforeEach(() => jest.clearAllMocks());

test("owner-only read and preview bind a zero-balance pool and send all plain change back to the organizer", async () => {
  const f = fixture();
  expect(f.snapshot.capabilities.roles).toMatchObject({ organizer: true, owner: true, admin: false });
  expect(await f.read()).toMatchObject({ canInitialize: true, pool: null, ownerLockHash: config.ownerLockHash });
  const value = await f.preview();
  const { tx, state } = validateWorkflowUnrankedTest(value);
  expect(value.stateTypeHash).toBe("0xa55d058e80a373da6aedc7eb46e7f5d41fece003ac4c268fa181f394123cdcdd");
  expect(tx.inputs).toHaveLength(1);
  expect(tx.inputs[0].previousOutput.eq(config.initializationSeed)).toBe(true);
  expect(tx.outputs[0].capacity).toBe(555n * CKB);
  expect(tx.outputs[1].lock.eq(f.actor)).toBe(true);
  expect(tx.outputs[1].capacity).toBe(f.plain.cellOutput.capacity - 555n * CKB - 100_000n);
  expect(state).toMatchObject({ owner: config.ownerLockHash, revision: 0n, concluded: false, quotas: [{ quest: 1, balances: [0n, 0n, 0n] }], reviewers: [], awards: [] });
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
});

test.each(["profile", "Account 1", "owner", "organizer", "approval", "seed", "seed lock", "capacity", "code", "campaign"])("%s mismatch blocks owner initialization", async kind => {
  const f = fixture();
  if (kind === "profile") mockRuntime = null;
  if (kind === "Account 1") f.signer.getRecommendedAddressObj = async () => ({ script: workflowOperatorLock() }) as ccc.Address;
  if (kind === "owner") f.campaignCell.cellOutput.lock.args = ccc.hexFrom(ConnectedTypeID.encode({ type_id: h(77), connected_key: config.protocolTypeHash }));
  if (kind === "organizer") f.protocol.endorsers_whitelist = [];
  if (kind === "approval") f.protocol.campaigns_approved = [];
  if (kind === "seed") f.lives.delete(f.point(f.plain.outPoint));
  if (kind === "seed lock") f.plain.cellOutput.lock = workflowOperatorLock();
  if (kind === "capacity") f.plain.cellOutput.capacity += 1n;
  if (kind === "code") jest.mocked(readConfirmedRewardWorkflowCode).mockRejectedValueOnce(Error("code changed"));
  if (kind === "campaign") f.campaignCell.cellOutput.type!.args = ccc.hexFrom(ConnectedTypeID.encode({ type_id: h(77), connected_key: config.protocolTypeHash }));
  f.sync();
  await expect(f.preview()).rejects.toThrow();
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
});

test("prefix scans tolerate other campaigns, but reject this protocol and campaign under a different seed", async () => {
  const f = fixture();
  f.addPool(ccc.Script.from({ ...f.pool, args: ccc.hexFrom(ccc.bytesConcat(h(1), config.protocolTypeHash, h(2))) }));
  const value = await f.preview();
  expect(f.findCells).toHaveBeenCalledWith(expect.objectContaining({
    script: { codeHash: WORKFLOW_CODE.codeDataHash, hashType: "data2", args: "0x" },
    scriptType: "type", scriptSearchMode: "prefix",
  }));
  f.addPool(ccc.Script.from({ ...f.pool, args: ccc.hexFrom(ccc.bytesConcat(h(2), config.protocolTypeHash, config.campaignTypeHash)) }));
  await expect(signWorkflowUnrankedTest(f.signer, value, () => true, f.storage)).rejects.toThrow(/another seed/);
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
});

test("the pinned pool also blocks a second initialization", async () => {
  const f = fixture();
  const preview = await f.preview();
  const pool = f.addPool(f.pool);
  pool.outputData = validateWorkflowUnrankedTest(preview).outputData;
  await expect(f.preview()).rejects.toThrow(/already exists/);
});

test("the read path rejects the wrong deployment before making an authorization request", async () => {
  const f = fixture();
  mockRuntime = null;
  await expect(f.read()).rejects.toThrow(/independent Testnet QA/);
  expect(readCreationAuthorization).not.toHaveBeenCalled();
});

test("a missing seed or revoked grant disables initialization without falling back to Account 1", async () => {
  const f = fixture();
  f.snapshot.capabilities.roles.organizer = false;
  expect((await f.read()).canInitialize).toBe(false);
  f.snapshot.capabilities.roles.organizer = true;
  f.lives.delete(f.point(f.plain.outPoint));
  expect((await f.read()).canInitialize).toBe(false);
  expect(f.signOnly).not.toHaveBeenCalled();
});

test("legacy Account 1 preparation and signing cannot use this binding", async () => {
  const f = fixture(), value = await f.preview();
  await expect(prepareWorkflowInitialization(f.signer, config.campaignTypeId)).rejects.toThrow(/dedicated/);
  await expect(signWorkflowInitialization(f.signer, { ...value, schema: "ckboost-workflow-initialize-prepared/v1" }, () => true, f.storage)).rejects.toThrow(/dedicated/);
  expect(f.signOnly).not.toHaveBeenCalled();
});

test.each(["actor", "change", "seed", "witness", "storage", "pool", "fee"])("rejects altered %s even with the recomputed transaction hash", async kind => {
  const f = fixture(), value = await f.preview(), tx = ccc.Transaction.fromBytes(value.transactionHex);
  if (kind === "actor") value.actorLockHash = REWARD_WORKFLOW_OWNER;
  if (kind === "change") tx.outputs[1].lock = workflowOperatorLock();
  if (kind === "seed") tx.inputs[0].previousOutput = ccc.OutPoint.from(WORKFLOW_CODE.initializationSeed);
  if (kind === "witness") tx.witnesses.push("0x");
  if (kind === "storage") tx.outputs[0].capacity += 1n;
  if (kind === "pool") value.stateTypeHash = h(50);
  if (kind === "fee") tx.outputs[1].capacity -= 1n;
  expect(() => validateWorkflowUnrankedTest({ ...value, transactionHash: tx.hash(), transactionHex: ccc.hexFrom(tx.toBytes()) })).toThrow();
});

test("the dedicated test preserves legacy storage, prevents replay and checks the exact confirmed bytes", async () => {
  const f = fixture(), p = await f.preview();
  f.storage.setItem(workflowInitializationReceiptKey(), "legacy");
  const receipt = await signWorkflowUnrankedTest(f.signer, p, () => true, f.storage);
  expect(readWorkflowUnrankedTestReceipt(f.storage)?.phase).toBe("signed");
  expect(f.storage.getItem(workflowInitializationReceiptKey())).toBe("legacy");
  await broadcastWorkflowUnrankedTest(f.signer, () => true, f.storage);
  expect(readWorkflowUnrankedTestReceipt(f.storage)?.phase).toBe("broadcast-attempted");
  await expect(broadcastWorkflowUnrankedTest(f.signer, () => true, f.storage)).rejects.toThrow();
  expect(f.signOnly).toHaveBeenCalledTimes(1);
  expect(f.rawSend).toHaveBeenCalledTimes(1);
  const tx = ccc.Transaction.fromBytes(receipt.transactionHex);
  f.getTransactionNoCache.mockResolvedValue({ transaction: tx, status: "committed", blockHash: h(98), blockNumber: 100n } as ccc.ClientTransactionResponse);
  expect(await checkWorkflowUnrankedTest(f.client, receipt)).toEqual({ status: "confirmed", confirmations: 6 });
});

test("a spent seed between review and submission stops without selecting a new input", async () => {
  const f = fixture();
  await signWorkflowUnrankedTest(f.signer, await f.preview(), () => true, f.storage);
  f.lives.delete(f.point(f.plain.outPoint));
  await expect(broadcastWorkflowUnrankedTest(f.signer, () => true, f.storage)).rejects.toThrow(/spent/);
  expect(f.rawSend).not.toHaveBeenCalled();
});
