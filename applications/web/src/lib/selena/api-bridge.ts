// ═══════════════════════════════════════════════════════════════════
// API-SERVER BRIDGE — سَكّ جلسة هيرمس لمفتاح API (طبقة الخدمة).
//
// المسار (الإنتاج): مفتاح → بلاجن هيرمس selena-apikeys (بلاجن مستخدم
// رسمي في ~/.hermes/plugins — آمن ضد تحديثات هيرمس) → جلسة حقيقية
// بنفس هوية المستخدم (selena_users) → كوكي الجلسة يمر بنفس مسارات
// الإنتاج: /api/auth/me · /api/abdelsalam/quota · ws-ticket → الوكيل.
//
// لا يوجد أي مسار "خاص" هنا: المفتاح بيجيب هوية المستخدم نفسها،
// فالعزل والفوترة والاشتراك كلها مسارات الإنتاج الأصلية حرفيًا.
//
// السندبوكس (بلا داشبورد): هوية المطوّر المحلية — نفس سلوك auth.ts.
// ═══════════════════════════════════════════════════════════════════
import { isProdBackend } from "./llm";
import type { PlatformUser } from "./types";
import { isPaying } from "./models";

const DASH_BASE = () => process.env.SELENA_API_BASE || "http://127.0.0.1:8000";

// ─── كاش الجلسات الممسوكة (مفتاح → جلسة) ─────────────────────────────
interface CachedSession {
  cookie: string;
  userId: string;
  displayName: string;
  role: string;
  expiresAt: number; // ms
  user?: PlatformUser; // resolved (me+quota) مع كاش قصير
  userResolvedAt?: number;
}

const sessionCache = new Map<string, CachedSession>();
const SESSION_TTL_MS = 8 * 60 * 1000; // 8 دقائق — إعادة سَكّ دورية
const USER_TTL_MS = 45 * 1000; // الباقة/الرصيد يتحرك — تحديث كل 45 ثانية

function sweepCache(now: number) {
  for (const [k, v] of sessionCache) {
    if (v.expiresAt < now) sessionCache.delete(k);
  }
}

// ─── سَكّ الجلسة من البلاجن ────────────────────────────────────────────
interface MintResult {
  ok: boolean;
  status: number;
  cookie?: string;
  userId?: string;
  displayName?: string;
  role?: string;
  message?: string;
}

async function mintServiceSession(apiKey: string): Promise<MintResult> {
  try {
    const res = await fetch(`${DASH_BASE()}/api/plugins/selena-apikeys/session`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: "{}",
      signal: AbortSignal.timeout(10000),
      cache: "no-store",
    });
    if (!res.ok) {
      // P0GATE-2E: سجّل حالة البلاجن فقط (بلا مفتاح، بلا كوكي، بلا محتوى رد)
      // — قبل ذلك كان فشل السكّ صامتًا تمامًا في اللوجز.
      console.warn(`[api-bridge] selena-apikeys session mint failed: plugin HTTP ${res.status}`);
      const msg =
        res.status === 401 ? "مفتاح API غير صالح أو ملغي" :
        res.status === 403 ? "الحساب موقوف — اتصل بالدعم" :
        `بوابة الجلسات رجعت ${res.status}`;
      return { ok: false, status: res.status === 401 || res.status === 403 ? res.status : 502, message: msg };
    }
    const j = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      user_id?: string;
      display_name?: string;
      role?: string;
      cookies?: { at?: string; rt?: string; provider?: string };
    };
    if (!j.ok || !j.cookies?.at || !j.user_id) {
      console.warn(`[api-bridge] selena-apikeys session mint failed: plugin returned an incomplete session payload`);
      return { ok: false, status: 502, message: "البلاجن مارجّعش جلسة سليمة" };
    }
    // كوكي الجلسة بنفس الأسماء اللي الداشبورد بيقبلها (متغيرات
    // الأسماء المدعومة كلها — نفس آلية read_session_cookies).
    const parts = [
      `__Host-hermes_session_at=${j.cookies.at}`,
      `__Host-hermes_session_rt=${j.cookies.rt ?? ""}`,
      `__Host-hermes_session_provider=${j.cookies.provider ?? "selena_users"}`,
    ];
    return {
      ok: true,
      status: 200,
      cookie: parts.join("; "),
      userId: j.user_id,
      displayName: j.display_name ?? j.user_id,
      role: j.role ?? "user",
    };
  } catch {
    console.warn(`[api-bridge] selena-apikeys session mint failed: plugin unreachable`);
    return { ok: false, status: 502, message: "تعذر الوصول لبوابة الجلسات" };
  }
}

