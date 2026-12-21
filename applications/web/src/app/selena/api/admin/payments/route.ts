import { NextRequest, NextResponse } from "next/server";
import { resolveUser } from "@/lib/selena/auth";
import { gatewayCall } from "@/lib/selena/gateway";
import { isProdBackend } from "@/lib/selena/llm";
import { normalizeProdOrder, type ManualOrder } from "@/lib/selena/payments";

export const dynamic = "force-dynamic";

// GET — كل طلبات الاشتراك اليدوية للإدارة (أمر المالك: «ف صفحه الاداره
// اشوفه») — المعلقة الأول ثم آخر المحسومة. الإنتاج: selena-billing
// pending + confirmed مدموجين؛ المعاينة: جدول PaymentOrder.
export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  if (user.role !== "admin" && user.role !== "superadmin") {
    return NextResponse.json({ error: { code: 403, message: "للإدارة فقط" } }, { status: 403 });
  }

  if (!isProdBackend()) {
    const { db } = await import("@/lib/db");
    const rows = await db.paymentOrder.findMany({ orderBy: { createdAt: "desc" }, take: 100 });
    const orders: ManualOrder[] = rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      userName: r.userName || "مستخدم",
      planId: r.planId,
      planNameAr: r.planNameAr || r.planId,
      cycle: r.cycle,
      phone: r.phone,
      senderName: r.senderName,
      amountEgp: r.amountEgp,
      status: (r.status === "approved" || r.status === "rejected" ? r.status : "pending") as ManualOrder["status"],
      adminNote: r.adminNote,
      createdAt: r.createdAt.toISOString(),
      submittedAt: r.createdAt.toISOString(),
      reviewedAt: r.reviewedAt ? r.reviewedAt.toISOString() : null,
      transferRef: r.transferRef ?? null,
      hasProof: Boolean(r.receiptData),
    }));
    orders.sort((a, b) => (a.status === "pending" ? -1 : 0) - (b.status === "pending" ? -1 : 0));
    return NextResponse.json({ preview: true, orders });
  }

  const cookie = req.headers.get("cookie") ?? "";
  try {
    const [pend, conf] = await Promise.all([
      gatewayCall("billing", "/direct/orders/pending", "GET", undefined, undefined, cookie),
      gatewayCall("billing", "/direct/orders/confirmed", "GET", undefined, undefined, cookie),
    ]);
    const pending = ((pend.data ?? {}) as { orders?: Record<string, unknown>[] }).orders ?? [];
    const confirmed = ((conf.data ?? {}) as { orders?: Record<string, unknown>[] }).orders ?? [];
    const orders = [...pending, ...confirmed].map((o) => normalizeProdOrder(o));
    // OFFER-50 — ملخص العرض من الفوترة (مالكة العدّاد) لشارة الإدارة.
    const offer = ((pend.data ?? {}) as { offer?: Record<string, unknown> }).offer
      ?? ((conf.data ?? {}) as { offer?: Record<string, unknown> }).offer
      ?? null;
    return NextResponse.json({ preview: false, orders, offer });
  } catch (err) {
    return NextResponse.json(
      { error: { code: 502, message: (err as Error).message ?? "تعذر جلب طلبات الدفع" } },
      { status: 502 }
    );
  }
}
