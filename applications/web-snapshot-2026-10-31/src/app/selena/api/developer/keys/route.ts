// ═══════════════════════════════════════════════════════════════════
// DEVELOPER API KEYS — إدارة مفاتيح الـAPI من صفحة المطوّرين (جلسة
// المستخدم نفسها): قائمة / إنشاء / إلغاء. المفتاح الكامل يظهر مرة
// واحدة عند الإنشاء فقط (الباقي hash في القاعدة).
// ═══════════════════════════════════════════════════════════════════
import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { rateLimit, rateKey, tooMany } from "@/lib/selena/rate-limit";
import { listApiKeys, createApiKey, revokeApiKey, API_SCOPES, isValidScope, type ApiScope } from "@/lib/selena/api-keys";

export const dynamic = "force-dynamic";

const MAX_KEYS_PER_USER = 8;

export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const keys = await listApiKeys(String(uid));
  return NextResponse.json(
    {
      keys,
      total: keys.length,
      maxKeys: MAX_KEYS_PER_USER,
      availableScopes: API_SCOPES,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  // حد إنشاء المفاتيح (حماية انفجار القاعدة)
  const v = rateLimit(`devkeys:${rateKey(req, uid)}`, 10, 60_000);
  if (!v.ok) return tooMany(v);

  const body = (await req.json().catch(() => ({}))) as {
    name?: string;
    scopes?: string[];
    appName?: string;
    expiresInDays?: number;
  };
  const name = String(body.name ?? "").trim().slice(0, 80) || "مفتاح API";
  const requested = Array.isArray(body.scopes)
    ? body.scopes.filter((s): s is ApiScope => isValidScope(String(s))).slice(0, API_SCOPES.length)
    : [];
  const scopes = requested.length ? requested : (["chat", "models", "usage"] as ApiScope[]);
  // صلاحية اختيارية: 1-365 يوم (أي شيء تاني = بدون انتهاء)
  const expiryRaw = Number(body.expiresInDays);
  const expiresInDays =
    Number.isFinite(expiryRaw) && expiryRaw >= 1 && expiryRaw <= 365 ? Math.floor(expiryRaw) : null;

  // حد عدد المفاتيح النشطة
  const existing = await listApiKeys(String(uid));
  if (existing.filter((k) => k.status === "active").length >= MAX_KEYS_PER_USER) {
    return NextResponse.json(
      { error: { code: 409, message: `الحد الأقصى ${MAX_KEYS_PER_USER} مفاتيح نشطة — ألغِ واحد الأول` } },
      { status: 409 }
    );
  }

  const { row, key } = await createApiKey(String(uid), { name, scopes, appName: body.appName ?? null, expiresInDays });
  // المفتاح الكامل يظهر هنا مرة واحدة فقط — بعدها hash في القاعدة فقط
  return NextResponse.json({ key, row, note: "احفظ المفتاح دلوقتي — مش هيتعرض تاني" }, { status: 201 });
}
