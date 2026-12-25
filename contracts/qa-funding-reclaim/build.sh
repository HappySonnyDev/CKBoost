#!/bin/sh
set -eu
cd "$(dirname "$0")"
./prepare.sh
. ./env.sh
RUSTFLAGS="-C target-feature=+zba,+zbb,+zbc,+zbs,-a -C link-arg=-T$PWD/../admin-tipping/qa-community-discard-unwind.ld" \
  cargo build --offline --locked --release --features onchain --target riscv64imac-unknown-none-elf
cmp ../libs/ckboost-shared/src/generated/ckboost.rs target/inputs/CKBoost/contracts/libs/ckboost-shared/src/generated/ckboost.rs
cmp ../../../ckb_deterministic/ckb_deterministic/src/generated/deterministic.rs target/inputs/ckb_deterministic/ckb_deterministic/src/generated/deterministic.rs
