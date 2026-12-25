import {ccc} from "@ckb-ccc/core";
import {Wallet} from "ethers";
import {signQaOnboarding} from "../../lib/revamp/qa-onboarding-transactions";
import {QA_ACHIEVEMENTS_OWNER} from "../../lib/revamp/qa-achievements-pins";

const origin = "https://ckboost-revamp-qa.netlify.app";
const service = "https://ckboost-qa-profile-signer.netlify.app/profile";
const id = "f48d3813-307f-4e4c-90e1-d7df15f1ea4b";
const headers = {"Cache-Control":"private, no-store", "X-Content-Type-Options":"nosniff",
  "Cross-Origin-Resource-Policy":"same-origin", "X-Robots-Tag":"noindex"};
const reply = (status, data = {}) => Response.json(data, {status, headers});

export class ProfileSigner extends ccc.SignerEvm {
  #wallet;
  constructor(key) {
    super(new ccc.ClientPublicTestnet({url:"https://testnet.ckbapp.dev/", fallbacks:[], timeout:12_000}));
    this.#wallet = new Wallet(key);
  }
  async getEvmAccount() { return this.#wallet.address.toLowerCase(); }
  async signMessageRaw(message) {
    if (typeof message !== "string" || !/^CKB transaction: 0x[a-f0-9]{64}$/.test(message)) throw Error("Scope");
    return this.#wallet.signMessage(message);
  }
}

const fields = ["mode","address","lockHash","name","avatar","previousName","requiresAdmin",
  "transactionHash","transactionHex","feeShannons","storageShannons","adminRefundShannons","phase"];
export function memberPlan(plan, telegram = false) {
  return plan && typeof plan === "object" && Object.keys(plan).length === fields.length + Number(telegram) &&
    (!telegram || (Object.hasOwn(plan, "telegramTag") && typeof plan.telegramTag === "string" &&
      /^[1-9][0-9]{18}$/.test(plan.telegramTag) && plan.name === "" && plan.avatar === "" && plan.previousName === null)) &&
    fields.every(k => Object.hasOwn(plan,k) && (k === "requiresAdmin" || k === "previousName" && plan[k] === null ||
      typeof plan[k] === "string")) && plan.requiresAdmin === true && plan.phase === "owner-signed" &&
    /^0x[a-f0-9]{64}$/.test(plan.transactionHash) && /^0x[a-f0-9]{64}$/.test(plan.lockHash) &&
    (telegram || plan.lockHash !== QA_ACHIEVEMENTS_OWNER) && /^0x[a-f0-9]+$/.test(plan.transactionHex) &&
    plan.transactionHex.length <= 100000;
}

export default async function profile(request, context) {
  if (context.site?.id !== id || request.url !== service ||
      (context.deploy?.context && context.deploy.context !== "production")) return reply(404);
  if (request.method !== "GET" && request.method !== "POST") return reply(405);
  if (request.headers.get("origin") !== origin) return reply(403);
  let plan;
  if (request.method === "POST") {
    if (request.headers.get("content-type") !== "application/json" || request.headers.has("content-encoding")) return reply(415);
    if (!request.body || Number(request.headers.get("content-length")) > 104096) return reply(413);
    try {
      const body = await request.arrayBuffer();
      if (body.byteLength > 104096) return reply(413);
      plan = JSON.parse(new TextDecoder("utf8",{fatal:true}).decode(body));
      if (!memberPlan(plan)) return reply(400);
    } catch {return reply(400);}
  }
  let signer, lock;
  try {
    const key = Netlify.env.get("QA_PROFILE_SIGNING_KEY");
    if (!/^0x[0-9a-f]{64}$/.test(key)) return reply(503);
    signer = new ProfileSigner(key);
    lock = (await signer.getRecommendedAddressObj()).script;
    if (lock.hash() === QA_ACHIEVEMENTS_OWNER || !/^0x12[0-9a-f]{40}00$/.test(lock.args)) return reply(503);
  } catch {return reply(503);}
  if (!plan) return reply(200,{args:lock.args});
  try {
    // Neither the Origin header nor the claimed role authorizes a signature.
    // The shared verifier reconstructs the exact Profile transaction using
    // committed parents, verifies the member and the full service refund,
    // checks live inputs, then matches the signer to input group 1.
    if (lock.hash() === plan.lockHash || !ccc.Transaction.fromBytes(plan.transactionHex).outputs[1]?.lock.eq(lock))
      return reply(422);
    const signed = await signQaOnboarding(signer, plan, () => !request.signal.aborted);
    if (signed.phase !== "signed" || signed.transactionHash !== plan.transactionHash) return reply(422);
    return reply(200, {witness:ccc.Transaction.fromBytes(signed.transactionHex).witnesses[1]});
  } catch {return reply(422);}
}
