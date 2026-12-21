// ═══════════════════════════════════════════════════════════════════
// Platform auth — forwards the Selena session cookies to the real
// backend (/api/auth/me + /api/abdelsalam/quota). Sandbox: dev user.
// ═══════════════════════════════════════════════════════════════════
import { NextRequest } from "next/server";
import type { PlatformUser } from "./types";
import { isProdBackend } from "./llm";
import { isPaying } from "./models";

const DEV_USER: PlatformUser = {
  authenticated: true,
  userId: "dev",
  displayName: "المطوّر",
  role: "superadmin",
  plan: "ultra",
  paying: true,
  credits: 100,
  usesLeft: 999,
  dailyLeft: 300,
};

// في السندبوكس: ترقية الباقة بتبقى حقيقية فعلًا (اختبار حقيقي للربط —
// الباقة تتغير والتشكيلة تتفتح قدامك) بدل رسالة «ده شكل تجريبي».
// بتتخزن في جدول Setting عشان تتشارك بين كل الـroutes (مفيش حالة
// مشتركة في الذاكرة بين bundles التطوير).
export async function setDevPlan(plan: string): Promise<void> {
  DEV_USER.plan = plan;
  DEV_USER.paying = plan !== "free" && plan !== "";
  const { db } = await import("@/lib/db");
  await db.setting.upsert({
    where: { key: "dev.plan" },
    update: { value: plan },
    create: { key: "dev.plan", value: plan },
  }).catch(() => undefined);
}

// ═══════════════════════════════════════════════════════════════\n// V28 — عزل المستخدمين في السندبوكس (أمر المالك نقطة ١٠): الهيدرز
// x-selena-user / x-selena-plan بتخلق هويات sandbox مختلفة لاختبار
// العزل الحقيقي (User A vs User B) من غير ما نلمس الإنتاج — دي
// **مفعلة في السندبوكس فقط** (isProdBackend() === false). الإنتاج
// بيستخدم كوكي الجلسة الحقيقية عبر /api/auth/me زي ما هو.
// ═══════════════════════════════════════════════════════════════
export function sandboxUserFromRequest(req: NextRequest): PlatformUser | null {
  if (isProdBackend()) return null; // الإنتاج: الهيدر مالوش أي تأثير
  const overrideUser = req.headers.get("x-selena-user");
  if (!overrideUser) return null;
  const uid = String(overrideUser).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
  if (!uid) return null;
  const planHeader = req.headers.get("x-selena-plan");
  const validPlans = ["free", "plus", "pro", "ultra"];
  const plan = planHeader && validPlans.includes(planHeader) ? planHeader : "free";
  const isAdmin = uid === "dev";
  return {
    authenticated: true,
    userId: uid,
    displayName: isAdmin ? "المطوّر" : `مستخدم ${uid}`,
    role: isAdmin ? "superadmin" : "user",
    plan: uid === "dev" ? "ultra" : plan,
    paying: uid === "dev" ? true : plan === "pro" || plan === "ultra",
    credits: 100,
    usesLeft: 999,
    dailyLeft: 300,
  };
}

async function applyStoredDevPlan(): Promise<void> {
  try {
    const { db } = await import("@/lib/db");
    const row = await db.setting.findUnique({ where: { key: "dev.plan" } });
    if (row?.value) {
      DEV_USER.plan = row.value;
      DEV_USER.paying = row.value !== "free" && row.value !== "";
    }
  } catch {
    // جدول الإعدادات مش جاهز — نستخدم الافتراضي
  }
}

export function forwardCookie(req: NextRequest): string {
  return req.headers.get("cookie") ?? "";
}

function unauthenticatedUser(): PlatformUser {
  return {
    authenticated: false,
    userId: null,
    displayName: "",
    role: "user",
    plan: "free",
    paying: false,
    credits: null,
    usesLeft: null,
    dailyLeft: null,
  };
}

