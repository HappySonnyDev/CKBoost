// Build unsigned bodies from the actual dapp builder without network access.
// Use the same synthetic fee outpoint and VM code slot as refund_vm.rs.
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { writeFileSync } from "node:fs";
import assert from "node:assert/strict";
const require = createRequire(import.meta.url);
const dapp = fileURLToPath(new URL("../../../dapp/", import.meta.url));
const esbuild = require("../../../../netlify-tools/node_modules/esbuild");
const source = `
import {ccc} from '@ckb-ccc/connector-react';
import {originalRefundBody,auditPoint} from '@/lib/revamp/original-funding-refund';
import {workflowOperatorLock} from '@/lib/revamp/reward-workflow-code';
import audit from '@/config/qa-original-funding-audit.json';
const feeCell=ccc.Cell.from({
  outPoint:{txHash:'0x'+'7b'.repeat(32), index:0},
  cellOutput:{lock:workflowOperatorLock(), capacity:10000000000n},
  outputData:'0x'
});
const vmCode=auditPoint('0x4f2a52c1a83b956c8bfa04b5216fb2b70831547f68ad6f9e3d929c8d36e380cd:2');
const bodies=audit.records.map(r=>ccc.hexFrom(originalRefundBody(r.id,vmCode,feeCell).tx.toBytes()));
process.stdout.write(JSON.stringify(bodies));
`;
const bundle = await esbuild.build({
  absWorkingDir: dapp,
  stdin: {
    contents: source,
    loader: "ts",
    resolveDir: dapp,
    sourcefile: "refund-vm-body.ts",
  },
  bundle: true,
  write: false,
  platform: "node",
  format: "cjs",
  external: ["ethers"],
  banner: {
    js: 'globalThis.fetch=async()=>{throw Error("Offline only")}; globalThis.WebSocket=class{constructor(){throw Error("Offline only")}}; console.log=console.info=console.warn=()=>{};',
  },
});
const result = spawnSync(process.execPath, ["-"], {
  cwd: dapp,
  encoding: "utf8",
  input: bundle.outputFiles[0].text,
  env: { NODE_ENV: "test" },
});
assert.equal(result.status, 0, result.stderr.slice(0, 512));
const bodies = JSON.parse(result.stdout);
assert.equal(bodies.length, 2);
assert(bodies.every((b) => /^0x[0-9a-f]+$/.test(b)));
writeFileSync("target/unsigned.json", result.stdout, { mode: 0o600 });
