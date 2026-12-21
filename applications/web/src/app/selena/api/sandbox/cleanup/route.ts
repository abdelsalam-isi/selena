import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

// V33 — مسار تنظيف الساندبوكس الموقوت (selena-sandbox-cleanup.timer):
// سريت الدورة x-cron-secret هو CRON_SECRET من selena.env — بلا سريت الرفض 401.
// التنظيف نفسه idempotent (نفس اللي بيحصل heartbeat كل ٥ دقايق جوه العملية).
export async function POST(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const provided = req.headers.get("x-cron-secret");
  if (!secret || provided !== secret) {
    return NextResponse.json(
      { error: { code: 401, message: "سريت الدورة مطلوب" } },
      { status: 401 }
    );
  }
  const { cleanupExpiredSandboxes } = await import("@/lib/selena/sandbox");
  try {
    const cleaned = await cleanupExpiredSandboxes();
    return NextResponse.json({ ok: true, cleaned });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.name : "Error" },
      { status: 503 }
    );
  }
}
