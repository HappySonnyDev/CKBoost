// Operator CLI only. Never include in the site bundle or an HTTP handler.
import {createHash} from "node:crypto";
import {setTimeout as delay} from "node:timers/promises";
import {pathToFileURL} from "node:url";
import {getStore} from "@netlify/blobs";
import {site} from "../release-scope.mjs";
import {isCrop} from "./avatar.mjs";
import {MAX_BYTES, validEvent} from "./event.mjs";
import {validLegacyEvent} from "./legacy.mjs";
import {LEGACY_STORE, QA_SITE_ID} from "./legacy-store.mjs";
import {valid as validProposal} from "./proposal.mjs";

// Only these immutable, public QA data families can be copied. Mutable
// moderation, anti-replay records and the profile verifier stay separate.
const stores = {
  events: "revamp-qa-public-events-v1",
  legacy: LEGACY_STORE,
  proposals: "revamp-qa-public-proposals-v1",
  avatars: "revamp-qa-avatar-v1",
};
const usage = "node storage/migrate-relay.mjs [--dry-run | --write | --check] [--only=events|legacy|proposals|avatars] [--limit=1]";
class OperatorError extends Error {}

function options(args) {
  let mode, only, limit;
  for (const arg of args) {
    if (!mode && ["--write","--check","--dry-run"].includes(arg)) mode = arg.slice(2);
    else if (!only && arg.startsWith("--only=") && Object.hasOwn(stores, arg.slice(7))) only = arg.slice(7);
    else if (!limit && /^--limit=[1-9]\d*$/.test(arg) && Number.isSafeInteger(Number(arg.slice(8)))) {
      limit = Number(arg.slice(8));
    } else throw new OperatorError(usage);
  }
  return {mode: mode ?? "dry-run", groups: only ? [only] : Object.keys(stores), limit: limit ?? Infinity};
}

async function retry(operation, wait) {
  for (let attempt = 0; ; attempt++) {
    try { return await operation(); }
    catch {
      if (attempt === 2) throw Error();
      await wait(500 * 2 ** attempt);
    }
  }
}

async function listKeys(store) {
  // Restart the entire listing on a failed page. No writes occur while
  // paginating and the limit always selects the same keys for a stable set.
  const keys = new Set();
  for await (const {blobs} of store.list({paginate:true})) {
    for (const {key} of blobs) keys.add(key);
  }
  return [...keys].sort();
}

function verified(group, data, id) {
  if (group === "avatars") {
    const bytes = Buffer.from(data);
    if (!isCrop(bytes, id)) throw Error();
    return {bytes};
  }
  const size = Buffer.byteLength(JSON.stringify(data));
  if (group === "proposals") {
    if (size > 40000 || !validProposal(data, id)) throw Error();
    // Store the target before the event which points at it.
    return {events:[data.comments, data.description]};
  }
  const verify = group === "legacy" ? validLegacyEvent : validEvent;
  if (size > MAX_BYTES || !verify(data, id)) throw Error();
  return {events:[data]};
}

async function connect() {
  const {qaRelays} = await import("./relay-client.mjs");
  return qaRelays();
}

export async function migrate(args, {env, open = getStore, relays = connect, wait = delay}) {
  const {mode, groups, limit} = options(args);
  // This is a local operator command. Never run inside a site's Blobs runtime.
  if (QA_SITE_ID !== site || env.NETLIFY_BLOBS_CONTEXT || globalThis.netlifyBlobsContext ||
      [env.SITE_ID, env.NETLIFY_SITE_ID].some(id => id && id !== QA_SITE_ID)) {
    throw new OperatorError("Refusing to read outside the dedicated QA site.");
  }
  const token = env.NETLIFY_AUTH_TOKEN?.trim();
  if (!token) throw new OperatorError("NETLIFY_AUTH_TOKEN is required to read QA Blobs.");
  const client = mode === "dry-run" ? null : await relays();
  if (mode !== "dry-run" && !client) throw new OperatorError("QA relays unavailable.");
  const result = {mode, stores:{}, selected:0, passed:0, failed:0, errors:[]};
  for (const group of groups) {
    if (result.selected >= limit) break;
    let store, keys;
    try {
      store = open({name:stores[group], siteID:QA_SITE_ID, token, consistency:"strong"});
      keys = await retry(() => listKeys(store), wait);
    } catch { throw new OperatorError("Cannot list QA store " + group + "."); }
    const count = Math.min(keys.length, limit - result.selected);
    const totals = {listed:keys.length, selected:count, passed:0, failed:0, events:0};
    result.stores[group] = totals;
    result.selected += count;
    let next = 0;
    async function worker() {
      while (next < count) {
        const key = keys[next++];
        let stage = "key";
        try {
          const prefix = group === "events" || group === "legacy" ? "events/" : "";
          const id = key.slice(prefix.length);
          if (!key.startsWith(prefix) || !/^[a-f0-9]{64}$/.test(id)) throw Error();
          stage = "read";
          const type = group === "avatars" ? "arrayBuffer" : "json";
          const data = await retry(() => store.get(key, {type}), wait);
          stage = "validate";
          const {events, bytes} = verified(group, data, id);
          if (client) {
            stage = "relay";
            if (bytes) {
              await retry(() => mode === "write" ? client.publishCrop(bytes, id) : client.checkCrop(bytes, id), wait);
            } else {
              for (const event of events) {
                await retry(() => mode === "write" ? client.publish(event) : client.check(event), wait);
              }
            }
          }
          totals.events += events?.length ?? 1;
          totals.passed++;
          result.passed++;
        } catch {
          totals.failed++;
          result.failed++;
          // Avoid printing raw keys, event IDs, uploaded data and provider errors.
          const ref = createHash("sha256").update(String(key)).digest("hex").slice(0,12);
          if (result.errors.length < 20) result.errors.push({group, stage, ref});
        }
      }
    }
    await Promise.all(Array.from({length:Math.min(count, 4)}, worker));
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await migrate(process.argv.slice(2), {env:process.env});
    console.log(JSON.stringify(result));
    if (result.failed) process.exitCode = 1;
  } catch (error) {
    console.error(error instanceof OperatorError ? error.message : "Cannot initialize the QA migration.");
    process.exitCode = 1;
  }
}
