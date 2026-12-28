/** @jest-environment node */
import {ccc} from "@ckb-ccc/connector-react";
import {decode, neventEncode} from "nostr-tools/nip19";
import {verifyEvent, generateSecretKey, type Event} from "nostr-tools/pure";
import {getIsolatedRuntime} from "@/lib/ckb/isolated-runtime.mjs";
import {COMMUNITY_RELEASE} from "@/lib/ckb/community-release-pins.mjs";
import publicQa from "@/config/qa/ckboost-testnet-admin-v4.json";
import {installMemoryStorage} from "@/lib/nostr/memory-storage.test-helper";
import {resolveCommunityRecipientHash} from "../community-tip-fields";
import type {ProfileReadScope} from "../profile-model";
import {
  ProposalDraftMismatch, authorizeProposalComments, findSavedProposalDescription, localProposalEventId, qaProposalStorageEnabled, readProposalDescription, storeProposalDescription,
  retryProposalPublication, verifyPublishedProposalDescription,
} from "../qa-proposal-description";

jest.mock("@ckb-ccc/connector-react", () => ({ccc: jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({getIsolatedRuntime: jest.fn()}));
jest.mock("../community-tip-fields", () => ({
  ...jest.requireActual("../community-tip-fields"), resolveCommunityRecipientHash: jest.fn(),
}));

const revisionHash = "0x0673ed0f54bb51f7f2a0d711e30206707d2d657eabb549d23618972fa00963f7";
const runtime = {
  ...publicQa, schema: "ckboost-isolated-testnet-runtime/v6", revisionHash,
  communityAuthorization: {revisionHash, releaseId: COMMUNITY_RELEASE.releaseId},
};
const ready = () => true;
const origin = "http://localhost:9004";
const originalFetch = global.fetch;
const fetchCalls = jest.fn();

beforeEach(() => {
  installMemoryStorage();
  Object.assign(window, {location: {origin}});
  (getIsolatedRuntime as jest.Mock).mockReturnValue(runtime);
  global.fetch = fetchCalls;
});

afterEach(() => {
  global.fetch = originalFetch;
  expect(fetchCalls).not.toHaveBeenCalled();
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, "window");
  Reflect.deleteProperty(globalThis, "localStorage");
});

test("only canonical bare event IDs enter QA recovery", () => {
  const id = "ab".repeat(32);
  const reference = neventEncode({id});
  expect(localProposalEventId(reference)).toBe(id);
  for (const other of ["", "nevent1old", reference.slice(0, -1), "nostr:" + reference,
    neventEncode({id, relays: ["wss://unused.example"]}), neventEncode({id, author: "cd".repeat(32)})]) {
    expect(localProposalEventId(other)).toBeNull();
  }
});

async function fixture() {
  // The signer has a disposable key and only an in-memory script lookup.
  // Its client has no RPC transport, transaction builder or broadcast method.
  const client = {
    addressPrefix: "ckt", url: "https://testnet.ckb.dev/",
    getKnownScript: async () => ({codeHash: ccc.hashCkb("0x01"), hashType: "type"}),
  };
  const signer = new ccc.SignerCkbPrivateKey(client as unknown as ccc.Client, generateSecretKey());
  const address = await signer.getRecommendedAddressObj();
  const actor = address.script.hash();
  const draft = {
    title: "Test", recipient: address.toString(), summary: " Original text\n中文 <b>plain text</b> ",
    rewards: [{assetId: "points", amount: "1"}], expirationSeconds: "604800",
  };
  const sign = jest.spyOn(signer, "signMessage");
  const verify = jest.spyOn(signer, "verifyMessage");
  const authorize = (guard = ready) => authorizeProposalComments(signer, actor, draft, guard);
  return {client, signer, actor, draft, sign, verify, authorize};
}

test("one wallet message creates two locally signed and linked events, without saving wallet signatures", async () => {
  const f = await fixture();
  const auth = await f.authorize();
  expect(f.sign).toHaveBeenCalledTimes(1);
  const [message, signature] = f.verify.mock.calls[0];
  for (const binding of [origin, COMMUNITY_RELEASE.protocolHash, f.actor, auth.draftHash, "local comments list", "Nonce: "]) {
    expect(message).toContain(binding);
  }
  expect(message).not.toContain(f.draft.summary);
  expect(localStorage.length).toBe(0);
  const {reference, text} = await storeProposalDescription(auth, ready);
  expect(text).toBe(f.draft.summary);
  expect(readProposalDescription(reference)).toBe(f.draft.summary);
  expect(localStorage.length).toBe(1);
  const key = localStorage.key(0)!;
  const raw = localStorage.getItem(key)!;
  expect(key).toContain(COMMUNITY_RELEASE.protocolHash);
  expect(raw).not.toContain((signature as ccc.Signature).signature);
  expect(raw).not.toContain(f.signer.privateKey);
  const {comments, description}: {comments: Event; description: Event} = JSON.parse(raw);
  expect(verifyEvent(comments)).toBe(true);
  expect(verifyEvent(description)).toBe(true);
  expect(description.pubkey).toBe(comments.pubkey);
  expect(description.tags).toContainEqual(["e", comments.id]);
  expect(JSON.parse(comments.content).comments).toEqual([]);
  expect(decode(reference)).toMatchObject({type: "nevent", data: {id: description.id}});
  expect(reference).toBe(neventEncode({id: description.id}));
  expect(() => readProposalDescription(neventEncode({id: description.id, relays: ["wss://unused.example"]}))).toThrow();
  expect(f.sign).toHaveBeenCalledTimes(1);
  await expect(storeProposalDescription(auth, ready)).rejects.toThrow(/Authorize/);
});

test("resuming a local description binds both signed events to this wallet and every draft field", async () => {
  const f = await fixture();
  const {reference} = await storeProposalDescription(await f.authorize(), ready);
  const read = (draft = f.draft, actor = f.actor) => readProposalDescription(reference, {draft, actor});
  expect(read()).toEqual(f.draft.summary);
  expect(() => read(f.draft, ccc.hashCkb("0x02"))).toThrow(/could not be verified/);
  for (const change of [
    {title: "Other"}, {summary: f.draft.summary.trim()}, {recipient: "other"}, {expirationSeconds: "259200"},
    {rewards: [{assetId: "points", amount: "2"}]}, {rewards: [{assetId: "ckb", amount: "1"}]},
  ]) expect(() => read({...f.draft, ...change})).toThrow(ProposalDraftMismatch);
  expect(f.sign).toHaveBeenCalledTimes(1);
  expect(localStorage.length).toBe(1);
});

test("local verification requires an unchanged local pair and has no publishing transport", async () => {
  const f = await fixture();
  const {reference} = await storeProposalDescription(await f.authorize(), ready);
  await expect(verifyPublishedProposalDescription(reference, f)).resolves.toBeUndefined();
  await expect(verifyPublishedProposalDescription(reference, {...f, draft: {...f.draft, title: "Other"}}))
    .rejects.toThrow(ProposalDraftMismatch);
  await expect(retryProposalPublication(reference, f, ready)).rejects.toThrow(/independent QA site/);
  localStorage.clear();
  await expect(verifyPublishedProposalDescription(reference, f)).rejects.toThrow(/not stored/);
  expect(f.sign).toHaveBeenCalledTimes(1);
});

test("legacy five-field signatures stay valid and cannot be reused for a new form", async () => {
  const f = await fixture(), {draft} = f;
  const auth = await f.authorize();
  const before = [draft.title, draft.recipient, draft.summary,
    draft.rewards.map(r => [r.assetId, r.amount]), draft.expirationSeconds];
  expect(auth.draftHash).toBe(ccc.hashCkb(ccc.bytesFrom(JSON.stringify(before), "utf8")));
  const {reference} = await storeProposalDescription(auth, ready);
  expect(() => readProposalDescription(reference, {actor: f.actor, draft: {...draft, fullDescription: draft.summary}}))
    .toThrow(ProposalDraftMismatch);
});

test.each([
  "Full text\n中文",
  '<p><strong>中文 &amp; CKB</strong></p>\n<ul><li><a href="https://example.test/">Guide</a></li></ul>',
])("a full description is signed independently from its summary, type, ordered tags and input mode %#", async fullDescription => {
  const f = await fixture();
  const draft = {...f.draft, fullDescription, contributionType: "Analysis",
    additionalTags: ["first", "second"], recipientMode: "address" as const};
  const auth = await authorizeProposalComments(f.signer, f.actor, draft, ready);
  const {reference, text} = await storeProposalDescription(auth, ready);
  expect(text).toBe(draft.fullDescription);
  expect(readProposalDescription(reference, {actor: f.actor, draft})).toBe(draft.fullDescription);
  expect(readProposalDescription(reference)).toBe(draft.fullDescription);
  for (const change of [
    {summary: "new"}, {fullDescription: f.draft.summary}, {contributionType: "Comment"},
    {additionalTags: ["second", "first"]}, {recipientMode: "lockHash" as const},
  ]) {
    expect(() => readProposalDescription(reference, {actor: f.actor, draft: {...draft, ...change}}))
      .toThrow(ProposalDraftMismatch);
  }
  const next = await authorizeProposalComments(f.signer, f.actor, draft, ready);
  draft.additionalTags.push("changed");
  await expect(storeProposalDescription(next, ready)).rejects.toThrow(/changed/);
  expect(localStorage.length).toBe(1);
});

test("invalid fields or a lock hash without scope fail before requesting a wallet signature", async () => {
  const f = await fixture();
  for (const change of [
    {additionalTags: ["ckboost:expiry"]}, {fullDescription: " "}, {fullDescription:"<p><br></p>"}, {contributionType: "Unknown"},
    {recipient: f.actor, recipientMode: "lockHash" as const},
  ]) {
    await expect(authorizeProposalComments(f.signer, f.actor, {...f.draft, ...change}, ready)).rejects.toThrow();
  }
  expect(f.sign).not.toHaveBeenCalled();
  expect(localStorage.length).toBe(0);
});

test("a lock hash must resolve before signing, and the same recipient remains bound to the saved description", async () => {
  const f = await fixture();
  const draft = {...f.draft, fullDescription: "Full text", recipient: f.actor, recipientMode: "lockHash" as const};
  const scope = {client: f.client} as unknown as ProfileReadScope;
  const lookup = jest.mocked(resolveCommunityRecipientHash)
    .mockRejectedValueOnce(new Error("Recipient unavailable")).mockResolvedValue(f.actor);
  const authorize = () => authorizeProposalComments(f.signer, f.actor, draft, ready, scope);
  await expect(authorize()).rejects.toThrow(/Recipient unavailable/);
  expect(f.sign).not.toHaveBeenCalled();
  const auth = await authorize();
  const {reference} = await storeProposalDescription(auth, ready);
  expect(lookup).toHaveBeenCalledWith(scope, f.actor);
  expect(readProposalDescription(reference, {actor: f.actor, draft})).toBe("Full text");
  draft.recipient = ccc.hashCkb("0x02");
  expect(() => readProposalDescription(reference, {actor: f.actor, draft})).toThrow(ProposalDraftMismatch);
});

test("identical drafts sign distinct nonces and authorization cannot be copied or replayed", async () => {
  const f = await fixture();
  const first = await f.authorize(), second = await f.authorize();
  expect(first.draftHash).toBe(second.draftHash);
  expect(f.sign.mock.calls[0][0]).not.toBe(f.sign.mock.calls[1][0]);
  await expect(storeProposalDescription({...first}, ready)).rejects.toThrow(/Authorize/);
  const attempts = await Promise.allSettled([storeProposalDescription(first, ready), storeProposalDescription(first, ready)]);
  expect(attempts.map(a => a.status).sort()).toEqual(["fulfilled", "rejected"]);
  expect(localStorage.length).toBe(1);
});

test.each(["https://example.test", "http://localhost:9004.example.test", "http://127.0.0.1:9005"])(
  "never signs outside the loopback QA workspace (%s)", async location => {
    const f = await fixture();
    Object.assign(window.location, {origin: location});
    expect(qaProposalStorageEnabled()).toBe(false);
    await expect(f.authorize()).rejects.toThrow(/isolated/);
    expect(f.sign).not.toHaveBeenCalled();
  },
);

test.each([
  null, {...runtime, network: "mainnet"}, {...runtime, schema: "ckboost-isolated-testnet-runtime/v5"},
  {...runtime, profileHash: "other"}, {...runtime, revisionHash: "other"},
  {...runtime, protocol: {...runtime.protocol, typeHash: "other"}},
  {...runtime, protocol: {...runtime.protocol, typeScript: {...runtime.protocol.typeScript, args: "0x"}}},
  {...runtime, communityAuthorization: {...runtime.communityAuthorization, releaseId: "other"}},
  {...runtime, communityAuthorization: {...runtime.communityAuthorization, revisionHash: "other"}},
])("runtime or release mismatches prevent creating and reading local events %#", async wrong => {
  const f = await fixture();
  const auth = await f.authorize();
  (getIsolatedRuntime as jest.Mock).mockReturnValue(wrong);
  expect(qaProposalStorageEnabled()).toBe(false);
  await expect(f.authorize()).rejects.toThrow(/isolated/);
  await expect(storeProposalDescription(auth, ready)).rejects.toThrow(/isolated/);
  expect(() => readProposalDescription("nevent1")).toThrow(/isolated/);
  expect(f.sign).toHaveBeenCalledTimes(1);
  expect(localStorage.length).toBe(0);
});

test("wrong actor, network, or wallet endpoint is blocked before prompting", async () => {
  const f = await fixture();
  await expect(authorizeProposalComments(f.signer, ccc.hashCkb("0x02"), f.draft, ready)).rejects.toThrow(/wallet changed/);
  f.client.addressPrefix = "ckb";
  await expect(f.authorize()).rejects.toThrow(/Testnet/);
  f.client.addressPrefix = "ckt";
  f.client.url = "https://testnet.ckb.dev.example.test/";
  await expect(f.authorize()).rejects.toThrow(/Testnet/);
  expect(f.sign).not.toHaveBeenCalled();
});

test("validates the recipient checksum and network before a message signature", async () => {
  const f = await fixture();
  const script = (await f.signer.getRecommendedAddressObj()).script;
  for (const recipient of ["", "ckt1bad", f.actor, f.draft.recipient.slice(0, -1), new ccc.Address(script, "ckb").toString()]) {
    f.draft.recipient = recipient;
    await expect(f.authorize()).rejects.toThrow(/Testnet recipient/);
  }
  expect(f.sign).not.toHaveBeenCalled();
  expect(localStorage.length).toBe(0);
});

test("allows the loopback preview port and the pinned QA Testnet client", async () => {
  const f = await fixture();
  Object.assign(window.location, {origin: "http://127.0.0.1:9014"});
  f.client.url = runtime.rpcUrl;
  const auth = await f.authorize();
  const result = await storeProposalDescription(auth, ready);
  expect(readProposalDescription(result.reference)).toBe(f.draft.summary);
  Object.assign(window.location, {origin});
  expect(() => readProposalDescription(result.reference)).toThrow(/verified/);
});

test("refusal or a real signature from a different wallet cannot authorize a draft", async () => {
  const f = await fixture(), other = await fixture();
  f.sign.mockRejectedValueOnce({code: 4001});
  await expect(f.authorize()).rejects.toMatchObject({code: 4001});
  f.sign.mockImplementationOnce(message => other.signer.signMessage(message));
  await expect(f.authorize()).rejects.toThrow(/did not verify/);
  expect(localStorage.length).toBe(0);
});

test("cancellation during the message prompt, before storage or at readback leaves no content", async () => {
  const f = await fixture();
  let active = true;
  const unchanged = () => active;
  const sign = ccc.SignerCkbPrivateKey.prototype.signMessage.bind(f.signer);
  f.sign.mockImplementationOnce(message => {active = false; return sign(message);});
  await expect(f.authorize(unchanged)).rejects.toThrow(/changed/);
  const auth = await f.authorize();
  await expect(storeProposalDescription(auth, unchanged)).rejects.toThrow(/changed/);
  await expect(storeProposalDescription(await f.authorize(), () => !localStorage.length)).rejects.toThrow(/changed/);
  expect(localStorage.length).toBe(0);
});

test("changing a draft or switching wallets between authorization and storage invalidates the grant", async () => {
  const f = await fixture(), other = await fixture();
  const before = await f.authorize();
  f.draft.rewards[0].amount = "2";
  await expect(storeProposalDescription(before, ready)).rejects.toThrow(/changed/);
  const after = await f.authorize();
  jest.spyOn(f.signer, "getRecommendedAddressObj").mockResolvedValue(await other.signer.getRecommendedAddressObj());
  await expect(storeProposalDescription(after, ready)).rejects.toThrow(/wallet changed/);
  expect(localStorage.length).toBe(0);
});

test("reads reject altered events, unrelated valid comments, swapped descriptions and damaged storage", async () => {
  const f = await fixture();
  const {reference} = await storeProposalDescription(await f.authorize(), ready);
  await storeProposalDescription(await f.authorize(), ready);
  const key = localStorage.key(0)!;
  const pair = JSON.parse(localStorage.getItem(key)!);
  const other = JSON.parse(localStorage.getItem(localStorage.key(1)!)!);
  for (const changed of [
    {...pair, description: {...pair.description, content: "altered"}},
    {...pair, comments: {...pair.comments, sig: "0".repeat(128)}},
    {...pair, comments: other.comments}, other, null,
  ]) {
    localStorage.setItem(key, JSON.stringify(changed));
    expect(() => readProposalDescription(reference)).toThrow(/verified/);
  }
  localStorage.clear();
  expect(() => readProposalDescription(reference)).toThrow(/not stored/);
});

test("local lookup only reads canonical proposal keys and never signs, writes or reuses another wallet or draft", async () => {
  const f = await fixture();
  const find = findSavedProposalDescription;
  expect(find(f.actor, f.draft)).toBeNull();
  const {reference} = await storeProposalDescription(await f.authorize(), ready);
  const key = localStorage.key(0)!, prefix = key.slice(0, -reference.length);
  const other = neventEncode({id: "ab".repeat(32), relays: ["wss://unused.example"]});
  for (const foreign of ["unrelated", "foreign:" + key, key + ":copy", prefix + other, prefix + "nostr:" + reference]) {
    localStorage.setItem(foreign, "unrelated");
  }
  const get = jest.spyOn(localStorage, "getItem"), set = jest.spyOn(localStorage, "setItem");
  const remove = jest.spyOn(localStorage, "removeItem");
  expect(find(f.actor, f.draft)).toBe(reference);
  expect(find(ccc.hashCkb("0x02"), f.draft)).toBeNull();
  expect(find(f.actor, {...f.draft, fullDescription: f.draft.summary})).toBeNull();
  expect(find(f.actor, {...f.draft, rewards: [{assetId: "points", amount: "2"}]})).toBeNull();
  Object.assign(window.location, {origin: "http://localhost:9014"});
  expect(find(f.actor, f.draft)).toBeNull();
  Object.assign(window.location, {origin: "https://example.test"});
  expect(() => find(f.actor, f.draft)).toThrow(/isolated/);
  expect([...new Set(get.mock.calls.map(([k]) => k))]).toEqual([key]);
  expect(set).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
  expect(f.sign).toHaveBeenCalledTimes(1);
});

test("local lookup ranks matching full descriptions by signed creation time and skips damaged pairs", async () => {
  const f = await fixture();
  const draft = {...f.draft, fullDescription: "Full text", contributionType: "Analysis",
    additionalTags: ["first", "second"], recipientMode: "address" as const};
  const save = async () => storeProposalDescription(await authorizeProposalComments(f.signer, f.actor, draft, ready), ready);
  const clock = jest.spyOn(Date, "now").mockReturnValue(1_800_000_010_000);
  const latest = await save();
  clock.mockReturnValue(1_800_000_000_000);
  const earlier = await save();
  const first = localStorage.key(0)!, second = localStorage.key(1)!;
  expect(findSavedProposalDescription(f.actor, draft)).toBe(latest.reference);
  expect(findSavedProposalDescription(f.actor, {...draft, additionalTags: ["second", "first"]})).toBeNull();
  expect(findSavedProposalDescription(f.actor, {...draft, fullDescription: "Edited"})).toBeNull();
  const pair = JSON.parse(localStorage.getItem(first)!);
  pair.description.sig = "0".repeat(128);
  localStorage.setItem(first, JSON.stringify(pair));
  expect(findSavedProposalDescription(f.actor, draft)).toBe(earlier.reference);
  localStorage.setItem(second, "{");
  expect(findSavedProposalDescription(f.actor, draft)).toBeNull();
  expect(f.sign).toHaveBeenCalledTimes(2);
});

test("storage access failures are reported without exposing storage details or prompting again", async () => {
  const f = await fixture();
  await storeProposalDescription(await f.authorize(), ready);
  const error = new Error("private browser detail");
  const get = jest.spyOn(localStorage, "getItem"), original = localStorage.getItem.bind(localStorage);
  const lookup = () => findSavedProposalDescription(f.actor, f.draft);
  get.mockImplementationOnce(() => { throw error; });
  expect(lookup).toThrow(/^Could not check saved proposal descriptions in this browser\. Check site storage and try again\.$/);
  const value = original(localStorage.key(0)!);
  get.mockReturnValueOnce(value).mockImplementationOnce(() => { throw error; });
  expect(lookup).toThrow(/^Could not check saved proposal descriptions in this browser\. Check site storage and try again\.$/);
  expect(f.sign).toHaveBeenCalledTimes(1);
});

test("quota failure does not claim that a description was stored", async () => {
  const f = await fixture();
  jest.spyOn(localStorage, "setItem").mockImplementation(() => {throw new Error("Quota exceeded");});
  await expect(storeProposalDescription(await f.authorize(), ready)).rejects.toThrow(/Quota exceeded/);
  expect(localStorage.length).toBe(0);
});
