import { NextRequest, NextResponse } from "next/server";
import { resolveUser, setDevPlan } from "@/lib/selena/auth";
import { gatewayCall } from "@/lib/selena/gateway";
import { isProdBackend } from "@/lib/selena/llm";
import { billingErrorAr } from "@/lib/selena/payments";

export const dynamic = "force-dynamic";

// POST — حسم طلب اشتراك (أمر المالك: «ولما اتاكد منه اقبله او ارفض مع
// ترك ملاحظه توصله علي حسابه») — {orderId, action: "approve"|"reject",
// note?}. الإنتاج: selena-billing confirm/reject (الملاحظة تتخزن على
// الطلب وتوصل المستخدم عبر /direct/orders/mine)؛ القبول بيفعّل
// الاستحقاق الحقيقي (الباقة تتغير فعلاً). المعاينة: نفس الشيء محليًا.
export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated || (user.role !== "admin" && user.role !== "superadmin")) {
    return NextResponse.json({ error: { code: 403, message: "للإدارة فقط" } }, { status: 403 });
  }
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const orderId = String(body.orderId ?? "").trim();
  const action = String(body.action ?? "").trim();
  const note = String(body.note ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 500);
  if (!orderId) {
    return NextResponse.json({ error: { code: 400, message: "رقم الطلب مطلوب" } }, { status: 400 });
  }
  if (action !== "approve" && action !== "reject") {
    return NextResponse.json({ error: { code: 400, message: "الإجراء لازم قبول أو رفض" } }, { status: 400 });
  }

  if (!isProdBackend()) {
    const { db } = await import("@/lib/db");
    const row = await db.paymentOrder.findUnique({ where: { id: orderId } });
    if (!row) {
      return NextResponse.json({ error: { code: 404, message: "الطلب مش موجود" } }, { status: 404 });
    }
    if (row.status !== "pending") {
      return NextResponse.json({ error: { code: 409, message: "الطلب ده اتحسم خلاص" } }, { status: 409 });
    }
    await db.paymentOrder.update({
      where: { id: orderId },
      data: {
        status: action === "approve" ? "approved" : "rejected",
        adminNote: note || null,
        reviewedAt: new Date(),
        reviewedBy: user.userId ?? "admin",
      },
    });
    if (action === "approve") {
      // القبول بيفعّل الباقة فعلًا في المعاينة — زي الإنتاج بالظبط
      await setDevPlan(row.planId);
    }
    return NextResponse.json({
      ok: true,
      mode: "preview",
      orderId,
      state: action === "approve" ? "paid" : "rejected",
      note: note || null,
    });
  }

  const cookie = req.headers.get("cookie") ?? "";
  const path = action === "approve"
    ? `/direct/order/${encodeURIComponent(orderId)}/confirm`
    : `/direct/order/${encodeURIComponent(orderId)}/reject`;
  try {
    const res = await gatewayCall("billing", path, "POST", note ? { note } : {}, undefined, cookie);
    const d = (res.data ?? {}) as Record<string, unknown>;
    if (!res.ok || !d.ok) {
      return NextResponse.json(
        { error: { code: 502, message: billingErrorAr(d.error, "تعذر حسم الطلب — جرّب تاني") } },
        { status: 502 }
      );
    }
    return NextResponse.json({
      ok: true,
      mode: "prod",
      orderId,
      state: action === "approve" ? "paid" : "rejected",
      note: (d.note as string) ?? (note || null),
      entitlement: d.entitlement ?? null,
    });
  } catch (err) {
    return NextResponse.json(
      { error: { code: 502, message: (err as Error).message ?? "تعذر الوصول لخدمة الدفع" } },
      { status: 502 }
    );
  }
}
