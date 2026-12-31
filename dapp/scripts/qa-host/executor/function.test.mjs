import assert from "node:assert/strict";
import test from "node:test";
import { ccc, ssri } from "@ckb-ccc/connector-react";
import { getIsolatedRuntime } from "../runtime.mjs";
import handler, { config, makeHandler } from "./function.mjs";
import { image, limit, verify } from "./native.mjs";
import { SSRI_IMAGE } from "../../ssri-qa.mjs";

const origin = "https://ckboost-revamp-qa.netlify.app";
const url = origin + "/api/qa/ssri";
const context = { site: { id: "0666e979-ff70-45ab-8ad2-cc385406114b" } };
const runtime = getIsolatedRuntime();
const cells = runtime.current.testnet;
const protocol = cells.ckboostProtocolType;
const zero = "0x" + "00".repeat(32);
const connected = "0x4c0000000c0000002c000000" + "01".repeat(32) + runtime.protocol.typeHash.slice(2);
const path = name => ccc.hashCkb(ccc.bytesFrom(name, "utf8")).slice(0, 18);
const point = cell => ({ txHash: cell.transactionHash, index: cell.index });
const version = {
  jsonrpc: "2.0", id: 1, method: "run_script_level_code",
  params: [protocol.transactionHash, Number(protocol.index), [path("SSRI.version")]],
};
function request(body = version, options = {}) {
  const { address = url, headers, method = "POST" } = options;
  return new Request(address, {
    method, headers: { origin, "content-type": "application/json", ...headers },
    body: method !== "GET" ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined,
  });
}
function success({ id }) {
  return { jsonrpc: "2.0", id, result: { content: "0x00", cell_deps: [] } };
}

test("unbundled handler has no fallback, validates image pins, routes only the QA POST", async () => {
  assert.equal(image, SSRI_IMAGE);
  assert.throws(() => verify("/app/ssri-server", Buffer.from("modified")), /mismatch/);
  assert.deepEqual(config, {
    path: "/api/qa/ssri", method: "POST",
    rateLimit: { action: "rate_limit", aggregateBy: ["ip"], windowSize: 60, windowLimit: 90 },
  });
  const result = await handler(request(), context);
  assert.equal(result.status, 503);
  assert.equal(result.headers.get("cache-control"), "no-store");
  assert.ok(!(await result.text()).includes("linux"));
});

