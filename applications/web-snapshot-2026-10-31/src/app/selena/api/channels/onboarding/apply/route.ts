// SELENA-PARITY (W2-C 2026-10-19) — إتمام تهيئة QR (apply) من هيرمس.
// المسار الناقص: سيلينا كانت بت proxies start/status/cancel بس، فزرار
// «بدء تهيئة» كان بيعمل pairing session ما بتتفعلش أبديًا. هنا بنضيف
// apply: POST {platform, pairingId, …} → هرمس
//   POST /api/messaging/{whatsapp|telegram}/onboarding/{pairing_id}/apply
// اللي بيحفظ WHATSAPP_MODE/DM_POLICY/ALLOWED_USERS/ENABLED (واتساب) أو
// TELEGRAM_BOT_TOKEN/TELEGRAM_ALLOWED_USERS (تيليجرام) + تفعيل المنصة +
// إعادة تشغيل البوابة (messaging.py:625-653, 775-812).
// نفس نمط مسار start (auth/proxy/الأخطاء) + بوابة أدمن صريحة — الفعل
// ده بيكلّم .env وبيعيد تشغيل البوابة، فمش لأي مستخدم مسجّل.
import { NextRequest, NextResponse } from "next/server";
import { resolveUser } from "@/lib/selena/auth";
import { effectiveHermesCookie, hermesAgentActive } from "@/lib/selena/hermes-agent";

export const dynamic = "force-dynamic";
const DASH = () => process.env.SELENA_API_BASE || "http://127.0.0.1:8000";

async function auth(req: NextRequest) {
  const u = await resolveUser(req);
  if (!u.authenticated) return { e: NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 }), u };
  // أدمن بس (زي /api/env و/admin/*): الكتابة على .env وإعادة تشغيل البوابة.
  if (u.role !== "admin" && u.role !== "superadmin") {
    return { e: NextResponse.json({ error: { code: 403, message: "للإدارة بس" } }, { status: 403 }), u };
  }
  return { e: null, u, cookie: effectiveHermesCookie(req.headers.get("cookie")) };
}
async function proxy(method: string, path: string, cookie: string, body?: unknown) {
  try {
    const r = await fetch(`${DASH()}${path}`, {
      method,
      headers: { ...(cookie ? { cookie } : {}), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(30000),
    });
    const data = await r.json().catch(() => ({}));
    return NextResponse.json(data, { status: r.status, headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: { code: 502, message: "تعذر الوصول لبوابة هيرمس" } }, { status: 502 });
  }
}

export async function POST(req: NextRequest) {
  const a = await auth(req); if (a.e) return a.e;
  const body = (await req.json().catch(() => ({}))) as {
    platform?: unknown;
    pairingId?: unknown;
    // واتساب (اختياري — هرمس بياخد الافتراضي من الجلسة نفسها):
    mode?: unknown;
    allowedUsers?: unknown;
    // تيليجرام (إلزامي — هرمس يرد 400 لو فاضي):
    allowedUserIds?: unknown;
  };

  const platform = String(body.platform ?? "").toLowerCase();
  if (!/^(telegram|whatsapp)$/i.test(platform)) return NextResponse.json({ error: { code: 400, message: "منصة غير مدعومة" } }, { status: 400 });

  const pairingId = String(body.pairingId ?? "").trim();
  // معرّف الجلسة من هرمس: token_urlsafe (واتساب) أو معرّف خدمة الاستضافة
  // (تيليجرام) — نقبل الحروف/الأرقام/._- بس ونمنع أي فاصل مسار.
  if (!/^[A-Za-z0-9_.-]{4,128}$/.test(pairingId)) return NextResponse.json({ error: { code: 400, message: "معرّف اقتران غير صالح" } }, { status: 400 });

  let hermesBody: Record<string, unknown>;
  if (platform === "whatsapp") {
    hermesBody = {};
    const mode = String(body.mode ?? "").trim();
    if (mode === "bot" || mode === "self-chat") hermesBody.mode = mode;
    const allowedUsers = String(body.allowedUsers ?? "").trim();
    if (allowedUsers) hermesBody.allowed_users = allowedUsers;
  } else {
    // تيليجرام: allowed_user_ids إلزامي ومكون من أرقام بس (web_models.py:71-73).
    const raw = Array.isArray(body.allowedUserIds) ? body.allowedUserIds : String(body.allowedUserIds ?? "").split(/[\s,]+/);
    const ids = Array.from(new Set(raw.map((v) => String(v ?? "").trim()).filter(Boolean)));
    if (ids.length === 0 || ids.some((id) => !/^\d{1,32}$/.test(id))) {
      return NextResponse.json({ error: { code: 400, message: "محتاج معرّف مستخدم تيليجرام رقمي واحد على الأقل" } }, { status: 400 });
    }
    hermesBody = { allowed_user_ids: ids };
  }

  return proxy("POST", `/api/messaging/${platform}/onboarding/${encodeURIComponent(pairingId)}/apply`, a.cookie!, hermesBody);
}
