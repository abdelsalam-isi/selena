// ═══════════════════════════════════════════════════════════════════
// W2-B (تحديث أكتوبر-١٥) — ضغط سياق جلسة هيرمس يدويًا (صفحة «جلساتي»):
//   POST /selena/api/sessions/compress {sessionId, focusTopic?}
//   → RPC session.compress {session_id, focus_topic?} على بوابة هيرمس
//     عبر جسر hermes-rpc المشترك (تذكرة ws-ticket بكوكي المستخدم → WS).
//
// الجلسة المخزّنة (مش حية في البوابة) بترجّع 4001 "session not found"
// من _sess_nowait — فبنعمل session.resume على المعرّف المخزّن (نفس
// نداء جسر الشات في hermes-agent.ts) وبنُعيد المحاولة بمعرّف التشغيل
// اللي الـresume بيرجّعه.
//
// الملكية: هرمس بيفرضها على الـRPC نفسه (guard_rpc في selena_isolation
// — session.owner_user_id == هوية المتصل) + تحقق مسبق هنا بقراءة
// تفاصيل الجلسة بالكوكي (نفس نمط sessions/[id]/open) — 403/404 →
// «الجلسة غير موجودة أو غير متاحة» بدون تسريب.
//
// رد هرمس بيتسلّم زي ما هو: status=compressed|aborted|pending، أو
// {compressed:false, lock_held:true, message} (مش خطأ — الواجهة بتعرض
// رسالة هيرمس). ملاحظة عقد الجسر المشترك: مهلة الرد ١٥ ثانية
// (hermes-rpc.ts) — الضغط الأطول من كده بيرجع خطأ مهلة صادق.
// ═══════════════════════════════════════════════════════════════════
import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { effectiveHermesCookie, hermesAgentActive } from "@/lib/selena/hermes-agent";
import { hermesRpc } from "@/lib/selena/hermes-rpc";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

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

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  // sessionId (واجهة سيلينا) أو session_id (شكل هيرمس) — نفس التساهل في كل routes الجلسات
  const sid = cleanSid(String(body.sessionId ?? body.session_id ?? ""));
  if (!sid || /[\/\\]|\.\./.test(sid)) return err(400, "معرّف جلسة غير صالح");
  const focusTopic = String(body.focusTopic ?? body.focus_topic ?? "").trim().slice(0, 200);

  const uid = await authUid(req);
  if (!uid) return err(401, "سجّل الدخول الأول");
  if (!hermesAgentActive()) return err(503, "جسر هيرمس مش متاح دلوقتي — جرّب تاني بعدين");

  const cookie = effectiveHermesCookie(req.headers.get("cookie"));
  if (!cookie) return err(503, "جسر هيرمس متاح على الإنتاج فقط");

  // ── ١) ملكية الجلسة: قراءة التفاصيل بالكوكي (هرمس بيفرض
  // guard_rest_session) — 403/404 = مش موجودة أو مش بتاعتك (نفس
  // نمط sessions/[id]/open/route.ts).
  try {
    const r = await fetch(`${DASH_BASE()}/api/sessions/${encodeURIComponent(sid)}`, {
      headers: { ...(cookie ? { cookie } : {}) },
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    if (r.status === 403 || r.status === 404) {
      return err(404, "الجلسة غير موجودة أو غير متاحة");
    }
    if (!r.ok) return err(502, `بوابة هيرمس رجّعت ${r.status}`);
  } catch {
    return err(502, "تعذر الوصول لبوابة هيرمس دلوقتي");
  }

  // ── ٢) session.compress عبر الجسر المشترك (بدون تكرار للجسر) ──
  const compressParams = (target: string): Record<string, unknown> => {
    const p: Record<string, unknown> = { session_id: target };
    if (focusTopic) p.focus_topic = focusTopic;
    return p;
  };
  let r = await hermesRpc("session.compress", compressParams(sid), cookie);

  // ── ٣) جلسة مخزّنة مش حية في البوابة (4001 "session not found" من
  // _sess_nowait — session_registry.py) → session.resume بنفس نداء جسر
  // الشات (source:"selena" + close_on_disconnect:false) ثم إعادة
  // المحاولة بمعرّف التشغيل اللي الـresume بيرجّعه.
  if (!r.ok && /session not found/i.test(String(r.error ?? ""))) {
    const resumed = await hermesRpc(
      "session.resume",
      { session_id: sid, source: "selena", close_on_disconnect: false, omit_messages: true },
      cookie
    );
    if (!resumed.ok) {
      return err(502, resumed.error ?? "تعذر تجهيز الجلسة للضغط على بوابة هيرمس");
    }
    const runtimeSidRaw = (resumed.result as Record<string, unknown> | null | undefined)?.session_id;
    const runtimeSid =
      typeof runtimeSidRaw === "string" && runtimeSidRaw.trim() ? runtimeSidRaw.trim() : sid;
    r = await hermesRpc("session.compress", compressParams(runtimeSid), cookie);
  }

  if (r.preview) {
    // سندبوكس بدون جسر — ممنوع نجاح وهمي (نفس أمانة المعاينة في pets)
    return err(503, r.error ?? "جسر هيرمس شغال على الإنتاج بس");
  }
  if (!r.ok) {
    // خطأ البوابة نفسه — بيتعرض زي ما هو (رسائل الجسر عربي + نص هرمس
    // الصادق: مش موجودة/شغالة/مهلة الـ١٥ ثانية…)
    return err(502, r.error ?? "ضغط السياق فشل على بوابة هيرمس");
  }

  // ── ٤) رد هرمس زي ما هو (status/removed/before/after/summary أو
  // lock_held) — الواجهة بتقرأه وبتعرض رسالة lock_held كمعلومة مش خطأ.
  const result = (r.result ?? {}) as Record<string, unknown>;
  return NextResponse.json({ ok: true, result }, { headers: { "Cache-Control": "no-store" } });
}
