import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { whatsappEntitlement } from "../route";
import { gatewayCall } from "@/lib/selena/gateway";
import { isProdBackend } from "@/lib/selena/llm";

export const dynamic = "force-dynamic";

// ═══════════════════════════════════════════════════════════════════
// POST /selena/api/connections/connect — تنفيذ الربط (الحقيقي):
//   • WhatsApp: entitlement check من الباك-إند إجباري (PRO/ULTRA) —
//     بيرفض 403 لو الفرونت اتعدّل أو الطلب اتبعت يدوي بباقة أقل.
//     بعد الاستحقاق: بينادي بوابة المنصة الحقيقية (dashboard channels)
//     لإنشاء جلسة اقتران — ولو البوابة مش متاحة بيرجّع خطأ صادق.
//   • Telegram: بيتحقق من الـBot token — لو ناقص بيرجّع الحالة
//     الحقيقية (ممنوع الـfake success).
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
  const body = (await req.json().catch(() => ({}))) as {
    provider?: string;
    phone?: string;
    handle?: string;
  };
  const provider = String(body.provider ?? "");

  // ── WhatsApp — استحقاق الباك-إند (الطبقة الإجبارية) ──
  if (provider === "whatsapp") {
    const ent = whatsappEntitlement(user);
    if (!ent.allowed) {
      // 🔒 الرفض هنا من السيرفر — مهما حصل في الواجهة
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
    const phone = String(body.phone ?? "").trim();
    if (!/^\+?[0-9\s-]{8,20}$/.test(phone)) {
      return NextResponse.json(
        { error: { code: 400, message: "اكتب رقم واتساب صحيح (مع كود الدولة)" } },
        { status: 400 }
      );
    }
    // محاولة الربط الحقيقي عبر بوابة المنصة (الإنتاج)
    let gateway: { ok: boolean; detail?: string; linkCode?: string } = { ok: false };
    if (isProdBackend()) {
      try {
        const res = await gatewayCall(
          "dashboard",
          "/api/admin/channels/whatsapp",
          "POST",
          { action: "user-link", phone, user_id: uid, display_name: user.displayName },
          undefined,
          req.headers.get("cookie") ?? ""
        );
        gateway = {
          ok: res.ok,
          detail: res.ok ? "البوابة قبلت طلب الاقتران" : `البوابة رجعت ${res.status}`,
          linkCode: (res.data as { link_code?: string; code?: string })?.link_code ??
            (res.data as { code?: string })?.code,
        };
      } catch (err) {
        gateway = { ok: false, detail: (err as Error).message?.slice(0, 120) };
      }
    }
    const existing = await db.integrationConnection.findFirst({ where: { userId: uid, provider: "whatsapp" } });
    const data = {
      userId: uid,
      provider: "whatsapp",
      status: gateway.ok ? "connected" : "pending",
      phone,
      meta: JSON.stringify({
        environment: isProdBackend() ? "production" : "sandbox",
        gateway: gateway.detail ?? "البوابة مش متاحة في السندبوكس",
        linkCode: gateway.linkCode ?? null,
      }),
      connectedAt: gateway.ok ? new Date() : null,
    };
    const saved = existing
      ? await db.integrationConnection.update({ where: { id: existing.id }, data })
      : await db.integrationConnection.create({ data });
    return NextResponse.json(
      {
        connection: { id: saved.id, status: saved.status, phone: saved.phone },
        gateway,
        honest: true,
        messageAr: gateway.ok
          ? "الربط اتعمل فعليًا عبر بوابة المنصة."
          : isProdBackend()
            ? `سجلنا رقمك والحالة pending — بوابة الواتساب رجعت: ${gateway.detail ?? "غير متاحة"}.`
            : "في بيئة المعاينة مفيش بوابة واتساب حقيقية — الحالة مسجلة pending بأمانة (مفيش اتصال وهمي).",
      },
      { status: gateway.ok ? 200 : 202 }
    );
  }

  // ── Telegram — الحالة الحقيقية (أي باقة، بس الـcredentials لازم تكون موجودة) ──
  if (provider === "telegram") {
    if (!process.env.TELEGRAM_BOT_TOKEN) {
      return NextResponse.json(
        {
          error: {
            code: 503,
            message:
              "تكامل تيليجرام لسه مش مهيأ على السيرفر (TELEGRAM_BOT_TOKEN ناقص في متغيرات البيئة) — الحالة معروضة حقيقي بدون أي اتصال وهمي.",
            missing: ["TELEGRAM_BOT_TOKEN"],
          },
        },
        { status: 503 }
      );
    }
    const handle = String(body.handle ?? "").trim().replace(/^@/, "");
    if (!/^[a-zA-Z0-9_]{3,64}$/.test(handle)) {
      return NextResponse.json(
        { error: { code: 400, message: "اكتب معرف تيليجرام صحيح (من غير @)" } },
        { status: 400 }
      );
    }
    // تحقق حقيقي من البوت (getMe) قبل أي تسجيل
    let botOk = false;
    let botName = "";
    try {
      const r = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/getMe`, {
        signal: AbortSignal.timeout(8000),
      });
      const j = (await r.json().catch(() => ({}))) as { ok?: boolean; result?: { username?: string } };
      botOk = Boolean(j.ok);
      botName = j.result?.username ?? "";
    } catch {
      botOk = false;
    }
    if (!botOk) {
      return NextResponse.json(
        {
          error: {
            code: 502,
            message: "توكن البوت موجود لكن تيليجرام مش بيرد عليه (getMe فشل) — راجع التوكن في إعدادات البيئة.",
          },
        },
        { status: 502 }
      );
    }
    const existing = await db.integrationConnection.findFirst({ where: { userId: uid, provider: "telegram" } });
    const data = {
      userId: uid,
      provider: "telegram",
      status: "connected",
      handle,
      meta: JSON.stringify({ bot: botName, verifiedVia: "getMe" }),
      connectedAt: new Date(),
    };
    const saved = existing
      ? await db.integrationConnection.update({ where: { id: existing.id }, data })
      : await db.integrationConnection.create({ data });
    return NextResponse.json({
      connection: { id: saved.id, status: saved.status, handle: saved.handle, bot: botName },
      messageAr: `الربط اتعمل فعليًا مع بوت @${botName} — ابعت /start للبوت من حسابك.`,
    });
  }

  return NextResponse.json({ error: { code: 400, message: "مزوّد غير معروف" } }, { status: 400 });
}

// DELETE — فصل الوصلة (ملكية المستخدم)
export async function DELETE(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const body = (await req.json().catch(() => ({}))) as { provider?: string };
  const provider = String(body.provider ?? "");
  if (!["whatsapp", "telegram"].includes(provider)) {
    return NextResponse.json({ error: { code: 400, message: "مزوّد غير معروف" } }, { status: 400 });
  }
  const existing = await db.integrationConnection.findFirst({ where: { userId: uid, provider } });
  if (!existing) {
    return NextResponse.json({ error: { code: 404, message: "مفيش وصلة مزوّد منها" } }, { status: 404 });
  }
  await db.integrationConnection.update({
    where: { id: existing.id },
    data: { status: "disconnected", connectedAt: null, meta: JSON.stringify({ disconnectedAt: new Date().toISOString() }) },
  });
  return NextResponse.json({ disconnected: true, provider });
}
