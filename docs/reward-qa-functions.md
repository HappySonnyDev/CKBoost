# Reward QA functionality

The functional rollout is separate from the 68-state offline design preview.
The entry is `/revamp/rewards/qa`, served only for the exact independent Testnet
profile `4faf44…ee06` and Protocol `4eacaf…e034`. Ordinary hosted/shared builds
return 404. No shared deployment, schema, backend or production route is changed.

## Available

- Read the current protocol and campaign from chain; derive permissions using
  the existing verified ownership and current Organizer/admin/reviewer rules.
- Open the original campaign creation, settings/reviewer editor, submission
  review/export and personal reward/claim pages. These are existing flows in the
  same isolated QA app, rather than replacements for their business logic.
- Extend a campaign deadline using the original `CampaignAdminService` and bound
  SSRI `Campaign` instance. Only quest deadlines exactly equal to the old campaign
  deadline move with it. Custom quest deadlines, rewards, accepted submissions,
  counters, owner/staff and campaign capacity are preserved.

An expired campaign whose stored status is not concluded can be extended to a
future date. A stored concluded status (5) is not reopened by this action.
Time input uses the existing named-zone converter, including DST ambiguity checks.

## Deadline write boundary

The review captures actor, both current cell outpoints/data, QA namespace and the
new timestamp. Before wallet preparation/signing and raw submission, the action
refreshes authority, checks live state with uncached reads, checks actual pinned
CampaignType/ProtocolLock executable bytes and validates the final transaction.
Only this campaign and the actor's plain CKB inputs are allowed; outputs are the
one exact campaign patch and plain change to that same actor. Campaign capacity
is preserved exactly. The network fee is capped at 1 tCKB at signing and raw
submission. The original unsigned preparation step runs before fee/change
completion, so only its balance check is deferred until those final boundaries.

Before a raw RPC send, a receipt is persisted under the QA profile, actor and
campaign. An unknown RPC result cannot initiate another signature or automatic
raw retry. The page restores this receipt after reload and offers a read-only
confirmation check. Six canonical confirmations of the exact transaction/output
finish the update. Pending/unknown/reorganized results retain the receipt; a
definite rejection permits refreshing and reviewing a new update.

## Further contract work

Reward workflow v1 is now implemented as an independent QA-only contract,
with accepted View/Edit invitations, frozen winner allocations, pre-funded
native/Points/accepted-UDT escrow, fixed-recipient claims and liability-preserving
reclaim. See `contracts/reward-workflow/README.md` for its actual rights and
storage rules. The fixed release matrix passes 15 native groups, 14 real CKB VM
groups and 11 cross-language codec tests. The 64-winner case fits under 3.4 million
cycles after a single-pass dependency scan.

The user deployed code at Testnet transaction
`0x43e31d085567d5a66d0255cc6f331d93b583f62d5ce8c3a9bd7004687b33acef:0`.
The canonical live output has the exact frozen 74,032-byte ELF and data hash
`0x517a53ef3394b0b4c68374040c5993ea4891c83771960cd9d06394a6991b5359`.
`config/reward-workflow-deployment.json` binds this public deployment; the setup
page verifies it from chain and never offers repeat deployment.

Step 2 at `/revamp/rewards/qa/setup` prepares an empty campaign reward pool and
shows its exact storage and fee before the explicit **Sign & initialize reward
pool** action. The default approved QA Organizer campaign has one quest, native
CKB and QA Points slots: 452 tCKB minimum storage plus 0.001 tCKB network fee.
No rewards are funded by initialization. Ownership is taken from the original
campaign's verified controlling lock, even when Account 1 pays as platform admin.
The original campaign and Protocol are dependencies, never inputs.

The deployment change output `43e31d…3acef:1` is the fixed first initialization
input. Its input and output index deterministically define the new TypeID seed;
the remaining args bind the exact QA Protocol and full campaign type hash. A
pending receipt is shared across campaign selections. A spent seed is never
silently replaced, so retries cannot create a second canonical pool. Saved
signatures and broadcast-attempted receipts survive uncertain RPC outcomes.
The exact selected campaign, Protocol, seed, code and current admin are refreshed
before signing and again at raw RPC submission. Confirmation requires six
canonical blocks and the exact live initialized output.

The user signed initialization transaction
`0xbae79ad5ad1404a0ef287daa0491e8a88af0e8f50462759ee158f0eeb20561c6`.
It was independently verified committed with 23 canonical confirmations, an
exact live 452 tCKB output, revision 0, zero CKB/Points balances and no reviewers
or awards. Its full state type hash is
`0xf12b68ccba29436147f2ff6ff1d6a1bf929e6f8617ff04584bf69ff6d08bbd30`.
The public identity is recorded in `config/reward-workflow-pools.json`.

Actual EVM wallet preparation passed on the real current QA inputs with a
read-only signer; the agent signed and broadcast zero transactions. Existing legacy campaign
editing/review authorization still follows its original rules; a separate QA
upgrade is required before the new Edit permission governs those old operations.
These are pending integration/activation steps, not changes to shared contracts.

### Reward reviewer invitations

The initialized campaign's `/revamp/rewards/qa/[campaignTypeId]/reviewers`
page now reads real current reviewer state. Account 1 can preview and explicitly
sign a View or Edit invitation before reward funding. A new reviewer adds exactly
34 tCKB of state storage; the fee is 0.001 tCKB. The preview defaults to the
verified QA Contributor Account 2 address and View permission. An invitation
always starts pending. Changing an accepted permission resets that reviewer's
acceptance and preserves unrelated accepted reviewers.

The builder preserves the full pool identity, reward assets, zero balances,
owner and other state fields. Only the current empty pool and one Account 1 plain
CKB cell may be inputs; campaign/Protocol are read-only dependencies. Wallet and
admin changes, spent inputs, changed state, modified destinations/permissions or
fees, and duplicate signatures are blocked before signing/submission. A public
signed receipt is saved before the raw RPC attempt. Canonical confirmation
requires six canonical blocks and the exact confirmed transaction output;
any still-live output is checked again. Funded/concluded pools are
deliberately blocked until their token escrow pass-through is integrated.

The user's View invitation was verified committed with 34 confirmations at
`0x71fcbc32f70ad37e219618f8bf06412a8523f641e7c7c0bec866c13acc66e0b0`.
Its revision-1 pool holds 486 tCKB of storage, zero reward balances, and QA
Contributor Account 2 in pending View state.

The invited wallet now sees its own acceptance panel on the same reviewers page.
Its automatic preview is read-only; **Sign & accept invitation** is a separate
explicit action. It uses only the current empty pool and one invitee plain CKB
fee cell. Acceptance keeps pool capacity exactly unchanged, increments revision
and flips only this reviewer's pending bit. The exact fee is 0.001 tCKB. Other
wallets, self-elevated permissions, admins/owners, changed invitations, funded or
concluded pools, changed inputs and wrong QA scopes are rejected. A saved public
acceptance receipt is tied to campaign and actor, persisted before broadcasting,
and cannot be silently downgraded after an uncertain attempt.

The actual Account 2 EVM adapter passed unsigned wallet preparation against the
live pending invitation with a signer that prohibits signatures and broadcasts.
The user's Account 2 acceptance was independently verified with 79 canonical
confirmations at transaction
`0x892c537e700845df039cf63885913204e462546f4427441f1571bf8ccc3cca91`.
The live revision-2 pool retains 486 tCKB storage and zero reward balances, with
Account 2 accepted as View. No agent signed or broadcast this transaction.
Acceptance of View does not grant Edit rights. Legacy campaign editing/review permissions are not
extended by this rollout. Current permissions are read from the latest pool;
historical initialization/invitation confirmations remain valid after their
outputs are consumed by later valid state transitions.

### Native quest reward funding

`/revamp/rewards/qa/[campaignTypeId]/funding` reads canonical current pool balances
and prepares native Testnet CKB deposits for a selected existing quest. It exposes
the deposit, before/after quest balance, protected storage, exact fee and total
wallet cost before an explicit **Sign & fund quest** action. No participant is
paid by this step. Current QA admins, the current authorized Organizer owner and
accepted Edit reviewers can fund; View and unaccepted Edit reviewers are denied
both in the UI and in the guarded transaction service.

Native-only funding increments one quest's native allocation and the pool's
capacity by exactly the deposit. Protected state storage, other quest balances,
reviewers, assets and results remain unchanged. Only the pool and one sender
plain CKB cell may be inputs; campaign/Protocol/code are read-only dependencies.
Native amounts are parsed without floating point and checked against uint64
capacity/aggregate bounds. Current permissions, pool/input liveness, the exact
signed body and code identity are checked again at the raw RPC boundary.

Funding receipts are scoped to the campaign, sender and consumed pool output.
A durable recent-receipt pointer recovers an uncertain deposit even if loading
the latest pool fails. It is removed only after six canonical confirmations;
the full public receipt remains saved. A later pool output can receive a separate
explicit top-up without allowing a repeat send from the old output.

The December 6 read-only chain check passed on the actual Account 1 EVM adapter:
quest **Test response**, 1 tCKB deposit, 0.001 tCKB fee, zero added storage,
486 tCKB protected storage, and a resulting 487 tCKB state output. Account 2's
accepted View wallet could read balances and was rejected when attempting to
prepare funding. The user then signed transaction
`0x7708edd18e2a0589a25746baf9e358e8fc6775b5e033a45f9c06e90940435f4b`;
it was independently verified with 22 canonical confirmations. Its revision-3
pool holds 1 tCKB of quest rewards plus 486 tCKB protected storage, for 487 tCKB
total capacity. The agent signed and broadcast zero transactions. Nonzero token balances remain
blocked until token escrow pass-through is integrated; this UI does not fund
Points/UDTs or represent Mainnet CKB prize payments.

The original campaign schema has one staff hash list, with no separate View/Edit
rights. Current staff may review submissions but may not edit settings. It also
has no complete winner placement, bonus allocation, result publication or bonus
claim ledger. The independent QA pool supplies these new records without
rewriting that original campaign schema. Formal business-page integration and
legacy granular reviewer/edit rights remain separate rollout work; merely
swapping deployment addresses cannot add those capabilities.

### Publish native reward results

`/revamp/rewards/qa/[campaignTypeId]/results` lets the authorized publisher select
current accepted contributors, placements and native bonuses, or explicitly
conclude without winners. Each winner profile is loaded by its exact QA User
type, verified live/canonical, and supplied as a dependency. Recipients are taken
from those current profile locks; profile names are display data only. Native
bonuses currently require the reviewed QA EVM recipient lock. Duplicate winners
or placements and per-quest over-allocation are rejected before signing.

The user must review recipients and costs, then acknowledge closing the QA pool
and locking results before **Sign & publish results**. Publication sets the new
reward state to concluded, freezes winner identities/recipient scripts and
reserves bonuses from existing balances. No payout occurs at publication.
Existing quest budgets and reviewer records are preserved. Added occupied result
storage and the exact network fee are paid separately by the publisher; the
existing native reward principal is not charged again. Current code, permissions,
accepted submissions, profiles and wallet inputs are refreshed before signing
and at the raw RPC boundary. Recovery uses the shared signed-action transport.

The actual read-only EVM preview passed for QA Contributor, quest **Test response**,
first place, 1 tCKB reserved bonus, no unused rewards: 156 tCKB added result
storage and 0.001 tCKB fee, with a resulting 643 tCKB state output (642 protected
storage plus 1 reward). An accepted View wallet was denied publication. No agent
signature or broadcast occurred. The user published the reviewed result in
`0x08e2fcb63e649feb076aeb05ebdda4d14665f71817de5b5f7a1556a4946e7d98`.
It was independently verified with 21 canonical confirmations, revision 4,
643 tCKB capacity (642 protected storage plus the 1 tCKB unclaimed prize).

No-winner conclusion preserves all funded balances for later owner reclaim and
adds no winner-profile dependencies. The deployed QA contract enforces claims
and liability-preserving reclaim. Native winner claims are now integrated below;
The native unused-fund return page is integrated below. Points/UDT escrow, external
Mainnet prize declarations and formal UI
integration remain outside this native-only result rollout.

### Claim native winner bonuses

`/revamp/rewards/qa/[campaignTypeId]/claims` loads confirmed published records
for the connected wallet. Claim authority is the frozen award recipient script,
independent of reviewer permissions and later profile edits. Admins cannot claim
another wallet's bonus. The native-only builder claims up to 16 unpaid positive
bonuses in one transaction and preserves other recipients, records, reviewer
permissions and all protected storage. Mainnet prizes declared for separate
organizer payment are not included.

The exact payout is merged into one plain winner-wallet change output. The
transaction spends only the pool and one plain cell from that winner wallet,
keeps the same pool script and storage, updates only eligible claimed flags,
matching quest balances and the state revision, and charges exactly 0.001 tCKB.
The actual read-only Account 2 preview receives 1 tCKB, nets +0.999 tCKB after
fees, leaves 642 tCKB of protected pool storage, and sets revision 5 and the
winner's claimed flag. Wallet preparation preserved the reviewed body. No agent
signature or broadcast occurred. The user then claimed in transaction
`0xdca7ba6b4c09af542b38a452a5c8c7ec38506e2d1ad6ef37a3290bf530c9a068`.
The actual transaction was verified with 59 canonical confirmations, exact
0.001 tCKB fee and +0.999 tCKB wallet capacity change. Current pool revision 5
has the award claimed, zero native rewards and 642 tCKB protected storage.
A fresh second-claim preview was denied and exposes zero available awards.

Review and signing are separate explicit clicks. Receipts are persisted before
RPC submission, with a per-source-pool key and latest recovery pointer. Unknown
broadcast attempts cannot be retried automatically; only six canonical
confirmations remove the matching pointer for another batch. Current code,
protocol, campaign, pool, wallet and plain input are rechecked before signing
and at the final raw RPC boundary. Confirmation and export remain available
when a fresh pool read fails. Tests cover role/recipient isolation, tampering,
16-award bounds, stale/reorg/pending state, storage failures, account switches,
double clicks and receipt recovery.

### Return unused native rewards

`/revamp/rewards/qa/[campaignTypeId]/refunds` displays total unused native
rewards, outstanding winner liabilities and protected storage separately.
The client allows only the original controlling campaign owner with a current
Organizer or admin grant to return unused rewards to that same wallet. An admin
who is not that owner and Edit reviewers can inspect balances but cannot initiate
this owner-only client flow. The frozen contract's broader third-party admin
reclaim capability is not exposed here.

The native-only transaction spends the pool and one plain owner wallet cell;
its two outputs are the exact continuing pool and the owner's plain change,
including the returned principal less the exact 0.001 tCKB fee. Every unclaimed
winner allocation remains reserved, award records and reviewer permissions
remain unchanged, and protected storage is never included in the refund.
Current owner, QA scope, code, dependencies, pool and fee input are checked again
before signing and at the raw RPC boundary. Source-version receipts and durable
recovery prevent automatic repeat signatures or uncertain-broadcast retries.

Zero unused balance offers no review/sign action. This real QA pool has zero
unused rewards after its successful winner claim, so no refund signature is
needed for it. Positive refund construction and transport are covered by local
tests, including outstanding winner liabilities and no-winner conclusions;
a positive-value public Testnet refund has now also passed the dedicated
acceptance below. No extra transaction is signed or broadcast automatically.

