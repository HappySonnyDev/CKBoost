import { ccc } from "@ckb-ccc/connector-react";
import { encodeClaimablePoolData } from "ckb-claimable-pool-lock";
import release from "@/config/qa/reward-pool-code.json";
import { rewardQaFixture, h, CKB } from "./reward-qa.fixture";
import { workflowOperatorLock } from "../reward-workflow-code";
import { readCreationAuthorization } from "../creation-authorization";
import { verifyOriginalClaimPins } from "../completion-claim-code";
import { verifyQaAchievementClaimSignature } from "../qa-achievements-claim-transactions";
import { QA_UDT_TYPE_SCRIPT } from "../qa-udt-setup";
import { readManagedCampaign, readManagedPools, readPoolSelection } from "../reward-pool-reader";
import type { ManagedPool, PoolAsset } from "../reward-pool-model";
import { matchRecoveryBody, recoveryBody } from "../reward-pool-tx";
import { prepareRecovery, submitRecovery, checkRecovery, listRecoveries, resumeRecovery } from "../reward-pool-action";

let mockRuntime: ReturnType<typeof rewardQaFixture>["runtime"] | null;
jest.mock("@ckb-ccc/connector-react", () => ({ ccc: jest.requireActual("@ckb-ccc/core") }));
jest.mock("@/config/qa/reward-pool-code.json", () => ({ independent: null }));
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({ getIsolatedRuntime: () => mockRuntime }));
jest.mock("@/lib/ckb/protocol-cells", () => ({ fetchProtocolCell: jest.fn() }));
jest.mock("@/lib/ckb/campaign-cells", () => ({ fetchCampaignByTypeId: jest.fn() }));
jest.mock("@/lib/pending-transactions", () => ({ registerPendingTransaction: jest.fn() }));
jest.mock("../creation-authorization", () => ({ ...jest.requireActual("../creation-authorization"), readCreationAuthorization: jest.fn() }));
jest.mock("../reward-pool-reader", () => ({ readManagedCampaign: jest.fn(), readManagedPools: jest.fn(), readPoolSelection: jest.fn() }));
jest.mock("../completion-claim-code", () => ({ verifyOriginalClaimPins: jest.fn() }));
jest.mock("../qa-achievements-claim-transactions", () => ({ verifyQaAchievementClaimSignature: jest.fn() }));
jest.mock("../qa-udt-setup", () => ({
  QA_UDT_TYPE_SCRIPT: { codeHash: "0x" + "56".repeat(32), args: "0x" + "45".repeat(32), hashType: "type" },
  QA_UDT_CODE_PIN: { typeHash: "0x" + "56".repeat(32), outPoint: { txHash: "0x" + "67".repeat(32), index: 0 } },
}));

const current = () => true;
const onStage = jest.fn();
let account = 0;
function fixture() {
  // The shared transport retains unsaved signatures in memory by wallet.
  const owner = workflowOperatorLock();
  owner.args = ("0x12" + (++account).toString(16).padStart(40, "0") + "00") as ccc.Hex;
  const f = rewardQaFixture(owner);
  mockRuntime = f.runtime;
  const scope = { actor: f.actor.hash(), signer: f.signer };
  const rows: ManagedPool[] = [];
  const lock = ccc.Script.from({ codeHash: f.runtime.claimablePool.typeHash, hashType: "type", args: scope.actor });
  const points = ccc.Script.from({ codeHash: f.runtime.current.testnet.ckboostPointsUdt!.typeHash,
    hashType: "type", args: f.runtime.protocol.typeHash });
  function add(asset: PoolAsset = "ckb", remaining = 0n, campaignId: string = f.campaignId) {
    const type = asset === "points" ? points : asset === "qaudt" ? QA_UDT_TYPE_SCRIPT : undefined;
    const outputData = encodeClaimablePoolData(remaining ? [{ claimantLockHash: h(73), amount: remaining }] : []);
    const storage = 320n * CKB;
    const cell = ccc.Cell.from({ outPoint: { txHash: h(40 + rows.length), index: 2 },
      cellOutput: { capacity: storage + (type ? 0n : remaining), lock, type }, outputData });
    f.lives.set(f.point(cell.outPoint), cell);
    const row: ManagedPool = {
      id: f.point(cell.outPoint), cell, campaignId, asset, remaining, storage, questId: 1,
      campaignTitle: "Campaign", questTitle: "Quest", claimed: remaining ? 1 : 2, total: 2, members: [], concluded: true,
    };
    rows.push(row);
    return row;
  }
  jest.mocked(readCreationAuthorization).mockResolvedValue(f.snapshot);
  jest.mocked(readManagedPools).mockResolvedValue(rows);
  jest.mocked(readPoolSelection).mockResolvedValue({snapshot: f.snapshot, pools: rows});
  jest.mocked(readManagedCampaign).mockResolvedValue({ campaign: f.campaignCell, concluded: true });
  const estimate = jest.fn(async () => 1_000_000n);
  const known = jest.fn<Promise<Partial<ccc.ClientTransactionResponse> | undefined>, [ccc.Hex]>(async () => undefined);
  const tip = { number: 105n };
  Object.assign(f.client, {
    url: f.runtime.rpcUrl, getTransactionNoCache: known, estimateCycles: estimate,
    getTipHeader: async () => tip, getHeaderByNumberNoCache: async () => ({ hash: h(83) }),
    findCellsPaged: async () => ({ cells: [f.plain] }),
  });
  // Synthetic marker only. No wallet or remote Testnet is accessed in this suite.
  f.signOnly.mockImplementation(async tx => {
    tx.witnesses[tx.inputs.length - 1] = ccc.hexFrom(ccc.WitnessArgs.from({ lock: ccc.hexFrom(new Uint8Array(85).fill(1)) }).toBytes());
    return tx;
  });
  const sent = () => ccc.Transaction.from(f.rawSend.mock.calls[0][0]);
  const start = async () => submitRecovery(scope, await prepareRecovery(scope, rows, "all", current), current, onStage);
  return { ...f, scope, rows, add, known, estimate, tip, sent, start };
}

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
});

