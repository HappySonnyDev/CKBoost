import { ccc } from "@ckb-ccc/connector-react";
import { mergeAdminActivity } from "../admin-activity";
import type { AdminAchievement } from "../admin-rewards-model";
import { CampaignData, ConnectedTypeID, ProtocolData, TippingData, UserData } from "ssri-ckboost/types";
import { buildAdminTipRows, legacyTipSettings } from "../admin-tipping-model";
import { adminUsersFixture } from "./admin-users-fixtures";
import { adminNeedActions, adminRecordedActivity, isOverviewAdmin, readAdminCurrentSnapshot, readAdminFunding, readAdminFundingSeries, readAdminOverviewMetrics, readAdminUserBirth, type AdminCurrentSnapshot } from "../admin-overview-model";
import { makeProfileReadScope } from "../profile-model";
jest.mock("@ckb-ccc/connector-react", () => ({ccc: jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/services/udt-registry", () => ({udtRegistry: {getTokenByScriptHash: () => undefined}}));
const h = (letter: string) => `0x${letter.repeat(64)}` as ccc.Hex;
const userData = {verification_data: {telegram_personal_chat_id: 0, identity_verification_data: []}, total_points_earned: 0, last_activity_timestamp: 0, submission_records: [], profile_data: [], last_bonus_streak_at: 0};
const DAY = 86400000, NOW = 1800000000000;
function fixture() {
  const lock = ccc.Script.from({codeHash: h("9"), hashType: "type", args: "0x01"});
  const client = {addressPrefix: "ckt", findCellsPaged: jest.fn().mockResolvedValue({cells: [], lastCursor: "done"}), findTransactionsPaged: jest.fn(), getTransaction: jest.fn(), getHeaderByNumber: jest.fn()} as unknown as ccc.Client;
  const {protocol} = adminUsersFixture();
  protocol.protocol_config.admin_lock_hash_vec = [lock.hash()];
  Object.assign(protocol.protocol_config.script_code_hashes, {ckb_boost_campaign_type_code_hash: h("7"), ckb_boost_tipping_type_code_hash: h("a"), ckb_boost_user_type_code_hash: h("6"), ckb_boost_funding_lock_code_hash: h("8"), ckb_boost_points_udt_type_code_hash: h("5")});
  protocol.tipping_config.expiration_duration = 3 * DAY / 1000;
  const protocolCell = ccc.Cell.from({outPoint: {txHash: h("3"), index: 0}, cellOutput: {capacity: 100000000000n, lock, type: {codeHash: h("4"), hashType: "type", args: h("f")}}, outputData: ccc.hexFrom(ProtocolData.encode(protocol))});
  const scope = makeProfileReadScope(client, protocolCell, ccc.Address.fromScript(lock, client), "testnet");
  const typedCell = (code: ccc.Hex, id: ccc.Hex, outputData: ccc.Hex, protocol = scope.protocolHash) => ccc.Cell.from({outPoint: {txHash: id, index: 0}, cellOutput: {capacity: 100000000000n, lock, type: {codeHash: code, hashType: "type", args: ccc.hexFrom(ConnectedTypeID.encode({type_id: id, connected_key: protocol}))}}, outputData});
  const campaign = (id = h("b"), at = NOW - DAY) => {
    const data = {endorser_lock_hash: h("e"), staff_lock_hash_vec: [], created_at: at, starting_time: at, ending_time: NOW + DAY, rules: [], status: 4, participants_count: 0, total_completions: 0,
      metadata: {title: "Real campaign", short_description: "", long_description: "nevent", image_url: "", total_rewards: {points_amount: 1, ckb_amount: 0, nft_assets: [], udt_assets: []}, verification_requirements: [], last_updated: at + 10, categories: [], difficulty: 1}, quests: []};
    const cell = typedCell(h("7"), id, ccc.hexFrom(CampaignData.encode(data)));
    return {id, cell, data: CampaignData.decode(cell.outputData)};
  };
  const tipping = (id = h("c"), status = "created", grantedAt = 0, votes: ccc.Hex[] = [], tags: string[] = []) => {
    const data = {target_lock_hash: h("1"), proposer_lock_hash: h("2"), supporter_lock_hashes: votes, metadata: {contribution_title: "Real tip", contribution_type_tags: tags, short_description: "", long_description: "nevent", creation_timestamp: NOW - 2 * DAY}, rewards: {points_amount: 0, ckb_amount: 0, nft_assets: [], udt_assets: []}, status, granted_at: grantedAt};
    const cell = typedCell(h("a"), id, ccc.hexFrom(TippingData.encode(data)));
    return {id, cell, data: TippingData.decode(cell.outputData)};
  };
  const snapshot = {protocolTypeHash: scope.protocolHash, campaigns: [campaign()], tippings: [tipping()]} satisfies AdminCurrentSnapshot;
  const queue = (records = snapshot.tippings, now = NOW) => ({
    ...snapshot, tippings: buildAdminTipRows(scope, records, legacyTipSettings(scope), undefined, now),
  });
  return {scope, client, lock, typedCell, campaign, tipping, snapshot, queue};
}
function historyFixture() {
  const {client, scope, snapshot, campaign, lock} = fixture();
  snapshot.campaigns.push(campaign(h("c")));
  const [a, b] = snapshot.campaigns.map(({cell}) => ccc.Script.from({
    codeHash: scope.protocol.protocol_config.script_code_hashes.ckb_boost_funding_lock_code_hash,
    hashType:"type", args:cell.cellOutput.type!.hash(),
  }));
  const deposit = ccc.Transaction.from({
    inputs:[{previousOutput:{txHash:h("8"), index:0}}],
    outputs:[{lock:a, capacity:500_0000_0000n}, {lock:a, type:lock, capacity:700_0000_0000n}], outputsData:["0x","0x"],
  });
  const transfer = ccc.Transaction.from({
    inputs:[{previousOutput:{txHash:deposit.hash(), index:0}}],
    outputs:[{lock:b, capacity:300_0000_0000n}, {lock, capacity:200_0000_0000n}], outputsData:["0x","0x"],
  });
  const header = (number: bigint) => ({number, hash:h(String(number)), timestamp:BigInt(NOW)+number});
  const getHeaderByNumberNoCache = jest.fn(async number => header(number));
  const getTransactionNoCache = jest.fn(async id => {
    const number = id === deposit.hash() ? 1n : 2n;
    return {status:"committed", blockNumber:number, blockHash:header(number).hash, transaction:number === 1n ? deposit : transfer};
  });
  const indexes = new Map([
    [a.args, [
      {txHash:deposit.hash(), blockNumber:1n, txIndex:1n, cells:[{isInput:false,cellIndex:0n},{isInput:false,cellIndex:1n}]},
      {txHash:transfer.hash(), blockNumber:2n, txIndex:1n, cells:[{isInput:true,cellIndex:0n}]},
    ]],
    [b.args, [{txHash:transfer.hash(), blockNumber:2n, txIndex:1n, cells:[{isInput:false,cellIndex:0n}]}]],
  ]);
  const findTransactionsPaged = jest.fn(async query => ({transactions:indexes.get(query.script.args) ?? []}));
  Object.assign(client, {getTipHeader:async () => ({number:8n}), getHeaderByNumberNoCache, getTransactionNoCache, findTransactionsPaged});
  const funding = {campaignCkbShannons:300_0000_0000n, tippingCkbShannons:0n, assets:[], campaignHistory:null, tippingHistory:null,
    historyUnavailableReason:"", nativeOutpoints:{campaign:[transfer.hash()+":0"], tipping:[]}};
  return {scope, snapshot, funding, indexes, a, getHeaderByNumberNoCache, getTransactionNoCache, findTransactionsPaged};
}
describe("confirmed admin funding observations", () => {
  it("counts a transfer between campaigns once, ignores typed capacity and verifies current native cells", async () => {
    const f = historyFixture();
    await expect(readAdminFundingSeries(f.scope,f.snapshot,f.funding,"campaign")).resolves.toEqual([
      {at:NOW+1,value:500_0000_0000n}, {at:NOW+2,value:300_0000_0000n}, {at:NOW+3,value:300_0000_0000n},
    ]);
    expect(f.getTransactionNoCache).toHaveBeenCalledTimes(2);
    await expect(readAdminFundingSeries(f.scope,f.snapshot,f.funding,"tipping")).resolves.toEqual([]);
    expect(f.findTransactionsPaged.mock.calls.at(-1)?.[0]).toMatchObject({
      script:{args:f.scope.protocolHash}, scriptSearchMode:"exact", filter:{blockRange:[0,4n]},
    });
  });
  it("rejects a missing indexed deposit even when the remaining balance happens to match", async () => {
    const f = historyFixture();
    f.indexes.get(f.a.args)!.shift();
    await expect(readAdminFundingSeries(f.scope,f.snapshot,f.funding,"campaign")).rejects.toThrow("missing earlier");
  });
  it("rejects a different current outpoint with equal capacity", async () => {
    const f = historyFixture();
    f.funding.nativeOutpoints.campaign = [h("9")+":0"];
    await expect(readAdminFundingSeries(f.scope,f.snapshot,f.funding,"campaign")).rejects.toThrow("changed");
  });
  it("rejects reorganized history and refuses unauthorized reads", async () => {
    const f = historyFixture();
    f.getHeaderByNumberNoCache.mockResolvedValueOnce({number:3n, timestamp:BigInt(NOW+3), hash:h("9")});
    await expect(readAdminFundingSeries(f.scope,f.snapshot,f.funding,"campaign")).rejects.toThrow("changed during");
    f.scope.protocol.protocol_config.admin_lock_hash_vec = [];
    await expect(readAdminFundingSeries(f.scope,f.snapshot,f.funding,"campaign")).rejects.toThrow(/Only a current/);
    expect(f.findTransactionsPaged).toHaveBeenCalledTimes(2);
  });
});
function birthFixture() {
  const f = fixture();
  const parent = ccc.Transaction.from({inputs: [{previousOutput: {txHash: h("1"), index: 0}}], outputs: [{capacity: 100000000000n, lock: f.lock}], outputsData: ["0x"]});
  const input = ccc.CellInput.from({previousOutput: {txHash: parent.hash(), index: 0}}), id = ccc.hashTypeId(input, 0);
  const type = ccc.Script.from({codeHash: h("6"), hashType: "type", args: ccc.hexFrom(ConnectedTypeID.encode({type_id: id, connected_key: f.scope.protocolHash}))});
  const creation = ccc.Transaction.from({inputs: [input], outputs: [{capacity: 100000000000n, lock: f.lock, type}], outputsData: [ccc.hexFrom(UserData.encode(userData))]});
  const userCell = ccc.Cell.from({outPoint: {txHash: creation.hash(), index: 0}, cellOutput: creation.outputs[0], outputData: creation.outputsData[0]});
  jest.mocked(f.client.findTransactionsPaged).mockResolvedValue({transactions: [{txHash: creation.hash(), blockNumber: 10n, txIndex: 0n, cells: [{isInput: false, cellIndex: 0n}]}], lastCursor: "done"});
  jest.mocked(f.client.getTransaction).mockImplementation(async txHash => ({transaction: txHash === creation.hash() ? creation : parent, status: "committed", blockNumber: txHash === creation.hash() ? 10n : 9n}) as Awaited<ReturnType<ccc.Client["getTransaction"]>>);
  jest.mocked(f.client.getHeaderByNumber).mockResolvedValue({number: 10n, timestamp: BigInt(NOW - DAY)} as Awaited<ReturnType<ccc.Client["getHeaderByNumber"]>>);
  return {...f, parent, creation, userCell};
}

describe("Admin overview current records and funding", () => {
  it("rejects a non-Admin before starting a statistics query", async () => {
    const f = fixture(); f.scope.protocol.protocol_config.admin_lock_hash_vec = [];
    expect(isOverviewAdmin(f.scope)).toBe(false);
    await expect(readAdminCurrentSnapshot(f.scope)).rejects.toThrow(/Only a current platform Admin/);
    await expect(readAdminFunding(f.scope, f.snapshot)).rejects.toThrow(/Only a current platform Admin/);
    expect(f.client.findCellsPaged).not.toHaveBeenCalled();
  });
  it("filters canonical full protocol identities even when another protocol uses the same code", async () => {
    const f = fixture(), foreign = f.typedCell(h("7"), h("e"), f.snapshot.campaigns[0].cell.outputData, h("f"));
    jest.mocked(f.client.findCellsPaged).mockImplementation(async search => ({cells: search.script.codeHash === h("7") ? [foreign, f.snapshot.campaigns[0].cell] : [f.snapshot.tippings[0].cell], lastCursor: "done"}));
    const snapshot = await readAdminCurrentSnapshot(f.scope);
    expect(snapshot.campaigns.map(row => row.id)).toEqual([h("b")]);
    expect(snapshot.tippings.map(row => row.id)).toEqual([h("c")]);
    const duplicate = ccc.Cell.from({...f.snapshot.campaigns[0].cell, outPoint: {txHash: h("d"), index: 0}});
    jest.mocked(f.client.findCellsPaged).mockResolvedValue({cells: [f.snapshot.campaigns[0].cell, duplicate], lastCursor: "done"});
    await expect(readAdminCurrentSnapshot(f.scope)).rejects.toThrow(/Multiple current cells/);
  });
  it("derives Need Action from current approval lists and never fabricates an approval event timestamp", () => {
    const f = fixture();
    const current = adminNeedActions(f.scope, f.queue());
    expect(current).toHaveLength(2);
    expect(current.find(row => row.type === "campaign")?.href).toBe(`/revamp/admin/campaigns/${h("b")}`);
    expect(current.find(row => row.type === "tipping")?.href).toBe(`/revamp/admin/tipping/${h("c")}`);
    f.scope.protocol.campaigns_approved = [h("b")]; f.scope.protocol.tippings_approved = [h("c")];
    f.scope.protocolCell.outputData = ccc.hexFrom(ProtocolData.encode(f.scope.protocol));
    const approvedButNotGranted = adminNeedActions(f.scope, f.queue());
    expect(approvedButNotGranted).toHaveLength(1);
    expect(approvedButNotGranted[0]).toMatchObject({type: "tipping", actionLabel: "Review"});
    expect(adminNeedActions(f.scope, f.queue([f.tipping(h("c"), "approved", 0, [f.scope.lockHash])]))).toEqual([]);
    expect(adminNeedActions(f.scope, f.queue([f.tipping(h("c"), "granted", NOW, [h("1")])]))).toEqual([]);
    const activity = adminRecordedActivity(f.scope, {...f.snapshot, tippings: [f.tipping(h("d"), "granted", 0)]});
    expect(activity.find(row => row.kind === "tipping")).toMatchObject({at: null, description: "Tip record · recorded grant"});
    expect(activity.find(row => row.kind === "campaign")).toMatchObject({at: NOW - DAY + 10, description: "Campaign record · recorded last update"});
    expect(() => adminNeedActions(f.scope, {...f.queue(), protocolTypeHash: h("f")})).toThrow(/another protocol/);
    const foreignCampaign = f.typedCell(h("7"), h("b"), f.snapshot.campaigns[0].cell.outputData, h("f"));
    expect(() => adminNeedActions(f.scope, {...f.queue(), campaigns: [{...f.snapshot.campaigns[0], cell: foreignCampaign}]})).toThrow(/complete protocol identity/);
  });
  it("keeps all history but removes expired, rejected, paid and previously supported tips from Need Action", () => {
    const f = fixture();
    const at = ["ckboost:expiration-seconds:172800"];
    const records = [
      f.tipping(h("1"), "created", 0, [], at), f.tipping(h("2"), "approved", 0, [h("d")], at),
      f.tipping(h("3"), "rejected:declined"), f.tipping(h("4"), "granted", NOW, [h("d")]),
      f.tipping(h("5"), "approved", 0, [f.scope.lockHash]),
      f.tipping(h("6")), f.tipping(h("7"), "approved", 0, [h("d")]),
    ];
    const tips = (now: number) => adminNeedActions(f.scope, f.queue(records, now)).filter(r => r.type === "tipping").map(r => r.id);
    expect(tips(NOW - 1)).toEqual(["1","2","6","7"].map(h));
    expect(tips(NOW)).toEqual(["6","7"].map(h));
    const actions = adminNeedActions(f.scope, f.queue(records, NOW));
    expect(actions.find(r => r.id === h("6"))).toMatchObject({actionLabel: "Review"});
    expect(actions.find(r => r.id === h("7"))).toMatchObject({
      actionLabel: "Endorse", href: `/revamp/admin/tipping/${h("7")}`,
    });
    expect(tips(NOW + DAY)).toEqual([]);
    expect(adminRecordedActivity(f.scope, {...f.snapshot, tippings: records}).filter(r => r.kind === "tipping")).toHaveLength(7);
  });
  it("separates campaign full-type funding from the shared protocol tip pool and excludes typed-cell capacity", async () => {
    const f = fixture(), code = h("8"), campaignArgs = f.snapshot.campaigns[0].cell.cellOutput.type!.hash();
    const points = ccc.Script.from({codeHash: h("5"), hashType: "type", args: f.scope.protocolHash});
    const funded = (id: ccc.Hex, args: ccc.Hex, capacity: bigint, type?: ccc.Script) => ccc.Cell.from({outPoint: {txHash: id, index: 0}, cellOutput: {capacity, lock: {codeHash: code, hashType: "type", args}, type}, outputData: type ? ccc.hexFrom(ccc.numToBytes(7, 16)) : "0x"});
    jest.mocked(f.client.findCellsPaged).mockResolvedValue({cells: [funded(h("1"), campaignArgs, 10000000000n), funded(h("2"), f.scope.protocolHash, 20000000000n), funded(h("3"), campaignArgs, 99999900000000n, points), funded(h("4"), h("f"), 9999999900000000n)], lastCursor: "done"});
    const funding = await readAdminFunding(f.scope, f.snapshot);
    expect(funding).toMatchObject({campaignCkbShannons: 10000000000n, tippingCkbShannons: 20000000000n, campaignHistory: null, tippingHistory: null});
    expect(funding.assets).toEqual([{id: points.hash(), symbol: "Points", decimals: 0, campaignAmount: 7n, tippingAmount: 0n}]);
    expect(funding.historyUnavailableReason).toMatch(/typed-cell storage capacity/);
  });
  it("keeps unknown asset amounts unknown and propagates funding query failure rather than showing0", async () => {
    const f = fixture(), type = ccc.Script.from({codeHash: h("d"), hashType: "type", args: "0x"});
    const cell = ccc.Cell.from({outPoint: {txHash: h("1"), index: 0}, cellOutput: {capacity: 999n, lock: {codeHash: h("8"), hashType: "type", args: f.scope.protocolHash}, type}, outputData: "0x01"});
    jest.mocked(f.client.findCellsPaged).mockResolvedValue({cells: [cell], lastCursor: "done"});
    expect((await readAdminFunding(f.scope, f.snapshot)).assets[0]).toMatchObject({decimals: null, campaignAmount: null, tippingAmount: null});
    jest.mocked(f.client.findCellsPaged).mockRejectedValue(new Error("Indexer offline"));
    await expect(readAdminFunding(f.scope, f.snapshot)).rejects.toThrow("Indexer offline");
  });
});
describe("Admin overview selected period registration proofs", () => {
  it.each(["weekly","quarterly","yearly"] as const)("uses two adjacent %s windows without double counting boundary records",async period=>{
    const f=fixture(),days={weekly:7,quarterly:90,yearly:365}[period];
    const start=NOW-days*DAY,prev=start-days*DAY;
    const campaigns=[NOW+1,NOW,start,start-1,prev+1,prev,prev-1].map((at,i)=>f.campaign(h(String(i+1)),at));
    const metrics=await readAdminOverviewMetrics(f.scope,{...f.snapshot,campaigns},period,undefined,NOW);
    expect(metrics.campaignsCreated.value).toBe(2);
    expect(metrics.campaignsCreated.deltaPercent).toBeCloseTo(-100/3);
    expect(metrics.coverageNote).toContain(`Rolling ${days} days`);
    expect(metrics.questParticipants.value).toBeNull();
  });
  it("distinguishes an empty prior period from a zero current count and an unreadable timestamp",async()=>{
    const f=fixture();
    const value=async(at:number)=>(await readAdminOverviewMetrics(f.scope,{...f.snapshot,campaigns:[f.campaign(h("b"),at)]},"weekly",undefined,NOW)).campaignsCreated;
    expect(await value(NOW)).toEqual({value:1,deltaPercent:null});
    expect(await value(NOW-8*DAY)).toEqual({value:0,deltaPercent:-100});
    expect(await value(0)).toMatchObject({value:null,deltaPercent:null});
  });
  it("uses the verified creation transaction and actual block timestamp, not the live User update block", async () => {
    const f = birthFixture();
    await expect(readAdminUserBirth(f.scope, f.userCell)).resolves.toBe(NOW - DAY);
    expect(f.client.findTransactionsPaged).toHaveBeenCalledWith(expect.objectContaining({script: f.userCell.cellOutput.type, scriptType: "type", scriptSearchMode: "exact", groupByTransaction: true}), "asc", 1);
  });
  it("rejects a transaction body/hash mismatch, unavailable parents and a wrong block header", async () => {
    const wrongBody = birthFixture(); jest.mocked(wrongBody.client.getTransaction).mockResolvedValue({transaction: wrongBody.parent, status: "committed", blockNumber: 10n} as Awaited<ReturnType<ccc.Client["getTransaction"]>>);
    await expect(readAdminUserBirth(wrongBody.scope, wrongBody.userCell)).rejects.toThrow(/canonical evidence/);
    const missingParent = birthFixture(); jest.mocked(missingParent.client.getTransaction).mockImplementation(async txHash => txHash === missingParent.creation.hash() ? ({transaction: missingParent.creation, status: "committed", blockNumber: 10n} as Awaited<ReturnType<ccc.Client["getTransaction"]>>) : undefined);
    await expect(readAdminUserBirth(missingParent.scope, missingParent.userCell)).rejects.toThrow(/input parent/);
    const header = birthFixture(); jest.mocked(header.client.getHeaderByNumber).mockResolvedValue({number: 11n, timestamp: BigInt(NOW)} as Awaited<ReturnType<ccc.Client["getHeaderByNumber"]>>);
    await expect(readAdminUserBirth(header.scope, header.userCell)).rejects.toThrow(/block time/);
    const reorg = birthFixture();
    jest.mocked(reorg.client.getTransaction).mockImplementation(async txHash => ({transaction: txHash === reorg.creation.hash() ? reorg.creation : reorg.parent, status: "committed", blockNumber: txHash === reorg.creation.hash() ? 10n : 9n, blockHash: h("1")}) as Awaited<ReturnType<ccc.Client["getTransaction"]>>);
    jest.mocked(reorg.client.getHeaderByNumber).mockResolvedValue({number: 10n, hash: h("2"), timestamp: BigInt(NOW)} as Awaited<ReturnType<ccc.Client["getHeaderByNumber"]>>);
    await expect(readAdminUserBirth(reorg.scope, reorg.userCell)).rejects.toThrow(/block time/);
  });
  it("rejects an update pretending to be the oldest creation via TypeID recomputation", async () => {
    const f = birthFixture();
    const update = ccc.Transaction.from({inputs: [{previousOutput: f.userCell.outPoint}], outputs: [f.userCell.cellOutput], outputsData: [f.userCell.outputData]});
    jest.mocked(f.client.findTransactionsPaged).mockResolvedValue({transactions: [{txHash: update.hash(), blockNumber: 11n, txIndex: 0n, cells: [{isInput: false, cellIndex: 0n}]}], lastCursor: "done"});
    jest.mocked(f.client.getTransaction).mockResolvedValue({transaction: update, status: "committed", blockNumber: 11n} as Awaited<ReturnType<ccc.Client["getTransaction"]>>);
    await expect(readAdminUserBirth(f.scope, f.userCell)).rejects.toThrow(/does not prove creation/);
  });
  it("links only proven profiles, matching receivers by full type hash, then sorts and limits the whole feed", async () => {
    const f = birthFixture();
    jest.mocked(f.client.findCellsPaged).mockResolvedValue({cells: [f.userCell], lastCursor: "done"});
    const {registrations} = await readAdminOverviewMetrics(f.scope, f.snapshot, "weekly", undefined, NOW);
    const typeHash = f.userCell.cellOutput.type!.hash(), userId = ccc.hashTypeId(f.creation.inputs[0], 0);
    expect(registrations).toEqual([{typeHash, userId, name: null, at: NOW - DAY}]);
    const achievement = {title: "First submission", claims: [
      {id: "matched", receiverTypeHash: typeHash, grantedAt: NOW},
      {id: "unrelated", receiverTypeHash: userId, grantedAt: NOW},
    ]} as AdminAchievement;
    const recorded = adminRecordedActivity(f.scope, f.snapshot);
    const feed = mergeAdminActivity(recorded, registrations!, [achievement]);
    expect(feed.map(event => event.kind)).toEqual(["achievement", "campaign", "user", "tipping"]);
    expect(feed[0].description).toContain(achievement.title);
    expect(feed[0].href).toBe(`/revamp/admin/users/${userId}`);
    expect(feed[2].href).toBe(feed[0].href);
    const many = Array.from({length: 21}, (_, i) => ({...recorded[0], id: String(i), at: NOW - 10 - i}));
    const recent = mergeAdminActivity(many, registrations!, [achievement]);
    expect(recent).toHaveLength(20);
    expect(recent[0].kind).toBe("achievement");
    expect(recent[19].at).toBe(NOW - 28);
    expect(many).toHaveLength(21);
  });
  it("counts recorded campaign windows versus the prior equal window, but leaves incomplete participants unknown", async () => {
    const f = birthFixture();
    jest.mocked(f.client.findCellsPaged).mockResolvedValue({cells: [f.userCell], lastCursor: "done"});
    const snapshot = {...f.snapshot, campaigns: [f.campaign(h("b"), NOW - DAY), f.campaign(h("d"), NOW - DAY * 2), f.campaign(h("e"), NOW - DAY * 9)]};
    const metrics = await readAdminOverviewMetrics(f.scope, snapshot, "weekly", undefined, NOW);
    expect(metrics.newUsers).toMatchObject({value: 1, deltaPercent: null});
    expect(metrics.campaignsCreated).toEqual({value: 2, deltaPercent: 100});
    expect(metrics.questParticipants.value).toBeNull(); expect(metrics.questParticipants.unavailableReason).toMatch(/edited or deleted/); expect(metrics.questParticipants.retryable).toBe(false);
    expect(metrics.coverageNote).toMatch(/Deleted profiles\/campaigns/);
  });
  it("marks the entire registration metric unknown on partial proof failure without losing current campaign counts", async () => {
    const f = birthFixture(); jest.mocked(f.client.findCellsPaged).mockResolvedValue({cells: [f.userCell], lastCursor: "done"});
    jest.mocked(f.client.findTransactionsPaged).mockRejectedValue(new Error("Birth history unavailable"));
    const metrics = await readAdminOverviewMetrics(f.scope, f.snapshot, "weekly", undefined, NOW);
    expect(metrics.newUsers).toEqual({value: null, deltaPercent: null, unavailableReason: "Birth history unavailable", retryable: true});
    expect(metrics.registrations).toBeUndefined();
    expect(metrics.campaignsCreated.value).toBe(1);
  });
});
