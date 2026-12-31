import {test} from "node:test";
import assert from "node:assert/strict";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
import {compileFunction} from "node:vm";
import {ccc} from "@ckb-ccc/core";
import ts from "typescript";
import {SITE} from "./event.mjs";
import {serveProposal} from "./proposal.mjs";
import {setupProposal} from "./proposal-plugin.mjs";

function load(file) {
  const path = fileURLToPath(new URL("../../../" + file, import.meta.url));
  let contents;
  setupProposal({onLoad({filter}, transform) {
    assert.match(path, filter);
    contents = transform({path}).contents;
  }});
  return contents;
}

test("QA progress distinguishes the fee-free message from the later CKB transaction", () => {
  const progress = load("components/revamp/proposal-progress.tsx");
  assert.match(progress, /Sign a message in your wallet\. No network fee\./);
  assert.match(progress, /Publish and verify the QA description/);
  assert.match(progress, /Sign the CKB transaction/);
  assert.match(progress, /Confirm the transaction in your wallet/);
  assert.doesNotMatch(progress, /Sign the comments request/);
});

test("QA creation discloses publication and separates hosted display from signing", () => {
  const form = load("components/revamp/community-tip-form.tsx");
  assert.match(form, /public on this QA site before the transaction, even if you cancel it/);
  assert.match(form, /Sign and publish description/);
  assert.match(form, /Sign and publish revision/);
  assert.match(form, /Verified public QA event ID/);
  assert.match(form, /The signed description is public on the QA site\./);
  assert.doesNotMatch(form, /Verified local Nostr event|The signed description stays in this browser/);
  assert.match(form, /readProposalDescription\(reference, \{actor, draft\}\)/);
  assert.doesNotMatch(form, /readHostedDescription/);
  const authorization = load("lib/revamp/qa-proposal-description.ts");
  assert.doesNotMatch(authorization, /window\.confirm|localhost:90/);
  assert.match(authorization, /Publish the full description and empty comments list on this QA site/);
  assert.match(authorization, /publication: PublicationTransport = sharePair/);
  assert.match(load("lib/revamp/use-tipping-description.ts"), /return readHostedDescription\(text\)/);
});

// Execute the same transformed module the QA browser receives with a fresh
// in-memory browser, a stub wallet and the real handler backed by a Map.
function fixture() {
  const require = createRequire(import.meta.url);
  const source = load("lib/revamp/qa-proposal-description.ts");
  const js = ts.transpileModule(source, {compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  }}).outputText;
  const deps = {
    "@ckb-ccc/connector-react": {ccc},
    "@/lib/ckb/community-release-pins.mjs": require("../../../lib/ckb/community-release-pins.mjs"),
    "@/lib/ckb/isolated-runtime.mjs": require("../runtime.mjs"),
    "@/lib/ckb/qa-funding-upgrade-runtime.mjs": {reviewedCommunityRevision: r => r.fundingReclaim.parentRevisionHash},
    "./community-tip-fields": {validateCommunityFields: () => ({})},
  };
  const stored = new Map(), published = new Map(), requests = [], api = {};
  const window = {location:{origin:SITE}, localStorage:{
    get length() { return stored.size; }, key: i => [...stored.keys()][i],
    getItem: key => stored.get(key) ?? null, setItem: (key, raw) => stored.set(key, raw),
    removeItem: key => stored.delete(key),
  }};
  const open = () => ({
    get: async id => published.get(id),
    async setJSON(id, value, {onlyIfNew}) {
      assert.equal(onlyIfNew, true);
      if (published.has(id)) return {modified:false};
      published.set(id, value);
      return {modified:true};
    },
  });
  const ctx = {site: {id:"0666e979-ff70-45ab-8ad2-cc385406114b"}};
  const network = {run: (init, send) => send()};
  const fetch = async (path, init) => {
    requests.push(init);
    assert.match(path, /^\/\.netlify\/functions\/qa-proposal\?id=[a-f0-9]{64}$/);
    assert.equal(init.redirect, "error");
    assert.equal(init.credentials, "omit");
    assert.equal(init.mode, "same-origin");
    const req = new Request(SITE + path, init);
    req.headers.set("origin", SITE);
    return network.run(init, () => serveProposal(req, ctx, open));
  };
  compileFunction(js, ["require", "exports", "window", "fetch"])(id => deps[id] ?? require(id), api, window, fetch);
  const address = new ccc.Address(ccc.Script.from({codeHash:ccc.hashCkb("0x01"),hashType:"type",args:"0x"}), "ckt");
  const actor = address.script.hash();
  const draft = {title:"QA", summary:"Example", fullDescription:"Body text", recipient:address.toString(),
    rewards:[{assetId:"points",amount:"1"}],expirationSeconds:"259200"};
  const expected = {actor,draft};
  const wallet = {
    count:0, client: {addressPrefix:"ckt",url:"https://testnet.ckb.dev/"},
    getRecommendedAddressObj: async () => address,
    async signMessage() { this.count++; }, verifyMessage: async () => true,
  };
  const store = async (guard = () => true) =>
    api.storeProposalDescription(await api.authorizeProposalComments(wallet, actor, draft, guard), guard);
  const find = () => api.findSavedProposalDescription(actor, draft);
  const verify = reference => api.verifyPublishedProposalDescription(reference, expected);
  const retry = (reference, guard = () => true) => api.retryProposalPublication(reference, expected, guard);
  const methods = () => requests.map(req => req.method);
  return {api, stored, published, requests, methods, wallet, expected, network, store, find, verify, retry};
}

