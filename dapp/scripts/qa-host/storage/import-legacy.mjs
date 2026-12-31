// Local operator CLI only. Never import this file from the QA runtime or a function.
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {isDeepStrictEqual} from "node:util";
import {getStore} from "@netlify/blobs";
import {site} from "../release-scope.mjs";
import {MAX_BYTES} from "./event.mjs";
import {legacyIds, legacyReference, validLegacyEvent} from "./legacy.mjs";
import {LEGACY_STORE, QA_SITE_ID} from "./legacy-store.mjs";

const dapp = new URL("../../../", import.meta.url);
const archive = new URL("../../../outputs/qa-nostr-1229/", dapp);
const flags = ["--write", "--dry-run", "--include-answers"];

// Keep native JSON parser errors, local paths and provider diagnostics out of logs.
async function checked(message, operation) {
  try { return await operation(); }
  catch { throw Error(message); }
}

// Tests inject in-memory files and a store. Only the CLI supplies a real Blob client.
export async function runImport(args, {env, open, read = readFile, verify = validLegacyEvent}) {
  const write = args.includes("--write");
  if (new Set(args).size !== args.length || args.some(flag => !flags.includes(flag)) ||
      (write && args.includes("--dry-run"))) {
    throw Error("Usage: node storage/import-legacy.mjs [--dry-run | --write] [--include-answers]");
  }
  const batch = [];
  let answers = 0;
  for (const id of legacyIds) {
    const ref = legacyReference(id);
    if (!ref) throw Error("The current QA protocol does not match the archive.");
    const answer = ref.type === "submission";
    if (answer && !args.includes("--include-answers")) continue;
    const folder = answer ? "local-only-answers" : "activities";
    const event = await checked(`Missing or invalid archive event ${id}.`, async () => {
      const raw = await read(new URL(`${folder}/${id}.json`, archive), "utf8");
      if (Buffer.byteLength(raw) > MAX_BYTES) throw Error();
      const parsed = JSON.parse(raw);
      if (!verify(parsed, id)) throw Error();
      return parsed;
    });
    if (answer) answers++;
    batch.push({id, key: "events/" + id, event});
  }
  const counts = {activities: batch.length - answers, answers};
  if (!write) return {mode: "dry-run", ...counts};

  if (QA_SITE_ID !== site || [env.SITE_ID, env.NETLIFY_SITE_ID].some(id => id && id !== QA_SITE_ID)) {
    throw Error("Refusing to import outside the dedicated QA site.");
  }
  const token = env.NETLIFY_AUTH_TOKEN?.trim();
  if (!token) throw Error("The --write option requires NETLIFY_AUTH_TOKEN.");
  const store = await checked("Cannot open the QA archive store.", () =>
    open({name: LEGACY_STORE, siteID: QA_SITE_ID, token, consistency: "strong"}));

  async function matches({id, key, event}) {
    return checked(`Cannot verify stored QA event ${id}.`, async () => {
      const saved = await store.get(key, {type: "json"});
      if (saved === null) return false;
      if (!verify(saved, id) || !isDeepStrictEqual(saved, event)) throw Error();
      return true;
    });
  }

  // Detect existing conflicts across the whole batch before the first write.
  const missing = [];
  for (const record of batch) if (!await matches(record)) missing.push(record);
  let created = 0;
  for (const record of missing) {
    const {id, key, event} = record;
    const result = await checked(`Cannot insert QA event ${id}.`, () =>
      store.setJSON(key, event, {onlyIfNew: true}));
    // Another writer may have won the race. Always verify its copy as well.
    if (!await matches(record)) throw Error(`Missing QA event after insert ${id}.`);
    if (result.modified) created++;
  }
  return {mode: "write", ...counts, created, unchanged: batch.length - created};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await runImport(process.argv.slice(2), {env: process.env, open: getStore});
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