### Dedicated positive-refund acceptance pool

`/revamp/rewards/qa/refund-test` prepares one explicitly reviewed empty pool for
**CKBoost QA 2026-11-20** (`13ae74…01fea`), the other approved QA campaign. Its
original controlling owner is Account 1, a current QA admin. The completed
QA Organizer campaign (`8a0505…bad32`) keeps its original script, seed, receipts
and claimed revision-5 pool; a read-only chain check verified it remains at
642 tCKB protected storage with its prize already claimed.

`config/reward-workflow-refund-test.json` fixes the new campaign's full type
script/hash and Account 1's existing plain output `08e2fc…e7d98:1` as the new
initialization input. The new state type hash is
`0xc914b49f3e34087431c311b7d74de0c543a12c2eb444c70d3e923045a741ca74`.
This is an additional QA pool using the same deployed immutable code, not a
replacement for the completed pool or a code upgrade. No new campaign, Protocol
write or code deployment is involved. A spent fixed input is an error, never a
silent substitution. Only this exact uninitialized campaign selects that input;
all other original pool identities retain their original deterministic seed.

The dedicated initializer reuses the original closed initialization builder,
body validation and fresh-chain checks, with a separate receipt key and schema.
The original receipt transport rejects this separate input. Review and signing
are explicit clicks. The actual read-only EVM preparation passed for the exact
452 tCKB empty state plus 0.001 tCKB fee, returning all remaining plain funds to
Account 1. The reviewed unsigned hash is
`0x5d2112b5aeb7b94b6345afe62f12c0263384a108bbf45b2ba05d82976ba76f61`.
No agent signature or broadcast occurred. The user signed that initialization;
it was independently verified with 21 canonical confirmations, revision 0,
452 tCKB protected storage, zero funded rewards and no reviewers or awards.

Acceptance used four separately reviewed transactions: initialize the empty
pool, fund 1 tCKB, conclude without winners, and return that unused 1 tCKB to the
same Account 1 owner. Funding, conclusion and refund use the existing guarded
QA pages. After initialization confirmation, the next unsigned 1 tCKB deposit
was verified with the actual read-only Account 1 wallet. Its hash is
`0xa64679b5e3f184efec647f965e3165751c29b6451f32778888f5a9082a86577d`: exact
1 tCKB principal plus 0.001 tCKB fee, no additional storage, resulting capacity
453 tCKB (452 protected storage plus 1 reward). The completed original pool
was independently rechecked unchanged. The user signed this deposit, which was
verified with 12 canonical confirmations. At that step the acceptance pool was
revision 1, with 1 tCKB in rewards and 452 tCKB in protected storage.

The next read-only no-winner conclusion preview passed actual Account 1 wallet
preparation with hash
`0x4f2a5b454271f97fc4d6302626e8d835dc7fdef441c494a569cf1f7741acfb32`.
It concludes only the separate QA reward pool, sets revision 2, creates no winner
records, reserves zero bonuses and leaves the full 1 tCKB unused in the pool.
The exact fee is 0.001 tCKB and added storage is zero. Its resulting pool remains
453 tCKB (452 protected storage plus 1 unused reward). The original completed
pool was again verified unchanged. The user signed this no-winner conclusion;
it was independently verified with 18 canonical confirmations, revision 2,
zero awards and the full 1 tCKB unused. No agent signature or broadcast occurred.

The final read-only refund preview passed actual Account 1 wallet preparation
with hash `0xbc2ed9ca775a6437926df35815bd0a23b29aea89b326d10374902d8e59c7d6d3`.
It returns exactly 1 tCKB to the fixed original Account 1 owner, charges exactly
0.001 tCKB and increases that wallet's capacity by 0.999 tCKB. The continuing
pool keeps all 452 tCKB protected storage, zero unused reward balance and
revision 3. An actual non-owner Account 2 preview was denied; the original
completed winner pool was verified unchanged. The user signed the final refund;
it was independently verified with 16 canonical confirmations. Exactly 1 tCKB
returned to the original Account 1 owner, with a 0.001 tCKB fee and +0.999 tCKB
wallet capacity change. Current revision 3 has zero unused rewards, zero winner
liabilities and all 452 tCKB protected storage retained. A fresh refund preview
was denied with no unused funds, and the page model exposes `canRefund: false`.

All four signed transactions were revalidated and their pool-input sequence
matched: initialization → deposit → no-winner conclusion → refund. Exact network
fees across the four steps total 0.004 tCKB. The original completed contributor
reward pool remains revision 5, claimed, at 642 tCKB storage. Public evidence is
saved outside the repository at
`work/audit/reward-workflow-2026-12-07/refund-test-acceptance-complete.json`,
alongside all four confirmed public receipts. No agent signature or broadcast
occurred. This native no-winner/unused-refund acceptance is complete.

## Validation

Targeted suites cover namespace isolation/404, deadline patch preservation,
permission and state changes before/while signing, transaction shape/capacity/fee,
receipt persistence, canonical confirmation/reorg handling and UI wallet scope.
A read-only integration check on both current QA campaigns ran the actual
original service/SSRI unsigned builder and passed the restricted transaction
validator. The full guarded action also reached the wallet boundary with a
script-only read-only signer and stopped there. These checks signed and broadcast
zero transactions. Desktop/mobile/light screenshots and browser evidence are
stored outside the repository in `work/audit/reward-functional-2026-12-05`.

The local isolated QA production build passes. Full repository TypeScript
checking still reports the six pre-existing errors in `lib/profile/profile-data.ts`
and `netlify/functions/cache-refresh.ts`; the rollout introduces no additional
type errors.

No new contract deployment is necessary for the deadline feature. This rollout
does not publish to a remote host, push commits or update shared contract cells.

## Section acceptance tracker (updated 2026-12-13)

The 68-frame design inventory contains seven main sections (01–07), plus
section 00 creation-entry/template updates and three badge frames. Design and
local interaction coverage is recorded in `dapp/lib/revamp/reward-creation-README.md`.
Actual chain acceptance is tracked separately below; native-only QA action pages
do not finish every designed business-page integration.

| Section | Scope | Functional acceptance state |
| --- | --- | --- |
| 01 | Fund quests and launch | Business-page native CKB and QAUDT creation/pre-funding accepted; exact amount, wallet change, canonical/live outputs and pending platform approval verified. Draft/template and multi-asset arithmetic are covered by local tests. |
| 02 | Reviewers and access | QA invitation/acceptance/change/removal and canonical View/Edit authorization are implemented/tested. QA authorization upgrade is confirmed and local v5 is active. Signed View/Edit invitation, acceptance, reacceptance and removal/revocation passed on the canonical QA campaign. Final Figma business-page presentation remains separate. Earlier reward-pool-only acceptance is separate. |
| 03 | Extend deadlines | Owner-signed deadline changes and reopening of an approved, expired campaign passed, including the linked Quest 1 deadline and contributor form. Account 2 accepted Edit and signed a verified extension of the active campaign and Quest 1. The wallet submitted December 31 at 13:00 (Asia/Shanghai), ten days after the previewed target. Stored concluded-status denial is covered by tests. Final design paths remain separate. |
| 04 | Approve and top up | Prefunded QAUDT approval/top-up and the real Account 2 shortfall → 100-QAUDT deposit → confirmation/archive → return → approval loop are confirmed. Account 2 earned and has now claimed 1 Point + 100 QAUDT in its separate original-completion acceptance. Funding is campaign-shared with separate deposit/approval signatures. Native/mixed signed variants and final design composition remain separate. |
| 05 | Reclaim unused funds | Native and QAUDT workflow-v1 refund acceptance passed, including the four signed QAUDT initialize/deposit/no-winner-conclude/owner-return steps, exact storage preservation, zero balance and repeat-refund denial. Original completion/campaign funding pools, mixed/general assets and final designed composition remain separate. |
| 06 | Choose winners and conclude | Native CKB winner publication and no-winner conclusion passed. QAUDT winner publication passed its separate three-signature initialize/deposit/publish acceptance; first-place 5-QAUDT liability and remaining unused 5 QAUDT are confirmed. Points/general assets and full designed results-page integration remain separate. |
| 07 | Claim contributor rewards | Native CKB fixed-recipient claims and repeat-claim denial passed. Workflow-v1 QAUDT winner claiming passed its 5-QAUDT user-signed acceptance, exact frozen payout and repeat-claim denial. Account 2 original completion claims passed both user-signed 1-Point and 100-QAUDT transfers, zero remaining claim amounts, duplicate-claim denial and receipt recovery/reload checks. Mixed/general assets and final personal-rewards integration remain separate. |

Current acceptance snapshot (2026-12-11): the native and QAUDT winner/refund/claim branches have signed QA evidence, including the complete five-transaction QAUDT initialize → fund → publish → claim → unused-return loop. This does not complete every role, asset combination or final business-page integration in the seven-section design. The original prefunded approval and separate Account 2 shortfall/top-up/approval cases also passed, but their fixed completion rewards use original claimable-pool accounting rather than the workflow-v1 winner escrow.

A fresh read-only chain check on 2026-12-11 found all four original completion reward outputs still live and unchanged: Account 1 has 1 Point plus 100 QAUDT, and Account 2 has 1 Point plus 100 QAUDT. These remain unclaimed; their native original-profile claim entry, QA token dependency adaptation, exact payout, duplicate-claim behavior and history updates need separate implementation review/acceptance. Prioritize Account 2's existing rewards so no new activity or submission is needed. Edit-reviewer deadline/expired-reopening scenarios, native/mixed signed approval variants, Points/general-asset winner settlement/claim paths and final Figma/business-page composition retain the separate outstanding scope recorded above.

The separate design catalog is available on local port 9010 with sample data,
while real functional acceptance stays on isolated QA port 9004.


## Section 1 development and unsigned verification (2026-12-07)

The business creation page now supports fixed native CKB and whitelisted QAUDT reward rows, exact per-approval/upfront amounts across quests, scoped draft/template settings, a live reward preview and a funding review dialog. The implementation uses the original campaign creation service plus a QA-only funding adapter; it does not route contributors or organizers through QA deployment tools. No contract or production deployment was changed for this section.

Only the exact independent QA profile can enable these controls or prepare funding. Native CKB was verified using the current public Testnet Protocol and actual original SSRI/service path: a complete unsigned campaign-creation transaction included an exact 200 tCKB funding output, one actor input and 0.000336 tCKB estimated fee, with zero signatures and zero broadcasts. This is development evidence, not completed on-chain acceptance. The later wallet transaction can have a different hash/fee because its content references and selected live inputs are built afresh.

The current QA Protocol has an empty accepted-UDT list. QAUDT functionality is covered with canonical token/code fixtures, but live UDT acceptance remains pending the separate QA mint/registration signatures. The business selector omits unavailable tokens. The seven-section acceptance tracker must not count that pending scenario as passed.

Acceptance entry: http://localhost:9004/revamp/campaigns/new?acceptance=section1 . This supplies a real editable test draft: 1 Point and 100 tCKB per approval, upfront funding for 2 submissions (200 tCKB). Only the normal Fund & Launch → review → wallet path can upload content or request a signature. The QA fixture is ignored outside the exact QA environment and current creation permission.

Evidence outside the repository: work/audit/reward-section1-2026-12-07/unsigned-launch.json and screenshots. Financial tests include amount/change/owner mutation, current permission/account/code changes, final-RPC scope checks, wallet mutation, durable receipt failure, lost ACK and duplicate-send prevention. Original creation, draft, publisher and account-race regressions are also exercised. Whole-project TypeScript retains only the six existing profile-data and Netlify HandlerContext errors.

Final Section 1 checks: 64 creation/funding/publisher/workspace tests plus 2 service tests passed; isolated QA build passed. The actual business page was checked with a separate read-only test wallet at 1440/768/375 widths and in dark/light themes, including the QA acceptance preset and funding review dialog. No page errors or horizontal overflow were observed. Signed/live acceptance is still pending.


## Section 1 — native funding accepted (2026-12-07)

User-signed creation transaction `0xeb61f1a824f9e301f18112786521402e49d1aed78efa15d7ed05f02a0ae79f2e` was independently verified at block 23,306,542 with 30 canonical confirmations. Campaign type ID: `0x4fc1297563a3df21a7c485172305a12ea00ab6f42e83019b050f9a0b3d578be1`. Exactly one live campaign and one live funding output were found. The new quest has 1 Point and 100 tCKB per approval, zero initial participants/completions/accepted submissions, and exactly 200 tCKB deposited. Campaign storage is 1,213 tCKB; actual fee is 0.000403 tCKB. All consumed inputs and remaining plain change belong to Account 1. The campaign is correctly awaiting platform approval. No signature or broadcast was performed by the verifier.

Native creation/funding acceptance is passed. Section 1 remains open for the UDT scenario; the live Protocol accepted-UDT list is currently empty. Complete that dependency and scenario before marking the complete section passed or advancing its acceptance to Section 2.


## Section 1 — QAUDT mint confirmed; registration pending (2026-12-07)

The user-signed 1,000-unit QAUDT mint `0xe3e81b84c12cdfd8ae0e028e962f4c627e8c8461410facffc89f78acf2f2cbc5` was independently validated with the production QA setup checker, exact committed signed bytes, canonical parents and 103 confirmations. The live 144-tCKB token output belongs to Account 1; token type hash is `0xb904a80d4e2dd2f27d9a22cf151e33657e1e628ad724821a3f6b12744fe2669e`. Its public signed receipt is saved in the Section 1 audit directory.

The next registration was prepared without signing or sending. It preserves the minted token, appends the exact QAUDT script to the current independent QA Protocol's accepted assets, increases Protocol storage by 72 tCKB, and has a preview fee of 0.0000178 tCKB. That is a separate user signature. Section 1 UDT funding acceptance remains pending; no production configuration, deployment or contract was changed.


## Section 1 — QAUDT registration dependency correction (2026-12-07)

The user's first registration was rejected by ProtocolType error 66 (`UnidentifiedCells`) during the pre-broadcast cycle estimate. The saved receipt remains signed and unsubmitted. The registration builder mistakenly included the new QAUDT mint cell as a CellDep: classification uses the input Protocol's old accepted-asset list, which cannot yet recognize that typed cell. Registration now omits that dependency while retaining the exact committed mint, six canonical confirmations, live token output and pinned executable checks as read-only proofs. No contract upgrade or deployment is required.

The local setup page detects only this legacy signed shape, hides its submit action and offers **Prepare corrected registration**. It verifies the exact ProtocolType error 66, absent/rejected transaction status, live unchanged inputs, mint and contract pins twice before archiving the exact old signed bytes and generating a new preview. Ambiguous status, another script error, an attempted broadcast, spent inputs, account changes or storage failure retain the old receipt. The replacement needs a fresh user signature; repair never signs or sends automatically. The user's actual browser receipt is not modified until they invoke that repair action.

