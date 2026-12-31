import {test} from "node:test";
import assert from "node:assert/strict";
import {finalizeEvent, generateSecretKey} from "nostr-tools/pure";
import {neventEncode} from "nostr-tools/nip19";
import {ENDPOINT, KIND, MAX_BYTES, SITE, tagsFor, validEvent} from "./event.mjs";
import {serve} from "./function.mjs";
import {legacyIds} from "./legacy.mjs";
import {fetchNeventWithCache, upload, useNostr, useNostrFetch} from "./client.mjs";

const campaignTypeId = "0x" + "1".repeat(64);
const context = {site: {id: "0666e979-ff70-45ab-8ad2-cc385406114b"}, deploy: {context: "production"}};
const make = (content = "<p>Public test</p>", time = Date.now(), tags = tagsFor(campaignTypeId, "long_description", time)) =>
  finalizeEvent({kind: KIND, created_at: Math.floor(time / 1000), tags, content}, generateSecretKey());
function localStore() {
  const entries = new Map();
  return {
    entries, get: async key => entries.get(key),
    async setJSON(key, event, options) {
      assert.deepEqual(options, {onlyIfNew:true});
      if (entries.has(key)) return {modified: false};
      entries.set(key, structuredClone(event));
      return {modified: true};
    },
  };
}
const url = id => SITE + ENDPOINT + "?id=" + id;
const post = (event, origin = SITE) => new Request(url(event.id), {
  method:"POST", headers:{origin,"content-type":"application/json"}, body: JSON.stringify(event),
});

test("exact immutable lookup, including duplicate POST and corrupt stored event", async () => {
  const store = localStore(), event = make(), read = () => serve(new Request(url(event.id)), context, () => store);
  assert.equal((await read()).status, 404);
  for (const status of [201,200]) assert.equal((await serve(post(event), context, () => store)).status, status);
  assert.equal(store.entries.size, 1);
  const result = await read();
  assert.equal(result.status, 200);
  assert.equal((await result.json()).content, event.content);
  store.entries.get("events/" + event.id).content = "tampered";
  assert.equal((await read()).status, 502);
});

test("historical IDs select a read-only archive on this QA site only", async () => {
  const live = localStore(), archive = localStore(), id = legacyIds[0], event = make();
  let reads = 0;
  const run = (request, ctx = context) => serve(request, ctx, () => live, () => {reads++; return archive;});
  const read = () => new Request(url(id));
  assert.equal((await run(read(), {site:{id:"other"}})).status, 404);
  assert.equal((await run(read(), {...context,deploy:{context:"deploy-preview"}})).status, 404);
  assert.equal((await run(new Request(url(event.id)))).status, 404);
  assert.equal((await run(post({...event,id}))).status, 422);
  assert.equal(reads, 0);
  assert.equal((await run(read())).status, 404);
  archive.entries.set("events/" + id, event);
  assert.equal((await run(read())).status, 502);
  assert.equal(reads, 2);
  assert.equal(live.entries.size, 0);
});

test("invalid requests never access the store", async () => {
  const event = make();
  let touched = false;
  const run = async (request, ctx = context) => (await serve(request, ctx, () => { touched = true; })).status;
  assert.equal(await run(post(event), {site:{id:"other"}}), 404);
  assert.equal(await run(post(event), {...context, deploy:{context:"deploy-preview"}}), 404);
  assert.equal(await run(new Request(url(event.id).replace(SITE, "https://other.invalid"))), 404);
  assert.equal(await run(post(event, "https://other.invalid")), 403);
  assert.equal(await run(new Request(SITE + ENDPOINT)), 400);
  assert.equal(await run(new Request(url(event.id) + "&list=true")), 400);
  assert.equal(await run(new Request(url(event.id), {method:"DELETE"})), 405);
  assert.equal(await run(post({...event,content:"tampered"})), 422);
  assert.equal(await run(post({...event,sig:"a".repeat(128)})), 422);
  assert.equal(await run(post({...event,extra:true})), 422);
  assert.equal(await run(post(make("stale", Date.now() - 700_000))), 422);
  assert.equal(await run(post(make("<script>bad</script>"))), 422);
  assert.equal(await run(post(make("a".repeat(193 * 1024)))), 422);
  assert.equal(await run(post({...event,content:"a".repeat(MAX_BYTES)})), 413);
  const now = Date.now(), tags = tagsFor(campaignTypeId, "long_description", now);
  tags[5][1] = campaignTypeId;
  assert.equal(await run(post(make("wrong scope", now, tags))), 422);
  assert.equal(touched, false);
});

