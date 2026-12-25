#!/bin/sh
# Rebuild the isolated QA candidate only. No publishing or RPC access.
set -eu

if [ "$#" -gt 1 ] || { [ "$#" -eq 1 ] && [ "$1" != "--test" ]; }; then
  echo "Usage: $0 [--test]" >&2
  exit 2
fi
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
work=$(CDPATH= cd -- "$root/../../.." && pwd)
: "${CARGO_TARGET_DIR:=$root/target/qa}"
: "${CC_riscv64imac_unknown_none_elf:=$work/rust-tools/bin/riscv-clang}"
# Keep caller-relative build and compiler paths valid after changing directory.
case "$CARGO_TARGET_DIR" in /*) ;; *) CARGO_TARGET_DIR="$PWD/$CARGO_TARGET_DIR" ;; esac
case "$CC_riscv64imac_unknown_none_elf" in
  /*) ;;
  */*) CC_riscv64imac_unknown_none_elf="$PWD/$CC_riscv64imac_unknown_none_elf" ;;
esac
export CC_riscv64imac_unknown_none_elf CARGO_TARGET_DIR
export CARGO_NET_OFFLINE=true
cd "$root"

case "$(rustc --version)" in
  'rustc 1.89.0 '*) ;;
  *) echo 'The QA build uses Rust 1.89.0.' >&2; exit 1 ;;
esac
if ! command -v "$CC_riscv64imac_unknown_none_elf" >/dev/null; then
  echo 'Set CC_riscv64imac_unknown_none_elf to the local RISC-V C compiler.' >&2
  exit 1
fi

target=riscv64imac-unknown-none-elf
mkdir -p "$CARGO_TARGET_DIR"
ld="$CARGO_TARGET_DIR/qa-discard-unwind.ld"
# The release profile aborts on panic. Keep loadable code and data unchanged.
printf '%s\n' 'SECTIONS { /DISCARD/ : { *(.eh_frame .eh_frame_hdr) } } INSERT BEFORE .text;' > "$ld"
(
  export CARGO_PROFILE_RELEASE_OPT_LEVEL=z
  # Cargo accepts a unit separator between arguments, including paths with spaces.
  CARGO_ENCODED_RUSTFLAGS=$(printf '%s\037%s\037%s\037%s' \
    -C target-feature=+zba,+zbb,+zbc,+zbs,-a -C "link-arg=-T$ld")
  export CARGO_ENCODED_RUSTFLAGS
  cargo build --locked --offline --release --features onchain --target "$target"
)
CKBOOST_REWARD_WORKFLOW_BIN="$CARGO_TARGET_DIR/$target/release/ckboost-reward-workflow-v2"
export CKBOOST_REWARD_WORKFLOW_BIN
python3 - "$CKBOOST_REWARD_WORKFLOW_BIN" <<'PY'
from hashlib import blake2b, sha256
from pathlib import Path
import sys
elf = Path(sys.argv[1])
raw = elf.read_bytes()
digest = blake2b(raw, digest_size=32, person=b"ckb-default-hash").hexdigest()
print(f"{elf}\n{len(raw)} bytes\nCKB 0x{digest}\nSHA-256 {sha256(raw).hexdigest()}")
if len(raw) != 65112 or digest != "06909bd2028651548302660d2021b31aff206a37b48316f44fc4187dbdcc6cd3":
    sys.exit("Unexpected QA ELF. Check the compiler and build inputs before using it.")
PY

if [ "${1:-}" = "--test" ]; then
  export CKBOOST_REWARD_WORKFLOW_NODE="${CKBOOST_REWARD_WORKFLOW_NODE:-node}"
  export CKBOOST_REWARD_WORKFLOW_ASSETS="${CKBOOST_REWARD_WORKFLOW_ASSETS:-$work/audit/reward-workflow-2026-12-05}"
  export CKBOOST_REWARD_WORKFLOW_POINTS="${CKBOOST_REWARD_WORKFLOW_POINTS:-$work/testnet-release/permissions-v2/dependency-public/points-type.elf}"
  export CKBOOST_REWARD_WORKFLOW_XUDT="${CKBOOST_REWARD_WORKFLOW_XUDT:-$work/audit/xudt-foundation-2026-12-05/xudt-official.elf}"
  cargo test --locked --offline --features vm-tests --test policy --test vm_workflow -- --include-ignored
fi
