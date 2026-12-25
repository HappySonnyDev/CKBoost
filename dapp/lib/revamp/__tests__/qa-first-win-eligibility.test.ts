import {ccc} from "@ckb-ccc/connector-react";
import {AchievementDataVec, CampaignData, ConnectedTypeID, ProtocolData, UserData} from "ssri-ckboost/types";
import config from "@/config/reward-workflow-unranked-test.json";
import {h, rewardQaFixture} from "./reward-qa.fixture";
import {assertQaFirstWinEligibility, readQaFirstWinEligibility, verifyQaFirstWinBadge} from "../qa-first-win-eligibility";
import {readQaFirstSubmissionEligibility} from "../qa-achievements-reader";
import type {ProfileBadgeResult} from "../profile-badges";
import {qaFirstSubmissionEligibility, QA_ACHIEVEMENTS_OWNER, QA_ACHIEVEMENTS_PROTOCOL} from "../qa-achievements-model";
import {rewardWorkflowPoolScript, workflowWalletDeps, WORKFLOW_CODE} from "../reward-workflow-code";
import {claimWorkflowAwards, encodeRewardWorkflow, type WorkflowState} from "../reward-workflow-codec";
import type {ProfileReadScope} from "../profile-model";

jest.mock("@ckb-ccc/connector-react", () => ({ccc: jest.requireActual("@ckb-ccc/core")}));
let mockRuntime: unknown;
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({getIsolatedRuntime: () => mockRuntime}));
jest.mock("@/lib/ckb/protocol-cells", () => ({fetchProtocolCell: jest.fn()}));
jest.mock("@/lib/ckb/campaign-cells", () => ({fetchCampaignByTypeId: jest.fn()}));
jest.mock("@/lib/pending-transactions", () => ({registerPendingTransaction: jest.fn()}));
jest.mock("../qa-achievements-reader", () => ({readQaFirstSubmissionEligibility: jest.fn()}));

const txHash = "0xc0f049b1fbba422b5481b6ef03afe82fe73e5d0daf96191f65b7e9a306abbcb0";
const blockHash = "0xdbe0b48388e2070311021c1ed76c0c7b5b6923ecd51f7e84ec386ac627a72494";
const winner = "0xd6ea96930252bb6b8df227848fae5a243812d18fcaa2bd182e2f580effb54e17";
const blockNumber = 23_404_203n;

