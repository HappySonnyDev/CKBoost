import { act, renderHook, waitFor } from "@testing-library/react";
import { registerPendingTransaction } from "@/lib/pending-transactions";
import { PendingTransactionProvider, usePendingTransactions } from "../pending-transaction-provider";
import { RevampTransactionLedger } from "../revamp-transaction-ledger";

const hash = (n: number) => "0x" + n.toString(16).padStart(64, "0");
const mockClient = {addressPrefix: "ckt"};
let mockPath: string;
let mockUser: string;
let mockReplaced: (() => void) | null;
const mockSigner = {
  onReplaced: (callback: () => void) => { mockReplaced = callback; return () => { mockReplaced = null; }; },
  getRecommendedAddressObj: async () => ({script: {hash: () => mockUser}}),
};
jest.mock("next/navigation", () => ({usePathname: () => mockPath}));
jest.mock("@/lib/ckb/current-deployment", () => ({
  currentDeployment: {getCurrentNetwork: () => "testnet"}, getCurrentProtocolTypeScript: () => ({}),
}));
jest.mock("@ckb-ccc/connector-react", () => ({ccc: {
  useSigner: () => mockUser ? mockSigner : null, useCcc: () => ({client: mockClient}),
  Script: {from: () => ({hash: () => "0x" + "a".repeat(64)})},
}}));

const scope = (n: number) => "testnet:0x" + "a".repeat(64) + ":" + hash(n);
const ledger = (key = scope(1)) => new RevampTransactionLedger(key, "https://rpc.invalid", 6);
const fetchMock = jest.fn();
const origFetch = global.fetch;
const rpc = (resolve: (method: string, arg: string) => unknown) => {
  fetchMock.mockImplementation(async (_url, init) => {
    const {method, params} = JSON.parse(init.body);
    const result = resolve(method, params[0]);
    return {ok: true, json: async () => ({result})};
  });
};
const committed = (txHash: string) => ({
  transaction: {hash: txHash}, tx_status: {status: "committed", block_hash: hash(999), block_number: "0xa"},
});

beforeEach(() => {
  mockPath = "/revamp/profile/identity";
  mockUser = hash(1);
  mockClient.addressPrefix = "ckt";
  localStorage.clear();
  global.fetch = fetchMock;
  fetchMock.mockReset();
  rpc(() => null);
});
afterEach(() => {
  global.fetch = origFetch;
  jest.restoreAllMocks();
});

