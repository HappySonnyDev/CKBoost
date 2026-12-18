import {ccc} from "@ckb-ccc/connector-react";
import {ConnectedTypeID, ProtocolData, TippingData} from "ssri-ckboost/types";
import {profilePointsType, readProfileRewards} from "../profile-model";
import {readProfileTipGrants} from "../profile-tip-grants";
import {QA_UDT_TYPE_SCRIPT} from "../qa-udt-setup";
import {adminUsersFixture, userHash as h} from "./admin-users-fixtures";

jest.mock("@ckb-ccc/connector-react", () => ({ccc: jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/services/udt-registry", () => ({
  udtRegistry: {getTokenByScriptHash: () => ({network: "testnet", symbol: "QAUDT", decimals: 0})},
}));

const unit = 100_000_000n;
const tokens = (n: bigint) => ccc.hexFrom(ccc.numLeToBytes(n, 16));
const blockTime = 1_798_000_123_456n;

function fixture({points = 0n, udt = 0n, ckb = 0n, id = h("b"), fault = ""} = {}) {
  const {client, scope, lock, targetLock: other} = adminUsersFixture();
  const token = ccc.Script.from(QA_UDT_TYPE_SCRIPT);
  scope.protocol.protocol_config.script_code_hashes.accepted_udt_type_scripts.push(token);
  scope.protocolCell.outputData = ccc.hexFrom(ProtocolData.encode(scope.protocol));
  const connected = (type_id: ccc.Hex) => ccc.hexFrom(ConnectedTypeID.encode({
    type_id, connected_key: fault === "protocol" ? h("f") : scope.protocolHash,
  }));
  const tip = {
    capacity: 1000n * unit, lock: {codeHash: h("2"), hashType: "type" as const, args: connected(other.hash())},
    type: {codeHash: h("7"), hashType: "type" as const, args: connected(id)},
  };
  const pool = ccc.Script.from({codeHash: h("4"), hashType: "type", args: scope.protocolHash});
  const data = {
    target_lock_hash: fault === "recipient" ? other.hash() : lock.hash(), proposer_lock_hash: other.hash(),
    supporter_lock_hashes: [other.hash()], status: fault === "pending" ? "approved" : "granted", granted_at: blockTime - 3000n,
    rewards: {points_amount: points, ckb_amount: ckb, udt_assets: udt ? [{udt_script: token, amount: udt}] : [], nft_assets: []},
    metadata: {contribution_title: "Community translation", short_description: "", long_description: "",
      contribution_type_tags: [], creation_timestamp: blockTime - 86400n},
  };
  const outputData = ccc.hexFrom(TippingData.encode(data));
  const previous = ccc.hexFrom(TippingData.encode({...data, supporter_lock_hashes: [], status: "created", granted_at: 0n}));
  const parent = ccc.Transaction.from({
    inputs: [{previousOutput: {txHash: h("a"), index: 0}}], outputs: [tip],
    outputsData: [fault === "replayed" ? outputData : previous],
  });
  if (udt) parent.addOutput({lock: fault === "ordinary" ? other : pool, type: token, capacity: 200n * unit}, tokens(udt));
  if (ckb) parent.addOutput({lock: pool, capacity: ckb}, "0x");
  if (fault === "recycled") parent.addOutput({lock, type: token, capacity: 200n * unit}, tokens(udt));
  const tx = ccc.Transaction.from({
    inputs: parent.outputs.map((_, index) => ({previousOutput: {txHash: parent.hash(), index}})),
    outputs: [tip], outputsData: [outputData],
  });
  if (points) tx.addOutput({lock, type: profilePointsType(scope)}, tokens(fault === "points" ? points - 1n : points));
  if (ckb) tx.addOutput({lock: fault === "returned" ? other : lock, capacity: ckb}, "0x");
  if (udt) {
    const type = fault === "script" ? ccc.Script.from({...token, args: h("e")}) : token;
    tx.addOutput({lock, type}, fault === "malformed" ? "0xab" : tokens(udt));
    if (fault === "recycled") tx.addOutput({lock: other, type}, tokens(udt));
    // The entire token balance left the pool. Its occupied CKB returns as a plain pool cell.
    tx.addOutput({lock: fault === "ordinary" ? other : pool, capacity: 200n * unit}, "0x");
  }
  const cell = ccc.Cell.from({outPoint: {txHash: tx.hash(), index: 0}, cellOutput: tx.outputs[0], outputData});
  const record = {id, cell, data: TippingData.decode(outputData)};
  const getTransaction = jest.fn(async hash => {
    if (hash === parent.hash()) return {transaction: parent, status: "committed"};
    if (hash !== tx.hash()) return undefined;
    return {transaction: tx, status: fault === "uncommitted" ? "pending" : "committed", blockNumber: 20n, blockHash: h("d")};
  });
  client.getTransaction = getTransaction as unknown as ccc.Client["getTransaction"];
  client.getHeaderByNumber = jest.fn().mockResolvedValue({
    number: 20n, hash: fault === "reorg" ? h("e") : h("d"), timestamp: blockTime,
  });
  return {scope, record, tx, client, getTransaction};
}

