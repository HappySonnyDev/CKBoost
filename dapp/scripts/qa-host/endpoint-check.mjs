// Fixed read-only probes. None of these requests sign or broadcast transactions.
import assert from "node:assert/strict";
import {getIsolatedRuntime} from "./runtime.mjs";
const site="https://ckboost-revamp-qa.netlify.app";
const runtime=getIsolatedRuntime();
async function request(path, init={}) {
  const response=await fetch(site+path,{redirect:"error",signal:AbortSignal.timeout(30000),...init});
  console.log(path.split("?")[0].slice(0,40),response.status,response.headers.get("content-type"));
  return response;
}
const version=await (await request("/qa-version.json")).json();
assert.equal(version.branch,"codex/ckboost-revamp");
assert.equal(version.protocol,runtime.protocol.typeHash);
assert.equal(version.local,false);
if(process.argv[2]) assert.equal(version.commit,process.argv[2]);
const call={jsonrpc:"2.0",id:9,method:"run_script_level_code",
  params:[runtime.current.testnet.ckboostProtocolType.transactionHash,0,["0x6f2a4642323106f8"]]};
const post=(body,origin=site)=>request("/api/qa/ssri",{method:"POST",
  headers:{"content-type":"application/json",origin},body:JSON.stringify(body)});
assert.equal((await post(call,"https://other.invalid")).status,403);
assert.equal((await post({...call,method:"get_tip_header"})).status,400);
assert.equal((await post({...call,params:["0x"+"1".repeat(64),0,call.params[2]]})).status,403);
const valid=await post(call);
assert.equal(valid.status,200);
const rpc=await valid.json();
assert.equal(rpc.id,call.id);
assert.equal(rpc.result.content,"0x00");
for (const name of ["content","proposal"]) {
  const res=await request("/.netlify/functions/qa-"+name+"?id="+"0".repeat(64));
  assert.equal(res.status,404);
  assert(!res.headers.get("content-type")?.includes("text/html"));
}
const social=await request("/.netlify/functions/qa-tipping-social?id=invalid");
assert.equal(social.status,400);
assert(social.headers.get("content-type")?.startsWith("application/json"));
assert.equal((await request("/api/resolve-lock-script?hash=invalid")).status,400);
const avatar=await request("/revamp/qa/avatar/"+"0".repeat(64),{headers:{"sec-fetch-site":"same-origin"}});
assert.equal(avatar.status,404);
assert(!avatar.headers.get("content-type")?.includes("text/html"));
console.log("Independent QA endpoints verified",version.commit);
