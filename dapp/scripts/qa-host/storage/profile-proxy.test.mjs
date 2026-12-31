import {test} from "node:test";
import assert from "node:assert/strict";
import profile from "../profile-proxy.mjs";

const origin = "https://ckboost-revamp-qa.netlify.app";
const endpoint = origin + "/api/qa/profile-signer";
const context = {site:{id:"0666e979-ff70-45ab-8ad2-cc385406114b"}, deploy:{context:"production"}};
const post = (body, extra = {}) => new Request(endpoint,{method:"POST",body,
  headers:{origin,"content-type":"application/json","sec-fetch-site":"same-origin",...extra}});

test("the branch proxy rejects other sites, previews and cross-origin requests before forwarding",async t=>{
  const upstream=t.mock.method(globalThis,"fetch",async()=>{throw Error("unexpected request");});
  assert.equal((await profile(new Request(endpoint),{})).status,404);
  assert.equal((await profile(new Request(endpoint),{...context,deploy:{context:"deploy-preview"}})).status,404);
  assert.equal((await profile(new Request(endpoint+"?other=1"),context)).status,404);
  assert.equal((await profile(post("{}",{origin:"https://other.invalid"}),context)).status,403);
  assert.equal((await profile(post("{}",{"sec-fetch-site":"cross-site"}),context)).status,403);
  assert.equal((await profile(post("{}",{"content-type":"text/plain"}),context)).status,415);
  assert.equal((await profile(post("a".repeat(104097)),context)).status,413);
  assert.equal(upstream.mock.callCount(),0);
});

test("only the public lock args and the signed witness cross the proxy",async t=>{
  const args="0x12"+"34".repeat(20)+"00", witness="0x"+"ab".repeat(105);
  const upstream=t.mock.method(globalThis,"fetch",async()=>Response.json({args,witness,other:"ignored"}));
  const identity=await profile(new Request(endpoint),context);
  assert.deepEqual(await identity.json(),{args});
  const result=await profile(post("{}",{cookie:"never-forward",authorization:"never-forward"}),context);
  assert.deepEqual(await result.json(),{witness});
  assert.match(result.headers.get("cache-control"),/no-store/);
  const [url,opts]=upstream.mock.calls[1].arguments;
  assert.equal(url,"https://ckboost-qa-profile-signer.netlify.app/profile");
  assert.equal(opts.redirect,"error");
  assert.deepEqual(opts.headers,{Origin:origin,"Content-Type":"application/json"});
});

test("never relays error details and never replays requests",async t=>{
  const upstream=t.mock.method(globalThis,"fetch",async()=>new Response("private",{status:422}));
  const res=await profile(post("{}"),context);
  assert.equal(res.status,422);
  assert.deepEqual(await res.json(),{});
  assert.equal(upstream.mock.callCount(),1);
});
