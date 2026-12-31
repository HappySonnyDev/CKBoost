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
  const client = {addressPrefix: "ckt", findCellsPaged: jest.fn().mockResolvedValue({cells: [], lastCursor: "done"}), findTransactionsPaged: jest.fn(), getTransactionNoCache: jest.fn(), getHeaderByNumberNoCache: jest.fn()} as unknown as ccc.Client;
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
  it("follows 31 full pages and still requires transaction evidence", async () => {
    const f = historyFixture();
    for (let page = 0; page < 31; page++) {
      const result = {
        transactions: Array.from({length: 100}, (_, i) => ({
          txHash: ccc.hexFrom(ccc.numToBytes(page * 100 + i, 32)), blockNumber: 1n, txIndex: BigInt(page * 100 + i),
          cells: [{isInput: false, cellIndex: 0n}],
        })), lastCursor: String(page + 1),
      };
      f.findTransactionsPaged.mockResolvedValueOnce(result);
    }
    f.getTransactionNoCache.mockRejectedValue(new Error("Missing transaction body"));
    await expect(readAdminFundingSeries(f.scope, f.snapshot, f.funding, "tipping")).rejects.toThrow("Missing transaction body");
    expect(f.findTransactionsPaged).toHaveBeenCalledTimes(32);
  });

  it("stops a funding index cursor cycle before replay", async () => {
    const f = historyFixture();
    for (const [page, lastCursor] of ["A","B","A"].entries()) {
      const result = {lastCursor, transactions: Array.from({length:100}, (_, i) => ({
        txHash: ccc.hexFrom(ccc.numToBytes(page * 100 + i, 32)), blockNumber: 1n, txIndex: BigInt(page * 100 + i),
        cells: [{isInput: false, cellIndex: 0n}],
      }))};
      f.findTransactionsPaged.mockResolvedValueOnce(result);
    }
    await expect(readAdminFundingSeries(f.scope, f.snapshot, f.funding, "tipping")).rejects.toThrow(/incomplete history index/i);
    expect(f.getTransactionNoCache).not.toHaveBeenCalled();
  });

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
function birthFixture(seed = "1") {
  const f = fixture();
  const parent = ccc.Transaction.from({inputs: [{previousOutput: {txHash: seed.startsWith("0x") ? seed : h(seed), index: 0}}], outputs: [{capacity: 100000000000n, lock: f.lock}], outputsData: ["0x"]});
  const input = ccc.CellInput.from({previousOutput: {txHash: parent.hash(), index: 0}}), id = ccc.hashTypeId(input, 0);
  const type = ccc.Script.from({codeHash: h("6"), hashType: "type", args: ccc.hexFrom(ConnectedTypeID.encode({type_id: id, connected_key: f.scope.protocolHash}))});
  const creation = ccc.Transaction.from({inputs: [input], outputs: [{capacity: 100000000000n, lock: f.lock, type}], outputsData: [ccc.hexFrom(UserData.encode(userData))]});
  const userCell = ccc.Cell.from({outPoint: {txHash: creation.hash(), index: 0}, cellOutput: creation.outputs[0], outputData: creation.outputsData[0]});
  jest.mocked(f.client.findTransactionsPaged).mockResolvedValue({transactions: [{txHash: creation.hash(), blockNumber: 10n, txIndex: 0n, cells: [{isInput: false, cellIndex: 0n}]}], lastCursor: "done"});
  jest.mocked(f.client.getTransactionNoCache).mockImplementation(async txHash => ({transaction: txHash === creation.hash() ? creation : parent, status: "committed", blockNumber: txHash === creation.hash() ? 10n : 9n, blockHash:h("1")}) as Awaited<ReturnType<ccc.Client["getTransactionNoCache"]>>);
  jest.mocked(f.client.getHeaderByNumberNoCache).mockResolvedValue({number: 10n, hash:h("1"), timestamp: BigInt(NOW - DAY)} as Awaited<ReturnType<ccc.Client["getHeaderByNumberNoCache"]>>);
  return {...f, parent, creation, userCell};
}

