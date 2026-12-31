// The branch build has no signing credentials. Forward only a member-signed
// profile to a fixed, separately deployed verifier. Never forward cookies.
const origin = "https://ckboost-revamp-qa.netlify.app";
const service = "https://ckboost-qa-profile-signer.netlify.app/profile";
const headers = {"Cache-Control":"private, no-store", "X-Content-Type-Options":"nosniff",
  "Cross-Origin-Resource-Policy":"same-origin", "X-Robots-Tag":"noindex"};
const reply = (status, data = {}) => Response.json(data, {status, headers});

export default async function profile(request, context) {
  if (context.site?.id !== "0666e979-ff70-45ab-8ad2-cc385406114b" ||
      request.url !== origin + "/api/qa/profile-signer" ||
      (context.deploy?.context && context.deploy.context !== "production")) return reply(404);
  const {method} = request;
  if (method !== "GET" && method !== "POST") return reply(405);
  if (request.headers.has("sec-fetch-site") && request.headers.get("sec-fetch-site") !== "same-origin") return reply(403);
  const post = method === "POST";
  if (post) {
    if (request.headers.get("origin") !== origin) return reply(403);
    if (request.headers.get("content-type") !== "application/json" || request.headers.has("content-encoding")) return reply(415);
    if (!request.body || Number(request.headers.get("content-length")) > 104096) return reply(413);
  }
  try {
    const body = post ? await request.arrayBuffer() : undefined;
    if (body && body.byteLength > 104096) return reply(413);
    const response = await fetch(service, {
      method, redirect:"error", signal:AbortSignal.timeout(post ? 47_000 : 10_000),
      headers:{Origin:origin, "Content-Type":"application/json"}, body,
    });
    if (!response.ok) return reply([400,422,429].includes(response.status) ? response.status : 503);
    const data = await response.json();
    if (!post && /^0x12[0-9a-f]{40}00$/.test(data.args)) return reply(200,{args:data.args});
    if (post && /^0x[0-9a-f]{1,256}$/.test(data.witness)) return reply(200,{witness:data.witness});
  } catch { /* No request or upstream details in logs or in the browser. */ }
  return reply(503);
}
export const config = {path:"/api/qa/profile-signer",
  rateLimit:{action:"rate_limit", aggregateBy:["ip","domain"], windowSize:60, windowLimit:30}};
