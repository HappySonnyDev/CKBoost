import {ccc} from "@ckb-ccc/connector-react";
import {CampaignData, ConnectedTypeID, ProtocolData} from "ssri-ckboost/types";
import pools from "@/config/reward-workflow-pools.json";
import unranked from "@/config/reward-workflow-unranked-test.json";
import {assertCampaignCanReopen, CampaignConcludedError} from "../campaign-reopen-check";
import {assertCampaignMutable, assertCampaignResultsOpen, needsConclusionCheck} from "../campaign-mutation";
import {getCreationCapabilities, readCreationAuthorization} from "../creation-authorization";
import {createCreationCampaignService} from "../creation-service";
import {encodeCampaignReviewers} from "../reviewer-access";
import {REVIEW_AUTH_TIMEOUT_MS} from "../review-request";
import {reviewRewardQaDeadline, submitRewardQaDeadline} from "../reward-qa-deadline";
import {rewardWorkflowPoolScript, WORKFLOW_CODE} from "../reward-workflow-code";
import {encodeRewardWorkflow} from "../reward-workflow-codec";
import {CKB, h, rewardQaFixture} from "./reward-qa.fixture";

let mockRuntime: unknown;
jest.mock("@ckb-ccc/connector-react", () => ({ccc: jest.requireActual("@ckb-ccc/core"), ssri: {ExecutorJsonRpc: jest.fn()}}));
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({getIsolatedRuntime: () => mockRuntime}));
jest.mock("../creation-authorization", () => ({...jest.requireActual("../creation-authorization"), readCreationAuthorization: jest.fn()}));
jest.mock("@/lib/ckb/protocol-cells", () => ({fetchProtocolCell: jest.fn()}));
jest.mock("@/lib/ckb/campaign-cells", () => ({fetchCampaignByTypeId: jest.fn()}));
jest.mock("../creation-service", () => ({createCreationCampaignService: jest.fn()}));
jest.mock("@/lib/pending-transactions", () => ({registerPendingTransaction: jest.fn()}));
jest.mock("../../../../packages/ssri-ckboost/dist", () => ({Campaign: jest.fn()}));

const now = 1_800_000_000;
beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers({now: now * 1000});
});
afterEach(() => {jest.useRealTimers();});

function fixture(owner?: ccc.ScriptLike) {
  const f = rewardQaFixture(owner);
  mockRuntime = f.runtime;
  const {campaignCell, data, protocolCell, snapshot} = f;
  const protocol = snapshot.protocolData;
  protocol.campaigns_approved = [f.campaignId];
  data.ending_time = now;
  const sync = () => {
    protocolCell.outputData = ccc.hexFrom(ProtocolData.encode(protocol));
    campaignCell.outputData = ccc.hexFrom(CampaignData.encode(data));
    snapshot.capabilities = getCreationCapabilities(f.actorHash, protocolCell, protocol,
      {id: snapshot.campaignTypeId!, cell: campaignCell, data});
  };
  sync();
  const cells: ccc.Cell[] = [];
  const page = jest.fn(async () => ({cells, lastCursor: "0x"}));
  Object.assign(f.client, {url: f.runtime.rpcUrl, findCellsPagedNoCache: page});
  function addPool(concluded = false, seed: number | null = 60, owner = f.actorHash) {
    const script = rewardWorkflowPoolScript(campaignCell.cellOutput.type!);
    if (seed != null) script.args = ccc.hexFrom(ccc.bytesConcat(h(seed), f.runtime.protocol.typeHash, campaignCell.cellOutput.type!.hash()));
    const outputData = encodeRewardWorkflow({
      owner, revision: 1n, concluded, assets: ["0x"], quotas: [{quest: 1, balances: [0n]}], reviewers: [], awards: [],
    });
    const row = ccc.Cell.from({outPoint: {txHash: h(seed ?? 60), index: 0},
      cellOutput: {capacity: 1000n * CKB, type: script, lock: script}, outputData});
    cells.push(row);
    f.lives.set(f.point(row.outPoint), row);
    return row;
  }
  jest.mocked(readCreationAuthorization).mockResolvedValue(snapshot);
  jest.mocked(createCreationCampaignService).mockImplementation(signer => ({
    updateCampaign: async (value: typeof data) => signer.sendTransaction(f.txFor(value)),
  } as never));
  const check = () => assertCampaignCanReopen(snapshot, () => true);
  const submit = () => submitRewardQaDeadline(f.signer, reviewRewardQaDeadline(snapshot, String(now + 600)), () => true, jest.fn(), f.storage);
  return {...f, check, submit, sync, cells, addPool, page, protocol};
}


