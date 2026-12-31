// Node-only. The deployment builds from public-runtime.json without access to
// the workstation's QA profile. Only the two explicit local commands below
// open that file. Never import this module into a client or server bundle.
import { strict as assert } from "node:assert";
import { closeSync, constants, fstatSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { ccc } from "@ckb-ccc/core";
import { REVIEWER_ACCESS_RELEASE } from "../../lib/ckb/reviewer-access-release-pins.mjs";
import { COMMUNITY_RELEASE } from "../../lib/ckb/community-release-pins.mjs";
import { QA_FUNDING_RELEASE } from "../../lib/ckb/qa-funding-release-pins.mjs";
import {
  canonical, ISOLATED_QA_PINS, validateIsolatedRuntimeConfig as rebuild,
} from "../../lib/ckb/isolated-runtime.mjs";

const source = new URL("../../.qa-local/reviewer-upgrade/active-runtime.json", import.meta.url);
const target = new URL("./public-runtime.json", import.meta.url);
const profile = "0x4faf44b759bbcd6218fdb86acb3a27b28c1d41a867c21a60d0b169745563ee06";
const protocol = "0x4eacaf9b1a120d2bfd99f26fcedfdcfe6ef116484e9b478b0a104a872316e034";
const revision = "0x84c87f15bb874c15a8f0596823ad835238cbd861b746da2b9b0fbf0b5c6b3b44";
const contracts = [
  "ckboostProtocolType", "ckboostUserType", "ckboostPointsUdt", "ckboostFundingLock",
  "ckboostTippingType", "ckboostAchievementType", "ckboostProtocolLock", "ckboostCampaignType",
];

function checkedLocalProfile() {
  const fd = openSync(source, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > 250_000) throw Error();
    const r = rebuild(JSON.parse(readFileSync(fd, "utf8")));
    if (r.schema !== "ckboost-isolated-testnet-runtime/v6" || r.network !== "testnet" ||
        r.profileHash !== profile || r.protocol.typeHash !== protocol ||
        r.revisionHash !== revision || r.fundingReclaim?.revisionHash !== revision ||
        r.fundingReclaim.parentRevisionHash !== r.communityAuthorization.revisionHash ||
        r.rpcUrl !== "https://testnet.ckbapp.dev/") throw Error();
    return r;
  } catch {
    // Never print offending private JSON, including parse errors.
    throw Error("The isolated QA v6 + funding source failed reconstruction or identity checks.");
  } finally {
    closeSync(fd);
  }
}

function script({ codeHash, hashType, args }) {
  return { codeHash, hashType, args };
}
function pin({ transactionHash, index, typeHash, dataHash }) {
  return { transactionHash, index, typeHash, dataHash };
}
function deployment(code) {
  const { contractName, contractSize, isTypeId, typeScript } = code;
  return { ...pin(code), contractName, contractSize, isTypeId, ...(typeScript ? { typeScript: script(typeScript) } : {}) };
}
function release({ releaseId, transactionHash, blockNumber, revisionHash, codes }) {
  return {
    releaseId, transactionHash, blockNumber, revisionHash,
    codes: codes.map(code => ({ name: code.name, ...pin(code), byteLength: code.byteLength })),
  };
}

// Field allowlist at every depth. No object from the input is spread or
// serialized wholesale. Deployment outpoints are public identifiers only.
function project(r) {
  const { adminRegistry: registry, adminTipping: tipping, leaderboardClaim: claim, fundingReclaim: funding } = r;
  const financial = r.sources.adminUpgradeBundle.financial;
  const testnet = Object.fromEntries(contracts.map(name => [name, deployment(r.current.testnet[name])]));
  return {
    schema: r.schema, network: r.network, rpcUrl: r.rpcUrl, executorUrl: "/api/qa/ssri",
    profileHash: r.profileHash, revisionHash: r.revisionHash,
    protocol: { typeHash: r.protocol.typeHash, typeScript: script(r.protocol.typeScript) },
    current: { testnet: { ...testnet, ckboostUserLock: null } },
    claimablePool: deployment(r.claimablePool),
    adminRegistry: {
      schema: registry.schema, network: registry.network, protocolTypeHash: registry.protocolTypeHash,
      typeScript: script(registry.typeScript), codeTypeScript: script(registry.codeTypeScript),
      codeDataHash: registry.codeDataHash,
    },
    adminTipping: {
      schema: tipping.schema, network: tipping.network, releaseId: tipping.releaseId,
      protocolTypeHash: tipping.protocolTypeHash, registryTypeHash: tipping.registryTypeHash,
      scripts: {
        protocolLock: script(tipping.scripts.protocolLock), tippingType: script(tipping.scripts.tippingType),
        fundingLock: script(tipping.scripts.fundingLock),
      },
    },
    reviewerAuthorization: { schema: r.reviewerAuthorization.schema, ...release(r.reviewerAuthorization) },
    communityAuthorization: release(r.communityAuthorization),
    leaderboardClaim: {
      profileHash: claim.profileHash, protocolHash: claim.protocolHash, typeScript: script(claim.typeScript),
      outPoint: { txHash: claim.outPoint.txHash, index: claim.outPoint.index },
      dataHash: claim.dataHash, byteLength: claim.byteLength,
    },
    fundingReclaim: {
      ...pin(funding), parentRevisionHash: funding.parentRevisionHash, revisionHash: funding.revisionHash,
      blockNumber: funding.blockNumber, byteLength: funding.byteLength,
    },
    // Match the narrow paths used by reward scope, endorsement history and
    // reviewedCommunityRevision. The funding marker is bound by the digest.
    sources: {
      protocolManifest: { protocolLockScript: script(r.sources.protocolManifest.protocolLockScript) },
      adminUpgradeBundle: { financial: {
        protocolLock: pin(financial.protocolLock), tippingType: pin(financial.tippingType),
        fundingLock: pin(financial.fundingLock),
      } },
      fundingUpgradeBundle: { parentRevisionHash: funding.parentRevisionHash },
    },
  };
}

