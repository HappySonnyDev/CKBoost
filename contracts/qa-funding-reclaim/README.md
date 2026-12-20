# Independent Testnet funding refund candidate

This workspace builds one isolated QA FundingLock candidate. It has no signer, broadcaster, deployment command or release integration. It reuses the existing admin-tipping policy and retains its two dispatch paths for the original campaign and tipping methods.

## Scope of the new method

The original campaign funding cells lack a depositor field. The R115 reconciliation at Testnet height 23438337 established one funding wallet for the following completed QA campaigns. The wallet also owns the campaigns. All accepted claims were paid and no open submissions were found in that audit.

| Campaign | Original cells returned | Absolute timestamp in seconds |
| --- | --- | --- |
| Section 4 | 154 tCKB of storage, no token | 1797417180 |
| Section 1 | Two separate cells of 154 tCKB and 100 QAUDT each | 1797385920 |

The fixed outpoints, full script hashes and state data hashes in [src/reclaim.rs](src/reclaim.rs) bind these findings. The script does not infer a depositor from a campaign owner or establish the absence of pending submissions by querying an indexer. A fresh QA review must confirm the audit assumptions before using this candidate. Replacing the protocol, campaign or closed pool invalidates that refund. Spending any required funding cell prevents replay. The existing policy still governs all other methods.

## Transaction shape

- Version zero with no header dependencies. Input zero must have the raw UTF-8 witness `CKBoostQA.reclaim_unused.v1`.
- Include each audited funding input once, in order, using the absolute timestamp flag with the exact ending time. The second funding input, where present, has an empty witness.
- Reproduce each funding input's capacity, type and data in the corresponding output. Change its lock to the one audited OmniLock. No reward, campaign or pool cells are spent.
- Append one plain CKB input from that wallet with zero since and one plain change output to that wallet. The difference must be 100000 shannons and the change must be at least 63 tCKB.
- Include exactly one witness per input. The wallet's WitnessArgs has only an 85-byte lock. The independent OmniLock group must validate the signature.
- Dependencies in order are the same QA FundingLock TypeID with its original lock, the frozen protocol, the campaign, the closed pool, the pinned xUDT binary for Section 1 only, the secp dep group and OmniLock. Only the secp group uses the dep-group flag.

## Reproduce the checks

The build uses the pinned Cargo lockfile, a cached Rust toolchain with the riscv64imac-unknown-none-elf target, a RISC-V C compiler and the adjacent ckb_deterministic checkout. The QA development machine uses Rust 1.89.0. The optional local compiler wrapper and environment settings are in env.sh. The build stages policy and schema inputs inside the ignored target directory because upstream build scripts regenerate Rust source. It checks generated types against the original sources without writing to those sources.

Run from this directory. The explicit Node fixture step needs the dapp dependencies and reads only fixed Testnet RPC data. It strips wallet witnesses and saves the resolved cells and recipe witnesses under target. For a historical replay after cells have been consumed, use `node tests/fixtures.mjs --historical` instead. Historical replay supplies no evidence of current liveness.

```sh
./build.sh
node tests/fixtures.mjs
./test.sh
```

With the sibling netlify-tools esbuild package available, `./test.sh --ui` also compares both serialized unsigned transactions against the dapp's originalRefundBody. This comparison uses the same original QA code slot and synthetic fee outpoint as the VM harness. The test scripts work offline once fixtures are present.

The tests run RISC-V scripts in CKB-VM. They compare deployed and candidate FundingLock behavior on two actual campaign approvals and a tipping transaction, including their protocol, domain and xUDT script groups. Both refund bodies must pass the candidate funding group. Section 1 must also pass xUDT. The deployed funding code must reject both refunds. The real OmniLock rejects both unsigned transactions. Mutation tests cover time, inputs, outputs, witnesses, ownership, fees, dependency identity and state changes.

The harness substitutes the ELF in a local TypeID slot and uses an unsigned fee input. It exercises script validation only. An actual deployment, live-cell and consensus-time checks, wallet signature and chain confirmation remain separate steps.
