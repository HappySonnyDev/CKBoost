import type {ccc} from "@ckb-ccc/connector-react";
import type {CommunityTipDraft} from "./community-tipping-transactions";
import type {ProfileReadScope} from "./profile-model";
import {isRichHtml, richTextHasContent} from "./rich-text";

export const communityContributionTypes = ["Analysis", "Tutorial", "Proposal", "Comment"] as const;
export const MAX_COMMUNITY_TAGS = 10;
export const MAX_COMMUNITY_TAG_LENGTH = 32;
// This is the size of the signed event content, including serialized markup.
export const MAX_PROPOSAL_DESCRIPTION_LENGTH = 4000;

/** Some older proposals have HTML bodies without a recognized contribution
 * type. Untyped, plain QA submissions must still display their literal text. */
export function formattedProposalBody(tags: readonly string[], body?: string | null) {
  return communityContributionTypes.some(type => type === tags[0]) || isRichHtml(body ?? "");
}

export function proposalDescriptionOverflow(body: string) {
  if (body.length > MAX_PROPOSAL_DESCRIPTION_LENGTH) {
    return "Full description exceeds 4,000 characters including formatting. Shorten it or remove some formatting.";
  }
}

/** Keep author order (contribution type first), excluding protocol metadata. */
export function visibleContributionTags(tags: readonly string[] = []) {
  return tags.filter(tag => !tag.trim().toLowerCase().startsWith("ckboost:"));
}

type Fields = Pick<CommunityTipDraft, "recipient" | "recipientMode" | "contributionType" | "additionalTags" | "fullDescription">;

function validLockHash(value: string) {
  return /^0x[0-9a-fA-F]{64}$/.test(value) && !/^0x0{64}$/.test(value);
}

// Keep the first spelling and the submitted order. Protocol metadata, including
// the expiry, is appended separately by the transaction builder.
export function communityContributionTags({contributionType, additionalTags = []}: Fields): string[] {
  if (!Array.isArray(additionalTags)) throw new Error("Enter a list of tags.");
  const tags = new Map<string, string>();
  if (contributionType) tags.set(contributionType.toLowerCase(), contributionType);
  for (const raw of additionalTags) {
    const tag = typeof raw === "string" ? raw.trim() : "";
    const key = tag.normalize("NFKC").toLowerCase();
    if (!tag || tag.length > MAX_COMMUNITY_TAG_LENGTH || /[\p{Cc}\p{Cf}]/u.test(tag)) {
      throw new Error(`Enter tags of 1–${MAX_COMMUNITY_TAG_LENGTH} visible characters each.`);
    }
    if (key.startsWith("ckboost:")) throw new Error("Tags starting with ckboost: are reserved.");
    if (!tags.has(key)) tags.set(key, tag);
    if (tags.size > MAX_COMMUNITY_TAGS + (contributionType ? 1 : 0)) {
      throw new Error(`Enter up to ${MAX_COMMUNITY_TAGS} additional tags.`);
    }
  }
  return [...tags.values()];
}

export function validateCommunityFields(draft: Fields): Record<string, string> {
  const errors: Record<string, string> = {};
  if (draft.recipientMode === "lockHash") {
    if (!validLockHash(draft.recipient.trim())) errors.recipient = "Enter a complete nonzero 32-byte lock hash starting with 0x.";
  } else if (draft.recipientMode !== undefined && draft.recipientMode !== "address") {
    errors.recipient = "Choose a CKB address or lock hash.";
  }
  if (draft.fullDescription !== undefined) {
    const body = draft.fullDescription;
    if (typeof body !== "string" || !richTextHasContent(body)) {
      errors.fullDescription = "Enter a full description.";
    } else {
      const overflow = proposalDescriptionOverflow(body);
      if (overflow) errors.fullDescription = overflow;
    }
  }
  if (draft.contributionType !== undefined && !communityContributionTypes.some(t => t === draft.contributionType)) {
    errors.contributionType = "Choose a contribution type.";
  }
  try {
    communityContributionTags(draft);
  } catch (error) {
    errors.additionalTags = (error as Error).message;
  }
  return errors;
}

// Match the payout resolver. Only a proven absence may fall back to a public
// Script preimage. Never bypass conflicting, stale or unverifiable User Cells.
export async function resolveCommunityRecipientHash(scope: ProfileReadScope, value: string): Promise<ccc.Hex> {
  const raw = value.trim();
  if (!validLockHash(raw)) throw new Error("Enter a complete nonzero 32-byte lock hash starting with 0x.");
  const {COMMUNITY_RELEASE} = await import("@/lib/ckb/community-release-pins.mjs");
  if (scope.network !== "testnet" || scope.protocolHash !== COMMUNITY_RELEASE.protocolHash) {
    throw new Error("Recipient lookup requires the independent QA Testnet protocol.");
  }
  const hash = raw.toLowerCase() as ccc.Hex;
  const {resolveProtocolTipRecipient, TipRecipientUserNotFoundError} = await import("./admin-tip-recipient");
  const {tipPoolLock} = await import("./admin-tipping-model");
  if (hash === tipPoolLock(scope).hash()) throw new Error("A tip recipient cannot be the community pool.");
  let lock: ccc.Script;
  try {
    lock = await resolveProtocolTipRecipient(scope, hash);
  } catch (error) {
    if (!(error instanceof TipRecipientUserNotFoundError)) throw error;
    const {resolvePublicWallet} = await import("./public-wallet");
    lock = (await resolvePublicWallet(scope, hash)).lock;
  }
  if (lock.hash() !== hash) throw new Error("The recipient lock does not match the entered hash.");
  return hash;
}