Validation: 62 targeted TypeScript/component/funding tests passed. Seven tests against the exact deployed ProtocolType, ProtocolLock and token executable bytes passed, including reproducing error 66 with the old mint dependency and accepting the corrected shape; the VM uses synthetic wallet authorization and is not an end-to-end wallet signature test. The isolated QA build passed. Whole-project TypeScript still has only the six pre-existing profile-data/Netlify errors. An isolated read-only browser verified legacy detection, archival, the corrected review and no horizontal overflow at 1440/375 widths with zero signing/broadcast calls or page errors. Its unsigned legacy fixture mocks only the exact dry-run Type66 response; mint, current state, inputs and code checks use actual QA RPC.

The corrected real-chain unsigned preview preserves all 1,000 QAUDT, increases Protocol storage by the same 72 tCKB and estimates a 0.00001743 tCKB network fee. Public evidence is in `work/audit/reward-section1-2026-12-07/unsigned-qaudt-registration-corrected.json`, `registration-repair-browser.json` and screenshots; VM/test logs are under ignored `dapp/.qa-local/reward-section1`. Actual corrected registration and Section 1 UDT funding acceptance remain pending. No production configuration, shared contract or deployed code was changed.


## Section 1 — corrected QAUDT registration confirmed (2026-12-07)

User-signed registration `0x94bdec4458376a30bce727d33d48177a8654584ac6755daa9897419d8ff505e4` passed the actual QA setup checker with 47 canonical confirmations. The exact current Protocol preserves all other settings and contains exactly one accepted QAUDT script. Protocol storage increased by 72 tCKB; the actual fee was 0.00001743 tCKB. The original 1,000-unit token cell remains live and owned by Account 1. The verifier signed/broadcast zero transactions; its reconstructed public receipt uses the committed transaction bytes and original reviewed Protocol/mint evidence.

The existing campaign service plus QA funding adapter also prepared a real-chain unsigned UDT creation: 100 QAUDT per approved submission, upfront funding for two submissions (200 QAUDT), 800 QAUDT token change to Account 1, four outputs and a preview network fee of 0.000439 tCKB. This is a development preview; the later business-page wallet transaction is rebuilt from fresh live inputs/content and can have a different fee/hash. Actual signed UDT creation/funding remains pending, so the full Section 1 acceptance is still open. Evidence is saved as `confirmed-qaudt-registration-receipt.json`, `qaudt-registration-confirmation.json` and `unsigned-udt-launch.json` in the Section 1 audit directory. No production or contract deployment changed.

The registered-asset business page was checked with an isolated read-only wallet at 1440/768/375 widths in dark mode and 1440 in light mode. Selecting QAUDT with 100 units per approval and two upfront submissions produced the exact 200-QAUDT review dialog, no horizontal overflow and no page errors. No wallet signature or broadcast occurred. The captured unsigned transaction was independently decoded: exactly 200 QAUDT enters the campaign-bound funding lock and 800 QAUDT returns to Account 1. Screenshots are prefixed `udt-` in the Section 1 audit directory.


## Section 1 — QAUDT business creation and pre-funding accepted (2026-12-08)

The user-signed business-page transaction `0x0ef01008ea157c804a9577e2a480fb009005d6dd718178dc933ab23c02c3b3ce` was independently verified with seven canonical confirmations at block 23,314,848. Campaign type ID: `0xff295d5a660349f418520e155912226932d7d7da7e7b8950e49815557e2c4dd4`; full campaign type hash: `0x9ef463938a99175f2ac483d23ec6e2f9674b575fd8d7d9070a573061a5f882f4`. The exact QA-controlled campaign, one quest (1 Point plus 100 QAUDT per approval), zero initial participation/acceptance/completion counts and original minted 1,000-QAUDT input were checked. Exactly 200 QAUDT is live under this campaign's funding lock and exactly 800 QAUDT is live under Account 1's original lock. Token balances are conserved; no other token or application input was spent.

Actual network fee: 0.0005052 tCKB. Campaign storage: 1,330 tCKB; funding token-cell storage: 154 tCKB; Account 1 token change storage: 144 tCKB. The campaign is correctly awaiting platform approval. This completes the signed native CKB and QAUDT creation/pre-funding acceptance for Section 1; it does not mark later top-up, approval payout, conclusion or claim sections complete. Public committed bytes and detailed checks are in `work/audit/reward-section1-2026-12-07/udt-creation-ff295d5a660349f418520e155912226932d7d7da7e7b8950e49815557e2c4dd4.json`. The verifier signed/broadcast zero transactions. No production configuration or deployed code was changed.

Section 2 audit: the existing independent reward contract supports accepted View/Edit invitations, changes and removals. Its current QA action page is a separate testing tool and does not grant those rights over legacy campaign settings/submission review. The legacy campaign authorization still uses its single staff list and owner/admin settings rule. Connecting the new business reviewer page to that old list alone would misrepresent granular permissions; the QA authorization contract and business-page permission handling must be completed together before Section 2 can pass functional acceptance. No new signature was requested for that incomplete path.


## Section 2 — canonical business permissions prepared (2026-12-08)

The actual campaign record is now the authority for QA reviewer access. A scoped,
versioned encoding in its existing staff vector records View/Edit and pending or
accepted status. Other protocols and unconverted legacy lists retain their old
rules. No Molecule schema was changed. Owner/current Organizer or platform admin
can invite, change or remove; only the invitee can accept. Permission changes
reset acceptance. Accepted View allows reading/export; accepted Edit also allows
settings/deadline changes and submission approval. Edit cannot manage reviewers.
Removing a reviewer revokes rights on the next fresh check and at write boundaries.
The UI includes staged edits, removal undo, explicit review/sign, durable signed
receipt recovery and canonical confirmation before clearing a completed action.

Business route: `/revamp/campaign/[campaignTypeId]/reviewers`. Its UI and new
creation permission editor activate only after the exact new QA code is confirmed
and a validated runtime v5 is installed. Setup remains a separate QA-only tool at
`/revamp/admin/rewards/reviewers/setup`; both routes return 404 outside our exact
independent QA namespace. No automatic signature or broadcast occurs on load.

The reviewed ProtocolLock candidate is the existing Registry-bound financial
wrapper, not the root legacy ProtocolLock. Its 218,304-byte ELF hashes to
`968d212637d45cd7fbbc4247b4f2df3e58e95d1f0cfd2f33b117a2d4f2ab29e0`.
The 261,424-byte CampaignType candidate hashes to
`a78cadf39de92a75ae34be118d9dcd270539b7e05a74bf3cbb4c658567346cfb`.
One atomic update consumes only these two Account 1-owned QA code cells and one
plain Account 1 cell. It retains both TypeIDs/owner, adds exactly 9,632 tCKB code
storage, charges 0.01 tCKB and returns plain change. Current real inputs and their
canonical parents passed the unsigned 480,634-byte preview. No campaign, Protocol
state, profile, Points/UDT or reward funding cell is consumed. No online deployment
was changed. The agent signed and broadcast zero transactions.

Validation: 21 campaign policy tests, 9 actual campaign VM groups, 8 financial
policy tests, 12 financial VM groups, 26 SDK authorization tests, 238 dapp
functional tests and 29 upgrade/runtime tests passed. The separate workflow-v2
candidate passes 17 policy tests and 15 actual VM groups; it reads canonical
campaign permissions so stale reward-pool roles cannot override a converted
campaign. Existing deployed workflow-v1 source/bindings are retained. Adoption of
workflow-v2 pools belongs to the later funding/results section; existing QA
workflow-v1 demonstrations are not counted as canonical business permission
acceptance. Do not convert their campaign records as part of Section 2 acceptance.
Use the new Section 1 campaign `ff295d5a…c4dd4`, which has no old workflow-v1 pool.

The read-only confirmer `dapp/scripts/reviewer-access-upgrade.mjs` proves full
signed transaction bytes, canonical input parents, six confirmations and both
live replacement outputs. It produces a compact v5 source bundle; it does not
activate it. V5 preserves the v4 receipt namespace and authenticates new code with
a separate revision hash, retaining the original Admin Registry/Tip/Funding
identities. The public runtime embeds commitments and a closed transaction
skeleton, rather than duplicating the full ELF bytes in process environment.
Full repository TypeScript still reports only the six pre-existing profile-data
and Netlify HandlerContext errors. The isolated QA build passed. Signed QA upgrade,
local activation and the actual View → accepted → Edit → accepted → removal
business-page sequence remain pending user signatures.

Final pre-sign checks also passed real EVM unsigned preparation with an unchanged transaction body, plus desktop/tablet/mobile (1440/768/375) browser checks: zero page errors, signatures and broadcasts. The ordinary business page correctly remains inactive on v4 until the code upgrade is confirmed and local v5 activated. Screenshot/audit artifacts: `work/audit/reviewer-section2-2026-12-08`.


## Section 2 — QA authorization upgrade confirmed and activated (2026-12-08)

User-signed transaction `0x55d9616be2b38a4b120a3463cd0c7e312279a0daa58a1d457548f899cd24741c` was verified committed at block 23,316,544, with 27 canonical confirmations at local activation. Both exact replacement code outputs remain live, retain their original TypeIDs and Account 1 owner, and match the reviewed ELF hashes. The transaction consumes exactly the two old QA code cells and one plain Account 1 cell. Additional code storage is 9,632 tCKB, fee 0.01 tCKB; Protocol/campaign/token/reward state is not spent. No verifier signature or broadcast occurred.

Local runtime v5 revision `5291941ea93d4c006e6586d9f81bca2791995ce14cbe09809d8f75754bf01a83` is selected only in this checkout's ignored `.qa-local/reviewer-upgrade/active-runtime.json`. Start/build use the explicit `node scripts/qa-reviewers.mjs build|start` launcher. Build output is isolated by the revision; the v4 profile hash remains the durable receipt namespace. Published QA defaults, production environment and shared code identities are not changed. `config/qa/reviewer-access-deployment.json` records the public confirmed deployment.

The actual business reviewer page is enabled. Read-only Account 1 EVM preparation and 1440/768/375 browser checks passed for an Account 2 View invitation on Section 1 campaign `ff295d5a…c4dd4`: pending acceptance, +96 tCKB storage, 0.001 tCKB fee, no changes to campaign rewards/funding/metadata/counters. The verifier requested zero signatures and broadcasts. This invitation has not been signed or sent; the actual business View/Edit/acceptance/revocation sequence is still pending.

The activated setup page offers a completion state instead of another upgrade action. The upgrade transaction service rejects a v5 runtime so an old setup link cannot prepare a duplicate upgrade. Focused completion/repeat-upgrade tests pass; current TypeScript output retains only the six original unrelated errors.


## QA reviewer surface and input feedback (2026-12-08)

The standalone `/revamp/campaign/[campaignTypeId]/reviewers` route is a functional
acceptance entry served only under our exact independent QA profile. Its test
layout is not the final Figma screen. Figma node `4183:3834` places the invitation
panel inside the creation Permissions tab with the campaign preview alongside.
The design prototype and the QA functional entry must not be counted as the same
deliverable. The user accepted retaining the QA test layout; final hosted UI
integration remains separate and must use the corresponding Figma composition.
The standalone entry now displays an explicit Independent Testnet QA label.

Reported Add reviewer failure: the user pasted a lock hash while CKB address was
selected. Validation rejected it, but a muted error at the bottom looked like
no response. Pasting `0x…` now selects lock hash automatically; submission also
detects the complete identifier independently of the dropdown. Input-method
changes preserve typed text. Invalid/nonzero-length and duplicate checks focus
the input and show an associated red error next to it; edits clear the error.
Successful Add explicitly states that the reviewer is only staged and still
requires review/signing. No signature, broadcast or automatic invitation occurs
from Add. Account/protocol/contract guards and transaction code are unchanged.

Input-feedback fix verification: 23 reviewer-workspace/creation regressions passed. The rebuilt local QA app passed browser checks for the reported default-address/pasted-hash case, inline red error placement/association, success staging feedback and unchanged 96 tCKB + 0.001 tCKB invitation preview at 1440/768/375 widths. Zero page errors, signatures or broadcasts.


## Section 2 — actual QA View invitation confirmed (2026-12-08)

User-signed invitation `0xe8ae435567d379152d279db60b44398c225c4e69379003cb79bf8fdb93b8061c` was independently verified committed at block 23,318,311 with 26 canonical confirmations. The current QA campaign output has exactly one versioned reviewer: Account 2, View, pending acceptance. The closed transaction validator, full signed bytes, canonical input parents, current code bytes and live campaign output were checked. Only staff permissions changed; all other campaign fields and reward definitions are preserved. Account 1 funded exactly 96 tCKB of additional storage plus 0.001 tCKB fee, with plain change returned to Account 1. No token or Protocol input was spent.

Before acceptance, actual Account 2 authorization denies submission read/export, editing, approval and reviewer management. Its own acceptance preview passed the exact transaction validator and unsigned EVM wallet preparation: storage unchanged, fee 0.001 tCKB from Account 2; only the pending acceptance bit changes. No verifier signature or broadcast occurred. The next manual step is Account 2's Review acceptance → Confirm & sign on the same QA reviewer page. Signed View acceptance and subsequent Edit/revocation scenarios remain pending.


## Section 2 — View acceptance and actual read/export verified (2026-12-08)

User-signed View acceptance `0x0a24bfc6118fe7d1a17a4c775e1c8f41230968b1d20337a6d93e1a227308076b` was independently verified committed at block 23,318,739 with 47 canonical confirmations. The exact signed transaction, canonical parents, current live output and reviewed authorization code were checked. Only Account 2's pending acceptance bit changed; campaign storage, rewards, counters and other fields are preserved. Account 2 paid 0.001 tCKB fee, with no new campaign storage. The canonical current role is accepted View.

Actual Account 2 authority permits submission view/export and denies campaign editing, approval and reviewer management. A separate read-only browser confirmed the accepted role, absence of management/edit controls, access to the actual submission page, and CSV download. The campaign currently has zero submissions, so the live download tests the header-only export; populated evidence mapping remains covered by existing unit tests. Zero page errors, signatures or broadcasts occurred during verification.

The next current-chain unsigned preview changes Account 2 from accepted View to pending Edit. It passed exact-body validation and unsigned Account 1 EVM preparation: no new storage, 0.001 tCKB fee. Existing acceptance is reset, so Edit cannot become active until Account 2 reaccepts. When returning to Account 1, clear its prior submitted invitation via Check confirmation if that receipt is still displayed, then change the reviewer permission and sign the separately reviewed update. Edit and revocation acceptance remain pending.


## Section 2 — View to Edit change confirmed, reacceptance pending (2026-12-08)

User-signed role change `0x4f88376377f135a3e6c62610ca0a8aafd59bef86ca77c4ae480d618bdca5a52c` was independently verified committed at block 23,319,127 with 82 canonical confirmations. Exact signed bytes, canonical input parents, current live campaign output and pinned code were checked. Account 2's record changed from accepted View to pending Edit; no other campaign fields, rewards, counters or funding were changed. Account 1 paid 0.001 tCKB fee with no additional storage. Actual pending Account 2 authority denies settings, approval, export and reviewer management; the changed permission is not immediately active.

Account 2's own Edit acceptance preview passed exact-body validation and unsigned EVM preparation: only its pending bit changes, campaign capacity is unchanged, fee is 0.001 tCKB from Account 2. No agent signature or broadcast occurred. Reacceptance remains pending. The prior Account 2 View acceptance receipt may need Check confirmation before this next action is exposed; do not create a duplicate signature for that already confirmed receipt.


