import {test} from "node:test";
import assert from "node:assert/strict";
import {QA_SITE_ID} from "./legacy-store.mjs";
import {SOCIAL_PROTOCOL} from "./social-schema.mjs";
import {migrateSocial} from "./migrate-social.mjs";

const prefix = SOCIAL_PROTOCOL + "/";
const id = "0x" + "1".repeat(64), actor = "0x" + "2".repeat(64), pointer = "3".repeat(64);
const env = {NETLIFY_AUTH_TOKEN:"mock-token"};
const snapshot = {
  id,likes:[{actor,at:1}],comments:[{actor,at:2,id:"a".repeat(32),text:"Public comment."}],revision:3,
};
function record() {
  return {
    etag:"first", metadata:{existing:"private"},
    data:{
      state:{...structuredClone(snapshot),blocked:["0x"+"b".repeat(64)]},
      receipts:[{nonce:"c".repeat(32),digest:"d".repeat(64),expires:1000}],
    },
  };
}
function fixture() {
  const rows = new Map([[prefix+id,record()]]), sent = [], checked = [], writes = [], reads = [];
  const store = {
    async *list(options) {
      assert.deepEqual(options,{prefix,paginate:true});
      for (const key of rows.keys()) yield {blobs:[{key}]};
    },
    async getWithMetadata(key,options) {
      assert.deepEqual(options,{type:"json"});
      reads.push(key);
      return structuredClone(rows.get(key));
    },
    async setJSON(key,data,options) {
      writes.push({key,data,options});
      if (options.onlyIfMatch !== rows.get(key).etag) return {modified:false};
      rows.set(key,structuredClone({data,metadata:options.metadata,etag:"second"}));
      return {modified:true};
    },
  };
  const client = {
    async publishSocial(...args) { sent.push(args); return pointer; },
    async checkSocial(...args) { checked.push(args); },
  };
  return {
    env, rows, sent, checked, writes, reads, store, client, relays:() => client,
    open(config) {
      assert.deepEqual(config,{siteID:QA_SITE_ID,token:env.NETLIFY_AUTH_TOKEN,name:"revamp-qa-tipping-social-v1",consistency:"strong"});
      return store;
    },
  };
}

test("dry run walks all pages without relay access and check never repairs a missing pointer", async () => {
  const f = fixture();
  const second = record();
  second.data.state.id = actor;
  second.metadata.qaRelayEventId = pointer;
  f.rows.set(prefix+actor,second);
  const dry = await migrateSocial([],{...f,relays:()=>assert.fail("relay contacted")});
  assert.deepEqual(dry,{listed:2,existing:1,missing:1,written:0,verified:0,conflicts:0,failed:0});
  const checked = await migrateSocial(["--check"],f);
  assert.equal(checked.failed,1);
  assert.equal(checked.verified,1);
  assert.deepEqual(f.checked,[[{...snapshot,id:actor},pointer]]);
  assert.deepEqual([f.writes.length,f.sent.length],[0,0]);
});

test("publish only public fields and preserve the original document, metadata and existing pointer", async () => {
  const f = fixture();
  const first = await migrateSocial(["--write"],f);
  assert.deepEqual(first,{listed:1,existing:0,missing:1,written:1,verified:1,conflicts:0,failed:0});
  const {data,metadata,etag} = record();
  assert.deepEqual(f.writes,[{key:prefix+id,data,options:{onlyIfMatch:etag,metadata:{...metadata,qaRelayEventId:pointer}}}]);
  assert.equal(f.reads.length,3);
  for (const mode of ["--write","--check"]) {
    const result = await migrateSocial([mode],f);
    assert.deepEqual(result,{listed:1,existing:1,missing:0,written:0,verified:1,conflicts:0,failed:0});
  }
  assert.deepEqual(f.sent,[[snapshot]]);
  assert.deepEqual(f.checked,Array(3).fill([snapshot,pointer]));
  assert.equal(f.writes.length,1);
});

test("stale ETag or concurrently added pointer stops the migration without overwriting", async () => {
  const f = fixture();
  f.store.setJSON = async () => ({modified:false});
  const conflict = await migrateSocial(["--write"],f);
  assert.equal(conflict.conflicts,1);
  assert.equal(conflict.failed,1);
  assert.deepEqual(f.rows.get(prefix+id),record());
  const g = fixture();
  g.client.publishSocial = async () => {
    g.rows.get(prefix+id).metadata.qaRelayEventId = "9".repeat(64);
    return pointer;
  };
  const race = await migrateSocial(["--write"],g);
  assert.equal(race.conflicts,1);
  assert.equal(g.writes.length,0);
});

test("wrong site, mode, protocol, key, malformed state, metadata or ETag fails closed", async () => {
  const f = fixture();
  await assert.rejects(migrateSocial(["--check","--write"],f));
  await assert.rejects(migrateSocial(["--write"],{...f,env:{...env,SITE_ID:"foreign"}}));
  for (const key of ["other/"+id,prefix+"private",prefix+id+"/other"]) {
    f.rows.set(key,record());
    await assert.rejects(migrateSocial(["--write"],f));
    f.rows.delete(key);
  }
  assert.equal(f.reads.length,0);
  for (const corrupt of [
    r=>r.data.state.id=actor, r=>r.data.state.comments[0].private="bad",
    r=>r.metadata.qaRelayEventId="", r=>r.etag="*", r=>r.etag="", r=>r.data.receipts=null,
  ]) {
    const bad = record();
    corrupt(bad);
    f.rows.set(prefix+id,bad);
    assert.equal((await migrateSocial(["--write"],f)).failed,1);
  }
  assert.equal(f.sent.length+f.writes.length,0);
});

test("verify the saved pointer, preserved document and both remote copies before reporting success", async () => {
  for (const fail of ["pointer","data","relay","publish"]) {
    const f = fixture();
    const save = f.store.setJSON;
    f.store.setJSON = async (...args) => {
      const saved = await save(...args);
      if (fail === "pointer") delete f.rows.get(prefix+id).metadata.qaRelayEventId;
      if (fail === "data") f.rows.get(prefix+id).data.receipts = [];
      return saved;
    };
    if (fail === "relay") f.client.checkSocial = async () => { throw Error("secret diagnostic"); };
    if (fail === "publish") f.client.publishSocial = async () => "invalid";
    const result = await migrateSocial(["--write"],f);
    assert.equal(result.verified,0);
    assert.equal(result.failed,1);
    assert.ok(Object.values(result).every(Number.isInteger));
    if (fail === "publish") assert.equal(f.writes.length,0);
  }
});