test.each(["ckb", "points", "qaudt"] as const)("force recycles a single %s pool without retaining claim data or diverting rewards", async asset => {
  const f = fixture();
  const remaining = asset === "ckb" ? 9n * CKB : 17n;
  const pool = f.add(asset, remaining);
  const preview = await prepareRecovery(f.scope, [pool], "force", current);
  expect(f.signOnly).not.toHaveBeenCalled();
  const receipt = await submitRecovery(f.scope, preview, current, onStage);
  const tx = f.sent();
  expect(onStage.mock.calls.flat()).toEqual(["wallet", "submitting", "confirming"]);
  expect(tx.inputs).toHaveLength(2);
  expect(tx.outputs.every(o => o.lock.eq(f.actor))).toBe(true);
  expect(receipt.status).toBe("pending");
  expect(preview.fee).toEqual(100_000n);
  const change = tx.outputs.length - 1;
  expect(tx.outputs[change].type).toBeFalsy();
  expect(tx.outputsData[change]).toBe("0x");
  expect(tx.outputs[change].capacity - f.plain.cellOutput.capacity).toBe(receipt.returnedCkb);
  expect(receipt.returnedCkb).toBe(pool.cell.cellOutput.capacity - receipt.tokenStorage - receipt.fee);
  if (asset !== "ckb") {
    expect(tx.outputs).toHaveLength(2);
    expect(tx.outputs[0].type?.eq(pool.cell.cellOutput.type!)).toBe(true);
    expect(tx.outputs[0].capacity).toBe(144n * CKB);
    expect(tx.outputsData[0]).toBe(ccc.hexFrom(ccc.numToBytes(remaining, 16)));
  } else {
    expect(receipt.tokenStorage).toBe(0n);
    expect(tx.outputs).toHaveLength(1);
  }
  expect(verifyOriginalClaimPins).toHaveBeenCalled();
  expect(verifyQaAchievementClaimSignature).toHaveBeenCalled();
});

test("empty native, Points and QAUDT pools become one plain output, with local canonical history", async () => {
  const f = fixture();
  f.add(); f.add("points"); f.add("qaudt", 0n, h(105));
  const pending = await f.start();
  const tx = f.sent();
  expect(tx.outputsData).toEqual(["0x"]);
  expect(tx.outputs[0].capacity).toEqual(1060n * CKB - 100_000n);
  expect(tx.cellDeps).toHaveLength(6);
  expect(listRecoveries(f.scope)).toEqual([pending]);
  expect(listRecoveries({ ...f.scope, actor: h(5) })).toEqual([]);
  expect(listRecoveries({ ...f.scope, campaignId: h(11) })).toEqual([]);
  expect(listRecoveries({ ...f.scope, campaignId: h(105) })).toEqual([pending]);
  f.known.mockResolvedValue({ status: "committed", transaction: tx, blockNumber: 101n, blockHash: h(83) });
  expect((await checkRecovery(f.scope, pending, current)).status).toBe("pending");
  f.tip.number = 106n;
  const done = await checkRecovery(f.scope, pending, current);
  expect(done.status).toBe("confirmed");
  expect(listRecoveries(f.scope)).toEqual([done]);
  expect(f.signOnly).toHaveBeenCalledTimes(1);
  expect(f.rawSend).toHaveBeenCalledTimes(1);
});

