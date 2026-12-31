// Run with Node 22 + Bun on PATH (or set BUN_BIN). No network outside
// loopback, real Railway credentials, public relay, or live volume required.
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {createHash, randomBytes} from "node:crypto";
import {once} from "node:events";
import {mkdir, mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {createServer} from "node:net";
import {dirname, join} from "node:path";
import {test} from "node:test";
import {setTimeout as delay} from "node:timers/promises";
import {fileURLToPath} from "node:url";
import {finalizeEvent, generateSecretKey} from "nostr-tools/pure";
import WebSocket from "ws";

const here = dirname(fileURLToPath(import.meta.url));
const bun = process.env.BUN_BIN || "bun";
const token = randomBytes(32).toString("hex");
const sign = (kind, content, tags) =>
  finalizeEvent({kind, content, tags, created_at:1700000000},generateSecretKey());

async function fixture(t) {
  const parent = join(here,"node_modules");
  await mkdir(parent,{recursive:true});
  const cwd = await mkdtemp(join(parent,"relay-test-"));
  const packageJson = JSON.parse(await readFile(join(here,"../../node_modules/nostr-tools/package.json"),"utf8"));
  // Railway resolves versioned imports. Use the same locked package offline.
  const source = await readFile(join(here,"relay.ts"),"utf8");
  const dependency = '"nostr-tools@' + packageJson.version + '"';
  assert.ok(source.includes(dependency));
  assert.ok(source.includes('hostname:"0.0.0.0"'));
  await writeFile(join(cwd,"index.tsx"),source.replace(dependency,'"nostr-tools"')
    .replace('hostname:"0.0.0.0"','hostname:"127.0.0.1"')
    .replace('"/data/relay.sqlite"','"./relay.sqlite"'));
  const temp = createServer().listen(0,"127.0.0.1");
  await once(temp,"listening");
  const port = temp.address().port;
  await new Promise(resolve=>temp.close(resolve));
  const host = "127.0.0.1:"+port;
  let child;
  const sockets = new Set();
  async function stop() {
    for (const ws of sockets) ws.terminate();
    sockets.clear();
    if (child && child.exitCode === null && child.signalCode === null) {
      const exited = once(child,"exit");
      child.kill();
      await exited;
    }
  }
  t.after(async()=>{ await stop(); await rm(cwd,{recursive:true,force:true}); });
  async function start(overrides={}) {
    child = spawn(bun,["index.tsx"],{cwd, stdio:"ignore", env:{
      PATH:process.env.PATH, RAILWAY_VOLUME_MOUNT_PATH:"/data",
      QA_RELAY_TOKEN:token, PORT:String(port), ...overrides,
    }});
    await once(child,"spawn");
    for (let n=0;n<150;n++) {
      if (child.exitCode !== null) return false;
      const res = await fetch("http://"+host+"/health").catch(()=>null);
      if (res) {
        assert.equal(res.status,200);
        assert.deepEqual(await res.json(),{ok:true});
        return true;
      }
      await delay(20);
    }
    throw Error("Relay failed to become ready");
  }
  async function connect(password=token) {
    const ws = new WebSocket("ws://"+host+"/",{headers:password ? {authorization:"Bearer "+password} : {}});
    sockets.add(ws);
    const pending = [], queue = [];
    ws.on("message",raw=>{
      const msg = JSON.parse(raw);
      if (pending.length) pending.shift()(msg);
      else queue.push(msg);
    });
    await once(ws,"open");
    return {
      send(...msg) { ws.send(JSON.stringify(msg)); },
      next() { return queue.length ? Promise.resolve(queue.shift()) : new Promise(resolve=>pending.push(resolve)); },
    };
  }
  return {start, stop, connect};
}

test("isolated relay validates signed events, limits queries and survives a restart", {timeout:30000}, async t=>{
  const relay = await fixture(t);
  assert.equal(await relay.start({RAILWAY_VOLUME_MOUNT_PATH:""}),false);
  assert.equal(await relay.start({QA_RELAY_TOKEN:""}),false);
  assert.equal(await relay.start(),true);
  await assert.rejects(relay.connect(""),/403/);
  await assert.rejects(relay.connect("0".repeat(64)),/403/);
  const a = await relay.connect(), b = await relay.connect();
  const event = sign(30078,"a".repeat(3*1024*1024-1024),[["d","test"]]);
  for (const f of [{},{ids:[event.id.slice(0,8)]},{ids:[event.id,event.id]},{kinds:[1]},{"#x":[event.id]}]) {
    a.send("REQ","broad",f);
    assert.deepEqual((await a.next()).slice(0,2),["CLOSED","broad"]);
  }
  b.send("REQ","watch",{ids:[event.id]});
  assert.deepEqual(await b.next(),["EOSE","watch"]);
  a.send("EVENT",{...event,content:"tampered"});
  assert.deepEqual((await a.next()).slice(0,3),["OK",event.id,false]);
  a.send("EVENT",event);
  assert.deepEqual((await a.next()).slice(0,3),["OK",event.id,true]);
  assert.deepEqual(await b.next(),["EVENT","watch",JSON.parse(JSON.stringify(event))]);
  b.send("CLOSE","watch");
  a.send("EVENT",event);
  assert.deepEqual(await a.next(),["OK",event.id,true,"duplicate: stored"]);
  const bytes = Buffer.from([255,216,255,217]);
  const digest = createHash("sha256").update(bytes).digest("hex");
  const image = "data:image/jpeg;base64,"+bytes.toString("base64");
  const avatar = sign(1063,image,[["x",digest]]);
  const proposal = sign(1,"proposal",[]);
  const wrongHash = sign(1063,image,[["x","0".repeat(64)]]);
  for (const [e,ok] of [[wrongHash,false],[avatar,true],[proposal,true]]) {
    a.send("EVENT",e);
    assert.deepEqual((await a.next()).slice(0,3),["OK",e.id,ok]);
  }
  await relay.stop();
  assert.equal(await relay.start(),true);
  const reader = await relay.connect();
  for (const [f,e] of [
    [{ids:[event.id],kinds:[30078]},event],
    [{ids:[proposal.id]},proposal],
    [{"#x":[digest],kinds:[1063],limit:1},avatar],
  ]) {
    reader.send("REQ","stored",f);
    assert.deepEqual(await reader.next(),["EVENT","stored",JSON.parse(JSON.stringify(e))]);
    assert.deepEqual(await reader.next(),["EOSE","stored"]);
  }
  reader.send("REQ","mismatch",{ids:[event.id],kinds:[1]});
  assert.deepEqual(await reader.next(),["EOSE","mismatch"]);
});
