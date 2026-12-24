import { ccc } from "@ckb-ccc/connector-react";
import { ConnectedTypeID, ProtocolData } from "ssri-ckboost/types";
import points from "@/config/reward-workflow-points-test.json";
import recovery from "@/config/reward-workflow-recovery-test.json";
import { hasEarlyResultPool, needsConclusionCheck } from "../campaign-mutation";
import { CKB, h, rewardQaFixture } from "./reward-qa.fixture";
import { getCreationCapabilities, readCreationAuthorization } from "../creation-authorization";
import { QA_UDT_TYPE_SCRIPT } from "../qa-udt-setup";
import { REWARD_WORKFLOW_OWNER } from "../reward-workflow-deployment";
import { readConfirmedRewardWorkflowCode, rewardWorkflowPoolScript, workflowOperatorLock, WORKFLOW_CODE } from "../reward-workflow-code";
import {
  pointsInitialization, recoveryInitialization, unrankedInitialization, validateWorkflowInitialization,
  prepareWorkflowInitialization, signWorkflowInitialization, workflowInitializationReceiptKey,
} from "../reward-workflow-initialization";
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

function fixture(binding: typeof config | typeof points = config) {
  const f = rewardQaFixture(ccc.Script.fromBytes(config.ownerScript));
  mockRuntime = f.runtime;
  const { snapshot, protocolCell, campaignCell, plain, client, signer } = f;
  const protocol = snapshot.protocolData;
  if ("campaignType" in binding) {
    campaignCell.cellOutput.type = ccc.Script.fromBytes(binding.campaignType);
  } else {
    campaignCell.cellOutput.type!.args = ccc.hexFrom(ConnectedTypeID.encode({
      type_id: binding.campaignTypeId, connected_key: binding.protocolTypeHash,
    }));
  }
  snapshot.campaignTypeId = binding.campaignTypeId;
  protocol.campaigns_approved = [binding.campaignTypeId];
  protocol.protocol_config.admin_lock_hash_vec = [REWARD_WORKFLOW_OWNER];
  protocol.protocol_config.script_code_hashes.accepted_udt_type_scripts = [ccc.Script.from(QA_UDT_TYPE_SCRIPT)];
  protocol.endorsers_whitelist = [{ endorser_lock_hash: f.actorHash, endorser_name: "QA", endorser_description: "", verified: 1, social_links: [], website: "" }];
  const sync = () => { protocolCell.outputData = ccc.hexFrom(ProtocolData.encode(protocol)); };
  sync();
  snapshot.capabilities = getCreationCapabilities(f.actorHash, protocolCell, protocol, { id: binding.campaignTypeId, cell: campaignCell, data: f.data });
  f.lives.delete(f.point(plain.outPoint));
  plain.outPoint = ccc.OutPoint.from(binding.initializationSeed);
  plain.cellOutput.capacity = BigInt(binding.seedCapacityShannons);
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
    const cell = ccc.Cell.from({ outPoint: { txHash: h(22 + indexed.length), index: 0 }, cellOutput: { capacity: 555n * CKB, type: script, lock: script }, outputData: "0x" });
    indexed.push(cell);
    f.lives.set(f.point(cell.outPoint), cell);
    return cell;
  };
  return {
    ...f, sync, protocol, addPool, findCells, getTransactionNoCache, pool: rewardWorkflowPoolScript(campaignCell.cellOutput.type!),
    preview: () => prepareWorkflowUnrankedTest(signer), read: () => readWorkflowUnrankedTest(signer),
  };
}
beforeEach(() => jest.clearAllMocks());

