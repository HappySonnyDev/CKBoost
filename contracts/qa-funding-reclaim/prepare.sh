#!/bin/bash
set -eu
cd "$(dirname "$0")"
mkdir -p target/inputs/CKBoost/contracts target/inputs/ckb_deterministic target/tmp
# Never let upstream build.rs write into the original schema-generated sources.
for name in admin-tipping/policy admin-registry libs/ckboost-shared reviewer-access; do
  dest="target/inputs/CKBoost/contracts/$name"
  mkdir -p "$dest"
  cp "../$name/Cargo.toml" "$dest/"
  cp -R "../$name/src" "$dest/"
  if test -f "../$name/build.rs"; then cp "../$name/build.rs" "$dest/"; fi
done
mkdir -p target/inputs/ckb_deterministic/ckb_deterministic
cp -R ../../../ckb_deterministic/ckb_deterministic/{src,Cargo.toml,build.rs} target/inputs/ckb_deterministic/ckb_deterministic/
cp -R ../../schemas target/inputs/CKBoost/
cp -R ../../../ckb_deterministic/schemas target/inputs/ckb_deterministic/
printf '[workspace]\nmembers = ["policy"]\n' > target/inputs/CKBoost/contracts/admin-tipping/Cargo.toml
printf '[workspace]\nmembers = ["libs/ckboost-shared"]\n' > target/inputs/CKBoost/contracts/Cargo.toml
printf '[workspace]\nmembers = ["ckb_deterministic"]\n' > target/inputs/ckb_deterministic/Cargo.toml