// Rebuild the public raw transaction to exercise the real hash, without any
// witnesses. RPC responses use local fixtures and the publication block time.
function fixture(claimed = false) {
  const f = rewardQaFixture(ccc.Script.fromBytes(config.ownerScript));
  mockRuntime = f.runtime;
  const {client, protocolCell, campaignCell, runtime, lives, point} = f;
  const protocol = f.snapshot.protocolData;
  protocol.campaigns_approved = [config.campaignTypeId];
  protocol.protocol_config.admin_lock_hash_vec = [QA_ACHIEVEMENTS_OWNER];
  protocol.protocol_config.script_code_hashes.ckb_boost_achievement_type_code_hash =
    ccc.hexFrom(runtime.current.testnet.ckboostAchievementType!.typeHash);
  protocolCell.outputData = ccc.hexFrom(ProtocolData.encode(protocol));
  campaignCell.cellOutput.type = ccc.Script.fromBytes(config.campaignType);
  f.data.quests[0].accepted_submission_user_type_ids = [winner];
  campaignCell.outputData = ccc.hexFrom(CampaignData.encode(f.data));
  const lock = ccc.Script.from({codeHash:f.actor.codeHash, hashType:"type", args:"0x127df38a45da9580f1168633a64f7f227ba43d442700"});
  const user = ccc.Cell.from({outPoint:{txHash:h(40), index:0}, cellOutput:{capacity:100_000_000_000n, lock, type:{
    codeHash:runtime.current.testnet.ckboostUserType!.typeHash, hashType:"type",
    args:ccc.hexFrom(ConnectedTypeID.encode({type_id:winner, connected_key:QA_ACHIEVEMENTS_PROTOCOL})),
  }}, outputData:ccc.hexFrom(UserData.encode({
    verification_data:{telegram_personal_chat_id:0, identity_verification_data:"0x"},
    total_points_earned:1, last_activity_timestamp:1_796_000_000, profile_data:[], last_bonus_streak_at:0, submission_records:[],
  }))});
  const scope: ProfileReadScope = {client, protocolCell, protocol:ProtocolData.decode(protocolCell.outputData), protocolHash:QA_ACHIEVEMENTS_PROTOCOL,
    walletLock:lock, lockHash:lock.hash(), network:"testnet", address:ccc.Address.fromScript(lock, client).toString()};
  const poolType = rewardWorkflowPoolScript(campaignCell.cellOutput.type);
  const asset = (codeHash: ccc.Hex, args: ccc.Hex) => ccc.hexFrom(ccc.Script.from({codeHash,hashType:"type",args}).toBytes());
  const state: WorkflowState = {
    owner:f.actorHash, revision:2n, concluded:true, reviewers:[],
    assets:["0x",asset("0xfcb4b762e3222b603771811b8abe6b054a480a0f5d8011fd9fff266d72189a5e", QA_ACHIEVEMENTS_PROTOCOL),
      asset("0x25c29dc317811a6f6f3985a7a9ebc4838bd388d19d0feeecf0bcd60f6c0975bb", QA_ACHIEVEMENTS_OWNER)],
    quotas:[{quest:1, balances:[100_000_000n,0n,0n]}],
    awards:[{quest:1, user:winner, lock:ccc.hexFrom(lock.toBytes()), rank:0, amounts:[100_000_000n,0n,0n], mainnetCkb:0n, claimed:false}],
  };
  const transaction = ccc.Transaction.from({
    inputs:[0,1].map(index=>({previousOutput:{txHash:"0x95ca657fdb023f3881559615cc77673713ad9aac3910139129b9154cd3c634aa",index}})),
    cellDeps:[...[WORKFLOW_CODE.transactionHash, "0xb6630231c479db90a5da88e596cc45cbe7adbf46f7c91ee41080fb78d498d417",
      config.initializationSeed.txHash, "0x3c9658f92bcb7d15ce900309fa0009d2141f01cfa610c806d846f0b18f0febb4"].map(hash =>
      ({outPoint:{txHash:hash,index:0},depType:"code" as const})), ...workflowWalletDeps()],
    outputs:[{capacity:72_800_000_000n, lock:poolType, type:poolType}, {capacity:798_299_582_920n, lock:f.actor}],
    outputsData:[encodeRewardWorkflow(state),"0x"],
  });
  expect(transaction.hash()).toBe(txHash);
  const pool = ccc.Cell.from({outPoint:{txHash:claimed ? h(98) : txHash, index:0}, cellOutput:transaction.outputs[0].clone(),
    outputData:encodeRewardWorkflow(claimed ? claimWorkflowAwards(state,lock.hash()) : state)});
  for (const cell of [user, pool]) lives.set(point(cell.outPoint), cell);
  const poolIndex = [pool];
  const header = {number:blockNumber, hash:blockHash, timestamp:1_797_409_731_928n};
  const tip = {number:blockNumber+5n};
  const publication = {status:"committed", blockHash, blockNumber, transaction};
  const readTx = jest.fn(async() => publication);
  Object.assign(client, {
    url:"https://testnet.ckb.dev", getTransactionNoCache:readTx,
    getHeaderByNumberNoCache:jest.fn(async()=>header), getTipHeader:jest.fn(async()=>tip),
    findCellsPagedNoCache:jest.fn(async (query: {scriptSearchMode: string}) => ({
      cells:query.scriptSearchMode === "prefix" ? poolIndex : [campaignCell],
    })),
  });
  return {scope, user, client, header, publication, tip, pool, poolIndex, state, readTx, f,
    read:(guard?:()=>boolean) => readQaFirstWinEligibility(scope,user,guard)};
}

