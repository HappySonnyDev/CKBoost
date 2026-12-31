import { ccc } from "@ckb-ccc/core";
import { validateRequest } from "../../ssri-compat-bridge.cjs";
import { getIsolatedRuntime } from "../runtime.mjs";
import { executeNative, limit, readJson } from "./native.mjs";

const origin = "https://ckboost-revamp-qa.netlify.app";
const siteId = "0666e979-ff70-45ab-8ad2-cc385406114b";
export const config = {
  path: "/api/qa/ssri", method: "POST",
  rateLimit: { action: "rate_limit", aggregateBy: ["ip"], windowSize: 60, windowLimit: 90 },
};

// Bind each SDK method to a specific outpoint, type hash and argument count.
// The runtime checks the digest of the entire reviewed Testnet v6 deployment.
const runtime = getIsolatedRuntime();
const rules = new Map();
const methodPath = name => ccc.hashCkb(ccc.bytesFrom(name, "utf8")).slice(0, 18);
function allow(name, methods) {
  const entry = runtime.current.testnet[name];
  rules.set(entry.transactionHash + ":" + Number(entry.index), {
    name, hash: entry.typeHash,
    methods: new Map(Object.entries(methods).map(([method, counts]) => [methodPath(method), counts])),
  });
}
allow("ckboostProtocolType", { "CKBoostProtocol.update_protocol": [2] });
allow("ckboostUserType", { "CKBoostUser.submit_quest": [2], "CKBoostUser.update_verification_data": [2] });
allow("ckboostCampaignType", { "CKBoostCampaign.update_campaign": [2], "CKBoostCampaign.approve_completion": [4] });
allow("ckboostTippingType", { "CKBoostTipping.update_tipping": [2, 3] });
allow("ckboostAchievementType", { "CKBoostAchievement.claim_achievement": [1], "CKBoostAchievement.update_achievement": [2] });
allow("ckboostPointsUdt", {
  "UDT.name": [0], "UDT.symbol": [0], "UDT.decimals": [0], "UDT.icon": [0], "UDT.transfer": [3], "UDT.mint": [3],
});

function scoped(name, args, path) {
  if (name === "ckboostProtocolType") return args === runtime.protocol.typeScript.args;
  if (name === "ckboostPointsUdt") return args === runtime.protocol.typeHash;
  if (args === "0x") {
    // Legacy SDK constructors send empty args for the first state cell.
    return (name === "ckboostCampaignType" && path === methodPath("CKBoostCampaign.update_campaign")) ||
      name === "ckboostUserType" ||
      (name === "ckboostAchievementType" && path === methodPath("CKBoostAchievement.update_achievement"));
  }
  // ConnectedTypeID table with exact offsets, type_id and QA connected_key.
  return /^0x4c0000000c0000002c000000[0-9a-f]{128}$/.test(args) &&
    args.endsWith(runtime.protocol.typeHash.slice(2));
}

const version = methodPath("SSRI.version"), methods = methodPath("SSRI.get_methods");
const hasMethods = methodPath("SSRI.has_methods");
function allowed(body) {
  const [hash, index, [path, ...args], script] = body.params;
  const rule = rules.get(hash.toLowerCase() + ":" + index);
  if (!rule) return false;
  if (body.method === "run_script_level_code") {
    return (path === version && args.length === 0) ||
      (path === methods && args.length === 2 && args.every(a => a.length === 18)) ||
      (path === hasMethods && args.length === 1 && args[0].length <= 4096);
  }
  // Existing readiness probe also verifies the legacy transaction adapter.
  if (body.method === "run_script_level_tx") {
    return path === version && args.length === 0 && script.hash === ccc.Transaction.from({}).hash()
      && script.witnesses.length === 0;
  }
  return body.method === "run_script_level_script" && script.hash_type === "type" &&
    script.code_hash === rule.hash && scoped(rule.name, script.args, path) && rule.methods.get(path)?.includes(args.length);
}

function resultOf(rpc, id) {
  if (rpc?.jsonrpc !== "2.0" || rpc.id !== id || ("result" in rpc) === ("error" in rpc)) {
    throw Error("Invalid executor response.");
  }
  if (rpc.error) {
    // Preserve SDK execution codes (including 1003/1004), never return logs.
    if (!Number.isSafeInteger(rpc.error.code)) throw Error("Invalid executor error.");
    return { error: { code: rpc.error.code, message: "QA script execution failed." } };
  }
  const { content, cell_deps } = rpc.result;
  if (typeof content !== "string" || !/^0x(?:[\da-f]{2})*$/i.test(content) ||
      !Array.isArray(cell_deps) || cell_deps.length > 1000) throw Error("Invalid result.");
  const deps = cell_deps.map(({ tx_hash, index }) => {
    if (typeof tx_hash !== "string" || !/^0x[\da-f]{64}$/i.test(tx_hash) ||
        typeof index !== "string" || !/^0x(?:0|[1-9a-f][\da-f]{0,7})$/i.test(index)) {
      throw Error("Invalid dependency.");
    }
    return { tx_hash, index };
  });
  return { result: { content, cell_deps: deps } };
}

// Per-instance backstop in addition to the per-IP Netlify limit.
export function makeHandler(execute) {
  let tokens = 24, updated = performance.now(), active = 0;
  return async function handler(req, context) {
    let id = null;
    const send = (status, data) => Response.json({ jsonrpc: "2.0", id, ...data }, {
      status, headers: {
        "cache-control": "no-store", "x-content-type-options": "nosniff",
        "cross-origin-resource-policy": "same-origin", ...(status === 429 ? { "retry-after": "1" } : {}),
      },
    });
    const fail = (status, message) => send(status, { error: { code: -32000 - status, message } });
    if (context?.site?.id !== siteId || req.url !== origin + config.path ||
        req.headers.get("origin") !== origin ||
        (req.headers.has("sec-fetch-site") && req.headers.get("sec-fetch-site") !== "same-origin")) {
      return fail(403, "Invalid QA origin.");
    }
    if (req.method !== "POST") return fail(405, "POST required.");
    if (req.headers.has("content-encoding") ||
        !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers.get("content-type") ?? "")) {
      return fail(415, "JSON required.");
    }
    if (Number(req.headers.get("content-length")) > limit) return fail(413, "Request too large.");
    const now = performance.now();
    tokens = Math.min(24, tokens + (now - updated) / 500);
    updated = now;
    if (tokens < 1 || active >= 2) return fail(429, "QA executor busy.");
    tokens--;
    active++;
    try {
      let body;
      try {
        const input = await readJson(req.body);
        if (typeof input?.method !== "string" || (typeof input.id === "string" && input.id.length > 128)) {
          return fail(400, "Invalid SSRI request.");
        }
        body = validateRequest(input);
        id = body.id;
      } catch (error) {
        return error instanceof RangeError ? fail(413, "Request too large.") : fail(400, "Invalid SSRI request.");
      }
      if (!allowed(body)) return fail(403, "Unreviewed QA operation.");
      const signal = AbortSignal.any([req.signal, AbortSignal.timeout(21000)]);
      const rpc = await execute(body, signal);
      return send(200, resultOf(rpc, id));
    } catch {
      return fail(503, "QA executor unavailable.");
    } finally {
      active--;
    }
  };
}

export default makeHandler(executeNative);
