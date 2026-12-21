// ═══════════════════════════════════════════════════════════════════
// T2-FIX-SESSIONS-ROUTES — وكيل قائمة جلسات هيرمس (صفحة «جلساتي»):
//   GET /selena/api/sessions?limit&offset&order&source&archived&q&min_messages
//   → GET {DASH_BASE}/api/sessions?… (تمرير مباشر بعد التنضيف)
//
// الرد بيتسلّم زي ما هرمس بيرجّعه (snake_case): {sessions, total,
// limit, offset} — الواجهة بتقرأه مباشرة بدون تحويل.
//
// الملكية: هرمس بيفرضها بالكوكي (فلترة LIST على user_id بتاع
// الجلسة) — هنا مفيش بيانات بتتخزن أصلًا (بروكسي قراءة صافي).
// ═══════════════════════════════════════════════════════════════════
import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { effectiveHermesCookie, hermesAgentActive } from "@/lib/selena/hermes-agent";

export const dynamic = "force-dynamic";

const DASH_BASE = () => process.env.SELENA_API_BASE || "http://127.0.0.1:8000";

const err = (status: number, message: string) =>
  NextResponse.json({ error: { code: status, message } }, { status });

async function authUid(req: NextRequest): Promise<string | null> {
  const user = await resolveUser(req);
  if (!user.authenticated) return null;
  const uid = ownerFilterUserId(user);
  return uid ? String(uid) : null;
}

/** عدد صحيح بين حدود — أو الافتراضي لو مش رقم */
const intIn = (v: string | null, def: number, min: number, max: number): number => {
  const n = Number.parseInt(String(v ?? ""), 10);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
};

export async function GET(req: NextRequest) {
  const uid = await authUid(req);
  if (!uid) return err(401, "سجّل الدخول الأول");

  // الجسر: متاح على الإنتاج دايمًا · في السندبوكس لما SELENA_HERMES_DEV=1
  // + كوكي فعّال (كوكي الطلب أو كوكي التطوير). بدون كوكي = مفيش هوية
  // للبوابة أصلًا → نفس حالة "الجسر مش متاح" الصادقة.
  if (!hermesAgentActive()) return err(503, "جسر هيرمس متاح على الإنتاج فقط");
  const cookie = effectiveHermesCookie(req.headers.get("cookie"));
  if (!cookie) return err(503, "جسر هيرمس متاح على الإنتاج فقط");

  // ── تنضيف الباراميترات (clamp/sanitize) قبل تمريرها للبوابة ──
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
  const minMessages = intIn(sp.get("min_messages"), 0, 0, 1_000_000);
  if (minMessages > 0) qs.set("min_messages", String(minMessages));

  let r: Response;
  try {
    r = await fetch(`${DASH_BASE()}/api/sessions?${qs.toString()}`, {
      headers: { cookie },
      cache: "no-store",
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    return err(502, "تعذر الوصول لبوابة هيرمس دلوقتي");
  }
  // حالة البوابة بتتمرر زي ما هي (كود مطابق) — صدق كامل مع المنبع
  if (!r.ok) {
    return NextResponse.json(
      { error: { code: r.status, message: `بوابة هيرمس رجّعت ${r.status}` } },
      { status: r.status }
    );
  }
  const j = (await r.json().catch(() => null)) as Record<string, unknown> | null;
  if (!j || typeof j !== "object") {
    return err(502, "رد قائمة الجلسات مش سليم");
  }
  return NextResponse.json(j, { headers: { "Cache-Control": "no-store" } });
}
