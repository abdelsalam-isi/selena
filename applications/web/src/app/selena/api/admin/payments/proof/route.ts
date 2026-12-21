import { NextRequest, NextResponse } from "next/server";
import { resolveUser } from "@/lib/selena/auth";
import { isProdBackend } from "@/lib/selena/llm";

export const dynamic = "force-dynamic";

// GET /selena/api/admin/payments/proof?id=<orderId> — بايتات صورة وصل الدفع
// (أمر المالك: «يرفع وصل ونا ف صفحه الاداره اشوفه»). الإنتاج: بروكسي
// binary-safe من selena-billing /direct/order/proof/:id (بكوكيز الأدمن)؛
// المعاينة: من عمود receiptData. مسموح للأدمن أو صاحب الطلب نفسه.
export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const id = (req.nextUrl.searchParams.get("id") ?? "").trim();
  if (!id || /[^\w.-]/.test(id)) {
    return NextResponse.json({ error: { code: 400, message: "رقم طلب غير صالح" } }, { status: 400 });
  }

  if (!isProdBackend()) {
    const { db } = await import("@/lib/db");
    const row = await db.paymentOrder.findUnique({ where: { id } });
    const isAdmin = user.role === "admin" || user.role === "superadmin";
    if (!row || (!isAdmin && row.userId !== user.userId)) {
      return NextResponse.json({ error: { code: 404, message: "الوصل مش موجود" } }, { status: 404 });
    }
    const m = /^data:(image\/[\w.+-]+);base64,(.+)$/.exec(row.receiptData ?? "");
    if (!m) {
      return NextResponse.json({ error: { code: 404, message: "الوصل مش موجود" } }, { status: 404 });
    }
    const buf = Buffer.from(m[2], "base64");
    return new NextResponse(new Uint8Array(buf), {
      status: 200,
      headers: { "Content-Type": m[1], "Cache-Control": "private, no-store" },
    });
  }

  // الإنتاج — fetch binary مباشر (gatewayCall بيقرأ نص فيبوظ البايتات)
  const base = process.env.SELENA_BILLING_BASE || "http://127.0.0.1:8087";
  try {
    const r = await fetch(
      `${base}/direct/order/proof/${encodeURIComponent(id)}`,
      { headers: { cookie: req.headers.get("cookie") ?? "" }, cache: "no-store", signal: AbortSignal.timeout(15000) }
    );
    if (!r.ok) {
      return NextResponse.json({ error: { code: r.status, message: "الوصل مش موجود" } }, { status: r.status });
    }
    const buf = new Uint8Array(await r.arrayBuffer());
    return new NextResponse(buf, {
      status: 200,
      headers: {
        "Content-Type": r.headers.get("content-type") ?? "image/png",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: { code: 502, message: (err as Error).message ?? "تعذر جلب الوصل" } },
      { status: 502 }
    );
  }
}