## Section 2 — Edit accepted and original editing service verified (2026-12-08)

User-signed Edit acceptance `0x474a9e89b92e972b60e866c8b927ae849a5d39db7b321f4c1653c2991efde039` was independently verified at block 23,319,831 with 233 canonical confirmations. It differs from the earlier unsigned example's hash; the actual committed inputs, exact signed body and current live output were reconstructed and validated. Only Account 2's own Edit acceptance bit changed. Storage is unchanged; Account 2 pays 0.001 tCKB. Current live authority permits submission view/export, editing and approval, while reviewer management stays denied.

A separate read-only browser verified the actual edit page and editable campaign title, with disabled reviewer permissions and no add/remove controls. The complete original CampaignAdminService + SSRI deadline-update builder also ran under accepted Account 2 Edit authority through actual EVM preparation, then stopped at the wallet boundary. Exact deadline-only transaction validation passed, preserving campaign ownership, storage, rewards, counters and other metadata. No content upload, signature, broadcast or actual deadline change occurred. The intercepted UNSIGNED_EDIT_REVIEW_READY log is the expected deliberate stop, not a failed application transaction.

The final Section 2 manual scenario is Account 1 removing Account 2. Its current-chain unsigned preview passed body validation and EVM preparation: retain an empty versioned policy, preserve campaign storage/rewards, charge 0.001 tCKB only. Removal is not yet signed or sent; post-removal revocation is pending. Final Figma presentation integration remains separate.


## Section 2 — removal and revocation accepted (2026-12-08)

User-signed Account 1 removal `0x6501b4c9e6417e87585ab930a91f34bc04ca2b9100132cb359ad48d1e58f5df5` was independently verified committed at block 23,320,730 with 52 canonical confirmations. Exact signed body, canonical parents, current live campaign output and pinned code passed the production QA verifier. Only the versioned reviewer list changed to empty; its v2 marker and 1,426-tCKB campaign capacity are retained. No campaign rewards, submissions, metadata or funding changed. Additional storage is zero and Account 1 paid 0.001 tCKB network fee.

Current Account 2 authority denies submission view/export, editing, approval and reviewer management. Deadline preparation is rejected before SSRI or wallet access. A separate read-only browser verified that management/edit/export links disappear, direct submission access is denied, and the campaign editor is disabled, with zero page errors, signatures or broadcasts. This completes the Section 2 QA functional role-flow acceptance. Populated submission export/approval and final Figma composition remain separately scoped. Evidence is in `work/audit/reviewer-section2-2026-12-08`.

## Section 3 — current owner deadline extension prepared (2026-12-08)

The original CampaignAdminService plus SSRI builder prepared an unsigned Account 1 deadline extension on campaign `ff295d5a…c4dd4`, from December 15, 2026, 09:52 to December 16, 2026, 09:52 (Asia/Shanghai). Quest 1 exactly follows the campaign deadline and moves with it. Exact transaction validation and actual EVM preparation passed; existing campaign capacity, reviewer policy, rewards, funding, counters and unrelated data are preserved. Preview fee is 0.0004222 tCKB; the UI's enforced maximum is 1 tCKB. No new contract deployment is required.

The unsigned service check deliberately stops at the wallet send boundary with UNSIGNED_SECTION3_REVIEW_READY. It does not sign, broadcast, upload content or modify the deadline. Actual owner-signed extension is pending; unsigned previews do not count as live acceptance. Public evidence is in `work/audit/reward-section3-2026-12-08/unsigned-owner-deadline-service.json`. Production configuration and deployed code remain unchanged.

The actual local QA deadline dialog was checked with an isolated read-only Account 1 wallet. Its date is December 16, 2026, 09:52 (UTC+08:00), the confirmation button is enabled, and no page errors, signatures or broadcasts occurred. The user must enter that date in their own wallet-connected tab; the separate development browser has no access to the user wallet.


## Section 3 — owner deadline update confirmed (2026-12-09)

User-signed transaction `0x6cdaa03731ae91fbe0f446062098fae7a2fa2c58949f7189bbc5c2216f25c3a3` was independently verified committed at block 23,321,425 with nine canonical confirmations. It moves campaign `ff295d5a…c4dd4` from December 15, 2026, 09:52 to December 16, 2026, 09:52 (Asia/Shanghai); exactly linked Quest 1 follows. Canonical input parents, the exact deadline-only data transformation, original owner/type/storage, pinned QA executables and the current live output passed validation. All non-campaign inputs are Account 1 plain CKB; change returns to Account 1. Actual fee is 0.0004222 tCKB, and no additional storage was needed.

A fresh separate read-only browser shows the new deadline without page errors. This accepts the owner QA-workspace deadline action, while live expired reopening/editor-path scenarios and final Figma integration are not claimed as completed. Evidence is in `work/audit/reward-section3-2026-12-08/deadline-confirmation.json` and its full committed-body artifact. The verifier requested zero signatures or broadcasts.

## Section 4 — platform approval prerequisite prepared (2026-12-09)

The new Section 1 QAUDT campaign is still under platform review, so real contributor submissions cannot be accepted yet. Its original ProtocolService + SSRI platform-approval transaction was prepared using a read-only Account 1 EVM signer. Exact validation permits only adding this campaign ID and the approval timestamp to the independent QA Protocol; all other settings and accepted assets are preserved, with no campaign, token or reward-funding inputs consumed. Current QA code pins and actual EVM preparation passed. Additional Protocol storage is 32 tCKB; preview fee is 0.0003476 tCKB. No code deployment is required for this approval.

The existing actual admin detail page was checked with a separate read-only wallet: correct campaign title, under-review status and enabled Approve campaign action, zero page errors/signatures/broadcasts. The unsigned service check deliberately stops at UNSIGNED_PLATFORM_APPROVAL_READY before signing. A user signature is still required. This is activity publication as a prerequisite; it does not approve a contributor submission, transfer rewards, or complete Section 4's combined approval/top-up functionality. Evidence is in `work/audit/reward-section4-2026-12-09`. Production and deployed contract code remain unchanged.


## Section 4 — platform approval confirmed; contributor submission prepared (2026-12-09)

User-signed platform approval `0x48a8125b2c38dbdc4da59b9d5c60e21239c082e7c11555f2a41f99533cc2c28f` was independently verified committed at block 23,325,954 with fourteen canonical confirmations. The original application approval-evidence validator, canonical input parents, exact Protocol delta, current live output and QA code pins passed. Only this campaign ID and the approval timestamp were added to Protocol data. Protocol capacity increased by 32 tCKB; the actual network fee was 0.0003476 tCKB. Campaign data and all reward/token/funding cells were not consumed or modified.

A separate read-only Account 2 browser confirmed that the real contributor page now offers Start quest. Its Nostr-backed task definition loaded correctly, including the required Transaction link field. Filling that field with the actual platform-approval explorer link enables Submit quest; Account 2's existing QA profile is used and no new profile is required. Zero page errors, content uploads, signatures or broadcasts occurred during verification.

The original UserService + SSRI submission transaction was also exercised on current live Account 2 inputs with actual EVM preparation, stopping deliberately at UNSIGNED_CONTRIBUTOR_SUBMISSION_READY. The isolated check uses a clearly synthetic Nostr locator solely as an unsigned builder input; it is never published, signed or sent and is not evidence of an actual contribution. Exact validation preserves all other profile data, Points and submission history and consumes no campaign/reward funding inputs. The example locator requires 199 tCKB additional profile storage and 0.0003064 tCKB fee; the actual user flow publishes a real response and its verified-relay locator can change the stored size and fee.

The next user action is Account 2 submitting the actual verified platform-approval explorer URL through the existing task form. Only that user-confirmed flow may publish the real response and request a wallet signature. The combined approval/top-up section is still open and is not marked passed. Public evidence is in `work/audit/reward-section4-2026-12-09`; production and deployed contract code are unchanged.


## Section 4 — actual Account 1 submission confirmed and QAUDT approval repaired (2026-12-09)

The user selected Account 1 rather than the planned Account 2. Its real submission transaction `0x2aa40d39e3f433c7c0dbfc3f94de7aaba8feeaaedf607ea12c8c4762a4b7b3bb` was independently verified committed at block 23,326,195 with 58 canonical confirmations. It creates Account 1's first QA profile and the quest response together, rather than updating Account 2's retained profile. The new profile's TypeID is derived from the transaction's first input and output index and its ConnectedTypeID binds the exact QA Protocol. Its single submission points to this campaign/Quest 1, initial Points are zero, inputs are Account 1 plain capacity, and all other outputs are plain Account 1 change. New profile storage is 568 tCKB and the actual network fee is 0.000241 tCKB. Account 2's previous records remain unchanged. The existing real Account 1 response is retained for acceptance, with Account 1 as its actual recipient.

The original CampaignAdminService + SSRI approval builder exposed a missing integration: QAUDT is accepted on-chain but intentionally absent from the shared token registry. A narrowly scoped fallback now resolves only its full exact script in this exact independent QA profile and Protocol. It requires current Protocol liveness and allowlisting, the fixed official xUDT executable bytes/type/size, exact committed parent output and six canonical confirmations. Shared/default deployments and every other token retain the original registry path. The global token registry and all deployed contract code are unchanged.

Fourteen new dependency/isolation cases plus existing hook/component review regressions passed: 42 tests total. Isolated v5 Next build passed. Whole-project TypeScript still reports only the six preexisting profile-data and Netlify HandlerContext errors. Only the local QA 9004/9005 processes were restarted (9717/9819); the SSRI bridge, design preview and production services were not changed.

After the repair, the original approval builder completed actual EVM unsigned preparation. Independent exact-body decoding proves: one unchanged-owner/storage campaign update approves precisely the real Account 1 user ID and increments the corresponding counters; 1 Point and 100 QAUDT enter fixed-recipient claimable pools for Account 1; 100 of the original 200 QAUDT remain under the same campaign funding lock with its storage preserved; there are no unrelated app/token inputs or recipients. New claim-pool storage is 412 tCKB and the unsigned fee estimate is 0.0006412 tCKB. This is a pending user signature, not a completed award or wallet receipt.

A separate read-only browser on the rebuilt app loaded the real Nostr evidence, verified the platform-approval explorer URL, downloaded populated CSV and Markdown exports, and checked the enabled detail Approve control. Zero page errors, signatures or broadcasts occurred. Evidence is in `work/audit/reward-section4-2026-12-09`. The prefunded approval branch now awaits actual signing/confirmation; insufficient-funding top-up and the combined workflow remain open, so Section 4 is not marked complete.


## Section 4 — prefunded approval confirmed; independent top-up implemented (2026-12-09)

User-signed approval `0xbdd56949e2d2d3acedf2ca56c910ff8639d07ad5db8998b3ac81c0e0893f8046` was independently verified committed at block 23,326,437 with ten canonical confirmations. All input parents and the current campaign/reward outputs were verified canonical. Exact transaction decoding proves one approval for the actual Account 1 contributor, preserved campaign ownership/storage/metadata/reward definitions/deadline/reviewer policy, one 1-Point claimable pool and one 100-QAUDT claimable pool for Account 1, and 100 of the original 200 QAUDT retained under the original campaign funding lock with its storage preserved. Claim-pool storage is 412 tCKB; the actual fee is 0.0006412 tCKB. These are earned claimable rewards; no user wallet claim has occurred.

A new independent QA functional page `/revamp/campaign/[campaignTypeId]/funding` adds configured native tCKB and/or the exact accepted QAUDT to the existing original campaign funding lock. The review page links to it only under the exact activated QA runtime and current Edit authority. The standalone route returns 404 in default/shared deployments. This is a QA acceptance tool, not final Figma presentation or the separate workflow-v1 escrow page. It introduces no contract deployment or production configuration change.

The page labels funding as shared across campaign quests, matching the original lock's actual accounting. Depositing and approving are explicit separate signed actions: deposit, confirm, then return to review. A single atomic Fund & approve operation and per-quest allocations are not claimed. Points are minted on approval rather than deposited. Unknown assets/NFT rewards fail closed.

Closed deposit validation reconstructs the exact raw body: only the current wallet's selected QAUDT cells and one plain fee/storage input can be spent; outputs are the exact campaign-bound deposits, full token change and plain change to that wallet. All selected wallet token-cell capacity is retained in its token change, including zero token change. Existing campaign, Protocol, reward funding and earned claimable pools are never inputs. Native amounts use u64 bounds; tokens use full 16-byte u128 arithmetic. Native deposits must cover their funding cell's minimum capacity. Duplicate inputs, unexpected dependencies, recipes, recipients, amounts, wallet/storage changes and excessive fees are rejected.

Every wallet and raw-send boundary rechecks the exact QA namespace/client, current verified ownership/permissions, matching live campaign/Protocol and funding inputs, and actual pinned CampaignType, ProtocolLock, FundingLock, ProtocolType and official xUDT bytes as applicable. The shared durable signed-action transport saves a public receipt before one broadcast; uncertain acknowledgement never permits automatic rebroadcast or another signature. Six canonical confirmations are required before archiving and allowing a new reviewed deposit. Account/campaign changes invalidate previews.

The actual current-chain unsigned preview deposits 100 QAUDT from Account 1: campaign funding 100 to 200 QAUDT, 700 QAUDT wallet token change, new funding-cell storage 154 tCKB and fixed network fee 0.001 tCKB. Actual Account 1 EVM preparation preserved all reviewed bytes without signing. This deposit remains unsigned. Existing 1 Point + 100 QAUDT earned allocations are untouched.

Eight targeted suites passed 116 tests, including native/UDT/mixed arithmetic, full u128 conservation, closed-body mutations, permissions/account/state/code changes, page transitions and receipt recovery, duplicate sends/lost ACK, namespace 404 and prior deadline/review regressions. Isolated v5 QA build passed; whole-project TypeScript retains only the six preexisting profile-data/Netlify errors. Separate read-only browser checks confirmed the actual Approved row, current 100-QAUDT funding, desktop/mobile 100-QAUDT deposit review and disabled funding for removed Account 2, with zero page errors, signatures or broadcasts.

Public evidence is in `work/audit/reward-section4-2026-12-09`. Section 4 remains open for signed top-up, positive insufficient-funding continuation, native/mixed signed scenarios and final designed flow integration. Follow-ups recorded in its progress artifact include the legacy approval SDK's truncated hex-string amount reader and the separate QAUDT claim dependency lookup; full-range approval/QAUDT claim acceptance is not inferred from these top-up tests.


## Section 4 — top-up confirmed; insufficient-funding continuation prepared (2026-12-09)

User-signed top-up `0xf025052447c81a49730b2feec9afb2cd5bffa08120d0610d32e6fe5905bcbec0` passed the actual closed-body funding validator and shared confirmation checker at block 23,328,055 with 31 canonical confirmations. Account 1 deposited exactly 100 QAUDT, raising available campaign funding to 200 QAUDT and returning 700 QAUDT token change. Additional funding-cell storage is 154 tCKB; the network fee is 0.001 tCKB. Campaign and Protocol state, existing funding, and the previous 1 Point plus 100 QAUDT earned claimable rewards remain preserved. Public receipt and confirmation are in `work/audit/reward-section4-2026-12-09`. No wallet claim was performed.