describe("dedicated QA recovery pool", () => {
  const active = () => true;

  test("binds only the creation change, returns change to its organizer and requires conclusion checks", async () => {
    const f = fixture(recovery);
    expect(hasEarlyResultPool(recovery.campaignTypeId)).toBe(true);
    expect(needsConclusionCheck(f.snapshot)).toBe(true);
    const value = await recoveryInitialization.prepare(f.signer, active);
    const { tx, state, script } = recoveryInitialization.validate(value);
    expect(script.hash()).toBe("0x53f64d2b9a50e3ef8109e87203706ce0cc76d006a8ea863809d920631a672881");
    expect(state).toMatchObject({ owner: points.ownerLockHash, concluded: false, revision: 0n, awards: [] });
    expect(tx.inputs).toHaveLength(1);
    expect(tx.inputs[0].previousOutput.eq({txHash: "0x48c7be5fad17811b6b7f2484dca250af1e0b585ad1663a6c17c961b67f84d5ef", index: 2})).toBe(true);
    expect(tx.outputs[1].lock.eq(f.actor)).toBe(true);
    expect(tx.getOutputsCapacity()).toBe(462299471284n - 100_000n);
    for (const validate of [validateWorkflowInitialization, pointsInitialization.validate, unrankedInitialization.validate])
      expect(() => validate(value)).toThrow(/dedicated QA/);
    await expect(prepareWorkflowInitialization(f.signer, recovery.campaignTypeId)).rejects.toThrow(/dedicated QA recovery/);
    f.addPool(ccc.Script.from({
      ...f.pool, args: ccc.hexFrom(ccc.bytesConcat(h(2), recovery.protocolTypeHash, recovery.campaignTypeHash)),
    }));
    await expect(recoveryInitialization.fresh(f.signer, value, active)).rejects.toThrow(/another seed/);
    expect(f.signOnly).not.toHaveBeenCalled();
    expect(f.rawSend).not.toHaveBeenCalled();
  });

  test("a reserved ID with another protocol must never fall back to the default seed", () => {
    const f = fixture(recovery);
    const args = ccc.hexFrom(ConnectedTypeID.encode({ type_id: recovery.campaignTypeId, connected_key: h(1) }));
    expect(() => rewardWorkflowPoolScript({ ...f.campaignCell.cellOutput.type!, args })).toThrow(/dedicated QA recovery/);
  });

  test.each(["spent", "Points seed", "capacity", "organizer", "approval", "owner", "network"])(
    "%s mismatch blocks recovery initialization", async kind => {
      const f = fixture(recovery);
      if (kind === "spent") f.lives.delete(f.point(f.plain.outPoint));
      if (kind === "Points seed") f.plain.outPoint = ccc.OutPoint.from(points.initializationSeed);
      if (kind === "capacity") f.plain.cellOutput.capacity += 1n;
      if (kind === "organizer") f.protocol.endorsers_whitelist = [];
      if (kind === "approval") f.protocol.campaigns_approved = [];
      if (kind === "owner") f.plain.cellOutput.lock = workflowOperatorLock();
      if (kind === "network") Object.assign(f.client, { addressPrefix: "ckb" });
      f.sync();
      await expect(recoveryInitialization.prepare(f.signer, active)).rejects.toThrow();
      expect(f.signOnly).not.toHaveBeenCalled();
      expect(f.rawSend).not.toHaveBeenCalled();
    },
  );
});

