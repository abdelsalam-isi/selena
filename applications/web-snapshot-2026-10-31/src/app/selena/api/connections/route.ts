import { NextRequest, NextResponse } from "next/server";
import { readFileSync } from "fs";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { isProdBackend } from "@/lib/selena/llm";

export const dynamic = "force-dynamic";

// ═══════════════════════════════════════════════════════════════════
// وصلات الحسابات (أمر المالك نقطة ٢/٣) — WhatsApp / Telegram:
//   • الصفحة مرئية لكل المستخدمين (mفيش إخفاء)
//   • WhatsApp Connect = PRO/ULTRA بس — **Backend entitlement check**
//     (حتى لو الطلب اتبعت يدويًا/من عدّل الفرونت — الباك-إند بيرفض)
//   • Telegram = متاح للكل — والحالة الحقيقية (credentials من الأدمن
//     أو الإنتاج — بدون أي fake connection)
// ═══════════════════════════════════════════════════════════════════

const WHATSAPP_MIN_PLANS = new Set(["pro", "ultra"]);

/** فحص الاستحقاق من الباك-إند (نقطة ٢ — الطبقة الإجبارية) */
export function whatsappEntitlement(user: { role: string; plan: string; paying: boolean }): {
  allowed: boolean;
  reasonAr: string;
} {
  // السوبر أدمن له كل حاجة (إدارة المنصة)
  if (user.role === "superadmin" || user.role === "admin") {
    return { allowed: true, reasonAr: "" };
  }
  if (WHATSAPP_MIN_PLANS.has(user.plan.toLowerCase())) {
    return { allowed: true, reasonAr: "" };
  }
  return {
    allowed: false,
    reasonAr:
      user.plan.toLowerCase() === "plus"
        ? "ربط واتساب متاح لباقتي Pro و Ultra — باقتك Plus الحالية أقل من المطلوب. طوّر باقتك من صفحة الاشتراكات لتفعيل الواتساب."
        : "ربط واتساب متاح لباقتي Pro و Ultra. اشترك في Pro أو Ultra من صفحة الاشتراكات لتفعيل الواتساب.",
  };
}

/** حالة خدمة تيليجرام الحقيقية — بدون أي اتصال وهمي
 * V34 — الإنتاج: التوكن الحقيقي عايش في ~/.hermes/.env عند محرك القنوات
 * (مش في بيئة تطبيق الويب) — فحص وجوده من السيرفر نفسه (قراءة محلية
 * بس، من غير أي تسريب للتوكن للعميل). السندبوكس: بيئة الويب زي ما هي. */
function telegramServiceStatus(): {
  available: boolean;
  missing: string[];
  noteAr: string;
} {
  const missing: string[] = [];
  let configured = Boolean(process.env.TELEGRAM_BOT_TOKEN);
  let noteAr = process.env.TELEGRAM_BOT_TOKEN
    ? "Bot token مهيأ — الربط شغال فعليًا."
    : "Bot token بتاع تيليجرام لسه مش مهيأ على السيرفر (TELEGRAM_BOT_TOKEN في إعدادات البيئة) — اتصلة معروضة بحالتها الحقيقية بدون محاكاة.";
  if (!configured) {
    // V34 — فحص المصدر الحقيقي في الإنتاج: هرمس بيقرا التوكن من
    // /home/selena/.hermes/.env (SELENA_TELEGRAM_BOT_TOKEN). وجوده هنا
    // = خدمة تيليجرام شغالة فعليًا حتى لو بيئة الويب نفسها مش شايفاه.
    try {
      const hermesEnv = readFileSync("/home/selena/.hermes/.env", "utf8");
      configured = /^SELENA_TELEGRAM_BOT_TOKEN=.+/m.test(hermesEnv);
      if (configured) {
        noteAr = "خدمة تيليجرام شغالة على المنصة (البوت @selena_agentbot) — اربط حسابك من صفحة ربط القنوات.";
      }
    } catch {
      // الملف مش مقروء (مش الإنتاج أو صلاحيات) — نكمل بالحالة الصادقة
    }
  }
  if (!configured) missing.push("TELEGRAM_BOT_TOKEN");
  return { available: configured, missing, noteAr };
}

// GET — حالة الوصلات للمستخدم (صفحة تظهر للكل)
export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const rows = await db.integrationConnection.findMany({
    where: { userId: uid },
    orderBy: { createdAt: "desc" },
  });
  const wa = rows.find((r) => r.provider === "whatsapp") ?? null;
  const tg = rows.find((r) => r.provider === "telegram") ?? null;
  const waEnt = whatsappEntitlement(user);
  const tgSvc = telegramServiceStatus();
  return NextResponse.json(
    {
      plan: user.plan,
      whatsapp: {
        visible: true, // الصفحة ظاهرة للكل — القفل على الزر بس
        entitlement: {
          allowed: waEnt.allowed,
          reasonAr: waEnt.reasonAr,
          minPlans: ["pro", "ultra"],
        },
        connection: wa
          ? {
              status: wa.status,
              phone: wa.phone,
              connectedAt: wa.connectedAt?.toISOString() ?? null,
              meta: wa.meta ? JSON.parse(wa.meta) : null,
            }
          : null,
      },
      telegram: {
        visible: true,
        service: tgSvc,
        connection: tg
          ? {
              status: tg.status,
              handle: tg.handle,
              connectedAt: tg.connectedAt?.toISOString() ?? null,
              meta: tg.meta ? JSON.parse(tg.meta) : null,
            }
          : null,
      },
      environment: isProdBackend() ? "production" : "sandbox",
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