The exact enabled QA review flow now obtains fresh funding before calling the approval SDK. It binds the quote to current campaign/Protocol outpoints and data and deduplicates selections. A shortfall shows required, available and suggested amounts and a Top up missing rewards link; it never calls signing or approval. The QA funding page accepts validated decimal amount suggestions, rechecks its authority and live inputs, and returns to submission review after confirmation. Returning does not approve automatically: the reviewer explicitly starts a fresh approval. Shared/default authorization paths and the QA-only route 404 guard are retained. Points require no deposit.

The existing SDK approval amount reader now decodes all sixteen UDT amount bytes instead of truncating the hexadecimal string at character sixteen. Native funding selection keeps collecting cells until its change is zero or at least the funding cell minimum; otherwise it fails before signing. QA suggested deposits respect that same native minimum. These are business-code corrections and require no new contract deployment. SDK direct TypeScript compilation and 43 tests across three suites passed without running schema prebuild. The generated Rust schema checksum remains `12e7b1b3ec773c1eb570ce205a7fd065258d4d443feaae914d299ee235d99a3d`. Full-range or native/mixed live acceptance is not inferred from those unit checks.

Eleven dapp regression suites passed 142 tests. Whole-project TypeScript retains only the same six existing profile-data/Netlify errors. The isolated QA build passed and only the local 9004/9005 preview was restarted; SSRI and the design preview remain intact. Separate read-only desktop/mobile checks showed the actual old campaign's one approved submission, zero pending submissions and 200 QAUDT funding. Suggested 100-QAUDT deposit review showed 154 tCKB storage and 0.001 tCKB fee, with no page errors or horizontal overflow.

A QA-only editable fixture `/revamp/campaigns/new?acceptance=section4` now prepares **CKBoost QA Rewards - Section 4 Unfunded**: 1 Point and 100 QAUDT per approval, zero upfront submissions. Its normal creation page and funding review show 0 QAUDT upfront. A separate original-service/SSRI unsigned preview using synthetic, unpublished metadata consumes only one plain Account 1 capacity input and creates only the campaign plus plain wallet change; it signs and broadcasts nothing. Browser checks stop at Review campaign funding, before Continue to wallet can publish content or request a real signature. Evidence is in `work/audit/reward-section4-insufficient-2026-12-09`.

The next actual user action is Account 1 creating that separate zero-funded activity. After platform approval, the next contribution must use **Account 2**, so this case exercises a non-owner QAUDT reward recipient; the previous valid Account 1 case is retained. Positive real shortfall, deposit, return and approval acceptance is pending. Native/mixed signed scenarios, the separate QAUDT claim dependency, per-quest allocation design and final Figma composition remain open. Funding continues to use the original campaign-shared lock with explicit separate deposit/approval signatures. No production configuration, shared deployment or contract code was changed in this step.


## Section 4 — disabled launch recovery fixed (2026-12-09)

A retained Section 1 creation receipt reproduced the user's disabled Save as draft and Fund & Launch controls on the separate zero-funded Section 4 page. The generic account/Protocol receipt recovery restored the older activity's minimized publishing dock and locked the new form. Explicit independent QA acceptance fixtures now restore only their own draft's receipt; other receipts and global transaction tracking are preserved. The same QA draft still remains locked while its transaction is pending and exposes Show publishing progress beside its controls. Default/non-QA receipt recovery is unchanged.

Three targeted suites passed 32 tests, including cross-section receipt isolation, same-draft duplicate-publish protection and default-flow recovery. The isolated QA build passed. A read-only browser seeded with the actual older Section 1 receipt verified enabled Save and Fund & Launch controls, the 0-QAUDT review dialog and desktop/mobile layout, with zero errors, signatures or broadcasts. Only local QA 9004/9005 was restarted; SSRI, design preview, production configuration and contract code remain unchanged. Evidence is in `work/audit/reward-section4-insufficient-2026-12-09/disabled-launch-fix.json`. The next user action is refreshing the existing Section 4 creation tab and following Fund & Launch -> Continue to wallet using Account 1.


## Section 4 — zero-funded campaign creation confirmed (2026-12-09)

User-signed creation `0x871b11fe860319c35d78896fc7b27d0bcc645f7be11b99c6fa5af119b16ab580` was independently verified at block 23,329,780 with 132 canonical confirmations. New activity TypeID is `0x5d1df7ea1503eb78ab20495301080c0813318b7a7bcb40ff04f53dff6e014c2b`, titled CKBoost QA Rewards - Section 4 Unfunded and owned by Account 1 in the exact QA Protocol. Quest 1 defines 1 Point plus 100 QAUDT per approval; initial participants, completions and accepted users are zero. There are no campaign funding cells or reward deposits. The committed transaction uses only plain Account 1 inputs and creates precisely the campaign plus plain Account 1 change. Campaign storage is 1,257 tCKB and the actual fee is 0.0003876 tCKB. Canonical parent bodies, current campaign output, Protocol ownership and reward definitions passed. The prior campaign/funding/earned pools are not inputs.

The new campaign is awaiting platform approval. The original ProtocolService plus SSRI and real EVM preparation produced an unsigned approval preview, deliberately stopped before signing. Exact validation permits only adding this activity to the QA approved list and its approval timestamp; it preserves all other Protocol settings and consumes no campaign, token, funding or reward outputs. Additional Protocol storage is 32 tCKB and preview fee is 0.000354 tCKB. A read-only browser confirmed the correct management detail page and enabled Approve campaign control without errors/signatures/broadcasts. No contract deployment or production change is required.

The next user signature is Account 1's platform approval on that activity's admin detail page. Afterwards use Account 2 for the contributor response; insufficient-funding continuation remains pending until that real response can be reviewed. Public creation receipt, confirmation and unsigned approval preview are in `work/audit/reward-section4-insufficient-2026-12-09`.


## Section 4 — zero-funded activity approved; Account 2 submission ready (2026-12-09)

User-signed platform approval `0x8d1ef6fed6db912c437c5b265bd58635931a714084a8150b7bc048539a695273` passed the application's exact approval-evidence validator at block 23,330,407 with 61 canonical confirmations. Only activity `0x5d1df7ea1503eb78ab20495301080c0813318b7a7bcb40ff04f53dff6e014c2b` and its approval timestamp were added to the QA Protocol. Canonical input parents, current live output and QA code pins passed; the original campaign data and all reward/funding assets were not consumed. Additional Protocol storage is 32 tCKB, and actual fee is 0.000354 tCKB.

The separate read-only Account 2 browser loaded the real Nostr-backed task and required Transaction link field. Its Start quest and Submit quest controls were enabled after filling the actual approval explorer URL, and Account 2's existing QA profile was recognized. Original UserService/SSRI unsigned preparation preserves all other Account 2 profile data, Points and history and adds only the new campaign/Quest 1 response. The builder uses a deliberately synthetic unpublished locator, stops at its unsigned boundary and signs/broadcasts nothing; example storage increase is 199 tCKB and fee is 0.0003064 tCKB, with actual published locator size determined by the real user flow.

The next user action is explicitly switching to Account 2 (address ends gp89) before submitting the actual approval explorer URL. This prevents repeating the earlier Account 1 recipient case and exercises the non-owner QAUDT branch. Actual submission and positive insufficient-funding continuation remain pending. Public evidence is in `work/audit/reward-section4-insufficient-2026-12-09`. No production or contract code changed.


## Section 4 — Account 2 submission and real shortfall interception verified (2026-12-09)

User-signed Account 2 submission `0xd81789d38e399980ede67dc847719db568cfad3730ccff6e8d73f8e7c9688226` was verified at block 23,330,741 with 131 canonical confirmations. It updates Account 2's existing exact-QA profile (`0xb79cec80984809b30f771d3367126a234e490346041170c8907da0553761d370`) and adds precisely this new activity/Quest 1 response, preserving prior profile fields, Points and submission history. Canonical parents and current live profile output passed. Profile storage increases by 202 tCKB and actual fee is 0.000307 tCKB. No campaign, Protocol, token, funding or earned reward cells are inputs. The real response references the verified activity-approval explorer URL.

Fresh Account 1 approval funding checks find exactly 100 QAUDT required, zero available and a suggested 100-QAUDT deposit. The actual rebuilt review page displayed one pending Account 2 submission and its real Nostr evidence. Clicking Approve in a separate read-only browser stopped before any wallet request and showed the exact shortfall plus Top up missing rewards. Following that link loaded the correct activity with Add QAUDT prefilled to 100, and the deposit preview showed 154 tCKB new storage and a 0.001 tCKB fee. Desktop/mobile checks had no page errors or horizontal overflow. No signature, approval transaction or broadcast occurred.

The exact closed-body top-up validator and actual Account 1 unsigned EVM preparation passed for 100 QAUDT into this new activity, moving its balance from zero to 100 while preserving existing funding and earned claims. This is an unsigned preview (`0xea8e466b534b9960e735978e70a9cf4b58a8a29c88eca2ff32e2a1137c9f268c`), not an on-chain deposit. The next user action is switching back to Account 1 and signing the reviewed 100-QAUDT top-up. Deposit confirmation, explicit return and fresh Account 2 reward approval remain pending; the section is not marked complete. Public evidence is in `work/audit/reward-section4-insufficient-2026-12-09`. No production or contract code changed.


## Section 4 — real shortfall deposit confirmed and return verified (2026-12-09)

User-signed deficit top-up `0xea8e466b534b9960e735978e70a9cf4b58a8a29c88eca2ff32e2a1137c9f268c` passed the exact closed-body deposit validator and shared confirmation checker at block 23,331,661 with 56 canonical confirmations. New activity funding is 100 QAUDT, Account 1 token change is 600 QAUDT, new storage is 154 tCKB and fee is 0.001 tCKB. Campaign/Protocol snapshots, all canonical parents and current deposit/change outputs passed. The earlier separate campaign's 1 Point and 100 QAUDT earned pools remain live with their original Account 1 recipient.

A separate read-only browser recovered the public committed deposit receipt, checked six-confirmation status, archived the active receipt, cleared the suggested amount and followed Return to review submissions. The correct new campaign showed the one pending Account 2 response and enabled Approve control. No wallet signing request or broadcast occurred. This verifies confirmation/recovery and return behavior without modifying the user's browser storage.

Original CampaignAdminService/SSRI unsigned approval preparation now succeeds with the funded balance. Exact output decoding verifies one approval for Account 2's existing QA profile, one 1-Point pool and one 100-QAUDT pool whose sole claimant is Account 2, exact full Points/QAUDT scripts, pool bytes/storage and Account 1 recycler identity. No unrelated profile, Protocol or old funding inputs/recipients are permitted. It consumes all 100 QAUDT, leaving the original 154-tCKB funding capacity under the same funding lock as a plain CKB cell; zero QAUDT remains in the activity.

The new campaign was created at its exact minimum storage, so adding the accepted 32-byte user ID increases campaign capacity from 1,257 to exactly 1,289 tCKB. The verifier checks this exact minimum increase and preserved owner/old capacity rather than assuming the spare storage of the earlier campaign. New claim pools occupy 412 tCKB, making total new storage 444 tCKB; unsigned network fee is 0.0006 tCKB. The pending unsigned hash is `0xf2b9bbbf5d19096f53a91675f36d20889cbe18a948ecc139dc11de53359cfd23`. No business/contract code change was needed in this step.

The next user signature is Account 1 approving the one pending Account 2 submission after returning from the confirmed deposit. This will create earned claimable rewards, not claim them into a wallet. Actual approval/recipient allocation confirmation remains pending; native/mixed live cases and final design composition are separate. Public evidence is in `work/audit/reward-section4-insufficient-2026-12-09`. Production remains unchanged.


## Section 4 — Account 2 approval after real shortfall confirmed (2026-12-09)

User-signed approval `0xf2b9bbbf5d19096f53a91675f36d20889cbe18a948ecc139dc11de53359cfd23` was independently verified at block 23,331,910 with 17 canonical confirmations. The exact committed transaction approves only Account 2's existing QA user ID, increments Quest 1/campaign counters once and preserves all other campaign fields, owner, roles, deadline and reward definitions. Its only app/asset inputs are the expected campaign and its 100-QAUDT funding cell; other inputs are plain Account 1 capacity. Canonical parents, current outputs and pinned QA scripts passed.

Two exact claim pools allocate **1 Point and 100 QAUDT to Account 2**, with its sole fixed claimant, exact serialized amounts/full token scripts, preserved Account 1 recycler and minimum storage. The activity's available QAUDT balance is now zero. The original funding cell's 154-tCKB capacity remains under the same campaign funding lock as plain CKB. The accepted user record increases campaign storage by exactly 32 tCKB, from 1,257 to 1,289; new claim pools occupy 412 tCKB. Total new storage is 444 tCKB and actual fee is 0.0006 tCKB. No reward has been claimed into a wallet.

A separate read-only browser confirmed zero pending submissions, one Approved on-chain row and no remaining Approve control for duplicate approval, with zero page errors/signatures/broadcasts. This completes the actual QAUDT shortfall → explicit top-up → confirmation/archive → return → approval acceptance, including a non-owner token recipient. It does not mark native/mixed signed variants, final Figma composition, remaining UDT winner/reclaim/claim work or all seven sections complete. Public evidence is in `work/audit/reward-section4-insufficient-2026-12-09`. No production configuration, shared deployment or contract code changed.


## Section 5 — QAUDT unused-reward refund implemented; initial signature pending (2026-12-10)

The existing immutable workflow-v1 QA contract already supports token deposits and liability-preserving reclaim. Its client pages were native-only. New additive QA-only pages now provide exact QAUDT deposits, explicit no-winner conclusion and owner-only unused-QAUDT return, using the deployed code unchanged. `/revamp/rewards/qa/qaudt-test` initializes one separate token-capable pool; `/revamp/rewards/qa/[campaignTypeId]/tokens` provides the subsequent actions. The parent QA layout continues to return 404 outside the exact private Testnet profile. No shared registry, production configuration, contract deployment or Rust schema changed.

The new pool reuses the already-approved activity `0x5d1df7ea1503eb78ab20495301080c0813318b7a7bcb40ff04f53dff6e014c2b` without updating it. `config/reward-workflow-qaudt-test.json` freezes its exact type/owner and plain Account 1 seed `0xf2b9bbbf5d19096f53a91675f36d20889cbe18a948ecc139dc11de53359cfd23:4`. The derived new state type hash is `0x6d83babf6ce41814313d3844298b61d4a3ab7f489c81120bf9b5a7e019d7a848`. Spent fixed seeds fail closed; the original and native refund-test pool identities/seeds stay unchanged. Initialization has a separate receipt schema/key, and the original initializer transport refuses this separate seed. The state includes native CKB, Points and the accepted exact QAUDT script with zero balances, zero awards and no reviewers.

The new closed-body validator reconstructs every raw transaction field. Deposits consume only the current state, optional exact escrow, one plain actor fee input and up to sixteen exact QAUDT wallet cells. Full 16-byte u128 balances, complete wallet token change/storage, exact per-quest allocations and preserved state storage are checked. Token escrow keeps its complete original capacity even at zero units. No-winner conclusion keeps escrow and all balances unchanged, setting only the permitted state transition. Reclaim reduces balances solely to still-unclaimed winner reserves and pays unused QAUDT to the original current owner; third-party admins and Edit/View reviewers cannot invoke this owner-only client return. Existing state/token storage cannot pay fees or become a prize. The owner supplies any new payout-cell storage and the exact 0.001-tCKB fee. Other nonzero asset balances are rejected by this QAUDT-only page; mixed/general-token support is not claimed.

