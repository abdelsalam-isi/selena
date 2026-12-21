import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { whatsappEntitlement } from "../route";
import { gatewayCall } from "@/lib/selena/gateway";
import { isProdBackend } from "@/lib/selena/llm";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// ═══════════════════════════════════════════════════════════════════
// POST /selena/api/connections/link-code — تدفق الربط الحقيقي (V36-6c).
//
// المشكلة: «اربط واتساب» القديم كان بينادي POST /api/admin/channels/
// whatsapp بـaction=user-link — endpoint أدمني لا يدعم user-link أصلًا
// (بيتطلب access_token…) → مستحيل ينجح لمستخدم عادي، والنتيجة صف
// "pending" محلي وهمي. وتيليجرام كان بيتطلب TELEGRAM_BOT_TOKEN في
// بيئة تطبيق الويب (مش موجودة في الإنتاج) → 503 دائم.
//
// التدفق الحقيقي (نفس صفحة رموز الربط): POST /api/channels/link-code
// (selena_platform.py:1285 — endpoint للمستخدم نفسه، بيفضّل جلسة
// الكوكي) بيرجّع {ok, code, provider, expires_in, deep_link,
// bot_username}. المستخدم بيبعت الكود للبوت/رقم المنصة من تطبيقه
// والربط بيتفع في هرمس فعليًا.
//
// واتساب: استحقاق Pro/Ultra بيتحقق هنا إجباريًا (قاعدة المالك) قبل
// أي نداء. تيليجرام: متاح للكل. السندبوكس: رد معاينة صادق بلا كود
// ملفق.
// ═══════════════════════════════════════════════════════════════════
export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const body = (await req.json().catch(() => ({}))) as { provider?: string };
  const provider = String(body.provider ?? "").trim().toLowerCase();
  if (!["whatsapp", "telegram"].includes(provider)) {
    return NextResponse.json({ error: { code: 400, message: "مزوّد غير معروف" } }, { status: 400 });
  }

  // واتساب: استحقاق الباقة من السيرفر (الطبقة الإجبارية — قاعدة المالك)
  if (provider === "whatsapp") {
    const ent = whatsappEntitlement(user);
    if (!ent.allowed) {
      return NextResponse.json(
        {
          error: {
            code: 403,
            message: ent.reasonAr,
            entitlement: { requiredPlans: ["pro", "ultra"], currentPlan: user.plan },
          },
        },
        { status: 403 }
      );
    }
  }

  // السندبوكس: مفيش بوابة حقيقية — رد معاينة صادق (ممنوع توليد كود محلي)
  if (!isProdBackend()) {
    return NextResponse.json(
      {
        preview: true,
        messageAr:
          "وضع معاينة — إصدار رموز الربط بيتم على سيرفر الإنتاج (POST /api/channels/link-code في هرمس). جرّبه هناك.",
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  // الإنتاج: نداء الـendpoint الحقيقي بجلسة المستخدم نفسه (الكوكي متحوّل)
  try {
    const res = await gatewayCall(
      "dashboard",
      "/api/channels/link-code",
      "POST",
      { provider },
      undefined,
      req.headers.get("cookie") ?? ""
    );
    const d = (res.data ?? {}) as {
      ok?: boolean;
      code?: string;
      provider?: string;
      expires_in?: number;
      deep_link?: string;
      bot_username?: string;
      detail?: string;
    };
    if (!res.ok || !d.ok || !d.code) {
      // رفض حقيقي من هرمس (409 غير مهيأ / 429 كتير / …) — النص كما هو
      const msg = d.detail ?? `بوابة القنوات رجعت ${res.status}`;
      return NextResponse.json(
        { error: { code: res.status, message: msg } },
        { status: res.status, headers: { "Cache-Control": "no-store" } }
      );
    }

    // انعكاس محلي صادق: صف «pending» لحد ما المستخدم يبعت الكود ويتم الربط في هرمس
    const existing = await db.integrationConnection.findFirst({ where: { userId: uid, provider } });
    const data = {
      userId: uid,
      provider,
      status: "pending",
      ...(provider === "whatsapp" ? { phone: null } : { handle: d.bot_username ? `@${d.bot_username}` : null }),
      meta: JSON.stringify({
        environment: "production",
        linkCode: d.code,
        linkExpiresIn: d.expires_in ?? 600,
        deepLink: d.deep_link ?? "",
        issuedAt: new Date().toISOString(),
      }),
      connectedAt: null,
    };
    if (existing) {
      await db.integrationConnection.update({ where: { id: existing.id }, data });
    } else {
      await db.integrationConnection.create({ data });
    }

    return NextResponse.json(
      {
        ok: true,
        code: d.code,
        provider: d.provider ?? provider,
        expires_in: d.expires_in ?? 600,
        deep_link: typeof d.deep_link === "string" ? d.deep_link : "",
        bot_username: typeof d.bot_username === "string" ? d.bot_username : "",
        messageAr: "الكود اتصدر فعليًا — ابعته من تطبيق القناة خلال ١٠ دقايق ليتم الربط.",
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    return NextResponse.json(
      { error: { code: 502, message: (err as Error).message ?? "مفيش اتصال ببوابة القنوات" } },
      { status: 502 }
    );
  }
}
