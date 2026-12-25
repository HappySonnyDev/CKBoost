import type { ccc } from "@ckb-ccc/connector-react";
import { REVIEWER_QA_PROTOCOL } from "./reviewer-access";
import { reviewerPermissionsEnabled } from "./reviewer-access-code";

// Only the isolated, pinned QA runtime can read or create these receipts.
// A receipt is a lookup hint, never permission to approve or proof of success.
export function reviewReceiptKey(client: ccc.Client, protocol: string | undefined, campaign: string, actor: string) {
  if (client.addressPrefix !== "ckt" || protocol !== REVIEWER_QA_PROTOCOL || !reviewerPermissionsEnabled()) return;
  return `ckboost:qa:submission-approval:v1:${protocol}:${campaign}:${actor.toLowerCase()}`;
}

export type ReviewReceipt = {
  key: string;
  txHash: ccc.Hex;
  // CKB transaction IDs exclude witnesses. Older receipts have no digest.
  signedHash?: ccc.Hex;
  input: {txHash: ccc.Hex; index: string};
  questId: number;
  userTypeIds: string[];
};

const isHash = (value: unknown) => typeof value === "string" && /^0x[\da-f]{64}$/i.test(value);
const unavailable = "Could not verify the saved approval. Check this browser’s storage and refresh before approving.";

function valid(value: ReviewReceipt, key: string) {
  return value?.key === key && isHash(value.txHash) && isHash(value.input?.txHash) &&
    (value.signedHash === undefined || isHash(value.signedHash)) &&
    typeof value.input.index === "string" && /^\d{1,10}$/.test(value.input.index) && Number(value.input.index) <= 0xffffffff &&
    Number.isSafeInteger(value.questId) && value.questId >= 0 &&
    Array.isArray(value.userTypeIds) && value.userTypeIds.length > 0 && value.userTypeIds.every(isHash);
}

export function readReviewReceipt(key: string) {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return null;
    const value: ReviewReceipt = JSON.parse(raw);
    if (valid(value, key)) return value;
  } catch { /* Treat unavailable storage like an unreadable receipt. */ }
  throw Error(unavailable);
}

// Save the public hash and identifiers only, immediately before the RPC.
// Never persist witnesses or a transaction that could be replayed.
export function saveReviewReceipt(receipt: ReviewReceipt) {
  if (!valid(receipt, receipt.key)) throw Error(unavailable);
  if (readReviewReceipt(receipt.key)) throw Error("Another approval is awaiting confirmation. Refresh before approving again.");
  const raw = JSON.stringify(receipt);
  try {
    localStorage.setItem(receipt.key, raw);
    if (localStorage.getItem(receipt.key) === raw) return;
  } catch { /* Refuse to send without a recoverable receipt. */ }
  throw Error("Could not save the approval receipt. Nothing was broadcast. Check browser storage before trying again.");
}

export function clearReviewReceipt(receipt: ReviewReceipt) {
  try {
    const saved = readReviewReceipt(receipt.key);
    if (saved && saved.txHash === receipt.txHash && saved.signedHash === receipt.signedHash) {
      localStorage.removeItem(receipt.key);
    }
  } catch { /* The next approval still has to read and reconcile the receipt. */ }
}

// Prevent simultaneous wallet prompts before either tab has a hash to save.
// The receipt remains the durable guard after the first RPC attempt.
const signing = new Set<string>();
export async function withReviewApprovalLock(key: string, send: () => Promise<string>) {
  const busy = "An approval is already in progress. Check the other review window before continuing.";
  if (signing.has(key)) throw Error(busy);
  signing.add(key);
  try {
    if (!navigator.locks) return await send();
    return await navigator.locks.request(key, {ifAvailable:true}, lock => {
      if (!lock) throw Error(busy);
      return send();
    });
  } finally {
    signing.delete(key);
  }
}