Every wallet/raw-send boundary refreshes current actor, Protocol/campaign, live input and escrow snapshots, the frozen deployed workflow code and official QAUDT executable. New deposits require current token acceptance. Reclaims of already-funded QAUDT can resolve the same exact pinned executable after delisting, while all namespace, RPC, canonical parent, liveness and byte/hash/size checks remain enforced. Existing approval callers retain their default allowlist requirement. Durable receipts are saved before one broadcast, survive state-load failure and uncertain acknowledgement, and are archived only after six canonical confirmations before a new action.

Nine regression suites passed 151 tests, including full u128 transfer amounts, winner liabilities, zero-token storage retention, delisting, owner/admin separation, altered inputs/recipients/fees/metadata, stale permission/code/state, receipt recovery, uncertain broadcast, UI steps and legacy native initializer/funding/refund behavior. Isolated QA build passed; whole-project TypeScript reports only the same six preexisting profile-data/Netlify errors. Generated Rust schema SHA256 remains `12e7b1b3ec773c1eb570ce205a7fd065258d4d443feaae914d299ee235d99a3d`. Only local QA 9004/9005 was restarted; SSRI and port-9010 design preview remain intact.

The actual read-only Account 1 initialization preview passed original builder validation and real EVM preparation, preserving its bytes exactly. New state storage is 555 tCKB, fee is 0.001 tCKB and zero QAUDT is deposited. Unsigned hash: `0x5eec85e91de24a123b614565d2042be58efb504313231ca8488ea9035bddbb03`. Two old native pools were independently rechecked unchanged (revision 5/642 tCKB and revision 3/452 tCKB); all four previously earned completion claim pools remain live and unchanged. Separate desktop/mobile browser checks verified the correct 555.001-tCKB review, enabled explicit signing control for Account 1 and no page errors/overflow. Account 2 has no review/sign initialization control. The verification tools signed and broadcast zero transactions.

Next actual user action is Account 1 reviewing and signing **only the empty pool initialization** at `/revamp/rewards/qa/qaudt-test`. Keep that wallet idle until confirmation to preserve its fixed seed. Then separately verify and request each 10-QAUDT deposit, no-winner conclusion and refund signature. These actual signed stages remain pending; code/tests/previews do not mark Section 5's QAUDT acceptance complete. This workflow-v1 escrow is independent of original campaign completion funding and earned claim pools; no migration or refund of those assets is implied. Public evidence is in `work/audit/reward-section5-qaudt-2026-12-10`.


## Section 5 — token-capable pool initialized; 10-QAUDT deposit prepared (2026-12-10)

User-signed initialization `0x5eec85e91de24a123b614565d2042be58efb504313231ca8488ea9035bddbb03` passed the dedicated closed-body validator and shared exact signed-byte confirmation checker at block 23,336,474 with 43 canonical confirmations. Its fixed plain Account 1 seed parent and current output bodies were verified canonical. The new pool is revision 0, open, owned by Account 1, with three configured assets, zero balances, no awards/reviewers and exactly 555 tCKB protected storage. Its fee is 0.001 tCKB. The only input is the frozen plain seed; no campaign, Protocol, old pool or earned claim cell is spent. Pool initialization cannot be repeated.

Fresh original QAUDT action construction and exact validation prepared a separate 10-QAUDT deposit. It changes only Quest 1's QAUDT balance from zero to ten, keeps the complete 555-tCKB state storage, creates one exact QAUDT escrow with 218 tCKB storage, returns 590 QAUDT and its full original wallet token storage to Account 1, and charges 0.001 tCKB fee. Actual Account 1 EVM unsigned preparation preserved every reviewed byte. Unsigned hash: `0xc9bb6b94a6ee0808da336751700fb5083b82e14121f5fc39df1bd78c8960bb13`.

Separate read-only browser checks loaded the real revision-0 pool, default 10-QAUDT amount, enabled explicit deposit review/sign controls and exact storage/fee fields. Desktop/mobile views had no errors or horizontal overflow. No verifier signature or broadcast occurred. Next actual user action is Account 1 reviewing/signing this deposit on `/revamp/rewards/qa/0x5d1df7ea1503eb78ab20495301080c0813318b7a7bcb40ff04f53dff6e014c2b/tokens`. Funding confirmation, no-winner conclusion and unused-token return remain pending. No code, contract deployment or production configuration changed in this verification step. Evidence is in `work/audit/reward-section5-qaudt-2026-12-10`.


## Section 5 — 10-QAUDT funding confirmed; no-winner conclusion prepared (2026-12-10)

User-signed funding `0xc9bb6b94a6ee0808da336751700fb5083b82e14121f5fc39df1bd78c8960bb13` passed the exact QAUDT action validator and shared signed-byte confirmation checker at block 23,336,658 with ten canonical confirmations. All input parent bodies/blocks and current pool/escrow/wallet outputs were verified. The state is revision 1, open, with exactly ten QAUDT, zero winner reserves and unchanged 555-tCKB state storage. Its new QAUDT escrow has 218 tCKB protected storage. Account 1 receives 590 QAUDT token change with its full original storage. The exact fee is 0.001 tCKB. No campaign, Protocol or completion claim is an input.

Fresh no-winner conclusion construction and actual Account 1 EVM unsigned preparation passed without changing the reviewed bytes. The preview sets only the separate reward pool's permitted conclusion/revision transition (revision 2), creates no winners, leaves all ten QAUDT unused, and preserves the exact 555-tCKB state and 218-tCKB token escrow storage. Added storage is zero and fee is 0.001 tCKB. It does not conclude the original campaign or alter earned completion claim pools. Unsigned hash: `0xd4266a36c0eb44e2799a266318f344cc4491387434e7353b48fceb04025a6aa6`.

A separate read-only browser recovered the real committed funding receipt, confirmed/archived it, refreshed the ten-QAUDT balance and opened Review conclusion without winners. The correct amount/storage/fee and enabled explicit signing control passed desktop/mobile checks with no page errors, overflow, wallet requests or broadcasts. The next user action is Account 1 performing that confirmation and explicit conclusion signature on the current QAUDT actions page. Actual conclusion and final unused-token return remain pending. Public evidence is in `work/audit/reward-section5-qaudt-2026-12-10`. No business/contract code or production configuration changed in this verification step.


## Section 5 — no-winner conclusion confirmed; owner QAUDT return prepared (2026-12-10)

User-signed no-winner conclusion `0xd4266a36c0eb44e2799a266318f344cc4491387434e7353b48fceb04025a6aa6` passed the exact closed validator and canonical signed-byte confirmation checker at block 23,336,968 with 31 confirmations. The separate reward state is revision 2 and concluded, with no winners, all ten QAUDT still unused, zero reserves and complete 555-tCKB state/218-tCKB token storage retained. All current outputs and canonical input parent bodies passed. The original campaign, Protocol and completion claim pools are not inputs. Fee is 0.001 tCKB and added storage is zero. A transient RPC DNS failure was handled by retrying only the read-only verifier, never a signature or broadcast.

The final owner-return preview passed fresh state/authority/code checks, exact transaction reconstruction and actual Account 1 unsigned EVM preparation. It returns exactly ten QAUDT to the original Account 1 owner and leaves revision 3 concluded with zero unused tokens. Its continuing zero-token escrow keeps the full 218 tCKB storage and its state keeps 555 tCKB. The owner's new QAUDT payout cell needs 144 tCKB storage, paid by its plain fee input; the exact fee is 0.001 tCKB. No winner/role/campaign/Protocol/completion reward data changes are allowed. Unsigned hash: `0xe6fd0e455f5e821075cc2b6677d3bbe1d26dd4faa69972d093cea9cc42e246d5`.

A separate read-only browser confirmed/archived the actual public conclusion receipt, loaded the current ten-QAUDT balance and opened the enabled unused-QAUDT return review. Desktop/mobile views show the correct fixed-owner amount, 144-tCKB new storage and fee without errors/overflow. Actual Account 2 preparation was denied with Only the current original owner may reclaim a concluded QA reward pool, before any signature or broadcast. Verification tools signed/broadcast zero transactions.

Next user action is Account 1 confirming the saved conclusion, choosing Review unused QAUDT return and explicitly signing the final return. Actual refund, zero balance, duplicate-refund prevention and the complete four-transaction acceptance remain pending. Public evidence is in `work/audit/reward-section5-qaudt-2026-12-10`. No source/contract code or production configuration changed in this verification step.


## Section 5 — QAUDT owner return and four-step acceptance passed (2026-12-10)

User-signed owner return `0xe6fd0e455f5e821075cc2b6677d3bbe1d26dd4faa69972d093cea9cc42e246d5` passed the exact closed validator, signed-byte confirmation checker and canonical input/output checks at block 23,338,117 with 41 confirmations. Exactly ten QAUDT reached a 144-tCKB token output locked to the original Account 1 owner; its observed combined wallet QAUDT balance is 600. The exact fee is 0.001 tCKB. State revision 3 remains concluded with zero unused QAUDT, zero winner liabilities, all 555 tCKB protected state storage and all 218 tCKB continuing zero-token escrow storage. No campaign, Protocol or prior completion claim cell is consumed.

A fresh owner refund preparation was denied with No unused funds remain before any signature/broadcast. A separate read-only browser recovered and archived the actual final receipt and displayed zero total/unused QAUDT with exact state/escrow storage. Refund, deposit, conclusion and further signing controls are absent. Desktop/mobile checks had no errors/overflow, and tools signed/broadcast zero transactions.

All four user-signed transaction hashes and their state-input sequence were matched: initialization `5eec85…bb03` → deposit `c9bb6b…bb13` → no-winner conclusion `d4266a…6aa6` → owner return `e6fd0e…46d5`. Their network fees total 0.004 tCKB. This completes the dedicated workflow-v1 QAUDT unused-reward refund acceptance, alongside the previously completed native branch. Public receipts, confirmation reports, full sequence and screenshots are in `work/audit/reward-section5-qaudt-2026-12-10`. No further signature is needed for this branch.

This does not imply mixed/general-token acceptance, migration/refund of original campaign completion funding, final Figma composition, token winner publication or actual contributor reward claims. The concluded QAUDT test pool must retain its identity and receipts; it is not reopened or silently reinitialized for later sections. Account 2's original 1 Point plus 100 QAUDT completion claim pools remain a separate unclaimed branch. No production or contract code changed in this verification step.


## Section 6 — QAUDT winner publication implemented; empty-pool signature pending (2026-12-10)

The QAUDT-only result controller and `/revamp/rewards/qa/[campaignTypeId]/token-results` page now select accepted contributors, first/second/third place or bonus-only awards, and whole-unit QAUDT bonuses. Current exact QA User profiles determine recipient locks; the original campaign's accepted records remain the eligibility source. Optional organizer-paid Mainnet CKB amounts are declarations only: no Mainnet payout or claim is constructed. The QAUDT escrow remains unchanged during publication. Per-quest liabilities, 128-bit amounts, duplicate winners/ranks, current publisher authority, protected state/escrow storage and exact 0.001-tCKB fees are checked. Publishing closes the reward pool and reserves the selected bonuses. Result storage is separately paid by the publishing wallet. Other nonzero assets are rejected on this page.

Saved results use a separate receipt namespace. Pending token funding must be confirmed and archived first; a pending result blocks another QAUDT action. Result selection changes invalidate the reviewed transaction and final acknowledgement. Signatures are saved before one raw submission; uncertain broadcasts cannot be repeated automatically. Fresh authority, full transaction reconstruction, profile/input liveness and pinned QA code checks repeat before signing and at raw submission. Six canonical confirmations archive a result; later checks remain idempotent. Token claims are a separate Section 7 step, and this page never points to the native-only claim controller.

The earlier `5d1d…4c2b` QAUDT refund pool stays concluded at revision 3 with its original identity `6d83…7a848`, zero balance and protected storage. A separate, previously uninitialized pool is bound to original QA campaign `ff295…c4dd4` using fixed plain Account 1 input `e6fd0e45…246d5:3`. Its state identity is `0xe6590bbe471ec2a4267cacf86ea714c6c0614e5d3d13fa9837b71f219e781aaa`. The live seed and canonical parent were verified read only; there is no fallback input or repeated deployment. `/revamp/rewards/qa/winner-test` prepares an empty 555-tCKB state with exactly 0.001 tCKB fee. Existing code deployment, campaign, Protocol, token escrows and earned completion claims are not spent by initialization.

The planned three signatures are: initialize the empty pool; deposit 10 QAUDT; publish the already accepted **Account 1** contributor as first place with 5 QAUDT reserved and 5 QAUDT unused. This reuses a valid accepted response; it is not a non-owner contributor claim test. Current Account 1 balances are sufficient. The read-only initialization preview was accepted unchanged by actual EVM wallet preparation. All three completed old QA pool identities/states and all four original earned completion claim pools were independently checked unchanged/unspent. No signature or broadcast was performed by the agent.

Validation: 188 tests across 13 relevant suites passed. TypeScript retains only the six pre-existing errors in profile-data/cache-refresh; no new type errors. The generated Rust schema checksum is unchanged. Local QA production build passed; this is a local build, not a hosted deployment. All new routes inherit the exact independent profile/Protocol Testnet gate and remain 404 in shared/mainnet builds. Evidence and the unsigned initialization are in `work/audit/reward-section6-qaudt-2026-12-10`. Initialization, deposit and winner publication still await user signatures and chain confirmation. Points/general-asset acceptance, original completion claims, and final Figma/business-page integration are not marked complete.

Read-only browser checks passed on the final build at 1440px and 375px: Account 1 can review/sign the empty-pool initialization, with 555 tCKB storage and 0.001 tCKB fee visible; no horizontal document overflow or page errors. Account 2 has neither the review nor initialization-sign button. The test wallet blocked all signing/broadcast methods; both counters remained zero. Other local design/executor services remain running.


## Section 6 — separate winner pool initialized; 10-QAUDT deposit prepared (2026-12-10)

The user signed initialization transaction `0xb7bf79c96c064142833f7c216b818d5c1af022e87ac91b2f352e4b466b9d743d`. Read-only verification found it committed at block 23,341,281 with 231 canonical confirmations. The exact fixed plain input parent, closed raw body, live state/change outputs, original owner, state identity `e659…81aaa`, revision 0, 555-tCKB protected storage, all three zero asset balances and empty reviewer/winner records match the reviewed initialization. Only the fixed Account 1 plain seed was spent; campaign, Protocol and earned completion claims were not inputs. No code was redeployed.

The next independent transaction deposits 10 QAUDT into Quest 1. Exact unsigned preview `0xd2a6ef9052de5f15332e8f5006857703d33051b1ba212d81871c27c5cdf27a5a` retains the entire 555-tCKB state capacity, creates the exact 218-tCKB QAUDT escrow, leaves 580 QAUDT in its selected wallet-token change (other wallet cells are separate), preserves wallet token-cell storage, and charges 0.001 tCKB. Actual EVM wallet preparation preserved the reviewed bytes unchanged. No winner result is published by this deposit. The agent signed/broadcast nothing; deposit confirmation and first-place 5-QAUDT result publication remain pending. Evidence: `work/audit/reward-section6-qaudt-2026-12-10`.


