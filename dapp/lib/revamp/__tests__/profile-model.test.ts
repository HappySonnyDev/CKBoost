import {QueryClient} from "@tanstack/react-query";
import {campaignKey, freshCampaign, invalidateCampaignReads, readCampaignList} from "../campaign-read-cache";
import {readAdminCurrentSnapshot} from "../admin-overview-model";
import {readAdminCampaigns} from "../admin-campaigns-model";
import { ccc } from "@ckb-ccc/connector-react";
import { CampaignData, ConnectedTypeID, UserData } from "ssri-ckboost/types";
import { encodeCampaignReviewers, REVIEWER_ACCESS_MARKER, REVIEWER_QA_PROTOCOL } from "../reviewer-access";
import { DiscoveryTimeoutError } from "../discovery-loader";
import { buildProfileCampaignData, profilePointsType, profileRoleLabel, profileTimestamp, readProfileCampaigns, readProfileIdentity, readProfilePages, readProfilePoints, readProfileRewards, withProfileDeadline, type ProfileIdentity, type ProfileReadScope } from "../profile-model";

jest.mock("@ckb-ccc/connector-react", () => ({ccc: jest.requireActual("@ckb-ccc/core")}));
const h = (value: string) => `0x${value.repeat(64)}` as ccc.Hex;
function fixture() {
  const lock = ccc.Script.from({codeHash: h("9"), hashType: "type", args: `0x${"11".repeat(22)}`});
  const client = {findCellsPaged: jest.fn().mockResolvedValue({cells: [], lastCursor: "done"}), getTransaction: jest.fn(), getHeaderByNumber: jest.fn()} as unknown as ccc.Client;
  const protocolCell = ccc.Cell.from({outPoint: {txHash: h("3"), index: 0}, cellOutput: {capacity: 100000000000n, lock, type: {codeHash: h("4"), hashType: "type", args: h("f")}}, outputData: "0x"});
  const scope = {client, protocolCell, protocolHash: protocolCell.cellOutput.type!.hash(), walletLock: lock, lockHash: lock.hash(), address: "ckt-test-wallet", network: "testnet", protocol: {
    protocol_config: {admin_lock_hash_vec: [], script_code_hashes: {ckb_boost_user_type_code_hash: h("6"), ckb_boost_campaign_type_code_hash: h("7"), ckb_boost_protocol_lock_code_hash: h("8"), ckb_boost_points_udt_type_code_hash: h("5")}}, campaigns_approved: [], endorsers_whitelist: [],
  }} as unknown as ProfileReadScope;
  const userData = {verification_data: {telegram_personal_chat_id: 0, identity_verification_data: []}, total_points_earned: 999n, last_activity_timestamp: 1700000000000n, submission_records: [], profile_data: [], last_bonus_streak_at: 0};
  const cell = (code: ccc.Hex, id: ccc.Hex, data: ccc.Hex, wallet = lock, protocol = scope.protocolHash, txHash = id) => ccc.Cell.from({outPoint: {txHash, index: 0}, cellOutput: {capacity: 100000000000n, lock: wallet, type: {codeHash: code, hashType: "type", args: ccc.hexFrom(ConnectedTypeID.encode({type_id: id, connected_key: protocol}))}}, outputData: data});
  const userCell = (id = h("a"), value = userData, protocol = scope.protocolHash) => cell(h("6"), id, ccc.hexFrom(UserData.encode(value)), lock, protocol);
  const identity = {address: scope.address, lockHash: scope.lockHash, userTypeId: h("a"), displayName: null, lastActiveAt: null, verifiedTelegram: false, userCell: userCell(), user: UserData.decode(UserData.encode(userData))} satisfies ProfileIdentity;
  const campaign = (id = h("b"), accepted = [h("a")], owner = scope.lockHash, staff: string[] = []) => {
    const campaignLock = ccc.Script.from({codeHash: h("8"), hashType: "type", args: ccc.hexFrom(ConnectedTypeID.encode({type_id: owner, connected_key: scope.protocolHash}))});
    const data = {endorser_lock_hash: h("e"), staff_lock_hash_vec: staff as ccc.Hex[], created_at: 100, starting_time: 100, ending_time: 200,
      rules: [], status: 4, participants_count: 0, total_completions: 0, metadata: {title: "Real campaign", short_description: "Summary", long_description: "nevent", image_url: "", total_rewards: {points_amount: 1, ckb_amount: 0, nft_assets: [], udt_assets: []}, verification_requirements: [], last_updated: 100, categories: [], difficulty: 1},
      quests: [{quest_id: 1, metadata: {title: "Real quest", short_description: "", long_description: "nevent", requirements: "", difficulty: 1, time_estimate: 1}, rewards_on_completion: [], accepted_submission_user_type_ids: accepted, completion_deadline: 0, status: 1, sub_tasks: [], points: 5, completion_count: accepted.length}]};
    return cell(h("7"), id, ccc.hexFrom(CampaignData.encode(data)), campaignLock);
  };
  return {scope, client, lock, cell, userData, userCell, identity, campaign};
}

