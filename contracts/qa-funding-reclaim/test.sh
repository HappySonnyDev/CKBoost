#!/bin/sh
set -eu
cd "$(dirname "$0")"
if ! test -s target/vm.json; then
  echo 'Missing VM fixtures. First run node tests/fixtures.mjs from this directory.' >&2
  exit 1
fi
./build.sh
. ./env.sh
if [ "${1:-}" = "--ui" ]; then
  node tests/unsigned-body.mjs
  export QA_COMPARE_UI=1
fi
cargo test --locked --offline --test refund_vm -- --nocapture
