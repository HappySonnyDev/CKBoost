# Actual reserved seed: public VM evidence contract

The machine-readable format is [vm-verification.schema.json](vm-verification.schema.json),
schema `ckboost-reward-settlement-vm-verification/v1`. **This file defines the
format only. No real reservation or actual-seed PASS is claimed or supplied.**
The existing `synthetic-vm-release.json` is expressly ineligible for deployment.

Required fields are `purpose:"actual-reserved-seed"`, `synthetic:false`,
`expectedStateTypeId`, `seed:{serializedInput,stateOutputIndex:0}`,
`binary:{dataHash,sha256,bytes}`, `buildSourceFingerprintSha256`,
`inputs:[{path,sha256}]`, `validation:{nativeGroups,actualVmGroups,codecTests}`,
`command` and `exitCode:0`. Hashes are lowercase complete hex; SHA256 omits `0x`.
All values are public metadata. Do not include private keys, wallet credentials,
dotenv contents, bearer tokens or opaque proxy environment values.

## Reserved-seed test invocation

After a real, independently verified plain Admin input is reserved, serialize
its 44-byte Molecule `CellInput` with `since=0`. Output index is fixed at zero.
Compute `hashCkb(serializedInput || uint64LE(0))` and build with that exact
`CKBOOST_REWARD_LEDGER_EXPECTED_TYPE_ID`. Use a separate output directory or
archive and rehash the ELF; do not relabel the old synthetic binary.

```sh
# Public metadata only, supplied by the reviewed reservation.
export CKBOOST_REWARD_LEDGER_SEED_INPUT=0x<exact-44-byte-public-input>
export CKBOOST_REWARD_LEDGER_EXPECTED_TYPE_ID=0x<its-TypeID-for-output-zero>

# Build using the pinned Rust/compiler/flags in README.md.
# Set CKBOOST_REWARD_LEDGER_BIN to that exact newly built ELF, plus the same
# pinned public Points and official ACP assets used by the original matrix.
RUSTFLAGS='-C debug-assertions=no' cargo test --locked --offline \
  --manifest-path contracts/reward-settlement-ledger/Cargo.toml \
  --features vm-tests --test policy --test vm_settlement -- --nocapture
```

`vm_settlement.rs` accepts `CKBOOST_REWARD_LEDGER_SEED_INPUT`; omitting it retains
the original `77…77:0` synthetic fixture. Every VM scenario independently
derives the Ledger args' expected TypeID from the supplied input. A binary
compiled for another seed fails the creation positive; no negative case or
assertion may be removed to make it pass. The matrix still uses explicitly
synthetic wallet balances/keys/Registry fixtures; an actual seed parameter
checks the **creation identity and compiled pin**, not live wallet ownership or
a real signed transaction. No test reads a live Cell or sends a transaction.

## Evidence is a verifiable build/test result, not authority by JSON label

Before accepting evidence, the offline packer must independently:

1. Validate the real reservation and compare exact `serializedInput` and index;
   reject the default synthetic seed and recompute `expectedStateTypeId`.
2. Hash the exact ELF (`hashCkb`, SHA256, byte length) and all relative public
   source inputs; sort `{path,sha256}` by path and SHA256 their compact JSON
   array, matching the established build fingerprint definition. Reject paths
   outside the reviewed source tree, duplicate inputs or missing sources.
3. Rebuild with the reviewed compiler/flags and exact actual pin, then execute
   the unchanged native/VM/codec matrix against those exact bytes. Native must
   be at least 12 groups, VM at least 14 groups, Codec at least 15 tests, with
   successful commands/exit codes. Preserve full public command/output logs.
4. Match that result to the reviewed release/reservation before producing any
   capability binding. A caller-written `synthetic:false`, count or exit-code
   field alone never proves a test ran or grants deployment permission.

The evidence does not constitute deployment, signing, confirmation, runtime
activation or historical-ranking verification. Those remain separate steps.
