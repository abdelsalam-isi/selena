import { NextRequest, NextResponse } from "next/server";
import { resolveUser } from "@/lib/selena/auth";
import { issueTrial, listTrialCodes } from "@/lib/selena/trial-codes";

export const dynamic = "force-dynamic";

// TRIAL LOGIN (2026-11-04): admin-issued trial codes.
// Admin-only, same pattern as /selena/api/admin/stats (401 anon,
// 403 non-admin). GET returns code METADATA only — never a code value
// or hash. POST returns the plaintext code exactly once.

function adminOrError(user: { authenticated: boolean; role: string }) {
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  if (user.role !== "admin" && user.role !== "superadmin") {
    return NextResponse.json({ error: { code: 403, message: "أكواد التجربة للإدارة بس" } }, { status: 403 });
  }
  return null;
}

export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  const denied = adminOrError(user);
  if (denied) return denied;
  try {
    const codes = await listTrialCodes();
    return NextResponse.json({ codes }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: { code: 500, message: "تعذّر قراءة أكواد التجربة" } }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  const denied = adminOrError(user);
  if (denied) return denied;
  const body = await req.json().catch(() => ({}));
  const expiresHours = typeof body.expiresHours === "number" ? body.expiresHours : 24;
  try {
    const issued = await issueTrial(user.userId ?? "admin", expiresHours);
    // Plaintext code, once: the admin must hand it to the trial user
    // out-of-band right now; it is never stored and never re-listed.
    return NextResponse.json(
      { username: issued.username, code: issued.code, expiresAt: issued.expiresAt },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : "issue failed";
    return NextResponse.json(
      { error: { code: 500, message: msg.startsWith("trial account") ? "تعذّر إنشاء حساب التجربة" : "تعذّر إصدار كود التجربة" } },
      { status: 500 },
    );
  }
}
