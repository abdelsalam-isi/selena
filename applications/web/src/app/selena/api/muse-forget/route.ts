import { NextRequest, NextResponse } from "next/server";
import { resolveUser, forwardCookie } from "@/lib/selena/auth";
import { gatewayCall } from "@/lib/selena/gateway";

export const dynamic = "force-dynamic";

// ─── Phase 2 (Selena like Muse): النسيان ────────────────────────────
// مسار رفيع فقط: المصادقة هنا، والتنفيذ كله في هيرمس.
// POST {action: "plan" | "execute" | "verify", query, plan_id?}:
// plan = خطة فقط (لا يُحذف شيء)، execute = تنفيذ الخطة المؤكدة +
// تحقق من قراءة جديدة، verify = تحقق فقط. التنفيذ يتطلب plan_id
// من خطة حديثة، وإلا رفض هيرمس.
// ────────────────────────────────────────────────────────────────────

export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const body = (await req.json().catch(() => ({}))) as {
    action?: string;
    query?: string;
    plan_id?: string;
  };
  const action = String(body.action ?? "plan");
  const query = String(body.query ?? "").trim();
  const path =
    action === "execute"
      ? "/v1/muse/forget/execute"
      : action === "verify"
        ? "/v1/muse/forget/verify"
        : "/v1/muse/forget/plan";
  if (!query) {
    return NextResponse.json({ error: { code: 400, message: "query مطلوب" } }, { status: 400 });
  }
  if (action === "execute" && !String(body.plan_id ?? "").trim()) {
    return NextResponse.json({ error: { code: 400, message: "plan_id مطلوب للتنفيذ" } }, { status: 400 });
  }
  const cookie = forwardCookie(req);
  try {
    const res = await gatewayCall(
      "hermes",
      path,
      "POST",
      {
        owner: String(user.userId ?? ""),
        query,
        ...(action === "execute" ? { plan_id: String(body.plan_id) } : {}),
      },
      undefined,
      cookie
    );
    if (!res.ok) {
      return NextResponse.json(
        { error: { code: res.status, message: "تعذر تنفيذ النسيان" } },
        { status: res.status || 502 }
      );
    }
    return NextResponse.json(res.data, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: { code: 502, message: "البوابة غير متاحة" } }, { status: 502 });
  }
}