describe("profile community tip grants", () => {
  it("proves a mixed grant once at the committed block time, retaining exact token amounts and Points", async () => {
    const udt = 2n ** 85n + 3n;
    const {scope, record, tx, client} = fixture({points: 7n, udt});
    const {grants: rows, incomplete} = await readProfileTipGrants(scope, [record, record]);
    expect(incomplete).toBe(false);
    expect(rows).toEqual([{
      transactionHash: tx.hash(), at: Number(blockTime), title: "Community translation",
      rewards: [
        {asset: expect.objectContaining({kind: "points"}), amount: 7n, precisionKnown: true},
        {asset: expect.objectContaining({kind: "udt", symbol: "QAUDT"}), amount: udt, precisionKnown: true},
      ],
    }]);
    expect(client.getTransaction).toHaveBeenCalledTimes(2);
    expect(client.getHeaderByNumber).toHaveBeenCalledTimes(1);
  });

  it.each(["udt", "ckb"])("includes pure %s payments without treating token storage or change as a reward", async kind => {
    const amount = kind === "udt" ? 9n : 125n * unit;
    const {scope, record} = fixture({[kind]: amount});
    const {grants: rows} = await readProfileTipGrants(scope, [record]);
    expect(rows[0].rewards).toEqual([expect.objectContaining({amount, asset: expect.objectContaining({kind})})]);
  });

  it("avoids RPCs for Points-only, pending, unrelated-wallet and unrelated-protocol records", async () => {
    const {scope, record, client} = fixture({points: 9n});
    const unrelated = ["pending", "recipient", "protocol"].map(fault => fixture({udt: 1n, fault}).record);
    await expect(readProfileTipGrants(scope, [record, ...unrelated])).resolves.toEqual({grants: [], incomplete: false});
    expect(client.getTransaction).not.toHaveBeenCalled();
    expect(client.getHeaderByNumber).not.toHaveBeenCalled();
  });

  it("verifies the exact Points mint on proposal detail only when requested", async () => {
    const {scope, record} = fixture({points: 9n});
    const {grants} = await readProfileTipGrants(scope, [record], undefined, {includePointsOnly: true});
    expect(grants[0].rewards).toEqual([expect.objectContaining({amount: 9n, asset: expect.objectContaining({kind: "points"})})]);
    const wrong = fixture({points: 9n, fault: "points"});
    await expect(readProfileTipGrants(wrong.scope, [wrong.record], undefined, {includePointsOnly: true}))
      .rejects.toThrow("could not be verified");
  });

  it.each(["replayed", "uncommitted", "reorg", "ordinary", "returned", "script", "recycled", "malformed", "points"])(
    "reports unavailable evidence instead of crediting a %s payment", async fault => {
      const {scope, record} = fixture({udt: 11n, ckb: 100n * unit, points: 3n, fault});
      await expect(readProfileTipGrants(scope, [record])).rejects.toThrow();
    },
  );

  it("keeps a confirmed payment when an older transaction is unavailable", async () => {
    const {scope, record, tx} = fixture({udt: 12n});
    const old = fixture({id: h("c"), ckb: 125n * unit}).record;
    const {grants: rows, incomplete} = await readProfileTipGrants(scope, [old, record]);
    expect(incomplete).toBe(true);
    expect(rows.map(row => row.transactionHash)).toEqual([tx.hash()]);
  });

  it("shares the in-flight block header with Points history while verifying its hash independently", async () => {
    const {scope, record, tx, client} = fixture({udt: 10n, points: 2n});
    const fetcher = jest.fn().mockResolvedValue({ok: true, json: async () => ({
      address: scope.address, protocolTypeHash: scope.protocolHash, pointsTypeScript: profilePointsType(scope),
      transactions: [{txHash: tx.hash(), blockNumber: "0x14", netPoints: "2"}],
    })});
    client.getHeaderByNumber = jest.fn().mockImplementation(() => new Promise(resolve => {
      setTimeout(() => resolve({number: 20n, hash: h("d"), timestamp: blockTime}), 0);
    }));
    const [points, tips] = await Promise.all([readProfileRewards(scope, undefined, fetcher), readProfileTipGrants(scope, [record])]);
    expect(points[0].occurredAt).toBe(Number(blockTime));
    expect(tips.grants[0].at).toBe(Number(blockTime));
    expect(client.getHeaderByNumber).toHaveBeenCalledTimes(1);
  });

  it("does not turn a cancelled query into an empty or partial history", async () => {
    const {scope, record, client} = fixture({udt: 7n});
    const controller = new AbortController();
    controller.abort();
    await expect(readProfileTipGrants(scope, [record], controller.signal)).rejects.toMatchObject({name: "AbortError"});
    expect(client.getTransaction).not.toHaveBeenCalled();
  });
});
