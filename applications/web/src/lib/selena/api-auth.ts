// ═══════════════════════════════════════════════════════════════════
// API-SERVER AUTH — بوابة /api/v1: مفتاح → هوية → scopes → حدود.
//
// الترتيب (كل خطوة fail-closed):
//   1) Bearer موجود بصيغة سليمة؟ (401)
//   2) المفتاح نشط في القاعدة؟ (401)
//   3) الـscope المطلوب مسموح للمفتاح؟ (403 + audit)
//   4) معدل الاستخدام ضمن الحدود؟ (429 + audit)
//   5) جلسة المستخدم + الباقة/الرصيد (من مسارات الإنتاج نفسها)
//
// المفتاح لا يرث صلاحيات أكبر من صاحبه أبدًا — الباقة تحكم كل شيء.
// ═══════════════════════════════════════════════════════════════════
import { NextRequest, NextResponse } from "next/server";
import type { PlatformUser } from "./types";
import { isProdBackend } from "./llm";
import { rateLimit } from "./rate-limit";
import {
  verifyApiKeyDetailed,
  recordKeyUse,
  recordKeyEvent,
  type ApiKeyPrincipal,
  type ApiScope,
} from "./api-keys";
import { getServiceSession, resolveApiUser, type ServiceSession } from "./api-bridge";

// ─── حدود الـAPI لكل مفتاح (نافذة منزلقة) ────────────────────────────
export const API_RATE_LIMITS = {
  general: { limit: 120, windowMs: 60_000 }, // كل الطلبات
  chat: { limit: 20, windowMs: 60_000 }, // أدوار المحادثة (غالية)
  upload: { limit: 20, windowMs: 60_000 }, // رفع الملفات
} as const;

export interface ApiCaller {
  principal: ApiKeyPrincipal;
  apiKey: string; // للمسارات اللي محتاجة تمرر المفتاح (سَكّ الجلسة)
  user: PlatformUser;
  session: ServiceSession | null; // null في السندبوكس
  cookie: string; // كوكي الجلسة ("" في السندبوكس)
}

export type ApiAuthResult =
  | { ok: true; caller: ApiCaller }
  | { ok: false; status: number; code: string; message: string; retryAfterSec?: number };

function bearer(req: NextRequest): string | null {
  const h = req.headers.get("authorization");
  if (!h) return null;
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  return m ? m[1].trim() : null;
}

export function apiError(status: number, code: string, message: string, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: { code, message, ...extra } }, { status });
}

/**
 * البوابة الموحدة لكل routes الـ/api/v1.
 * @param scope الـscope المطلوب لهذا الـendpoint
 * @param kind نوع الحد (general/chat/upload)
 */
export async function authenticateApiRequest(
  req: NextRequest,
  scope: ApiScope,
  kind: keyof typeof API_RATE_LIMITS = "general"
): Promise<ApiAuthResult> {
  const endpoint = req.nextUrl.pathname;
  const ip = req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;

  // 1) المفتاح موجود؟
  const token = bearer(req);
  if (!token || !token.startsWith("sk-selena-")) {
    return { ok: false, status: 401, code: "missing_api_key", message: "مطلوب Authorization: Bearer <API key> — أنشئ مفتاحك من صفحة المطوّرين" };
  }

  // 2) المفتاح صالح ونشط وغير منتهي؟
  const keyCheck = await verifyApiKeyDetailed(token);
  if (!keyCheck.ok) {
    if (keyCheck.reason === "expired") {
      return { ok: false, status: 401, code: "expired_api_key", message: "انتهت صلاحية المفتاح — دوّره من صفحة المطوّرين أو أنشئ مفتاح جديد" };
    }
    return { ok: false, status: 401, code: "invalid_api_key", message: "مفتاح API غير صالح أو ملغي" };
  }
  const principal = keyCheck.principal;

  // 3) الـscope؟
  if (!principal.scopes.includes(scope)) {
    void recordKeyEvent(principal.keyId, "denied_scope", ip, endpoint);
    return {
      ok: false, status: 403, code: "insufficient_scope",
      message: `المفتاح ده ماعندوش صلاحية «${scope}» — عدّل الـscopes من صفحة المطوّرين`,
    };
  }

  // 4) الحدود؟
  const rl = API_RATE_LIMITS[kind];
  const verdict = rateLimit(`api:${principal.keyId}:${kind}`, rl.limit, rl.windowMs);
  if (!verdict.ok) {
    void recordKeyEvent(principal.keyId, "denied_rate", ip, endpoint);
    return {
      ok: false, status: 429, code: "rate_limited",
      message: `تجاوزت حد ${rl.limit} طلب/دقيقة للمفتاح ده`,
      retryAfterSec: verdict.retryAfterSec,
    };
  }

  // 5) الهوية والجلسة
  let user: PlatformUser;
  let session: ServiceSession | null = null;
  let cookie = "";
  if (isProdBackend()) {
    const minted = await getServiceSession(token);
    if (!minted.ok) {
      return { ok: false, status: minted.status, code: "session_mint_failed", message: minted.message };
    }
    session = minted.session;
    cookie = minted.session.cookie;
    user = await resolveApiUser(token, minted.session);
    if (!user.authenticated) {
      return { ok: false, status: 401, code: "user_inactive", message: "حساب المالك مش نشط" };
    }
  } else {
    // السندبوكس: هوية المطوّر (نفس سلوك كل مسارات التطوير)
    const { resolveUser } = await import("./auth");
    user = await resolveUser(req);
    if (!user.authenticated) {
      return { ok: false, status: 401, code: "sandbox_no_identity", message: "السندبوكس محتاج جلسة مطوّر" };
    }
  }

  // استخدام مسجّل (fire-and-forget)
  void recordKeyUse(principal.keyId, endpoint);

  return { ok: true, caller: { principal, apiKey: token, user, session, cookie } };
}

/** رد موحد للـHEAD/OPTIONS بدون تسريب. */
export function apiNoStore(res: NextResponse): NextResponse {
  res.headers.set("Cache-Control", "no-store");
  return res;
}

/**
 * طلب فوترة بهوية الـAPI: نفس بوابة الفوترة (reserveBillable) بتقرأ
 * الكوكي من الطلب — هنا بنمرر كوكي الجلسة المسعّكة للمفتاح عشان
 * حصص المنصة والرصيد يتخصموا من نفس نقطة الحقيقة (بلا fail-open).
 */
export function billingReq(caller: ApiCaller): NextRequest {
  return {
    headers: new Headers({
      cookie: caller.cookie || "",
      "x-forwarded-for": "",
    }),
  } as unknown as NextRequest;
}
