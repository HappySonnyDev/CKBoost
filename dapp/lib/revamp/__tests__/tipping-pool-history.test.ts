import {ccc} from "@ckb-ccc/connector-react";
import {ProtocolData} from "ssri-ckboost/types";
import {tipPoolLock} from "../admin-tipping-model";
import {createTipPoolCheckpoint,readTipPoolHistory} from "../tipping-pool-history";
import {REWARD_QA_PROTOCOL} from "../reward-qa-scope";
import {adminUsersFixture, userHash as hash} from "./admin-users-fixtures";

jest.mock("@ckb-ccc/connector-react", () => ({ccc: jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({getIsolatedRuntime: () => null}));
jest.mock("@/lib/services/udt-registry", () => ({
  udtRegistry: {getTokenByScriptHash: () => ({network: "testnet", symbol: "QAUDT", decimals: 0})},
}));

const tip = {number: 200n, timestamp: 1_798_000_100_000n, hash: hash("a")};
const anchor = {number: 195n, timestamp: tip.timestamp - 50_000n, hash: hash("b")};
const deposit = {number: 181n, timestamp: tip.timestamp - 190_000n, hash: hash("c")};
const ckb = 180n * 100_000_000n;
const amount = 2n ** 84n + 3n;
const encodeAmount = (value: bigint) => ccc.hexFrom(ccc.numLeToBytes(value, 16));

function fixture(qa=false) {
  const {client, scope, lock: wallet} = adminUsersFixture();
  if(qa){
    scope.protocolHash=REWARD_QA_PROTOCOL;
    jest.spyOn(scope.protocolCell.cellOutput.type!,"hash").mockReturnValue(REWARD_QA_PROTOCOL);
  }
  const lock = tipPoolLock(scope);
  const token = ccc.Script.from({codeHash: hash("7"), hashType: "type", args: hash("6")});
  scope.protocol.protocol_config.script_code_hashes.accepted_udt_type_scripts.push(token);
  scope.protocolCell.outputData = ccc.hexFrom(ProtocolData.encode(scope.protocol));
  const source = ccc.Transaction.from({
    outputs: [{lock: wallet, capacity: ckb * 2n}, {lock: wallet, type: token, capacity: ckb * 2n}],
    outputsData: ["0x", encodeAmount(amount)],
  });
  const tx = ccc.Transaction.from({
    inputs: source.outputs.map((_, index) => ({previousOutput: {txHash: source.hash(), index}})),
    outputs: [{lock, capacity: ckb}, {lock, type: token, capacity: ckb * 2n}, {lock: wallet, capacity: ckb - 1000n}],
    outputsData: ["0x", encodeAmount(amount), "0x"],
  });
  const cells = tx.outputs.slice(0, 2).map((cellOutput, index) => ccc.Cell.from({
    outPoint: {txHash: tx.hash(), index}, cellOutput, outputData: tx.outputsData[index],
  }));
  const committed = {transaction: tx, status: "committed", blockNumber: deposit.number, blockHash: deposit.hash};
  const page = {transactions: [{txHash: tx.hash(), blockNumber: deposit.number, txIndex: 1n}], lastCursor: "done"};
  const rpc = {
    getTipHeader: jest.fn().mockResolvedValue(tip),
    // A competing block at the moving tip must not invalidate a stable history.
    getHeaderByNumberNoCache: jest.fn().mockImplementation(async (height: bigint) => {
      if (height === tip.number) return {...tip, hash: hash("d")};
      if (height === anchor.number) return anchor;
      if (height === deposit.number) return deposit;
      return undefined;
    }),
    findTransactionsPaged: jest.fn().mockResolvedValue(page),
    getTransactionNoCache: jest.fn().mockResolvedValue(committed),
    getTransaction: jest.fn().mockResolvedValue({transaction: source, status: "committed"}),
    findCellsPaged: jest.fn().mockResolvedValue({cells, lastCursor: "done"}),
  };
  Object.assign(client, rpc);
  return {scope, rpc, lock, token, cells, committed, page};
}

describe("public tip pool history", () => {
  it("reuses confirmed changes, checks live funds, and falls back on a reorg or amended index", async () => {
    const {scope,rpc,page,token,cells}=fixture(true);
    const record=rpc.getTransactionNoCache;
    const checkpoint=await createTipPoolCheckpoint(scope);
    expect(checkpoint.series).toEqual([{at:Number(deposit.timestamp),balances:{ckb:String(ckb),[token.hash()]:String(amount)}}]);
    record.mockClear();
    const chart=await readTipPoolHistory(scope,undefined,checkpoint);
    expect(chart).toHaveLength(2);
    expect(chart[1].balances[token.hash()]).toBe(amount);
    expect(record).not.toHaveBeenCalled();
    await readTipPoolHistory(scope,undefined,{...checkpoint,block:hash("f")});
    expect(record).toHaveBeenCalledTimes(1);
    page.transactions[0].txIndex=2n;
    await readTipPoolHistory(scope,undefined,checkpoint);
    expect(record).toHaveBeenCalledTimes(2);
    page.transactions[0].txIndex=1n;
    cells[0].cellOutput.capacity++;
    await expect(readTipPoolHistory(scope,undefined,checkpoint)).rejects.toThrow(/balances differ/i);
  });
  it("uses the same six-confirmation header before and after the read despite a transient tip disagreement", async () => {
    const {scope, rpc, lock, token} = fixture();
    const balances = {ckb, [token.hash()]: amount};
    await expect(readTipPoolHistory(scope)).resolves.toEqual([
      {at: Number(deposit.timestamp), balances},
      {at: Number(anchor.timestamp), balances},
    ]);
    expect(rpc.findTransactionsPaged).toHaveBeenCalledWith(expect.objectContaining({
      script: lock, scriptType: "lock", scriptSearchMode: "exact", groupByTransaction: true,
      filter: expect.objectContaining({blockRange: [0, anchor.number + 1n]}),
    }), "asc", 100, undefined);
    const headers = rpc.getHeaderByNumberNoCache.mock;
    expect(headers.calls).toEqual([[anchor.number], [deposit.number], [anchor.number]]);
    expect(headers.invocationCallOrder[0]).toBeLessThan(rpc.findTransactionsPaged.mock.invocationCallOrder[0]);
    expect(headers.invocationCallOrder[2]).toBeGreaterThan(rpc.findCellsPaged.mock.invocationCallOrder[0]);
  });

  it("waits for six blocks before asking for an anchor", async () => {
    const {scope, rpc} = fixture();
    rpc.getTipHeader.mockResolvedValue({...tip, number: 4n});
    await expect(readTipPoolHistory(scope)).rejects.toThrow(/six confirmations/i);
    expect(rpc.getHeaderByNumberNoCache).not.toHaveBeenCalled();
    expect(rpc.findTransactionsPaged).not.toHaveBeenCalled();
  });

  it("accepts a deposit with exactly six confirmations without duplicating its timestamp", async () => {
    const {scope, rpc, page, committed, token} = fixture();
    page.transactions[0].blockNumber = anchor.number;
    rpc.getTransactionNoCache.mockResolvedValue({...committed, blockNumber: anchor.number, blockHash: anchor.hash});
    await expect(readTipPoolHistory(scope)).resolves.toEqual([
      {at: Number(anchor.timestamp), balances: {ckb, [token.hash()]: amount}},
    ]);
  });

  it("rejects an indexer result above the confirmed range before fetching it", async () => {
    const {scope, rpc, page} = fixture();
    page.transactions[0].blockNumber = anchor.number + 1n;
    await expect(readTipPoolHistory(scope)).rejects.toThrow(/range/i);
    expect(rpc.getTransactionNoCache).not.toHaveBeenCalled();
    expect(rpc.findCellsPaged).not.toHaveBeenCalled();
  });

  it("does not query the index when the initial anchor is missing", async () => {
    const {scope, rpc} = fixture();
    rpc.getHeaderByNumberNoCache.mockResolvedValueOnce(undefined);
    await expect(readTipPoolHistory(scope)).rejects.toThrow(/anchor/i);
    expect(rpc.findTransactionsPaged).not.toHaveBeenCalled();
    expect(rpc.findCellsPaged).not.toHaveBeenCalled();
  });

  it.each([undefined, {...anchor, hash: hash("e")}])("rejects a missing or replaced closing anchor (%p)", async closing => {
    const {scope, rpc} = fixture();
    rpc.getHeaderByNumberNoCache.mockResolvedValueOnce(anchor).mockResolvedValueOnce(deposit).mockResolvedValueOnce(closing);
    await expect(readTipPoolHistory(scope)).rejects.toThrow(/reorganized/i);
    expect(rpc.getHeaderByNumberNoCache).toHaveBeenLastCalledWith(anchor.number);
  });

  it("rejects an indexed deposit whose committed block no longer matches the canonical header", async () => {
    const {scope, rpc, committed} = fixture();
    rpc.getTransactionNoCache.mockResolvedValue({...committed, blockHash: hash("f")});
    await expect(readTipPoolHistory(scope)).rejects.toThrow(/canonical/i);
    expect(rpc.findCellsPaged).not.toHaveBeenCalled();
  });

  it.each(["CKB", "UDT"])("rejects a one-base-unit %s difference between history and live balances", async asset => {
    const {scope, rpc, cells} = fixture();
    const live = cells.map(cell => ccc.Cell.from({...cell, cellOutput: {...cell.cellOutput}}));
    if (asset === "CKB") live[0].cellOutput.capacity++;
    else live[1].outputData = encodeAmount(amount + 1n);
    rpc.findCellsPaged.mockResolvedValue({cells: live, lastCursor: "done"});
    await expect(readTipPoolHistory(scope)).rejects.toThrow(/balances differ/i);
  });

  it("does not fabricate a zero balance point for a genuinely empty history", async () => {
    const {scope, rpc} = fixture();
    rpc.findTransactionsPaged.mockResolvedValue({transactions: [], lastCursor: "done"});
    rpc.findCellsPaged.mockResolvedValue({cells: [], lastCursor: "done"});
    await expect(readTipPoolHistory(scope)).resolves.toEqual([]);
    expect(rpc.getTransactionNoCache).not.toHaveBeenCalled();
    expect(rpc.getHeaderByNumberNoCache.mock.calls).toEqual([[anchor.number], [anchor.number]]);
  });

  it("fails closed if the index has not caught up with a funded pool", async () => {
    const {scope, rpc} = fixture();
    rpc.findTransactionsPaged.mockResolvedValue({transactions: [], lastCursor: "done"});
    await expect(readTipPoolHistory(scope)).rejects.toThrow(/balances differ/i);
  });

  it("skips all RPCs when already cancelled", async () => {
    const {scope, rpc} = fixture();
    const controller = new AbortController();
    controller.abort();
    await expect(readTipPoolHistory(scope, controller.signal)).rejects.toMatchObject({name: "AbortError"});
    for (const read of Object.values(rpc)) expect(read).not.toHaveBeenCalled();
  });

  it("does not request the deposit header or inputs after cancellation during the transaction read", async () => {
    const {scope, rpc, committed} = fixture();
    const controller = new AbortController();
    rpc.getTransactionNoCache.mockImplementation(async () => {
      controller.abort();
      return committed;
    });
    await expect(readTipPoolHistory(scope, controller.signal)).rejects.toMatchObject({name: "AbortError"});
    expect(rpc.getHeaderByNumberNoCache.mock.calls).toEqual([[anchor.number]]);
    expect(rpc.getTransaction).not.toHaveBeenCalled();
    expect(rpc.findCellsPaged).not.toHaveBeenCalled();
  });

  it("stops after a cancelled index read without retrieving transactions or balances", async () => {
    const {scope, rpc, page} = fixture();
    const controller = new AbortController();
    rpc.findTransactionsPaged.mockImplementation(async () => {
      controller.abort();
      return page;
    });
    await expect(readTipPoolHistory(scope, controller.signal)).rejects.toMatchObject({name: "AbortError"});
    expect(rpc.getTransactionNoCache).not.toHaveBeenCalled();
    expect(rpc.findCellsPaged).not.toHaveBeenCalled();
    expect(rpc.getHeaderByNumberNoCache.mock.calls).toEqual([[anchor.number]]);
  });
});