describe("QA First Win read-only eligibility", () => {
  it.each([false,true])("recognizes the published rank-zero bonus before or after payout (claimed=%s)", async paid => {
    const {read, user, client, header, f} = fixture(paid);
    const value = await read();
    expect(value).toEqual({eligible:true, earnedAt:Number(header.timestamp), campaignTypeId:config.campaignTypeId,
      stateTypeHash:config.stateTypeHash, publicationTxHash:txHash, userTypeId:winner, lockHash:user.cellOutput.lock.hash()});
    expect(client.getTransactionNoCache).toHaveBeenCalledWith(txHash);
    expect(client.getHeaderByNumberNoCache).toHaveBeenCalledWith(blockNumber);
    expect(() => assertQaFirstWinEligibility(value,user)).not.toThrow();
    for (const changed of [{eligible:false},{earnedAt:123},{userTypeId:h(1)},{lockHash:h(1)},{stateTypeHash:h(1)},
      {publicationTxHash:h(1)},{campaignTypeId:h(1)}]) expect(() => assertQaFirstWinEligibility({...value,...changed},user)).toThrow();
    expect(f.rawSend).not.toHaveBeenCalled();
    expect(f.signOnly).not.toHaveBeenCalled();
  });

  it("reports a distinct user as ineligible and rejects either half of a mismatched winner identity", async () => {
    const {scope,user,read,f} = fixture();
    const original = user.cellOutput.type!.args;
    user.cellOutput.type!.args = ccc.hexFrom(ConnectedTypeID.encode({type_id:h(42),connected_key:scope.protocolHash}));
    await expect(read()).rejects.toThrow(/User and wallet/);
    scope.walletLock = user.cellOutput.lock = f.actor;
    scope.address = ccc.Address.fromScript(f.actor, scope.client).toString();
    scope.lockHash = f.actorHash;
    await expect(read()).resolves.toMatchObject({eligible:false,earnedAt:null});
    user.cellOutput.type!.args = original;
    await expect(read()).rejects.toThrow(/User and wallet/);
  });

  it("rejects foreign scopes before any query, and stops when the caller's guard changes", async () => {
    const {scope, read, readTx} = fixture();
    scope.network = "mainnet";
    await expect(read()).rejects.toThrow(/isolated QA/);
    scope.network = "testnet";
    Object.assign(scope.client,{url:"https://example.invalid"});
    await expect(read()).rejects.toThrow(/endpoint/);
    expect(readTx).not.toHaveBeenCalled();
    Object.assign(scope.client,{url:"https://testnet.ckb.dev"});
    await expect(read(() => readTx.mock.calls.length === 0)).rejects.toThrow(/no longer current/);
  });

  it("does not turn a pending, rearranged, insufficiently confirmed or tampered publication into a win", async () => {
    const {read, header, publication, tip} = fixture();
    publication.status = "pending";
    await expect(read()).rejects.toThrow(/six canonical/);
    publication.status = "committed";
    header.hash = h(49);
    await expect(read()).rejects.toThrow(/six canonical/);
    header.hash = blockHash;
    tip.number--;
    await expect(read()).rejects.toThrow(/six canonical/);
    tip.number++;
    header.timestamp = 1_797_410_000n;
    await expect(read()).rejects.toThrow(/time is unavailable/);
    header.timestamp *= 1_000n;
    publication.transaction.outputs[0].capacity++;
    await expect(read()).rejects.toThrow(/six canonical/);
  });

  it("rejects ambiguous pools, mismatched winners, changed quest acceptance and stale data", async () => {
    const {read, pool, poolIndex, state, f, user} = fixture();
    poolIndex.push(pool);
    await expect(read()).rejects.toThrow(/ambiguous/);
    poolIndex.pop();
    state.awards[0].rank = 1;
    pool.outputData = encodeRewardWorkflow(state);
    await expect(read()).rejects.toThrow(/unranked/);
    state.awards[0].rank = 0;
    pool.outputData = encodeRewardWorkflow(state);
    f.data.quests[0].accepted_submission_user_type_ids = [h(1)];
    f.campaignCell.outputData = ccc.hexFrom(CampaignData.encode(f.data));
    await expect(read()).rejects.toThrow(/accepted contributor/);
    f.data.quests[0].accepted_submission_user_type_ids = [winner];
    f.campaignCell.outputData = ccc.hexFrom(CampaignData.encode(f.data));
    f.lives.delete(f.point(user.outPoint));
    await expect(read()).rejects.toThrow(/no longer live/);
  });

  it("rejects inconsistent indexed data for the exact published output", async () => {
    const {read, pool} = fixture();
    pool.cellOutput.capacity++;
    await expect(read()).rejects.toThrow(/published output/);
  });
});

