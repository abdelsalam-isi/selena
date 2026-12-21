// GET /api/v1/sessions — جلسات الوكيل الحقيقية (هيرمس) عبر جسر الإنتاج
// ?limit&offset&order&source&archived&q — نفس البروكسي المنضف لصفحة «جلساتي»
import { NextRequest, NextResponse } from "next/server";
import { authenticateApiRequest } from "@/lib/selena/api-auth";

export const dynamic = "force-dynamic";

const DASH_BASE = () => process.env.SELENA_API_BASE || "http://127.0.0.1:8000";

const intIn = (v: string | null, def: number, min: number, max: number): number => {
  const n = Number.parseInt(String(v ?? ""), 10);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
};

export async function GET(req: NextRequest) {
  const auth = await authenticateApiRequest(req, "sessions");
  if (!auth.ok) return NextResponse.json({ error: { code: auth.code, message: auth.message } }, { status: auth.status });
  const { cookie } = auth.caller;
  if (!cookie) {
    return NextResponse.json(
      { error: { code: 503, message: "جلسات الوكيل متاحة على الإنتاج فقط (أو وضع التطوير الموصوف)" } },
      { status: 503 }
    );
  }
  const sp = req.nextUrl.searchParams;
  const qs = new URLSearchParams();
  qs.set("limit", String(intIn(sp.get("limit"), 24, 1, 100)));
  qs.set("offset", String(intIn(sp.get("offset"), 0, 0, 100_000)));
  qs.set("order", sp.get("order") === "recent" ? "recent" : "created");
  const source = (sp.get("source") || "").replace(/[^a-z0-9_-]/g, "").slice(0, 40);
  if (source) qs.set("source", source);
  const archivedRaw = sp.get("archived");
  qs.set("archived", archivedRaw === "only" || archivedRaw === "include" ? archivedRaw : "exclude");
  const q = (sp.get("q") || "").trim().slice(0, 120);
  if (q) qs.set("q", q);

  try {
    const res = await fetch(`${DASH_BASE()}/api/sessions?${qs.toString()}`, {
      headers: { cookie },
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      return NextResponse.json(
        { error: { code: res.status === 401 ? 502 : res.status, message: "بوابة الجلسات رجعت " + res.status } },
        { status: 502 }
      );
    }
    const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return NextResponse.json(j, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: { code: 502, message: "تعذر الوصول لبوابة الجلسات" } }, { status: 502 });
  }
}
