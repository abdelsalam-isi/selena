// GET /api/v1/models — الموديلات المتاحة لباقة المستخدم (لا تجاوز للنظام الإداري)
// الحمولة الأصلية (plan/roster/catalog) كما هي + شكل OpenAI list (object/data)
// فوقها — نفس المصدر، مفاتيح إضافية يتسامح معها عملاء OpenAI (2026-10-18).
import { NextRequest, NextResponse } from "next/server";
import { authenticateApiRequest } from "@/lib/selena/api-auth";
import { MODEL_ROSTER } from "@/lib/selena/models";
import { getHermesCatalog, applyAvailability } from "@/lib/selena/hermes-catalog";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateApiRequest(req, "models");
  if (!auth.ok) return NextResponse.json({ error: { code: auth.code, message: auth.message } }, { status: auth.status });
  const { user, cookie } = auth.caller;

  // 1) التشكيلة الأساسية (plan-gated — نفس منطق /selena/api/models)
  const roster = MODEL_ROSTER.map((m) => ({
    id: m.id,
    key: m.key,
    name: m.name,
    desc: m.roleAr,
    paidOnly: m.paidOnly,
    available: !m.paidOnly || user.paying,
  }));

  // 2) كتالوج هيرمس الحقيقي مع التوفر (الإنتاج فقط — بالكوكي المسعّك)
  // (إصلاح IMPL-A2: cat.models كان مفتاح ميّت — الكتالوج بيتسطّح من
  // providers عبر applyAvailability — نفس مصدر الحقيقة)
  let catalog: Array<{ id: string; name: string; provider: string; available: boolean; reason?: string }> = [];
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
          reason: m.reason,
        }));
    }
  }

  // 3) شكل OpenAI (GET /v1/models) — نفس المصدر (roster + catalog)
  const createdEpoch = Math.floor(Date.now() / 1000);
  const ownedBy = (provider: string | null | undefined): string => {
    const p = String(provider || "").toLowerCase();
    if (p.includes("openrouter")) return "openrouter";
    if (p.includes("typesafe")) return "typesafe";
    if (p.includes("nvidia")) return "nvidia";
    return "selena";
  };
  const seen = new Set<string>();
  const data: Array<{ id: string; object: "model"; created: number; owned_by: string; available: boolean }> = [];
  for (const m of MODEL_ROSTER) {
    const id = m.id || "smart-rotation"; // مدخل التدوير الذكي (id فاضي في التشكيلة)
    if (seen.has(id)) continue;
    seen.add(id);
    data.push({ id, object: "model", created: createdEpoch, owned_by: ownedBy(m.provider), available: !m.paidOnly || user.paying });
  }
  for (const c of catalog) {
    if (!c.id || seen.has(c.id)) continue;
    seen.add(c.id);
    data.push({ id: c.id, object: "model", created: createdEpoch, owned_by: ownedBy(c.provider), available: !!c.available });
  }

  return NextResponse.json(
    {
      // شكل OpenAI المتوافق (متسامح مع المفاتيح الإضافية تحتاه)
      object: "list",
      data,
      // ── الحمولة الأصلية (توافق خلفي كامل) ──
      plan: user.plan,
      paying: user.paying,
      roster,
      catalog,
      note: "اختيار الموديل في /api/v1/chat يخضع لنفس قواعد الباقة (plan-gated) سيرفر-سايد — object/data متوافقة مع OpenAI /v1/models",
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
