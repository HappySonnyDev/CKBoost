import assert from "node:assert/strict";
import {test} from "node:test";
import {runImport} from "./import-legacy.mjs";
import {legacyIds, legacyReference} from "./legacy.mjs";

// No real files, credentials, answers or network. The legacy validator has its
// own signature tests. Use minimal synthetic records to exercise Blob behavior.
function fixture() {
  const files = [], stores = [], reads = [], writes = [], events = new Map();
  const store = {
    async get(key, options) {
      reads.push({key, options});
      return structuredClone(events.get(key) ?? null);
    },
    async setJSON(key, event, options) {
      writes.push({key, options, priorReads: reads.length});
      if (events.has(key)) return {modified: false};
      events.set(key, structuredClone(event));
      return {modified: true};
    },
  };
  const io = {
    env: {NETLIFY_AUTH_TOKEN: "synthetic-token"},
    open(options) { stores.push(options); return store; },
    async read(url) {
      files.push(url.pathname);
      return JSON.stringify({id: url.pathname.split("/").pop().slice(0, -5)});
    },
    verify: (event, id) => event.id === id,
  };
  return {io, store, files, stores, reads, writes, events};
}

test("dry run is offline and reads only the pinned activity files by default", async () => {
  const {io, files, stores} = fixture();
  io.env = new Proxy({}, {get() { throw Error("Dry run accessed the environment"); }});
  assert.deepEqual(await runImport([], io), {mode: "dry-run", activities: 11, answers: 0});
  const root = new URL("../../../../../../outputs/qa-nostr-1229/", import.meta.url).pathname;
  assert.deepEqual(files, legacyIds.filter(id => legacyReference(id).type !== "submission")
    .map(id => root + "activities/" + id + ".json"));
  files.length = 0;
  assert.deepEqual(await runImport(["--include-answers", "--dry-run"], io),
    {mode: "dry-run", activities: 11, answers: 4});
  assert.equal(files.filter(path => path.startsWith(root + "local-only-answers/")).length, 4);
  assert.equal(stores.length, 0);
});

test("invalid options, wrong site and missing authorization never open a store", async () => {
  const {io, stores, files} = fixture();
  for (const flags of [["--write","--dry-run"], ["--write","--write"], ["--site=other"], ["--token"]]) {
    await assert.rejects(runImport(flags, io), /Usage/);
  }
  assert.equal(files.length, 0);
  for (const name of ["SITE_ID", "NETLIFY_SITE_ID"]) {
    await assert.rejects(runImport(["--write"], {...io, env: {...io.env, [name]: "other"}}), /dedicated QA/);
  }
  await assert.rejects(runImport(["--write"], {...io, env: {NETLIFY_AUTH_TOKEN: " "}}), /NETLIFY_AUTH_TOKEN/);
  assert.equal(stores.length, 0);
});

test("the real validator rejects synthetic records and the entire local batch is checked before access", async () => {
  const {io, stores} = fixture();
  await assert.rejects(runImport(["--write"], {...io, verify: undefined}), /invalid archive/);
  const read = url => url.pathname.endsWith(legacyIds.at(-1) + ".json") ? "untrusted-text" : io.read(url);
  await assert.rejects(runImport(["--write", "--include-answers"], {...io, read}),
    {message: "Missing or invalid archive event " + legacyIds.at(-1) + "."});
  assert.equal(stores.length, 0);
});

test("pins the site and store, preflights every key, creates only missing events and reads each one back", async () => {
  const {io, stores, writes, reads, events} = fixture();
  assert.deepEqual(await runImport(["--write"], io),
    {mode: "write", activities: 11, answers: 0, created: 11, unchanged: 0});
  assert.deepEqual(stores, [{siteID: "0666e979-ff70-45ab-8ad2-cc385406114b",
    name: "revamp-qa-legacy-events-v1", consistency: "strong", token: "synthetic-token"}]);
  assert.equal(writes[0].priorReads, 11);
  assert.deepEqual(reads.slice(0, 11), reads.slice(11));
  assert.ok(reads.every(r => r.options.type === "json"));
  for (const {key, options} of writes) {
    assert.deepEqual(options, {onlyIfNew: true});
    assert.equal(key, "events/" + events.get(key).id);
  }
  assert.deepEqual(await runImport(["--write", "--include-answers"], io),
    {mode: "write", activities: 11, answers: 4, created: 4, unchanged: 11});
  assert.deepEqual(await runImport(["--write", "--include-answers"], io),
    {mode: "write", activities: 11, answers: 4, created: 0, unchanged: 15});
  assert.equal(writes.length, 15);
});

test("an existing conflict or provider failure aborts before any writes without logging raw diagnostics", async () => {
  const {io, store, events, writes} = fixture();
  const id = legacyIds.at(-1);
  events.set("events/" + id, {id, unexpected: true});
  await assert.rejects(runImport(["--write", "--include-answers"], io), /Cannot verify stored/);
  store.get = () => { throw Error("untrusted-provider-diagnostic"); };
  await assert.rejects(runImport(["--write"], io),
    {message: "Cannot verify stored QA event " + legacyIds[0] + "."});
  assert.equal(writes.length, 0);
});

test("readback detects missing and conflicting inserts even when another writer won", async () => {
  const {io, store, events} = fixture();
  store.setJSON = async () => ({modified: true});
  await assert.rejects(runImport(["--write"], io), /Missing QA event after insert/);
  store.setJSON = async key => { events.set(key, {id:"wrong"}); return {modified:false}; };
  await assert.rejects(runImport(["--write"], io), /Cannot verify stored/);
  events.clear();
  store.setJSON = async (key, event) => { events.set(key, event); return {modified:false}; };
  assert.deepEqual(await runImport(["--write"], io),
    {mode: "write", activities: 11, answers: 0, created: 0, unchanged: 11});
});