describe("optional QA First Quest Win details", () => {
  function registry(claimed: boolean, telegram = false) {
    const {scope, user, client, header, readTx, f} = fixture();
    const type = ccc.Script.from({codeHash:scope.protocol.protocol_config.script_code_hashes.ckb_boost_achievement_type_code_hash,
      hashType:"type", args:ccc.hexFrom(ConnectedTypeID.encode({
        type_id:"0x53cc7286f311fb5f4ad7b100309286411acdf765879cc8db40a365058f0741cb",
        connected_key:scope.protocolHash,
      }))});
    const granted = Number(header.timestamp) + 60_000;
    const data = ccc.hexFrom(AchievementDataVec.encode([
      {achievement_title:"First Submission", achievement_metadata:"", receiver_user_record_vec:[]},
      {achievement_title:"First Quest Win", achievement_metadata:"", receiver_user_record_vec:claimed ?
        [{receiver_user_type_hash:user.cellOutput.type!.hash(), granted_at:granted}] : []},
      ...(telegram ? [{achievement_title:"Telegram Verification", achievement_metadata:"", receiver_user_record_vec:[]}] : []),
    ]));
    const definitionCell = ccc.Cell.from({outPoint:{txHash:h(73),index:0},
      cellOutput:{capacity:ccc.fixedPointFrom(1000), lock:scope.protocolCell.cellOutput.lock, type}, outputData:data});
    const point = f.point(definitionCell.outPoint);
    f.lives.set(point,definitionCell);
    scope.protocol.protocol_config.achievement_type_hashes = [type.hash()];
    scope.protocolCell.outputData = ccc.hexFrom(ProtocolData.encode(scope.protocol));
    const proof = jest.mocked(readQaFirstSubmissionEligibility);
    proof.mockReset().mockResolvedValue({scope, definitionCell, userCell:user,
      eligibility: qaFirstSubmissionEligibility(scope,definitionCell,user)});
    const common = {metadataNeventId:"", description:null, image:{kind:"none" as const}};
    const source: ProfileBadgeResult = {definitionsStatus:"ready", eligibilityUnavailableReason:"Not verified", badges:[
      {...common,id:`${type.hash()}:0`,title:"First Submission",classification:"first-submission",claimed:false,claimedAt:null,claimable:null},
      {...common,id:`${type.hash()}:1`,title:"First Quest Win",classification:"first-quest-win",claimed,
        claimedAt:claimed ? granted : null, claimable:claimed ? false : null},
    ]};
    if (telegram) source.badges.push({...common,id:`${type.hash()}:2`,title:"Telegram Verification",
      classification:"telegram-verification",claimed:false,claimedAt:null,claimable:null});
    const controller = new AbortController();
    const target = {address:scope.address, lockHash:scope.lockHash};
    return {source,header,proof,readTx,target,controller,spend:() => f.lives.delete(point),
      verify:() => verifyQaFirstWinBadge(source,client,scope.protocolCell,target,controller.signal)};
  }
  it.each([false,true])("enriches only a matching receiver and keeps unrelated eligibility unknown (claimed=%s)", async claimed => {
    const {source,header,verify,proof} = registry(claimed);
    const result = await verify();
    expect(proof).toHaveBeenCalledWith(expect.objectContaining({requireFirstWin:true}));
    expect(result.badges[1]).toMatchObject({claimed,claimable:!claimed,earnedAt:Number(header.timestamp)});
    expect(result.badges[0]).toBe(source.badges[0]);
    expect(result.eligibilityUnavailableReason).toBe("Not verified");
    expect(source.badges[1].earnedAt).toBeUndefined();
  });
  it("skips verification for an unrelated lock, registry or cancelled view", async () => {
    const {source,verify,proof,target,controller} = registry(false);
    const original = target.lockHash;
    target.lockHash = h(9);
    await expect(verify()).resolves.toBe(source);
    target.lockHash = original;
    const id = source.badges[1].id;
    source.badges[1].id = "foreign:1";
    await expect(verify()).resolves.toBe(source);
    source.badges[1].id = id;
    controller.abort();
    await expect(verify()).resolves.toBe(source);
    expect(proof).not.toHaveBeenCalled();
  });
  it.each([false,true])("keeps First Quest Win verification after the Telegram append (claimed=%s)", async claimed => {
    const {source,header,verify} = registry(claimed, true);
    const result = await verify();
    expect(result.badges[1]).toMatchObject({claimed,claimable:!claimed,earnedAt:Number(header.timestamp)});
    expect(result.badges[2]).toBe(source.badges[2]);
    expect(result.badges[2].claimable).toBeNull();
  });
  it("does not enrich a stale list or an unknown third definition", async () => {
    const {source,verify,proof,readTx} = registry(false,true);
    const telegram = source.badges[2];
    telegram.id = "foreign:2";
    await expect(verify()).resolves.toBe(source);
    expect(proof).not.toHaveBeenCalled();
    source.badges.pop();
    await expect(verify()).resolves.toBe(source);
    expect(readTx).not.toHaveBeenCalled();
  });
  it("does not expose eligibility for a registry spent during verification", async () => {
    const {source,verify,spend} = registry(false);
    spend();
    await expect(verify()).resolves.toBe(source);
  });
  it("does not override a claim or timestamp that changed during verification", async () => {
    const {source,verify,header,readTx} = registry(true);
    source.badges[1].claimed = false;
    await expect(verify()).resolves.toBe(source);
    expect(readTx).not.toHaveBeenCalled();
    source.badges[1].claimed = true;
    source.badges[1].claimedAt = Number(header.timestamp) - 1;
    await expect(verify()).resolves.toBe(source);
  });
});
