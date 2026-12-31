import {createHash} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import {getStore} from "@netlify/blobs";
import {site} from "../release-scope.mjs";
import {socialChain} from "./social-chain.mjs";
import {qaRelays} from "./relay-client.mjs";
import {
  SOCIAL_ENDPOINT, SOCIAL_PROTOCOL, SOCIAL_SITE, SOCIAL_TTL_MS,
  fields, isSocialHash, isNonce, socialMessage, validSocialAction, validSocialState,
} from "./social-schema.mjs";

const storage = () => getStore({name:"revamp-qa-tipping-social-v1",consistency:"strong"});
const headers = {
  "Cache-Control":"no-store", "X-Content-Type-Options":"nosniff", "X-Robots-Tag":"noindex, nofollow",
  "Cross-Origin-Resource-Policy":"same-origin", "Content-Security-Policy":"default-src 'none'; frame-ancestors 'none'",
};
const reply = (status,data,source) => Response.json(data,{
  status, headers:source ? {...headers,"X-QA-Storage":source} : headers,
});
const error = (status,message) => reply(status,{error:message});
const unavailable = () => error(503,"Interactions are temporarily unavailable. Check again before retrying.");
const notFound = () => error(404,"This proposal is not open for public interaction.");
const key = id => SOCIAL_PROTOCOL+"/"+id;
const sizeLimit = 16_384;
const fresh = a => a.at <= Date.now()+30_000 && a.at+SOCIAL_TTL_MS > Date.now();
const eventId = id => typeof id === "string" && /^[a-f0-9]{64}$/.test(id);
// The relay never receives moderation controls, wallet proofs or replay receipts.
const snapshot = ({id,revision,likes,comments}) => ({id,revision,likes,comments});

async function parseBody(req) {
  const size = req.headers.get("content-length");
  if (!req.body || (size !== null && (!/^\d+$/.test(size) || Number(size)>sizeLimit))) return null;
  let length=0;
  const chunks=[];
  for await (const chunk of req.body) {
    length += chunk.byteLength;
    if (length>sizeLimit) return null;
    chunks.push(chunk);
  }
  if (size !== null && length !== Number(size)) return null;
  return JSON.parse(new TextDecoder("utf8",{fatal:true}).decode(Buffer.concat(chunks)));
}

// One bounded document per proposal makes the mutation and replay check
// atomic. Only the public state is returned. Never store signatures.
async function load(store,id) {
  const result = await store.getWithMetadata(key(id),{type:"json"});
  if (result === null) return {state:{id,revision:0,likes:[],comments:[],blocked:[]},receipts:[]};
  const {data,etag} = result;
  if (!etag || !fields(data,["state","receipts"]) || !validSocialState(data.state,id) ||
      !Array.isArray(data.receipts) || !data.receipts.every(r=>fields(r,["nonce","digest","expires"]) &&
        isNonce(r.nonce) && typeof r.digest === "string" && /^[a-f0-9]{64}$/.test(r.digest) && Number.isSafeInteger(r.expires))) {
    throw Error("Invalid interaction state.");
  }
  return {...data,etag,relayId:result.metadata?.qaRelayEventId};
}

async function read(id,chain,open,relays) {
  const until = await chain.until(id);
  if (until <= Date.now()) return notFound();
  const {state,relayId} = await load(open(),id);
  if (until <= Date.now()) return notFound();
  if (relays && eventId(relayId)) {
    try {
      const expected = snapshot(state);
      const data = await relays().readSocial(expected,relayId);
      if (until <= Date.now()) return notFound();
      if (isDeepStrictEqual(data,expected)) return reply(200,{...data,blocked:state.blocked},"relay");
    } catch { /* The same conditional write committed a complete fallback. */ }
  }
  return until > Date.now() ? reply(200,state,"blobs") : notFound();
}

function apply(state,action,now) {
  const {kind,actor} = action;
  if (state.blocked.includes(actor) && (kind === "comment" || (kind === "like" && action.liked))) {
    return error(403,"This profile is blocked from interacting with this proposal.");
  }
  if (kind === "like") {
    if (!action.liked) state.likes = state.likes.filter(like=>like.actor !== actor);
    else if (!state.likes.some(like=>like.actor === actor)) state.likes.unshift({actor,at:now});
  } else if (kind === "comment") {
    if (state.comments.some(c=>c.id === action.nonce)) return error(409,"This comment ID is already in use.");
    state.comments.unshift({id:action.nonce,actor,at:now,text:action.text});
  } else if (kind === "delete") {
    if (!state.comments.some(c=>c.id === action.commentId)) return error(409,"This comment no longer exists.");
    state.comments = state.comments.filter(c=>c.id !== action.commentId);
  } else if (kind === "block") {
    state.blocked = state.blocked.filter(hash=>hash !== action.target);
    if (action.blocked) state.blocked.push(action.target);
  }
  state.revision++;
}

