import { NextRequest, NextResponse } from "next/server";
import { resolveUser } from "@/lib/selena/auth";
import { gatewayCall } from "@/lib/selena/gateway";
import { isProdBackend } from "@/lib/selena/llm";
import { normalizeProdOrder, type ManualOrder } from "@/lib/selena/payments";

export const dynamic = "force-dynamic";

// GET — طلبات اشتراك المستخدم نفسه + حالة كل طلب + ملاحظة الإدارة
// (أمر المالك: «مع ترك ملاحظه توصله علي حسابه») — على الإنتاج من
// selena-billing /direct/orders/mine، وفي المعاينة من جدول PaymentOrder.
export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }

  if (!isProdBackend()) {
    const { db } = await import("@/lib/db");
    const rows = await db.paymentOrder.findMany({
      where: { userId: user.userId ?? "dev" },
      orderBy: { createdAt: "desc" },
      take: 30,
    });
    const orders: ManualOrder[] = rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      userName: r.userName || user.displayName,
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
    return NextResponse.json({ preview: true, orders });
  }

  const cookie = req.headers.get("cookie") ?? "";
  try {
    const res = await gatewayCall("billing", "/direct/orders/mine", "GET", undefined, undefined, cookie);
    const d = (res.data ?? {}) as { orders?: Record<string, unknown>[] };
    const orders = Array.isArray(d.orders)
      ? d.orders.map((o) => normalizeProdOrder(o))
      : [];
    return NextResponse.json({ preview: false, orders });
  } catch (err) {
    return NextResponse.json(
      { error: { code: 502, message: (err as Error).message ?? "تعذر جلب طلباتك" } },
      { status: 502 }
    );
  }
}
