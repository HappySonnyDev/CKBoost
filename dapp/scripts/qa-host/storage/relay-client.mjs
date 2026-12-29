// Server-side only. Never take a URL from a pointer, a request or a default relay pool.
import {createHash} from "node:crypto";
import {finalizeEvent, generateSecretKey, verifyEvent} from "nostr-tools/pure";
import WebSocket from "ws";
import {validSocialState, SOCIAL_PROTOCOL} from "./social-schema.mjs";

const targets = [
  ["wss://ckboost-qa-relay-a-qa.up.railway.app/", "QA_RELAY_TOKEN_A"],
  ["wss://ckboost-qa-relay-b-qa.up.railway.app/", "QA_RELAY_TOKEN_B"],
];
const hash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const unavailable = () => Error("Independent QA relay unavailable.");
const dataPrefix = "data:image/jpeg;base64,";
const digestOf = bytes => createHash("sha256").update(bytes).digest("hex");

function verified(event) {
  if (!event || !hash(event.id) || !verifyEvent(structuredClone(event))) throw unavailable();
  return event;
}

function cropBytes(event, digest) {
  if (event.kind !== 1063 || !event.tags.some(([k,v]) => k === "x" && v === digest) ||
      !event.content.startsWith(dataPrefix) || event.content.length > 87500) throw unavailable();
  const bytes = Buffer.from(event.content.slice(dataPrefix.length), "base64");
  if (!bytes.length || bytes.length > 65536 || digestOf(bytes) !== digest ||
      dataPrefix + bytes.toString("base64") !== event.content) throw unavailable();
  return bytes;
}

// This snapshot is a copy of the public revision, not a user's signature.
// The signed wallet action, CAS revision and moderation checks stay in the
// interaction handler. Project the fields explicitly, even on a retry.
function socialRecord({id,revision,likes,comments}) {
  if (!validSocialState({id,revision,likes,comments,blocked:[]},id)) throw unavailable();
  const content = JSON.stringify({id,revision,
    likes:likes.map(({actor,at}) => ({actor,at})),
    comments:comments.map(({id,actor,at,text}) => ({id,actor,at,text})),
  });
  const tags = [["d","ckboost-qa-social-"+id+"-"+revision],["qa-protocol",SOCIAL_PROTOCOL]];
  return {kind:30078, tags, content};
}

function verifiedSocial(event, state) {
  const expected = socialRecord(state);
  if (event?.kind !== expected.kind || event.content !== expected.content ||
      JSON.stringify(event.tags) !== JSON.stringify(expected.tags)) throw unavailable();
  return JSON.parse(event.content);
}

// One bounded exchange per request. A write requires OK followed by an exact
// query and a verified EVENT on that same node, never a hit from a local cache.
function exchange(Socket, url, token, filter, write) {
  return new Promise((resolve,reject) => {
    const ws = new Socket(url, {
      headers: {authorization:"Bearer " + token}, followRedirects:false,
      perMessageDeflate:false, maxPayload:3*1024*1024+4096, handshakeTimeout:5000,
    });
    let done = false, acknowledged = !write, found = null;
    const timer = setTimeout(fail, 8500);
    function finish(ok) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (ok) { ws.close(); resolve(found); }
      else { ws.terminate(); reject(unavailable()); }
    }
    function fail() { finish(false); }
    const query = () => ws.send(JSON.stringify(["REQ","qa",filter]));
    ws.on("error", fail);
    ws.once("close", fail);
    ws.once("open", () => write ? ws.send(JSON.stringify(["EVENT",write])) : query());
    ws.on("message", (raw, binary) => {
      if (done) return;
      try {
        if (binary) return fail();
        const [type,id,value] = JSON.parse(raw.toString());
        if (!acknowledged) {
          if (type !== "OK" || id !== write.id || value !== true) return fail();
          acknowledged = true;
          return query();
        }
        if (id !== "qa") return fail();
        if (type === "EOSE") return finish(!write || !!found);
        if (type !== "EVENT" || found) return fail();
        if (filter.ids && value.id !== filter.ids[0]) return fail();
        if (write && value.sig !== write.sig) return fail();
        found = verified(value);
        if (filter["#x"]) cropBytes(found, filter["#x"][0]);
      } catch { fail(); }
    });
  });
}

const getSecret = key => globalThis.Netlify?.env?.get(key) ?? process.env[key];

export function qaRelays(secret = getSecret, Socket = WebSocket) {
  const tokens = targets.map(([,key]) => secret(key));
  if (!tokens.every(hash) || tokens[0] === tokens[1]) throw unavailable();
  const requests = (filter, write) => targets.map(([url],i) =>
    exchange(Socket,url,tokens[i],filter,write));
  const readOne = async filter => {
    // Don't wait for a stalled peer after a verified hit. A miss at one
    // node is inconclusive, so allow its peer to complete before fallback.
    const results = requests(filter);
    try {
      return await Promise.any(results.map(async p => {
        const event = await p;
        if (!event) throw unavailable();
        return event;
      }));
    } catch {
      const both = await Promise.all(results);
      return both[0] ?? both[1];
    }
  };
  const publish = async event => {
    verified(event);
    await Promise.all(requests({ids:[event.id]},event));
  };
  const check = async event => {
    verified(event);
    const copies = await Promise.all(requests({ids:[event.id]}));
    if (copies.some(copy => copy?.sig !== event.sig)) throw unavailable();
  };
  const byDigest = digest => {
    if (!hash(digest)) throw unavailable();
    return {kinds:[1063],"#x":[digest],limit:1};
  };
  const read = async id => {
    if (!hash(id)) throw unavailable();
    return readOne({ids:[id]});
  };
  return {
    publish, check, read,
    async publishSocial(state) {
      const event = finalizeEvent({...socialRecord(state), created_at:Math.floor(Date.now()/1000)}, generateSecretKey());
      await publish(event);
      return event.id;
    },
    async readSocial(state,id) {
      return verifiedSocial(await read(id), state);
    },
    async checkSocial(state,id) {
      if (!hash(id)) throw unavailable();
      const copies = await Promise.all(requests({ids:[id]}));
      for (const event of copies) verifiedSocial(event,state);
    },
    async readCrop(digest) {
      const event = await readOne(byDigest(digest));
      return event && cropBytes(event,digest);
    },
    async publishCrop(bytes,digest) {
      if (!bytes.length || bytes.length > 65536 || digestOf(bytes) !== digest) throw unavailable();
      // Reuse a previous upload (including a partial write) without requiring
      // any wallet key. The profile authenticates the bytes by SHA-256.
      const existing = await readOne(byDigest(digest));
      const event = existing ?? finalizeEvent({
        kind:1063, created_at:Math.floor(Date.now()/1000),
        tags:[["x",digest],["m","image/jpeg"],["dim","256x256"]],
        content:dataPrefix + Buffer.from(bytes).toString("base64"),
      }, generateSecretKey());
      await publish(event);
    },
    async checkCrop(bytes,digest) {
      const copies = await Promise.all(requests(byDigest(digest)));
      if (copies.some(e => !e || !cropBytes(e,digest).equals(bytes))) throw unavailable();
    },
  };
}
