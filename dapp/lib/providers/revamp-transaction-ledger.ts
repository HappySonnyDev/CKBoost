import type { PendingTransactionMetadata } from "@/lib/pending-transactions";
import type { PendingTransactionRecord } from "./pending-transaction-provider";

const HASH = /^0x[\da-f]{64}$/i;
const LIMIT = 10;
const UNAVAILABLE = "Could not check the transaction. Check again before submitting another transaction.";
export const validTransactionHash = (value: unknown): value is string =>
  typeof value === "string" && HASH.test(value);

type Record = PendingTransactionRecord;
const active = (tx: Record) => tx.status !== "finalized" && tx.status !== "rejected";

function metadata(value?: PendingTransactionMetadata) {
  // Never persist arbitrary objects, form input, signed bodies or RPC errors.
  const text = (s?: string) => typeof s === "string" ? s.trim().slice(0, 100) : undefined;
  return { label: text(value?.label), context: text(value?.context) };
}

function quantity(value: unknown): number {
  if (typeof value !== "string" || !/^0x[0-9a-f]+$/i.test(value) || !Number.isSafeInteger(Number(value))) {
    throw Error("Invalid CKB quantity");
  }
  return Number(value);
}

// Read-only RPC. A hash can be known before a node accepts the transaction.
// Lack of evidence or an RPC failure must never trigger another broadcast.
function makeBatch(url: string, target: number) {
  async function rpc(method: string, params: string[]) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    try {
      const response = await fetch(url, {
        method: "POST", cache: "no-store", redirect: "error", signal: controller.signal,
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({id: 1, jsonrpc: "2.0", method, params}),
      });
      if (!response.ok) throw Error("CKB RPC unavailable");
      const data = await response.json();
      if (data.error || data.result === undefined) throw Error("CKB RPC read failed");
      return data.result;
    } finally { clearTimeout(timeout); }
  }
  let tip: Promise<number> | undefined;
  return async (tx: Record, now: number): Promise<Record> => {
    const next = {...tx, lastCheckedAt: now, checkAttempts: tx.checkAttempts + 1, lastError: null};
    try {
      const result = await rpc("get_transaction", [tx.txHash]);
      const state = result?.tx_status;
      if (result === null || state?.status === "unknown") {
        return {...next, status: "waiting", confirmations: 0, blockNumber: undefined};
      }
      if (state?.status === "rejected") {
        return {...next, status: "rejected", confirmations: 0, blockNumber: undefined,
          lastError: "Transaction rejected by the CKB node."};
      }
      if (result?.transaction?.hash?.toLowerCase() !== tx.txHash) throw Error("Unexpected transaction");
      next.rpcSeenAt ??= now;
      if (state.status === "pending" || state.status === "proposed") {
        return {...next, status: "rpc_seen", confirmations: 0, blockNumber: undefined};
      }
      if (state.status !== "committed" || !validTransactionHash(state.block_hash)) throw Error("Missing commitment");
      let height = state.block_number;
      if (height == null) {
        const header = await rpc("get_header", [state.block_hash]);
        if (header?.hash !== state.block_hash) throw Error("Missing block");
        height = header.number;
      }
      const blockNumber = quantity(height);
      const [canonical, tipNumber] = await Promise.all([
        rpc("get_block_hash", [height]),
        tip ??= rpc("get_tip_block_number", []).then(quantity),
      ]);
      if (canonical !== state.block_hash || tipNumber < blockNumber) throw Error("Block not verified");
      const confirmations = tipNumber - blockNumber + 1;
      return confirmations >= target
        ? {...next, confirmations, blockNumber, status: "finalized", finalizedAt: now}
        : {...next, confirmations, blockNumber, status: "confirming"};
    } catch {
      return {...next, lastError: UNAVAILABLE};
    }
  };
}

export const emptyLedger = {
  pendingTransactions: [] as Record[], recentTransactions: [] as Record[], activeCount: 0,
  storageUnavailable: false,
};

/** Local monitor history, scoped to one network, protocol and CKB lock.
 * Each hash has its own key, so another tab polling a stale snapshot cannot
 * overwrite a new receipt. Only the identity and title are authoritative as
 * local display data. Recheck the chain rather than trusting a stored status.
 */
export class RevampTransactionLedger {
  private snapshot = emptyLedger;
  private listeners = new Set<() => void>();
  private records = new Map<string, Record>();
  private storageUnavailable = false;
  private checking = false;
  private prefix: string;

