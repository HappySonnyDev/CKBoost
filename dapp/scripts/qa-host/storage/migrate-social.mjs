// Local operator command for the isolated QA Tipping store only.
import {pathToFileURL} from "node:url";
import {isDeepStrictEqual} from "node:util";
import {getStore} from "@netlify/blobs";
import {site} from "../release-scope.mjs";
import {QA_SITE_ID} from "./legacy-store.mjs";
import {qaRelays} from "./relay-client.mjs";
import {SOCIAL_PROTOCOL, fields, isNonce, isSocialHash, validSocialState} from "./social-schema.mjs";

const name = "revamp-qa-tipping-social-v1";
const prefix = SOCIAL_PROTOCOL + "/";
const eventId = id => typeof id === "string" && /^[a-f0-9]{64}$/.test(id);
const receipt = r => fields(r,["nonce","digest","expires"]) && isNonce(r.nonce) &&
  eventId(r.digest) && Number.isSafeInteger(r.expires);

async function load(store, key) {
  const {data, etag, metadata = {}} = await store.getWithMetadata(key, {type:"json"});
  if (typeof etag !== "string" || !etag.trim() || etag.trim() === "*" ||
      !metadata || typeof metadata !== "object" || Array.isArray(metadata) ||
      (Object.hasOwn(metadata,"qaRelayEventId") && !eventId(metadata.qaRelayEventId)) ||
      !fields(data,["state","receipts"]) || !validSocialState(data.state,key.slice(prefix.length)) ||
      !Array.isArray(data.receipts) || data.receipts.length > 1200 || !data.receipts.every(receipt) ||
      Buffer.byteLength(JSON.stringify(data)) > 2*1024*1024) throw Error();
  return {data,etag,metadata};
}

export async function migrateSocial(args, {env, open = getStore, relays = qaRelays}) {
  const mode = args[0] ?? "--dry-run";
  if (args.length > 1 || !["--dry-run","--write","--check"].includes(mode)) throw Error("Invalid migration mode.");
  const token = env.NETLIFY_AUTH_TOKEN?.trim();
  if (!token || site !== QA_SITE_ID || env.NETLIFY_BLOBS_CONTEXT || globalThis.netlifyBlobsContext ||
      [env.SITE_ID,env.NETLIFY_SITE_ID].some(id => id && id !== QA_SITE_ID)) throw Error("Invalid QA scope.");
  const store = open({name,siteID:QA_SITE_ID,token,consistency:"strong"});
  const keys = new Set();
  for await (const {blobs} of store.list({prefix,paginate:true})) {
    for (const {key} of blobs) {
      if (!key.startsWith(prefix) || !isSocialHash(key.slice(prefix.length))) throw Error("Invalid QA record key.");
      keys.add(key);
    }
  }
  const result = {listed:keys.size,existing:0,missing:0,written:0,verified:0,conflicts:0,failed:0};
  const client = mode === "--dry-run" ? null : await relays();
  for (const key of keys) {
    try {
      const source = await load(store,key);
      const {data,etag,metadata} = source;
      let pointer = metadata.qaRelayEventId;
      if (pointer) result.existing++;
      else result.missing++;
      if (mode === "--dry-run") continue;
      // An explicit allowlist keeps block lists, receipts and metadata local.
      const {id,likes,comments,revision} = data.state;
      const snapshot = structuredClone({id,likes,comments,revision});
      if (!pointer) {
        if (mode !== "--write") throw Error();
        pointer = await client.publishSocial(snapshot);
        if (!eventId(pointer)) throw Error();
        // A metadata-only update may leave the content ETag unchanged. Check
        // for a competing pointer after publication as well as doing the CAS.
        const current = await load(store,key);
        const updated = {...metadata,qaRelayEventId:pointer};
        if (!isDeepStrictEqual(current,source) ||
            !(await store.setJSON(key,data,{onlyIfMatch:etag,metadata:updated})).modified) {
          result.conflicts++;
          throw Error();
        }
        result.written++;
        const saved = await load(store,key);
        if (!isDeepStrictEqual(saved.data,data) || !isDeepStrictEqual(saved.metadata,updated)) throw Error();
      }
      await client.checkSocial(snapshot,pointer);
      result.verified++;
    } catch { result.failed++; }
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await migrateSocial(process.argv.slice(2),{env:process.env});
    console.log(JSON.stringify(result));
    if (result.failed) process.exitCode = 1;
  } catch {
    console.error(JSON.stringify({failed:1}));
    process.exitCode = 1;
  }
}
