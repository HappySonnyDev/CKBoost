# Source from this package directory. The explicit local wrappers are optional.
export PATH="$PWD/../../../rust-tools/bin:$PATH"
export CC_riscv64imac_unknown_none_elf="${CC_riscv64imac_unknown_none_elf:-riscv-clang}"
export CKBOOST_ADMIN_REGISTRY_TYPE_HASH=0x97e23b14d33e0445c1eac09f1948e2c3652547bfbb7fb7db56978f48baff9690
export CARGO_TARGET_DIR="$PWD/target" ZIG_LOCAL_CACHE_DIR="$PWD/target/zig-local" ZIG_GLOBAL_CACHE_DIR="$PWD/target/zig-global" TMPDIR="$PWD/target/tmp"
