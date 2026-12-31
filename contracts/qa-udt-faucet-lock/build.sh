#!/bin/sh
set -eu
cd "$(dirname "$0")"
export CARGO_TARGET_DIR="$PWD/target"
RUSTFLAGS="-C target-feature=+zba,+zbb,+zbc,+zbs,-a" \
  cargo build --locked --release --features onchain --target riscv64imac-unknown-none-elf
