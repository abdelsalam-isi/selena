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
import { db } from "@/lib/db";
import { effectiveHermesCookie, hermesAgentActive } from "@/lib/selena/hermes-agent";

export const dynamic = "force-dynamic";

const DASH_BASE = () => process.env.SELENA_API_BASE || "http://127.0.0.1:8000";

const err = (status: number, message: string) =>
  NextResponse.json({ error: { code: status, message } }, { status });

async function authUid(req: NextRequest): Promise<{ uid: string; role: string } | null> {
  const user = await resolveUser(req);
  if (!user.authenticated) return null;
  const uid = ownerFilterUserId(user);
  return uid ? { uid: String(uid), role: user.role ?? "user" } : null;
}

/** عدد صحيح بين حدود — أو الافتراضي لو مش رقم */
const intIn = (v: string | null, def: number, min: number, max: number): number => {
  const n = Number.parseInt(String(v ?? ""), 10);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
};

export async function GET(req: NextRequest) {
  const auth = await authUid(req);
  if (!auth) return err(401, "سجّل الدخول الأول");
  const uid = auth.uid;
  const user = { role: auth.role };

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

  // ── P0-PRIVACY — عزل قائمة الجلسات بالمالك الموثّق ───────────
  // Hermes sessions all carry a shared user_id (uid:999), so Hermes'
  // own list filtering does NOT separate Selena users, and the old
  // cwd-basename filter admitted a literal "selena" username into the
  // shared /home/selena sessions (titles only, but titles are data).
  // New rule for normal users: a Hermes session is visible ONLY if
  // Selena's own ChatSession table maps its stored id to the
  // authenticated uid. The shared service cwd is excluded outright.
  // Sessions with no Selena mapping are hidden (fail-closed); they
  // are not Selena turns and no normal user has a proven claim to
  // them. Admin/superadmin keep the full list, as before.
  // Incomplete collection still returns 502, never a partial list.
  const isAdmin = user.role === "admin" || user.role === "superadmin";
  const reqLimit = intIn(sp.get("limit"), 24, 1, 100);
  const reqOffset = intIn(sp.get("offset"), 0, 0, 100_000);
  if (!isAdmin) {
    // Authoritative owner mapping, from the authenticated identity only.
    const ownedRows = await db.chatSession
      .findMany({ where: { userId: uid }, select: { hermesSid: true } })
      .catch(() => []);
    const ownedSids = new Set(
      ownedRows.map((r) => r.hermesSid).filter((s): s is string => !!s),
    );
    const base = new URLSearchParams();
    base.set("order", sp.get("order") === "recent" ? "recent" : "created");
    if (source) base.set("source", source);
    base.set("archived", archivedRaw === "only" || archivedRaw === "include" ? archivedRaw : "exclude");
    if (q) base.set("q", q);
    if (minMessages > 0) base.set("min_messages", String(minMessages));
    const startedAt = Date.now();
    const collected: Record<string, unknown>[] = [];
    let hermesTotal: number | null = null;
    let complete = false;
    for (let page = 0; page < 10; page++) {
      if (Date.now() - startedAt > 60_000) break;
      const pq = new URLSearchParams(base);
      pq.set("limit", "100");
      pq.set("offset", String(page * 100));
      let pr: Response;
      try {
        pr = await fetch(`${DASH_BASE()}/api/sessions?${pq.toString()}`, {
          headers: { cookie },
          cache: "no-store",
          signal: AbortSignal.timeout(20000),
        });
      } catch {
        return err(502, "تعذر الوصول لبوابة هيرمس دلوقتي");
      }
      if (!pr.ok) {
        return NextResponse.json(
          { error: { code: pr.status, message: `بوابة هيرمس رجّعت ${pr.status}` } },
          { status: pr.status }
        );
      }
      const pj = (await pr.json().catch(() => null)) as Record<string, unknown> | null;
      if (!pj || !Array.isArray(pj.sessions)) return err(502, "رد قائمة الجلسات مش سليم");
      if (typeof pj.total === "number") hermesTotal = pj.total;
      collected.push(...(pj.sessions as Record<string, unknown>[]));
      if (hermesTotal !== null && collected.length >= hermesTotal) {
        complete = true;
        break;
      }
      if ((pj.sessions as unknown[]).length < 100) {
        complete = true;
        break;
      }
    }
    if (!complete && hermesTotal !== null && collected.length < hermesTotal) {
      return err(502, "تعذر تجميع قائمة الجلسات كاملة — جرّب تاني");
    }
    const mine = collected.filter((s) => {
      // Shared service/system cwd is never owner-visible to a normal
      // user, even if it happens to match their username.
      const cwd = typeof s.cwd === "string" ? s.cwd : "";
      if (cwd === "/home/selena" || cwd.startsWith("/home/selena/")) return false;
      // Authoritative check: Selena's own mapping, keyed by the
      // authenticated uid. The Hermes session id (stored id) is the
      // join key; cwd/title/display name are never used as identity.
      const sid = typeof s.id === "string" ? s.id : "";
      const stored = typeof s.stored_session_id === "string" ? s.stored_session_id : "";
      if (sid && ownedSids.has(sid)) return true;
      if (stored && ownedSids.has(stored)) return true;
      return false;
    });
    const sliced = mine.slice(reqOffset, reqOffset + reqLimit);
    return NextResponse.json(
      { sessions: sliced, total: mine.length, limit: reqLimit, offset: reqOffset },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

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