export async function resolveUser(req: NextRequest): Promise<PlatformUser> {
  // PROD-FAIL-CLOSED (2026-10-31، مثبت على الإنتاج): لو بنية الإنتاج
  // نفسها (NODE_ENV=production) فقدت SELENA_BACKEND=prod لأي سبب، كان
  // المسار القديم يعود بمستخدم DEV_USER بصلاحية superadmin بصمت — وهو
  // السبب الجذري وراء سلوك [] في اختبار محلي بلا SELENA_BACKEND=prod.
  // الإصلاح: في بنية إنتاج، غياب SELENA_BACKEND=prod = غير مصادق، أبدًا
  // لا DEV_USER. في بنية غير إنتاج يبقى سلوك السندبوكس كما هو، وفي
  // إنتاج مضبوط (SELENA_BACKEND=prod كما هو مثبت على المضيف) لا يتغير
  // أي سلوك.
  if (process.env.NODE_ENV === "production" && !isProdBackend()) {
    return unauthenticatedUser();
  }
  // V28 — هوية السندبوكس الاختبارية (User A/B/C لاختبار العزل)
  const sandboxOverride = sandboxUserFromRequest(req);
  if (sandboxOverride) return sandboxOverride;
  if (!isProdBackend()) {
    await applyStoredDevPlan();
    return { ...DEV_USER };
  }
  const cookie = forwardCookie(req);
  if (!cookie) {
    return {
      authenticated: false,
      userId: null,
      displayName: "",
      role: "user",
      plan: "free",
      paying: false,
      credits: null,
      usesLeft: null,
      dailyLeft: null,
    };
  }
  try {
    const meRes = await fetch(
      `${process.env.SELENA_API_BASE || "http://127.0.0.1:8000"}/api/auth/me`,
      { headers: { cookie }, cache: "no-store", signal: AbortSignal.timeout(8000) }
    );
    if (!meRes.ok) {
      return {
        authenticated: false,
        userId: null,
        displayName: "",
        role: "user",
        plan: "free",
        paying: false,
        credits: null,
        usesLeft: null,
        dailyLeft: null,
      };
    }
    const me = (await meRes.json()) as {
      user_id?: string;
      display_name?: string;
      role?: string;
      org_id?: string;
    };
    // HERMES-FIRST: نسخ هرمس الأحدث بترجّع org_id بدل role في /api/auth/me
    // (مزوّد selena_users بيحط قيمة الدور نفسها في org_id: user|admin|
    // superadmin). نقبل الشكلين — القديم (role) والجديد (org_id).
    const roleFromHermes =
      me.role ??
      (me.org_id === "admin" || me.org_id === "superadmin" ? me.org_id : "user");
    let plan = "free";
    let credits: number | null = null;
    let usesLeft: number | null = null;
    let dailyLeft: number | null = null;
    try {
      const qRes = await fetch(
        `${process.env.SELENA_API_BASE || "http://127.0.0.1:8000"}/api/abdelsalam/quota`,
        { headers: { cookie }, cache: "no-store", signal: AbortSignal.timeout(8000) }
      );
      if (qRes.ok) {
        const q = (await qRes.json()) as {
          plan?: string;
          usesLeft?: number;
          daily?: { remaining?: number };
          credits?: { balance?: number };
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
    // backend unreachable → treat as anon (fail-closed)
    return {
      authenticated: false,
      userId: null,
      displayName: "",
      role: "user",
      plan: "free",
      paying: false,
      credits: null,
      usesLeft: null,
      dailyLeft: null,
    };
  }
}

export function anonUser(): PlatformUser {
  return {
    authenticated: false,
    userId: null,
    displayName: "",
    role: "user",
    plan: "free",
    paying: false,
    credits: null,
    usesLeft: null,
    dailyLeft: null,
  };
}

export function ownerFilterUserId(user: PlatformUser): string | null {
  // PROD-FAIL-CLOSED: في بنية إنتاج بلا SELENA_BACKEND=prod لا يوجد
  // مالك افتراضي "dev" أبدًا — إرجاع null يجعل المسارات ترد 401.
  if (process.env.NODE_ENV === "production" && !isProdBackend()) return null;
  // In sandbox every conversation belongs to the requesting identity
  // (dev افتراضيًا — أو هوية الهيدر الاختبارية x-selena-user)
  if (!isProdBackend()) return user.authenticated && user.userId ? user.userId : "dev";
  return user.authenticated ? user.userId : null;
}
