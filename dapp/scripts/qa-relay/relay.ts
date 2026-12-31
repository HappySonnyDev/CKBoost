// Standalone Railway Function. Bun and the versioned import are resolved by
// Railway, outside the Next.js app's package graph.
// @ts-ignore Bun runtime only
import { Database } from "bun:sqlite";
// @ts-ignore Bun runtime only
import { env, serve, type ServerWebSocket, type Server } from "bun";
// @ts-ignore Railway's versioned dependency syntax
import { verifyEvent } from "nostr-tools@2.19.4";
import { createHash, timingSafeEqual } from "node:crypto";

const hex = (x: unknown): x is string => typeof x === "string" && /^[a-f0-9]{64}$/.test(x);
const port = Number(env.PORT);
if (env.RAILWAY_VOLUME_MOUNT_PATH !== "/data" || !hex(env.QA_RELAY_TOKEN) ||
    !Number.isInteger(port) || port < 1 || port > 65535) throw Error("Missing QA volume, token or port.");
const auth = Buffer.from("Bearer " + env.QA_RELAY_TOKEN);
const max = 3 * 1024 * 1024 + 4096;
const db = new Database("/data/relay.sqlite", {create:true, strict:true});
// Preserve historical IDs referenced on Testnet even when a d tag is reused.
db.exec(`PRAGMA journal_mode=WAL;
  PRAGMA synchronous=FULL;
  CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, x TEXT, event TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS avatar ON events(x) WHERE x IS NOT NULL;`);
const byId = db.query("SELECT event FROM events WHERE id=?");
const byDigest = db.query("SELECT event FROM events WHERE x=? LIMIT 1");
const insert = db.query("INSERT INTO events(id,x,event) VALUES(?,?,?) ON CONFLICT(id) DO NOTHING");

interface Signed {
  id:string; pubkey:string; sig:string; created_at:number; kind:number; content:string; tags:string[][];
}
function valid(e: Signed) {
  return e && Object.keys(e).sort().join(" ") === "content created_at id kind pubkey sig tags" &&
    hex(e.id) && hex(e.pubkey) && typeof e.sig === "string" && /^[a-f0-9]{128}$/.test(e.sig) &&
    [1,30078,1063].includes(e.kind) && Number.isSafeInteger(e.created_at) && e.created_at > 0 &&
    typeof e.content === "string" && Array.isArray(e.tags) && e.tags.length <= 64 &&
    e.tags.every(t => Array.isArray(t) && t.length > 0 && t.length <= 16 && t.every(s => typeof s === "string")) &&
    verifyEvent(e);
}

function avatarHash(e: Signed) {
  const x = e.tags.filter(t => t[0] === "x");
  const prefix = "data:image/jpeg;base64,";
  if (x.length !== 1 || !hex(x[0][1]) || !e.content.startsWith(prefix) || e.content.length > 87500) return null;
  const bytes = Buffer.from(e.content.slice(prefix.length), "base64");
  if (!bytes.length || bytes.length > 65536 || prefix + bytes.toString("base64") !== e.content ||
      createHash("sha256").update(bytes).digest("hex") !== x[0][1]) return null;
  return x[0][1];
}

type Filter = {ids?:string[], "#x"?:string[], kinds?:number[], limit?:number};
function lookup(f: Filter) {
  if (!f || typeof f !== "object" || Object.keys(f).some(k => !["ids","#x","kinds","limit"].includes(k)) ||
      (f.limit !== undefined && f.limit !== 1) ||
      (f.kinds !== undefined && (!Array.isArray(f.kinds) || f.kinds.length !== 1 ||
        ![1,30078,1063].includes(f.kinds[0])))) return null;
  if (Array.isArray(f.ids) && f.ids.length === 1 && hex(f.ids[0]) && f["#x"] === undefined) {
    return {key:f.ids[0], statement:byId, value:f.ids[0]};
  }
  const x = f["#x"];
  if (Array.isArray(x) && x.length === 1 && hex(x[0]) && f.ids === undefined && f.kinds?.[0] === 1063) {
    return {key:"x:"+x[0], statement:byDigest, value:x[0]};
  }
  return null;
}

type Subscriptions = Map<string,{key:string, kind?:number}>;
type Socket = ServerWebSocket<Subscriptions>;
const listeners = new Set<Socket>();
function send(ws: Socket, ...parts: unknown[]) {
  if (ws.send(JSON.stringify(parts)) === 0) ws.close(1013, "Backpressure");
}
function publish(ws: Socket, e: Signed) {
  const x = e?.kind === 1063 && valid(e) ? avatarHash(e) : null;
  if (e?.kind === 1063 ? !x : !valid(e)) {
    return send(ws,"OK",hex(e?.id) ? e.id : "",false,"invalid: signed QA event required");
  }
  const {changes} = insert.run(e.id, x, JSON.stringify(e));
  send(ws,"OK",e.id,true,changes ? "" : "duplicate: stored");
  if (changes) for (const client of listeners) {
    for (const [id, sub] of client.data) {
      if ((sub.key === e.id || (x && sub.key === "x:"+x)) && (!sub.kind || sub.kind === e.kind)) {
        send(client,"EVENT",id,e);
      }
    }
  }
}

serve({
  hostname:"0.0.0.0", port, maxRequestBodySize:1024,
  fetch(req: Request, server: Server<Subscriptions>) {
    const url = new URL(req.url);
    if (req.method === "GET" && url.pathname === "/health" && !url.search) {
      return Response.json({ok:true},{headers:{"cache-control":"no-store"}});
    }
    const token = Buffer.from(req.headers.get("authorization") ?? "");
    if (req.method !== "GET" || url.pathname !== "/" || url.search ||
        token.length !== auth.length || !timingSafeEqual(auth,token)) return new Response(null,{status:403});
    if (server.upgrade(req,{data:new Map()})) return;
    return new Response(null,{status:400});
  },
  websocket:{
    data: {} as Subscriptions,
    maxPayloadLength:max, backpressureLimit:2*max, closeOnBackpressureLimit:true, idleTimeout:30,
    close(ws: Socket) { listeners.delete(ws); },
    message(ws: Socket, raw: string|Buffer) {
      if (typeof raw !== "string") return ws.close(1003, "Text only");
      try {
        const input = JSON.parse(raw);
        if (!Array.isArray(input)) return send(ws,"NOTICE","invalid: expected array");
        const [type,id,filter] = input;
        if (type === "EVENT" && input.length === 2) return publish(ws,id);
        if (typeof id !== "string" || !id.length || id.length > 64 || !["REQ","CLOSE"].includes(type)) {
          return send(ws,"NOTICE","invalid: unsupported message");
        }
        ws.data.delete(id);
        if (!ws.data.size) listeners.delete(ws);
        if (type === "CLOSE") return;
        const target = input.length === 3 && lookup(filter);
        if (!target || ws.data.size >= 8) return send(ws,"CLOSED",id,"restricted: exact lookup required");
        ws.data.set(id, {key:target.key, kind:filter.kinds?.[0]});
        listeners.add(ws);
        const row = target.statement.get(target.value) as {event:string}|null;
        if (row) {
          const e = JSON.parse(row.event);
          if (!filter.kinds || filter.kinds[0] === e.kind) send(ws,"EVENT",id,e);
        }
        send(ws,"EOSE",id);
      } catch {
        send(ws,"NOTICE","error: request failed");
      }
    }
  },
});
