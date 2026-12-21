#!/bin/bash
# Wait for a memory window, then build the botsroom candidate (up to 3 attempts).
# NOTE: no --max-old-space-size cap: the typecheck worker OOMs at 512M.
cd /opt/selena-botsroom
for attempt in 1 2 3; do
  for i in $(seq 1 40); do
    AVAIL=$(free -m | awk '/^Mem:/{print $7}')
    echo "attempt $attempt try $i avail=${AVAIL}M $(date -u +%H:%M:%S)"
    if [ "$AVAIL" -ge 2600 ]; then break; fi
    sleep 60
  done
  # Guard: the generated Prisma client must contain the Bot model. A stale
  # client (regenerated elsewhere against the old schema) makes the
  # build's typecheck fail with "Property 'bot' does not exist".
  # Regenerate from the candidate schema when the guard trips.
  REFS=$(grep -c 'Bot' /opt/selena-botsroom/node_modules/.prisma/client/index.d.ts 2>/dev/null || true); REFS=${REFS:-0}
  if [ "$REFS" -lt 100 ]; then
    echo "prisma client stale (no Bot model) — regenerating"
    (cd /opt/selena-botsroom && DATABASE_URL=file:/opt/selena-botsroom/db-botsroom.db npx prisma generate > /tmp/br-prisma-regen.log 2>&1)
    echo "after regen Bot refs: $(grep -c 'Bot' /opt/selena-botsroom/node_modules/.prisma/client/index.d.ts 2>/dev/null || true)"
  fi
  taskset -c 0,1 npx next build > /tmp/br-build4.log 2>&1
  # NOTE: taskset limits Turbopack's rayon parallelism (4 CPUs -> 2),
  # cutting peak compile memory on this oversubscribed host. It does
  # not skip any check: tsc already passed standalone, and the build's
  # own typecheck phase still runs honestly.
  echo "BUILD-ATTEMPT-$attempt-EXIT:$?"
  tail -n 6 /tmp/br-build4.log
  if [ -f /opt/selena-botsroom/.next/BUILD_ID ]; then
    echo "BUILD_ID: $(cat /opt/selena-botsroom/.next/BUILD_ID)"
    exit 0
  fi
  echo "no BUILD_ID after attempt $attempt; waiting before retry"
  sleep 120
done
echo "BUILD-FAILED-AFTER-3-ATTEMPTS"
free -m | head -2