// Independent QA published this result about 46 hours before the campaign deadline.
function earlyResult() {
  const f = fixture(ccc.Script.fromBytes(unranked.ownerScript));
  f.snapshot.campaignTypeId = unranked.campaignTypeId;
  f.protocol.campaigns_approved = [unranked.campaignTypeId as ccc.Hex];
  f.campaignCell.cellOutput.type = ccc.Script.fromBytes(unranked.campaignType);
  f.data.ending_time = now + 46 * 3600;
  f.sync();
  const submit = () => submitRewardQaDeadline(f.signer, reviewRewardQaDeadline(f.snapshot, String(now + 48 * 3600)), () => true, jest.fn(), f.storage);
  return {...f, submit};
}
test("a bound QA pool is checked before expiry without granting early reopening", async () => {
  const f = earlyResult();
  expect(needsConclusionCheck(f.snapshot)).toBe(true);
  await expect(assertCampaignMutable(f.snapshot, () => true)).rejects.toThrow("verify campaign results");
  const pool = f.addPool(false, null);
  expect(pool.cellOutput.type!.hash()).toBe(unranked.stateTypeHash);
  await expect(assertCampaignMutable(f.snapshot, () => true)).resolves.toBeUndefined();
  await expect(f.check()).rejects.toThrow("Only an expired campaign");
  f.cells.length = 0;
  f.addPool(true, null);
  await expect(assertCampaignMutable(f.snapshot, () => true)).rejects.toBeInstanceOf(CampaignConcludedError);
  await expect(assertCampaignResultsOpen(f.snapshot, () => true)).rejects.toThrow("changes are locked");
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
});
test("scopes early checks to known QA pools and keeps the existing authorization checks", async () => {
  const f = earlyResult();
  f.addPool(false, null);
  expect(needsConclusionCheck({...f.snapshot, campaignTypeId: pools.pools[0].campaignTypeId})).toBe(true);
  expect(needsConclusionCheck({...f.snapshot, campaignTypeId: f.campaignId})).toBe(false);
  expect(needsConclusionCheck({...f.snapshot, protocolCell: f.campaignCell})).toBe(false);
  expect(needsConclusionCheck({...f.snapshot, client: {addressPrefix: "ckb"} as ccc.Client})).toBe(false);
  f.protocol.campaigns_approved = [];
  f.sync();
  await expect(assertCampaignMutable(f.snapshot, () => true)).rejects.toThrow("verify campaign results");
  expect(f.page).not.toHaveBeenCalled();
});
test("one live pool check per active extension guard preserves existing campaign data", async () => {
  const f = earlyResult();
  f.addPool(false, null);
  await f.submit();
  expect(f.page).toHaveBeenCalledTimes(jest.mocked(readCreationAuthorization).mock.calls.length);
  expect(f.rawSend).toHaveBeenCalledTimes(1);
  const updated = CampaignData.decode(ccc.Transaction.from(f.rawSend.mock.calls[0][0]).outputsData[0]);
  const original = CampaignData.decode(f.campaignCell.outputData);
  expect(updated.ending_time).toBe(BigInt(now + 48 * 3600));
  expect(updated.staff_lock_hash_vec).toEqual(original.staff_lock_hash_vec);
  expect(updated.quests).toEqual(original.quests);
});

test.each(["before editing", "during signing"])("ongoing deadline extension stops on a bound conclusion %s", async stage => {
  const f = earlyResult();
  f.addPool(stage === "before editing", null);
  if (stage === "during signing") f.signOnly.mockImplementationOnce(async tx => {
    f.cells.length = 0;
    f.addPool(true, null);
    return tx;
  });
  await expect(f.submit()).rejects.toBeInstanceOf(CampaignConcludedError);
  expect(f.signOnly).toHaveBeenCalledTimes(stage === "during signing" ? 1 : 0);
  expect(f.rawSend).not.toHaveBeenCalled();
  expect(f.values.size).toBe(0);
});

test("the mutation gate checks an independent QA result even for a non-deadline edit",async()=>{
  const f=fixture();
  await expect(assertCampaignMutable(f.snapshot,()=>true)).resolves.toBeUndefined();
  f.addPool(true);
  await expect(assertCampaignMutable(f.snapshot,()=>true)).rejects.toThrow("changes are locked");
  expect(f.page).toHaveBeenCalledTimes(2);
  expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();
});

