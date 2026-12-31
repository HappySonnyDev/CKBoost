// Node build input only. Never bundle the active profile or its validator.
import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";
import { validateIsolatedRuntimeConfig } from "../../lib/ckb/isolated-runtime.mjs";
import { QA_DEFAULT_PROFILE, QA_PROFILE_PROTOCOL_HASH } from "../qa-profile.mjs";

const profile = new URL("../../.qa-local/reviewer-upgrade/active-runtime.json", import.meta.url);
const revision = "0x84c87f15bb874c15a8f0596823ad835238cbd861b746da2b9b0fbf0b5c6b3b44";
const contracts = [
  "ckboostProtocolType", "ckboostUserType", "ckboostPointsUdt", "ckboostFundingLock",
  "ckboostTippingType", "ckboostAchievementType", "ckboostProtocolLock", "ckboostCampaignType",
];

function readProfile() {
  const fd = openSync(profile, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > 250_000) throw Error("Invalid QA profile file.");
    return JSON.parse(readFileSync(fd, "utf8"));
  } finally {
    closeSync(fd);
  }
}

function script({ codeHash, hashType, args }) {
  return { codeHash, hashType, args };
}

function deployment({ transactionHash, index, typeHash, dataHash, contractSize, isTypeId, typeScript }) {
  return {
    transactionHash, index, typeHash, dataHash, contractSize, isTypeId,
    ...(typeScript ? { typeScript: script(typeScript) } : {}),
  };
}

/** Project only public read identities. This is not a signing or deployment profile. */
export function publicRuntime() {
  const r = validateIsolatedRuntimeConfig(readProfile());
  if (r.schema !== "ckboost-isolated-testnet-runtime/v6" || r.network !== "testnet" ||
      r.profileHash !== QA_DEFAULT_PROFILE.profileHash || r.revisionHash !== revision ||
      r.protocol.typeHash !== QA_PROFILE_PROTOCOL_HASH || r.rpcUrl !== "https://testnet.ckbapp.dev/") {
    throw Error("The read-only preview requires the reviewed independent Testnet v6 revision.");
  }
  const { adminRegistry, adminTipping, leaderboardClaim } = r;
  const financial = r.sources.adminUpgradeBundle.financial;
  const testnet = Object.fromEntries(contracts.map(name => [name, deployment(r.current.testnet[name])]));
  return {
    schema: r.schema, network: r.network, rpcUrl: r.rpcUrl,
    profileHash: r.profileHash, revisionHash: r.revisionHash,
    protocol: { typeHash: r.protocol.typeHash, typeScript: script(r.protocol.typeScript) },
    current: { testnet: { ...testnet, ckboostUserLock: null } },
    // Public script pins needed to verify published results and prior endorsements.
    // Copy no manifests, deployment witnesses, or transaction payloads.
    sources: {
      protocolManifest: { protocolLockScript: script(r.sources.protocolManifest.protocolLockScript) },
      adminUpgradeBundle: { financial: {
        protocolLock: deployment(financial.protocolLock),
        tippingType: deployment(financial.tippingType),
        fundingLock: deployment(financial.fundingLock),
      } },
    },
    claimablePool: deployment(r.claimablePool),
    adminRegistry: {
      schema: adminRegistry.schema, network: adminRegistry.network,
      protocolTypeHash: adminRegistry.protocolTypeHash,
      typeScript: script(adminRegistry.typeScript), codeTypeScript: script(adminRegistry.codeTypeScript),
    },
    adminTipping: {
      schema: adminTipping.schema, network: adminTipping.network, releaseId: adminTipping.releaseId,
      protocolTypeHash: adminTipping.protocolTypeHash, registryTypeHash: adminTipping.registryTypeHash,
      scripts: {
        protocolLock: script(adminTipping.scripts.protocolLock),
        tippingType: script(adminTipping.scripts.tippingType),
        fundingLock: script(adminTipping.scripts.fundingLock),
      },
    },
    leaderboardClaim: {
      profileHash: leaderboardClaim.profileHash, protocolHash: leaderboardClaim.protocolHash,
      typeScript: script(leaderboardClaim.typeScript),
      outPoint: { txHash: leaderboardClaim.outPoint.txHash, index: leaderboardClaim.outPoint.index },
      dataHash: leaderboardClaim.dataHash, byteLength: leaderboardClaim.byteLength,
    },
  };
}