## Section 6 — 10-QAUDT deposit confirmed; first-place winner publication prepared (2026-12-10)

The user's deposit `0xd2a6ef9052de5f15332e8f5006857703d33051b1ba212d81871c27c5cdf27a5a` was verified committed at block 23,341,960 with 154 canonical confirmations. Exact signed body, canonical input parents and all current live state/escrow/wallet-change outputs match the reviewed deposit. The pool is open at revision 1 with 10 QAUDT, zero winner reserves, unchanged 555-tCKB state storage and an exact 218-tCKB escrow. The fee is 0.001 tCKB. The selected token input returns 580 QAUDT as wallet change, with full original wallet-token storage preserved; other wallet cells are separate.

The next unsigned result `0xfe869b758f329c6350cd40d529a61c33f6fdc836f781f5a20fc7215080bfb6d1` selects the previously accepted Account 1 contributor `2b4edd…01c18`, whose current display name is **sss**, as Quest 1 first place. Its locked recipient address ends `2rlz`. Publishing closes this separate workflow-v1 pool at revision 2, reserves 5 QAUDT and leaves 5 QAUDT unused. The complete 10-QAUDT escrow and 218-tCKB capacity remain unchanged; the winner's claim is a later action. The owner/publisher pays exactly 172 tCKB added result-record storage and 0.001 tCKB fee, increasing state capacity from 555 to 727 tCKB. The Mainnet CKB declaration is zero, and no Mainnet transfer is constructed. Current accepted submission/profile, full recipient lock, unchanged quotas/reviewers/owner, exact dependencies and wallet preparation have been validated. Original campaign/Protocol/profile cells are dependencies, not inputs.

The deposit recovery receipt must first be confirmed/archived with **Check action confirmation** on the token-actions page before result review; this is a read-only chain check and local receipt update. `/revamp/rewards/qa/[campaignTypeId]/token-results` then defaults to the accepted **sss** record, first place and 5 QAUDT. The user must review final results, explicitly acknowledge closing this QA pool, and sign publication. Deposit is passed; actual token winner publication remains pending. The agent signed/broadcast nothing and changed no product/deployment/contract code in this verification turn. Evidence: `work/audit/reward-section6-qaudt-2026-12-10`.

Read-only final browser acceptance passed at 1440px/375px: a canonical public deposit receipt was restored in an isolated test context, confirmed/archived using the actual page button, then the QAUDT winner-results link and real default **sss / first place / 5 QAUDT / Mainnet 0** were exercised. The final review shows 172 tCKB added storage and 0.001 tCKB fee; signing stays disabled until explicit closing acknowledgement. There were no page errors or document overflow; signing and raw broadcast counters remained zero. This browser test did not change the user browser's local receipt state.


## Section 6 — QAUDT winner publication and three-step acceptance passed (2026-12-11)

The user-signed result `0xfe869b758f329c6350cd40d529a61c33f6fdc836f781f5a20fc7215080bfb6d1` was verified committed at block 23,343,099 with 38 canonical confirmations. Exact signed bytes, canonical input parents, full frozen Account 1 recipient lock, accepted winner identity and every current live output match the reviewed publication. Quest 1 first place belongs to **sss** (Account 1, user `2b4edd…01c18`), with 5 QAUDT reserved and unclaimed; the escrow still contains 10 QAUDT, leaving 5 QAUDT unused. The separate workflow pool is concluded at revision 2, with 727 tCKB protected state storage and unchanged 218-tCKB token storage. Added result storage is 172 tCKB; fee 0.001 tCKB. New funding and another conclusion are disabled. No Mainnet transfer was constructed; no original campaign/Protocol/profile/earned-completion-claim cell was spent.

All three user-signed steps link to the exact preceding state and total 0.003 tCKB network fees. This completes the native/QAUDT winner-publication branches currently scoped for Section 6. Actual QAUDT winner claiming is a separate Section 7 action; unused rewards remain available only under the existing owner-only reclaim rules. Points/general assets and final designed composition are not marked accepted. The agent signed and broadcast nothing. Evidence: `work/audit/reward-section6-qaudt-2026-12-10/token-results-confirmation.json` and `acceptance-sequence.json`.


## Section 7 — fixed-recipient QAUDT winner claim implemented and prepared (2026-12-11)

`/revamp/rewards/qa/[campaignTypeId]/token-claims` now reviews and explicitly signs the existing workflow-v1 contract's QAUDT claim transition. The shared QAUDT validator adds a bounded `claim` operation while preserving all existing fund/no-winner-conclude/reclaim receipts and raw-body validation. Claims use the full recipient script frozen in published awards, without consulting mutable profile records or requiring current reviewer/admin/Organizer rights. Only newly claimed funded QAUDT awards for that exact wallet are included, with at most sixteen awards per transaction. Matching records are marked claimed and their exact per-quest balances reduced. Other winners' liabilities, owner, permissions, assets, external Mainnet declarations, unused funds and all continuing state/escrow capacity remain protected. Original earned completion claim pools are a separate accounting path.

The only inputs are the current workflow state, exact QAUDT escrow and one plain recipient fee/storage cell. A new token payout goes to the fixed recipient; the recipient pays its 144-tCKB minimum storage plus 0.001 tCKB fee. The token escrow retains its entire capacity even if its amount reaches zero. Full 128-bit token amounts are preserved. Delisted but already-funded QAUDT claims remain valid under the pinned executable; new deposits still require current acceptance. Wrong wallets, already claimed awards, unpublished results, altered payout/amount/flags/budgets/storage/dependencies and stale inputs are rejected before signing/raw send. Existing durable receipt, one-attempt broadcast, uncertain-ACK recovery and six-canonical-confirmation archive behavior are reused. Pending result publication receipts must first be confirmed/archived on the result page. No QA or shared contract was upgraded.

The claim-only page exposes **Review QAUDT winner claim** and the frozen recipient/quest/place/amount/storage/fee preview; deposit and owner-refund controls stay on their existing token-actions page. A saved earlier non-claim action links to its original recovery page and is never submitted as a claim. Confirmed claims refresh eligibility; zero-claim/wrong wallets have no claim button. The concluded QAUDT result page links to this token-specific claim route. All routes inherit the exact independent QA Testnet profile/Protocol gate and return 404 on ordinary shared/mainnet builds.

Read-only real-chain preview `0x5549c43727efaaefbd43a06fbd5f537686812eaddacb2f5431e3c42ab5763cd5` claims **5 QAUDT** to **Account 1**, address ending `2rlz`, from the published **sss / Quest 1 / first place** award. It will mark that award claimed, advance revision 2 to 3, leave the 5 unused QAUDT in escrow, and preserve 727-tCKB state plus 218-tCKB escrow capacity. A new 144-tCKB payout cell and 0.001-tCKB fee are supplied by Account 1; wallet preparation preserves the exact reviewed bytes. No original campaign, Protocol, profile or earned-completion-claim cell is an input. This transaction remains unsigned; actual transfer and duplicate-claim acceptance await the user.

Validation: 213 tests across 12 relevant suites passed, including non-owner/non-editor frozen winners, absent/current-profile independence, other-winner liabilities, full u128 balances, zero-token escrow capacity, sixteen-award batching, malformed body rejection, stale-state checks and lost-ACK duplicate-send refusal. TypeScript retains only the six existing profile-data/cache-refresh errors. Local isolated QA production build passed; generated Rust schema checksum is unchanged. Read-only browser checks passed at 1440px/375px: canonical public result receipt recovery → check/archive → claim link → exact 5-QAUDT/144-tCKB/0.001-tCKB preview; Account 2 shows zero claimable tokens and no claim/sign button. No page errors or document overflow occurred. The isolated browser test did not modify the user's browser receipt state. Agent signatures and broadcasts remain zero; no hosted deployment changed. Evidence: `work/audit/reward-section7-qaudt-2026-12-11`. Original completion Points/QAUDT claims, mixed/general assets and final Figma/personal-rewards integration are not marked complete.


## Section 7 — QAUDT winner claim confirmed; duplicate claim denied (2026-12-11)

The user's claim `0x5549c43727efaaefbd43a06fbd5f537686812eaddacb2f5431e3c42ab5763cd5` was verified committed at block 23,347,368 with 23 canonical confirmations. Exact signed body, canonical parents and every current live output match the reviewed transaction. Account 1's frozen recipient lock received exactly **5 QAUDT** in the new 144-tCKB payout cell. The Quest 1 first-place record is marked claimed, revision advances to 3, claimable amount is zero, and an actual fresh repeat preparation is rejected with `There are no CKBoost bonuses for this wallet to claim.` The reward state retains 727 tCKB, token escrow retains 218 tCKB and contains the remaining 5 unused QAUDT; unclaimed winner reserves are zero. Fee: 0.001 tCKB. No original completion claim, campaign, Protocol or profile cell was consumed, and no contract or hosted configuration changed.

This completes the currently scoped native/QAUDT winner-claim branches of Section 7; original completion Points/QAUDT claims, mixed/general assets and final designed personal-rewards integration remain separate. The agent signed/broadcast nothing. Evidence: `work/audit/reward-section7-qaudt-2026-12-11/token-claim-confirmation.json` and the canonical signed receipt.

The remaining-case closeout is an explicit owner return of the **5 unused QAUDT**, prepared as unsigned transaction `0x5fcdb8551ffd5110c6272d192c52bc33cc6503c4319f63c4b8f47893f54adb9c`. It preserves the already-claimed winner record, state capacity and entire zero-token escrow capacity, sets the remaining reward balance to zero, and returns exactly 5 QAUDT to Account 1. A new 144-tCKB payout cell and 0.001-tCKB fee are paid by Account 1. Actual wallet preparation preserved the reviewed bytes unchanged; the user has not yet signed this return. Its existing token-actions page first confirms/archives the claim receipt, then offers **Review unused QAUDT return**.

The read-only browser follow-through passed at 1440px/375px: restore/check/archive the canonical public claim receipt, show zero claimable QAUDT with no repeat signing control, show the published winner as **Claimed**, then navigate to and review the exact 5-QAUDT owner return. Both final previews have no page errors or horizontal document overflow; all test signing/broadcast counters remain zero. The user browser local receipt state was not modified by this isolated test. No product code changed or additional tests/builds were required in this verification turn.


## Section 6/7 QAUDT case — unused return confirmed; complete five-step loop passed (2026-12-11)

The user's unused return `0x5fcdb8551ffd5110c6272d192c52bc33cc6503c4319f63c4b8f47893f54adb9c` was verified committed at block 23,347,575 with 40 canonical confirmations. Exact signed body, canonical input parents and all final current live outputs match the reviewed return. Exactly **5 unused QAUDT** was paid to the original Account 1 owner, whose current exact-script QAUDT wallet total is 600 whole units. The winner's previously claimed first-place/5-QAUDT record is retained. Revision is 4 and the pool remains concluded; total, reserved, unused and claimable reward amounts are all zero. Protected state storage stays 727 tCKB and the continuing zero-token escrow keeps its full 218 tCKB. The new owner payout cell occupies 144 tCKB and the fee is exactly 0.001 tCKB. Original campaign, Protocol, profiles and earned completion claim cells were not inputs.

Fresh repeat preparation rejects both owner return (`No unused funds remain.`) and winner claim (`There are no CKBoost bonuses for this wallet to claim.`). Current read capabilities offer no further deposit, conclusion, refund or winner-claim action. The complete exact-source sequence is confirmed: empty initialization → 10-QAUDT funding → first-place 5-QAUDT publication → 5-QAUDT winner claim → 5-QAUDT unused owner return. Its five user-signed transactions total 0.005 tCKB network fees. The agent signed/broadcast nothing and changed no product, contract, shared deployment or production configuration in this verification turn. No further signature is required for this particular QAUDT acceptance case.

Evidence: `work/audit/reward-section7-qaudt-2026-12-11/unused-return-confirmation.json`, canonical signed return receipt and `acceptance-sequence.json`; Section 6's progress links to this completed downstream outcome. This does not mark original completion Points/QAUDT claims, mixed/general assets or final Figma/personal-rewards integration accepted. Those remain the explicitly separate outstanding scopes in the seven-section tracker.


## Remaining acceptance audit (2026-12-11)

The user asked whether anything remains after the five-step QAUDT winner case. The answer is yes: that case is complete, while the seven-section tracker still separates the original completion reward claims, role/deadline and asset-combination live branches, and final designed business-page integration. The design catalog's 68 local states are UI/local-interaction evidence, not signed acceptance for every branch. QA tool pages remain independent.

Fresh uncached reads confirmed the exact original approval outputs are still live: Account 1 approval `bdd569…8046` outputs 1/2 contain 1 Point and 100 QAUDT for its lock; Account 2 approval `f2b9bb…fd23` outputs 1/2 contain 1 Point and 100 QAUDT for its lock. They match the original signed approval transaction bodies and claimant entries. No reward was claimed or transaction prepared/signed/broadcast by this audit. Evidence: `work/audit/reward-section7-qaudt-2026-12-11/remaining-original-claims-status.json`. The next recommended signed case is Account 2's existing original completion rewards, after checking the original claim path and QAUDT executable dependency adaptation. No new signature is required merely to review this status.


## Original task rewards — Points/QAUDT claim path adapted; Account 2 Points signature pending (2026-12-12)

The original `UserService.buildClaimPointsBatchTransaction` and `buildClaimablePoolBatchTransaction` are reused to remove this claimant's entries and pay the original tokens. A strict independent-QA branch in `addClaimablePoolAssetCellDep` recognizes the complete private QAUDT script and verifies its pinned code/current Protocol for withdrawal, including after delisting. No shared token-registry entry is added. Ordinary mainnet/shared runtime lookup and the existing Points path remain unchanged. No contract or hosted deployment is upgraded or published.

The QA-only `/revamp/rewards/qa/completion-claims` page reviews one original reward asset at a time. Its Account 2 acceptance controls are disabled for Account 1; the common guarded controller derives actual available allocations from original claimable-pool queries. Original pool lock/type/capacity and other claimants' entries are preserved exactly; only the connected claimant's entries are removed. Existing recipient token-cell capacity is retained, or the claimant pays the minimum new token storage. Full u128 amounts, exact same-asset pools, current QA Protocol, unique inputs/dependencies, original service output equivalence, recipient lock, exact 0.001-tCKB fee and wallet change are checked. Only original reward pools, an optional same-wallet same-token cell, and one plain claimant fee input can be spent. UserData, campaigns, winner-workflow states and unrelated assets cannot be inputs. Claiming does not award/mint the task again.

The action uses the existing durable signed-receipt transport with a namespace separate from winner claims. Its transport context identifier is the fixed QA Protocol (the legacy field is named `campaignTypeId`), because original claims may include several campaigns of one asset. A single active receipt per claimant blocks signing the other asset until confirmation/archive. Exact body, actor/Protocol and live input/code checks repeat at signing and raw submission. Code checks require exact bytes, type identity, size and canonical committed parents with six confirmations. No automatic fee retry or repeat raw submission is allowed by this QA flow; uncertain signatures remain recoverable. Confirmation uses exact canonical signed bytes and archives only the matching receipt.

