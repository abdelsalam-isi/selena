// GET /api/v1/subscriptions — الباقة الحالية + صلاحياتها + كتالوج الباقات
// (نظام الاشتراكات القائم نفسه — لا نظام بديل)
import { NextRequest, NextResponse } from "next/server";
import { authenticateApiRequest } from "@/lib/selena/api-auth";
import { gatewayCall } from "@/lib/selena/gateway";
import { isProdBackend } from "@/lib/selena/llm";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateApiRequest(req, "subscriptions");
  if (!auth.ok) return NextResponse.json({ error: { code: auth.code, message: auth.message } }, { status: auth.status });
  const { user } = auth.caller;

  const subscription = {
    plan: user.plan ?? "free",
    paying: user.paying,
    credits: user.credits ?? null,
    usesLeft: user.usesLeft ?? null,
    dailyLeft: user.dailyLeft ?? null,
    note: "نظام الاشتراكات القائم — لا يوجد نظام بديل. المفتاح لا يرفع أي صلاحية فوق الباقة.",
  };

  // كتالوج الباقات العام (نفس مصدر صفحة الاشتراكات)
  let plans: unknown[] = [];
  let source: "platform" | "unavailable" = "unavailable";
  if (isProdBackend()) {
    try {
      const res = await gatewayCall("billing", "/plans/public", "GET");
      if (res.ok && res.data && typeof res.data === "object") {
        const d = res.data as Record<string, unknown>;
        const rows = (Array.isArray(d.plans) ? d.plans : Array.isArray(res.data) ? res.data : []) as Record<string, unknown>[];
        plans = rows.slice(0, 8).map((r) => ({
          id: String(r.id ?? r.slug ?? r.name ?? ""),
          nameAr: String(r.nameAr ?? r.name_ar ?? r.name ?? "باقة"),
          priceAr: String(r.priceAr ?? r.price_ar ?? r.price ?? "—"),
          featuresAr: Array.isArray(r.featuresAr) ? r.featuresAr.map(String).slice(0, 8) : [],
        }));
        if (plans.length) source = "platform";
      }
    } catch { /* honest empty */ }
  }

  return NextResponse.json(
    { subscription, plans, plansSource: source },
    { headers: { "Cache-Control": "no-store" } }
  );
}