  constructor(readonly scopeKey: string, private rpcUrl: string, private target: number) {
    this.prefix = "ckboost:revamp:transactions:v1:" + scopeKey + ":";
  }

  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    if (this.listeners.size === 1) {
      window.addEventListener("storage", this.onStorage);
      try {
        const storage = window.localStorage;
        for (let i = 0; i < storage.length; i++) {
          const key = storage.key(i);
          if (key?.startsWith(this.prefix)) this.restore(key, storage.getItem(key));
        }
      } catch { this.storageUnavailable = true; }
      this.publish();
    }
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) window.removeEventListener("storage", this.onStorage);
    };
  };

  private restore(key: string, raw: string | null) {
    const hash = key.slice(this.prefix.length);
    if (!raw || raw.length > 2048 || !validTransactionHash(hash) || hash !== hash.toLowerCase()) return;
    try {
      const item = JSON.parse(raw);
      if (!Number.isSafeInteger(item?.createdAt) || item.createdAt <= 0 || item.createdAt > Date.now() + 60_000) return;
      this.add(hash, metadata(item.metadata), item.createdAt);
    } catch { /* A damaged entry must not hide valid receipts. */ }
  }

  private onStorage = (event: StorageEvent) => {
    if (!event.key?.startsWith(this.prefix)) return;
    if (event.newValue === null) this.records.delete(event.key.slice(this.prefix.length));
    else this.restore(event.key, event.newValue);
    this.publish();
  };

  private add(hash: string, meta: PendingTransactionMetadata, createdAt: number) {
    const current = this.records.get(hash);
    if (current) {
      // The submission boundary and the UI may both report the same hash.
      if (current.metadata?.label || !meta.label) return false;
      this.records.set(hash, {...current, metadata: meta});
    } else {
      this.records.set(hash, {txHash: hash, createdAt, metadata: meta, checkAttempts: 0,
        status: "waiting", confirmations: 0, lastError: null});
    }
    return true;
  }

  register = (txHash: string, value?: PendingTransactionMetadata) => {
    if (!validTransactionHash(txHash)) return;
    const hash = txHash.toLowerCase();
    const key = this.prefix + hash;
    if (!this.records.has(hash)) {
      try { this.restore(key, window.localStorage.getItem(key)); }
      catch { this.storageUnavailable = true; }
    }
    if (this.add(hash, metadata(value), Date.now())) {
      const record = this.records.get(hash)!;
      try {
        window.localStorage.setItem(key, JSON.stringify({createdAt: record.createdAt, metadata: record.metadata}));
      } catch { this.storageUnavailable = true; }
    } else if (this.snapshot.pendingTransactions.includes(this.records.get(hash)!)) return;
    this.publish();
  };

  remove = (txHash: string) => {
    if (!validTransactionHash(txHash)) return;
    const hash = txHash.toLowerCase();
    this.records.delete(hash);
    try { window.localStorage.removeItem(this.prefix + hash); }
    catch { this.storageUnavailable = true; }
    this.publish();
  };

  private publish() {
    const all = Array.from(this.records.values()).reverse().sort((a, b) => b.createdAt - a.createdAt);
    // Keep tracking every unfinished transaction, even if it is the 11th.
    // Send the final update to subscribers before retiring a stale receipt.
    for (const tx of all.slice(LIMIT)) {
      if (active(tx)) continue;
      this.records.delete(tx.txHash);
      try { window.localStorage.removeItem(this.prefix + tx.txHash); }
      catch { this.storageUnavailable = true; }
    }
    this.snapshot = {pendingTransactions: all, recentTransactions: all.slice(0, LIMIT),
      activeCount: all.filter(active).length, storageUnavailable: this.storageUnavailable};
    this.listeners.forEach(listener => listener());
  }

  check = async (interval = 0) => {
    if (this.checking) return;
    const now = Date.now();
    const queue = [...this.records.values()].filter(tx => active(tx) &&
      (!tx.lastCheckedAt || now - tx.lastCheckedAt >= interval));
    if (!queue.length) return;
    this.checking = true;
    try {
      const read = makeBatch(this.rpcUrl, this.target);
      await Promise.all(Array.from({length: Math.min(4, queue.length)}, async () => {
        while (queue.length) {
          const tx = queue.shift()!;
          const result = await read(tx, now);
          const current = this.records.get(tx.txHash);
          if (current && current.createdAt === tx.createdAt) {
            this.records.set(tx.txHash, {...result, metadata: current.metadata});
          }
        }
      }));
      this.publish();
    } finally { this.checking = false; }
  };
}
