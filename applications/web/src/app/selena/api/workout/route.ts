import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { ensureWorkoutBank } from "@/lib/selena/workout-bank";

export const dynamic = "force-dynamic";

// ═══════════════════════════════════════════════════════════════════
// بانى الجدول الرياضي (أمر المالك نقاط 58-64) — GET = خطة المستخدم
// الحالية (أحدث خطة) بكل تمارينها + بنك التمارين المزروع seed.
// كل حاجة معزولة بـuserId من resolveUser/ownerFilterUserId.
// ═══════════════════════════════════════════════════════════════════

async function requireUid(req: NextRequest): Promise<string | null> {
  const user = await resolveUser(req);
  if (!user.authenticated) return null;
  return ownerFilterUserId(user);
}

export async function GET(req: NextRequest) {
  const uid = await requireUid(req);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }

  // زرع بنك التمارين (idempotent — مرة واحدة في عمر الداتابيز)
  let bankCount = 0;
  try {
    bankCount = await ensureWorkoutBank();
  } catch (err) {
    console.error("[workout] bank seed failed:", err);
  }

  // أحدث خطة للمستخدم (الحالية) بتمارينها مرتبة باليوم والترتيب
  const plan = await db.workoutPlan.findFirst({
    where: { userId: uid },
    orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
    include: { exercises: { orderBy: [{ dayIndex: "asc" }, { orderInDay: "asc" }] } },
  });

  const bank = await db.workoutBankExercise.findMany({ orderBy: { ord: "asc" } });

  return NextResponse.json(
    {
      plan: plan
        ? {
            id: plan.id,
            title: plan.title,
            createdAt: plan.createdAt.toISOString(),
            updatedAt: plan.updatedAt.toISOString(),
            exercises: plan.exercises.map((e) => ({
              id: e.id,
              dayIndex: e.dayIndex,
              orderInDay: e.orderInDay,
              seqId: e.seqId,
              name: e.name,
              muscle: e.muscle,
              equipment: e.equipment,
              level: e.level,
              sets: e.sets,
              reps: e.reps,
              restSec: e.restSec,
              createdAt: e.createdAt.toISOString(),
            })),
          }
        : null,
      bank: bank.map((b) => ({
        id: b.id,
        name: b.name,
        nameEn: b.nameEn,
        muscle: b.muscle,
        muscleEn: b.muscleEn,
        equipment: b.equipment,
        equipmentEn: b.equipmentEn,
        level: b.level,
        description: b.description,
      })),
      bankCount: bank.length || bankCount,
      maxSeqId: plan ? Math.max(0, ...plan.exercises.map((e) => e.seqId)) : 0,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
