import {ccc} from "@ckb-ccc/connector-react";
import {ProtocolData, UserData} from "ssri-ckboost/types";
import {createDisplayNameRecord} from "@/lib/profile/profile-data";
import {readAdminTelegramVerifiedAt} from "../admin-users-model";
import {adminUserFromCell, adminTargetProfile, applyAdminManualVerifications, filterAdminUsers, makeAdminAccessPlan, makeAdminVerificationPayload, readAdminUser, readAdminUserJoinDates, readAdminUsers, sortAdminUsers, type AdminUserSort} from "../admin-users-model";
import {readAdminUserBirth} from "../admin-overview-model";
import {adminUsersFixture, userHash as h} from "./admin-users-fixtures";
jest.mock("@ckb-ccc/connector-react", () => ({ccc: jest.requireActual("@ckb-ccc/core")}));
jest.mock("../admin-overview-model", () => ({...jest.requireActual("../admin-overview-model"), readAdminUserBirth: jest.fn()}));
beforeEach(() => jest.clearAllMocks());
describe("Admin Users exact identities and facts", () => {
  it("uses the current profile portrait for both the directory and detail only on isolated Testnet", () => {
    const f = adminUsersFixture();
    const profile_data = [createDisplayNameRecord("Old name", "sam"), createDisplayNameRecord("New name")];
    const cell = ccc.Cell.from({...f.userCell(), outputData: ccc.hexFrom(UserData.encode({...f.data, profile_data}))});
    const env = jest.replaceProperty(process, "env", {...process.env, NEXT_PUBLIC_CKBOOST_ISOLATED_QA: "1"});
    try {
      const row = adminUserFromCell(f.scope, cell);
      expect(row).toMatchObject({displayName: "New name", avatar: "sam"});
      expect(adminTargetProfile(f.scope, row).identity.avatar).toBe("sam");
      expect(adminUserFromCell({...f.scope, network: "mainnet"}, cell).avatar).toBeUndefined();
      process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA = "0";
      expect(adminUserFromCell(f.scope, cell).avatar).toBeUndefined();
    } finally {env.restore();}
  });
  it("times the actual Telegram change, excluding later edits and refusing gaps or orphaned blocks", async () => {
    const f=adminUsersFixture(), base=f.userCell(), script=base.cellOutput;
    const chain: ccc.Transaction[]=[];
    for (const id of [0,123,123]) {
      chain.push(ccc.Transaction.from({
        inputs:[{previousOutput:{txHash:chain.at(-1)?.hash() ?? h("1"),index:0}}],
        outputs:[script], outputsData:[ccc.hexFrom(UserData.encode({...f.data,verification_data:{...f.data.verification_data,telegram_personal_chat_id:id}}))],
      }));
    }
    const record = adminUserFromCell(f.scope,ccc.Cell.from({...base,outPoint:{txHash:chain[2].hash(),index:0}}));
    const points=chain.map((tx,i)=>({txHash:tx.hash(),blockNumber:BigInt(i+1)})).reverse();
    f.client.findTransactionsPaged=jest.fn().mockResolvedValue({transactions:points});
    f.client.getTransactionNoCache=jest.fn().mockImplementation(hash=>{
      const i=chain.findIndex(tx=>tx.hash()===hash);
      return {transaction:chain[i],status:"committed",blockHash:h(String(i+1)),blockNumber:BigInt(i+1)};
    });
    f.client.getHeaderByNumberNoCache=jest.fn().mockImplementation(height=>({number:height,hash:h(String(height)),timestamp:1700000000000n+height}));
    const read=()=>readAdminTelegramVerifiedAt(f.scope,record,new AbortController().signal);
    await expect(read()).resolves.toBe(1700000000002);
    jest.mocked(f.client.getHeaderByNumberNoCache).mockResolvedValueOnce({hash:h("f"),number:3n} as ccc.ClientBlockHeader);
    await expect(read()).resolves.toBeNull();
    f.client.findTransactionsPaged=jest.fn().mockResolvedValue({transactions:[points[0],points[2]]});
    await expect(read()).resolves.toBeNull();
    f.client.findTransactionsPaged=jest.fn().mockResolvedValue({transactions:points.slice(0,2)});
    await expect(read()).resolves.toBeNull();
  });
  it("queries only after current Admin authorization and rejects foreign protocol candidates", async () => {
    const f = adminUsersFixture(); const query = jest.fn().mockResolvedValue({cells: [f.userCell(), f.userCell(h("e"), f.targetLock, h("f"))], lastCursor: "done"}); f.client.findCellsPaged = query;
    expect((await readAdminUsers(f.scope)).map(row => row.id)).toEqual([h("b")]);
    expect(query.mock.calls[0][0]).toMatchObject({script: {codeHash: h("5"), hashType: "type"}, scriptType: "type", scriptSearchMode: "prefix"});
    f.scope.protocol.protocol_config.admin_lock_hash_vec = []; query.mockClear(); await expect(readAdminUsers(f.scope)).rejects.toThrow(/Only a current platform Admin/); expect(query).not.toHaveBeenCalled();
  });
  it("fails duplicated identities and uses a canonical exact User type in details", async () => {
    const f = adminUsersFixture(), cell = f.userCell(); const other = ccc.Cell.from({...cell, outPoint: {txHash: h("d"), index: 1}});
    f.client.findCellsPaged = jest.fn().mockResolvedValue({cells: [cell, other], lastCursor: "done"}); await expect(readAdminUsers(f.scope)).rejects.toThrow(/Multiple live/);
    f.client.findCellsPaged = jest.fn().mockResolvedValue({cells: [cell], lastCursor: "done"}); expect((await readAdminUser(f.scope, h("b")))?.typeHash).toBe(cell.cellOutput.type!.hash());
    expect(jest.mocked(f.client.findCellsPaged).mock.calls[0][0]).toMatchObject({script: cell.cellOutput.type, scriptSearchMode: "exact"});
    await expect(readAdminUser(f.scope, "0xb")).rejects.toThrow(/32-byte/);
  });
  it("preserves recorded earned Points, current submission counts and the target wallet scope separately", () => {
    const f = adminUsersFixture(), row = adminUserFromCell(f.scope, f.userCell());
    expect(row).toMatchObject({recordedPoints: 7n, campaignsParticipated: 1, questsSubmitted: 1, telegram: true, manual: null, role: "platform-admin", lastActiveAt: 1700000000000});
    const target = adminTargetProfile(f.scope, row); expect(target.scope.lockHash).toBe(f.targetLock.hash()); expect(target.scope.protocolHash).toBe(f.scope.protocolHash); expect(target.identity.userTypeId).toBe(h("b"));
    expect(() => adminTargetProfile(f.scope, {...row, typeHash: h("f")})).toThrow(/identity changed/);
  });
  it("sorts newest activity first, then Admin, Organizer, Member, with deterministic identity ties", () => {
    const f = adminUsersFixture(), row = adminUserFromCell(f.scope, f.userCell());
    const records = [{...row, id: h("1"), role: "member" as const}, {...row, id: h("2"), role: "organizer" as const}, {...row, id: h("3"), role: "platform-admin" as const}, {...row, id: h("4"), lastActiveAt: row.lastActiveAt! + 1, role: "member" as const}];
    expect(sortAdminUsers(records).map(value => value.id)).toEqual([h("4"), h("3"), h("2"), h("1")]);
  });
  it("orders exact points above the safe integer range, names and dates without moving unknown dates to the front", () => {
    const f = adminUsersFixture(), row = adminUserFromCell(f.scope, f.userCell());
    const a = {...row, id: h("a"), displayName: "User 10", recordedPoints: 9007199254740992n, lastActiveAt: null};
    const b = {...row, id: h("b"), displayName: "user 2", recordedPoints: 9007199254740993n, lastActiveAt: 15};
    const c = {...row, id: h("c"), displayName: "Alice", recordedPoints: 1n, lastActiveAt: 40};
    const rows = [a, b, c], joined = {[a.id]: {at: 100, error: null}, [b.id]: {at: null, error: "unknown"}, [c.id]: {at: 70, error: null}};
    const order = (field: AdminUserSort["field"], direction: "ascending" | "descending") =>
      sortAdminUsers(rows, {field, direction}, joined).map(record => record.id);
    expect(order("user", "ascending")).toEqual([c.id, b.id, a.id]);
    expect(order("user", "descending")).toEqual([a.id, b.id, c.id]);
    expect(order("points", "descending")).toEqual([b.id, a.id, c.id]);
    expect(order("points", "ascending")).toEqual([c.id, a.id, b.id]);
    expect(order("lastActive", "ascending")).toEqual([b.id, c.id, a.id]);
    expect(order("lastActive", "descending")).toEqual([c.id, b.id, a.id]);
    expect(order("joined", "ascending")).toEqual([c.id, a.id, b.id]);
    expect(order("joined", "descending")).toEqual([a.id, c.id, b.id]);
    expect(rows).toEqual([a, b, c]);
  });
  it("supports name/wallet search and independent Telegram plus Manual filters, without treating unknown as unverified", () => {
    const f = adminUsersFixture(), row = {...adminUserFromCell(f.scope, f.userCell()), displayName: "Cell Explorer"};
    const registry = {protocolTypeHash: f.scope.protocolHash, available: true, unavailableReason: null, attestations: [{userTypeHash: row.typeHash, walletLockHash: row.lockHash, verified: true, verifiedAt: 1, verifiedByLockHash: f.scope.lockHash, transactionHash: h("e")}]};
    const verified = applyAdminManualVerifications(f.scope, [row], registry);
    expect(filterAdminUsers(verified, "explorer", "all", "manual")).toHaveLength(1); expect(filterAdminUsers(verified, row.address.slice(5, 23), "all", "telegram")).toHaveLength(1);
    expect(filterAdminUsers([{...row, telegram: false, manual: null}], "", "all", "unverified")).toEqual([]);
    expect(applyAdminManualVerifications(f.scope, [row], {...registry, attestations: [{...registry.attestations[0], walletLockHash: h("f")} ]})[0].manual).toBe(false);
    expect(() => applyAdminManualVerifications(f.scope, [row], {...registry, protocolTypeHash: h("f")})).toThrow(/another protocol/);
  });
  it("binds manual verification to the complete User script, owner, output and actual data hash", () => {
    const f = adminUsersFixture(), row = adminUserFromCell(f.scope, f.userCell()), payload = makeAdminVerificationPayload(f.scope, row);
    expect(payload).toMatchObject({protocolTypeHash: f.scope.protocolHash, userTypeId: row.id, userTypeHash: row.typeHash, walletLockHash: row.lockHash, expectedUserOutPoint: {txHash: row.cell.outPoint.txHash, index: "0"}, expectedUserDataHash: ccc.hashCkb(row.cell.outputData), verified: true});
    expect(() => makeAdminVerificationPayload(f.scope, {...row, lockHash: h("e")})).toThrow(/exact current User/);
  });
  it("proves visible-page join dates independently and leaves a failed proof unknown", async () => {
    const f = adminUsersFixture(), rows = [adminUserFromCell(f.scope, f.userCell()), adminUserFromCell(f.scope, f.userCell(h("d")))];
    jest.mocked(readAdminUserBirth).mockResolvedValueOnce(1700000000000).mockRejectedValueOnce(new Error("Creation header unavailable"));
    expect(await readAdminUserJoinDates(f.scope, rows)).toEqual({[h("b")]: {at: 1700000000000, error: null}, [h("d")]: {at: null, error: "Creation header unavailable"}});
    await expect(readAdminUserJoinDates(f.scope, Array(21).fill(rows[0]))).rejects.toThrow(/one visible page/);
  });
});
describe("explicit signed access update plans", () => {
  it.each([
    ["member","organizer",["Grant Organizer access"]],
    ["member","platform-admin",["Grant Platform admin access"]],
    ["organizer","member",["Revoke Organizer access"]],
    ["organizer","platform-admin",["Grant Platform admin access","Revoke Organizer access"]],
    ["platform-admin","member",["Revoke Platform admin access"]],
    ["platform-admin","organizer",["Revoke Platform admin access","Grant Organizer access"]],
  ] as const)("previews %s to %s without changing current access", (from, to, changes) => {
    const f = adminUsersFixture(), protocol = f.scope.protocol;
    if (from !== "platform-admin") protocol.protocol_config.admin_lock_hash_vec = [f.lock.hash()];
    if (from === "organizer") protocol.endorsers_whitelist = [{endorser_lock_hash:f.targetLock.hash(), endorser_name:"Organizer", endorser_description:"", website:"", social_links:[], verified:1}];
    const before = ProtocolData.encode(protocol);
    const plan = makeAdminAccessPlan(f.scope, f.targetAddress, to);
    expect(plan.changes).toEqual(changes);
    expect(plan.walletAddress).toBe(f.targetAddress.toString());
    expect(plan.updated.protocol_config.admin_lock_hash_vec).toEqual(to === "platform-admin" ? [f.lock.hash(), f.targetLock.hash()] : [f.lock.hash()]);
    expect(plan.updated.endorsers_whitelist.map(row=>row.endorser_lock_hash)).toEqual(to === "organizer" ? [f.targetLock.hash()] : []);
    expect(ProtocolData.encode(protocol)).toEqual(before);
  });
  it("uses exclusive role semantics, lists all revoked permissions and preserves unrelated protocol fields", () => {
    const f = adminUsersFixture(); f.scope.protocol.endorsers_whitelist = [{endorser_lock_hash: f.targetLock.hash(), endorser_name: "Organizer", endorser_description: "", website: "", social_links: [], verified: 1}];
    const plan = makeAdminAccessPlan(f.scope, f.targetAddress, "member");
    expect(plan.changes).toEqual(["Revoke Platform admin access", "Revoke Organizer access"]); expect(plan.updated.protocol_config.admin_lock_hash_vec).toEqual([f.lock.hash()]); expect(plan.updated.endorsers_whitelist).toEqual([]);
    const before = ProtocolData.decode(ProtocolData.encode(f.scope.protocol)), after = ProtocolData.decode(ProtocolData.encode(plan.updated)); before.protocol_config.admin_lock_hash_vec = after.protocol_config.admin_lock_hash_vec; before.endorsers_whitelist = after.endorsers_whitelist;
    expect(ccc.hexFrom(ProtocolData.encode(after))).toBe(ccc.hexFrom(ProtocolData.encode(before)));
    const organizer = makeAdminAccessPlan(f.scope, f.targetAddress, "organizer"); expect(organizer.changes).toEqual(["Revoke Platform admin access"]); expect(organizer.updated.endorsers_whitelist[0]).toEqual(f.scope.protocol.endorsers_whitelist[0]);
  });
  it("adds Organizer or Admin explicitly, removes duplicate grants and never removes the last Admin", () => {
    const f = adminUsersFixture(); f.scope.protocol.protocol_config.admin_lock_hash_vec = [f.lock.hash()];
    expect(makeAdminAccessPlan(f.scope, f.targetAddress, "organizer").changes).toEqual(["Grant Organizer access"]);
    expect(makeAdminAccessPlan(f.scope, f.targetAddress, "platform-admin").changes).toEqual(["Grant Platform admin access"]);
    expect(() => makeAdminAccessPlan(f.scope, f.address, "member")).toThrow(/last platform Admin/);
    expect(() => makeAdminAccessPlan(f.scope, f.targetAddress, "member")).toThrow(/already has exactly/);
    expect(() => makeAdminAccessPlan(f.scope, f.targetAddress, "" as "member")).toThrow(/explicit/);
  });
});
