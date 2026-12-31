// Fixed read-only public Testnet RPC. Save only resolved cells and recipe witnesses.
// The fixtures contain no wallet signatures and cannot be submitted.
import { createRequire } from "node:module";
import { writeFileSync, mkdirSync } from "node:fs";
import assert from "node:assert/strict";
const { ccc } = createRequire(
  new URL("../../../dapp/package.json", import.meta.url)
)("@ckb-ccc/core");
const historicalOnly = process.argv[2] === "--historical";
assert.equal(process.argv.length, historicalOnly ? 3 : 2);
const url = "https://testnet.ckbapp.dev/";
const transport = globalThis.fetch;
globalThis.fetch = (target, options) => {
  assert(String(target) === url && options.method === "POST");
  for (const { method } of [JSON.parse(options.body)].flat())
    assert(
      [
        "get_header_by_number",
        "get_transaction",
        "get_live_cell",
        "get_tip_header",
      ].includes(method)
    );
  return transport(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: options.body,
    redirect: "error",
    credentials: "omit",
    signal: AbortSignal.timeout(24000),
  });
};
const client = new ccc.ClientPublicTestnet({
  url,
  fallbacks: [],
  timeout: 22000,
});
const genesis =
  "0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606";
assert.equal((await client.getHeaderByNumberNoCache(0)).hash, genesis);
const tip = await client.getTipHeader();
const protocol =
  "0x5b0cb77c856420c24ba84070b9b0baeed5d63a23148c0dc0652e09155de03c88:0";
const code =
  "0x4f2a52c1a83b956c8bfa04b5216fb2b70831547f68ad6f9e3d929c8d36e380cd:2";
const token =
  "0xbf6fb538763efec2a70a6a3dcb7242787087e1030c4e7d86585bc63a9d337f5f:0";
const wallet = [
  "0xf8de3bb47d055cdf460d93a2a6e1b05f7432f9777c8c474abf4eec1d4aee5d37:0",
  "0xec18bf0d857c981c3d1f4e17999b9b90c484b303378e94de1a57b0872f5d4602:0",
];
const section4 =
  "0xf2b9bbbf5d19096f53a91675f36d20889cbe18a948ecc139dc11de53359cfd23";
const section1 =
  "0xbdd56949e2d2d3acedf2ca56c910ff8639d07ad5db8998b3ac81c0e0893f8046";
const campaigns = [
  {
    campaign: section4 + ":0",
    pool: "0xe6fd0e455f5e821075cc2b6677d3bbe1d26dd4faa69972d093cea9cc42e246d5:0",
    since: 1797417180,
    inputs: [section4 + ":3"],
  },
  {
    campaign: section1 + ":0",
    pool: "0x5fcdb8551ffd5110c6272d192c52bc33cc6503c4319f63c4b8f47893f54adb9c:0",
    since: 1797385920,
    inputs: [
      section1 + ":3",
      "0xf025052447c81a49730b2feec9afb2cd5bffa08120d0610d32e6fe5905bcbec0:0",
    ],
  },
];
const cells = {},
  receipts = new Map();
const key = (p) => p.txHash + ":" + p.index;
function op(k) {
  const [txHash, index] = k.split(":");
  return ccc.OutPoint.from({ txHash, index });
}
async function receipt(hash) {
  if (!receipts.has(hash))
    receipts.set(
      hash,
      (async () => {
        const r = await client.getTransactionNoCache(hash);
        assert(
          r.status === "committed" &&
            r.blockNumber + 5n <= tip.number &&
            r.transaction.hash() === hash
        );
        assert.equal(
          (await client.getHeaderByNumberNoCache(r.blockNumber)).hash,
          r.blockHash
        );
        return r.transaction;
      })()
    );
  return receipts.get(hash);
}
function save(k, output, data) {
  const packed = {
    outpoint: ccc.hexFrom(op(k).toBytes()),
    output: ccc.hexFrom(output.toBytes()),
    data,
  };
  if (cells[k]) assert.deepEqual(cells[k], packed);
  cells[k] = packed;
}
async function live(k) {
  const c = await client.getCellLiveNoCache(op(k), true, true);
  assert(c && key(c.outPoint) === k, k);
  save(k, c.cellOutput, c.outputData);
}
async function historical(k) {
  if (cells[k]) return;
  const { txHash, index } = op(k);
  const tx = await receipt(txHash);
  save(k, tx.outputs[Number(index)], tx.outputsData[Number(index)]);
}
async function depGroup(k) {
  const raw = ccc.bytesFrom(cells[k].data);
  const count = Number(ccc.numLeFromBytes(raw.slice(0, 4)));
  assert(count <= 16 && raw.length === 4 + count * 36);
  for (let i = 0; i < count; i++)
    await historical(
      key(ccc.OutPoint.fromBytes(raw.slice(4 + i * 36, 40 + i * 36)))
    );
}
const current = [
  protocol,
  code,
  token,
  ...wallet,
  ...campaigns.flatMap((s) => [s.campaign, s.pool, ...s.inputs]),
];
for (let i = 0; i < current.length; i += 3)
  await Promise.all(
    current.slice(i, i + 3).map(historicalOnly ? historical : live)
  );
await depGroup(wallet[0]);
for (const k of current) {
  const o = ccc.CellOutput.fromBytes(cells[k].output);
  console.log(k, o.type?.hash(), o.lock.hash(), ccc.hashCkb(cells[k].data));
}
const history = [];
for (const txHash of [
  section4,
  section1,
  "0xda9a5cfcf16300a3226a94606cdc82da3f99c22f813ea82e5d6c482c881cbc26",
]) {
  const tx = await receipt(txHash);
  const inputs = tx.inputs.map((i) => key(i.previousOutput));
  await Promise.all(inputs.map(historical));
  const index = inputs.findIndex(
    (k) =>
      ccc.CellOutput.fromBytes(cells[k].output).lock.codeHash ===
      "0x02d6e4938526bcdc5a692f2f2f8a79373beb76b7e7b7588b34a3861fe0219707"
  );
  assert(index >= 0);
  const deps = tx.cellDeps;
  for (let i = 0; i < deps.length; i += 3)
    await Promise.all(
      deps.slice(i, i + 3).map((d) => historical(key(d.outPoint)))
    );
  for (const d of deps)
    if (d.depType === "depGroup") await depGroup(key(d.outPoint));
  tx.witnesses = tx.witnesses.map((w) => {
    if (w === "0x") return w;
    const { outputType } = ccc.WitnessArgs.fromBytes(w);
    return outputType
      ? ccc.hexFrom(ccc.WitnessArgs.from({ outputType }).toBytes())
      : "0x";
  });
  assert.equal(tx.hash(), txHash);
  history.push({ raw: ccc.hexFrom(tx.toBytes()), txHash, index });
  console.log("Replay", txHash, index);
}
assert.equal(history.length, 3);
mkdirSync("target", { recursive: true });
writeFileSync(
  "target/vm.json",
  JSON.stringify({
    genesis,
    protocol,
    code,
    token,
    wallet,
    campaigns,
    cells,
    history,
  }),
  { mode: 0o600 }
);
