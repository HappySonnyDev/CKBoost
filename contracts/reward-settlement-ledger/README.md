# Reward Settlement Ledger v1 — candidate

This standalone `no_std` crate implements **direct Admin-funded reward payment**
for at most ten ranked recipients. It does not change ProtocolData, UserData,
Admin Registry, shared Points, Campaign or FundingLock. It uses no generated
legacy Rust and runs no schema generators. No deployment, wallet signature or
runtime activation is implied by a successful build/test.

## Identity and authority

The identical Script is the ledger's TYPE and LOCK; its args are exactly
`expectedStateTypeId[32] | protocolFullTypeHash[32] | registryFullTypeHash[32]`.
An on-chain build **requires** `CKBOOST_REWARD_LEDGER_EXPECTED_TYPE_ID`.
There is no deployable default. Creation recomputes TypeID from the actual first
input plus actual state-output index. Only empty revision zero is accepted;
updates require one exact state input and output, revision +1, one appended
record, and all previous record bytes unchanged. Burning/forking the state,
changing its lock, resetting a period, or lowering its capacity is rejected.

Use an independently reserved, existing plain seed input for the final state
creation, and keep it unspent while code is prepared. Its TypeID must not depend
on this same ELF's transaction hash: using the future code change as seed can
create a circular byte/hash dependency. A reviewed runtime must pin the final
complete ledger Script, code identity, deployment and creation proof. Do not
replace this with a self-labelled JSON `live`/`confirmed` flag.

The exact protocol and type=lock Registry must each appear once as CellDeps;
their use as simultaneous inputs is intentionally rejected. Only the Admin
list from that existing protocol grants authority. All non-ledger inputs must
belong to one Admin's complete lock: empty-data native CKB, and, only for UDT
settlement, the selected exact token script with a 16-byte amount. A plain
Admin input and a strict net capacity spend across **all** same-lock outputs
are required, including typed-cell capacities (ACP deposit-only is insufficient).

## Binary format

Integers are unsigned little-endian. Header: ASCII `CKBRWDLG`, u32 version 1,
protocol hash 32, Registry hash 32, u64 revision, u32 record count (88 bytes).
Revision equals record count. Each record has a u32 body length followed by:

| Field | Encoding |
| --- | --- |
| Stable period id | u16 byte length + 1–80 ASCII letters/digits/`_`/`-` |
| Config/evidence/anchor hashes | three nonzero 32-byte hashes |
| Anchor height/time, period start/end | four u64; times are milliseconds |
| Asset kind | u8: 0 native CKB, 1 newly minted protocol Points, 2 accepted UDT |
| Full asset Script | u16 byte length + canonical Molecule Script; empty only for CKB |
| Total/awarded/remainder | three u128; total positive and total=awarded+remainder |
| Payouts | u8 count, then ordered unique ranks/full locks/output indices |
| Each payout | u8 rank, u16+full lock Script, u128 amount, u64 storage shannons, u32 output index |

Maximums: 128 records, 131,072 ledger bytes, ten recipients per period, 1,024
bytes per Script. `periodKey = hashCkb(UTF8("CKBOOST_REWARD_PERIOD_V1") ||
protocol32 || registry32 || u16LE(id.length) || ASCII(id))`. It intentionally
does **not** include mutable config/evidence. A period cannot be paid again by
editing its configuration. Once limits are reached, an explicitly reviewed
migration is required; deleting old records is not a migration.

The matching frontend encoder is
[`reward-settlement-codec.ts`](../../dapp/lib/revamp/reward-settlement-codec.ts).
Its generated cross-language goldens are copied into `tests/fixtures`.

## Payment and trust boundaries

The new record must refer to an actual `headerDeps` header whose hash, height
and timestamp match; its timestamp must be at or after the period end. The
header is a real chain anchor, **not** a proof of the historical leaderboard.
`configHash` and `evidenceHash` are Admin-signed attestations: this contract does
not parse Registry's opaque period JSON, reconstruct ranking/eligibility or
prove those attestations correct. Final frontend confirmation must expose this
boundary. Prevention is within this canonical ledger; it does not revoke an
Admin's separate wallet-transfer or shared Points mint authority.

All designated outputs must exactly match the frozen lock, asset, amount,
capacity and output index. Every other output is the same Admin's native/UDT
change. Native dust gets only the exact necessary occupied-capacity top-up;
Points/UDT outputs get their exact final 16-byte-data occupied capacity. No
fixed 61/144 CKB shortcut is used. The Admin supplies storage and fees separately
from the advertised reward. Unawarded remainder stays with the Admin; this
version does not pretend it reserved a funded prize pool.

Points require the current protocol's exact configured script and no old Points
inputs; the full-transaction mint must equal the awarded total. UDT requires an
exact accepted script, full-transaction conservation, and exact designated
payments/change. Existing FundingLock namespaces are not spent. The only state
consumed is this ledger. Empty-winner settlement is explicit: awarded zero,
no payouts, total retained as remainder, still one irreversible record.

This release implements direct payments, not claim pools or automatic payouts.
Changing the mode requires a separately reviewed contract version.

## Reproduce the synthetic VM candidate

Use Cargo/Rust 1.89.0, the checked-in lockfile and installed
`riscv64imac-unknown-none-elf` target. The cross C compiler must support this
freestanding target. Keep the RISC-V A extension disabled. The build-time pin
below is **only** the test fixture's fixed `77…77:0`, input since 0, output 0:

```sh
export CKBOOST_REWARD_LEDGER_EXPECTED_TYPE_ID=69dd35db9b4e2305839cef4db8b925b883c7d90fcf8e44f9a3aef098ea847e43
export CC_riscv64imac_unknown_none_elf=/path/to/reviewed/riscv-clang
RUSTFLAGS='-C target-feature=+zba,+zbb,+zbc,+zbs,-a' cargo build --locked --offline \
  --manifest-path contracts/reward-settlement-ledger/Cargo.toml \
  --features onchain --release --target riscv64imac-unknown-none-elf

export CKBOOST_REWARD_LEDGER_BIN=/absolute/path/to/that/synthetic/candidate
export CKBOOST_UNCHANGED_POINTS_ELF=/path/to/public-cache/points-type.elf
export CKBOOST_ACP_ASSET_DIR=/path/to/reviewed/official/acp-assets
RUSTFLAGS='-C debug-assertions=no' cargo test --locked --offline \
  --manifest-path contracts/reward-settlement-ledger/Cargo.toml \
  --features vm-tests --test policy --test vm_settlement -- --nocapture
```

The Points file must be the unchanged public 138,784-byte fcb4 executable with
CKB data hash `b61c56ff5d0b9d036f0db63d67ec9cf9d8cb62a20d9de1830659b92261bb150b`
and the test asserts its complete TypeID identity. The UDT test executes that
same real binary's conserved-transfer path under another complete, explicitly
accepted Script; it does not claim compatibility with every UDT program.
ACP assets and their official provenance are documented in
[`../auth-tests/README.md`](../auth-tests/README.md). Test keys/wallets, periods,
Registry and funding inputs are synthetic; no actual account is accessed.

Validation covers 12 native groups, 14 real-VM groups (including ten-recipient
mint, exact CKB/dust, accepted UDT transfer and real signed/unsigned ACP), plus
15 frontend codec tests. Final deployable bytes require a new real reserved
seed, explicit pin rebuild and the same test matrix with matching fixtures.
