import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";

export const dynamic = "force-dynamic";

// ═══════════════════════════════════════════════════════════════════
// PATCH /selena/api/workout/exercise/[id] — تعديل sets/reps/restSec
// (تعديل inline في جدول اليوم) + نقل تمرين ليوم تاني (dayIndex 1-5).
// DELETE — حذف تمرين من الجدول.
// العزل: التمرين بيتجاب مع خطته والملكية بتتحقق قبل أي عملية.
// ═══════════════════════════════════════════════════════════════════

type Params = { params: Promise<{ id: string }> };

async function ownedExercise(req: NextRequest, id: string) {
  const user = await resolveUser(req);
  if (!user.authenticated) return { error: 401 as const };
  const uid = ownerFilterUserId(user);
  if (!uid) return { error: 401 as const };
  const ex = await db.workoutExercise.findUnique({ where: { id }, include: { plan: true } });
  if (!ex || ex.plan.userId !== uid) return { error: 404 as const };
  return { ex };
}

const errResponse = (code: number) =>
  NextResponse.json(
    { error: { code, message: code === 401 ? "سجّل الدخول الأول" : "التمرين مش موجود في خطتك" } },
    { status: code }
  );

const clampInt = (v: unknown, min: number, max: number): number | undefined => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(Math.max(Math.round(n), min), max) : undefined;
};

export async function PATCH(req: NextRequest, { params }: Params) {
  const { id } = await params;
  const owned = await ownedExercise(req, id);
  if ("error" in owned) return errResponse(owned.error ?? 404);
  const ex = owned.ex;

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const data: Record<string, number> = {};
  if (body.sets !== undefined) {
    const v = clampInt(body.sets, 1, 20);
    if (v === undefined) return NextResponse.json({ error: { code: 400, message: "عدد المجموعات غير صالح" } }, { status: 400 });
    data.sets = v;
  }
  if (body.reps !== undefined) {
    const v = clampInt(body.reps, 1, 100);
    if (v === undefined) return NextResponse.json({ error: { code: 400, message: "عدد التكرارات غير صالح" } }, { status: 400 });
    data.reps = v;
  }
  if (body.restSec !== undefined) {
    const v = clampInt(body.restSec, 0, 600);
    if (v === undefined) return NextResponse.json({ error: { code: 400, message: "وقت الراحة غير صالح" } }, { status: 400 });
    data.restSec = v;
  }
  // نقل ليوم تاني (نفس الخطة) — orderInDay بيتحسب آخر اليوم الجديد
  if (body.dayIndex !== undefined) {
    const d = clampInt(body.dayIndex, 1, 5);
    if (d === undefined || d < 1 || d > 5) {
      return NextResponse.json({ error: { code: 400, message: "اليوم لازم يكون من 1 لحد 5" } }, { status: 400 });
    }
    if (d !== ex.dayIndex) {
      const dayMax = await db.workoutExercise.aggregate({
        where: { planId: ex.planId, dayIndex: d },
        _max: { orderInDay: true },
      });
      data.dayIndex = d;
      data.orderInDay = (dayMax._max.orderInDay ?? 0) + 1;
    }
  }
  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: { code: 400, message: "مفيش حقول للتعديل (sets/reps/restSec/dayIndex)" } }, { status: 400 });
  }

  const updated = await db.workoutExercise.update({ where: { id }, data });
  await db.workoutPlan.update({ where: { id: ex.planId }, data: { title: ex.plan.title } });
  return NextResponse.json({
    exercise: {
      id: updated.id,
      dayIndex: updated.dayIndex,
      orderInDay: updated.orderInDay,
      seqId: updated.seqId,
      sets: updated.sets,
      reps: updated.reps,
      restSec: updated.restSec,
    },
    messageAr: "التعديل اتحفظ",
  });
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const { id } = await params;
  const owned = await ownedExercise(req, id);
  if ("error" in owned) return errResponse(owned.error ?? 404);
  const ex = owned.ex;

  await db.workoutExercise.delete({ where: { id } });
  // رتّب ترتيب اليوم من تاني (مكان المحذوف بيتسد) — الترتيب جوه اليوم بس
  const rest = await db.workoutExercise.findMany({
    where: { planId: ex.planId, dayIndex: ex.dayIndex },
    orderBy: { orderInDay: "asc" },
  });
  for (let i = 0; i < rest.length; i++) {
    if (rest[i].orderInDay !== i + 1) {
      await db.workoutExercise.update({ where: { id: rest[i].id }, data: { orderInDay: i + 1 } });
    }
  }
  await db.workoutPlan.update({ where: { id: ex.planId }, data: { title: ex.plan.title } });
  return NextResponse.json({ deleted: true, seqId: ex.seqId, messageAr: `التمرين #${ex.seqId} اتمسح من الجدول` });
}
