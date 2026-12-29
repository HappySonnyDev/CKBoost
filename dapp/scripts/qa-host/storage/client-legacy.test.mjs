import {test} from "node:test";
import assert from "node:assert/strict";
import {neventEncode} from "nostr-tools/nip19";
import {ENDPOINT, KIND, SITE} from "./event.mjs";
import {fetchNeventWithCache, useNostrFetch} from "./client.mjs";

const description = "30a9f26479951a9129d5f009166bebcca875e50310f9aa7d9177fdcd5207bfdd";
const quest = "1acd956f3a5153e52fc5d24ee7fd7fe169fcb027a89c82bc028b5b1e3a9127a9";
const answer = "5b5ba51e56dc44be84c2bcfe27cdd74387912b4f11fbc3ef92cb879c2ce8c104";
const relays = ["wss://relay.damus.io", "wss://relay.primal.net", "wss://relay.nostr.net", "wss://nos.lol"];
const read = (pointer, options) => fetchNeventWithCache({neventId: neventEncode(pointer), ...options});

function intercept(t, respond) {
  const previous = globalThis.location;
  globalThis.location = {origin: SITE};
  t.after(() => {
    if (previous === undefined) delete globalThis.location;
    else globalThis.location = previous;
  });
  return t.mock.method(globalThis, "fetch", async (path, init) => {
    assert.equal(init.method, "GET");
    assert.equal(init.mode, "same-origin");
    assert.equal(init.credentials, "same-origin");
    assert.equal(init.redirect, "error");
    assert.equal(init.body, undefined);
    return respond(path);
  });
}

test("historical quest, review and edit locators only request the pinned ID on the QA site", async t => {
  let expected;
  const mock = intercept(t, path => {
    assert.equal(path, ENDPOINT + "?id=" + expected);
    // A plausible content response without a verified envelope is not a recovery.
    return Response.json({id: expected, content: "sample"});
  });
  for (const [id, hints] of [[description, relays], [quest, relays.slice(1)], [answer, relays]]) {
    expected = id;
    const neventId = neventEncode({id, relays: hints});
    assert.ok(neventId.length > 135);
    await assert.rejects(fetchNeventWithCache({neventId, campaignDescription: id === description}), /signature or ID/);
    await assert.rejects(useNostrFetch().fetchSubmission(neventId), /signature or ID/);
  }
  assert.equal(mock.mock.callCount(), 6);
});

test("unlisted tasks, foreign or duplicate hints, wrong kinds and type mismatches never fetch", async t => {
  const mock = intercept(t, () => assert.fail("unexpected request"));
  await assert.rejects(read({id: "a".repeat(64), relays}), /Unsupported/);
  await assert.rejects(read({id: "a".repeat(64), relays: [relays[3]]}), /relay hints/);
  await assert.rejects(read({id: quest, relays: ["wss://foreign.invalid"]}), /relay hints/);
  await assert.rejects(read({id: description, relays: ["wss://foreign.invalid"]}, {campaignDescription:true}), /relay hints/);
  await assert.rejects(read({id: answer, relays: [relays[0], relays[0]]}), /relay hints/);
  await assert.rejects(read({id: answer, relays, kind: KIND + 1}), /relay hints/);
  await assert.rejects(read({id: quest, relays}, {kind: KIND + 1}), /Unsupported/);
  await assert.rejects(read({id: quest, relays}, {campaignDescription:true}), /does not match/);
  await assert.rejects(read({id: answer}, {campaignDescription:true}), /does not match/);
  globalThis.location = {origin: "https://other.invalid"};
  await assert.rejects(read({id: quest, relays}), /independent QA site/);
  assert.equal(mock.mock.callCount(), 0);
});

test("only the description path reports the explicit early-description fallback", async t => {
  intercept(t, () => Response.json({error: "QA content unavailable."}, {status:404}));
  await assert.rejects(read({id: description, relays}, {campaignDescription:true}), {code:"QA_LEGACY_DESCRIPTION_MISSING"});
  await assert.rejects(read({id: quest, relays}), /not available on the QA site/);
  await assert.rejects(useNostrFetch().fetchSubmission(neventEncode({id: answer, relays})), /not available on the QA site/);
});
