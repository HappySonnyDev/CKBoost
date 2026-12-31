# Codec interoperability fixtures

These deterministic synthetic bytes are copied from
`dapp/lib/revamp/__tests__/fixtures/reward-settlement-v1.json`.
They are not deployed state, chain evidence, or real payout transactions.

`empty.hex` is the 88-byte revision-zero ledger. `populated.hex` contains three
records (native CKB with a dust storage subsidy, newly minted Points, and a UDT
amount above JavaScript's safe integer range). `period-keys.txt` fixes the
domain-separated key derived from protocol, Registry and the stable period id;
configuration/evidence hashes deliberately do not enter that key.

The Rust tests decode these exact frontend bytes and validate their semantics,
then mutate individual fields to exercise the append and canonical-data rules.