function publicFieldsOnly(value, path = "") {
  if (value === null || typeof value === "boolean" || Number.isSafeInteger(value)) return;
  if (typeof value === "string") {
    const maxLength = path === ".sources.protocolManifest.protocolLockScript.args" ? 154 : 130;
    if (value.length > maxLength ||
        (value !== "https://testnet.ckbapp.dev/" && value !== "/api/qa/ssri" &&
         !/^[a-zA-Z0-9._/-]+$/.test(value))) throw Error("Unexpected field in QA projection.");
    return;
  }
  if (typeof value !== "object") throw Error("Unexpected QA field type.");
  for (const [key, child] of Object.entries(value)) {
    if (/signature|witness|skeleton|funds|receipt|history|previous|secret|private|payload|raw|inputs|outputs|transaction(?!Hash$)/i.test(key))
      throw Error("Forbidden field in QA projection.");
    publicFieldsOnly(child, path + "." + key);
  }
}

const mode = process.argv[2];
if (mode === "--generate" || mode === "--verify-source") {
  const projected = project(checkedLocalProfile());
  publicFieldsOnly(projected);
  const digest = ccc.hashCkb(ccc.bytesFrom(canonical(projected), "utf8"));
  const published = readFileSync(new URL("./runtime.mjs", import.meta.url), "utf8");
  if (!published.includes('const projectionDigest = "' + digest + '"')) {
    throw Error("Unreviewed QA projection digest " + digest + ". Nothing was written.");
  }
  const text = JSON.stringify(projected, null, 2) + "\n";
  if (mode === "--generate") {
    const fd = openSync(target, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW);
    try { writeFileSync(fd, text); } finally { closeSync(fd); }
  }
  if (readFileSync(target, "utf8") !== text) throw Error("The public QA projection is stale.");
  console.log("Verified public Testnet QA projection", digest);
} else {
  const api = await import("./runtime.mjs");
  const r = api.getIsolatedRuntime();
  test("pinned Testnet QA v6 + funding projection has only public identifiers", () => {
    publicFieldsOnly(r);
    assert.equal(r.network, "testnet");
    assert.equal(r.schema, "ckboost-isolated-testnet-runtime/v6");
    assert.equal(r.profileHash, profile);
    assert.equal(r.protocol.typeHash, protocol);
    assert.equal(ccc.Script.from(r.protocol.typeScript).hash(), protocol);
    assert.equal(r.rpcUrl, "https://testnet.ckbapp.dev/");
    assert.equal(r.executorUrl, "/api/qa/ssri");
    assert.equal(r.revisionHash, revision);
    assert.equal(r.fundingReclaim.revisionHash, revision);
    assert.equal(r.sources.fundingUpgradeBundle.parentRevisionHash, r.communityAuthorization.revisionHash);
    assert.equal(r.current.testnet.ckboostFundingLock.dataHash, r.fundingReclaim.dataHash);
    assert.deepEqual(Object.keys(r.sources).sort(), ["adminUpgradeBundle", "fundingUpgradeBundle", "protocolManifest"]);
    assert.deepEqual(api.ISOLATED_QA_PINS, ISOLATED_QA_PINS.map(({ codeHash }) => ({ codeHash })));
    assert.equal(api.validateIsolatedRuntimeConfig(structuredClone(r)), r);
    assert.equal(api.getIsolatedRuntime(api.isolatedRuntimeEnvironment(r)), r);
    assert.equal(api.isolatedRuntimeEnvironment(r).NEXT_PUBLIC_CKBOOST_ORGANIZER_AUTH_LOCK_HASHES,
      r.current.testnet.ckboostProtocolLock.typeHash);
    assert.throws(() => { r.sources.protocolManifest.protocolLockScript.args = "0x"; });
  });
  test("foreign, stale, missing, injected and malformed fields always fail closed", () => {
    for (const mutate of [
      x => x.network = "mainnet", x => x.executorUrl = "https://example.invalid",
      x => x.rpcUrl = "https://example.invalid", x => delete x.fundingReclaim,
      x => x.sources.fundingUpgradeBundle.parentRevisionHash = revision,
      x => x.sources.extra = {}, x => x.adminRegistry.codeDataHash = protocol,
      x => x.current.testnet.ckboostUserType.index = "0x42",
      x => x.reviewerAuthorization.codes.reverse(), x => x.communityAuthorization.codes.push(undefined),
      x => x.communityAuthorization.codes.extra = true, x => x.extra = undefined,
    ]) {
      const copy = structuredClone(r);
      mutate(copy);
      assert.throws(() => api.validateIsolatedRuntimeConfig(copy));
    }
    assert.throws(() => api.getIsolatedRuntime({ ...api.isolatedRuntimeEnvironment(r), NEXT_PUBLIC_CKB_NETWORK: "mainnet" }));
    assert.throws(() => api.makeFundingUpgradedIsolatedRuntimeConfig(r));
  });
  test("deployment readers require an exact QA scope, canonical inclusion and executable bytes", async () => {
    const binding = r.fundingReclaim;
    const scope = {
      network: "testnet", protocolHash: protocol,
      client: {
        url: r.rpcUrl, addressPrefix: "ckt",
        getHeaderByNumberNoCache: async number => ({ hash: profile, number }),
        getTransactionNoCache: async hash => ({
          status: "committed", blockHash: profile, blockNumber: BigInt(binding.blockNumber),
          transaction: { hash: () => hash, outputs: [{ type: { hash: () => binding.typeHash } }], outputsData: ["0x"] },
        }),
      },
    };
    const readers = api.reviewedQaDeploymentReaders(scope);
    assert.equal(readers.size, 3);
    assert.equal(api.reviewedQaDeploymentReaders({ ...scope, protocolHash: profile }).size, 0);
    assert.equal(api.reviewedQaDeploymentReaders({ ...scope, client: { ...scope.client, url: "https://example.invalid" } }).size, 0);
    await assert.rejects(readers.get(binding.transactionHash)(), /executable/);
    scope.client.getHeaderByNumberNoCache = async number => ({ hash: protocol, number });
    await assert.rejects(api.reviewedQaDeploymentReaders(scope).get(binding.transactionHash)(), /canonical/);
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(api.reviewedQaDeploymentReaders(scope, controller.signal).get(binding.transactionHash)(), /abort/i);
  });
  test("reader checks all seven pinned binaries using tracked releases and a mock Testnet client", async () => {
    const claim = r.leaderboardClaim;
    for (const [binding, codes, pins] of [
      [r.reviewerAuthorization, r.reviewerAuthorization.codes,
        r.reviewerAuthorization.codes.map(code => REVIEWER_ACCESS_RELEASE.codes[code.name])],
      [r.communityAuthorization,
        [...r.communityAuthorization.codes, { typeHash: ccc.Script.from(claim.typeScript).hash() }],
        [...r.communityAuthorization.codes.map(code => COMMUNITY_RELEASE.codes[code.name]), COMMUNITY_RELEASE.claimCode]],
      [r.fundingReclaim, [r.fundingReclaim], [QA_FUNDING_RELEASE]],
    ]) {
      const transaction = {
        hash: () => binding.transactionHash,
        outputs: codes.map(code => ({ type: { hash: () => code.typeHash } })),
        outputsData: pins.map(pin => ccc.hexFrom(readFileSync(new URL("../../public" + pin.path, import.meta.url)))),
      };
      let requests = 0;
      const client = {
        url: r.rpcUrl, addressPrefix: "ckt",
        getHeaderByNumberNoCache: async number => ({ hash: profile, number }),
        getTransactionNoCache: async hash => {
          requests++;
          assert.equal(hash, binding.transactionHash);
          return { status: "committed", blockHash: profile, blockNumber: BigInt(binding.blockNumber), transaction };
        },
      };
      const read = api.reviewedQaDeploymentReaders({ network: "testnet", protocolHash: protocol, client })
        .get(binding.transactionHash);
      assert.equal((await read()).transaction, transaction);
      assert.equal((await read()).blockNumber, BigInt(binding.blockNumber));
      assert.equal(requests, 1);
    }
  });
}
