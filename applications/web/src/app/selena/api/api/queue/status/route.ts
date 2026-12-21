// ═══════════════════════════════════════════════════════════════════
// KEY QUEUE STATUS — GET /api/selena/api/queue/status?id=kq_xxx
// العميل بيسأل هنا كل ثانيتين وهو قاعد في الطابور.
// ═══════════════════════════════════════════════════════════════════
import { NextRequest, NextResponse } from "next/server";
import { getStatus, queueStats, isJobOwner } from "@/lib/selena/key-queue";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  // FIXES-8-9 (queue ownership): previously this endpoint had no auth
  // at all — anyone who knew/guessed a job id could read its result.
  // Now: authentication is required, and a job result is returned only
  // to its owner. Unknown ids and other owners' ids both return 404,
  // so the response does not reveal whether the id exists.
  // Aggregate stats (no job results) remain available to any
  // authenticated user, as the UI uses them to show congestion.
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }

  const id = req.nextUrl.searchParams.get("id");

  // بدون id → لقطة عامة (مفيدة للواجهة تعرض الزحمة)
  if (!id) {
    return NextResponse.json({ stats: queueStats() }, { headers: { "Cache-Control": "no-store" } });
  }

  const st = getStatus(id);
  if (!st || !isJobOwner(id, `u:${uid}`)) {
    return NextResponse.json(
      { error: { code: 404, message: "الطلب ده مش موجود أو انتهت صلاحيته — جرّب تاني" } },
      { status: 404 }
    );
  }

  // لما يخلص، ارجع النتيجة مرة واحدة
  return NextResponse.json(st, { headers: { "Cache-Control": "no-store" } });
}