Read-only current-chain queries still find **1 Point + 100 QAUDT** for Account 2, from original approval `f2b9bb…fd23` outputs 1/2. Points preview `0xc0f313309f1ca68b4c2576e5c07cdd4799b5ec841607ca743380eb14c231ee50` transfers 1 Point into its existing recipient Points cell, from 1 to 2 units in that selected cell, with **zero new storage** and **0.001 tCKB fee**. This selected-cell amount is not asserted as the wallet's aggregate balance. The full original pool and wallet token-cell capacities remain unchanged; recipient address ends **gp89**. Actual Account 2 EVM wallet preparation preserved the raw bytes unchanged.

QAUDT preflight `0x314374eb630ab9c262388b7539590e64c2eee47634842a6055a875cd4e3914e8` independently passed the original generic service builder and wallet preparation. It pays 100 QAUDT to Account 2 with a new 144-tCKB recipient cell and 0.001-tCKB fee. **It is only a preflight**: both initial previews select the current fee input, so QAUDT must be freshly rebuilt after the Points transaction confirms, rather than signed against a spent input. Current user action is only the Points review/signature. The initial transient RPC connect timeout was retried read only; no signing/broadcast occurred.

Validation: 80 tests in 8 relevant suites passed, including original-builder reuse, other claimant preservation, full u128 merge, scope/network/asset/claimant/code failures, recipient/amount/storage/fee/dependency mutations, stale inputs at the wallet/raw boundary, durable lost-ACK recovery, six-block archive/idempotency, shared/mainnet registry regressions, original Points balance and fee-wrapper regressions. TypeScript retains only the six existing profile-data/cache-refresh errors; the generated Rust schema checksum is unchanged. Local isolated QA production build passed. Independent read-only browser checks passed at 1440px/375px: real 1-Point/100-QAUDT availability, exact gp89 recipient, zero-storage/0.001-tCKB Points preview, one reviewed asset signing control, no errors/overflow; Account 1's acceptance controls remain disabled. Agent signing/broadcast counters are zero. Evidence: `work/audit/original-completion-claims-2026-12-11` (case started December 11; preparation completed December 12). Actual Points/QAUDT claims and their duplicate-claim/history acceptance await user signatures. The earlier winner/refund case stays complete and unchanged.


## Original task rewards — Account 2 Point claimed; fresh 100-QAUDT claim prepared (2026-12-12)

The user-signed original Points claim `0xc0f313309f1ca68b4c2576e5c07cdd4799b5ec841607ca743380eb14c231ee50` was verified committed at block 23,354,550 with 15 canonical confirmations. Exact signed body, canonical input parents and all current live outputs match the reviewed original service transaction. Exactly 1 Point moved into Account 2's existing recipient cell, from 1 to 2 units in that selected cell; this is not a claim about aggregate wallet balance. The original Points pool removes only this claimant's entries and keeps its entire capacity; the recipient token cell keeps its capacity. Added storage is zero and the fee is 0.001 tCKB. UserData, campaigns, Protocol and winner-workflow states are not inputs.

Fresh original-pool query now reports **0 claimable Points** and still **100 claimable QAUDT** for Account 2. A repeated Points preparation is rejected before signing with `No original rewards or plain fee input are available for this asset.` This confirms the original completion Points claim branch and repeat denial. The agent signed/broadcast nothing and changed no product/deployment/contract code in this verification step.

The old independent QAUDT preflight was replaced by fresh unsigned preview `0xe053f245721d15f7e5937b526eae93015637237bef05c376eaf116e877125c64`, rebuilt after the Points confirmation using its current unspent plain change. The original generic service builder and EVM wallet preparation match exactly: **100 QAUDT**, Account 2 recipient ending **gp89**, new 144-tCKB recipient cell and exact 0.001-tCKB fee. The original QAUDT pool's full storage remains protected; only its own claimant entries and token amount change. Actual QAUDT transfer remains unsigned/pending. User action on the same completion-claims page is **Check task claim confirmation**, then **Review QAUDT claim**, then **Confirm & sign QAUDT claim**. Evidence: `work/audit/original-completion-claims-2026-12-11/points-claim-confirmation.json`, canonical signed receipt and fresh QAUDT preview files.

Read-only browser follow-through passed at 1440px/375px: the canonical Points receipt confirms and archives, claimable Points become zero with no repeat action, and the separate 100-QAUDT review shows the gp89 recipient, 144-tCKB new storage, 0.001-tCKB fee and enabled asset-specific signature control. Both widths have no page errors or horizontal document overflow; test signatures and broadcasts remain zero. Evidence: `points-confirmed-qaudt-review-browser.json` and desktop/mobile screenshots in the same audit folder.


## Original task rewards — Account 2 QAUDT confirmed; two-asset claim acceptance passed (2026-12-12)

The user-signed original QAUDT claim `0xe053f245721d15f7e5937b526eae93015637237bef05c376eaf116e877125c64` was verified committed at block 23,362,425 with 159 canonical confirmations. The exact reviewed transaction body, canonical input parents and every current live output match. Exactly **100 QAUDT** reached Account 2's frozen recipient ending **gp89**, and a bounded exact-script current live-cell scan reports **100 QAUDT total** in that wallet. The new recipient cell occupies 144 tCKB and the fee is 0.001 tCKB. Original pool capacity and all other claimant entries remain preserved; UserData, campaign, Protocol and winner-workflow states were not consumed.

Current original claim queries show **0 Points and 0 QAUDT** available for Account 2. Actual fresh preparations for both assets reject before signing. Together with the earlier confirmed 1-Point claim, the two-asset original task-reward claim case passes, with total network fees of 0.002 tCKB and 144 tCKB added recipient storage. This does not cover Account 1's separate original rewards or the other pending role/deadline/asset and final Figma/business-page integration branches.

The independent read-only browser check passed at 1440px and 375px: restore the canonical QAUDT receipt, check/archive its confirmation, show both available amounts as zero, expose no repeat review/signature controls, reload and retain the completed state. No page errors or horizontal overflow occurred; wallet signing/raw submission counters are zero. The actual user's browser receipt was not modified by this isolated test; **Check task claim confirmation** is the remaining read-only page refresh/archive action and needs no signature. No product code, contract or production configuration changed in this verification step, and no rebuild or expanded regression run was necessary. Evidence: `work/audit/original-completion-claims-2026-12-11/qaudt-claim-confirmation.json`, canonical signed receipt, `completed-original-claims-browser.json`, screenshots and `acceptance-sequence.json`.


## Section 3 — independent expired-case creation prepared (2026-12-13)

The user authorized starting the remaining reviewer/expired-deadline acceptance. A bounded uncached survey found five exact-QA campaigns, including the historical expired campaign `13ae74…01fea`. Its unsigned Account 1 Edit-invitation preview passed, but the activity is bound to an already accepted native refund case. That preview is explicitly superseded and must not be signed; neither it nor any other transaction was signed/broadcast. Historical refund/winner cases stay intact.

A separate editable draft is now available at `/revamp/campaigns/new?acceptance=section3`, gated by the same exact isolated QA feature and fresh creation authority as the other acceptance drafts. It creates **CKBoost QA Rewards - Section 3 Deadline**, with a schedule intentionally already expired, one quest, zero funded token rewards and a pending **Edit** invitation for Account 2. Initial acceptance cannot be forged by creation; Account 2 must accept its invitation before writing. The draft and recovered publishing receipt use their own section namespace, while ordinary/shared creation ignores this query. No new contract or hosted configuration is required.

The actual original `publishCreation` → `CampaignAdminService.updateCampaign` → SSRI/EVM path passed a read-only preflight. Synthetic Nostr locators were not published and the resulting preflight transaction is not for signing. Only Account 1 plain inputs, one new campaign and its own plain change are used. Example storage is 1,164 tCKB and example fee is 0.000369 tCKB; actual size/fee depend on verified relay locators. The actual browser draft has not been launched.

130 tests across eight relevant suites pass, including two time zones, already-expired scheduling, pending invitation, no reward funding, ordinary/shared query isolation, prior-section receipt isolation, and accepted Edit versus View/pending/legacy authority. Stored status-5 reopening and related receipt/fee guards remain covered. TypeScript reports only the six existing profile-data/cache-refresh errors. The isolated QA build passed; generated config changes were restored and the Rust schema checksum is unchanged. Independent 1440px/375px browser checks show the correct expired draft, pending Edit invitation and enabled Launch campaign control, with no errors, overflow, signature requests or broadcasts. The local preview was restored under its detached supervisor.

Next user action: Account 1 (2rlz), open the Section 3 creation entry and click **Launch campaign**, then sign. Creation confirmation, current pending-invitation denial, Account 2 acceptance and actual expired-campaign extension remain pending. Existing signed View-denial evidence is reused. No current stored-status-5 campaign was found; its live denial branch is not claimed as accepted. Evidence: `work/audit/reward-section3-editor-2026-12-12` (survey started December 12; preparation completed December 13).


## Section 3 — expired activity created, platform approval prepared (2026-12-14)

Account 1 creation `0xe5dadaa95f9815362d57c8dab88dd71fe52edb1959fee839c3efcd5ba981b89a` is confirmed at block 23379596 with 49 canonical confirmations at verification. The live campaign `0x60179e17a32f4647900e38c67265e35b7466b9754bad0bf3f37e81e6a0b22755` retains its original expired deadline (2026-12-14 09:43 UTC+08:00), no submissions, no funding cells and one pending Edit invitation for Account 2. Current Account 2 authority cannot extend it. Storage is 1279 tCKB and the creation fee is 0.000392 tCKB.

The next signature is platform approval from Account 1 on `/revamp/admin/campaigns/0x60179e17a32f4647900e38c67265e35b7466b9754bad0bf3f37e81e6a0b22755`. Approval before the deadline extension allows the closed-to-open submission state to be verified on the same approved campaign. The existing Protocol service and SSRI preflight update only this campaign’s approval entry and the Protocol timestamp. It shows 32 tCKB additional storage and an estimated 0.0003604 tCKB fee. The isolated browser shows the enabled Approve campaign button. The signed approval and subsequent reviewer acceptance remain pending. Evidence is in `work/audit/reward-section3-editor-2026-12-12`.


## Section 3 — platform approval confirmed and Edit acceptance ready (2026-12-14)

Account 1 approval `0xa2afa1c4115a6fd68ce8a6eeed674dc8ada722a60565b07f81e933e1646de6f7` was verified at block 23379765 with 37 canonical confirmations. The Protocol gained only this campaign’s approval and a new timestamp. The campaign cell remains the same. The transaction added 32 tCKB of Protocol storage and paid a 0.0003604 tCKB fee. The approved campaign is still expired. The live authorization read and independent public campaign page both show submissions closed.

Account 2 still has a pending Edit invitation and its deadline review is denied. The unsigned acceptance preview `0x86287ba0bc28ee6fbf088cc09f61a397e975f698240fa3efab3c8b02de8b059b` passed wallet preparation. It changes only the invitation’s acceptance flag with no new storage and a 0.001 tCKB fee. The read-only browser exercised **Review acceptance** and confirmed the **Confirm & sign** control on the canonical `/revamp/campaign/0x60179e17a32f4647900e38c67265e35b7466b9754bad0bf3f37e81e6a0b22755/reviewers` page. The next signature is Account 2’s acceptance. Evidence is in `work/audit/reward-section3-editor-2026-12-12`.


## Section 3 — Account 2 Edit accepted, expired campaign extension prepared (2026-12-14)

Account 2 accepted its Edit invitation in `0x86287ba0bc28ee6fbf088cc09f61a397e975f698240fa3efab3c8b02de8b059b`. The transaction is verified at block 23379922 with 29 canonical confirmations at verification. Only the acceptance flag changed. The campaign’s current storage was preserved and Account 2 paid the exact 0.001 tCKB fee. The current authority allows campaign editing and submission review, while reviewer management remains with the owner and platform admins. The approved campaign is still expired, with submissions closed.

Using the existing deadline UI service and QA executables, unsigned wallet preparation reached the signing boundary for the accepted Edit reviewer. The selected deadline for the test is 2026-12-21 12:00 (Asia/Shanghai), extended from 2026-12-14 09:43. Only the campaign’s deadline, the matching Quest 1 deadline and the update timestamp change. The preflight shows zero new storage and an estimated 0.0004056 tCKB fee. Date input uses the QA workspace’s `Asia/Shanghai` time zone. The transaction awaits Account 2’s signature and canonical verification. The read-only verifier requested zero signatures or raw submissions. Evidence is in `work/audit/reward-section3-editor-2026-12-12`.

The independent desktop and mobile browser verified the accepted Edit role, the approved but closed submissions baseline, the December 21 deadline, the linked Quest 1 and the enabled signing control. The browser did not request a signature or submit a transaction.


## Section 3 — owner reopened the activity, reviewer signature prepared separately (2026-12-14)

The user-signed transaction `0xfc100b0e65e8b64e8018e8fb0bbb2470c0ea35ea632aa40a8bb283738506bc6a` is canonical at block 23380046 with 141 confirmations at verification. It consumed the accepted reviewer-state campaign and a plain CKB input controlled by **Account 1 (2rlz)**. The fee and change are attributable to Account 1 as owner and admin. It therefore proves the owner/admin expired-campaign reopening branch. The prior plan expected Account 2, whose signed deadline action remains pending. The verified deadline-only update moves the campaign and linked Quest 1 from December 14 09:43 to December 21 12:00, Asia/Shanghai. Storage stayed 1,279 tCKB and the fee was 0.0004056 tCKB.

The browser now shows **Quest submissions are open**. Account 2 could open Quest 1 and enter a valid response until **Submit quest** was enabled. Verification stopped before submission. The same activity remains the fixture for the accepted Edit reviewer check. Fresh unsigned preview `0x5581ee627520629b1413ce3f5a3056eb7bd04d73966553d3391886152c89203e` uses Account 2 and moves the December 21 deadline from 12:00 to 13:00 together with Quest 1. The previous reopening is already confirmed. The extra hour is a separate test of reviewer authority on the now-active campaign, with zero new storage and an estimated 0.0004056 tCKB fee. Evidence is in `work/audit/reward-section3-editor-2026-12-12`.


## Section 3 — Account 2 Edit deadline update confirmed (2026-12-14)

The signed transaction `0x713cfb401f40c41de7428a515a33a3dc21aafe42d691a37ca38666d04e703496` was verified in canonical block 23380350 with 102 confirmations. The plain fee input and change belong to Account 2. Its accepted Edit permission was active, and it had neither the owner nor the platform admin role. The canonical change preserves the campaign lock, storage, reviewer policy, rewards and counters. The linked Quest 1 deadline followed the campaign. No new storage was needed and the fee was 0.0004056 tCKB.

The on-chain deadline is **December 31, 2026 at 13:00 Asia/Shanghai**. It differs from the prepared December 21 target by ten days. This still verifies the Edit reviewer’s authority to extend a deadline on an active campaign, and submissions remain open. The preceding Account 1 transaction independently verified that an approved, expired campaign could reopen. The stored concluded-status guard remains covered by unit/UI tests. Evidence is in `work/audit/reward-section3-editor-2026-12-12`.
