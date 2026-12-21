import { NextRequest, NextResponse } from "next/server";
import { resolveUser } from "@/lib/selena/auth";
import { gatewayCall } from "@/lib/selena/gateway";

export const dynamic = "force-dynamic";

// ═══════════════════════════════════════════════════════════════════
// المالية (أمر المالك 2026-10-05): الفلوس اللي بتدخل المنصة واللي بتخرج.
//   الداخل  : selena-billing /admin/finance (فواتير + أوردرات + شحنات)
//   الخارج  : dashboard /api/admin/analytics (تكلفة التوكنز الفعلية)
// للإدارة فقط. أي مصدر مش متاح = null (مفيش أرقام وهمية).
// ═══════════════════════════════════════════════════════════════════

export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  if (user.role !== "admin" && user.role !== "superadmin") {
    return NextResponse.json({ error: { code: 403, message: "المالية للإدارة بس" } }, { status: 403 });
  }

  const cookie = req.headers.get("cookie") ?? "";
  const days = Math.max(1, Math.min(Number(new URL(req.url).searchParams.get("days") || 90), 365));

  const safe = async (service: string, path: string) => {
    try {
      const r = await gatewayCall(service, path, "GET", undefined, undefined, cookie);
      return r.ok ? (r.data as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };

  const [fin, an] = await Promise.all([
    safe("billing", "/admin/finance"),
    safe("dashboard", `/api/admin/analytics?days=${days}`),
  ]);

  const tokens = (an?.tokens ?? null) as Record<string, number> | null;
  const byUserDay = (an?.by_user_day ?? []) as Record<string, unknown>[];

  const costUsd = tokens ? Number(tokens.total_estimated_cost || 0) : null;
  const actualUsd = tokens ? Number(tokens.total_actual_cost || 0) : null;
  const rev = (fin?.revenues ?? {}) as Record<string, number>;
  const revenueEgp = rev.subscription_egp ?? null;
  const topupEgp = rev.topup_egp ?? null;
  const pendingEgp = rev.pending_egp ?? null;
  const netUsd = revenueEgp !== null && costUsd !== null ? Number((revenueEgp - costUsd * 52.25).toFixed(2)) : null;

  const per = new Map<string, { cost: number; input: number; output: number }>();
  for (const r of byUserDay) {
    const id = String(r.user_id ?? "");
    if (!id) continue;
    const cur = per.get(id) ?? { cost: 0, input: 0, output: 0 };
    cur.cost += Number(r.estimated_cost || 0);
    cur.input += Number(r.input_tokens || 0);
    cur.output += Number(r.output_tokens || 0);
    per.set(id, cur);
  }
  const perUser = [...per.entries()]
    .map(([userId, v]) => ({ userId, costUsd: Number(v.cost.toFixed(4)), inputTokens: v.input, outputTokens: v.output }))
    .sort((a, b) => b.costUsd - a.costUsd)
    .slice(0, 25);

  return NextResponse.json({
    generatedAt: new Date().toISOString(),
    periodDays: days,
    sources: { billing: fin !== null, analytics: an !== null },
    currency: { revenue: "EGP", topups: "EGP", costs: "USD" },
    moneyIn: {
      subscriptionEgp: revenueEgp,
      topupEgp: topupEgp,
      pendingEgp: pendingEgp,
      invoices: fin?.invoices ?? null,
      orders: fin?.orders ?? null,
      topups: fin?.topups ?? null,
    },
    moneyOut: {
      estimatedUsd: costUsd,
      actualUsd: actualUsd,
      inputTokens: tokens ? Number(tokens.total_input || 0) : null,
      outputTokens: tokens ? Number(tokens.total_output || 0) : null,
      apiCalls: tokens ? Number(tokens.total_api_calls || 0) : null,
      models: an?.models ?? null,
    },
    netUsd,
    perUser,
    users: { total: ((an?.users ?? {}) as Record<string, unknown>).total ?? null, withUsage: per.size },
    plans: fin?.plans ?? null,
  });
}
