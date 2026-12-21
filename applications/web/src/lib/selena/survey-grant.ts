// ═══════════════════════════════════════════════════════════════════
// منح كريدتس الاستطلاع إلى رصيد المحفظة الحقيقي (FINISH-SURVEY 2026-11-04).
//
// الحقيقة الصعبة التي كان يخفيها كود الاستطلاع الأصلي: لا يوجد endpoint
// منح في خدمة الفوترة (selena-billing :8087 فيها /plans و/orders وtopup
// فقط)، لكن الداشبورد نفسه يملك أصلًا API منح سوبر-أدمن — وهو نفس الـAPI
// الذي يستخدمه تأكيد الـtopup في الفوترة:
//   POST /api/abdelsalam/admin/credits/grant
//   { user_id, amount, days, reason }  →  { ok, granted, balance }
// وهو يكتب قيد grant في credit_ledger (دفتر المحفظة) + سجل تدقيق أدمن
// (AdminAudit, credits_grant) داخل الداشبورد نفسه. فلا حاجة لاختراع
// endpoint فوترة جديد ولا لخدمة جديدة: القطعة الناقصة كانت الربط من
// مسار منح الاستطلاع في الويب إلى هذا الـAPI الموجود، مع تمرير كوكي
// جلسة الأدمن كما يفعل تأكيد الـtopup بالضبط.
//
// وحدة التحويل (لا أسعار/حصص/سياسات جديدة): نفس تحويل تأكيد الـtopup
// حرفيًا — 1 كريدتس (وحدة باقات الفوترة، مثل باقة 300000) = 1e-6 من
// وحدة دفتر المحفظة. فمنح N كريدتس من صندوق الاستطلاع يرفع رصيد
// المحفظة (credits.balance في /api/abdelsalam/quota) بمقدار N×1e-6
// بالضبط، ويُعاد الرصيد قبل/بعد في الرد ليثبت ذلك. الرد يعرض المبلغين
// معًا (amountCredits بوحدة واجهة الاستطلاع، ledgerAmount بوحدة الدفتر)
// حتى لا يلتبس الرقمان على أحد.
//
// فشل الداشبورد = فشل المنح (fail-closed): لا يُسجَّل المنح كمُطبَّق
// أبدًا إلا بعد رد ok من الداشبورد. أي فشل يُسجَّل بحالة wallet_failed
// (تدقيق فقط، لا تدخل في إجمالي المُطبَّق) ويُعاد كـ 403/502 للمتصل.
// لا منح تلقائي هنا — هذه الدالة لا تُستدعى إلا من مسار المنح اليدوي
// للإدارة بعد قرار صريح من المالك.
// ═══════════════════════════════════════════════════════════════════
import { isProdBackend } from "./llm";

/** تحويل وحدة كريدتس الاستطلاع/الباقات إلى وحدة دفتر المحفظة (نفس تحويل الـtopup). */
export const SURVEY_CREDIT_TO_LEDGER = 1e-6;

export function surveyCreditsToLedger(amountCredits: number): number {
  return Math.round(amountCredits * SURVEY_CREDIT_TO_LEDGER * 1e6) / 1e6;
}

function dashboardBase(): string {
  return process.env.SELENA_API_BASE || "http://127.0.0.1:8000";
}

export type WalletBalanceRead = { ok: boolean; balance: number | null; status: number };

/** قراءة رصيد محفظة مستخدم من الداشبورد (سوبر-أدمن فقط) — best-effort، لا تكسر المنح. */
export async function readWalletBalance(cookie: string, userId: string): Promise<WalletBalanceRead> {
  try {
    const res = await fetch(
      `${dashboardBase()}/api/abdelsalam/admin/credits?user_id=${encodeURIComponent(userId)}`,
      { headers: { cookie }, cache: "no-store", signal: AbortSignal.timeout(8000) },
    );
    if (!res.ok) return { ok: false, balance: null, status: res.status };
    const data = (await res.json().catch(() => ({}))) as { balance?: unknown };
    return {
      ok: typeof data.balance === "number",
      balance: typeof data.balance === "number" ? data.balance : null,
      status: res.status,
    };
  } catch {
    return { ok: false, balance: null, status: 0 };
  }
}

export type WalletGrantResult =
  | {
      ok: true;
      ledgerAmount: number;
      balance: number | null;
      dashboardStatus: number;
    }
  | {
      ok: false;
      ledgerAmount: number;
      balance: null;
      dashboardStatus: number;
      dashboardError: string;
    };

/** منح حقيقي في دفتر محفظة الداشبورد. days=0 → بلا انتهاء (مثل منحة الخطة/الـtopup). */
export async function grantWalletCredits(
  cookie: string,
  userId: string,
  amountCredits: number,
  reason: string,
): Promise<WalletGrantResult> {
  const ledgerAmount = surveyCreditsToLedger(amountCredits);
  try {
    const res = await fetch(`${dashboardBase()}/api/abdelsalam/admin/credits/grant`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({
        user_id: userId,
        amount: ledgerAmount,
        days: 0,
        reason: reason.slice(0, 400),
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: unknown;
      balance?: unknown;
      error?: unknown;
    };
    if (!res.ok || data.ok !== true) {
      return {
        ok: false,
        ledgerAmount,
        balance: null,
        dashboardStatus: res.status,
        dashboardError: typeof data.error === "string" ? data.error.slice(0, 200) : `dashboard status ${res.status}`,
      };
    }
    return {
      ok: true,
      ledgerAmount,
      balance: typeof data.balance === "number" ? data.balance : null,
      dashboardStatus: res.status,
    };
  } catch {
    return {
      ok: false,
      ledgerAmount,
      balance: null,
      dashboardStatus: 0,
      dashboardError: "dashboard unreachable",
    };
  }
}

export function isWalletBackend(): boolean {
  return isProdBackend();
}
