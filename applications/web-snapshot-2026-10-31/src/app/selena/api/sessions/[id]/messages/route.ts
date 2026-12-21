// ═══════════════════════════════════════════════════════════════════
// T2-FIX-SESSIONS-ROUTES — وكيل رسائل جلسة هيرمس (صفحة «جلساتي»):
//   GET /selena/api/sessions/{id}/messages?limit&offset&order
//   → GET {DASH_BASE}/api/sessions/{id}/messages?… (تمرير مباشر)
//
// الرد بيتسلّم زي ما هرمس بيرجّعه (snake_case): {session_id,
// messages, pagination} — الواجهة بتقرأه مباشرة بدون تحويل.
//
// الملكية: هرمس بيفرضها بالكوكي (guard_rest_session) — 403/404
// المنبع بتتمرر بحالتها زي ما هي. بروكسي قراءة صافي (بدون Prisma).
// ═══════════════════════════════════════════════════════════════════
import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { effectiveHermesCookie, hermesAgentActive } from "@/lib/selena/hermes-agent";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const DASH_BASE = () => process.env.SELENA_API_BASE || "http://127.0.0.1:8000";

const err = (status: number, message: string) =>
  NextResponse.json({ error: { code: status, message } }, { status });

function cleanSid(raw: string): string {
  return String(raw ?? "").trim().slice(0, 120);
}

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

export async function GET(req: NextRequest, { params }: Params) {
  const { id } = await params;
  const sid = cleanSid(id);
  if (!sid || /[\/\\]|\.\./.test(sid)) return err(400, "معرّف جلسة غير صالح");
  const uid = await authUid(req);
  if (!uid) return err(401, "سجّل الدخول الأول");

  // نفس فحص جسر القايمة (production دايمًا · dev بـ SELENA_HERMES_DEV=1)
  if (!hermesAgentActive()) return err(503, "جسر هيرمس متاح على الإنتاج فقط");
  const cookie = effectiveHermesCookie(req.headers.get("cookie"));
  if (!cookie) return err(503, "جسر هيرمس متاح على الإنتاج فقط");

  // ── تنضيف الباراميترات قبل تمريرها للبوابة ──
  const sp = req.nextUrl.searchParams;
  const qs = new URLSearchParams();
  qs.set("limit", String(intIn(sp.get("limit"), 50, 1, 200)));
  qs.set("offset", String(intIn(sp.get("offset"), 0, 0, 100_000)));
  qs.set("order", sp.get("order") === "oldest" ? "oldest" : "latest");

  let r: Response;
  try {
    r = await fetch(
      `${DASH_BASE()}/api/sessions/${encodeURIComponent(sid)}/messages?${qs.toString()}`,
      {
        headers: { cookie },
        cache: "no-store",
        signal: AbortSignal.timeout(20000),
      }
    );
  } catch {
    return err(502, "تعذر الوصول لبوابة هيرمس دلوقتي");
  }
  // الملكية بيفرضها هرمس — 403/404 بتتمرر بحالتها (كود مطابق)
  if (!r.ok) {
    return NextResponse.json(
      { error: { code: r.status, message: `بوابة هيرمس رجّعت ${r.status}` } },
      { status: r.status }
    );
  }
  const j = (await r.json().catch(() => null)) as Record<string, unknown> | null;
  if (!j || typeof j !== "object") {
    return err(502, "رد رسائل الجلسة مش سليم");
  }
  return NextResponse.json(j, { headers: { "Cache-Control": "no-store" } });
}