test("lost POST reply is recovered from a matching public GET without another wallet request", async () => {
  const f = fixture();
  f.network.run = async (init, send) => {
    const res = await send();
    if (init.method === "POST") throw Error("response dropped");
    return res;
  };
  const {reference} = await f.store();
  assert.deepEqual(f.methods(), ["POST", "GET"]);
  assert.equal(f.find(), reference);
  await f.verify(reference);
  await f.retry(reference);
  assert.deepEqual(f.methods(), ["POST", "GET", "GET", "GET"]);
  assert.equal(f.wallet.count, 1);
  assert.equal(f.published.size, 1);
});

test("missing event needs an explicit fresh retry and a verified public readback", async () => {
  const f = fixture();
  f.network.run = (init, send) => init.method === "POST" ? Response.json({id:"untrusted"}) : send();
  await assert.rejects(f.store(), e => e instanceof f.api.ProposalPublicationMissing && e.canRetry && e.reference === f.find());
  const reference = f.find();
  await assert.rejects(f.verify(reference), f.api.ProposalPublicationMissing);
  await assert.rejects(f.retry(reference, () => false), /changed/);
  assert.deepEqual(f.methods(), ["POST", "GET", "GET"]);
  f.network.run = (init, send) => send();
  await f.retry(reference);
  assert.deepEqual(f.methods(), ["POST", "GET", "GET", "GET", "POST", "GET"]);
  assert.equal(f.requests[0].body, f.requests[4].body);
  assert.equal(f.requests[4].body, [...f.stored.values()][0]);
  assert.equal(f.wallet.count, 1);
});

test("network failure preserves the verified pair and never implies permission to post", async () => {
  const f = fixture();
  f.network.run = () => { throw Error("network detail"); };
  await assert.rejects(f.store(), e => e instanceof f.api.ProposalPublicationError &&
    !(e instanceof f.api.ProposalPublicationMissing) && e.reference === f.find() && !e.message.includes("network detail"));
  const reference = f.find();
  f.network.run = () => new Response(null, {status:503});
  await assert.rejects(f.retry(reference), /Could not verify the public QA description/);
  f.network.run = () => Response.json({comments:{},description:{}});
  await assert.rejects(f.retry(reference), f.api.ProposalPublicationError);
  assert.equal(f.find(), reference);
  assert.deepEqual(f.methods(), ["POST", "GET", "GET", "GET"]);
});

test("expired missing pair, wrong wallet and mismatched draft never re-publish", async t => {
  const f = fixture(), {reference} = await f.store();
  const now = Date.now();
  t.mock.method(Date, "now", () => now + 601000);
  await f.verify(reference); // Existing public content is still readable.
  f.published.clear();
  await assert.rejects(f.retry(reference), e => e instanceof f.api.ProposalPublicationMissing && !e.canRetry);
  await assert.rejects(f.api.retryProposalPublication(reference, {...f.expected, actor:ccc.hashCkb("0x02")}, () => true));
  f.expected.draft.title = "Altered";
  await assert.rejects(f.retry(reference), f.api.ProposalDraftMismatch);
  assert.deepEqual(f.methods(), ["POST", "GET", "GET", "GET"]);
  assert.equal(f.stored.size, 1);
});

test("remote-only content is for display and cannot replace a missing or corrupted local pair", async () => {
  const f = fixture(), {reference} = await f.store();
  const [[key, raw]] = f.stored;
  f.stored.clear();
  assert.equal(await f.api.readHostedDescription(reference), f.expected.draft.fullDescription);
  assert.equal(f.find(), null);
  await assert.rejects(f.verify(reference), /not stored/);
  f.stored.set(key, JSON.stringify({...JSON.parse(raw), unknown:"not signed"}));
  await assert.rejects(f.retry(reference), /could not be verified/);
  assert.deepEqual(f.methods(), ["POST", "GET", "GET"]);
});

test("guard changes after posting preserve the pair but block progression", async () => {
  const f = fixture();
  await assert.rejects(f.store(() => !f.requests.length), /changed/);
  assert.deepEqual(f.methods(), ["POST"]);
  await f.verify(f.find());
  assert.equal(f.wallet.count, 1);
});

test("a wallet change during the retry preflight blocks the second write", async () => {
  const f = fixture(), {reference} = await f.store();
  f.published.clear();
  let active = true;
  f.network.run = (init, send) => { active = false; return send(); };
  await assert.rejects(f.retry(reference, () => active), /changed/);
  assert.deepEqual(f.methods(), ["POST", "GET", "GET"]);
  assert.equal(f.find(), reference);
});
