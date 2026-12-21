// ═══════════════════════════════════════════════════════════════════
// T2-BUILD-SESSIONS — وكيل جلسة هيرمس الواحدة (صفحة «جلساتي»):
//   GET    /selena/api/sessions/{id}  → تفاصيل من هرمس بدون الحقول
//          الضخمة (system_prompt/tool_names) + model_config محلّل
//   PATCH  → تمرير title/archived/pinned لهرمس + مزامنة الخريطة المحلية
//   DELETE → تمرير الحذف لهرمس + فك ارتباط المحادثات المحلية (بدون مسح)
//
// الملكية: حارس هرمس (guard_rest_session) طبقة ثانية فقط. الطبقة
// الأولى هنا في سيلينا: تفاصيل/تعديل/حذف جلسة هرمس لمستخدم عادي
// تتطلب ربط ChatSession.hermesSid بمالكه الموثّق، أو — للجلسات بلا
// ربط سيلينا — cwd مطابقًا للمالك وليس الجذر المشترك. جلسة مربوطة
// لمستخدم آخر تُرفض بـ 404 دون تمريرها إلى هرمس أصلًا.
// ═══════════════════════════════════════════════════════════════════
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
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

async function authUid(req: NextRequest): Promise<{ uid: string; role: string } | null> {
  const user = await resolveUser(req);
  if (!user.authenticated) return null;
  const uid = ownerFilterUserId(user);
  return uid ? { uid: String(uid), role: user.role ?? "user" } : null;
}

// P0-PRIVACY: a Hermes session id mapped to another Selena user is
// refused with 404 before any forwarding to Hermes.
async function isForeignMapped(sid: string, uid: string): Promise<boolean> {
  const foreign = await db.chatSession
    .findFirst({ where: { hermesSid: sid, NOT: { userId: uid } }, select: { id: true } })
    .catch(() => null);
  return !!foreign;
}