test("a missing QA pool read fails closed without changing other protocols",async()=>{
  const f=fixture();
  f.page.mockRejectedValueOnce(Error("offline"));
  await expect(assertCampaignMutable(f.snapshot,()=>true)).rejects.toThrow("verify campaign results");
  const foreign={...f.snapshot,protocolCell:{cellOutput:{type:{hash:()=>h(123)}}}} as unknown as typeof f.snapshot;
  await expect(assertCampaignMutable(foreign,()=>true)).resolves.toBeUndefined();
  expect(f.page).toHaveBeenCalledTimes(1);
});

test("an ordinary approved QA campaign is eligible exactly at the deadline without an independent pool", async () => {
  const f = fixture();
  await expect(f.check()).resolves.toBeUndefined();
  expect(f.page).toHaveBeenCalledWith({script: {codeHash: WORKFLOW_CODE.codeDataHash, hashType:"data2", args:"0x"},
    scriptType:"type", scriptSearchMode:"prefix", withData:true}, "asc", 64, undefined);
  expect(f.client.getCellLiveNoCache).toHaveBeenCalledTimes(2);
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
});

test("only a concluded pool or campaign marks the action permanently unavailable", async () => {
  const f = fixture();
  f.page.mockRejectedValueOnce(new Error("network"));
  await expect(f.check()).rejects.not.toBeInstanceOf(CampaignConcludedError);
  f.addPool(true);
  await expect(f.check()).rejects.toBeInstanceOf(CampaignConcludedError);
  f.cells.length = 0;
  f.data.status = 5;
  f.sync();
  await expect(f.check()).rejects.toBeInstanceOf(CampaignConcludedError);
  expect(() => reviewRewardQaDeadline(f.snapshot, String(now + 600))).toThrow(CampaignConcludedError);
});

test.each(["unapproved", "future", "invalid dates", "stored conclusion", "View", "pending Edit", "wrong RPC", "shared", "stale campaign", "stale protocol", "wallet changed"])(
  "blocks %s even with stale affirmative UI permissions", async reason => {
    const f = fixture();
    const stale = f.snapshot.capabilities;
    if (reason === "unapproved") f.protocol.campaigns_approved = [];
    if (reason === "future") f.data.ending_time = now + 1;
    if (reason === "invalid dates") f.data.starting_time = now;
    if (reason === "stored conclusion") f.data.status = 5;
    if (reason === "View" || reason === "pending Edit") {
      f.protocol.protocol_config.admin_lock_hash_vec = [];
      f.protocol.endorsers_whitelist = [];
      f.data.staff_lock_hash_vec = encodeCampaignReviewers([{lock:f.actorHash, permission:reason === "View" ? "view" : "edit",
        accepted:reason === "View"}]) as ccc.Hex[];
    }
    if (reason === "wrong RPC") Object.assign(f.client, {url:"https://another.invalid/"});
    if (reason === "shared") mockRuntime = null;
    if (reason === "stale campaign") f.lives.delete(f.point(f.campaignCell.outPoint));
    if (reason === "stale protocol") f.lives.delete(f.point(f.protocolCell.outPoint));
    if (reason === "wallet changed") f.signer.getRecommendedAddressObj = async () => ({script:f.campaignCell.cellOutput.lock} as ccc.Address);
    f.sync();
    f.snapshot.capabilities = stale;
    await expect(f.check()).rejects.toThrow();
  });

test("accepted Edit can reopen and the pool owner is the campaign lock owner, not the editor", async () => {
  const f = fixture();
  const owner = h(50);
  f.protocol.protocol_config.admin_lock_hash_vec = [owner];
  f.campaignCell.cellOutput.lock.args = ccc.hexFrom(ConnectedTypeID.encode({type_id:owner, connected_key:f.runtime.protocol.typeHash}));
  f.data.staff_lock_hash_vec = encodeCampaignReviewers([{lock:f.actorHash, permission:"edit", accepted:true}]) as ccc.Hex[];
  f.sync();
  f.addPool(false, 60, owner);
  await expect(f.check()).resolves.toBeUndefined();
});

