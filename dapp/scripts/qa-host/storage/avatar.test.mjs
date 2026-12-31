import {test} from "node:test";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
import {serveAvatar} from "./avatar.mjs";
import {setupOnboarding} from "../onboarding.mjs";

test("hosted avatar publication starts the upload deadline only after consent", async () => {
  const component = fileURLToPath(new URL("../../../components/revamp/qa-onboarding.tsx", import.meta.url));
  let load;
  setupOnboarding({onLoad({filter}, handler) { if (filter.test(component)) load = handler; }});
  const {contents} = await load({path:component});
  const consent = contents.indexOf("if (upload && !window.confirm(");
  const deadline = contents.indexOf("const signal = AbortSignal.timeout(");
  const request = contents.indexOf("await fetch(avatarUrl(avatar)");
  assert.ok(consent >= 0 && consent < deadline && deadline < request);
  assert.match(contents.slice(consent, deadline), /throw new Error\("Upload cancelled/);
  assert.match(contents.slice(request), /"X-QA-Publish-Avatar":"public-crop-v1"/);
});

// Synthetic 256x256 white baseline JPEG, no actual profile photograph.
const image = Buffer.concat([
  Buffer.from("/9j/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAEAAQADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAn/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AKpg","base64"),
  Buffer.alloc(383), Buffer.from([0x3f,0xff,0xd9]),
]);
const site = "https://ckboost-revamp-qa.netlify.app";
const context = {site:{id:"0666e979-ff70-45ab-8ad2-cc385406114b"}, deploy:{context:"production"}};
const key = bytes => createHash("sha256").update(bytes).digest("hex");
const path = bytes => site + "/revamp/qa/avatar/" + key(bytes);
const headers = {"sec-fetch-site":"same-origin"};
function put(bytes, changes={}, url=path(bytes)) {
  return new Request(url, {method:"PUT", body:bytes, headers:{
    ...headers, origin:site, "content-type":"image/jpeg","content-length":String(bytes.length),
    "x-qa-publish-avatar":"public-crop-v1", ...changes,
  }});
}
const segment = (marker, data) => Buffer.concat([image.subarray(0,2),
  Buffer.from([0xff,marker,0,data.length + 2]),data,image.subarray(2)]);

test("avatar is stored once by digest and verified on every read", async () => {
  const entries = new Map();
  const store = {
    async set(id, bytes, options) {
      assert.deepEqual(options,{onlyIfNew:true});
      if (entries.has(id)) return {modified:false};
      entries.set(id, Uint8Array.from(bytes).buffer);
      return {modified:true};
    },
    get: async id => entries.get(id),
  };
  const run = req => serveAvatar(req, context, () => store);
  const jfif = segment(0xe0,Buffer.from("4a46494600010100000100010000","hex"));
  for (const sample of [image,jfif]) {
    const read = () => run(new Request(path(sample), {headers}));
    assert.equal((await read()).status,404);
    assert.equal((await run(put(sample))).status,204);
    assert.equal((await run(put(sample))).status,204);
    const response = await read();
    assert.equal(response.status,200);
    assert.equal(response.headers.get("content-type"),"image/jpeg");
    assert.equal(response.headers.get("cross-origin-resource-policy"),"same-origin");
    assert.deepEqual(Buffer.from(await response.arrayBuffer()),sample);
    entries.set(key(sample),new ArrayBuffer(16));
    assert.equal((await read()).status,404);
    assert.equal((await run(put(sample))).status,503);
  }
});

test("foreign origins, previews, absent consent, wrong MIME or digest fail before storage", async () => {
  let touched = false;
  const run = async (req, ctx=context) => (await serveAvatar(req,ctx,()=>{touched=true;})).status;
  assert.equal(await run(put(image),{site:{id:"other"}}),404);
  assert.equal(await run(put(image),{...context,deploy:{context:"deploy-preview"}}),404);
  assert.equal(await run(put(image,{},path(image)+"?foo=bar")),404);
  assert.equal(await run(put(image,{},path(image).replace(site,"https://other.invalid"))),404);
  assert.equal(await run(put(image,{"sec-fetch-site":"cross-site"})),404);
  assert.equal(await run(put(image,{origin:"https://other.invalid"})),403);
  assert.equal(await run(put(image,{"x-qa-publish-avatar":""})),403);
  assert.equal(await run(put(image,{"content-type":"image/png"})),415);
  assert.equal(await run(put(image,{"content-length":"60"})),400);
  assert.equal(await run(put(image,{},path(Buffer.alloc(10)))),400);
  assert.equal(await run(put(Buffer.alloc(65537))),400);
  const streamed = put(Buffer.alloc(65537));
  streamed.headers.delete("content-length");
  assert.equal(await run(streamed),400);
  assert.equal(touched,false);
});

test("reject EXIF, ICC, comments, thumbnails, wrong dimensions and extra images with valid digests", async () => {
  const wrongSize = Buffer.from(image);
  wrongSize[image.indexOf(Buffer.from([0xff,0xc0]))+8] = 1;
  let touched = false;
  for (const bytes of [
    segment(0xe1,Buffer.from("Exif\0\0")), segment(0xe2,Buffer.from("ICC_PROFILE\0")),
    segment(0xfe,Buffer.from("comment")),segment(0xe0,Buffer.from("4a46494600010100000100010101","hex")),
    wrongSize, Buffer.concat([image,image]),Buffer.concat([image.subarray(0,-2),Buffer.from("fffe000361ffd9","hex")]),
  ]) {
    assert.equal((await serveAvatar(put(bytes),context,()=>{touched=true;})).status,400);
  }
  assert.equal(touched,false);
});
