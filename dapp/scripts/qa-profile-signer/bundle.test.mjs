// Smoke-test the actual packaged Netlify functions with a local-only
// provider key, private in-memory store and no wallet signing key.
import {test} from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {join} from "node:path";
import {generateKeyPair,SignJWT,exportJWK} from "jose";
import relay from "../qa-host/telegram-proxy.mjs";

test("bundled signer verifies a login through the exact QA proxy, never in previews or on the profile path",async t=>{
  const dir=execFileSync(process.execPath,["build.mjs"],{cwd:import.meta.dirname,encoding:"utf8"}).trim();
  const client="9876543210", origin="https://ckboost-revamp-qa.netlify.app";
  const host={site:{id:"0666e979-ff70-45ab-8ad2-cc385406114b"},deploy:{context:"production"}};
  const context={site:{id:"f48d3813-307f-4e4c-90e1-d7df15f1ea4b"}, deploy:{context:"production"}};
  const service="https://ckboost-qa-profile-signer.netlify.app";
  const wallet="0x"+"7".repeat(64);
  const values=new Map();
  const blobs="https://qa-blob-fixture.invalid";
  globalThis.netlifyBlobsContext=Buffer.from(JSON.stringify({siteID:context.site.id,token:"fixture",edgeURL:blobs,uncachedEdgeURL:blobs})).toString("base64");
  globalThis.Netlify={env:{get:key=>key==="QA_TELEGRAM_CLIENT_ID" ? client : undefined}};
  t.after(()=>{delete globalThis.netlifyBlobsContext;delete globalThis.Netlify;});
  const {publicKey,privateKey}=await generateKeyPair("RS256");
  const key=await exportJWK(publicKey);
  const {default:telegram,config}=await import(join(dir,"functions/telegram.mjs"));
  const {default:profile}=await import(join(dir,"functions/profile.mjs"));
  assert.deepEqual(config.path,["/telegram/start","/telegram/verify","/telegram/sign"]);
  let active=context;
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    if (String(url).startsWith(service+"/telegram/")) return telegram(new Request(url,options),active);
    if (String(url)==="https://oauth.telegram.org/.well-known/jwks.json")
      return Response.json({keys:[{...key,kid:"local",alg:"RS256",use:"sig"}]});
    assert.equal(new URL(url).origin,blobs);
    if (options.method.toUpperCase()==="PUT") {
      if (values.has(url)) return new Response(null,{status:412});
      values.set(url,await new Response(options.body).text());
      return new Response("",{status:200});
    }
    assert.equal(options.method.toUpperCase(),"GET");
    return values.has(url)?new Response(values.get(url)):new Response(null,{status:404});
  });
  const post=(op,body)=>relay(new Request(origin+"/api/qa/telegram/"+op,{method:"POST",
    headers:{origin,"content-type":"application/json"},body:JSON.stringify(body)}),host);
  active={...context,deploy:{context:"deploy-preview"}};
  assert.equal((await post("start",{wallet})).status,503);
  active=context;
  assert.equal((await profile(new Request(service+"/telegram/start"),context)).status,404);
  assert.equal((await post("start",{wallet,extra:"unexpected"})).status,400);
  const start=await post("start",{wallet});
  assert.equal(start.status,200);
  const {nonce,clientId}=await start.json();
  assert.equal(String(clientId),client);
  const token=await new SignJWT({nonce}).setProtectedHeader({kid:"local",alg:"RS256"})
    .setIssuer("https://oauth.telegram.org").setAudience(client).setSubject("private-subject")
    .setIssuedAt().setExpirationTime("5m").sign(privateKey);
  const result=await post("verify",{wallet,nonce,token});
  assert.equal(result.status,200);
  const proof=await result.json();
  assert.match(proof.proof,/^[\w-]{64}$/);
  assert.match(proof.chatTag,/^\d{19}$/);
  assert.equal((await post("verify",{wallet,nonce,token})).status,422);
  assert.equal((await post("sign",{plan:{},proof:proof.proof})).status,400);
  assert(!JSON.stringify([...values]).includes("private-subject"));
});
