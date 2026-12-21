#!/usr/bin/env bash
# Survey fix (2026-11-11, Phase A candidate) — test runner, L1 + L1b.
# Run ON THE HOST, inside the candidate tree:
#   bash src/lib/selena/run-survey-fix-tests.sh
# Steps:
#   0. project typecheck (tsconfig excludes *.test.ts) — same gate as next build.
#   1. compile pure logic + unit test with the repo's own tsc, run in node.
#   2. SQL-level test: the exact shipped fragment against a fixture DB.
# Exits non-zero on any failure. Writes nothing outside /tmp except the
# compiled output dir (removed at start).
set -u
CAND=/opt/selena-web-survey-fix-cand
OUT=/tmp/survey-fix-test-out
rm -rf "$OUT"
mkdir -p "$OUT"
cd "$CAND" || exit 2

echo "== [0] tsc --noEmit (project) =="
./node_modules/.bin/tsc --noEmit -p tsconfig.json || exit 3

echo "== [1] unit test (pure logic) =="
./node_modules/.bin/tsc src/lib/selena/survey-gate-logic.ts src/lib/selena/survey-fix.test.ts \
  --outDir "$OUT" --module commonjs --target es2020 --skipLibCheck --esModuleInterop || exit 4
node "$OUT/survey-fix.test.js" || exit 5

echo "== [2] SQL test (shipped fragment vs fixture DB) =="
node src/lib/selena/survey-fix-sql.test.mjs \
  --logic "$OUT/survey-gate-logic.js" \
  --route src/app/selena/api/survey/status/route.ts || exit 6

echo "ALL SURVEY-FIX TESTS PASSED (L1 + L1b)"
