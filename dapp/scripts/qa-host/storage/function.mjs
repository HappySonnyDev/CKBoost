import { getStore } from "@netlify/blobs";
import { ENDPOINT, MAX_BYTES, SITE, validEvent } from "./event.mjs";
import { legacyReference, validLegacyEvent } from "./legacy.mjs";
import { LEGACY_STORE, QA_SITE_ID } from "./legacy-store.mjs";
import { qaRelays } from "./relay-client.mjs";

const headers = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
};
const reply = (status, data = {error: "QA content unavailable."}, source) =>
  Response.json(data, {status, headers: source ? {...headers, "X-QA-Storage": source} : headers});

async function readBody(request) {
  if (Number(request.headers.get("content-length")) > MAX_BYTES) return null;
  const reader = request.body.getReader(), chunks = [];
  let length = 0;
  for (;;) {
    const {value, done} = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = await new Blob(chunks).arrayBuffer();
  return JSON.parse(new TextDecoder("utf-8", {fatal: true}).decode(bytes));
}

// Scope persists across releases of this one QA site. No tokens, custom
// endpoints, cross-site stores, list, update or delete API are exposed.
const storage = () => getStore({name: "revamp-qa-public-events-v1", consistency: "strong"});
const archive = () => getStore({name: LEGACY_STORE, consistency: "strong"});
export async function serve(request, context, open = storage, openArchive = archive, connect = null) {
  const url = new URL(request.url);
  if (context.site?.id !== QA_SITE_ID || url.origin !== SITE || url.pathname !== ENDPOINT ||
      (context.deploy?.context && context.deploy.context !== "production")) return reply(404);
  const id = url.searchParams.get("id");
  if (!id || !/^[0-9a-f]{64}$/.test(id) || url.search !== "?id=" + id) return reply(400);
  if (!["GET", "POST"].includes(request.method)) return reply(405);
  const key = "events/" + id;
  try {
    if (request.method === "GET") {
      // Only the pinned, pre-migration IDs can read the separate archive.
      // No request can write it or fall back to a public relay.
      const historical = legacyReference(id);
      const verify = historical ? validLegacyEvent : validEvent;
      if (connect) {
        try {
          const event = await connect().read(id);
          if (verify(event, id)) return reply(200, event, "relay");
        } catch { /* Continue with the scoped, signed backup below. */ }
      }
      const event = await (historical ? openArchive() : open()).get(key, {type: "json"});
      if (!event) return reply(404);
      return verify(event, id) ? reply(200, event, "blobs") : reply(502);
    }
    if (request.headers.get("origin") !== SITE ||
        (request.headers.has("sec-fetch-site") && request.headers.get("sec-fetch-site") !== "same-origin")) return reply(403);
    if (request.headers.get("content-type") !== "application/json" || request.headers.has("content-encoding")) return reply(415);
    let event;
    try { event = await readBody(request); } catch { return reply(400); }
    if (event === null) return reply(413);
    if (!validEvent(event, id) || Math.abs(Date.now() / 1000 - event.created_at) > 600) return reply(422);
    if (connect) await connect().publish(event);
    const store = open();
    const {modified} = await store.setJSON(key, event, {onlyIfNew: true});
    if (!modified && !validEvent(await store.get(key, {type: "json"}), id)) return reply(503);
    return reply(modified ? 201 : 200, {id});
  } catch {
    // Neither malformed content nor private provider diagnostics belong in
    // browser responses or function logs.
    return reply(503);
  }
}

export default (request, context) => serve(request, context, storage, archive, qaRelays);
export const config = {
  rateLimit: {action: "rate_limit", aggregateBy: ["ip", "domain"], windowSize: 60, windowLimit: 120},
};
