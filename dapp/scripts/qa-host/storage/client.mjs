import { useRef } from "react";
import { useMutation } from "@tanstack/react-query";
import { finalizeEvent, generateSecretKey } from "nostr-tools/pure";
import { neventEncode, decode } from "nostr-tools/nip19";
import { ENDPOINT, KIND, SITE, MAX_BYTES, tagsFor, validEvent } from "./event.mjs";
import { legacyReference, validLegacyEvent } from "./legacy.mjs";

// The cover cache iterates a list of ws-shaped labels before invoking
// nostr.query. This reserved, non-routable label is never dialled, advertised
// or included in an nevent. No client here consumes caller-supplied relays.
export const DEFAULT_NOSTR_RELAYS = Object.freeze(["wss://qa-content.invalid"]);
export const NostrProvider = ({children}) => children;

// Historical locator syntax only. Never pass these strings to a transport.
const archivedHints = new Set([
  "wss://relay.damus.io", "wss://relay.primal.net", "wss://relay.nostr.net", "wss://nos.lol",
]);

async function request(id, body, signal, legacyDescription = false) {
  if (globalThis.location?.origin !== SITE || !/^[0-9a-f]{64}$/.test(id)) {
    throw Error("Content storage is only available on the independent QA site.");
  }
  const deadline = AbortSignal.timeout(15000);
  const response = await fetch(ENDPOINT + "?id=" + id, {
    method: body ? "POST" : "GET",
    headers: body ? {"content-type": "application/json"} : {},
    body, cache: "no-store", credentials: "same-origin", redirect: "error", mode: "same-origin",
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
  });
  const json = response.headers.get("content-type")?.startsWith("application/json");
  if (!response.ok || !json) {
    if (legacyDescription && response.status === 404 && json &&
        (await response.json())?.error === "QA content unavailable.") {
      throw Object.assign(Error("Full description unavailable on this QA site."), {code: "QA_LEGACY_DESCRIPTION_MISSING"});
    }
    throw Error(response.status === 404 ? "This content is not available on the QA site." :
      "The QA content service could not verify this request. Please retry.");
  }
  const result = await response.json();
  const validate = legacyReference(id) ? validLegacyEvent : validEvent;
  if (result?.id !== id || (!body && !validate(result, id))) throw Error("The QA content signature or ID is invalid.");
  return result;
}

const pool = Object.freeze({nostr: Object.freeze({
  event: async () => { throw Error("Public relay publication is disabled in QA."); },
  async query(filters, options) {
    const filter = filters?.[0];
    if (filters?.length !== 1 || filter?.ids?.length !== 1 || filter.kinds?.[0] !== KIND) return [];
    return [await request(filter.ids[0], undefined, options?.signal)];
  },
})});
export const useNostr = () => pool;

export async function fetchNeventWithCache({neventId, kind = KIND, signal, campaignDescription = false}) {
  if (kind !== KIND || typeof neventId !== "string" || !/^nevent1[a-z0-9]{1,1024}$/.test(neventId)) {
    throw Error("Unsupported QA content reference.");
  }
  const pointer = decode(neventId);
  if (pointer.type !== "nevent") throw Error("Unsupported QA content reference.");
  const {id, author, relays = []} = pointer.data;
  const archived = legacyReference(id);
  if (!archived && !campaignDescription && !/^nevent1[a-z0-9]{1,128}$/.test(neventId)) {
    throw Error("Unsupported QA content reference.");
  }
  // Keep the existing description-only fallback for unarchived Testnet
  // campaigns. Only pinned IDs accept historical task and answer locators.
  const legacyDescription = campaignDescription && relays.length > 0;
  const historical = archived
    ? relays.length === new Set(relays).size && relays.every(hint => archivedHints.has(hint))
    : legacyDescription;
  if (neventEncode({id}) !== neventId && (!historical ||
      (pointer.data.kind !== undefined && pointer.data.kind !== KIND) || neventEncode(pointer.data) !== neventId)) {
    throw Error("Only QA references without relay hints can be read here.");
  }
  if (campaignDescription && archived && archived.type !== "long_description") {
    throw Error("The QA event does not match this campaign description.");
  }
  const event = await request(id, undefined, signal, legacyDescription);
  if (author !== undefined && event.pubkey !== author) throw Error("The QA event does not match this author.");
  if (campaignDescription && event.tags[2][1] !== "long_description") {
    throw Error("The QA event does not match this campaign description.");
  }
  return {event, source: "qa", advertisedRelays: [], relayAttempts: []};
}

async function fetchSubmission(neventId) {
  const {event} = await fetchNeventWithCache({neventId});
  const metadata = Object.fromEntries(event.tags);
  const archived = legacyReference(event.id);
  if (archived) {
    // The edit and review flows also use this reader for descriptions and
    // tasks. Early tags contain a draft identifier or omit type and quest.
    metadata.campaign = archived.campaign;
    metadata.type = archived.type;
    if (archived.quest !== undefined) metadata.quest = String(archived.quest);
    delete metadata.user;
  }
  return {
    campaignTypeId: metadata.campaign, questId: Number(metadata.quest || 0),
    content: event.content, timestamp: Number(metadata.timestamp), userAddress: "",
    eventId: event.id, author: event.pubkey, relays: [], created_at: event.created_at,
    metadata, event, source: "qa",
  };
}
export const useNostrFetch = () => ({fetchSubmission});

export async function upload(input, type, ask = true) {
  const {campaignTypeId, content} = input;
  const submission = type === "submission";
  if (submission && /ckboost-file/i.test(content)) {
    throw Error("Attachments cannot be published in QA. Use a public test link instead.");
  }
  const time = Date.now(), tags = tagsFor(campaignTypeId, type, time, submission ? input.questId : input.metadata?.quest_id);
  const event = finalizeEvent({kind: KIND, created_at: Math.floor(time / 1000), tags, content}, generateSecretKey());
  const body = JSON.stringify(event);
  if (new TextEncoder().encode(body).length > MAX_BYTES || !validEvent(event, event.id)) {
    throw Error("Check the QA content format. Use up to 192 KiB of text or a supported cover image up to 2 MiB.");
  }
  const subject = submission ? "your responses, images and links" : "the campaign description, cover and quests";
  if (ask && !window.confirm(`Publish ${subject} to the QA site? Anyone with the event ID can read this content, even if you cancel the wallet request later. Use test data only. Do not include personal data, passwords or private keys.`)) {
    throw Error("QA upload cancelled.");
  }
  await request(event.id, body);
  const saved = await request(event.id);
  return {neventId: neventEncode({id: saved.id}), event: saved, verifiedRelays: [], attempts: []};
}

export function useNostrStorage() {
  // creation-publish uploads quests, then cover, then the description.
  // Ask once per uninterrupted campaign batch and always per submission.
  const batch = useRef(null);
  const storeCampaignContent = useMutation({retry: false, mutationFn: async input => {
    const ask = batch.current !== input.campaignTypeId;
    batch.current = null;
    const result = await upload(input, input.contentType, ask);
    if (input.contentType !== "long_description") batch.current = input.campaignTypeId;
    return result.neventId;
  }});
  const storeSubmission = useMutation({retry: false, mutationFn: input => upload(input, "submission")});
  return {storeCampaignContent, storeSubmission};
}
