// ═══════════════════════════════════════════════════════════════════
// B5-PATCH (٥) — مسار «إظهار الصفحات للمستخدمين» (Super Admin)
//   GET  : حالة الرؤية الحالية (أي مستخدم موثّق — الواجهة بتفلتر بيها)
//   PUT  : تحديث الحالة (سوبر أدمن بس) — صفحة واحدة أو القائمة كاملة
// الترتيب (§٩): Authentication → Role → Visibility → Route Access
// ═══════════════════════════════════════════════════════════════════
import { NextRequest, NextResponse } from "next/server";
import { resolveUser } from "@/lib/selena/auth";
import { rateLimit, rateKey, tooMany } from "@/lib/selena/rate-limit";
import {
  getHiddenPages,
  setPageHidden,
  setHiddenPages,
  isValidManagedPage,
} from "@/lib/selena/page-visibility";

export const dynamic = "force-dynamic";

async function authed(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return {
      denied: NextResponse.json(
        { error: { code: 401, message: "سجّل الدخول الأول" } },
        { status: 401 }
      ) as NextResponse,
      user: null,
    };
  }
  return { denied: null, user };
}

export async function GET(req: NextRequest) {
  const { denied, user } = await authed(req);
  if (denied) return denied;
  const hidden = await getHiddenPages();
  return NextResponse.json(
    {
      hidden,
      // السوبر أدمن شايف كل حاجة — بتستخدمه الواجهة تعرف تعرض المخفي
      superadmin: user?.role === "superadmin",
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function PUT(req: NextRequest) {
  const { denied, user } = await authed(req);
  if (denied) return denied;
  // §٩ — الرؤية عدّل للسوبر أدمن بس (admin كمان لأ: قرار مالك واحد)
  if (user?.role !== "superadmin") {
    return NextResponse.json(
      { error: { code: 403, message: "التحكم في إظهار الصفحات للسوبر أدمن بس" } },
      { status: 403 }
    );
  }
  const v = rateLimit(`pages-vis:${rateKey(req, user.userId ?? "")}`, 30, 60_000);
  if (!v.ok) return tooMany(v);

  const body = await req.json().catch(() => ({}));
  try {
    let hidden: string[];
    if (typeof body?.pageId === "string") {
      // تبديل صفحة واحدة {pageId, hidden}
      if (!isValidManagedPage(body.pageId)) {
        return NextResponse.json(
          { error: { code: 400, message: "صفحة مش في سجل المنصة" } },
          { status: 400 }
        );
      }
      hidden = await setPageHidden(body.pageId, body.hidden === true);
    } else if (Array.isArray(body?.hidden)) {
      // حفظ جماعي {hidden: [ids]}
      hidden = await setHiddenPages(body.hidden.filter((x: unknown): x is string => typeof x === "string"));
    } else {
      return NextResponse.json(
        { error: { code: 400, message: "جسم الطلب لازم {pageId, hidden} أو {hidden: [...]}" } },
        { status: 400 }
      );
    }
    return NextResponse.json({ hidden, superadmin: true });
  } catch (err) {
    return NextResponse.json(
      { error: { code: 500, message: (err as Error)?.message ?? "فشل تحديث الرؤية" } },
      { status: 500 }
    );
  }
}
