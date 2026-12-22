// The branch has no credentials, arbitrary upstream URLs or cookie forwarding.
const origin = "https://ckboost-revamp-qa.netlify.app";
const service = "https://ckboost-qa-profile-signer.netlify.app/telegram/";
const headers = {"Cache-Control":"private, no-store", "X-Content-Type-Options":"nosniff",
  "Cross-Origin-Resource-Policy":"same-origin", "X-Robots-Tag":"noindex"};
const reply = (status, data = {}) => Response.json(data, {status, headers});

export default async function telegram(request, context) {
  const operation = ["start","verify","sign"].find(key => request.url === origin + "/api/qa/telegram/" + key);
  if (!operation || context.site?.id !== "0666e979-ff70-45ab-8ad2-cc385406114b" ||
      context.deploy?.context !== "production") return reply(404);
  if (request.method !== "POST") return reply(405);
  if (request.headers.get("origin") !== origin ||
    (request.headers.has("sec-fetch-site") && request.headers.get("sec-fetch-site") !== "same-origin")) return reply(403);
  if (request.headers.get("content-type") !== "application/json" || request.headers.has("content-encoding")) return reply(415);
  const max = operation === "start" ? 128 : operation === "verify" ? 9000 : 104096;
  if (!request.body || Number(request.headers.get("content-length")) > max) return reply(413);
  try {
    const body = await request.arrayBuffer();
    if (body.byteLength > max) return reply(413);
    const upstream = await fetch(service + operation, {
      method:"POST", headers:{Origin:origin, "Content-Type":"application/json"}, body, redirect:"error",
      signal:AbortSignal.timeout(operation === "sign" ? 47000 : 15000),
    });
    if (!upstream.ok) return reply([400,409,422,429].includes(upstream.status) ? upstream.status : 503);
    const data = await upstream.json();
    if (operation === "sign" && /^0x[0-9a-f]{1,256}$/.test(data.witness)) return reply(200,{witness:data.witness});
    if (Number.isSafeInteger(data.expiresAt)) {
      if (operation === "start" && Number.isSafeInteger(data.clientId) && /^[\w-]{64}$/.test(data.nonce))
        return reply(200,{clientId:data.clientId,nonce:data.nonce,expiresAt:data.expiresAt});
      if (operation === "verify" && /^[1-9]\d{18}$/.test(data.chatTag) && /^[\w-]{64}$/.test(data.proof))
        return reply(200,{chatTag:data.chatTag,proof:data.proof,expiresAt:data.expiresAt});
    }
  } catch { /* Do not log request data, upstream responses, or provider errors. */ }
  return reply(503);
}

export const config = {path:["/api/qa/telegram/start","/api/qa/telegram/verify","/api/qa/telegram/sign"],
  rateLimit:{action:"rate_limit", aggregateBy:["ip","domain"], windowSize:60, windowLimit:45}};