export interface ServiceSession {
  cookie: string;
  userId: string;
  displayName: string;
  role: string;
}

/** جلسة مسعّكة لمفتاح (مع كاش ٨ دقائق — نفس عمر الاستخدام النمطي). */
export async function getServiceSession(apiKey: string): Promise<
  { ok: true; session: ServiceSession } | { ok: false; status: number; message: string }
> {
  const now = Date.now();
  sweepCache(now);
  const hit = sessionCache.get(apiKey);
  if (hit && hit.expiresAt > now) {
    return { ok: true, session: { cookie: hit.cookie, userId: hit.userId, displayName: hit.displayName, role: hit.role } };
  }
  const minted = await mintServiceSession(apiKey);
  if (!minted.ok) return { ok: false, status: minted.status, message: minted.message ?? "فشل سَكّ الجلسة" };
  sessionCache.set(apiKey, {
    cookie: minted.cookie!,
    userId: minted.userId!,
    displayName: minted.displayName ?? minted.userId!,
    role: minted.role ?? "user",
    expiresAt: now + SESSION_TTL_MS,
  });
  return {
    ok: true,
    session: {
      cookie: minted.cookie!,
      userId: minted.userId!,
      displayName: minted.displayName ?? minted.userId!,
      role: minted.role ?? "user",
    },
  };
}

/** إبطال كاش مفتاح (بعد إلغاء/رفض — فوري). */
export function invalidateServiceSession(apiKey: string): void {
  sessionCache.delete(apiKey);
}

// ─── حلّ هوية المستخدم الكاملة بكوكي الجلسة المسعّكة ──────────────────
// نفس منطق resolveUser في auth.ts بالظبط — بس مصدر الكوكي هو الجلسة
// المسعّكة للمفتاح مش كوكي المتصفح. الباقة والرصيد والحصص من نفس
// نقطة الحقيقة (/api/abdelsalam/quota).
export async function resolveUserWithCookie(cookie: string): Promise<PlatformUser> {
  const empty: PlatformUser = {
    authenticated: false, userId: null, displayName: "", role: "user",
    plan: "free", paying: false, credits: null, usesLeft: null, dailyLeft: null,
  };
  if (!cookie) return empty;
  try {
    const meRes = await fetch(`${DASH_BASE()}/api/auth/me`, {
      headers: { cookie }, cache: "no-store", signal: AbortSignal.timeout(8000),
    });
    if (!meRes.ok) return empty;
    const me = (await meRes.json()) as { user_id?: string; display_name?: string; role?: string; org_id?: string };
    const roleFromHermes =
      me.role ?? (me.org_id === "admin" || me.org_id === "superadmin" ? me.org_id : "user");
    let plan = "free";
    let credits: number | null = null;
    let usesLeft: number | null = null;
    let dailyLeft: number | null = null;
    try {
      const qRes = await fetch(`${DASH_BASE()}/api/abdelsalam/quota`, {
        headers: { cookie }, cache: "no-store", signal: AbortSignal.timeout(8000),
      });
      if (qRes.ok) {
        const q = (await qRes.json()) as {
          plan?: string; usesLeft?: number; daily?: { remaining?: number }; credits?: { balance?: number };
        };
        plan = q.plan ?? "free";
        usesLeft = typeof q.usesLeft === "number" ? q.usesLeft : null;
        dailyLeft = typeof q.daily?.remaining === "number" ? q.daily.remaining : null;
        credits = typeof q.credits?.balance === "number" ? q.credits.balance : null;
      }
    } catch { /* quota optional */ }
    return {
      authenticated: true,
      userId: me.user_id ?? "unknown",
      displayName: me.display_name ?? me.user_id ?? "مستخدم",
      role: roleFromHermes,
      plan,
      paying: isPaying(plan),
      credits,
      usesLeft,
      dailyLeft,
    };
  } catch {
    return empty;
  }
}

/** هوية المستخدم مع كاش قصير (٤٥ ثانية) لكوكي مسعّك. */
export async function resolveApiUser(apiKey: string, session: ServiceSession): Promise<PlatformUser> {
  const now = Date.now();
  const hit = sessionCache.get(apiKey);
  if (hit && hit.userResolvedAt && now - hit.userResolvedAt < USER_TTL_MS && hit.user) {
    return hit.user;
  }
  const user = await resolveUserWithCookie(session.cookie);
  if (hit) {
    hit.user = user;
    hit.userResolvedAt = now;
  }
  return user;
}

export { isProdBackend };
