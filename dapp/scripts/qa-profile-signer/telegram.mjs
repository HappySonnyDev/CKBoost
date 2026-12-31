import {getStore} from "@netlify/blobs";
import {ccc} from "@ckb-ccc/core";
import {signQaOnboarding} from "../../lib/revamp/qa-onboarding-transactions";
import {memberPlan, ProfileSigner} from "./profile.mjs";
import {InvalidLogin,Linked,verifier} from "./login.mjs";

const origin = "https://ckboost-revamp-qa.netlify.app";
const service = "https://ckboost-qa-profile-signer.netlify.app/telegram/";
const headers = {"Cache-Control":"private, no-store", "X-Content-Type-Options":"nosniff",
  "Cross-Origin-Resource-Policy":"same-origin", "X-Robots-Tag":"noindex"};
const reply = (status, data = {}) => Response.json(data, {status, headers});
const fields = {start:["wallet"],verify:["wallet","nonce","token"],sign:["plan","proof"]};
const operator = "0x27b20519661fd3eb61287c49dddc3b0987ee2887a31a3d7b6b8a062ab243f31c";

async function cosign(plan,signal) {
  const key = Netlify.env.get("QA_PROFILE_SIGNING_KEY");
  if (!/^0x[0-9a-f]{64}$/.test(key)) throw Error("Signing unavailable");
  const signer = new ProfileSigner(key);
  const lock = (await signer.getRecommendedAddressObj()).script;
  if (lock.hash() !== operator) throw Error("Unexpected QA signer");
  try {
    if (plan.lockHash === operator || !ccc.Transaction.fromBytes(plan.transactionHex).outputs[1]?.lock.eq(lock))
      throw new InvalidLogin();
    const result = await signQaOnboarding(signer,plan,() => !signal.aborted);
    if (result.phase !== "signed" || result.transactionHash !== plan.transactionHash) throw new InvalidLogin();
    return ccc.Transaction.fromBytes(result.transactionHex).witnesses[1];
  } catch {throw new InvalidLogin();}
}

export default async function telegram(request, context) {
  const action = Object.keys(fields).find(key=>request.url === service+key);
  if (!action || context.site?.id !== "f48d3813-307f-4e4c-90e1-d7df15f1ea4b" ||
      context.deploy?.context !== "production") return reply(404);
  if (request.method !== "POST") return reply(405);
  if (request.headers.get("origin") !== origin) return reply(403);
  if (request.headers.get("content-type") !== "application/json" || request.headers.has("content-encoding")) return reply(415);
  const max = action === "start" ? 128 : action === "verify" ? 9000 : 104096;
  if (!request.body || Number(request.headers.get("content-length")) > max) return reply(413);
  let body;
  try {
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength > max) return reply(413);
    body = JSON.parse(new TextDecoder("utf8",{fatal:true}).decode(bytes));
    if (!body || Object.keys(body).length !== fields[action].length ||
        !fields[action].every(field=>Object.hasOwn(body,field))) return reply(400);
    if (action === "sign") {
      if (!memberPlan(body.plan,true) || typeof body.proof !== "string") return reply(400);
    } else if (typeof body.wallet !== "string" || !/^0x[a-f0-9]{64}$/.test(body.wallet) || body.wallet === operator)
      return reply(400);
  } catch {return reply(400);}
  try {
    const store = getStore({name:"ckboost-qa-telegram-v1",consistency:"strong"});
    const login = await verifier(store,Netlify.env.get("QA_TELEGRAM_CLIENT_ID"));
    if (action === "start") return reply(200,login.start(body.wallet));
    if (action === "verify") return reply(200,await login.verify(body));
    const {plan,proof} = body;
    login.authorize(plan,proof);
    const witness = await cosign(plan,request.signal);
    await login.commit(plan,proof);
    return reply(200,{witness});
  } catch (error) {
    if (error instanceof InvalidLogin) return reply(422);
    if (error instanceof Linked) return reply(409);
    return reply(503);
  }
}