// ── GET: تفاصيل نظيفة (بدون الحقول الضخمة) ─────────────────────────
export async function GET(req: NextRequest, { params }: Params) {
  const { id } = await params;
  const sid = cleanSid(id);
  if (!sid || /[\/\\]|\.\./.test(sid)) return err(400, "معرّف جلسة غير صالح");
  const auth = await authUid(req);
  if (!auth) return err(401, "سجّل الدخول الأول");
  const uid = auth.uid;
  const isAdmin = auth.role === "admin" || auth.role === "superadmin";
  if (!hermesAgentActive()) return err(503, "جسر هيرمس مش متاح دلوقتي — جرّب تاني بعدين");

  if (!isAdmin && (await isForeignMapped(sid, uid))) {
    return err(404, "الجلسة غير موجودة أو غير متاحة");
  }

  const cookie = effectiveHermesCookie(req.headers.get("cookie"));
  let r: Response;
  try {
    r = await fetch(`${DASH_BASE()}/api/sessions/${encodeURIComponent(sid)}`, {
      headers: { ...(cookie ? { cookie } : {}) },
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    return err(502, "تعذر الوصول لبوابة هيرمس دلوقتي");
  }
  if (r.status === 403 || r.status === 404) {
    return err(404, "الجلسة غير موجودة أو غير متاحة");
  }
  if (!r.ok) return err(502, `بوابة هيرمس رجّعت ${r.status}`);

  const row = (await r.json().catch(() => null)) as Record<string, unknown> | null;
  if (!row || typeof row !== "object") {
    return err(502, "رد تفاصيل الجلسة مش سليم");
  }
  if (!isAdmin) {
    // Unmapped sessions (no Selena turn): fall back to the cwd rule,
    // with the shared cwd excluded outright — never to a title, a
    // display name, or a client-supplied owner value.
    const owned = await db.chatSession
      .findFirst({ where: { hermesSid: sid, userId: uid }, select: { id: true } })
      .catch(() => null);
    if (!owned) {
      const cwd = typeof row.cwd === "string" ? row.cwd : "";
      const baseName = cwd.split("/").filter(Boolean).pop() ?? "";
      if (cwd === "/home/selena" || cwd.startsWith("/home/selena/") || baseName !== uid) {
        return err(404, "الجلسة غير موجودة أو غير متاحة");
      }
    }
  }
  // شيل الحقول الضخمة (system_prompt ~1MB و tool_names ~88KB كتالوج)
  delete row.system_prompt;
  delete row.tool_names;
  delete row.origin_json;
  // model_config بييجي JSON string — نحلّله عشان الواجهة تقرأه مباشرة
  if (typeof row.model_config === "string" && row.model_config) {
    try {
      row.model_config = JSON.parse(row.model_config);
    } catch {
      /* نسيبه زي ما هو — الواجهة بتتعامل مع الاتنين */
    }
  }
  return NextResponse.json(row, { headers: { "Cache-Control": "no-store" } });
}

// ── PATCH: تمرير التعديل لهرمس + مزامنة الخريطة المحلية ────────────
export async function PATCH(req: NextRequest, { params }: Params) {
  const { id } = await params;
  const sid = cleanSid(id);
  if (!sid || /[\/\\]|\.\./.test(sid)) return err(400, "معرّف جلسة غير صالح");
  const auth = await authUid(req);
  if (!auth) return err(401, "سجّل الدخول الأول");
  const uid = auth.uid;
  const isAdmin = auth.role === "admin" || auth.role === "superadmin";
  if (!hermesAgentActive()) return err(503, "جسر هيرمس مش متاح دلوقتي — جرّب تاني بعدين");

  if (!isAdmin && (await isForeignMapped(sid, uid))) {
    return err(404, "الجلسة غير موجودة أو غير متاحة");
  }

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  if (typeof body.title === "string" && body.title.trim()) {
    patch.title = body.title.trim().slice(0, 200);
  }
  if (typeof body.archived === "boolean") patch.archived = body.archived;
  if (typeof body.pinned === "boolean") patch.pinned = body.pinned;
  if (Object.keys(patch).length === 0) {
    return err(400, "مفيش حقول صالحة للتعديل (title/archived/pinned)");
  }

  const cookie = effectiveHermesCookie(req.headers.get("cookie"));
  let r: Response;
  try {
    r = await fetch(`${DASH_BASE()}/api/sessions/${encodeURIComponent(sid)}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(patch),
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    return err(502, "تعذر الوصول لبوابة هيرمس دلوقتي");
  }
  const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  if (!r.ok) {
    // نرجّع خطأ هرمس نفسه بالحالة نفسها — صدق كامل
    return NextResponse.json(
      j && typeof j === "object" && Object.keys(j).length
        ? j
        : { error: { code: r.status, message: `بوابة هيرمس رجّعت ${r.status}` } },
      { status: r.status }
    );
  }
  // نجح → مزامنة عنوان الخريطة المحلية (بنفس ملكية المستخدم)
  if (typeof patch.title === "string") {
    await db.chatSession
      .updateMany({
        where: { hermesSid: sid, userId: uid },
        data: { title: String(patch.title).slice(0, 80) },
      })
      .catch(() => undefined);
  }
  return NextResponse.json(j);
}

// ── DELETE: حذف في هيرمس + فك ارتباط المحادثات المحلية ──────────────
export async function DELETE(req: NextRequest, { params }: Params) {
  const { id } = await params;
  const sid = cleanSid(id);
  if (!sid || /[\/\\]|\.\./.test(sid)) return err(400, "معرّف جلسة غير صالح");
  const auth = await authUid(req);
  if (!auth) return err(401, "سجّل الدخول الأول");
  const uid = auth.uid;
  const isAdmin = auth.role === "admin" || auth.role === "superadmin";
  if (!hermesAgentActive()) return err(503, "جسر هيرمس مش متاح دلوقتي — جرّب تاني بعدين");

  if (!isAdmin && (await isForeignMapped(sid, uid))) {
    return err(404, "الجلسة غير موجودة أو غير متاحة");
  }

  const cookie = effectiveHermesCookie(req.headers.get("cookie"));
  let r: Response;
  try {
    r = await fetch(`${DASH_BASE()}/api/sessions/${encodeURIComponent(sid)}`, {
      method: "DELETE",
      headers: { ...(cookie ? { cookie } : {}) },
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    return err(502, "تعذر الوصول لبوابة هيرمس دلوقتي");
  }
  const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  if (!r.ok) {
    return NextResponse.json(
      j && typeof j === "object" && Object.keys(j).length
        ? j
        : { error: { code: r.status, message: `بوابة هيرمس رجّعت ${r.status}` } },
      { status: r.status }
    );
  }
  // أمر المالك: الجلسة خلصت → حاويتها تتقفل وتتمسح (best-effort،
  // مفيش حاجة بتتعطل لو الـdocker مش متاح).
  void import("@/lib/selena/sandbox")
    .then((m) => m.destroySandboxesForSession(uid, sid))
    .catch(() => undefined);

  // هرمس حذف (أو كان محذوف أصلًا already_absent) → نفك الارتباط بس
  // (محادثات المستخدم المحلية بتفضل موجودة — hermesSid بيتيتم)
  const unlinked = await db.chatSession
    .updateMany({
      where: { hermesSid: sid, userId: uid },
      data: { hermesSid: null },
    })
    .catch(() => ({ count: 0 }));
  return NextResponse.json({ ok: true, unlinked: unlinked.count });
}
