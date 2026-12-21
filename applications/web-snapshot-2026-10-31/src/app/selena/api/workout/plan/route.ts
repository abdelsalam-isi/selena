import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";

export const dynamic = "force-dynamic";

// ═══════════════════════════════════════════════════════════════════
// POST /selena/api/workout/plan — إنشاء/تسمية خطة جديدة (نقطة ٥٩):
// الخطة الجديدة بتبقى هي «الحالية» (GET بيرجع أحدث خطة بـupdatedAt).
// الخطط القديمة بتفضل محفوظة في الداتابيز باسم المستخدم.
// ═══════════════════════════════════════════════════════════════════

interface PlanBody {
  title?: string;
}

export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const body = (await req.json().catch(() => ({}))) as PlanBody;
  const title = String(body.title ?? "").trim().slice(0, 120) || "خطة التمارين";

  const plan = await db.workoutPlan.create({ data: { userId: uid, title } });
  return NextResponse.json(
    {
      plan: {
        id: plan.id,
        title: plan.title,
        createdAt: plan.createdAt.toISOString(),
        updatedAt: plan.updatedAt.toISOString(),
        exercises: [],
      },
      messageAr: `الخطة «${plan.title}» اتعملت — فضفها بتمارينك من بنك التمارين`,
    },
    { status: 201 }
  );
}
