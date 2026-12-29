import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {finalizeEvent, generateSecretKey} from "nostr-tools/pure";
import {ENDPOINT, KIND, QA_PROTOCOL, SITE, tagsFor} from "./event.mjs";
import {QA_SITE_ID} from "./legacy-store.mjs";
import {legacyIds} from "./legacy.mjs";
import {serve} from "./function.mjs";
import {serveAvatar} from "./avatar.mjs";
import {serveProposal} from "./proposal.mjs";

const ctx = {site:{id:QA_SITE_ID}, deploy:{context:"production"}};
const post = (url, body) => new Request(url, {
  method:"POST", headers:{origin:SITE, "content-type":"application/json"}, body:JSON.stringify(body),
});
const source = res => res.headers.get("x-qa-storage");
const offline = () => { throw Error("private diagnostic"); };
const hash = "0x" + "1".repeat(64);

function fixture() {
  const blobs = new Map(), events = new Map(), calls = [];
  const save = async (id, value) => {
    calls.push("backup");
    if (blobs.has(id)) return {modified:false};
    blobs.set(id, structuredClone(value));
    return {modified:true};
  };
  const backup = {
    setJSON:save, set:save,
    get:async id => blobs.get(id),
    getMetadata:async id => blobs.has(id) ? {etag:"test"} : null,
  };
  const client = {
    async publish(event) {
      calls.push(event.id);
      events.set(event.id, structuredClone(event));
    },
    read:async id => events.get(id) ?? null,
    async publishCrop(bytes, digest) {
      calls.push(digest);
      events.set(digest, Buffer.from(bytes));
    },
    readCrop:async digest => events.get(digest) ?? null,
  };
  return {blobs, events, calls, backup, client};
}

function description() {
  const now = Date.now();
  return finalizeEvent({kind:KIND, created_at:Math.floor(now/1000),
    tags:tagsFor(hash,"long_description",now), content:"Public QA fixture"}, generateSecretKey());
}

test("campaign reads prefer verified relay data and respect the archive allowlist during fallback", async () => {
  const {events, calls, backup, client, blobs} = fixture();
  const event = description(), url = SITE + ENDPOINT + "?id=" + event.id;
  const run = req => serve(req, ctx, () => backup, offline, () => client);
  assert.equal((await run(post(url, event))).status, 201);
  assert.deepEqual(calls, [event.id, "backup"]);
  const read = () => run(new Request(url));
  assert.equal(source(await read()), "relay");
  events.set(event.id, {...event, content:"tampered"});
  const fallback = await read();
  assert.equal(source(fallback), "blobs");
  assert.equal((await fallback.json()).content, event.content);
  client.read = offline;
  assert.equal(source(await read()), "blobs");
  blobs.clear();
  const id = legacyIds[0], archive = new Map();
  const archived = () => serve(new Request(SITE + ENDPOINT + "?id=" + id),
    ctx, offline, () => archive, () => client);
  assert.equal((await archived()).status, 404);
  archive.set("events/" + id, event);
  assert.equal((await archived()).status, 502);
});

test("write errors cannot leak relay credentials or signal success without the backup", async () => {
  const event = description(), url = SITE + ENDPOINT + "?id=" + event.id;
  const {backup, client, calls} = fixture();
  for (const [open, connect] of [
    [() => backup, offline],
    [() => backup, () => ({publish:offline})],
    [offline, () => client],
  ]) {
    const res = await serve(post(url,event), ctx, open, offline, connect);
    assert.equal(res.status, 503);
    assert.doesNotMatch(await res.text(), /private diagnostic/);
  }
  assert.deepEqual(calls, [event.id]);
});

function pair() {
  const key = generateSecretKey(), created_at = Math.floor(Date.now()/1000);
  const tags = [["origin",SITE], ["protocol",QA_PROTOCOL],
    ["revision","0x0673ed0f54bb51f7f2a0d711e30206707d2d657eabb549d23618972fa00963f7"],
    ["actor",hash], ["draft",hash]];
  const comments = finalizeEvent({kind:KIND, created_at,
    tags:[["d", "ckboost-qa-comments-0x" + "2".repeat(32)], ...tags],
    content:'{"comments":[],"blacklistedSenders":[]}'}, key);
  const description = finalizeEvent({kind:1, created_at, tags:[["e",comments.id], ...tags],
    content:"QA proposal fixture"}, key);
  return {comments, description};
}

