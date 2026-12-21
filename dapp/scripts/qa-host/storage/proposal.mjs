import {getStore} from "@netlify/blobs";
import {verifyEvent} from "nostr-tools/pure";
import {SITE} from "./event.mjs";

const protocol = "0x4eacaf9b1a120d2bfd99f26fcedfdcfe6ef116484e9b478b0a104a872316e034";
const revision = "0x0673ed0f54bb51f7f2a0d711e30206707d2d657eabb549d23618972fa00963f7";
const exact = (obj, keys) => obj && JSON.stringify(Object.keys(obj).sort()) === JSON.stringify(keys.split(" "));
const event = e => exact(e, "content created_at id kind pubkey sig tags") &&
  [e.id, e.pubkey].every(x => typeof x === "string" && /^[a-f0-9]{64}$/.test(x)) &&
  typeof e.sig === "string" && /^[a-f0-9]{128}$/.test(e.sig) && Number.isSafeInteger(e.created_at) &&
  e.created_at > 0 && Array.isArray(e.tags);

// Nostr authenticates the immutable content only. Author identity and
// permissions remain with the transaction on the QA Testnet.
function valid(pair, id) {
  try {
    if (!exact(pair, "comments description")) return false;
    const {comments: c, description: d} = pair;
    if (!event(c) || !event(d) || c.kind !== 30078 || d.kind !== 1 || d.id !== id ||
        c.pubkey !== d.pubkey || c.created_at !== d.created_at ||
        c.content !== '{"comments":[],"blacklistedSenders":[]}' ||
        typeof d.content !== "string" || !d.content.trim() || d.content.length > 4000) return false;
    const nonce = c.tags[0][1], actor = c.tags[4][1], draft = c.tags[5][1];
    if (typeof nonce !== "string" || !/^ckboost-qa-comments-0x[a-f0-9]{32}$/.test(nonce) ||
        ![actor, draft].every(v => typeof v === "string" && /^0x[a-f0-9]{64}$/.test(v))) return false;
    const tags = [["origin", SITE], ["protocol", protocol], ["revision", revision], ["actor", actor], ["draft", draft]];
    return JSON.stringify(c.tags) === JSON.stringify([["d", nonce], ...tags]) &&
      JSON.stringify(d.tags) === JSON.stringify([["e", c.id], ...tags]) && verifyEvent(c) && verifyEvent(d);
  } catch { return false; }
}

const reply = (status, body = {}) => Response.json(body, {status, headers: {
  "Cache-Control":"no-store", "X-Content-Type-Options":"nosniff", "X-Robots-Tag":"noindex, nofollow",
  "Cross-Origin-Resource-Policy":"same-origin", "Content-Security-Policy":"default-src 'none'; frame-ancestors 'none'",
}});
const store = () => getStore({name:"revamp-qa-public-proposals-v1", consistency:"strong"});
export async function serveProposal(req, context, open = store) {
  const url = new URL(req.url), id = url.searchParams.get("id");
  if (context.site?.id !== "0666e979-ff70-45ab-8ad2-cc385406114b" || url.origin !== SITE ||
      url.pathname !== "/.netlify/functions/qa-proposal" ||
      (context.deploy?.context && context.deploy.context !== "production")) return reply(404);
  if (!/^[a-f0-9]{64}$/.test(id) || url.search !== "?id=" + id) return reply(400);
  try {
    if (req.method === "GET") {
      // Drop any in-memory verification markers before validating a stored pair.
      const pair = structuredClone(await open().get(id, {type:"json"}));
      return valid(pair, id) ? reply(200, pair) : reply(404);
    }
    if (req.method !== "POST") return reply(405);
    if (req.headers.get("origin") !== SITE ||
        (req.headers.has("sec-fetch-site") && req.headers.get("sec-fetch-site") !== "same-origin")) return reply(403);
    if (req.headers.get("content-type") !== "application/json" || req.headers.has("content-encoding")) return reply(415);
    if (!req.body || Number(req.headers.get("content-length")) > 40000) return reply(413);
    let size = 0, pair;
    const chunks = [];
    for await (const chunk of req.body) {
      size += chunk.byteLength;
      if (size > 40000) return reply(413);
      chunks.push(chunk);
    }
    try { pair = JSON.parse(new TextDecoder("utf8", {fatal:true}).decode(Buffer.concat(chunks))); }
    catch { return reply(400); }
    if (!valid(pair, id) || Math.abs(Date.now()/1000 - pair.description.created_at) > 600) return reply(422);
    const {modified} = await open().setJSON(id, pair, {onlyIfNew:true});
    return reply(modified ? 201 : 200, {id});
  } catch { return reply(503); }
}
export default (req, context) => serveProposal(req, context);
export const config = {rateLimit:{action:"rate_limit", aggregateBy:["ip","domain"], windowSize:60, windowLimit:120}};
