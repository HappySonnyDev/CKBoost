# Reward workflow v1 — independent Testnet QA

This standalone crate adds an escrow and result state to the exact QA Protocol
`4eacaf…e034`. It does not regenerate a shared Molecule schema, replace existing
campaign/user cells or activate itself in the shared online application.

The same immutable Data2 script is the state TYPE and LOCK. Arguments are the
standard first-input/output-index TypeID seed (32 bytes), exact QA Protocol hash
(32 bytes), and full existing campaign type-script hash (32 bytes). Creation is
checked by the TYPE invocation, requires a current QA Admin or granted Organizer
owner and starts empty at revision zero. Updates preserve this full identity,
require revision +1, and cannot destroy the state. The frontend must pin the
chosen full state identity for each campaign; a random second escrow is not the
configured campaign pool.

## Rights and state changes

The current unchanged Protocol and campaign are exact, unique CellDeps. Neither
may be consumed in the same workflow transaction to self-grant authority. Owner
identity comes from the campaign's verified controlling lock, rather than its
endorsement metadata. Organizer membership and admin status are current facts.

Owner/Admin may invite, remove or change reviewers. Invitations begin unaccepted;
only the invited wallet may accept. An Edit upgrade requires fresh acceptance.
Accepted View reviewers cannot fund, conclude, reclaim or manage permissions.
Accepted Edit reviewers may fund and conclude; reclaim and permission changes
remain Owner/Admin actions. Legacy campaign editing and submission-approval
rules are separate and need an explicitly pinned QA upgrade before these new
rights govern those original operations.

Each configured quest has exact integer balances for native Testnet CKB and up
to eight accepted token scripts, including QA Points. Token balances must be
pre-funded; this contract does not mint Points or tokens. Deposits require the
current accepted script; old funded assets remain claimable/reclaimable after
delisting. The full token script is checked, including hash type and arguments.

Conclusion freezes winners, ranks, recipient locks and allocations. A winner
must have an accepted submission for that quest and a matching current QA User
cell. Per-quest allocations cannot exceed funded balances. Conclusions without
winners are supported. Mainnet CKB is an external organizer payment declaration,
never a CKBoost escrow asset or token claim.

Claim changes only previously unclaimed awards for the claimant, in batches up
to 16, decreases the exact balances, and pays the fixed recipient. A second claim
or changed recipient/amount/rank fails. Reclaim decreases balances only to the
still-unclaimed reserved amounts and returns unused assets to the original
owner, including when an Admin assists. It cannot reclaim winner liabilities.

## Capacity and wallet authorization

State native capacity equals the preserved storage base (increased if metadata
grows) plus its remaining native escrow. State capacity cannot pay fees. Each
token has at most one escrow cell; its exact storage capacity is preserved even
when its token amount reaches zero. These storage reserves are separate from
reclaimable prizes; v1 has no state/storage destruction path.

Every operation has an empty-data plain actor input, and all non-escrow inputs
belong to that actor. Unrelated state/asset inputs and third-party outputs fail.
Actor capacity must net-decrease, except for native-profit claims/reclaims using
the exact reviewed QA OmniLock personal-sign identity with all optional modes
disabled. This prevents an anyone-can-pay deposit from substituting for a
signature. QA's existing accounts use that supported OmniLock form. The actual
wallet lock also executes; fee must be positive and at most 1 tCKB.

## Build and verification

`dapp/scripts/reward-workflow-release.mjs` performs a fresh Rust 1.89.0 RISC-V
build, native state tests, actual CKB VM tests and frontend codec tests before
writing the pinned public ELF and release manifest. It verifies the real QA
OmniLock and unchanged Points ELF. VM signatures use a fixed public synthetic
test key, with no live wallet or RPC access. All logs and the public unsigned
deployment preview live outside Git in `work/audit/reward-workflow-2026-12-05`.

The binary data format is implemented independently in `src/codec.rs` and
`dapp/lib/revamp/reward-workflow-codec.ts`, with a shared byte-for-byte fixture.
Limits: 64 KiB state, 16 quests, 16 reviewers, 64 winners, 9 total assets and
512-byte scripts. The matrix exercises the 64-winner conclusion in the real VM.

Deployment is a separate, explicit Account 1 wallet transaction at
`/revamp/rewards/qa/setup`. Preparation and page load never sign or submit. A
signed public receipt is saved before raw submission; ambiguous broadcasts
cannot be automatically retried or re-signed. Six canonical confirmations and
the exact live code output are required before initialization can proceed.

The code release is **not deployed** by building, testing or writing a manifest.
After code deployment, campaign initialization and any legacy QA authorization
upgrade remain separate reviewed transactions. Shared deployments remain intact.
