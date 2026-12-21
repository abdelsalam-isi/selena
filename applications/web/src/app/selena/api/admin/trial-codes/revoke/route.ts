import { NextRequest, NextResponse } from "next/server";
import { resolveUser } from "@/lib/selena/auth";
import { revokeTrial } from "@/lib/selena/trial-codes";

export const dynamic = "force-dynamic";

// TRIAL LOGIN (2026-11-04): revoke a trial code (admin-only). The code
// row is revoked and the dashboard trial account is deleted (best
// effort — the row stays revoked even if account deletion fails).

export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  if (user.role !== "admin" && user.role !== "superadmin") {
    return NextResponse.json({ error: { code: 403, message: "أكواد التجربة للإدارة بس" } }, { status: 403 });
  }
  const body = await req.json().catch(() => ({}));
  const username = typeof body.username === "string" ? body.username.trim().toLowerCase() : "";
  if (!username.startsWith("trial-")) {
    return NextResponse.json({ error: { code: 400, message: "اسم مستخدم تجريبي غير صالح" } }, { status: 400 });
  }
  const accountDeleted = await revokeTrial(username, user.userId ?? "admin");
  return NextResponse.json(
    { ok: true, username, accountDeleted },
    { headers: { "Cache-Control": "no-store" } },
  );
}
