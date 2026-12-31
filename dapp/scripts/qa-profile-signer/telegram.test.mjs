import {test} from "node:test";
import assert from "node:assert/strict";
import {generateKeyPair,SignJWT} from "jose";
import {InvalidLogin,Linked,verifier} from "./login.mjs";
import gateway from "../qa-host/telegram-proxy.mjs";

const client = "9876543210";
const a = "0x" + "1".repeat(64), b = "0x" + "2".repeat(64);
const issuer = "https://oauth.telegram.org";
const pair = await generateKeyPair("RS256");
const subject = "private-telegram-subject";
function memory() {
  const values = new Map();
  return {values,get:async key=>values.get(key)??null,
    set:async (key,value,options)=>{
      assert.equal(options.onlyIfNew,true);
      if (values.has(key)) return {modified:false};
      values.set(key,value);
      return {modified:true};
    }};
}
function token(nonce,overrides = {},key = pair.privateKey){
  const now=Math.floor(Date.now()/1000);
  return new SignJWT({iss:issuer,aud:client,sub:subject,iat:now,exp:now+600,nonce,...overrides})
    .setProtectedHeader({alg:"RS256",kid:"offline"}).sign(key);
}
test("a real signed login is scoped to the site, nonce and wallet and consumed once",async()=>{
  const store=memory();
  await assert.rejects(verifier(store,undefined),/not configured/);
  const api=await verifier(store,client,pair.publicKey);
  const {nonce}=api.start(a);
  assert.match(nonce,/^[\w-]{64}$/);
  for (const fields of [{iss:"other"},{aud:"other"},{nonce:"other"},{exp:10},{iat:1},{sub:""}]){
    await assert.rejects(api.verify({wallet:a,nonce,token:await token(nonce,fields)}),InvalidLogin);
  }
  const other=await generateKeyPair("RS256");
  await assert.rejects(api.verify({wallet:a,nonce,token:await token(nonce,{},other.privateKey)}),InvalidLogin);
  const id=await token(nonce);
  await assert.rejects(api.verify({wallet:b,nonce,token:id}),InvalidLogin);
  const result=await api.verify({wallet:a,nonce,token:id});
  await assert.rejects(api.verify({wallet:a,nonce,token:id}),InvalidLogin);
  const plan={lockHash:a,telegramTag:result.chatTag,transactionHash:b};
  assert(BigInt(plan.telegramTag)>=2n**62n && BigInt(plan.telegramTag)<2n**63n);
  assert.throws(()=>api.authorize({...plan,lockHash:b},result.proof),InvalidLogin);
  assert.throws(()=>api.authorize({...plan,telegramTag:"0"},result.proof),InvalidLogin);
  assert.throws(()=>api.authorize(plan,nonce),InvalidLogin);
  const restart=await verifier(store,client,pair.publicKey);
  restart.authorize(plan,result.proof);
  await restart.commit(plan,result.proof);
  await restart.commit(plan,result.proof);
  await assert.rejects(api.commit({...plan,transactionHash:a},result.proof),Linked);
  const next=api.start(b).nonce;
  await assert.rejects(api.verify({wallet:b,nonce:next,token:await token(next)}),Linked);
  const second=await api.verify({wallet:b,nonce:next,token:await token(next,{sub:"second"})});
  assert.notEqual(result.chatTag,second.chatTag);
  const saved=JSON.stringify([...store.values]);
  for(const item of [id,nonce,subject,result.proof])assert(!saved.includes(item));
});
test("only one wallet can reserve the same Telegram subject when two logins race",async()=>{
  const api=await verifier(memory(),client,pair.publicKey);
  const pending=await Promise.all([a,b].map(async wallet=>{
    const {nonce}=api.start(wallet);
    const result=await api.verify({wallet,nonce,token:await token(nonce)});
    return ()=>api.commit({lockHash:wallet,telegramTag:result.chatTag,transactionHash:wallet},result.proof);
  }));
  const outcomes=await Promise.allSettled(pending.map(f=>f()));
  assert.equal(outcomes.filter(r=>r.status==="fulfilled").length,1);
  assert(outcomes.find(r=>r.status==="rejected").reason instanceof Linked);
});
test("expired proof and challenge fail even with a valid signature",async t=>{
  const api=await verifier(memory(),client,pair.publicKey);
  const {nonce}=api.start(a);
  const id=await token(nonce);
  const {proof,chatTag,expiresAt}=await api.verify({wallet:a,nonce,token:id});
  t.mock.method(Date,"now",()=>expiresAt+1000);
  await assert.rejects(api.verify({wallet:a,nonce,token:id}),InvalidLogin);
  assert.throws(()=>api.authorize({lockHash:a,telegramTag:chatTag},proof),InvalidLogin);
});
test("QA relay will only contact the fixed verifier and relays no cookies or incidental fields",async t=>{
  const host={site:{id:"0666e979-ff70-45ab-8ad2-cc385406114b"},deploy:{context:"production"}};
  const origin="https://ckboost-revamp-qa.netlify.app";
  const request=(op,extra={})=>new Request(origin+"/api/qa/telegram/"+op,{method:"POST",
    headers:{origin,"content-type":"application/json","sec-fetch-site":"same-origin",cookie:"local-only",...extra},
    body:JSON.stringify({wallet:a})});
  const stub=t.mock.method(globalThis,"fetch",async(url,init)=>{
    assert.equal(url,"https://ckboost-qa-profile-signer.netlify.app/telegram/start");
    assert.equal(init.redirect,"error");
    assert(!new Headers(init.headers).has("cookie"));
    return Response.json({nonce:"e".repeat(64),clientId:42,expiresAt:123,unexpected:"private"});
  });
  assert.equal((await gateway(request("sign"),{})).status,404);
  assert.equal((await gateway(request("start"),{...host,deploy:{context:"branch-deploy"}})).status,404);
  assert.equal((await gateway(request("profile"),host)).status,404);
  assert.equal((await gateway(request("verify",{origin:"https://other.invalid"}),host)).status,403);
  assert.equal((await gateway(request("start",{"sec-fetch-site":"cross-site"}),host)).status,403);
  assert.equal(stub.mock.callCount(),0);
  const response=await gateway(request("start"),host);
  assert.equal(response.status,200);
  assert.deepEqual(Object.keys(await response.json()).sort(),["clientId","expiresAt","nonce"]);
});