test("matches any seed by protocol and full campaign script, ignoring unrelated concluded pools", async () => {
  const f = fixture();
  const other = f.addPool(true, 51);
  other.cellOutput.type!.args = ccc.hexFrom(ccc.bytesConcat(h(51), f.runtime.protocol.typeHash, f.campaignId));
  const differentProtocol = f.addPool(true, 52);
  differentProtocol.cellOutput.type!.args = ccc.hexFrom(ccc.bytesConcat(h(52), h(111), f.campaignCell.cellOutput.type!.hash()));
  f.addPool(false, 53);
  await expect(f.check()).resolves.toBeUndefined();
  expect(f.client.getCellLiveNoCache).toHaveBeenCalledTimes(3);
  f.addPool(true, 54);
  await expect(f.check()).rejects.toThrow(/pool is concluded/);
});

test.each(["missing live", "lock mismatch", "owner mismatch", "bad data", "duplicate pool", "malformed script"])(
  "fails closed on %s", async kind => {
    const f = fixture();
    const pool = f.addPool(false, 60, kind === "owner mismatch" ? h(90) : f.actorHash);
    if (kind === "missing live") f.lives.delete(f.point(pool.outPoint));
    if (kind === "lock mismatch") pool.cellOutput.lock = f.actor;
    if (kind === "bad data") pool.outputData = "0x";
    if (kind === "duplicate pool") f.addPool(false, 61).cellOutput = pool.cellOutput;
    if (kind === "malformed script") pool.cellOutput.type!.args = h(42);
    await expect(f.check()).rejects.toThrow();
  });

test("a known initialized pool cannot silently vanish from the index", async () => {
  const f = fixture();
  const id = pools.pools[0].campaignTypeId;
  f.snapshot.campaignTypeId = id;
  f.protocol.campaigns_approved = [id as ccc.Hex];
  f.campaignCell.cellOutput.type!.args = ccc.hexFrom(ConnectedTypeID.encode({type_id:id, connected_key:f.runtime.protocol.typeHash}));
  f.sync();
  await expect(f.check()).rejects.toThrow(/configured QA reward pool/);
});

test("completes the scan beyond a full page and rejects a missing cursor", async () => {
  const f = fixture();
  const unrelated = Array.from({length:64}, (_, i) => {
    const row = f.addPool(true, 100+i);
    row.cellOutput.type!.args = ccc.hexFrom(ccc.bytesConcat(h(100+i), f.runtime.protocol.typeHash, h(75)));
    return row;
  });
  const concluded = f.addPool(true, 64);
  f.page.mockResolvedValueOnce({cells:unrelated, lastCursor:"0x12"}).mockResolvedValueOnce({cells:[concluded], lastCursor:"0x13"});
  await expect(f.check()).rejects.toThrow(/pool is concluded/);
  f.page.mockResolvedValueOnce({cells:unrelated, lastCursor:""});
  await expect(f.check()).rejects.toThrow(/incomplete/);
});

test("account invalidation or a stalled index cannot grant permission", async () => {
  const f = fixture();
  let active = true;
  f.page.mockImplementationOnce(async () => {active = false; return {cells:[], lastCursor:"0x"};});
  await expect(assertCampaignCanReopen(f.snapshot, () => active)).rejects.toThrow(/wallet or page/);
  f.page.mockImplementationOnce(() => new Promise(() => {}));
  const stalled = expect(f.check()).rejects.toThrow(/timed out/);
  await jest.advanceTimersByTimeAsync(REVIEW_AUTH_TIMEOUT_MS);
  await stalled;
});

test("a conclusion immediately before signing blocks the wallet", async () => {
  const f = fixture();
  f.page.mockResolvedValueOnce({cells:[], lastCursor:"0x"});
  f.addPool(true);
  await expect(f.submit()).rejects.toThrow(/pool is concluded/);
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
});

test("a conclusion after simulated signing blocks broadcast, without creating an attempted receipt", async () => {
  const f = fixture();
  f.signOnly.mockImplementationOnce(async tx => {f.addPool(true); return tx;});
  await expect(f.submit()).rejects.toThrow(/pool is concluded/);
  expect(f.signOnly).toHaveBeenCalledTimes(1);
  expect(f.rawSend).not.toHaveBeenCalled();
  expect(f.values.size).toBe(0);
});

test("an ongoing extension skips pool checks and an eligible reopening can still submit in the mock", async () => {
  for (const expired of [false,true]) {
    const f = fixture();
    if (!expired) f.data.ending_time = now + 1;
    f.sync();
    await expect(f.submit()).resolves.toEqual(expect.stringMatching(/^0x/));
    expect(f.page.mock.calls.length > 0).toBe(expired);
    expect(f.rawSend).toHaveBeenCalledTimes(1);
    expect(f.values.size).toBe(1);
  }
});