test("browser and function round-trip without a wallet, remote relay or private address", async t => {
  const store = localStore();
  globalThis.location = {origin:SITE};
  globalThis.window = {confirm: () => false};
  t.after(() => { delete globalThis.location; delete globalThis.window; });
  const mock = t.mock.method(globalThis, "fetch", async (path, init) => {
    assert.match(path, /^\/\.netlify\/functions\/qa-content\?id=[a-f0-9]{64}$/);
    assert.equal(init.redirect, "error");
    const request = new Request(SITE + path, init);
    request.headers.set("origin", SITE);
    return serve(request, context, () => store);
  });
  const submission = {
    campaignTypeId, questId: 1, userAddress: "not-shared",
    content: JSON.stringify({format:"json", version:"1.0", timestamp:Date.now(), subtasks:[{title:"Task", response:"Test"}]}),
  };
  await assert.rejects(upload(submission,"submission"), /cancelled/);
  await assert.rejects(upload({...submission,content:"ckboost-file"},"submission"), /Attachments/);
  assert.equal(mock.mock.callCount(), 0);
  globalThis.window.confirm = () => true;
  const quest = JSON.stringify({format:"ckboost-campaign-quest-content",version:1,quest_id:1,
    metadata:{title:"Test",short_description:"",long_description:"",requirements:"",difficulty:1,time_estimate:"30"},
    sub_tasks:[{id:1,title:"Task",type:"Text",description:"",proof_required:"",required_response:true}]});
  const cover = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
  submission.content = JSON.stringify({format:"json",version:"1.0",timestamp:Date.now(),
    subtasks:[{title:"Proof",response:`<p><img src="${cover}" alt="Test"></p>`}]});
  const draft = {campaignTypeId:"draft-"+crypto.randomUUID()};
  for (const [type,input] of [
    ["submission",submission], ["quest_content",{...draft,metadata:{quest_id:"1"},content:quest}],
    ["cover_image",{...draft,content:cover}], ["long_description",{...draft,content:"<p>Test</p>"}],
  ]) {
    const {neventId,event} = await upload(input, type);
    assert.equal(validEvent(event,event.id), true);
    assert(!JSON.stringify(event).includes("not-shared"));
    assert.equal((await useNostrFetch().fetchSubmission(neventId)).content, input.content);
    assert.equal((await useNostr().nostr.query([{kinds:[KIND],ids:[event.id]}]))[0].content,input.content);
    const foreign = neventEncode({id:event.id, relays:["wss://untrusted.invalid"]});
    await assert.rejects(fetchNeventWithCache({neventId:foreign}), /relay hints/);
  }
  assert.equal(mock.mock.callCount(),16);
});

test("only legacy campaign descriptions can ignore relay hints, using a verified same-site GET", async t => {
  const event = make(), store = localStore();
  const relays = Array.from({length: 4}, (_, i) => "wss://untrusted-" + i + ".invalid");
  const neventId = neventEncode({id:event.id, relays});
  const read = (ref = neventId) => fetchNeventWithCache({neventId: ref, campaignDescription:true});
  globalThis.location = {origin:SITE};
  t.after(() => { delete globalThis.location; });
  let response;
  const mock = t.mock.method(globalThis, "fetch", async (path, init) => {
    assert.equal(path, ENDPOINT + "?id=" + event.id);
    assert.equal(init.method, "GET");
    assert.equal(init.mode, "same-origin");
    assert.equal(init.redirect, "error");
    return response ?? serve(new Request(SITE + path, init), context, () => store);
  });
  await assert.rejects(fetchNeventWithCache({neventId}), /Unsupported/);
  await assert.rejects(read(neventEncode({id:event.id, relays, kind:1})), /relay hints/);
  assert.equal(mock.mock.callCount(), 0);
  await assert.rejects(read(), {code:"QA_LEGACY_DESCRIPTION_MISSING"});
  const retryable = err => err.code !== "QA_LEGACY_DESCRIPTION_MISSING";
  await assert.rejects(read(neventEncode({id:event.id})), retryable);
  response = new Response("Not found", {status:404});
  await assert.rejects(read(), retryable);
  response = Response.json({error:"QA content unavailable."}, {status:503});
  await assert.rejects(read(), retryable);
  response = Response.json({...event,content:"tampered"});
  await assert.rejects(read(), /signature or ID/);
  response = undefined;
  store.entries.set("events/" + event.id, event);
  await assert.rejects(read(neventEncode({id:event.id, relays, author:"0".repeat(64)})), /does not match/);
  const loaded = await read();
  assert.equal(loaded.event.content, event.content);
  assert.deepEqual(loaded.advertisedRelays, []);
  assert.deepEqual(loaded.relayAttempts, []);
  assert.equal(mock.mock.callCount(), 7);
});

test("answers allow bounded pasted raster images but no arbitrary files or SVG", async () => {
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
  const answer = response => {
    const time = Date.now();
    const event=make(JSON.stringify({format:"json",version:"1.0",timestamp:time,subtasks:[{title:"Proof",response}]}),
      time,tagsFor(campaignTypeId,"submission",time,1));
    return validEvent(event,event.id);
  };
  assert.equal(answer(`<p><img src="${png}" alt="Proof"></p>`), true);
  for (const value of [png,"<img src='data:image/svg+xml;base64,YQ=='>",'<img src="data:image/png;base64,YQ==">',`<img src="${png}">${png}`, "ckboost-file"]) {
    assert.equal(answer(value), false);
  }
});
