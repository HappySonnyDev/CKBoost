import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {EventEmitter} from "node:events";
import {generateSecretKey,finalizeEvent} from "nostr-tools/pure";
import {qaRelays} from "./relay-client.mjs";

const signed = () => finalizeEvent({kind:1,content:"QA",created_at:1,tags:[]},generateSecretKey());
const keys = k => (k.endsWith("_A") ? "a" : "b").repeat(64);

function fixture() {
  const calls = [], a = new Map(), b = new Map();
  class Peer extends EventEmitter {
    constructor(url, options) {
      super();
      const [,node] = /^wss:\/\/ckboost-qa-relay-([ab])-qa\.up\.railway\.app\/$/.exec(url);
      assert.equal(options.followRedirects,false);
      assert.equal(options.headers.authorization,"Bearer "+node.repeat(64));
      this.db = node === "a" ? a : b;
      calls.push(node);
      queueMicrotask(() => this.emit(this.db.offline ? "close" : "open"));
    }
    send(data) {
      const [type,id,filter] = JSON.parse(data);
      const send = (...m) => this.emit("message",Buffer.from(JSON.stringify(m)),false);
      if (type === "EVENT") {
        if (!this.db.drop) this.db.set(id.id,id);
        send("OK",id.id,true,"");
      } else {
        const match = filter.ids ? this.db.get(filter.ids[0]) :
          [...this.db.values()].find(e => e.tags[0][1] === filter["#x"][0]);
        if (match) send("EVENT",id,match);
        send("EOSE",id);
      }
    }
    close() {this.emit("close");}
    terminate() {this.close();}
  }
  return {a,b,calls,client:qaRelays(keys,Peer)};
}

test("require two distinct credentials and approved hosts, no environment URLs", async () => {
  for (const invalid of [() => undefined, () => "0".repeat(64)]) assert.throws(() => qaRelays(invalid));
  const {client,calls}=fixture();
  await assert.rejects(client.read("wss://public.invalid/"));
  await assert.rejects(client.publish({...signed(),content:"wrong"}));
  assert.deepEqual(calls,[]);
  assert.equal(await client.read("0".repeat(64)),null);
  assert.deepEqual(calls,["a","b"]);
});

test("ACK without a verified copy is insufficient, read from a healthy peer and retry idempotently",async () => {
  const {client,a,b}=fixture(), event=signed();
  b.drop=true;
  await assert.rejects(client.publish(event));
  await assert.rejects(client.check(event));
  assert.equal((await client.read(event.id)).id,event.id);
  b.drop=false;
  await client.publish(event);
  await client.check(event);
  assert.equal(a.size,1);
  a.get(event.id).content="corrupt";
  await assert.rejects(client.check(event));
  assert.equal((await client.read(event.id)).content,"QA");
  b.offline=true;
  await assert.rejects(client.read(event.id));
  await assert.rejects(client.publish(event));
});

test("cropped bytes retain their digest through retries and single-copy repair",async () => {
  const {client,a,b}=fixture(),bytes=Buffer.from("synthetic transport fixture");
  const digest=createHash("sha256").update(bytes).digest("hex");
  await assert.rejects(client.publishCrop(bytes,"0".repeat(64)));
  await client.publishCrop(bytes,digest);
  a.clear();
  await assert.rejects(client.checkCrop(bytes,digest));
  await client.publishCrop(bytes,digest);
  await client.checkCrop(bytes,digest);
  assert.deepEqual(await client.readCrop(digest),bytes);
  assert.deepEqual([...a.keys()],[...b.keys()]);
  assert.equal(b.size,1);
});

test("social snapshot excludes moderation and replay fields and rejects older revisions", async () => {
  const {client,a,b}=fixture();
  const state={id:"0x"+"7".repeat(64),revision:1,likes:[],comments:[]};
  const id=await client.publishSocial({...state,blocked:["private"],receipts:["receipt"]});
  await client.checkSocial(state,id);
  assert.deepEqual(await client.readSocial(state,id),state);
  await assert.rejects(client.readSocial({...state,revision:2},id));
  for (const db of [a,b]) assert.doesNotMatch(JSON.stringify(db.get(id)),/private|receipt|blocked/);
});