describe("current profile chain facts", () => {
  it.each(["AbortError", "TimeoutError"])("recognizes the HTTP transport deadline (%s) before the profile deadline", async name => {
    const {scope, client} = fixture();
    jest.mocked(client.findCellsPaged).mockRejectedValueOnce(new DOMException("signal is aborted without reason", name));
    const read = readProfileIdentity(scope);
    await expect(read).rejects.toBeInstanceOf(DiscoveryTimeoutError);
    await expect(read).rejects.toThrow("The profile request timed out. Please retry this section.");
    await expect(readProfileIdentity(scope)).resolves.toMatchObject({userCell: null});
  });

  it("keeps a cancelled profile query and ordinary node failures distinct from timeouts", async () => {
    const {scope, client} = fixture();
    const controller = new AbortController();
    controller.abort();
    await expect(readProfileIdentity(scope, controller.signal)).rejects.toMatchObject({name: "AbortError"});
    expect(client.findCellsPaged).not.toHaveBeenCalled();
    const failure = new Error("Invalid cell response");
    jest.mocked(client.findCellsPaged).mockRejectedValueOnce(failure);
    await expect(readProfileIdentity(scope)).rejects.toBe(failure);
  });

  it("returns an unregistered empty identity without inventing a joined date or accrued Points", async () => {
    const {scope} = fixture();
    await expect(readProfileIdentity(scope)).resolves.toMatchObject({userCell: null, userTypeId: null, displayName: null, lastActiveAt: null});
    await expect(readProfilePoints(scope)).resolves.toBe(0n);
  });
  it("filters another protocol and wallet, and reads only the current canonical User identity", async () => {
    const f = fixture();
    const otherWallet = ccc.Script.from({codeHash: h("1"), hashType: "type", args: "0x"});
    jest.mocked(f.client.findCellsPaged).mockResolvedValue({cells: [f.userCell(h("c"), f.userData, h("e")), f.cell(h("6"), h("d"), ccc.hexFrom(UserData.encode(f.userData)), otherWallet), f.userCell()], lastCursor: "done"});
    const result = await readProfileIdentity(f.scope);
    expect(result.userTypeId).toBe(h("a"));
    expect(result.lastActiveAt).toBe(1700000000000);
    expect(result).not.toHaveProperty("joinedAt");
  });
  it("does not choose an arbitrary profile when two latest User cells have the same block", async () => {
    const f = fixture();
    jest.mocked(f.client.findCellsPaged).mockResolvedValue({cells: [f.userCell(h("a")), f.userCell(h("b"))], lastCursor: "done"});
    jest.mocked(f.client.getTransaction).mockResolvedValue({blockNumber: 5n} as Awaited<ReturnType<ccc.Client["getTransaction"]>>);
    await expect(readProfileIdentity(f.scope)).rejects.toThrow(/ambiguous/);
  });
  it("sums spendable full-type wallet balances, excluding foreign protocol assets", async () => {
    const f = fixture(), type = profilePointsType(f.scope);
    const points = (amount: number, script = type, id = h("c")) => ccc.Cell.from({outPoint: {txHash: id, index: 0}, cellOutput: {capacity: 14400000000n, lock: f.lock, type: script}, outputData: ccc.hexFrom(ccc.numToBytes(amount, 16))});
    jest.mocked(f.client.findCellsPaged).mockResolvedValue({cells: [points(3), points(99, ccc.Script.from({...type, args: h("e")}), h("d"))], lastCursor: "done"});
    await expect(readProfilePoints(f.scope)).resolves.toBe(3n);
    const broken = points(1); broken.outputData = "0x01";
    jest.mocked(f.client.findCellsPaged).mockResolvedValue({cells: [broken], lastCursor: "done"});
    await expect(readProfilePoints(f.scope)).rejects.toThrow(/invalid balance/);
    jest.mocked(f.client.findCellsPaged).mockRejectedValue(new Error("Indexer offline"));
    await expect(readProfilePoints(f.scope)).rejects.toThrow("Indexer offline");
  });
  it("rejects incomplete or repeated pagination rather than publishing a partial total", async () => {
    const f = fixture();
    const cells = Array.from({length: 100}, (_, index) => f.userCell(`0x${index.toString(16).padStart(64, "0")}`));
    jest.mocked(f.client.findCellsPaged).mockResolvedValue({cells, lastCursor: ""});
    await expect(readProfilePages(f.scope, {script: f.lock, scriptType: "lock", scriptSearchMode: "exact"}, "test")).rejects.toThrow(/did not finish/);
    jest.mocked(f.client.findCellsPaged).mockResolvedValue({cells: [cells[0], cells[0]], lastCursor: "done"});
    await expect(readProfilePages(f.scope, {script: f.lock, scriptType: "lock", scriptSearchMode: "exact"}, "test-repeat")).rejects.toThrow(/repeated/);
  });
  it("derives current approval from accepted IDs, keeps submitted dates and does not use User.total_points_earned as wallet balance", () => {
    const f = fixture();
    f.identity.user!.submission_records = [{campaign_type_id: h("b"), quest_id: 1, submission_timestamp: 1700000000n, submission_content: "nevent-real"}];
    const data = buildProfileCampaignData(f.scope, f.identity, [f.campaign()]);
    expect(data.participated).toEqual([{id: h("b"), title: "Real campaign", questsSubmitted: 1, pointsEarned: 5n}]);
    expect(data.created).toHaveLength(1); // actual owner lock, despite different endorsement metadata
    expect(data.created[0].createdAt).toBe(100_000);
    expect(data.activities).toEqual([{id: `${h("b")}:1`, campaignId: h("b"), campaignTitle: "Real campaign", questId: 1, questTitle: "Real quest", submittedAt: 1700000000000, status: "approved"}]);
    expect(data.approvedPoints).toBe(5n);
    expect(buildProfileCampaignData(f.scope, f.identity, [f.campaign(h("b"), [])]).activities[0].status).toBe("pending");
  });
  it("counts acceptance with pruned submissions but does not invent its submission timestamp", () => {
    const f = fixture(), data = buildProfileCampaignData(f.scope, f.identity, [f.campaign()]);
    expect(data.participated[0]).toMatchObject({questsSubmitted: 0, pointsEarned: 5n});
    expect(data.activities).toEqual([]);
    f.identity.user!.submission_records = [{campaign_type_id: h("b"), quest_id: 9, submission_timestamp: 1n, submission_content: "nevent"}];
    expect(() => buildProfileCampaignData(f.scope, f.identity, [f.campaign()])).toThrow(/approval.*cannot be determined/);
  });
  it.each(["view", "edit"] as const)("requires this wallet to accept a versioned QA %s invitation for the Reviewer label", permission => {
    const {scope, identity, campaign} = fixture();
    scope.protocolHash = REVIEWER_QA_PROTOCOL;
    const role = (accepted: boolean) => {
      const staff = encodeCampaignReviewers([
        {lock: scope.lockHash, permission, accepted},
        {lock: h("d"), permission: "view", accepted: true},
      ]);
      const result = buildProfileCampaignData(scope, identity, [campaign(h("b"), [], h("e"), staff)]);
      return profileRoleLabel(scope, result.reviewerAssigned);
    };
    expect(role(false)).toBe("Member");
    expect(role(true)).toBe("Reviewer");
  });
  it("keeps a genuine reviewer assignment on another campaign regardless of invitation order", () => {
    const {scope, identity, campaign} = fixture();
    scope.protocolHash = REVIEWER_QA_PROTOCOL;
    const words = (accepted: boolean) => encodeCampaignReviewers([{lock: scope.lockHash, permission: "view", accepted}]);
    const pending = campaign(h("b"), [], h("e"), words(false));
    const accepted = campaign(h("c"), [], h("e"), words(true));
    const legacy = campaign(h("d"), [], h("e"), [scope.lockHash]);
    for (const assigned of [accepted, legacy]) {
      expect(buildProfileCampaignData(scope, identity, [pending, assigned]).reviewerAssigned).toBe(true);
      expect(buildProfileCampaignData(scope, identity, [assigned, pending]).reviewerAssigned).toBe(true);
    }
  });
  it("preserves raw staff membership outside the isolated QA protocol and for legacy QA lists", () => {
    const {scope, identity, campaign} = fixture();
    const assigned = (staff: string[]) => buildProfileCampaignData(scope, identity, [campaign(h("b"), [], h("e"), staff)]).reviewerAssigned;
    const words = encodeCampaignReviewers([{lock: scope.lockHash, permission: "view", accepted: false}]);
    expect(assigned(words)).toBe(true);
    scope.protocolHash = REVIEWER_QA_PROTOCOL;
    expect(assigned([scope.lockHash])).toBe(true);
    expect(assigned([h("a")])).toBe(false);
    scope.network = "mainnet";
    expect(assigned(words)).toBe(true);
  });
  it("ignores malformed QA invitation words as reviewer evidence without losing other campaign facts", () => {
    const {scope, identity, campaign} = fixture();
    scope.protocolHash = REVIEWER_QA_PROTOCOL;
    const malformed = campaign(h("b"), [h("a")], h("e"), [REVIEWER_ACCESS_MARKER, scope.lockHash]);
    expect(buildProfileCampaignData(scope, identity, [malformed])).toMatchObject({reviewerAssigned: false, approvedPoints: 5n});
  });
  it("grants labels from current Admin/Organizer facts or a positive campaign assignment only", () => {
    const {scope} = fixture();
    expect(profileRoleLabel(scope)).toBe("Member");
    expect(profileRoleLabel(scope, true)).toBe("Reviewer");
    scope.protocol.endorsers_whitelist = [{endorser_lock_hash: scope.lockHash} as ProfileReadScope["protocol"]["endorsers_whitelist"][number]];
    expect(profileRoleLabel(scope, true)).toBe("Organizer");
    scope.protocol.protocol_config.admin_lock_hash_vec = [scope.lockHash];
    expect(profileRoleLabel(scope)).toBe("Admin");
  });
  it("uses bounded parallel campaign reads and rejects missing referenced campaigns", async () => {
    const f = fixture();
    f.scope.protocol.campaigns_approved = Array.from({length: 7}, (_, index) => `0x${(index + 10).toString(16).padStart(64, "0")}` as ccc.Hex);
    let active = 0, maximum = 0;
    jest.mocked(f.client.findCellsPaged).mockImplementation(async search => {
      active++; maximum = Math.max(maximum, active);
      await new Promise(resolve => setTimeout(resolve, 1));
      active--;
      if (search.scriptType === "type" && search.script.args !== "0x") {
        const id = ConnectedTypeID.decode(search.script.args!).type_id;
        return {cells: [f.campaign(ccc.hexFrom(id), [])], lastCursor: "done"};
      }
      return {cells: [], lastCursor: "done"};
    });
    await expect(readProfileCampaigns(f.scope, f.identity)).resolves.toHaveProperty("activities");
    expect(maximum).toBeLessThanOrEqual(4);
    jest.mocked(f.client.findCellsPaged).mockResolvedValue({cells: [], lastCursor: "done"});
    await expect(readProfileCampaigns(f.scope, f.identity)).rejects.toThrow(/totals are unavailable/);
  });
  it("limits public profile rows to approved IDs without changing the owner or admin read", async () => {
    const {scope, identity, client, campaign} = fixture();
    const approved = h("b"), rejected = h("c"), pending = h("d");
    const cells = [campaign(rejected, [h("a")], scope.lockHash, [scope.lockHash]), campaign(approved), campaign(pending)];
    scope.protocol.campaigns_approved = [approved];
    identity.user.submission_records = [approved, rejected].map(campaign_type_id => ({
      campaign_type_id, quest_id: 1, submission_timestamp: 1700000000n, submission_content: "nevent-real",
    }));
    jest.mocked(client.findCellsPaged).mockResolvedValue({cells, lastCursor: "done"});
    const publicRows = await readProfileCampaigns(scope, identity, undefined, "public");
    expect(publicRows.created.map(row => row.id)).toEqual([approved]);
    expect(publicRows.participated).toEqual([{id: approved, title: "Real campaign", questsSubmitted: 1, pointsEarned: 5n}]);
    expect(publicRows.activities.map(row => row.campaignId)).toEqual([approved]);
    expect(publicRows.reviewerAssigned).toBe(false);
    expect(client.findCellsPaged).toHaveBeenCalledTimes(1);
    expect(identity.user.submission_records).toHaveLength(2);
    const all = await readProfileCampaigns(scope, identity);
    expect(all.created).toHaveLength(3);
    expect(all.activities).toHaveLength(2);
    expect(all.reviewerAssigned).toBe(true);
  });
  it("skips private-only campaigns without suppressing failures for approved records", async () => {
    const {scope, identity, client} = fixture();
    identity.user.submission_records = [{campaign_type_id: h("b"), quest_id: 1, submission_timestamp: 1700000000n, submission_content: "proof"}];
    await expect(readProfileCampaigns(scope, identity, undefined, "public")).resolves.toMatchObject({
      created: [], participated: [], activities: [],
    });
    expect(client.findCellsPaged).not.toHaveBeenCalled();
    scope.protocol.campaigns_approved = [h("b")];
    await expect(readProfileCampaigns(scope, identity, undefined, "public")).rejects.toThrow(/totals are unavailable/);
  });
  it("binds lazy positive wallet history to returned wallet/protocol/type without guessing campaign or earned date", async () => {
    const f = fixture();
    const payload = {address: f.scope.address, protocolTypeHash: f.scope.protocolHash, pointsTypeScript: profilePointsType(f.scope), transactions: [{txHash: h("e"), netPoints: "1"}]};
    const fetcher = jest.fn().mockResolvedValue({ok: true, json: async () => payload}) as unknown as typeof fetch;
    const rows = await readProfileRewards(f.scope, undefined, fetcher);
    expect(rows[0]).toMatchObject({campaignId: null, campaignTitle: "Points received", amount: 1n, occurredAt: null});
    payload.protocolTypeHash = h("f");
    await expect(readProfileRewards(f.scope, undefined, fetcher)).rejects.toThrow(/does not match/);
    payload.protocolTypeHash = f.scope.protocolHash; payload.transactions[0].netPoints = "-1";
    await expect(readProfileRewards(f.scope, undefined, fetcher)).rejects.toThrow(/invalid Points/);
  });
  it("differentiates a QA Points history timeout from a wallet change", async () => {
    const old = process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
    process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA = "1";
    jest.useFakeTimers();
    try {
      const {scope} = fixture();
      const slow: typeof fetch = (_, init) => new Promise((_, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("cancelled", "AbortError")));
      });
      const timeout = expect(readProfileRewards(scope, undefined, slow)).rejects.toThrow("Points history timed out");
      jest.advanceTimersByTime(20_000);
      await timeout;
      const controller = new AbortController();
      const cancelled = expect(readProfileRewards(scope, controller.signal, slow)).rejects.toMatchObject({name: "AbortError"});
      controller.abort();
      await cancelled;
    } finally {
      jest.useRealTimers();
      if (old === undefined) delete process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
      else process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA = old;
    }
  });
  it("uses real header milliseconds once per block height and retains unknown dates on missing, wrong or failed headers", async () => {
    const f = fixture();
    const payload = {address: f.scope.address, protocolTypeHash: f.scope.protocolHash, pointsTypeScript: profilePointsType(f.scope), transactions: [
      {txHash: h("a"), netPoints: "1", blockNumber: "0xa"}, {txHash: h("b"), netPoints: "2", blockNumber: "10"},
      {txHash: h("c"), netPoints: "3", blockNumber: "11"}, {txHash: h("d"), netPoints: "4", blockNumber: "12"}, {txHash: h("e"), netPoints: "5", blockNumber: "13"},
    ]};
    jest.mocked(f.client.getHeaderByNumber).mockImplementation(async height => {
      if (height === 10n) return {number: 10n, timestamp: 1700000000123n} as Awaited<ReturnType<ccc.Client["getHeaderByNumber"]>>;
      if (height === 11n) return undefined;
      if (height === 12n) throw new Error("Header RPC offline");
      return {number: 99n, timestamp: 1700000000999n} as Awaited<ReturnType<ccc.Client["getHeaderByNumber"]>>;
    });
    const fetcher = jest.fn().mockResolvedValue({ok: true, json: async () => payload}) as unknown as typeof fetch;
    const rows = await readProfileRewards(f.scope, undefined, fetcher);
    expect(rows.map(row => row.occurredAt)).toEqual([1700000000123, 1700000000123, null, null, null]);
    expect(f.client.getHeaderByNumber).toHaveBeenCalledTimes(4);
    expect(rows.every(row => row.campaignId === null)).toBe(true);
  });
  it("coalesces concurrent Rewards readers by height and bounds header transport concurrency", async () => {
    const f = fixture();
    const payload = {address: f.scope.address, protocolTypeHash: f.scope.protocolHash, pointsTypeScript: profilePointsType(f.scope), transactions: Array.from({length: 8}, (_, index) => ({
      txHash: `0x${(index + 1).toString(16).padStart(64, "0")}`, netPoints: "1", blockNumber: String(index + 1),
    }))};
    let active = 0, maximum = 0;
    jest.mocked(f.client.getHeaderByNumber).mockImplementation(async height => {
      active++; maximum = Math.max(active, maximum);
      await new Promise(resolve => setTimeout(resolve, 2)); active--;
      return {number: ccc.numFrom(height), timestamp: 1700000000123n} as Awaited<ReturnType<ccc.Client["getHeaderByNumber"]>>;
    });
    const fetcher = jest.fn().mockResolvedValue({ok: true, json: async () => payload}) as unknown as typeof fetch;
    const rows = await Promise.all([readProfileRewards(f.scope, undefined, fetcher), readProfileRewards(f.scope, undefined, fetcher)]);
    expect(maximum).toBeLessThanOrEqual(4);
    expect(f.client.getHeaderByNumber).toHaveBeenCalledTimes(8);
    expect(rows[0].every(row => row.occurredAt === 1700000000123)).toBe(true);
  });
  it("normalizes actual seconds/milliseconds without guessing missing dates and enforces an overall timeout", async () => {
    expect(profileTimestamp(1700000000n)).toBe(1700000000000);
    expect(profileTimestamp(1700000000000n)).toBe(1700000000000);
    expect(profileTimestamp(0)).toBeNull(); expect(profileTimestamp("invalid")).toBeNull();
    await expect(withProfileDeadline(() => new Promise(() => {}), undefined, 5)).rejects.toThrow(/timed out/);
    const controller = new AbortController(); controller.abort();
    await expect(withProfileDeadline(async () => {throw new Error("late");}, controller.signal)).rejects.toHaveProperty("name", "AbortError");
  });
});

