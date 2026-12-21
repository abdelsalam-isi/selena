// POST /selena/api/survey/grant — منح كريدتس يدويًا لمجيب (قرار المالك فقط).
// للإدارة فقط + حد معدل (10 منح/دقيقة لكل مانح). لا منح تلقائي أبدًا،
// ولا تغيير أسعار/حصص/سياسات، ولا عملة جديدة: الوحدة هي كريدتس المنصة
// نفسها (وحدة باقات الفوترة).
//   • في السندبوكس (بلا باك-إند إنتاج): يُسجَّل المنح بحالة
//     applied_local_ledger ويُجمع فورًا في رصيد "كريدتس الاستطلاعات"
//     الخاص بالمستخدم (سلوك النسخة الأصلية، محفوظ للاختبار المحلي).
//   • مع باك-إند إنتاج (FINISH-SURVEY 2026-11-04): المنح يُطبَّق فعلًا
//     في رصيد محفظة الداشبورد عبر API المنح الموجود أصلًا
//     POST /api/abdelsalam/admin/credits/grant (نفس الـAPI الذي يستخدمه
//     تأكيد الـtopup في الفوترة، بكوكي جلسة الأدمن الممرَّر) — بحالة
//     applied_wallet. التحويل: amountCredits × 1e-6 = مبلغ دفتر المحفظة
//     (نفس تحويل الـtopup حرفيًا). فشل الداشبورد = فشل المنح: يُسجَّل
//     بحالة wallet_failed (تدقيق فقط، لا تُجمع) ويُعاد 403/502 — أبدًا
//     لا يُعرض كمنح مُطبَّق. حالة recorded_pending_billing القديمة لم
//     تعد تُنتَج؛ الصفوف القديمة منها (إن وُجدت) تبقى تدقيقًا فقط.
// كل منح مسجَّل: من منح، لمين، كام، إمتى، وعلى أي استطلاع، ومع منح
// المحفظة: رصيد المحفظة قبل/بعد ومبلغ الدفتر.
import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { ensureSurveyTables, isAdminRole, APPLIED_GRANT_STATUSES } from "@/lib/selena/survey-db";
import { rateLimit, rateKey } from "@/lib/selena/rate-limit";
import { isProdBackend } from "@/lib/selena/llm";
import { grantWalletCredits, readWalletBalance } from "@/lib/selena/survey-grant";

export const dynamic = "force-dynamic";

// حد منح الاستطلاع: 10 منح/دقيقة لكل مانح — المنح فعل مالي يدوي نادر،
// فالحد ضيق عمدًا ولا يكسر الاستخدام الطبيعي (منح متتابعة قليلة).
const GRANT_LIMIT = 10;
const GRANT_WINDOW_MS = 60_000;

