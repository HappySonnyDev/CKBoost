# QAUDT faucet lock

This independent Testnet lock spends a fixed batch of existing QAUDT. It has
no campaign, reward pool, administrator, relay or server signer dependency.
Every successful claim transfers exactly 25 tokens. A wallet can claim again
while stock lasts. Concurrent claims compete for the same live input. After
a conflict, refresh the balance and review the new transaction before signing.

## Cell layout

- Fund one 155 tCKB cell with 800 QAUDT, empty lock args and hash type
  `data2`. Encode all token amounts as exactly 16 little-endian bytes.
- Claim inputs are one to sixteen plain, empty cells under the recipient's
  wallet lock, then the faucet cell. The wallet input lock authenticates the
  recipient. The lock checks the exact QAUDT type hash and a positive multiple
  of 25 up to 800.
- The first output sends 25 QAUDT to the wallet. It can be followed by one
  empty, plain change output to that same wallet. The wallet supplies the
  recipient cell's storage and the network fee.
- The final output carries the full 155 tCKB and any remaining QAUDT under
  this lock. The last claim returns the 155 tCKB to Account 1 as an empty
  plain cell. There is no separate withdrawal path.

CKB validates a lock when its cell is spent. Depositing an unsupported asset,
wrong amount or wrong capacity can leave an unspendable cell. Keep the code
cell live through the last claim.

## Build and verification

The reference build uses Rust 1.89.0 and the `riscv64imac-unknown-none-elf`
target. Run these commands in this directory.

```sh
./build.sh
cargo test --locked --features vm-tests
```

The tests load the built ELF and the existing Testnet xUDT fixture in
CKB-VM. They use a stand-in wallet lock. The browser handles wallet signing
and signature checks separately.

| Pin | Value |
|---|---|
| ELF | `target/riscv64imac-unknown-none-elf/release/ckboost-qa-udt-faucet-lock` |
| Size | 4,312 bytes |
| CKB data hash | `0x952f18110f448c2ae4b8f81567c8d0b4a4a42c1953e8ceebecd526b72e3ea512` |
| QAUDT type hash | `0xb904a80d4e2dd2f27d9a22cf151e33657e1e628ad724821a3f6b12744fe2669e` |
| Account 1 refund lock hash | `0xf3da4d6310b03c2c62f3ce5d6b1573da3432549b7e2faa78d84e4a6e7b245192` |

The [Testnet deployment](https://pudge.explorer.nervos.org/transaction/0xa3982b09aaee3b27f9181bcedf2ca041ae9af0a71c31766b98de3f74efa71e02) uses output 0 as the code dependency. Its data2 lock with empty arguments has script hash `0x7c7fb3ebfc2a5164d72e303017ef12f727d02c66b6f4e9620dae1f771771ee9b`.
