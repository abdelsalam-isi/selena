import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { resolveUserPlanId, planUsageSummary } from "@/lib/selena/plan-quota";
import { planDef, upgradeHint } from "@/lib/selena/plans";

export const dynamic = "force-dynamic";

// GET /selena/api/account/plan-usage — باقة المستخدم + استهلاكه
// الحقيقي من العدّاد (بلا محتوى رسائل، بلا أرقام توضيحية).
// DAILY-TOKEN: dailyBudget = الميزانية اليومية المشتركة
// (مستهلَك/سقف/متبقّي + لحظة التجديد)؛ usage = السقوف التقنية
// اليومية فقط (بنفس شكلها القديم لتوافق الواجهة).
export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const planId = await resolveUserPlanId(uid, user.plan);
  const def = planDef(planId);
  const summary = await planUsageSummary(uid, planId);
  return NextResponse.json({
    plan: planId,
    planLabelAr: planId === "free" ? "المجانية" : def.nameAr,
    priceEgp: def.priceEgp,
    upgradeTo: upgradeHint(planId),
    // UNLIMITED-OFFER-20261115: بيانات العرض للواجهة (الشارة) —
    // active داخل النافذة فقط، مع لحظة الانتهاء ونصها العربي.
    // الأرقام (used/budget) تبقى حقيقية دائمًا ولا تُصفَّر.
    unlimited: summary.unlimited,
    dailyBudget: summary.dailyBudget,
    bank: summary.bank,
    usage: summary.usage,
    conversions: summary.conversions,
    rolloverAr: summary.rolloverAr,
  });
}