export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated || !isAdminRole(user.role)) {
    return NextResponse.json({ error: { code: 403, message: "منح الكريدتس للإدارة فقط" } }, { status: 403 });
  }
  const granter = ownerFilterUserId(user);
  const verdict = rateLimit(`survey-grant:${granter ?? "admin"}:${rateKey(req, granter)}`, GRANT_LIMIT, GRANT_WINDOW_MS);
  if (!verdict.ok) {
    return NextResponse.json(
      { error: { code: 429, message: `وصلت حد المنح (${GRANT_LIMIT}/دقيقة) — حاول بعد ${verdict.retryAfterSec} ثانية` } },
      { status: 429, headers: { "Retry-After": String(verdict.retryAfterSec) } },
    );
  }
  await ensureSurveyTables();
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const surveyResponseId = typeof body.surveyResponseId === "string" ? body.surveyResponseId.trim() : "";
  const amountRaw = body.amount;
  const amount =
    typeof amountRaw === "number" && Number.isInteger(amountRaw)
      ? amountRaw
      : typeof amountRaw === "string" && /^\d+$/.test(amountRaw.trim())
        ? Number(amountRaw.trim())
        : NaN;
  const note =
    typeof body.note === "string" ? body.note.replace(/[\x00-\x1f\x7f]/g, " ").trim().slice(0, 500) : null;
  if (!surveyResponseId || !Number.isFinite(amount) || amount < 1 || amount > 10000) {
    return NextResponse.json(
      { error: { code: 400, message: "بيانات المنح مش مظبوطة — اتأكد من المبلغ وحاول تاني" } },
      { status: 400 },
    );
  }
  const target = await db.$queryRawUnsafe<{ id: string; userId: string }[]>(
    `SELECT "id", "userId" FROM "SurveyResponse" WHERE "id" = ? LIMIT 1`,
    surveyResponseId,
  );
  if (!target[0]) {
    return NextResponse.json({ error: { code: 404, message: "الاستطلاع مش موجود" } }, { status: 404 });
  }
  const recipientUserId = target[0].userId;
  const id = randomUUID();

  const insertGrant = async (
    status: string,
    walletBalanceBefore: number | null,
    walletBalanceAfter: number | null,
    ledgerAmount: number | null,
  ) => {
    await db.$executeRawUnsafe(
      `INSERT INTO "SurveyCreditGrant"
        ("id","surveyResponseId","recipientUserId","grantedByUserId","amount","status","note","createdAt","walletBalanceBefore","walletBalanceAfter","ledgerAmount")
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      id,
      surveyResponseId,
      recipientUserId,
      granter ?? "admin",
      amount,
      status,
      note,
      new Date().toISOString(),
      walletBalanceBefore,
      walletBalanceAfter,
      ledgerAmount,
    );
  };

  const appliedTotal = async (): Promise<number> => {
    const totalRows = await db.$queryRawUnsafe<{ total: number | bigint }[]>(
      `SELECT COALESCE(SUM("amount"),0) AS "total" FROM "SurveyCreditGrant"
        WHERE "recipientUserId" = ? AND "status" IN ('${APPLIED_GRANT_STATUSES.join("','")}')`,
      recipientUserId,
    );
    return Number(totalRows[0]?.total ?? 0);
  };

  // ── وضع المحفظة الحقيقي (إنتاج) ──
  if (isProdBackend()) {
    const cookie = req.headers.get("cookie") ?? "";
    const reason = `منحة استطلاع رأي من الإدارة (${amount} كريدت)`;
    const before = await readWalletBalance(cookie, recipientUserId);
    const granted = await grantWalletCredits(cookie, recipientUserId, amount, reason);
    if (!granted.ok) {
      // Fail-closed: لا رصيد تحرّك — سجّل المحاولة كفشل تدقيقي فقط.
      await insertGrant("wallet_failed", before.balance, null, granted.ledgerAmount);
      const status = granted.dashboardStatus === 403 ? 403 : 502;
      return NextResponse.json(
        {
          error: {
            code: status,
            message:
              granted.dashboardStatus === 403
                ? "منح المحفظة يتطلب حساب سوبر أدمن على الداشبورد — لم يُمنح شيء"
                : "تعذّر تطبيق المنح على المحفظة — لم يُمنح شيء، حاول تاني",
            dashboardStatus: granted.dashboardStatus,
            dashboardError: granted.dashboardError,
          },
        },
        { status },
      );
    }
    const after = granted.balance ?? (await readWalletBalance(cookie, recipientUserId)).balance;
    await insertGrant("applied_wallet", before.balance, after, granted.ledgerAmount);
    return NextResponse.json({
      ok: true,
      grant: {
        id,
        surveyResponseId,
        recipientUserId,
        amount,
        status: "applied_wallet",
        note,
        ledgerAmount: granted.ledgerAmount,
        walletBalanceBefore: before.balance,
        walletBalanceAfter: after,
      },
      recipientAppliedTotal: await appliedTotal(),
      wallet: {
        mode: "dashboard_credit_ledger",
        ledgerAmount: granted.ledgerAmount,
        balanceBefore: before.balance,
        balanceAfter: after,
        delta: before.balance != null && after != null ? Math.round((after - before.balance) * 1e6) / 1e6 : null,
      },
    });
  }

  // ── الساندبوكس: السجل المحلي كما كان ──
  await insertGrant("applied_local_ledger", null, null, null);
  return NextResponse.json({
    ok: true,
    grant: { id, surveyResponseId, recipientUserId, amount, status: "applied_local_ledger", note },
    recipientAppliedTotal: await appliedTotal(),
    wallet: null,
  });
}