test("a proposal is only recoverable after both events and their immutable backup commit", async () => {
  const {events, calls, backup, client, blobs} = fixture();
  const data = pair(), id = data.description.id;
  const url = SITE + "/.netlify/functions/qa-proposal?id=" + id;
  const run = req => serveProposal(req, ctx, () => backup, () => client);
  const read = () => run(new Request(url));
  const publish = client.publish;
  client.publish = async event => {
    await publish(event);
    if (event.id === id) offline(); // one node may have accepted the last event
  };
  assert.equal((await run(post(url,data))).status, 503);
  assert.equal(blobs.size, 0);
  assert.equal((await read()).status, 404);
  client.publish = publish;
  calls.length = 0;
  assert.equal((await run(post(url,data))).status, 201);
  assert.deepEqual(calls, [data.comments.id, id, "backup"]);
  assert.equal(source(await read()), "relay");
  events.set(data.comments.id, pair().comments);
  assert.equal(source(await read()), "blobs");
  client.read = offline;
  const recovered = await read();
  assert.equal((await recovered.json()).comments.id, data.comments.id);
  blobs.get(id).description.content = "corrupt";
  assert.equal((await read()).status, 404);
  assert.equal((await run(post(url,data))).status, 503);
});

// Synthetic 256x256 baseline JPEG.
const image = Buffer.concat([
  Buffer.from("/9j/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAEAAQADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAn/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AKpg","base64"),
  Buffer.alloc(383), Buffer.from([0x3f,0xff,0xd9]),
]);
const digest = createHash("sha256").update(image).digest("hex");
const avatarUrl = SITE + "/revamp/qa/avatar/" + digest;
const headers = {"sec-fetch-site":"same-origin"};
const put = bytes => new Request(avatarUrl, {method:"PUT", body:bytes, headers:{
  ...headers, origin:SITE, "content-type":"image/jpeg", "x-qa-publish-avatar":"public-crop-v1",
}});

test("avatar writes require both relays and all fallbacks repeat the JPEG and digest checks", async () => {
  const {client, backup, blobs, events, calls} = fixture();
  const run = req => serveAvatar(req,ctx,() => backup,() => client);
  const read = () => run(new Request(avatarUrl,{headers}));
  const publish = client.publishCrop;
  client.publishCrop = offline;
  assert.equal((await run(put(image))).status, 503);
  assert.equal(blobs.size, 0);
  client.publishCrop = publish;
  assert.equal((await run(put(image))).status, 204);
  assert.deepEqual(calls, [digest, "backup"]);
  assert.equal(source(await read()), "relay");
  events.set(digest, Buffer.alloc(32));
  const res = await read();
  assert.equal(source(res), "blobs");
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), image);
  client.readCrop = offline;
  blobs.set(digest, Buffer.alloc(32));
  assert.equal((await read()).status, 404);
});

test("scope and upload validation run before opening any relay", async () => {
  let count = 0;
  const touched = () => { count++; offline(); };
  const invalid = {...description(), content:"different"}, data = pair();
  data.comments.sig = "0".repeat(128);
  const url = SITE + ENDPOINT + "?id=" + invalid.id;
  assert.equal((await serve(post(url,invalid),ctx,touched,touched,touched)).status,422);
  assert.equal((await serve(new Request(url),{site:{id:"other"}},touched,touched,touched)).status,404);
  assert.equal((await serveAvatar(put(Buffer.alloc(32)),ctx,touched,touched)).status,400);
  assert.equal((await serveProposal(post(SITE + "/.netlify/functions/qa-proposal?id=" +
    data.description.id,data),ctx,touched,touched)).status,422);
  assert.equal(count,0);
});
