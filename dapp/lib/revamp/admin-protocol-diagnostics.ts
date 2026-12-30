type Quantity = bigint | number | string;
type ProtocolCheck = {
  flow: "verification" | "tipping";
  stage: string;
  endpoint: string;
  result: "ok" | "missing" | "conflict" | "retry" | "unavailable" | "error";
  protocolTx?: string;
  index?: Quantity;
  blockNumber?: Quantity;
  attempt?: number;
  reason?: string;
};

const storageKey = "ckboost:qa:protocol-checks:v1";
const code = (value?: string) => value && /^[a-z][a-z0-9-]{0,47}$/.test(value) ? value : undefined;
function decimal(value?: Quantity) {
  if (value == null || !/^(?:0x[a-f0-9]{1,16}|[0-9]{1,20})$/i.test(String(value))) return undefined;
  return BigInt(value).toString();
}

// Local, per-tab troubleshooting only. Never log the RPC payload, a raw
// exception, a wallet identifier or receipt. Nothing here authorizes a write.
export function logProtocolCheck(check: ProtocolCheck) {
  try {
    if (typeof window === "undefined" || window.location.origin !== "https://ckboost-revamp-qa.netlify.app") return;
    const entry = {
      at: new Date().toISOString(),
      flow: check.flow,
      stage: code(check.stage),
      endpoint: /^https:\/\/testnet\.ckb(?:app)?\.dev\/?$/.test(check.endpoint) ? check.endpoint : undefined,
      result: check.result,
      protocolTx: check.protocolTx && /^0x[0-9a-f]{64}$/.test(check.protocolTx) ? check.protocolTx : undefined,
      index: decimal(check.index),
      blockNumber: decimal(check.blockNumber),
      attempt: check.attempt,
      reason: code(check.reason),
    };
    console.info("[CKBoost protocol]", entry);
    // Keep a short history across refreshes, independent of wallet storage.
    const raw = window.sessionStorage.getItem(storageKey);
    let history: unknown;
    try { history = raw && raw.length < 32768 ? JSON.parse(raw) : []; } catch { history = []; }
    const previous = Array.isArray(history) ? history.slice(-39) : [];
    window.sessionStorage.setItem(storageKey, JSON.stringify([...previous, entry]));
  } catch {
    // Private browsing or a full storage quota must not change proof outcomes.
  }
}
