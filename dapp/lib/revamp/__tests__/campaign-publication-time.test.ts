import { ccc } from "@ckb-ccc/connector-react";
import { readCampaignPublicationTime } from "../campaign-publication-time";
import { claimWorkflowAwards, concludeRewardWorkflow, encodeRewardWorkflow, type WorkflowState } from "../reward-workflow-codec";

jest.mock("@ckb-ccc/connector-react", () => ({ ccc: jest.requireActual("@ckb-ccc/core") }));
const hash = (n: number) => ccc.hexFrom(ccc.numToBytes(n, 32));
const script = ccc.Script.from({ codeHash: hash(1), hashType: "data2", args: hash(5) });
const token = ccc.Script.from({ codeHash: hash(2), hashType: "type", args: hash(3) });
const wallet = ccc.Script.from({ codeHash: hash(4), hashType: "type", args: hash(6) });
const timestamp = 1797747420000;

function history(issue = "") {
  const chain: ccc.Transaction[] = [];
  let state: WorkflowState = {
    owner: wallet.hash(), revision: 1n, concluded: false, reviewers: [], awards: [],
    assets: ["0x", ccc.hexFrom(token.toBytes())], quotas: [{ quest: 1, balances: [10n, 1n] }],
  };
  function append() {
    const previous = chain.at(-1);
    // The escrow shares the lock. The pool is deliberately the second input.
    const inputs = previous ? [1, 0].map(index => ({ previousOutput: { txHash: previous.hash(), index } })) : [];
    if (previous && issue === "duplicate") inputs.push({ previousOutput: {txHash: previous.hash(),index: 0} });
    if (previous && issue === "missing") inputs.push({ previousOutput: {txHash: hash(19),index: 0} });
    chain.push(ccc.Transaction.from({
      inputs, outputs: [{ lock: script, type: script }, { lock: script, type: token }],
      outputsData: [encodeRewardWorkflow(state), ccc.hexFrom(ccc.numToBytes(state.quotas[0].balances[1], 16))],
    }));
  }
  append();
  state = concludeRewardWorkflow(state, issue === "empty" ? [] : [{
    quest: 1, rank: 1, user: hash(7), lock: ccc.hexFrom(wallet.toBytes()), amounts: [10n, 1n], mainnetCkb: 0n,
  }]);
  if (issue === "revision") state.revision++;
  if (issue === "changed budget") state.quotas[0].balances[0]++;
  append();
  if (issue !== "empty") {
    state = claimWorkflowAwards(state, wallet.hash());
    append();
  }
  if (issue === "depth") for (let i = 0; i < 10; i++) { state.revision++; append(); }
  const tx = chain.at(-1)!;
  const pool = ccc.Cell.from({ outPoint: { txHash: tx.hash(), index: 0 }, cellOutput: tx.outputs[0], outputData: tx.outputsData[0] });
  const lookup = jest.fn(async (id: ccc.Hex) => {
    const n = chain.findIndex(t => t.hash() === id);
    if (n < 0) return undefined;
    return { status: "committed", transaction: chain[n], blockNumber: BigInt(n + 50), blockHash: hash(n + 50) };
  });
  const header = jest.fn(async (n: bigint) => ({
    number: n, hash: issue === "fork" && n === 51n ? hash(99) : hash(Number(n)),
    timestamp: issue === "invalid" && n === 51n ? 0n : BigInt(timestamp) + (n - 51n) * 10000n,
  }));
  const client = {
    addressPrefix: "ckt", getTransactionNoCache: lookup, getHeaderByNumberNoCache: header,
    getTipHeader: async () => ({number: issue === "shallow" ? 56n : 90n}),
  } as unknown as ccc.Client;
  return { lookup, header, read: (current = () => true) => readCampaignPublicationTime(client, pool, current) };
}

it("traces through a later claim to the publication block and deduplicates escrow parents", async () => {
  const f = history();
  expect(await f.read()).toBe(timestamp);
  expect(f.header.mock.calls).toEqual([[52n], [51n]]);
  expect(f.lookup).toHaveBeenCalledTimes(3);
});
it("dates a publication without winners", async () => {
  expect(await history("empty").read()).toBe(timestamp);
});
it.each(["duplicate", "missing", "fork", "invalid", "revision", "changed budget", "shallow", "depth"])(
  "omits an uncertain date for %s history", async issue => {
    const f = history(issue);
    expect(await f.read()).toBeUndefined();
    expect(f.header.mock.calls.length).toBeLessThanOrEqual(8);
  });
it("stops history reads if the snapshot is obsolete", async () => {
  const f = history();
  expect(await f.read(() => false)).toBeUndefined();
  expect(f.lookup).not.toHaveBeenCalled();
});
it("times out without starting further reads after a hung RPC resumes", async () => {
  jest.useFakeTimers();
  try {
    const f = history();
    let resume!: () => void;
    const wait = new Promise<void>(resolve => { resume = resolve; });
    const usual = f.lookup.getMockImplementation()!;
    f.lookup.mockImplementationOnce(async id => { await wait; return usual(id); });
    const result = f.read();
    jest.advanceTimersByTime(5000);
    expect(await result).toBeUndefined();
    resume();
    await jest.advanceTimersByTimeAsync(1);
    expect(f.header).not.toHaveBeenCalled();
  } finally { jest.useRealTimers(); }
});