test("only the exact recorded recycler can spend, regardless of roles, with a matching owner input", async () => {
  const f = fixture();
  const p = f.add();
  p.cell.cellOutput.lock.args = h(5);
  await expect(f.start()).rejects.toThrow(/recorded/);
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
});

test("the largest review bounds concurrent reads and repeats campaign checks on signing", async () => {
  const f = fixture();
  for (let i = 0; i < 16; i++) f.add(i % 2 ? "points" : "ckb", 0n, h(500 + i));
  let live = 0, peak = 0;
  jest.mocked(f.client.getCellLiveNoCache).mockImplementation(async p => {
    peak = Math.max(peak, ++live);
    await Promise.resolve();
    live--;
    return f.lives.get(f.point(p));
  });
  const preview = await prepareRecovery(f.scope, f.rows, "all", current);
  expect(readPoolSelection).toHaveBeenCalledWith(f.scope, current, new Set(f.rows.map(row => row.id)));
  expect(readManagedCampaign).not.toHaveBeenCalled();
  expect(peak).toBe(2);
  expect(f.client.getCellLiveNoCache).toHaveBeenCalledTimes(18);
  expect(verifyOriginalClaimPins).toHaveBeenCalledTimes(2);
  jest.mocked(readManagedCampaign).mockResolvedValueOnce({campaign: f.campaignCell, concluded: false});
  await expect(submitRecovery(f.scope, preview, current, onStage)).rejects.toThrow(/conclude/);
  expect(readManagedCampaign).toHaveBeenCalledTimes(2);
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
});

test("a mixed batch pins both old and independent QA pool code cells and refuses a third deployment", () => {
  const f = fixture();
  const prior = f.runtime.claimablePool;
  const independent = { ...prior, typeHash: h(201), transactionHash: h(202), index: "0x0" };
  const older = f.add();
  const newer = f.add("points");
  newer.cell.cellOutput.lock = ccc.Script.from({ ...newer.cell.cellOutput.lock, codeHash: independent.typeHash });
  const build = () => recoveryBody(f.protocolCell, [older.cell, newer.cell], f.plain, false);
  expect(build).toThrow(/recorded/);
  Object.assign(release, { independent });
  try {
    const body = build();
    expect(body.pins.map(p => p.typeHash)).toEqual([
      prior.typeHash, independent.typeHash, f.runtime.current.testnet.ckboostPointsUdt!.typeHash,
    ]);
    expect(body.tx.outputsData).toEqual(["0x"]);
    newer.cell.cellOutput.lock.codeHash = h(203);
    expect(build).toThrow(/recorded/);
  } finally {
    Object.assign(release, { independent: null });
  }
});

test("never silently switches from normal recovery to forced recovery or switches selections", async () => {
  const f = fixture();
  const full = f.add(), unclaimed = f.add("points", 40n);
  await expect(f.start()).rejects.toThrow(/force recycle/);
  await expect(prepareRecovery(f.scope, [full], "force", current)).rejects.toThrow();
  await expect(prepareRecovery(f.scope, [unclaimed], "recover", current)).rejects.toThrow();
  await expect(prepareRecovery(f.scope, [full, unclaimed], "force", current)).rejects.toThrow();
  await expect(prepareRecovery(f.scope, [full, full], "all", current)).rejects.toThrow();
  await expect(prepareRecovery(f.scope, [], "all", current)).rejects.toThrow();
  await expect(prepareRecovery(f.scope, [{ ...full, id: "foreign" }], "all", current)).rejects.toThrow();
  unclaimed.concluded = false;
  await expect(prepareRecovery(f.scope, [unclaimed], "force", current)).rejects.toThrow(/concluded/);
  expect(f.signOnly).not.toHaveBeenCalled();
});

