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

Original TippingService/SSRI construction, asset definitions, protocol/registry readers, wallet signing and durable QA receipt transport remain the basis for existing operations. Community proposal previews capture the unsigned transaction before any wallet request or pending registration. The wallet and proposal are checked again before signing. Personal tips use normal wallet CKB/UDT transfers with a signed memo and leave Points unchanged.

## Community proposer acceptance on local QA v6

The contributor ending in `gp89` needs a verified profile. Only the local v6 app on port 9004 links this wallet to `/revamp/qa/telegram`. Other accounts retain the regular profile link. The local helper and signing page are QA tools.

1. Use [BotFather](https://core.telegram.org/bots/tutorial#obtain-a-bot-token) to create a dedicated, idle test bot. Keep its token private. Never reuse the hosted bot or put credentials in a command, file or chat.
2. From `dapp`, run `node scripts/qa-telegram.mjs` in a local terminal. Enter the test bot username and paste the token at the hidden prompt. Open the private link and press **Start** within 10 minutes. Keep the terminal open through the administrator approval.
3. Check Telegram verification in the QA page. Account 1 (`2rlz`) reviews and signs the authorization with its full input returned. Account 2 (`gp89`) signs the same profile update and pays the network fee. Submit the saved transaction once and check six canonical confirmations. Resume saved signatures in the same browser and origin.
4. As `gp89`, create a community proposal. As the administrator, reject it with a reason. Verify that only the original proposer can edit and resubmit it. Approve the revision and check the recipient payout and profile activity. The QA form stores the summary on Testnet and skips publication to external comment relays.

The helper reads a fresh private [/start challenge](https://core.telegram.org/bots/features#deep-linking) through [getUpdates](https://core.telegram.org/bots/api#getupdates). It sends no messages and leaves webhooks and queue offsets unchanged. The loopback endpoint serves the result to the local QA origin for up to 30 minutes. The profile's Telegram field holds a random QA marker derived from the verified interaction. It supports the existing eligibility check only. It cannot deliver Telegram notifications or prove unique Telegram identities across wallets. No Telegram account ID, private link or message goes into the transaction.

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

Signed QA v6 checks have covered direct tips, pool funding, admin decisions and leaderboard claims for CKB, Points and QAUDT. The private Telegram challenge and profile update for `gp89` passed on Testnet. Transaction `0xd902b389f89b6c7abe5e8eb36a900f799ed5d3f7422df3c332c917027f68b84f` reached seven confirmations at height 23,395,656. Only the verification marker changed in the profile. The administrator received the full input back and the contributor paid 0.00003646 tCKB.

The verified contributor submitted a one-point community proposal in `0x741718a8f164ec2c8fd31c57b0ed9ea12357d6fe6161887d5bb378e8c40637b9`. The QA administrator's rejection in `0x7c83b2706d0c22676ff090916a6408c7a8a7fc28d025a527830d1730313a3979` consumed that proposal at height 23,395,705. The signature verified against Account 1. The proposal data changed only in the status field, which includes the rejection reason. The transaction added 85 tCKB of storage and paid 0.0002994 tCKB in fees. No points were granted. After confirmation the detail page displayed Rejected, the reason and both history entries. The wallet prompt itself was not independently observed.

Account 2 resubmitted the same proposal in `0xbd8e2aab48a00c1b0c0047361ba066303f3a13bbfbce7e219b2b14ba87321cfb` at height 23,396,013. The signature and 12 confirmations were verified on the QA Testnet deployment. The transaction spent the rejected proposal, preserved its ID, owner, recipient and one-point request, added the profile update hash to the summary and renewed the seven-day term. The fee matched the preview at 0.0003062 tCKB with no additional storage. The detail page showed Pending review and all three history entries. The contributor still had 54 spendable points.

Account 1 approved the resubmission in `0xf8bcce6678ebefa0c4ea4ec2386a564a1208b1d02acdf8642c7664ec649adfe4` at height 23,396,303. The signature and six canonical Testnet confirmations were verified. This one approval met the required threshold and granted one Point to `gp89`, taking the spendable balance from 54 to 55. The admin funded 144 tCKB of storage for the Point cell, 29 tCKB of additional proposal storage and a 0.0003672 tCKB fee. The detail page showed Granted and retained all five history entries after reload.

The local layout check used the proposal detail component with the wallet and network calls stubbed. At viewport widths of 320, 390 and 1980 pixels, the approval dialog wrapped the complete recipient address without horizontal overflow while waiting for the wallet. A 320-pixel endorsement preview also fit the fallback lock hash, a long unbroken title and the maximum unsigned 128-bit Points amount.

### Tipping settings and past approvals

The QA v6 read at Testnet height 23,400,903 returned eight granted proposals and one rejected proposal. A local replay changed only the first threshold from 1,000 to 100 tCKB. Before the fix, the already paid 100 tCKB proposal with one approval caused the list to fail. After the fix, both public and admin readers returned all nine records unchanged. This replay used a copy of the registry and did not publish a settings update.

The proposal stores the approvals and grant time. It does not store a historical threshold. For open proposals, the contract applies the current thresholds inclusively and requires one new distinct approval to advance the state. Fixtures cover the 100 tCKB boundary and one shannon below it, a decrease in the vote count, invalid grant evidence and a change to the payout decision between review and signing.

Account 1 changed the first threshold to 100 tCKB in transaction `0x465467f33fef4b4e9b2ab55d59a1634c82946c9ceca33f52b85fb6a9a3670542` at Testnet height 23,400,980. The QA check verified the wallet signature, canonical block and eight confirmations. The transaction paid a 0.001135 tCKB fee and added no storage. Registry revision 10 retained the 5,000 and 10,000 tCKB tiers, 30-day term, approver, verification record and six reward periods. All nine proposal cells and the protocol cell were identical to the pre-change snapshot. The public and admin readers agreed on the results. No proposal was open at the time, so the active approval boundary was tested with fixtures.

With the 100 tCKB rule active, the admin list showed eight grants and one rejection. The public list showed the eight grants. Both detail pages showed the historical 100 tCKB payout as granted. The admin detail retained one recorded approval and the creation, approval and grant history.

Account 1 restored the 1,000 tCKB threshold in `0x68a1cb12b065edde6dff57ea5d86d9fb0e35316b7fc2dd34f3fc2618bf93b24c` at Testnet height 23,401,424. The QA check verified the signature and eight canonical confirmations. The transaction spent the revision 10 registry cell, paid a 0.001135 tCKB fee and added no storage. Revision 11 matched revision 9 in every field except the revision number. All nine proposal cells and the protocol cell remained unchanged.

### Removing a tip approver

The QA v6 snapshot at Testnet height 23,401,521 had one platform administrator and one additional approver. Account 3 (`gver`) held both the Organizer and additional tip approval roles. The settings preview lists the removed lock hash and warns when there are too few distinct wallets to approve a new proposal. Removing Account 3 makes the two-vote tier at 1,000 tCKB unreachable until a second wallet regains approval access. The three- and four-vote tiers already require more wallets than this QA fixture provides.

The three local contract binaries matched their active QA code cells. All 11 finance VM tests passed, including denial of a revoked approver. A local replay used the actual QA registry with a simulated open proposal to check removal and restoration independently of Organizer access. UI tests cover stale tabs, registry read failures and a role change during signing. No live proposal was awaiting endorsement during the preflight.

Account 1 removed Account 3 from the additional tip approvers in `0x428e74864e763325778f3a59ee03703a72bd4ad4ed0207e7332dbfaf78a997a9` at Testnet height 23,401,693. The QA check verified the signature and 12 canonical confirmations. The fee was 0.0011286 tCKB with no additional storage or other transfers. Revision 12 differed from revision 11 only in the revision number and the empty approver list. Account 3 retained Organizer access. The protocol and all nine proposal cells were unchanged. A replay with the confirmed registry and a simulated open proposal denied Account 3 approval.

Account 1 restored Account 3 in `0xcbec88e3f678a92d8ca23414a3645be841127805b7c7f8e5f707643c84ae5414` at Testnet height 23,401,759. The QA check verified the signature and seven canonical confirmations. The transaction spent the revision 12 registry cell and paid a 0.001135 tCKB fee with no additional storage or other transfers. Revision 13 matched revision 11 in every field except the revision number. The protocol and all nine proposal cells remained unchanged. Replaying a simulated open proposal against the restored registry allowed Account 3 to approve again. All 241 related tests passed in 16 suites.