test("wrong site, URL, origin, content type, size or method never starts native code", async () => {
  let runs = 0;
  const serve = makeHandler(() => runs++);
  assert.equal((await serve(request(), { site: { id: "other" } })).status, 403);
  const missing = request();
  missing.headers.delete("origin");
  assert.equal((await serve(missing, context)).status, 403);
  for (const [options, expected] of [
    [{ address: url.replace("https:", "http:") }, 403],
    [{ address: origin + "/.netlify/functions/qa-ssri" }, 403],
    [{ address: url + "?proxy=1" }, 403],
    [{ address: "https://preview.example/api/qa/ssri" }, 403],
    [{ headers: { origin: "https://other.invalid" } }, 403],
    [{ headers: { "sec-fetch-site": "cross-site" } }, 403],
    [{ method: "OPTIONS" }, 405], [{ method: "GET" }, 405],
    [{ headers: { "content-encoding": "gzip" } }, 415],
    [{ headers: { "content-type": "text/plain" } }, 415],
    [{ headers: { "content-length": String(limit + 1) } }, 413],
  ]) {
    const response = await serve(request(version, options), context);
    assert.equal(response.status, expected);
    assert.equal(response.headers.get("access-control-allow-origin"), null);
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
  assert.equal((await serve(request(" ".repeat(limit + 1)), context)).status, 413);
  assert.equal(runs, 0);
});

test("no batches, RPC relay, broadcast, extra fields, arbitrary code or unplanned contexts", async () => {
  let runs = 0;
  const serve = makeHandler(() => runs++);
  for (const body of [
    "{", [version], { ...version, method: "send_transaction" }, { ...version, method: "sendTransaction" },
    { ...version, method: "run_script_level_tx" }, { ...version, method: "constructor" },
    { ...version, target: "https://external.invalid" }, { ...version, id: "x".repeat(129) },
  ]) assert.equal((await serve(request(body), context)).status, 400);
  const [hash, , paths] = version.params;
  for (const params of [
    [hash, 99, paths], [zero, 0, paths],
    [cells.ckboostFundingLock.transactionHash, Number(cells.ckboostFundingLock.index), paths],
    [hash, 0, [path("CKBoostProtocol.update_protocol")]], [hash, 0, [...paths, "0x"]],
  ]) assert.equal((await serve(request({ ...version, params }), context)).status, 403);
  assert.equal(runs, 0);
});

test("real CCC request envelopes and QA script pairings survive the compatibility adapter", async () => {
  const calls = [];
  const serve = makeHandler(body => { calls.push(body); return success(body); });
  const sdk = new ssri.ExecutorJsonRpc(url, { transport: { request: async body => {
    const res = await serve(request(body), context);
    assert.equal(res.status, 200);
    return res.json();
  } } });
  const tx = ccc.Transaction.from({});
  await sdk.runScript(point(protocol), "SSRI.version", []);
  await sdk.runScript(point(protocol), "SSRI.version", [], { tx });
  assert.equal(calls[0].method, "run_script_level_code");
  assert.equal(calls[1].method, "run_script_level_tx");
  assert.equal(calls[1].params[3].hash, tx.hash());
  assert.equal("inner" in calls[1].params[3], false);
  const signed = structuredClone(calls[1]);
  signed.method = "run_script_level_transaction";
  const { hash, ...inner } = signed.params[3];
  signed.params[3] = { hash, inner: { ...inner, witnesses: ["0x01"] } };
  assert.equal((await serve(request(signed), context)).status, 403);

  for (const [cell, name, args, count] of [
    [protocol, "CKBoostProtocol.update_protocol", runtime.protocol.typeScript.args, 2],
    [cells.ckboostUserType, "CKBoostUser.submit_quest", "0x", 2],
    [cells.ckboostUserType, "CKBoostUser.update_verification_data", "0x", 2],
    [cells.ckboostUserType, "CKBoostUser.update_verification_data", connected, 2],
    [cells.ckboostCampaignType, "CKBoostCampaign.update_campaign", "0x", 2],
    [cells.ckboostCampaignType, "CKBoostCampaign.approve_completion", connected, 4],
    [cells.ckboostAchievementType, "CKBoostAchievement.update_achievement", "0x", 2],
    [cells.ckboostAchievementType, "CKBoostAchievement.claim_achievement", connected, 1],
    [cells.ckboostPointsUdt, "UDT.name", runtime.protocol.typeHash, 0],
    [cells.ckboostTippingType, "CKBoostTipping.update_tipping", connected, 2],
    [cells.ckboostTippingType, "CKBoostTipping.update_tipping", connected, 3],
  ]) {
    const script = ccc.Script.from({ codeHash: cell.typeHash, hashType: "type", args });
    const data = count ? [ccc.hexFrom(tx.toBytes()), ...Array(count - 1).fill("0x00")] : [];
    await sdk.runScript(point(cell), name, data, { script });
    assert.equal(calls.at(-1).method, "run_script_level_script");
  }
  for (const change of [
    p => { p[3].code_hash = protocol.typeHash; },
    p => { p[3].hash_type = "data"; },
    p => { p[3].args = connected.slice(0, -64) + zero.slice(2); },
    p => { p[3].args = "0x"; },
    p => { p[2][0] = path("CKBoostCampaign.update_campaign"); },
    p => { p[2].push("0x"); },
  ]) {
    const copy = structuredClone(calls.at(-1));
    change(copy.params);
    assert.equal((await serve(request(copy), context)).status, 403);
  }
  assert.equal(calls.length, 13);
});

test("executor response is bounded to SDK results or sanitized errors", async () => {
  const send = async rpc => makeHandler(() => rpc)(request(), context);
  const result = success(version);
  result.result.cell_deps.push({ tx_hash: zero, index: "0x0", log: "secret" });
  result.log = "secret";
  const answer = await send(result);
  assert.equal(answer.status, 200);
  assert.deepEqual((await answer.json()).result.cell_deps, [{ tx_hash: zero, index: "0x0" }]);
  const error = { code: 1003, message: "private details", data: "internal" };
  const failed = await send({ jsonrpc: "2.0", id: 1, error });
  assert.deepEqual((await failed.json()).error, { code: 1003, message: "QA script execution failed." });
  for (const rpc of [null, { ...result, id: 2 }, { ...result, error }, { ...result, result: "raw" },
    { ...result, result: { content: "0x00", cell_deps: [{}] } }]) {
    assert.equal((await send(rpc)).status, 503);
  }
});

test("concurrent processes and per-instance bursts are limited", async () => {
  const pending = Promise.withResolvers();
  const serve = makeHandler(async body => { await pending.promise; return success(body); });
  const batch = [serve(request(), context), serve(request(), context)];
  const rejected = await serve(request(), context);
  assert.equal(rejected.status, 429);
  assert.equal(rejected.headers.get("retry-after"), "1");
  pending.resolve();
  for (const result of await Promise.all(batch)) assert.equal(result.status, 200);
  for (let n = 0; n < 22; n++) assert.equal((await serve(request(), context)).status, 200);
  assert.equal((await serve(request(), context)).status, 429);
});
