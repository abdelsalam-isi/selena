// GET /selena/api/developer/models — مساعد صفحة المطوّرين (جلسة
// المستخدم): نفس مصدر /api/v1/models بالظبط (تشكيلة plan-gated +
// كتالوج هيرمس الحقيقي بالتوفر) — عشان صفحة المطوّرين تعرض
// الموديلات ومعرّفاتها للنسخ في أمثلة الـAPI (2026-10-18).
import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { MODEL_ROSTER } from "@/lib/selena/models";
import { getHermesCatalog, applyAvailability } from "@/lib/selena/hermes-catalog";
import { effectiveHermesCookie } from "@/lib/selena/hermes-agent";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }

  // 1) التشكيلة الأساسية (plan-gated — نفس منطق /api/v1/models)
  const roster = MODEL_ROSTER.map((m) => ({
    id: m.id || "smart-rotation",
    key: m.key,
    name: m.name,
    provider: m.provider,
    paidOnly: m.paidOnly,
    available: !m.paidOnly || user.paying,
  }));

  // 2) كتالوج هيرمس الحقيقي مع التوفر (بالجلسة نفسها — بيتسطّح من
  // providers عبر applyAvailability — نفس مصدر /selena/api/models)
  let catalog: Array<{ id: string; name: string; provider: string; available: boolean }> = [];
  const cookie = effectiveHermesCookie(req.headers.get("cookie"));
  if (cookie) {
    const cat = await getHermesCatalog(cookie).catch(() => null);
    if (cat) {
      catalog = applyAvailability(cat, user)
        .flatMap((p) => p.models)
        .slice(0, 200)
        .map((m) => ({
          id: m.id,
          name: m.id,
          provider: m.provider || "",
          available: !!m.available,
        }));
    }
  }

  return NextResponse.json(
    {
      plan: user.plan,
      paying: user.paying,
      roster,
      catalog,
      note: "نفس مصدر /api/v1/models — الاختيار في الـAPI يخضع لنفس قواعد الباقة سيرفر-سايد",
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
