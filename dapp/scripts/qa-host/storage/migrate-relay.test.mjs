import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {finalizeEvent, generateSecretKey} from "nostr-tools/pure";
import {KIND, QA_PROTOCOL, SITE, tagsFor} from "./event.mjs";
import {LEGACY_STORE, QA_SITE_ID} from "./legacy-store.mjs";
import {migrate} from "./migrate-relay.mjs";

const env = {NETLIFY_AUTH_TOKEN:"secret-test-token"};
const wait = async () => {};
const events = "revamp-qa-public-events-v1", proposals = "revamp-qa-public-proposals-v1", avatars = "revamp-qa-avatar-v1";
const hash = "0x" + "1".repeat(64), created_at = 1650000000;
const signed = (content, tags = tagsFor(hash,"long_description",created_at * 1000), kind = KIND, key = generateSecretKey()) =>
  finalizeEvent({content, created_at, tags, kind},key);
const campaign = signed("Synthetic campaign.");
const entry = event => ["events/" + event.id, event];

function fixture(groups) {
  const opened = [], reads = [], calls = [];
  function open(config) {
    opened.push(config);
    const data = new Map(groups[config.name]);
    return {
      async *list(options) {
        assert.deepEqual(options, {paginate:true});
        for (const key of data.keys()) yield {blobs:[{key}]};
      },
      async get(key,{type}) {
        reads.push(key);
        assert.equal(type,config.name === avatars ? "arrayBuffer" : "json");
        return structuredClone(data.get(key));
      },
    };
  }
  const relays = () => ({
    publish(event) { calls.push(["publish",event.id,event.sig]); },
    check(event) { calls.push(["check",event.id,event.sig]); },
    publishCrop(bytes,id) { calls.push(["publishCrop",id,bytes]); },
    checkCrop(bytes,id) { calls.push(["checkCrop",id,bytes]); },
  });
  return {env,wait,open,relays,opened,reads,calls};
}

test("dry run pins the four public QA stores, walks all pages and never opens a relay", async () => {
  const f = fixture({[events]:[entry(campaign),entry(signed("Second page."))]});
  f.relays = () => assert.fail("relay contacted");
  const result = await migrate([], f);
  assert.equal(result.mode,"dry-run");
  assert.equal(result.passed,2);
  assert.equal(result.failed,0);
  assert.deepEqual(f.opened, [events,LEGACY_STORE,proposals,avatars].map(name =>
    ({name,siteID:QA_SITE_ID,token:env.NETLIFY_AUTH_TOKEN,consistency:"strong"})));
});

test("a canary selects one deterministic key across pages, preserving the original ID and signature", async () => {
  const all = [campaign,signed("Second page.")].sort((a,b) => b.id.localeCompare(a.id));
  const f = fixture({[events]:all.map(entry)});
  const result = await migrate(["--write","--limit=1"], f);
  assert.deepEqual(result.stores.events,{listed:2,selected:1,passed:1,failed:0,events:1});
  assert.equal(f.opened.length,1);
  assert.deepEqual(f.reads,[entry(all[1])[0]]);
  assert.deepEqual(f.calls,[["publish",all[1].id,all[1].sig]]);
});

test("proposal copies and checks use the original signed pair in dependency order", async () => {
  const key = generateSecretKey();
  const tags = [["origin",SITE],["protocol",QA_PROTOCOL],
    ["revision","0x0673ed0f54bb51f7f2a0d711e30206707d2d657eabb549d23618972fa00963f7"],["actor",hash],["draft",hash]];
  const comments = signed('{"comments":[],"blacklistedSenders":[]}',[["d","ckboost-qa-comments-0x"+"1".repeat(32)],...tags],KIND,key);
  const description = signed("Public proposal",[["e",comments.id],...tags],1,key);
  const f = fixture({[proposals]:[[description.id,{comments,description}]]});
  for (const mode of ["write","check"]) {
    const result = await migrate(["--"+mode,"--only=proposals"],f);
    assert.deepEqual(result.stores.proposals,{listed:1,selected:1,passed:1,failed:0,events:2});
    assert.deepEqual(f.calls.splice(0),[comments,description].map(e=>[mode === "write" ? "publish" : "check",e.id,e.sig]));
  }
});

test("avatar and comment images keep their SHA-256 reference and original bytes", async () => {
  // Synthetic white 256px JPEG, matching the QA crop fixture.
  const image = Buffer.concat([
    Buffer.from("/9j/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAEAAQADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAn/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AKpg","base64"),
    Buffer.alloc(383), Buffer.from([0x3f,0xff,0xd9]),
  ]);
  const id = createHash("sha256").update(image).digest("hex");
  const f = fixture({[avatars]:[[id,Uint8Array.from(image).buffer]]});
  for (const mode of ["write","check"]) {
    const result = await migrate(["--"+mode,"--only=avatars"],f);
    assert.equal(result.passed,1);
    assert.deepEqual(f.calls.splice(0),[[mode === "write" ? "publishCrop" : "checkCrop",id,image]]);
  }
});

test("reject malformed inputs, foreign sites and ambient SDK overrides before opening a store", async () => {
  const f = fixture({});
  for (const args of [["--only=toString"],["--only=social"],["--only=events","--only=legacy"],["--limit=0"],
    ["--check","--write"],["--dry-run","--write"],["--only=avatars","--write","--write"]]) {
    await assert.rejects(migrate(args,f),/migrate-relay/);
  }
  for (const override of [{SITE_ID:"foreign"},{NETLIFY_SITE_ID:"foreign"},{NETLIFY_BLOBS_CONTEXT:"other"},{NETLIFY_AUTH_TOKEN:""}]) {
    await assert.rejects(migrate(["--write"],{...f,env:{...env,...override}}),/QA/);
  }
  assert.equal(f.opened.length,0);
});

test("corrupt records, wrong namespaces and unpinned legacy events never reach either relay", async () => {
  const f = fixture({
    [LEGACY_STORE]:[entry(campaign)],
    [events]:[["unknown-key",campaign],entry({...campaign, content:"tampered"})],
    [avatars]:[[campaign.id,new ArrayBuffer(16)]],
  });
  const result = await migrate(["--write"],f);
  assert.equal(result.failed,4);
  assert.equal(result.passed,0);
  assert.equal(f.calls.length,0);
  assert.ok(!f.reads.includes("unknown-key"));
  for (const {ref} of result.errors) assert.match(ref,/^[a-f0-9]{12}$/);
  for (const sensitive of [campaign.id,"unknown-key","tampered",env.NETLIFY_AUTH_TOKEN]) {
    assert.ok(!JSON.stringify(result).includes(sensitive));
  }
});

test("retries pagination, reads and relay checks, surfacing persistent failure without raw diagnostics", async () => {
  let lists=0, reads=0, checks=0;
  const f = fixture({[events]:[entry(campaign)]});
  const open = f.open;
  f.open = config => {
    const store = open(config);
    return {
      async *list(opts) {
        yield* store.list(opts);
        if (++lists === 1) throw Error("failed on page 2");
      },
      async get(...args) {
        if (++reads === 1) throw Error("transient");
        return store.get(...args);
      },
    };
  };
  f.relays = () => ({check() { checks++; throw Error(env.NETLIFY_AUTH_TOKEN); }});
  const result = await migrate(["--only=events","--check"],f);
  assert.deepEqual([lists,reads,checks],[2,2,3]);
  assert.deepEqual([result.selected,result.failed,result.errors[0].stage],[1,1,"relay"]);
  assert.ok(!JSON.stringify(result).includes(env.NETLIFY_AUTH_TOKEN));
});
