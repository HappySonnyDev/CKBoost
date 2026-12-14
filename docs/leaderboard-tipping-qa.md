# Leaderboard and Tipping QA rollout

Design source: [Leaderboard and Tipping](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5711-93578), including the engineering handoffs and updated admin/profile frames.

This change is local development against the independent QA protocol. It does not change a hosted deployment, the published QA default, historical shared contracts, or Mainnet. All new transaction writers require the exact QA protocol. The deployment screen returns 404 outside this QA profile.

## Pages and existing services

| Page | Behavior |
| --- | --- |
| `/revamp/leaderboard` | Public minted-Points ranking, all time and reward periods, pinned personal row, eligibility, final allocations and claims. |
| `/revamp/tipping` | Public approved proposals and the connected wallet's proposals; combined search/status filters; actual CKB/UDT pool balances and historical deltas. |
| `/revamp/tipping/[id]` | Contribution content, real approval/personal-tip history, supported approvals, rejection, proposer revision and personal tips. |
| `/revamp/tipping/new`, `[id]/edit` | Telegram-verified community proposals, selected rewards and bounded expiration; only the original proposer can revise a rejection. |
| `/revamp/admin/tipping` | Needs-my-review default, search/status views, original funding/settings/approval services and rejection with a required reason. |
| `/revamp/profile`, `/revamp/contributors/[hash]` | Personal-tip activities and details; Send tip on other contributors' profiles. |

Original TippingService/SSRI construction, asset definitions, protocol/registry readers, wallet signing and durable QA receipt transport remain the basis for existing operations. Community proposal construction intercepts the service's send operation to capture an unsigned transaction, then validates it before a separate explicit signing/submission step. Personal tips use normal wallet CKB/UDT transfers and a signed memo; they do not mint Points.

## Ranking and final results

Scores use canonical positive Points mints, including verified ClaimablePool rights at mint time. Transfers and subsequent claims do not add to scores. Ties use the complete wallet lock hash. Reward windows are half-open: `[start, end)`.

New publications retain all positive wallets' ranks while eligibility controls allocation. Final ranking evidence is included in an extra signed transaction witness and bound to the settlement Ledger's evidence hash. Public concluded periods read this frozen result. Earlier direct-payment receipts retain their original allocation semantics.

Approval/verification eligibility uses retained current records at the confirmed snapshot anchor. It does not reconstruct missing historical approval timestamps. Index pagination is bounded and must complete; unsupported/ambiguous history produces an unavailable state rather than partial totals.

## Independent contract release

Source pins: `dapp/config/community-tipping-release.json` and `dapp/lib/ckb/community-release-pins.mjs`. Reviewed binaries are under `dapp/public/qa/community/v1`.

One transaction updates only the three existing QA code cells (ProtocolLock, TippingType, FundingLock), preserves their TypeIDs and owner, and creates a separate leaderboard claim executable. CampaignType, UserType, Points, Registry and all application state cells remain unchanged by the deployment transaction. The contract feature is opt-in; the default V1 policy is unchanged.

- Parent QA revision: `0x5291941ea93d4c006e6586d9f81bca2791995ce14cbe09809d8f75754bf01a83`.
- Additional occupied code capacity: **30,264 tCKB**; fixed network fee: **0.01 tCKB**.
- Reviewed unsigned transaction size: **510,998 bytes**. The Testnet transaction pool counts 4 additional bytes and imposes a **512,000-byte** limit, distinct from the 597,000-byte block limit. The earlier 558,754-byte release was rejected by the pool. The compact panic-abort builds discard unused unwind tables using `contracts/admin-tipping/qa-community-discard-unwind.ld` and preserve the original code cell capacities.
- The leaderboard claim lock requires the full recipient wallet's input authorization and returns all escrow capacity plus the exact asset amount to that recipient. Separate recipient capacity pays the claim fee.

No signature or broadcast is performed by the release/verification scripts.

1. In local QA, open `/revamp/admin/community-setup` and review the transaction with Account 1.
2. Sign, submit the saved signature, and wait for at least six canonical confirmations.
3. Export the public receipt. Run `node scripts/qa-community.mjs activate PUBLIC_RECEIPT` to independently verify the exact signed body, canonical consumed inputs and all four live code outputs. This selects only this checkout's local QA runtime.
4. Rebuild/restart with `node scripts/qa-community.mjs build` and `start` (or the existing reviewer QA launcher). This selects revision v6 while retaining the existing QA receipt namespace.
5. Perform the signed acceptance flows: community proposal → rejection → original-proposer revision → admin approval/endorsement; personal CKB/QAUDT tip → activity detail; pool deposit → balance/history update; closed-period allocation → recipient claim.

Signed receipts persist before a broadcast attempt. An unknown broadcast outcome is checked without automatically resending or requesting another signature. Recovered signed-but-unsubmitted actions offer an explicit submission action.

## Validation

- Actual CKB VM: 11 community financial groups, 3 existing funding groups and 9 reviewer-authorization groups passed with the replacement executables; 8 default V1 policy tests remained passing.
- Independent claim lock: 2 policy and 5 actual VM tests passed, including native/UDT claims and unauthorized redirection rejection.
- TypeScript transaction/model/controller tests cover exact amounts, final-ranking evidence, closed deployment bodies, recipient/storage/fee mutation and receipt compatibility.
- Read-only browser tests reject all wallet signatures and raw transaction broadcasts. Real QA ranking and CKB/QAUDT transfer previews were exercised.
- Full QA Next build passes. The repository has six existing standalone TypeScript errors in `lib/profile/profile-data.ts` and `netlify/functions/cache-refresh.ts`; this change adds none.

Live signed acceptance remains pending until the user deploys the QA release. There is no claim that the undeployed binaries have already passed a live financial transaction.
