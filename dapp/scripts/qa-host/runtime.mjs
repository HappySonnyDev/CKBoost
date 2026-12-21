// Browser-only replacement for isolated-runtime.mjs and reviewed-qa-deployment.
// No file access, private profiles, profile overrides or deployment builders.
import { ccc } from "@ckb-ccc/core";
import projection from "./public-runtime.json" with { type: "json" };

const projectionDigest = "0x8fc476873a26fe06e76d1e9fd0d3bf3872c40a41742262919986239476475e7f";

function freeze(value) {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

// Original shared code identities used as a denylist by admin-tipping-capability.
export const ISOLATED_QA_PINS = freeze([
  "0x53769be2ed1d09a9da7c1d71488347449bb76f1212068f7e366939d0d5fd59fa",
  "0xe78893f4703d27e6dc9a8a6495ab86f2e14d51f83c0eb21de0ae5e4437027fe6",
  "0xfcb4b762e3222b603771811b8abe6b054a480a0f5d8011fd9fff266d72189a5e",
  "0x4098902247983e930aca2dc7425600e356ea9a06e25a39d74d4bd796fe395268",
  "0x6bc4f9266a2b146d235f9004859e7cb13a58fc688687bdd41567b0e97779fc01",
  "0x7130876c4a85364fc964fd5677632b6c174d10bcd3bc9ab8323d66f709c99f98",
  "0x458cacb13a3c40e6d046468e7fe3f5c2c93f0581062e269dc9ffec4858346cb6",
].map(codeHash => ({ codeHash })));

function invalid() {
  throw Error("The hosted Testnet QA runtime does not match the reviewed deployment.");
}

// Same key ordering as the source validator. Reject non-JSON values and
// properties that a normal JSON round trip could silently discard.
export function canonical(value) {
  if (value === null || typeof value === "boolean" || typeof value === "string" ||
      (Number.isSafeInteger(value) && !Object.is(value, -0))) return JSON.stringify(value);
  if (typeof value !== "object") invalid();
  const array = Array.isArray(value);
  if (Object.getPrototypeOf(value) !== (array ? Array.prototype : Object.prototype)) invalid();
  const keys = Object.keys(value);
  if (Reflect.ownKeys(value).length !== keys.length + Number(array) ||
      keys.some(key => !Object.hasOwn(Object.getOwnPropertyDescriptor(value, key), "value"))) invalid();
  if (array) {
    if (keys.length !== value.length || keys.some((key, index) => key !== String(index))) invalid();
    return "[" + value.map(canonical).join(",") + "]";
  }
  return "{" + keys.sort().map(key => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
}

const pinned = freeze(projection);
const expected = canonical(pinned);
if (ccc.hashCkb(ccc.bytesFrom(expected, "utf8")) !== projectionDigest) invalid();

export function validateIsolatedRuntimeConfig(value) {
  if (value !== pinned && canonical(value) !== expected) invalid();
  // Never give a caller-supplied object to the signing path.
  return pinned;
}

export function isolatedRuntimeEnvironment(value = pinned) {
  const r = validateIsolatedRuntimeConfig(value);
  return {
    CKBOOST_ISOLATED_QA: "1",
    NEXT_PUBLIC_CKBOOST_ISOLATED_QA: "1",
    NEXT_PUBLIC_CKBOOST_ISOLATED_RUNTIME_PROFILE: JSON.stringify(r),
    NEXT_PUBLIC_CKBOOST_CURRENT_DEPLOYMENTS: JSON.stringify(r.current),
    NEXT_PUBLIC_CKBOOST_ADMIN_REGISTRY: JSON.stringify(r.adminRegistry),
    NEXT_PUBLIC_CKBOOST_ADMIN_TIPPING: JSON.stringify(r.adminTipping),
    NEXT_PUBLIC_CKBOOST_ORGANIZER_AUTH_LOCK_HASHES: r.current.testnet.ckboostProtocolLock.typeHash,
    CKBOOST_ENABLE_TESTNET_SETUP: "0",
    NEXT_PUBLIC_CKB_NETWORK: r.network,
    NEXT_PUBLIC_PROTOCOL_TYPE_ARGS: r.protocol.typeScript.args,
    NEXT_PUBLIC_CKB_RPC_URL: r.rpcUrl,
    NEXT_PUBLIC_CKB_INDEXER_URL: r.rpcUrl,
    NEXT_PUBLIC_SSRI_EXECUTOR_URL: r.executorUrl,
  };
}

export function getIsolatedRuntime(env) {
  if (env !== undefined) {
    for (const [key, value] of Object.entries(isolatedRuntimeEnvironment())) {
      if (env?.[key] !== value) invalid();
    }
  }
  return pinned;
}

function unsupported() {
  throw Error("Hosted QA cannot construct, replace or upgrade a deployment.");
}
export {
  unsupported as makeIsolatedRuntimeConfig,
  unsupported as makeIndependentUserRuntimeConfig,
  unsupported as makeUpgradedIsolatedRuntimeConfig,
  unsupported as makeAdminUpgradedIsolatedRuntimeConfig,
  unsupported as makeReviewerUpgradedIsolatedRuntimeConfig,
  unsupported as makeCommunityUpgradedIsolatedRuntimeConfig,
  unsupported as makeFundingUpgradedIsolatedRuntimeConfig,
};

async function bounded(read, signal) {
  signal?.throwIfAborted();
  let timer, abort;
  const stop = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Error("QA deployment verification timed out.")), 20_000);
    abort = () => reject(signal.reason);
    signal?.addEventListener("abort", abort, { once: true });
  });
  try {
    return await Promise.race([read(), stop]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

// The workstation reconstructs these transactions using archived signed
// skeletons. Hosted QA reads the committed parents directly from Testnet.
// Keep the full transaction in this request only, never in the published JSON.
export function reviewedQaDeploymentReaders(scope, signal) {
  const readers = new Map();
  const client = scope?.client;
  const matches = () => scope?.network === pinned.network && scope.protocolHash === pinned.protocol.typeHash &&
    scope.client === client && client?.addressPrefix === "ckt" &&
    [pinned.rpcUrl, pinned.rpcUrl.slice(0, -1), "https://testnet.ckb.dev/", "https://testnet.ckb.dev"].includes(client.url);
  if (!matches()) return readers;

  function add(binding, codes) {
    const hash = binding.transactionHash, blockNumber = BigInt(binding.blockNumber);
    let verified;
    readers.set(hash, () => verified ??= bounded(async () => {
      if (!matches()) invalid();
      const [parent, header] = await Promise.all([
        client.getTransactionNoCache(hash),
        client.getHeaderByNumberNoCache(blockNumber),
      ]);
      if (!matches() || parent?.status !== "committed" || parent.blockNumber !== blockNumber ||
          !header?.hash || header.number !== blockNumber || header.hash !== parent.blockHash ||
          parent.transaction.hash() !== hash) throw Error("The QA deployment is no longer canonical.");
      const transaction = parent.transaction;
      for (const code of codes) {
        const index = Number(BigInt(code.index)), bytes = transaction.outputsData[index];
        if (code.transactionHash !== hash || transaction.outputs[index]?.type?.hash() !== code.typeHash ||
            !bytes || ccc.bytesFrom(bytes).length !== code.byteLength || ccc.hashCkb(bytes) !== code.dataHash)
          throw Error("The QA executable differs from the reviewed deployment.");
      }
      return { transaction, blockNumber };
    }, signal));
  }

  const { reviewerAuthorization: reviewer, communityAuthorization: community, fundingReclaim: funding,
    leaderboardClaim: claim } = pinned;
  add(reviewer, reviewer.codes);
  add(community, [...community.codes, {
    transactionHash: claim.outPoint.txHash, index: claim.outPoint.index, typeHash: ccc.Script.from(claim.typeScript).hash(),
    byteLength: claim.byteLength, dataHash: claim.dataHash,
  }]);
  add(funding, [funding]);
  return readers;
}
