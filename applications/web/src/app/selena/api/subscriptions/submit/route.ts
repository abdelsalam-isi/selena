import { NextRequest, NextResponse } from "next/server";
import { resolveUser } from "@/lib/selena/auth";
import { gatewayCall } from "@/lib/selena/gateway";
import { isProdBackend } from "@/lib/selena/llm";
import { validateDraft, billingErrorAr, PLAN_LABELS } from "@/lib/selena/payments";

export const dynamic = "force-dynamic";

// POST — إرسال طلب اشتراك بالتحويل اليدوي (أمر المالك ٢٥ سبتمبر #٥):
// المستخدم اختار باقة → يكتب رقم الفون + اسم المحوّل + المبلغ + يرفع وصل
// الدفع. الإنتاج: selena-billing ينشئ direct order + يلزق الإثبات.
// المعاينة: صف PaymentOrder بنفس القواعد — تدفق كامل قابل للاختبار.
export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const v = validateDraft(
    body.planId, body.cycle, body.phone, body.senderName, body.amount, body.proofImage,
    body.transferRef
  );
  if (!v.ok) {
    return NextResponse.json({ error: { code: 400, message: v.message } }, { status: 400 });
  }
  const { draft } = v;
  const planNameAr = PLAN_LABELS[draft.planId] ?? draft.planId;

  if (!isProdBackend()) {
    // معاينة — نفس التدفق على جدول PaymentOrder
    const { db } = await import("@/lib/db");
    const row = await db.paymentOrder.create({
      data: {
        userId: user.userId ?? "dev",
        userName: user.displayName || "مستخدم",
        planId: draft.planId,
        planNameAr,
        cycle: draft.cycle,
        phone: draft.phone,
        senderName: draft.senderName,
        amountEgp: draft.amount,
        receiptData: draft.proofImage,
        transferRef: draft.transferRef,
        status: "pending",
      },
    });
    return NextResponse.json({
      ok: true,
      mode: "preview",
      orderId: row.id,
      messageAr: "طلبك وصل للإدارة — هيتم مراجعته وقبوله خلال ٢٤ ساعة",
    });
  }

  // الإنتاج — إنشاء الطلب في selena-billing ثم لزق إثبات الدفع
  const cookie = req.headers.get("cookie") ?? "";
  try {
    const orderRes = await gatewayCall("billing", "/direct/order", "POST", {
      planId: draft.planId,
      cycle: draft.cycle,
    }, undefined, cookie);
    const od = (orderRes.data ?? {}) as Record<string, unknown>;
    const orderId = typeof od.orderId === "string" ? od.orderId : null;
    if (!orderRes.ok || !orderId) {
      return NextResponse.json(
        { error: { code: 502, message: billingErrorAr(od.error, "تعذر إنشاء طلب الاشتراك — جرّب تاني") } },
        { status: 502 }
      );
    }

    const proofRes = await gatewayCall(
      "billing",
      `/direct/order/${encodeURIComponent(orderId)}/submit-proof`,
      "POST",
      {
        senderPhone: draft.phone,
        senderName: draft.senderName,
        amountPaid: draft.amount,
        proofImage: draft.proofImage,
      },
      undefined,
      cookie,
      30000
    );
    const pd = (proofRes.data ?? {}) as Record<string, unknown>;
    if (!proofRes.ok || !pd.ok) {
      // الطلب اتعمل لكن الإثبات فشل — نرجّع رقم الطلب عشان المستخدم يعيد الإرسال
      return NextResponse.json(
        {
          error: {
            code: 502,
            message: billingErrorAr(pd.error, "تعذر رفع وصل الدفع — جرّب تاني"),
          },
          orderId,
        },
        { status: 502 }
      );
    }
    // SUBFIX-20261117 — رقم العملية (اختياري): نقطة /transfer-ref موجودة
    // أصلًا في selena-billing وبتتخزن على الطلب وبتظهر في صفحة الإدارة؛
    // أفضل جهد — فشلها لا يلغي الطلب (الطلب نفسه اتسجل بالإثبات).
    if (draft.transferRef) {
      try {
        await gatewayCall(
          "billing",
          `/direct/order/${encodeURIComponent(orderId)}/transfer-ref`,
          "POST",
          { ref: draft.transferRef },
          undefined,
          cookie,
          10000
        );
      } catch {
        /* best-effort only */
      }
    }
    return NextResponse.json({
      ok: true,
      mode: "prod",
      orderId,
      transferRef: draft.transferRef,
      messageAr: "طلبك وصل للإدارة مع وصل الدفع — هيتم مراجعته وقبوله خلال ٢٤ ساعة",
    });
  } catch (err) {
    return NextResponse.json(
      { error: { code: 502, message: (err as Error).message ?? "تعذر الوصول لخدمة الاشتراك" } },
      { status: 502 }
    );
  }
}
