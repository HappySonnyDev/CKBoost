import type {QaOnboardingPlan as Plan} from "./qa-onboarding-transactions";
import {QA_ACHIEVEMENTS_OWNER, QA_ACHIEVEMENTS_PROTOCOL} from "./qa-achievements-pins";
import {isProfileAvatar} from "@/lib/profile/avatar";

const prefix = "ckboost:qa-onboarding:v1:" + QA_ACHIEVEMENTS_PROTOCOL + ":";
const invalid = "The saved profile receipt is unreadable. Keep it for review before signing again.";
const changed = "Another tab updated this profile. Reopen the profile to check the saved transaction.";
const key = (lock: string) => prefix + lock;
const validHash = (value: string) => /^0x[0-9a-f]{64}$/.test(value);

export function savedOnboarding(actor: string, storage: Storage): Plan | undefined {
  function read(lock: string) {
    const raw = storage.getItem(key(lock));
    if (raw === null) return;
    let value: Plan;
    try {value = JSON.parse(raw);} catch {throw new Error(invalid);}
    if (!value || !validHash(lock) || lock !== value.lockHash || !validHash(value.transactionHash) ||
        typeof value.transactionHex !== "string" || !/^0x[0-9a-f]+$/.test(value.transactionHex) ||
        !["owner-signed","signed","broadcast-attempted"].includes(value.phase) ||
        !isProfileAvatar(value.avatar) || typeof value.name !== "string" ||
        typeof value.address !== "string" || ![value.storageShannons,value.feeShannons,value.adminRefundShannons]
          .every(amount => typeof amount === "string" && /^\d{1,20}$/.test(amount))) throw new Error(invalid);
    return value;
  }
  // Only the local, manual co-signing workflow hands receipts to Account 1.
  // The hosted signing service never needs to scan other wallets' receipts.
  if (process.env.NEXT_PUBLIC_QA_PROFILE_AUTO !== "1" && actor === QA_ACHIEVEMENTS_OWNER) {
    for (let i=0; i<storage.length; ++i) {
      const k = storage.key(i);
      if (k?.startsWith(prefix) && validHash(k.slice(prefix.length)) && k !== key(actor)) {
        const candidate = read(k.slice(prefix.length));
        if (candidate?.requiresAdmin) return candidate;
      }
    }
  }
  return read(actor);
}

export function unchanged(plan: Plan, storage: Storage) {
  return storage.getItem(key(plan.lockHash)) === (plan.phase === "preview" ? null : JSON.stringify(plan));
}

export function saveReceipt(previous: Plan, next: Plan | null, storage: Storage) {
  if (!unchanged(previous, storage) || (next && (previous.lockHash !== next.lockHash ||
      previous.transactionHash !== next.transactionHash))) throw new Error(changed);
  const k = key(previous.lockHash);
  if (!next) {storage.removeItem(k); return;}
  storage.setItem(k, JSON.stringify(next));
  if (!unchanged(next, storage)) throw new Error(changed);
}

export function archiveConflictedReceipt(plan: Plan, conflict: string, storage: Storage) {
  if ((plan.phase !== "owner-signed" && plan.phase !== "signed") || !validHash(conflict) ||
      conflict === plan.transactionHash || !unchanged(plan, storage)) throw new Error(changed);
  const archive = key(plan.lockHash) + ":conflict:" + plan.transactionHash;
  const entry = JSON.stringify({plan, conflict});
  storage.setItem(archive, entry);
  if (storage.getItem(archive) !== entry) throw new Error(changed);
  saveReceipt(plan, null, storage);
}

export async function exclusiveProfile(plan: Plan, run: () => Promise<void>) {
  const operation = async () => {
    if (!unchanged(plan, localStorage)) throw new Error(changed);
    if (plan.phase === "preview") {
      // Reserve enough space before the first wallet request.
      const probe = key(plan.lockHash) + ":probe";
      try {localStorage.setItem(probe, JSON.stringify(plan) + " ".repeat(128));}
      finally {localStorage.removeItem(probe);}
    }
    await run();
  };
  if (!navigator.locks) return operation();
  return navigator.locks.request(key(plan.lockHash), {ifAvailable:true}, async lock => {
    if (!lock) throw new Error("Another tab is processing this profile.");
    await operation();
  });
}