describe("shared campaign display reads", () => {
  function prepare() {
    const f = fixture();
    const cache = new QueryClient({defaultOptions:{queries:{retry:false}}});
    const id = h("b"), pending = h("c");
    const cells = [f.campaign(id), f.campaign(pending)];
    const scope = {...f.scope, campaignCache: cache};
    scope.protocol.campaigns_approved = [id];
    const source = {network: scope.network, protocolTypeHash: scope.protocolHash, campaignCodeHash: h("7")};
    const rpc = jest.mocked(f.client.findCellsPaged).mockResolvedValue({cells, lastCursor:"done"});
    const home = () => readCampaignList({client: f.client, cache, scope: source, ids:[id], approvedIds:[id]});
    return {...f, scope, source, cache, id, pending, cells, rpc, home};
  }

  it("uses a warm home list but still queries the viewer's own unpublished campaigns", async () => {
    const {scope, identity, home, rpc, cache, source, pending} = prepare();
    await home();
    rpc.mockClear();
    const own = await readProfileCampaigns(scope, identity);
    expect(own.created).toHaveLength(2);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls[0][0].scriptType).toBe("lock");
    const publicView = await readProfileCampaigns(scope, identity, undefined, "public");
    expect(publicView.created).toHaveLength(1);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(cache.getQueryData(campaignKey(source, pending))).toBeUndefined();
    cache.clear();
  });

  it("warms home from a direct profile visit and keeps approval membership and network separate", async () => {
    const {scope, identity, home, rpc, cache, source, id} = prepare();
    await readProfileCampaigns(scope, identity);
    rpc.mockClear();
    expect((await home()).records.map(row => row.id)).toEqual([id]);
    expect(rpc).not.toHaveBeenCalled();
    expect(freshCampaign(cache, {...source, network:"mainnet"}, id, 60_000)).toBeUndefined();
    expect(freshCampaign(cache, {...source, protocolTypeHash:h("e")}, id, 60_000)).toBeUndefined();
    scope.protocol.campaigns_approved = [];
    expect((await readProfileCampaigns(scope, identity, undefined, "public")).created).toHaveLength(0);
    cache.clear();
  });

  it("retries a malformed cached card immediately without repeating the full list", async () => {
    const {scope, source, identity, rpc, id, cache, pending, campaign} = prepare();
    scope.protocol.campaigns_approved.push(pending);
    const malformed = campaign(id);
    malformed.outputData = "0x";
    cache.setQueryData(campaignKey(source, id), malformed);
    cache.setQueryData(campaignKey(source, pending), campaign(pending));
    const read = () => readProfileCampaigns(scope, identity, undefined, "public");
    await expect(read()).rejects.toThrow(/could not be decoded/);
    expect(rpc).not.toHaveBeenCalled();
    expect(freshCampaign(cache, source, id, 30_000)).toBeUndefined();
    expect(freshCampaign(cache, source, pending, 30_000)).toBeDefined();
    expect((await read()).participated).toHaveLength(2);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls[0][0].scriptSearchMode).toBe("exact");
    cache.clear();
  });

  it("rechecks just the changed ID on confirmation and never reports stale data as a complete refresh", async () => {
    const {scope, source, identity, home, rpc, id, cache, pending} = prepare();
    scope.protocol.campaigns_approved.push(pending);
    await home();
    await readProfileCampaigns(scope, identity, undefined, "public");
    const key = ["revamp-profile","session",scope.protocolHash,scope.lockHash,"campaigns","user","0"];
    cache.setQueryData(key, {});
    invalidateCampaignReads(cache, scope.protocolHash, {id});
    expect(cache.getQueryState(key)?.isInvalidated).toBe(true);
    expect(freshCampaign(cache, source, pending, 60_000)).toBeDefined();
    rpc.mockClear().mockResolvedValue({cells:[],lastCursor:"done"});
    await expect(readProfileCampaigns(scope, identity, undefined, "public")).rejects.toThrow(/totals are unavailable/);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls[0][0].scriptSearchMode).toBe("exact");
    cache.clear();
  });

  it("keeps all 1,001 campaigns, totals and claims while fetching 11 pages and no per-ID lookups", async () => {
    const {scope, identity, campaign, rpc, cache} = prepare();
    const ids = Array.from({length: 1001}, (_, i) => `0x${(i+1).toString(16).padStart(64,"0")}` as ccc.Hex);
    scope.protocol.campaigns_approved = ids;
    const records = ids.map(id => campaign(id));
    rpc.mockImplementation(async (_query, _order, _limit, cursor) => {
      const start = Number(cursor ?? 0);
      return {cells: records.slice(start, start + 100), lastCursor: String(start+100)};
    });
    const data = await readProfileCampaigns(scope, identity, undefined, "public");
    expect(data.participated.map(row => row.id)).toEqual(ids);
    expect(data.created).toHaveLength(1001);
    expect(data.approvedPoints).toBe(5005n);
    expect(rpc).toHaveBeenCalledTimes(11);
    await readProfileCampaigns(scope, identity, undefined, "public");
    expect(rpc).toHaveBeenCalledTimes(11);
    cache.clear();
  });

  it("reads beyond page twenty and rejects looping cursors even if each cell is different", async () => {
    const {scope, lock, rpc} = prepare();
    let page = 0;
    rpc.mockImplementation(async () => {
      const start = page++ * 100;
      return {cells: Array.from({length: page === 21 ? 1 : 100}, (_, i) => ({
        outPoint: {txHash: h("e"), index: BigInt(start+i)},
      } as ccc.Cell)), lastCursor: String(page <= 21 ? page : page % 2)};
    });
    const load = () => readProfilePages(scope, {script: lock, scriptType:"lock", scriptSearchMode:"exact"}, "large-wallet");
    await expect(load()).resolves.toHaveLength(2001);
    await expect(load()).rejects.toThrow(/did not finish/);
  });

  it("shares the authorized admin scan across tabs but publishes only approved IDs", async () => {
    const {scope, cache, source, rpc, pending, id} = prepare();
    const shared = {cache, session: {signal: new AbortController().signal, id: 1}};
    const codes = scope.protocol.protocol_config.script_code_hashes;
    codes.ckb_boost_tipping_type_code_hash = h("d");
    scope.protocol.protocol_config.admin_lock_hash_vec = [scope.lockHash];
    rpc.mockImplementation(async search => ({cells:search.script.codeHash === h("7")
      ? [fixture().campaign(id),fixture().campaign(pending)] : [], lastCursor:"done"}));
    const overview = await readAdminCurrentSnapshot(scope, undefined, shared);
    const list = await readAdminCampaigns(scope, undefined, shared);
    expect(list.map(row => row.id)).toEqual(overview.campaigns.map(row => row.id));
    expect(list).toHaveLength(2);
    expect(rpc).toHaveBeenCalledTimes(2); // campaigns and tips
    expect(freshCampaign(cache, source, id, 30_000)).toBeDefined();
    expect(freshCampaign(cache, source, pending, 30_000)).toBeUndefined();
    await readAdminCampaigns(scope, undefined, {...shared,session:{...shared.session,id:2}});
    expect(rpc).toHaveBeenCalledTimes(3);
    scope.protocol.protocol_config.admin_lock_hash_vec = [];
    await expect(readAdminCampaigns(scope, undefined, shared)).rejects.toThrow(/Admin access/);
    cache.clear();
  });
});
