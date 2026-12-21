import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

// V33 — مسار نبضة المجدول الخارجي (selena-scheduler-tick.timer):
// سريت الدورة x-cron-secret هو CRON_SECRET من selena.env — بلا سريت الرفض 401.
// النبضة الداخلية (instrumentation كل ٣٠ ثانية) هي المصدر الأساسي؛
// دي شبكة أمان خارجية بتحاكي نفس النبضة بشكل idempotent.
export async function POST(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const provided = req.headers.get("x-cron-secret");
  if (!secret || provided !== secret) {
    return NextResponse.json(
      { error: { code: 401, message: "سريت الدورة مطلوب" } },
      { status: 401 }
    );
  }
  try {
    const mod = await import("@/lib/selena/scheduler");
    const tick = (mod as { schedulerTick?: () => Promise<unknown> }).schedulerTick;
    if (typeof tick !== "function") {
      return NextResponse.json({ ok: false, error: "tick-not-exported" }, { status: 503 });
    }
    await tick();
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.name : "Error" },
      { status: 503 }
    );
  }
}
