import {QA_ACHIEVEMENTS_PROTOCOL} from "@/lib/revamp/qa-achievements-pins";
import type {QaOnboardingPlan as Plan} from "@/lib/revamp/qa-onboarding-transactions";

// Only signed CKB transactions are persisted. A Telegram token, challenge or
// login proof is never part of a plan and must not survive the browser session.
const key = (wallet: string) => "ckboost:qa-telegram-binding:v1:" + QA_ACHIEVEMENTS_PROTOCOL + ":" + wallet;
const changed = "Another tab updated this verification. Reload to check your saved transaction.";
const invalid = "Keep the saved verification receipt for review. It could not be validated.";

export function hasTelegramReceipt(wallet: string) {
  try {return localStorage.getItem(key(wallet)) !== null;}
  catch {return false;}
}

export function readTelegramReceipt(wallet: string): Plan | undefined {
  const raw = localStorage.getItem(key(wallet));
  if (raw === null) return;
  let plan: Plan;
  try {plan = JSON.parse(raw);} catch {throw Error(invalid);}
  // Full transaction, inputs, tag, costs and signatures are rechecked by
  // restoreQaOnboarding before displaying or advancing the saved transaction.
  if (!plan || plan.lockHash !== wallet || !plan.telegramTag || plan.requiresAdmin !== true ||
      !["owner-signed", "signed", "broadcast-attempted"].includes(plan.phase) ||
      !/^0x[0-9a-f]{64}$/.test(plan.transactionHash) || JSON.stringify(plan) !== raw) throw Error(invalid);
  return plan;
}

export function unchanged(plan: Plan) {
  return localStorage.getItem(key(plan.lockHash)) === (plan.phase === "preview" ? null : JSON.stringify(plan));
}

export function updateReceipt(before: Plan, after: Plan | null) {
  if (!unchanged(before) || (after && (after.lockHash !== before.lockHash || !after.telegramTag ||
      after.telegramTag !== before.telegramTag || after.transactionHash !== before.transactionHash))) throw Error(changed);
  const k = key(before.lockHash);
  if (!after) {localStorage.removeItem(k); return;}
  localStorage.setItem(k, JSON.stringify(after));
  if (!unchanged(after)) throw Error(changed);
}

export function archiveReceipt(plan: Plan, conflict: string) {
  if (!["owner-signed", "signed"].includes(plan.phase) || !/^0x[0-9a-f]{64}$/.test(conflict) ||
      conflict === plan.transactionHash || !unchanged(plan)) throw Error(changed);
  const archive = key(plan.lockHash) + ":conflict:" + plan.transactionHash;
  const entry = JSON.stringify({plan, conflict});
  localStorage.setItem(archive, entry);
  if (localStorage.getItem(archive) !== entry) throw Error(changed);
  updateReceipt(plan, null);
}

export async function exclusive(plan: Plan, run: () => Promise<void>) {
  async function operation() {
    if (!unchanged(plan)) throw Error(changed);
    if (plan.phase === "preview") {
      const probe = key(plan.lockHash) + ":probe";
      try {localStorage.setItem(probe, JSON.stringify(plan) + " ".repeat(128));}
      finally {localStorage.removeItem(probe);}
    }
    await run();
  }
  if (!navigator.locks) return operation();
  return navigator.locks.request(key(plan.lockHash), {ifAvailable:true}, async lock => {
    if (!lock) throw Error("Another tab is processing this verification.");
    await operation();
  });
}
