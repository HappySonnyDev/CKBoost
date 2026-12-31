/** Presentation signals only. A timeout, changed permission or a generic
 * "rejected" message is not evidence that the user declined a wallet request. */
export function walletRequestCanceled(error: unknown) {
  const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
  return code === 4001 || code === "4001" ||
    (error instanceof Error && /^(?:Wallet request cancell?ed|User rejected the request)\.?$/i.test(error.message));
}

export class FundingBalanceError extends Error {
  constructor(readonly reason: "balance" | "fee", message: string) {
    super(message);
  }
}

type Viewer = {campaignTypeId:string; actorLockHash:string};
type Selection = Viewer & {questId:number; userTypeIds:string[]};
type Deposit = Viewer & {transactionHash:string};
const reviewWindowMs = 10 * 60_000;

// Only an explicit shortfall → newly reviewed deposit → confirmed return can
// change the wording on the next cancellation. No persisted flag, URL value
// or old receipt is trusted. This state never authorizes a transaction.
const handoffs = new WeakMap<object, Selection & {
  expires:number; reviewedHash?:string; returned?:boolean; focusedKey?:string | null; restored?:boolean;
}>();

export function startReviewFunding(signer:object, selection:Selection, focusedKey?:string | null) {
  handoffs.set(signer, {...selection, userTypeIds:[...selection.userTypeIds], focusedKey, expires:Date.now() + reviewWindowMs});
}

/** A hint for recalculating the quote. Never return mutable handoff state. */
export function currentReviewFunding(signer:object, campaignTypeId:string, actorLockHash:string):Selection | undefined {
  const entry = handoffs.get(signer);
  if (!entry || entry.returned || entry.expires <= Date.now() ||
      entry.campaignTypeId !== campaignTypeId || entry.actorLockHash !== actorLockHash) return;
  return {campaignTypeId, actorLockHash, questId:entry.questId, userTypeIds:[...entry.userTypeIds]};
}

// Restore focus once, including when a deposit was canceled or never signed.
// Only reference rows from the new review queue. Never replay an approval.
export function takeReviewFundingSelection(signer:object, viewer:Viewer,
  pendingForQuest:(questId:number) => readonly {userTypeId:string; key:string}[]) {
  const entry = handoffs.get(signer);
  if (!entry || entry.restored) return;
  handoffs.delete(signer);
  if (entry.expires <= Date.now() || viewer.actorLockHash !== entry.actorLockHash ||
      viewer.campaignTypeId !== entry.campaignTypeId) return;
  const pending = pendingForQuest(entry.questId);
  const ids = new Set(entry.userTypeIds);
  const matching = pending.filter(row => ids.has(row.userTypeId));
  // A batch button approves all pending rows for its quest. Do not recover a
  // changed batch or silently pick someone else after a withdrawal/approval.
  if (!ids.size || ids.size !== entry.userTypeIds.length || matching.length !== ids.size ||
      new Set(matching.map(row => row.userTypeId)).size !== ids.size ||
      (ids.size > 1 && matching.length !== pending.length)) return;
  const focus = matching.find(row => row.key === entry.focusedKey) ?? matching[0];
  // Preserve the one matching cancellation notice only for a confirmed deposit.
  if (entry.returned) handoffs.set(signer, {...entry, restored:true});
  return {questId:entry.questId, key:focus.key, count:ids.size, confirmed:entry.returned === true};
}

function matchingDeposit(signer:object, deposit:Deposit) {
  const entry = handoffs.get(signer);
  if (entry && entry.campaignTypeId === deposit.campaignTypeId &&
      entry.actorLockHash === deposit.actorLockHash && !entry.returned) return entry;
  handoffs.delete(signer);
}

export function markReviewedDeposit(signer:object, deposit:Deposit) {
  const entry = matchingDeposit(signer, deposit);
  if (!entry || entry.expires <= Date.now()) {
    handoffs.delete(signer);
    return;
  }
  entry.reviewedHash = deposit.transactionHash;
}

// Start the return window at verified archival. A slow wallet or block inclusion
// can outlast the quote. Setting returned also permanently disables that quote.
export function returnAfterConfirmedDeposit(signer:object, deposit:Deposit) {
  const entry = matchingDeposit(signer, deposit);
  if (entry?.reviewedHash && entry.reviewedHash === deposit.transactionHash) {
    entry.returned = true;
    entry.expires = Date.now() + reviewWindowMs;
  }
}

export function takeReviewFundingReturn(signer:object, selection:Selection) {
  const entry = handoffs.get(signer);
  handoffs.delete(signer);
  if (!entry?.returned || entry.expires <= Date.now() || entry.campaignTypeId !== selection.campaignTypeId ||
      entry.actorLockHash !== selection.actorLockHash || entry.questId !== selection.questId) return false;
  const ids = new Set(entry.userTypeIds);
  return ids.size === selection.userTypeIds.length && new Set(selection.userTypeIds).size === ids.size &&
    selection.userTypeIds.every(id => ids.has(id));
}
