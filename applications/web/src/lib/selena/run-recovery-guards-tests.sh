#!/bin/bash
# D-gemini-429 — run the recovery-guards pure-logic tests.
# Compiles ONLY the two dependency-free files with the repo's own tsc,
# then runs the test in node (same pattern as survey-fix.test.ts).
# Usage: ./run-recovery-guards-tests.sh [path-to-tsc]
#   default tsc: /opt/selena-web/node_modules/.bin/tsc
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
TSC="${1:-/opt/selena-web/node_modules/.bin/tsc}"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
"$TSC" --target es2022 --module commonjs --moduleResolution node \
  --strict --esModuleInterop --skipLibCheck \
  --types node --typeRoots /opt/selena-web/node_modules/@types \
  --outDir "$OUT" \
  "$DIR/recovery-guards.ts" "$DIR/recovery-guards.test.ts"
node "$OUT/recovery-guards.test.js"
