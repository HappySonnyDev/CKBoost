// Reviewed QA-only executable identities; deployment requires user signature.
export const REVIEWER_ACCESS_RELEASE = Object.freeze({
  "schema": "ckboost-campaign-reviewer-release/v2",
  "profileHash": "0x4faf44b759bbcd6218fdb86acb3a27b28c1d41a867c21a60d0b169745563ee06",
  "protocolTypeHash": "0x4eacaf9b1a120d2bfd99f26fcedfdcfe6ef116484e9b478b0a104a872316e034",
  "registryTypeHash": "0x97e23b14d33e0445c1eac09f1948e2c3652547bfbb7fb7db56978f48baff9690",
  "codes": {
    "ckboostProtocolLock": {
      "path": "/qa/reviewer-access/v2/protocol-lock.elf",
      "byteLength": 218304,
      "dataHash": "0x968d212637d45cd7fbbc4247b4f2df3e58e95d1f0cfd2f33b117a2d4f2ab29e0"
    },
    "ckboostCampaignType": {
      "path": "/qa/reviewer-access/v2/campaign-type.elf",
      "byteLength": 261424,
      "dataHash": "0xa78cadf39de92a75ae34be118d9dcd270539b7e05a74bf3cbb4c658567346cfb"
    }
  },
  "verified": true,
  "deployed": false,
  "validation": {
    "date": "2026-12-08",
    "campaignPolicyTests": 21,
    "campaignVmGroups": 9,
    "financialPolicyTests": 8,
    "financialVmGroups": 12,
    "workflowV2PolicyTests": 17,
    "workflowV2VmGroups": 15,
    "sdkAuthorizationTests": 26,
    "dappFunctionalTests": 238,
    "upgradeAndRuntimeTests": 29
  },
  "sourceSha256": {
    "contracts/reviewer-access/src/lib.rs": "7b1eeb234dfdb10ec7eb3f9f811c9a8c0079ef3b84481db5639a7ba6d6083ff0",
    "contracts/libs/ckboost-shared/src/campaign_authorization.rs": "80e01f8f248c3a27c4dbdf8ff8f7b55d64b77b45eb443cd15b17b90d09036f36",
    "contracts/admin-tipping/protocol-lock/src/main.rs": "d0f90379456967d4d5f85b234b80a30609f6491c68b2515516ab760f0f8a850a",
    "contracts/admin-tipping/policy/src/lib.rs": "1f266ecce3106ab6aaa558bedb86420ce79ecccdffcbe6e1c1d7dc6f72447f53"
  }
});