describe("scoped transaction monitor", () => {
  it("preserves the original timestamp and confirmations on repeated reports with different casing", async () => {
    const book = ledger();
    let height = "0xc";
    rpc((method, arg) => method === "get_transaction" ? committed(arg) :
      method === "get_block_hash" ? hash(999) : height);
    book.register(hash(255), {label:"Launch campaign"});
    await book.check();
    const snapshot = book.getSnapshot();
    expect(snapshot.recentTransactions[0]).toMatchObject({status: "confirming", confirmations: 3});
    book.register(hash(255).toUpperCase(), {label:"Duplicate"});
    expect(book.getSnapshot()).toBe(snapshot);
    height = "0xf";
    await book.check();
    book.register(hash(255));
    expect(book.getSnapshot().activeCount).toBe(0);
    expect(book.getSnapshot().recentTransactions).toEqual([
      expect.objectContaining({status: "finalized", confirmations: 6, createdAt: snapshot.recentTransactions[0].createdAt}),
    ]);
  });

  it("displays ten but tracks and restores older unfinished operations without persisting form data", async () => {
    const book = ledger();
    for (let i=1;i<=11;i++) book.register(hash(i), {label: "Submit quest", description: "Never store this"});
    expect(book.getSnapshot().activeCount).toBe(11);
    expect(book.getSnapshot().recentTransactions.map(row => row.txHash)).toEqual(
      Array.from({length:10}, (_,i) => hash(11-i))
    );
    expect(JSON.stringify(localStorage)).not.toContain("Never store this");
    const reload = ledger();
    const close = reload.subscribe(jest.fn());
    expect(reload.getSnapshot().activeCount).toBe(11);
    rpc((method, arg) => method === "get_transaction" ? committed(arg) :
      method === "get_block_hash" ? hash(999) : "0x10");
    await reload.check();
    expect(reload.getSnapshot().activeCount).toBe(0);
    expect(localStorage.length).toBe(10);
    expect(fetchMock.mock.calls.filter(([,opt]) => JSON.parse(opt.body).method === "get_tip_block_number")).toHaveLength(1);
    close();
  });

  it("does not finalize on a mismatched canonical header and never sends transactions", async () => {
    const book = ledger();
    book.register(hash(25));
    rpc((method, arg) => {
      if (method === "get_transaction") return committed(arg);
      if (method === "get_block_hash") return hash(777);
      if (method === "get_tip_block_number") return "0xab";
      throw Error("Unexpected RPC");
    });
    await book.check();
    expect(book.getSnapshot().recentTransactions[0]).toMatchObject({status:"waiting",lastError:expect.any(String)});
    expect(book.getSnapshot().activeCount).toBe(1);
    fetchMock.mockRejectedValueOnce(Error("Private error"));
    await book.check();
    expect(book.getSnapshot().recentTransactions[0].lastError).not.toContain("Private error");
    rpc(() => ({transaction: null, tx_status: {status: "rejected"}}));
    await book.check();
    expect(book.getSnapshot().recentTransactions[0].status).toBe("rejected");
    expect(book.getSnapshot().activeCount).toBe(0);
    expect(fetchMock.mock.calls.map(([,init]) => JSON.parse(init.body).method)).not.toContain("send_transaction");
  });

  it("loads new receipts from another tab, ignoring a forged status, other partitions and invalid entries", () => {
    const first = ledger(), second = ledger(), other = ledger(scope(2));
    const close = second.subscribe(jest.fn()), closeOther = other.subscribe(jest.fn());
    first.register(hash(3), {label:"Pay"});
    const key = localStorage.key(0)!;
    const event = (newValue: string | null) => window.dispatchEvent(new StorageEvent("storage", {key, newValue}));
    event("not JSON");
    expect(second.getSnapshot().activeCount).toBe(0);
    event(JSON.stringify({...JSON.parse(localStorage.getItem(key)!),status:"finalized",confirmations:500}));
    expect(second.getSnapshot().recentTransactions[0]).toMatchObject({status:"waiting",confirmations:0});
    expect(other.getSnapshot().activeCount).toBe(0);
    first.remove(hash(3));
    event(null);
    expect(second.getSnapshot().activeCount).toBe(0);
    close();
    closeOther();
  });

  it("retains in-memory receipts when storage is full or unavailable", async () => {
    jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw Error("Quota exceeded"); });
    const book = ledger();
    book.register("bad hash");
    book.register(hash(22));
    expect(book.getSnapshot()).toMatchObject({storageUnavailable:true, activeCount:1});
    await book.check();
    expect(book.getSnapshot().pendingTransactions[0].checkAttempts).toBe(1);
  });

  it("hides other wallets and legacy history, and routes delayed callbacks back to the original wallet", async () => {
    localStorage.setItem("ckboost:pending-transactions", JSON.stringify([{txHash: hash(44)}]));
    const view = renderHook(usePendingTransactions, {wrapper: PendingTransactionProvider});
    await waitFor(() => expect(view.result.current.scopeKey).toBe(scope(1)));
    expect(view.result.current.activeCount).toBe(0);
    const previous = view.result.current.register;
    await act(async () => { previous(hash(5)); });
    expect(view.result.current.recentTransactions).toHaveLength(1);
    mockUser = hash(2);
    await act(async () => { mockReplaced!(); });
    expect(view.result.current.scopeKey).toBe(scope(2));
    expect(view.result.current.activeCount).toBe(0);
    await act(async () => {
      previous(hash(6));
      registerPendingTransaction(hash(7), {context:"revamp-creation",actorLockHash:hash(1)});
      registerPendingTransaction(hash(8), {context:"legacy"});
    });
    expect(view.result.current.activeCount).toBe(0);
    mockUser = hash(1);
    await act(async () => { mockReplaced!(); });
    expect(view.result.current.recentTransactions.map(t => t.txHash)).toEqual([hash(7),hash(6),hash(5)]);
    mockUser = "";
    view.rerender();
    expect(view.result.current.scopeKey).toBeNull();
    expect(view.result.current.recentTransactions).toEqual([]);
  });

  it("requires a matching wallet network and keeps the original legacy provider for old routes", async () => {
    mockClient.addressPrefix = "ckb";
    const view = renderHook(usePendingTransactions, {wrapper: PendingTransactionProvider});
    await act(async () => {});
    expect(view.result.current.scopeKey).toBeNull();
    mockPath = "/identity";
    view.rerender();
    await act(async () => {
      registerPendingTransaction(hash(11), {context:"legacy"});
      registerPendingTransaction(hash(12), {context:"revamp-creation",actorLockHash:hash(2)});
    });
    expect(view.result.current.pendingTransactions.map(tx => tx.txHash)).toEqual([hash(11)]);
    expect(localStorage.getItem("ckboost:pending-transactions")).toContain(hash(11));
  });
});