test("refuses a stale conclusion, changed displayed amount, foreign Testnet RPC and spent pool before signature", async () => {
  const f = fixture();
  const pool = f.add();
  const prepare = () => prepareRecovery(f.scope, [pool], "recover", current);
  const review = await prepare();
  review.returnedCkb += 1n;
  await expect(submitRecovery(f.scope, review, current, onStage)).rejects.toThrow(/review changed/);
  const exact = await prepare();
  jest.mocked(readManagedCampaign).mockResolvedValueOnce({ campaign: f.campaignCell, concluded: false });
  await expect(submitRecovery(f.scope, exact, current, onStage)).rejects.toThrow(/conclude/);
  f.lives.delete(f.point(pool.cell.outPoint));
  await expect(prepare()).rejects.toThrow(/spent/);
  Object.assign(f.client, { url: "https://another-rpc.invalid" });
  await expect(prepare()).rejects.toThrow(/independent/);
  expect(f.signOnly).not.toHaveBeenCalled();
});

test("refuses changed asset balance, unrecognized assets, output substitution and extra witnesses", () => {
  const f = fixture();
  const pool = f.add("points", 7n);
  const build = () => recoveryBody(f.protocolCell, [pool.cell], f.plain, true);
  const body = build();
  const wrong = body.tx.clone();
  wrong.outputs[0].capacity += 1n;
  expect(() => matchRecoveryBody(body, ccc.hexFrom(wrong.toBytes()), wrong.hash(), false)).toThrow(/changed/);
  const extra = body.tx.clone();
  extra.witnesses.push("0x");
  expect(() => matchRecoveryBody(body, ccc.hexFrom(extra.toBytes()), extra.hash(), false)).toThrow(/changed/);
  pool.cell.outputData = ("0x08" + pool.cell.outputData.slice(4)) as ccc.Hex;
  expect(build).toThrow(/balance/);
  pool.cell.cellOutput.type!.args = h(34);
  expect(build).toThrow(/Unknown/);
});

test("rechecks the live pool after wallet approval and before broadcast", async () => {
  const f = fixture();
  const pool = f.add();
  f.estimate.mockImplementationOnce(async () => {
    f.lives.delete(f.point(pool.cell.outPoint));
    return 100n;
  });
  await expect(f.start()).rejects.toThrow(/spent/);
  expect(f.signOnly).toHaveBeenCalledTimes(1);
  expect(f.rawSend).not.toHaveBeenCalled();
  const [signed] = listRecoveries(f.scope);
  expect(signed.status).toBe("signed");
  const spender = ccc.Transaction.from({ inputs: [{ previousOutput: pool.cell.outPoint }], outputs: [f.plain.cellOutput] });
  Object.assign(f.client, { findTransactionsPaged: async () => ({
    transactions: [{ txHash: spender.hash(), cells: [{ isInput: true }] }],
  }) });
  f.known.mockImplementation(async hash => hash === spender.hash() ?
    { status: "committed", transaction: spender, blockNumber: 101n, blockHash: h(83) } : undefined);
  expect((await checkRecovery(f.scope, signed, current)).status).toBe("signed");
  f.tip.number = 106n;
  expect((await checkRecovery(f.scope, signed, current)).status).toBe("rejected");
  expect(f.rawSend).not.toHaveBeenCalled();
});

test("a transient preflight failure resumes the exact signed transaction once and never repeats a timed-out submission", async () => {
  const f = fixture();
  f.add();
  f.estimate.mockRejectedValueOnce(Error("preflight"));
  await expect(f.start()).rejects.toThrow("preflight");
  const [signed] = listRecoveries(f.scope);
  expect(signed.status).toBe("signed");
  f.rawSend.mockRejectedValueOnce(Error("timeout"));
  await expect(resumeRecovery(f.scope, signed, current, onStage)).rejects.toThrow("timeout");
  const [pending] = listRecoveries(f.scope);
  expect(pending.status).toBe("pending");
  await expect(resumeRecovery(f.scope, pending, current, onStage)).rejects.toThrow(/attempted/);
  await expect(f.start()).rejects.toThrow(/saved recovery/);
  expect((await checkRecovery(f.scope, pending, current)).status).toBe("pending");
  expect(f.rawSend).toHaveBeenCalledTimes(1);
  expect(f.signOnly).toHaveBeenCalledTimes(1);
  f.known.mockResolvedValue({ status: "rejected", transaction: f.sent() });
  expect((await checkRecovery(f.scope, pending, current)).status).toBe("rejected");
  expect(listRecoveries(f.scope)[0].status).toBe("rejected");
});