async function update(chain,open,action,signature,relays) {
  const {id,actor,nonce} = action;
  if (!fresh(action)) return error(401,"The wallet request has expired. Check your clock and try again.");
  const lock = await chain.verify(action,signature);
  if (!lock || lock.hash() !== actor) return error(401,"Could not verify this wallet signature.");
  const moderate = action.kind === "delete" || action.kind === "block";
  const [until,member,allowed] = await Promise.all([
    chain.until(id), chain.member(lock), moderate ? chain.admin(actor) : true,
  ]);
  if (until <= Date.now()) return notFound();
  if (!member) return error(403,"Create a CKBoost profile before interacting.");
  if (!allowed) return error(403,"Only a current platform admin can moderate this proposal.");
  const store = open();
  const digest = createHash("sha256").update(socialMessage(action)).digest("hex");
  for (let attempt=0;attempt<4;attempt++) {
    const {state,receipts,etag} = await load(store,id);
    const now = Date.now();
    if (until <= now) return notFound();
    if (!fresh(action)) return error(401,"This wallet request has expired.");
    const retained = receipts.filter(r=>r.expires>now);
    const seen = retained.find(r=>r.nonce===nonce);
    if (seen) return seen.digest === digest ? reply(200,state) : error(409,"This action ID is already in use.");
    const rejected = apply(state,action,now);
    if (rejected) return rejected;
    retained.push({nonce,digest,expires:action.at+SOCIAL_TTL_MS});
    const next = {state,receipts:retained};
    if (retained.length>1200 || Buffer.byteLength(JSON.stringify(next))>2*1024*1024) {
      return error(429,"This discussion has reached the QA storage limit.");
    }
    const options = etag ? {onlyIfMatch:etag} : {onlyIfNew:true};
    if (relays) {
      // Only a successful CAS makes a snapshot visible. On a conflict, rebuild
      // it from the winning state instead of advancing the old event pointer.
      const qaRelayEventId = await relays().publishSocial(snapshot(state));
      if (!eventId(qaRelayEventId)) return unavailable();
      const currentUntil = await chain.until(id);
      if (until <= Date.now() || currentUntil <= Date.now()) return notFound();
      if (!fresh(action)) return error(401,"The wallet request has expired.");
      options.metadata = {qaRelayEventId};
    }
    const result = await store.setJSON(key(id),next,options);
    if (result.modified) return reply(200,state);
  }
  return unavailable();
}

export async function serveSocial(req,context,open=storage,connect=socialChain,relays=null) {
  const url = new URL(req.url);
  if (context.site?.id!==site || url.origin!==SOCIAL_SITE || url.pathname!==SOCIAL_ENDPOINT ||
      (context.deploy?.context && context.deploy.context!=="production")) return notFound();
  if (!["GET","POST"].includes(req.method)) return error(405,"Unsupported method.");
  if (req.headers.has("sec-fetch-site") && req.headers.get("sec-fetch-site")!=="same-origin") return error(403,"Invalid origin.");
  try {
    const id = url.searchParams.get("id");
    if (!isSocialHash(id) || url.search!=="?id="+id) return error(400,"Invalid proposal ID.");
    if (req.method==="GET") return await read(id,connect(),open,relays);
    if (req.headers.get("origin")!==SOCIAL_SITE) return error(403,"Invalid origin.");
    if (req.headers.get("content-type")!=="application/json" || req.headers.has("content-encoding")) return error(415,"Expected JSON.");
    let body;
    try { body=await parseBody(req); } catch { return error(400,"Invalid request body."); }
    if (!body) return error(413,"Request too large.");
    if (!fields(body,["action","signature"]) || !validSocialAction(body.action) || body.action.id!==id) {
      return error(422,"Invalid QA interaction.");
    }
    return await update(connect(),open,body.action,body.signature,relays);
  } catch {
    // Do not leak signed payloads, comments, storage diagnostics or RPC details.
    return unavailable();
  }
}

export default (req,context)=>serveSocial(req,context,storage,socialChain,qaRelays);
export const config={rateLimit:{action:"rate_limit",aggregateBy:["ip","domain"],windowSize:60,windowLimit:90}};
