import { createHash } from "node:crypto";
import { getStore } from "@netlify/blobs";
import { qaRelays } from "./relay-client.mjs";

const QA_SITE_ID = "0666e979-ff70-45ab-8ad2-cc385406114b";
const SITE = "https://ckboost-revamp-qa.netlify.app";
const MAX_BYTES = 64 * 1024;
const headers = {
  "Cache-Control": "private, no-store",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
};
const empty = status => new Response(null, {status, headers});
const photo = (bytes, source) => new Response(bytes, {
  headers: {...headers, "Content-Type":"image/jpeg", "X-QA-Storage":source},
});

// Accept the narrow, single-scan 256px baseline JPEG produced by exportAvatar.
// The browser already hashed the crop. Reject metadata instead of silently
// changing the bytes under that digest. Only thumbnail-free JFIF is allowed.
export function isCrop(bytes, digest) {
  if (bytes.length < 12 || bytes.length > MAX_BYTES || bytes.readUInt16BE() !== 0xffd8 ||
      bytes.readUInt16BE(bytes.length - 2) !== 0xffd9 ||
      createHash("sha256").update(bytes).digest("hex") !== digest) return false;
  const quant = new Set(), huffman = new Set();
  let frame = false;
  for (let at = 2; at + 4 < bytes.length;) {
    if (bytes[at] !== 0xff) return false;
    const marker = bytes[at + 1], size = bytes.readUInt16BE(at + 2);
    if (size < 3 || at + 2 + size > bytes.length - 2) return false;
    const segment = bytes.subarray(at + 4, at + 2 + size);
    at += 2 + size;
    if (marker === 0xe0) {
      if (at !== 20 || size !== 16 || segment.toString("latin1", 0, 5) !== "JFIF\0" ||
          segment[5] !== 1 || segment[6] > 2 || segment[7] > 2 || segment[12] || segment[13]) return false;
    } else if (marker === 0xdb) {
      if (segment.length % 65) return false;
      for (let i = 0; i < segment.length; i += 65) {
        if (segment[i] > 3 || quant.has(segment[i]) || segment.subarray(i+1, i+65).includes(0)) return false;
        quant.add(segment[i]);
      }
    } else if (marker === 0xc0) {
      if (frame || size !== 17 || segment[0] !== 8 || segment.readUInt16BE(1) !== 256 ||
          segment.readUInt16BE(3) !== 256 || segment[5] !== 3) return false;
      for (let i = 6; i < 15; i += 3) {
        if (segment[i] !== (i - 3) / 3 || ![0x11, 0x21, 0x22].includes(segment[i+1]) ||
            !quant.has(segment[i+2])) return false;
      }
      frame = true;
    } else if (marker === 0xc4) {
      for (let i = 0; i < segment.length;) {
        const table = segment[i];
        if (i + 17 > segment.length || ![0, 1, 16, 17].includes(table) || huffman.has(table)) return false;
        const symbols = segment.subarray(i+1, i+17).reduce((a,b) => a+b, 0);
        if (!symbols || symbols > (table < 16 ? 12 : 162) || i + 17 + symbols > segment.length) return false;
        huffman.add(table);
        i += 17 + symbols;
      }
    } else if (marker === 0xda) {
      if (!frame || size !== 12 || segment[0] !== 3 || segment[7] !== 0 ||
          segment[8] !== 63 || segment[9] !== 0 || at >= bytes.length - 2) return false;
      for (let i = 1; i < 7; i += 2) {
        const table = segment[i+1];
        if (segment[i] !== (i+1)/2 || !huffman.has(table >> 4) || !huffman.has(16 + (table & 15))) return false;
      }
      // No post-scan APP/COM segments, hidden second image or trailing bytes.
      for (let i = at; i < bytes.length - 2; i++) {
        if (bytes[i] === 0xff && bytes[++i] !== 0) return false;
      }
      return true;
    } else return false;
  }
  return false;
}

async function readUpload(request) {
  const length = request.headers.get("content-length");
  if (!request.body || (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_BYTES))) return null;
  const reader = request.body.getReader(), chunks = [];
  let size = 0;
  for (;;) {
    const {value, done} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  return length === null || Number(length) === size ? Buffer.concat(chunks) : null;
}

const storage = () => getStore({name: "revamp-qa-avatar-v1", consistency: "strong"});
export async function serveAvatar(request, context, open = storage, connect = null) {
  const url = new URL(request.url);
  const digest = /^\/revamp\/qa\/avatar\/([a-f0-9]{64})$/.exec(url.pathname)?.[1];
  if (!digest || url.origin !== SITE || url.search || context.site?.id !== QA_SITE_ID ||
      (context.deploy?.context && context.deploy.context !== "production") ||
      request.headers.get("sec-fetch-site") !== "same-origin") return empty(404);
  try {
    if (request.method === "PUT") {
      if (request.headers.get("origin") !== SITE ||
          request.headers.get("x-qa-publish-avatar") !== "public-crop-v1") return empty(403);
      if (request.headers.get("content-type") !== "image/jpeg" ||
          request.headers.has("content-encoding")) return empty(415);
      const bytes = await readUpload(request);
      if (!bytes || !isCrop(bytes, digest)) return empty(400);
      if (connect) await connect().publishCrop(bytes, digest);
      const store = open();
      const {modified} = await store.set(digest, bytes, {onlyIfNew: true});
      if (!modified) {
        const existing = await store.get(digest, {type:"arrayBuffer"});
        if (!existing || !bytes.equals(Buffer.from(existing))) return empty(503);
      }
      return empty(204);
    }
    if (request.method !== "GET") return empty(405);
    if (connect) {
      try {
        const bytes = await connect().readCrop(digest);
        if (bytes && isCrop(bytes, digest)) return photo(bytes, "relay");
      } catch { /* The same digest and JPEG checks apply to the backup. */ }
    }
    const data = await open().get(digest, {type:"arrayBuffer"});
    if (!data || !isCrop(Buffer.from(data), digest)) return empty(404);
    return photo(data, "blobs");
  } catch {
    return empty(503);
  }
}

export default (request, context) => serveAvatar(request, context, storage, qaRelays);
export const config = {
  path: "/revamp/qa/avatar/:digest",
  rateLimit: {action:"rate_limit", aggregateBy:["ip","domain"], windowSize:60, windowLimit:120},
};
