import type {CommunityTipDraft} from "@/lib/revamp/community-tipping-transactions";
import {validateCommunityFields} from "@/lib/revamp/community-tip-fields";

type Draft = Omit<CommunityTipDraft, "descriptionNevent">;

// Keep only editable fields. A draft can never supply an event ID, a signature,
// a wallet authorization, or an already prepared transaction.
function editable({title, recipient, recipientMode, summary, fullDescription, contributionType,
  additionalTags, rewards, expirationSeconds}: Draft): Draft {
  return {title, recipient, recipientMode, summary, fullDescription, contributionType,
    additionalTags, rewards: rewards.map(({assetId, amount}) => ({assetId, amount})), expirationSeconds};
}

export function readSessionDraft(key: string | null): Draft | null {
  if (!key) return null;
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw || raw.length > 40_000) return null;
    const d = editable(JSON.parse(raw));
    if (![d.title, d.recipient, d.summary, d.fullDescription, d.contributionType].every(
      value => typeof value === "string" && value.trim()) ||
      d.title.length > 200 || d.summary.length > 4000 ||
      (d.recipientMode !== "address" && d.recipientMode !== "lockHash") ||
      !Array.isArray(d.additionalTags) || !d.additionalTags.every(tag => typeof tag === "string") ||
      typeof d.expirationSeconds !== "string" || !/^\d{1,8}$/.test(d.expirationSeconds) ||
      Number(d.expirationSeconds) > 31_536_000 ||
      !d.rewards.length || !d.rewards.every(r => typeof r.assetId === "string" && r.assetId && typeof r.amount === "string") ||
      Object.keys(validateCommunityFields(d)).length) return null;
    return d;
  } catch {
    // Storage can be blocked or malformed. Never let it hide a signed receipt.
    return null;
  }
}

export function storeSessionDraft(key: string | null, draft: Draft | null) {
  if (!key) return;
  try {
    if (draft) sessionStorage.setItem(key, JSON.stringify(editable(draft)));
    else sessionStorage.removeItem(key);
  } catch {
    // Best effort only. Keep the current form usable if session storage is disabled.
  }
}
