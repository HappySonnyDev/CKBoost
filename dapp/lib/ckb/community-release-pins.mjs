// The Testnet transaction pool includes the Molecule vector byte count.
export const COMMUNITY_POOL_MAX_TRANSACTION_BYTES = 512_000;
export const COMMUNITY_POOL_TRANSACTION_OVERHEAD = 4;

// Reviewed independent QA binaries. Deployment and activation require chain confirmation.
export const COMMUNITY_RELEASE = Object.freeze({
  "schema": "ckboost-community-tipping-release/v1",
  "releaseId": "ckboost-community-tipping-v2-registry-97e23b14-compact",
  "profileHash": "0x4faf44b759bbcd6218fdb86acb3a27b28c1d41a867c21a60d0b169745563ee06",
  "protocolHash": "0x4eacaf9b1a120d2bfd99f26fcedfdcfe6ef116484e9b478b0a104a872316e034",
  "registryTypeHash": "0x97e23b14d33e0445c1eac09f1948e2c3652547bfbb7fb7db56978f48baff9690",
  "verified": true,
  "codes": {
    "ckboostProtocolLock": {
      "path": "/qa/community/v1/ckboostProtocolLock.elf",
      "byteLength": 211712,
      "dataHash": "0x5e5df69eec8e7874d049ee64816bd8ffb859d3cfcd46e06bf52448216c89bb5e"
    },
    "ckboostTippingType": {
      "path": "/qa/community/v1/ckboostTippingType.elf",
      "byteLength": 160616,
      "dataHash": "0x96befee8e44fa17bbdf33ab69be47e5071ce6bab89c67b237666d0146ed7cd25"
    },
    "ckboostFundingLock": {
      "path": "/qa/community/v1/ckboostFundingLock.elf",
      "byteLength": 110312,
      "dataHash": "0x2f1d854b8d38789d97c111e11278f7956ed57dc8a6fd5ddb7bebd7d1ec4d161c"
    }
  },
  "parentRevisionHash": "0x5291941ea93d4c006e6586d9f81bca2791995ce14cbe09809d8f75754bf01a83",
  "validation": {
    "communityPolicy": 3,
    "communityVm": 11,
    "reviewerFundingVm": 3,
    "reviewerPermissionsVm": 9,
    "claimPolicy": 2,
    "claimVm": 5
  },
  "claimCode": {
    "path": "/qa/community/v1/leaderboard-claim.elf",
    "byteLength": 27008,
    "dataHash": "0x3b1d4ec66f6fcf30ec871f19014c94091f420d1031e93f13976a44451a960a83"
  }
});