describe("dedicated Points pool for the same organizer", () => {
  const active = () => true;

  test("binds D04 and its own seed to a single empty pool and returns the exact change to its owner", async () => {
    const f = fixture(points);
    expect(f.actorHash).toBe(points.ownerLockHash);
    expect(f.campaignCell.cellOutput.type!.hash()).toBe(points.campaignTypeHash);
    expect(f.snapshot.capabilities.roles).toMatchObject({ organizer: true, owner: true, admin: false });
    const value = await pointsInitialization.prepare(f.signer, active);
    const { tx, state, script } = pointsInitialization.validate(value);
    expect(value.campaignTypeId).toBe(points.campaignTypeId);
    expect(script.hash()).toBe("0xf2b478d292b1bb310545fd6a5c1368c1c65c986025ef4e6bf62110c2295adef8");
    expect(value.stateTypeHash).toBe(points.stateTypeHash);
    expect(tx.inputs).toHaveLength(1);
    expect(tx.inputs[0].previousOutput.eq(points.initializationSeed)).toBe(true);
    expect(tx.inputs[0].previousOutput.eq(config.initializationSeed)).toBe(false);
    expect(tx.outputs).toHaveLength(2);
    expect(tx.outputs[0].type!.eq(f.pool) && tx.outputs[0].lock.eq(f.pool)).toBe(true);
    expect(tx.outputs[0].capacity).toBe(555n * CKB);
    expect(tx.outputs[1].lock.eq(f.actor)).toBe(true);
    expect(tx.outputs[1].capacity).toBe(BigInt(points.seedCapacityShannons) - 555n * CKB - 100_000n);
    expect(state).toMatchObject({
      owner: points.ownerLockHash, revision: 0n, concluded: false, reviewers: [], awards: [],
      quotas: [{ quest: 1, balances: [0n, 0n, 0n] }],
    });
    const pointsScript = ccc.Script.fromBytes(state.assets[1]);
    expect(pointsScript.args).toBe(points.protocolTypeHash);
    expect(pointsScript.codeHash).toBe(ccc.hexFrom(f.protocol.protocol_config.script_code_hashes.ckb_boost_points_udt_type_code_hash));
    await expect(pointsInitialization.fresh(f.signer, value, active)).resolves.toMatchObject({ version: 0n });
    expect(f.signOnly).not.toHaveBeenCalled();
    expect(f.rawSend).not.toHaveBeenCalled();
  });

  test("Points and unranked previews cannot be exchanged or passed through the default initializer", async () => {
    const p = fixture(points);
    const forPoints = await pointsInitialization.prepare(p.signer, active);
    expect(() => unrankedInitialization.validate(forPoints)).toThrow(/dedicated QA Points/);
    expect(() => validateWorkflowInitialization(forPoints)).toThrow(/dedicated QA Points/);
    await expect(prepareWorkflowInitialization(p.signer, points.campaignTypeId)).rejects.toThrow(/dedicated QA Points/);
    await expect(unrankedInitialization.prepare(p.signer, active)).rejects.toThrow(/authorized QA organizer/);
    const u = fixture();
    const forUnranked = await unrankedInitialization.prepare(u.signer, active);
    expect(() => pointsInitialization.validate(forUnranked)).toThrow(/dedicated QA Points/);
    await expect(pointsInitialization.prepare(u.signer, active)).rejects.toThrow(/authorized QA organizer/);
    expect(p.signOnly).not.toHaveBeenCalled();
    expect(u.signOnly).not.toHaveBeenCalled();
  });

  test("a valid but unrelated campaign owned by this organizer cannot consume the Points seed", async () => {
    const f = fixture(points);
    const id = h(999);
    f.snapshot.campaignTypeId = id;
    f.campaignCell.cellOutput.type!.args = ccc.hexFrom(ConnectedTypeID.encode({
      type_id: id, connected_key: points.protocolTypeHash,
    }));
    f.protocol.campaigns_approved = [id];
    f.sync();
    f.snapshot.capabilities = getCreationCapabilities(f.actorHash, f.protocolCell, f.protocol, {
      id, cell: f.campaignCell, data: f.data,
    });
    expect(f.snapshot.capabilities.roles.owner).toBe(true);
    await expect(pointsInitialization.prepare(f.signer, active)).rejects.toThrow(/authorized QA organizer/);
    expect(f.findCells).not.toHaveBeenCalled();
  });

  test.each(["wrong owner", "wrong seed", "wrong capacity", "spent", "revoked organizer", "wrong network"])(
    "%s blocks Points initialization before any wallet request", async kind => {
      const f = fixture(points);
      if (kind === "wrong owner") f.plain.cellOutput.lock = workflowOperatorLock();
      if (kind === "wrong seed") f.plain.outPoint = ccc.OutPoint.from(config.initializationSeed);
      if (kind === "wrong capacity") f.plain.cellOutput.capacity += 1n;
      if (kind === "spent") f.lives.delete(f.point(f.plain.outPoint));
      if (kind === "revoked organizer") f.protocol.endorsers_whitelist = [];
      if (kind === "wrong network") Object.assign(f.client, { addressPrefix: "ckb" });
      f.sync();
      await expect(pointsInitialization.prepare(f.signer, active)).rejects.toThrow();
      expect(f.signOnly).not.toHaveBeenCalled();
      expect(f.rawSend).not.toHaveBeenCalled();
    },
  );

  test("a prefix scan allows the same organizer's other pool but blocks a second seed for D04", async () => {
    const f = fixture(points);
    f.addPool(rewardWorkflowPoolScript(ccc.Script.fromBytes(config.campaignType)));
    const reviewed = await pointsInitialization.prepare(f.signer, active);
    expect(f.findCells).toHaveBeenCalledWith(expect.objectContaining({
      script: { codeHash: WORKFLOW_CODE.codeDataHash, hashType: "data2", args: "0x" },
      scriptType: "type", scriptSearchMode: "prefix",
    }));
    f.addPool(ccc.Script.from({
      ...f.pool, args: ccc.hexFrom(ccc.bytesConcat(h(2), points.protocolTypeHash, points.campaignTypeHash)),
    }));
    await expect(pointsInitialization.fresh(f.signer, reviewed, active)).rejects.toThrow(/another seed/);
    await expect(pointsInitialization.prepare(f.signer, active)).rejects.toThrow(/another seed/);
    expect(f.signOnly).not.toHaveBeenCalled();
  });

  test("a pool discovered after review and a duplicate pool both stop initialization", async () => {
    const f = fixture(points);
    const reviewed = await pointsInitialization.prepare(f.signer, active);
    const { outputData } = pointsInitialization.validate(reviewed);
    f.addPool(f.pool).outputData = outputData;
    await expect(pointsInitialization.fresh(f.signer, reviewed, active)).rejects.toThrow(/already exists/);
    f.addPool(f.pool).outputData = outputData;
    await expect(pointsInitialization.prepare(f.signer, active)).rejects.toThrow(/Multiple cells/);
    expect(f.rawSend).not.toHaveBeenCalled();
  });
});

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
