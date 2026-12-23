import { reviewedCommunityRevision } from "@/lib/ckb/qa-funding-upgrade-runtime.mjs";
import {ccc} from "@ckb-ccc/connector-react";
import {finalizeEvent, generateSecretKey, verifyEvent, type Event} from "nostr-tools/pure";
import {decode, neventEncode} from "nostr-tools/nip19";
import {COMMUNITY_RELEASE as release} from "@/lib/ckb/community-release-pins.mjs";
import {getIsolatedRuntime} from "@/lib/ckb/isolated-runtime.mjs";
import type {CommunityTipDraft} from "./community-tipping-transactions";
import {resolveCommunityRecipientHash, validateCommunityFields} from "./community-tip-fields";
import type {ProfileReadScope} from "./profile-model";

const revision = "0x0673ed0f54bb51f7f2a0d711e30206707d2d657eabb549d23618972fa00963f7";
const origins = new Set([
  "http://localhost:9004", "http://127.0.0.1:9004",
  "http://localhost:9014", "http://127.0.0.1:9014",
]);
const storagePrefix = `ckboost:qa:proposal-description:v1:${release.protocolHash}:${revision}:`;
const emptyComments = JSON.stringify({comments: [], blacklistedSenders: []});
const invalidDescription = "The local proposal description could not be verified.";
const missingDescription = "This proposal description is not stored in this local QA workspace.";

// Only a valid event bound to this wallet can be a previous draft.
export class ProposalDraftMismatch extends Error {
  constructor() {
    super("The signed description was verified for a different draft.");
  }
}

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

export function qaProposalStorageEnabled(): boolean {
  if (typeof window === "undefined" || !origins.has(window.location.origin)) return false;
  try {
    const r = getIsolatedRuntime();
    return Boolean(release.verified && r?.schema === "ckboost-isolated-testnet-runtime/v6" &&
      r.network === "testnet" && r.profileHash === release.profileHash &&
      r.protocol.typeHash === release.protocolHash && ccc.Script.from(r.protocol.typeScript).hash() === release.protocolHash &&
      reviewedCommunityRevision(r) === revision && r.communityAuthorization?.revisionHash === revision &&
      r.communityAuthorization.releaseId === release.releaseId);
  } catch {
    return false;
  }
}

function qaOrigin() {
  check(qaProposalStorageEnabled(), "Local proposal storage requires the isolated QA Testnet workspace.");
  return window.location.origin;
}

type Authorization = Readonly<{actor: ccc.Hex; draftHash: ccc.Hex}>;
type Session = {
  draft: CommunityTipDraft;
  nonce: string;
  origin: string;
  signer: ccc.Signer;
  client: ccc.Client;
};
type Guard = () => boolean;

// An authorization is valid for one in-memory operation only. Neither the
// wallet signature nor the temporary Nostr secret belongs in browser storage.
const sessions = new WeakMap<Authorization, Session>();

function hashDraft(draft: CommunityTipDraft) {
  check(!draft.descriptionNevent && draft.summary.trim() && draft.summary.length <= 4000,
    "Enter the proposal summary before authorizing comments.");
  const fields: unknown[] = [draft.title, draft.recipient, draft.summary,
    draft.rewards.map(r => [r.assetId, r.amount]), draft.expirationSeconds];
  // Keep the five original fields byte-for-byte for previously signed drafts.
  // A new draft also binds the exact text, recipient mode and ordered tags.
  const extra = [draft.fullDescription, draft.contributionType, draft.additionalTags, draft.recipientMode];
  if (extra.some(value => value !== undefined)) fields.push("community-tip/v2", ...extra);
  return ccc.hashCkb(ccc.bytesFrom(JSON.stringify(fields), "utf8"));
}

function current(auth: Authorization, session: Session, guard: Guard) {
  check(guard() && window.location.origin === session.origin && session.signer.client === session.client &&
    hashDraft(session.draft) === auth.draftHash, "The wallet, proposal or QA session changed.");
  const {client} = session;
  check(client.addressPrefix === "ckt" &&
    /^(?:https:\/\/testnet\.(?:ckb|ckbapp)\.dev\/?|wss:\/\/testnet\.(?:ckb|ckbapp)\.dev\/ws)$/.test(client.url),
    "Connect your CKB Testnet wallet.");
}