describe("Admin overview current records and funding", () => {
  it("rejects a non-Admin before starting a statistics query", async () => {
    const f = fixture(); f.scope.protocol.protocol_config.admin_lock_hash_vec = [];
    expect(isOverviewAdmin(f.scope)).toBe(false);
    await expect(readAdminCurrentSnapshot(f.scope)).rejects.toThrow(/Only a current platform Admin/);
    await expect(readAdminFunding(f.scope, f.snapshot)).rejects.toThrow(/Only a current platform Admin/);
    await expect(readAdminOverviewMetrics(f.scope, f.snapshot)).rejects.toThrow(/Only a current platform Admin/);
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

function participantFixture(updates: {daysAgo: number; answer?: string}[], seed = "1", birthDaysAgo = 15) {
  const f = birthFixture(seed);
  const txs = [f.creation];
  for (const {daysAgo, answer} of updates) {
    // All recorded timestamps are deliberately the same. The canonical block
    // places each submission or edit in the correct period.
    const records = answer ? [{campaign_type_id: h("b"), quest_id: 1, submission_timestamp: NOW - 14 * DAY, submission_content: answer}] : [];
    txs.push(ccc.Transaction.from({
      inputs: [{previousOutput: {txHash: txs.at(-1)!.hash(), index: 0}}], outputs: f.creation.outputs,
      outputsData: [ccc.hexFrom(UserData.encode({...userData, last_activity_timestamp: NOW - daysAgo * DAY, submission_records: records}))],
    }));
  }
  const headers = [birthDaysAgo, ...updates.map(item => item.daysAgo)].map((days, i) => ({
    number: BigInt(10 + i), hash: ccc.hexFrom(ccc.numToBytes(i + 1, 32)), timestamp: BigInt(NOW - days * DAY),
  }));
  const rows = txs.map((tx, i) => ({
    txHash: tx.hash(), txIndex: 0n, blockNumber: headers[i].number,
    cells: [...(i ? [{isInput: true, cellIndex: 0n}] : []), {isInput: false, cellIndex: 0n}],
  }));
  const last = txs.at(-1)!;
  const cell = ccc.Cell.from({outPoint: {txHash: last.hash(), index: 0}, cellOutput: last.outputs[0], outputData: last.outputsData[0]});
  const height = BigInt(Math.max(95, 10 + txs.length));
  const anchor = jest.fn(() => ({number: height, hash: h("f")}));
  Object.assign(f.client, {getTipHeader: async () => ({number: height + 5n})});
  jest.mocked(f.client.findCellsPaged).mockResolvedValue({cells:[cell], lastCursor: "done"});
  jest.mocked(f.client.findTransactionsPaged).mockImplementation(async (_, __, limit, cursor) => {
    const start = Number(cursor ?? 0), end = start + Number(limit);
    return {transactions: rows.slice(start, end), lastCursor: String(end)};
  });
  const orderedHashes = txs.map(tx => tx.hash());
  jest.mocked(f.client.getTransactionNoCache).mockImplementation(async id => {
    const i = orderedHashes.findIndex(hash => hash === id);
    return (i < 0 ? {transaction: f.parent, status: "committed"} : {
      transaction: txs[i], status: "committed", blockNumber: headers[i].number, blockHash: headers[i].hash,
    }) as Awaited<ReturnType<ccc.Client["getTransactionNoCache"]>>;
  });
  jest.mocked(f.client.getHeaderByNumberNoCache).mockImplementation(async n => (n === height ? anchor() :
    headers.find(header => header.number === n)) as Awaited<ReturnType<ccc.Client["getHeaderByNumberNoCache"]>>);
  const readAll = (signal?: AbortSignal) => readAdminOverviewMetrics(f.scope, f.snapshot, signal, NOW);
  return {rows, cell, parent: f.parent, anchor, client: f.client, readAll, read: async () => (await readAll()).weekly};
}
describe("Admin overview quest participation history", () => {
  it("uses one scan for the three rolling windows and rechecks the anchor and evidence on refresh", async () => {
    const f = participantFixture([
      {daysAgo: 365, answer: "A"}, {daysAgo: 180, answer: "B"},
      {daysAgo: 90, answer: "C"}, {daysAgo: 14, answer: "D"},
    ], "1", 730);
    const {weekly, quarterly, yearly} = await f.readAll();
    expect(weekly.questParticipants).toEqual({value: 0, deltaPercent: -100});
    expect(quarterly.questParticipants).toEqual({value: 1, deltaPercent: 0});
    expect(yearly.questParticipants).toEqual({value: 1, deltaPercent: null});
    expect(weekly.newUsers).toEqual({value: 0, deltaPercent: null});
    expect(yearly.newUsers).toEqual({value: 0, deltaPercent: -100});
    expect(yearly.registrations).toHaveLength(1);
    expect(yearly.registrations).toBe(weekly.registrations);
    expect(f.client.findCellsPaged).toHaveBeenCalledTimes(1);
    // Both independent indexes are required, but the creation body is shared.
    expect(f.client.findTransactionsPaged).toHaveBeenCalledTimes(2);
    expect(f.client.getTransactionNoCache).toHaveBeenCalledTimes(f.rows.length + 1);
    expect(f.anchor).toHaveBeenCalledTimes(2);
    f.anchor.mockReturnValueOnce({number: 95n, hash: h("e")});
    const refreshed = await f.readAll();
    expect(f.client.getTransactionNoCache).toHaveBeenCalledTimes(2 * (f.rows.length + 1));
    expect(f.anchor).toHaveBeenCalledTimes(4);
    for (const metrics of Object.values(refreshed)) {
      expect(metrics.questParticipants).toMatchObject({value: null, retryable: true});
      expect(metrics.registrations).toHaveLength(1);
    }
  });
  it("rejects cancellation rather than caching unavailable metrics for every period", async () => {
    const f = participantFixture([{daysAgo: 1, answer: "A"}]);
    const controller = new AbortController();
    jest.mocked(f.client.findTransactionsPaged).mockImplementationOnce(async () => {
      controller.abort();
      return {transactions: [], lastCursor: "done"};
    });
    await expect(f.readAll(controller.signal)).rejects.toMatchObject({name: "AbortError"});
  });
  it("counts a wallet once per window across edits, withdrawals and resubmissions", async () => {
    const f = participantFixture([{daysAgo: 14, answer: "A"}, {daysAgo: 7, answer: "B"}, {daysAgo: 5}, {daysAgo: 3, answer: "B"}, {daysAgo: 1}]);
    expect((await f.read()).questParticipants).toEqual({value: 1, deltaPercent: 0});
    expect(f.client.findTransactionsPaged).toHaveBeenCalledWith(
      expect.objectContaining({scriptSearchMode: "exact", groupByTransaction: true, filter: {blockRange: [0, 96n]}}), "asc", 100, undefined,
    );
  });
  it("deduplicates multiple live User types for the same wallet", async () => {
    const a = participantFixture([{daysAgo: 3, answer: "A"}]);
    const b = participantFixture([{daysAgo: 3, answer: "B"}], "2");
    jest.mocked(a.client.findCellsPaged).mockResolvedValue({cells:[a.cell, b.cell], lastCursor: "done"});
    jest.mocked(a.client.findTransactionsPaged).mockImplementation(async (query, _, limit) => ({
      transactions: (a.cell.cellOutput.type!.eq(query.script) ? a : b).rows.slice(0, Number(limit)), lastCursor: "done",
    }));
    const first = jest.mocked(a.client.getTransactionNoCache).getMockImplementation()!;
    jest.mocked(a.client.getTransactionNoCache).mockImplementation(async id =>
      b.rows.some(row => row.txHash === id) || b.parent.hash() === id ? b.client.getTransactionNoCache(id) : first(id));
    const data = await a.read();
    expect(data.registrations).toHaveLength(2);
    expect(data.questParticipants).toEqual({value: 1, deltaPercent: null});
  });
  it("keeps a withdrawn edit at the boundary, independently of registration index failure", async () => {
    const f = participantFixture([{daysAgo: 14, answer: "A"}, {daysAgo: 7, answer: "B"}, {daysAgo: 6}]);
    jest.mocked(f.client.findTransactionsPaged).mockImplementation(async (_, __, limit) => {
      if (Number(limit) === 1) throw new Error("Missing birth index");
      return {transactions: f.rows, lastCursor: "done"};
    });
    const data = await f.read();
    expect(data.newUsers.value).toBeNull();
    expect(data.questParticipants).toEqual({value: 1, deltaPercent: 0});
  });
  it("does not mistake profile updates or withdrawal for new participation", async () => {
    const f = participantFixture([{daysAgo: 8, answer: "A"}, {daysAgo: 4, answer: "A"}, {daysAgo: 1}]);
    expect((await f.read()).questParticipants).toEqual({value: 0, deltaPercent: -100});
  });
  it("checks a participant's history through the final page beyond 120 transactions", async () => {
    const f = participantFixture([...Array.from({length: 120}, () => ({daysAgo: 9})), {daysAgo: 1, answer:"last"}]);
    expect((await f.read()).questParticipants).toEqual({value: 1, deltaPercent: null});
    expect(f.client.findTransactionsPaged).toHaveBeenCalledTimes(3);
  });
  it.each(["gap", "stale", "reorg", "duplicate"])("leaves %s evidence unknown and retryable without losing other verified metrics", async mode => {
    const f = participantFixture([{daysAgo: 8, answer: "A"}, {daysAgo: 4, answer: "B"}, {daysAgo: 1}]);
    if (mode === "gap") f.rows.splice(1, 1);
    if (mode === "stale") f.rows.pop();
    if (mode === "reorg") f.anchor.mockReturnValueOnce({number: 95n, hash: h("e")});
    if (mode === "duplicate") f.rows.push(...Array(120).fill(f.rows[0]));
    const data = await f.read();
    expect(data.questParticipants).toMatchObject({value: null, deltaPercent: null, retryable: true});
    expect(data.newUsers.value).toBe(0);
    expect(data.campaignsCreated.value).toBe(1);
  });
});

describe("Admin overview selected period registration proofs", () => {
  it.each(["weekly","quarterly","yearly"] as const)("uses two adjacent %s windows without double counting boundary records",async period=>{
    const f=fixture(),days={weekly:7,quarterly:90,yearly:365}[period];
    const start=NOW-days*DAY,prev=start-days*DAY;
    const campaigns=[NOW+1,NOW,start,start-1,prev+1,prev,prev-1].map((at,i)=>f.campaign(h(String(i+1)),at));
    const metrics=(await readAdminOverviewMetrics(f.scope,{...f.snapshot,campaigns},undefined,NOW))[period];
    expect(metrics.campaignsCreated.value).toBe(2);
    expect(metrics.campaignsCreated.deltaPercent).toBeCloseTo(-100/3);
    expect(metrics.coverageNote).toContain(`Rolling ${days} days`);
    expect(metrics.questParticipants).toEqual({value:0,deltaPercent:null});
  });
  it("distinguishes an empty prior period from a zero current count and an unreadable timestamp",async()=>{
    const f=fixture();
    const value=async(at:number)=>(await readAdminOverviewMetrics(f.scope,{...f.snapshot,campaigns:[f.campaign(h("b"),at)]},undefined,NOW)).weekly.campaignsCreated;
    expect(await value(NOW)).toEqual({value:1,deltaPercent:null});
    expect(await value(NOW-8*DAY)).toEqual({value:0,deltaPercent:-100});
    expect(await value(0)).toMatchObject({value:null,deltaPercent:null});
  });
  it("uses the verified creation transaction and actual block timestamp, not the live User update block", async () => {
    const f = birthFixture();
    await expect(readAdminUserBirth(f.scope, f.userCell)).resolves.toBe(NOW - DAY);
    expect(f.client.findTransactionsPaged).toHaveBeenCalledWith(expect.objectContaining({script: f.userCell.cellOutput.type, scriptType: "type", scriptSearchMode: "exact", groupByTransaction: true}), "asc", 1);
  });
  it("does not count a birth without a committed block hash even when its height exists", async () => {
    const f = birthFixture();
    jest.mocked(f.client.findCellsPaged).mockResolvedValue({cells:[f.userCell],lastCursor:"done"});
    jest.mocked(f.client.getTransactionNoCache).mockResolvedValueOnce({
      transaction:f.creation,status:"committed",blockNumber:10n,
    } as Awaited<ReturnType<ccc.Client["getTransactionNoCache"]>>);
    const {weekly: result} = await readAdminOverviewMetrics(f.scope, f.snapshot, undefined, NOW);
    expect(result.newUsers).toMatchObject({value:null,retryable:true});
    expect(result.registrations).toBeUndefined();
    expect(result.campaignsCreated.value).toBe(1);
  });
  it("requires a committed input parent even when its transaction body matches", async () => {
    const f = birthFixture();
    jest.mocked(f.client.getTransactionNoCache).mockImplementation(async id => (id===f.creation.hash()
      ? {transaction:f.creation,status:"committed",blockNumber:10n,blockHash:h("1")}
      : {transaction:f.parent,status:"pending"}) as Awaited<ReturnType<ccc.Client["getTransactionNoCache"]>>);
    await expect(readAdminUserBirth(f.scope, f.userCell)).rejects.toThrow(/input parent/);
  });
  it("counts a wallet with two live profiles only in the window of its earliest registration", async () => {
    const current = birthFixture(), prior = birthFixture("2");
    const {client, scope, snapshot} = current;
    jest.mocked(client.findCellsPaged).mockResolvedValue({cells:[current.userCell,prior.userCell],lastCursor:"done"});
    jest.mocked(client.findTransactionsPaged).mockImplementation(async query => {
      const recent = current.userCell.cellOutput.type!.eq(query.script);
      return {transactions:[{txHash:(recent ? current : prior).creation.hash(),blockNumber:recent ? 10n : 8n,
        txIndex:0n,cells:[{isInput:false,cellIndex:0n}]}],lastCursor:"done"};
    });
    const txs = [current.creation,current.parent,prior.creation,prior.parent];
    jest.mocked(client.getTransactionNoCache).mockImplementation(async id => {
      const i = txs.findIndex(tx => tx.hash() === id);
      if (i < 0) return undefined;
      return {transaction:txs[i],status:"committed",blockNumber:BigInt(10-i),blockHash:h(String(i+1))} as Awaited<ReturnType<ccc.Client["getTransactionNoCache"]>>;
    });
    jest.mocked(client.getHeaderByNumberNoCache).mockImplementation(async number => ({
      number,hash:h(number===10n ? "1" : "3"),timestamp:BigInt(NOW-(number===10n ? 1 : 8)*DAY),
    }) as Awaited<ReturnType<ccc.Client["getHeaderByNumberNoCache"]>>);
    const {weekly, quarterly} = await readAdminOverviewMetrics(scope,snapshot,undefined,NOW);
    expect(weekly.registrations).toHaveLength(2);
    expect(weekly.newUsers).toEqual({value:0,deltaPercent:-100});
    expect(quarterly.newUsers).toEqual({value:1,deltaPercent:null});
  });
  it("verifies all 41 profiles and never reports a partial sample on failure", async () => {
    const people = Array.from({length:41}, (_, i) => birthFixture(ccc.hexFrom(ccc.numToBytes(i + 1, 32))));
    const {scope, snapshot, client} = people[0];
    const byType = new Map(people.map(person => [person.userCell.cellOutput.type!.hash(), person]));
    const bodies = new Map(people.flatMap(person => [person.creation, person.parent]).map(tx => [tx.hash(), tx]));
    jest.mocked(client.findCellsPaged).mockResolvedValue({cells: people.map(p => p.userCell), lastCursor: "done"});
    jest.mocked(client.findTransactionsPaged).mockImplementation(async query => {
      const person = byType.get(ccc.Script.from(query.script).hash())!;
      return {transactions: [{txHash: person.creation.hash(), blockNumber: 10n, txIndex: 0n,
        cells: [{isInput:false, cellIndex:0n}]}], lastCursor: "done"};
    });
    jest.mocked(client.getTransactionNoCache).mockImplementation(async id => {
      const transaction = bodies.get(ccc.hexFrom(id));
      return transaction && {transaction, status: "committed", blockNumber: 10n, blockHash: h("1")} as Awaited<ReturnType<ccc.Client["getTransactionNoCache"]>>;
    });
    const first = (await readAdminOverviewMetrics(scope, snapshot, undefined, NOW)).weekly;
    expect(first.registrations).toHaveLength(41);
    expect(first.newUsers.value).toBe(1); // Distinct live profiles of the same wallet.
    bodies.delete(people[40].parent.hash());
    const second = (await readAdminOverviewMetrics(scope, snapshot, undefined, NOW)).weekly;
    expect(second.newUsers).toMatchObject({value:null, retryable:true, unavailableReason:expect.stringMatching(/input parent/i)});
    expect(second.registrations).toBeUndefined();
  });
  it("rejects a transaction body/hash mismatch, unavailable parents and a wrong block header", async () => {
    const wrongBody = birthFixture(); jest.mocked(wrongBody.client.getTransactionNoCache).mockResolvedValue({transaction: wrongBody.parent, status: "committed", blockNumber: 10n, blockHash:h("1")} as Awaited<ReturnType<ccc.Client["getTransactionNoCache"]>>);
    await expect(readAdminUserBirth(wrongBody.scope, wrongBody.userCell)).rejects.toThrow(/canonical evidence/);
    const missingParent = birthFixture(); jest.mocked(missingParent.client.getTransactionNoCache).mockImplementation(async txHash => txHash === missingParent.creation.hash() ? ({transaction: missingParent.creation, status: "committed", blockNumber: 10n, blockHash:h("1")} as Awaited<ReturnType<ccc.Client["getTransactionNoCache"]>>) : undefined);
    await expect(readAdminUserBirth(missingParent.scope, missingParent.userCell)).rejects.toThrow(/input parent/);
    const header = birthFixture(); jest.mocked(header.client.getHeaderByNumberNoCache).mockResolvedValue({number: 11n, hash:h("1"), timestamp: BigInt(NOW)} as Awaited<ReturnType<ccc.Client["getHeaderByNumberNoCache"]>>);
    await expect(readAdminUserBirth(header.scope, header.userCell)).rejects.toThrow(/block time/);
    const reorg = birthFixture();
    jest.mocked(reorg.client.getHeaderByNumberNoCache).mockResolvedValue({number: 10n, hash: h("2"), timestamp: BigInt(NOW)} as Awaited<ReturnType<ccc.Client["getHeaderByNumberNoCache"]>>);
    await expect(readAdminUserBirth(reorg.scope, reorg.userCell)).rejects.toThrow(/block time/);
  });
  it("rejects an update pretending to be the oldest creation via TypeID recomputation", async () => {
    const f = birthFixture();
    const update = ccc.Transaction.from({inputs: [{previousOutput: f.userCell.outPoint}], outputs: [f.userCell.cellOutput], outputsData: [f.userCell.outputData]});
    jest.mocked(f.client.findTransactionsPaged).mockResolvedValue({transactions: [{txHash: update.hash(), blockNumber: 11n, txIndex: 0n, cells: [{isInput: false, cellIndex: 0n}]}], lastCursor: "done"});
    jest.mocked(f.client.getTransactionNoCache).mockResolvedValue({transaction: update, status: "committed", blockNumber: 11n, blockHash:h("1")} as Awaited<ReturnType<ccc.Client["getTransactionNoCache"]>>);
    await expect(readAdminUserBirth(f.scope, f.userCell)).rejects.toThrow(/does not prove creation/);
  });
  it("links only proven profiles, matching receivers by full type hash, then sorts and limits the whole feed", async () => {
    const f = birthFixture();
    jest.mocked(f.client.findCellsPaged).mockResolvedValue({cells: [f.userCell], lastCursor: "done"});
    const {registrations} = (await readAdminOverviewMetrics(f.scope, f.snapshot, undefined, NOW)).weekly;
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
    const {weekly: metrics} = await readAdminOverviewMetrics(f.scope, snapshot, undefined, NOW);
    expect(metrics.newUsers).toMatchObject({value: 1, deltaPercent: null});
    expect(metrics.campaignsCreated).toEqual({value: 2, deltaPercent: 100});
    expect(metrics.questParticipants.value).toBeNull(); expect(metrics.questParticipants.unavailableReason).toMatch(/edited or deleted/); expect(metrics.questParticipants.retryable).toBe(true);
    expect(metrics.coverageNote).toMatch(/Deleted profiles\/campaigns/);
  });
  it("marks the entire registration metric unknown on partial proof failure without losing current campaign counts", async () => {
    const f = birthFixture(); jest.mocked(f.client.findCellsPaged).mockResolvedValue({cells: [f.userCell], lastCursor: "done"});
    jest.mocked(f.client.findTransactionsPaged).mockRejectedValue(new Error("Birth history unavailable"));
    const {weekly: metrics} = await readAdminOverviewMetrics(f.scope, f.snapshot, undefined, NOW);
    expect(metrics.newUsers).toEqual({value: null, deltaPercent: null, unavailableReason: "Birth history unavailable", retryable: true});
    expect(metrics.registrations).toBeUndefined();
    expect(metrics.campaignsCreated.value).toBe(1);
  });
});
