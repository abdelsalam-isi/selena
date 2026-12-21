// PHASE1-409 (2026-11-15) — resolveAddressName unit test (same style
// as multi-message-parallel.test.ts: compiled with the repo's own tsc,
// run in node — no test runner needed).
// Covers: superadmin -> "عبدالسلام" whatever the handle; a real display
// name -> itself; a raw handle (displayName == userId) -> null (ask
// once); empty / "مستخدم" -> null; displayName without userId -> itself.
import { resolveAddressName, nameAddressLine } from "./persona";

let passed = 0;
let failed = 0;
function check(name: string, got: unknown, want: unknown): void {
  const ok = got === want;
  if (ok) {
    passed += 1;
    console.log(`[PASS] ${name} -> ${JSON.stringify(got)}`);
  } else {
    failed += 1;
    console.log(`[FAIL] ${name} -> got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
  }
}

check("owner superadmin, handle displayName", resolveAddressName("3bsaya", "3bsaya", "superadmin"), "عبدالسلام");
check("owner superadmin, empty displayName", resolveAddressName("", "3bsaya", "superadmin"), "عبدالسلام");
check("owner superadmin, null displayName", resolveAddressName(null, "3bsaya", "superadmin"), "عبدالسلام");
check("real display name", resolveAddressName("مريم", "u_abc123", "user"), "مريم");
check("real display name, no userId", resolveAddressName("مريم", null, "user"), "مريم");
check("raw handle == userId", resolveAddressName("3bsaya", "3bsaya", "user"), null);
check("raw handle == userId, admin role", resolveAddressName("someuser", "someuser", "admin"), null);
check("empty displayName", resolveAddressName("", "u_abc123", "user"), null);
check("null displayName", resolveAddressName(null, "u_abc123", "user"), null);
check("generic 'مستخدم'", resolveAddressName("مستخدم", "u_abc123", "user"), null);
check("nameAddressLine known name carries the name", nameAddressLine("عبدالسلام", "3bsaya").includes("«عبدالسلام»"), true);
check(
  "nameAddressLine unknown asks once",
  nameAddressLine(null, "3bsaya").includes("لو سمحت، عايز أعرف اسمك عشان أناديك بيه"),
  true
);
check(
  "resolved owner name feeds a name line, never ask-once",
  nameAddressLine(resolveAddressName("3bsaya", "3bsaya", "superadmin"), "3bsaya").includes("«عبدالسلام»"),
  true
);

console.log(`resolveAddressName: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