async function checkWallet(auth: Authorization, session: Session, guard: Guard) {
  current(auth, session, guard);
  const address = await session.signer.getRecommendedAddressObj();
  current(auth, session, guard);
  check(address.prefix === "ckt" && address.script.hash() === auth.actor, "The connected wallet changed.");
}

export async function authorizeProposalComments(
  signer: ccc.Signer, actor: ccc.Hex, draft: CommunityTipDraft, guard: Guard,
  scope?: ProfileReadScope,
): Promise<Authorization> {
  const origin = qaOrigin();
  const errors = validateCommunityFields(draft);
  check(!Object.keys(errors).length, Object.values(errors)[0]);
  const nonce = ccc.hexFrom(crypto.getRandomValues(new Uint8Array(16)));
  const auth = Object.freeze({actor, draftHash: hashDraft(draft)});
  const session = {draft, origin, nonce, signer, client: signer.client};
  current(auth, session, guard);
  if (draft.recipientMode === "lockHash") {
    check(scope, "A QA Testnet scope is required to verify the recipient lock hash.");
    await resolveCommunityRecipientHash(scope, draft.recipient);
  } else {
    const recipient = await ccc.Address.fromString(draft.recipient.trim(), session.client).catch(() => null);
    check(recipient?.prefix === "ckt", "Enter a complete CKB Testnet recipient address.");
  }
  await checkWallet(auth, session, guard);
  const message = [
    "CKBoost QA · CKB Testnet",
    "Authorize one local comments list for this proposal only. No transaction or transfer.",
    `Origin: ${origin}`, `Protocol: ${release.protocolHash}`, `Wallet: ${actor}`,
    `Draft: ${auth.draftHash}`, `Nonce: ${nonce}`,
  ].join("\n");
  current(auth, session, guard);
  qaOrigin();
  const signature = await signer.signMessage(message);
  current(auth, session, guard);
  check(await signer.verifyMessage(message, signature), "The wallet did not verify the comments authorization.");
  await checkWallet(auth, session, guard);
  current(auth, session, guard);
  qaOrigin();
  sessions.set(auth, session);
  return auth;
}

function binding(origin: string, actor: string, draftHash: string) {
  return [["origin", origin], ["protocol", release.protocolHash], ["revision", revision],
    ["actor", actor], ["draft", draftHash]];
}

// Only the bare pointer format generated below participates in QA recovery.
// Recognising the format alone never establishes ownership or trust.
export function localProposalEventId(reference: string): string | null {
  if (!/^nevent1[a-z0-9]{1,200}$/.test(reference)) return null;
  try {
    const pointer = decode(reference);
    return pointer.type === "nevent" && reference === neventEncode({id: pointer.data.id}) ? pointer.data.id : null;
  } catch {
    return null;
  }
}

// Read the signed pair from this origin only, even when a foreign pointer
// advertises relays. No relay pool, publish queue or network fallback is used.
export function readProposalDescription(
  reference: string,
  expected?: {actor: ccc.Hex; draft: CommunityTipDraft},
): string {
  const origin = qaOrigin();
  const eventId = localProposalEventId(reference);
  check(eventId, invalidDescription);
  const raw = window.localStorage.getItem(storagePrefix + reference);
  check(raw, missingDescription);
  check(raw.length <= 40_000, invalidDescription);
  try {
    // Parsing also discards nostr-tools' in-memory verified-event marker.
    const {comments, description}: {comments: Event; description: Event} = JSON.parse(raw);
    check(description.id === eventId && description.kind === 1 && comments.kind === 30078 &&
      description.pubkey === comments.pubkey && description.created_at === comments.created_at &&
      description.content.trim() && description.content.length <= 4000 && comments.content === emptyComments &&
      verifyEvent(description) && verifyEvent(comments), invalidDescription);
    const tag = (name: string) => comments.tags.find(t => t[0] === name)?.[1] ?? "";
    const identifier = tag("d"), actor = tag("actor"), draftHash = tag("draft");
    check(/^ckboost-qa-comments-0x[a-f0-9]{32}$/.test(identifier) &&
      [actor, draftHash].every(value => /^0x[a-f0-9]{64}$/.test(value)), invalidDescription);
    const tags = binding(origin, actor, draftHash);
    check(JSON.stringify(comments.tags) === JSON.stringify([["d", identifier], ...tags]) &&
      JSON.stringify(description.tags) === JSON.stringify([["e", comments.id], ...tags]), invalidDescription);
    // Resuming an existing description never grants another comments authorization.
    // Check the full proposal, including its recipient, asset amounts and expiration.
    if (expected) {
      check(actor === expected.actor, invalidDescription);
      if (draftHash !== hashDraft(expected.draft)) throw new ProposalDraftMismatch();
      check(description.content === (expected.draft.fullDescription ?? expected.draft.summary), invalidDescription);
    }
    return description.content;
  } catch (error) {
    if (error instanceof ProposalDraftMismatch) throw error;
    throw new Error(invalidDescription);
  }
}

