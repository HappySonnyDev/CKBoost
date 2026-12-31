# Reward workflow V2 on the independent Testnet

Run these commands from `contracts/reward-workflow-v2`. This crate has its own Cargo workspace. The script builds a local ELF, checks its size and CKB data hash, and optionally runs the offline tests. It does not update the dapp, sign with a connected wallet, send a transaction or deploy code.

## Rebuild

The reviewed build uses Rust and Cargo 1.89.0 with the `riscv64imac-unknown-none-elf` target, the cached dependencies in `Cargo.lock`, Python 3 and the workspace's Zig 0.14.1 RISC-V C compiler wrapper. Supply a compatible local wrapper if the default path `../../../rust-tools/bin/riscv-clang` is unavailable.

```sh
./scripts/build-qa.sh
```

Compiler paths and output directories can also be supplied explicitly. Relative paths resolve from the calling directory.

```sh
CC_riscv64imac_unknown_none_elf=../../../rust-tools/bin/riscv-clang \
CARGO_TARGET_DIR=target/qa-repeat \
./scripts/build-qa.sh
```

The script uses the existing release profile, overrides the size optimization level to `z`, and passes `+zba,+zbb,+zbc,+zbs,-a` to rustc. The profile already enables LTO, strips symbols, aborts on panic and retains overflow checks. A linker script in the target directory discards the unused `.eh_frame` and `.eh_frame_hdr` sections. The contract source under `src/` was unchanged for this build.

| Output | Verified value |
| --- | --- |
| Default path | `target/qa/riscv64imac-unknown-none-elf/release/ckboost-reward-workflow-v2` |
| ELF size | 65,112 bytes |
| CKB data hash | `0x06909bd2028651548302660d2021b31aff206a37b48316f44fc4187dbdcc6cd3` |
| SHA-256 | `ef5a0078f0feb5708d668e2c30797d9a93e416e85051ada5ff33729d29cbbfc3` |
| QA protocol type hash | `0x4eacaf9b1a120d2bfd99f26fcedfdcfe6ef116484e9b478b0a104a872316e034` |

Two separate build directories produced byte-identical output. A size or CKB data hash mismatch stops the script. Check build inputs before using a different binary.

## Run the offline checks

```sh
cargo test --locked --offline
./scripts/build-qa.sh --test
```

The first command runs 17 policy tests without VM fixtures. The second runs those 17 tests and all 19 CKB-VM groups against the freshly verified binary. It sets `CKBOOST_REWARD_WORKFLOW_BIN` to that binary. Use absolute paths for fixture overrides.

| Variable | Local default or prerequisite |
| --- | --- |
| `CKBOOST_REWARD_WORKFLOW_NODE` | `node`, tested with 22.19.0 and the dapp's installed `@ckb-ccc/core` and `ethers` |
| `CKBOOST_REWARD_WORKFLOW_ASSETS` | `../../../audit/reward-workflow-2026-12-05` containing `omnilock.elf`, `omni-dep-0.elf` and `omni-dep-1.elf` |
| `CKBOOST_REWARD_WORKFLOW_POINTS` | `../../../testnet-release/permissions-v2/dependency-public/points-type.elf` |
| `CKBOOST_REWARD_WORKFLOW_XUDT` | `../../../audit/xudt-foundation-2026-12-05/xudt-official.elf` |

The existing `vm-tests` invocation with the workflow, OmniLock and Points fixtures runs 18 groups and skips the one that requires the official xUDT ELF. The full script passes `--include-ignored` so missing or mismatched xUDT bytes fail that check. The standard workspace and policy test commands need no extra fixture files.

## What changed in V2

* `src/scope.rs` decodes the campaign staff vector with the shared reviewer library. A V2 registry with no rows represents revoked access. An unconverted legacy staff vector keeps the old pool permissions.
* `src/onchain.rs` supplies the current campaign assignments to `src/policy.rs`. For converted campaigns, the policy uses accepted Edit assignments and prevents a stale grant in the pool from restoring access. Owner and administrator permissions remain separate. The pool encoding is unchanged.
* `tests/vm_workflow.rs` uses the pinned Points code Type ID and allows the synthetic OmniLock witness to follow the pool input. `tests/fixtures/campaign.rs` builds four additional VM cases with linked pool outputs, synthetic records and offline signatures.

| VM case | Verified outcome |
| --- | --- |
| Empty pool | A signed, accepted Edit reviewer can conclude without winners. Signed View, pending Edit and revoked assignments return permission error 4. An unsigned attempt also fails. |
| Points with organizer declaration | Seven Points can be claimed. Recording 300 CKB payable by the organizer adds no native payout to the pool. The declaration cannot be removed during the claim. |
| Two pooled assets | A single award pays 3 tCKB and seven Points together. Leaving the native portion unpaid while marking the award claimed fails. |
| Three pooled assets | The same lifecycle includes five QAUDT with the official xUDT binary and allowlisted script. Token storage remains in the escrow outputs. |

The VM checks use synthetic protocol, campaign, user and balance data. They exercise deposit, publication and claim transitions without network access. The dapp must independently check deadlines and pending submissions, and an actual wallet session is still needed to verify the business page end to end.
