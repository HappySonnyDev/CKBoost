import {test} from "node:test";
import assert from "node:assert/strict";
import {finalizeEvent, generateSecretKey} from "nostr-tools/pure";
import {KIND, validEvent} from "./event.mjs";
import {legacyReference, validLegacyEvent} from "./legacy.mjs";

const description = "30a9f26479951a9129d5f009166bebcca875e50310f9aa7d9177fdcd5207bfdd";
const quest = "1acd956f3a5153e52fc5d24ee7fd7fe169fcb027a89c82bc028b5b1e3a9127a9";
const submission = "a0b3fe852ccfdc610160dc8ea6a3383eceda331c4561751c23f433320d9363b8";
const campaign = "0x60179e17a32f4647900e38c67265e35b7466b9754bad0bf3f37e81e6a0b22755";
const draft = "draft-3fbbd59a-ba43-443f-bdac-5d9027dbae94";

test("the archive binds each kind to its Testnet campaign and quest", () => {
  assert.deepEqual(legacyReference(description), {campaign, draft, type: "long_description"});
  assert.deepEqual(legacyReference(quest), {campaign, draft, type: "quest_content", quest: 1});
  assert.deepEqual(legacyReference(submission), {
    campaign: "0x6cd8be1821a7d2467aa40b682ca7893dd141eb3bac4d79040e70a0c1f74f770b",
    type: "submission", quest: 1, tagged: true,
  });
  assert.throws(() => { legacyReference(quest).quest = 2; }, TypeError);
  assert.equal(legacyReference(quest).quest, 1);
});

test("only exact archived IDs resolve, with no draft, campaign or case fallback", () => {
  for (const id of [null, undefined, {}, [quest], "", "constructor", "__proto__", "a".repeat(64),
    campaign, draft, quest.toUpperCase(), "0x" + quest, description + " "]) {
    assert.equal(legacyReference(id), null);
    assert.equal(validLegacyEvent({id}, id), false);
  }
});

test("a fresh valid signature with identical draft tags cannot enter the archive or normal upload path", () => {
  // Synthetic description only. Never ship original events or contributor data in fixtures.
  const time = Date.now();
  const event = finalizeEvent({
    kind: KIND, created_at: Math.floor(time / 1000), content: "<p>Example</p>",
    tags: [
      ["d", `ckboost-campaign-${draft}-long_description-${time}`], ["campaign", draft],
      ["type", "long_description"], ["client", "ckboost-dapp"], ["timestamp", String(time)],
      ["meta-format", "html"], ["meta-type", "long_description"],
    ],
  }, generateSecretKey());
  assert.equal(validEvent(event, event.id), false);
  assert.equal(validLegacyEvent(event, event.id), false);
  assert.equal(validLegacyEvent(event, description), false);
  // finalizeEvent marks its result as verified. Replacing the ID must still
  // force a fresh verification, even if the cached symbol is copied too.
  event.id = description;
  assert.equal(validLegacyEvent(event, description), false);
  assert.equal(validLegacyEvent({...event, id: quest}, quest), false);
  assert.equal(validLegacyEvent({...event, id: submission}, submission), false);
});

test("malformed archived envelopes fail closed", () => {
  for (const event of [null, [], {id: quest}, {
    id: quest, kind: KIND, created_at: 1, content: "not JSON", tags: [null],
    pubkey: "0".repeat(64), sig: "0".repeat(128),
  }]) assert.equal(validLegacyEvent(event, quest), false);
});