// Recovery only. Unverified tags and timestamps can narrow and order the
// candidates, but only the signed pair can establish a match for this draft.
export function findSavedProposalDescription(actor: ccc.Hex, draft: CommunityTipDraft): string | null {
  const origin = qaOrigin();
  const expected = JSON.stringify(binding(origin, actor, hashDraft(draft)));
  const candidates: {reference: string; created: number}[] = [];
  try {
    const storage = window.localStorage;
    for (let i = storage.length - 1; i >= 0; i--) {
      const key = storage.key(i);
      if (!key?.startsWith(storagePrefix)) continue;
      const reference = key.slice(storagePrefix.length);
      if (!localProposalEventId(reference)) continue;
      const raw = storage.getItem(key);
      if (!raw || raw.length > 40_000) continue;
      try {
        const {comments, description} = JSON.parse(raw);
        const created = description.created_at;
        if (Number.isSafeInteger(created) && created > 0 && Array.isArray(comments.tags) &&
            JSON.stringify(comments.tags.slice(1)) === expected) candidates.push({reference, created});
      } catch {
        // A corrupt entry doesn't prevent recovery from another signed pair.
      }
    }
    for (const {reference} of candidates.sort((a, b) => b.created - a.created)) {
      try {
        readProposalDescription(reference, {actor, draft});
        return reference;
      } catch (error) {
        if (error instanceof ProposalDraftMismatch || error instanceof Error &&
            (error.message === invalidDescription || error.message === missingDescription)) continue;
        throw error;
      }
    }
    return null;
  } catch {
    throw new Error("Could not check saved proposal descriptions in this browser. Check site storage and try again.");
  }
}

export async function storeProposalDescription(
  authorization: Authorization, guard: Guard,
): Promise<{reference: string; text: string}> {
  const session = sessions.get(authorization);
  check(session, "Authorize this proposal's comments before storing its description.");
  sessions.delete(authorization);
  qaOrigin();
  await checkWallet(authorization, session, guard);
  current(authorization, session, guard);
  qaOrigin();
  const tags = binding(session.origin, authorization.actor, authorization.draftHash);
  const created_at = Math.floor(Date.now() / 1000);
  const text = session.draft.fullDescription ?? session.draft.summary;
  const secret = generateSecretKey();
  try {
    const comments = finalizeEvent({
      kind: 30078, created_at, tags: [["d", "ckboost-qa-comments-" + session.nonce], ...tags], content: emptyComments,
    }, secret);
    const description = finalizeEvent({
      kind: 1, created_at, tags: [["e", comments.id], ...tags], content: text,
    }, secret);
    const reference = neventEncode({id: description.id});
    const key = storagePrefix + reference;
    const raw = JSON.stringify({comments, description});
    const storage = window.localStorage;
    check(storage.getItem(key) === null, "A description with that reference already exists.");
    storage.setItem(key, raw);
    try {
      check(readProposalDescription(reference) === text, invalidDescription);
      current(authorization, session, guard);
      return {reference, text};
    } catch (error) {
      if (storage.getItem(key) === raw) storage.removeItem(key);
      throw error;
    }
  } finally {
    secret.fill(0);
  }
}
