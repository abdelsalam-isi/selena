import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";

export const dynamic = "force-dynamic";

// ═══════════════════════════════════════════════════════════════════
// POST /selena/api/workout/exercise — إضافة تمرين/مجموعة تمارين ليوم
// معين (نقطة ٦٠). seqId (نقطة ٦٣) = أعلى seqId في خطة المستخدم + 1
// — بيكمل من آخر رقم (ممنوع reset من الصفر لو فيه بيانات)، وليه كده
// لو آخر تمرين 7 → الجديد 8، ولو مسحت رقم 2 من [1,2,3] → الجديد 4.
// العزل الكامل: كل حاجة scoped بـuserId من resolveUser/ownerFilterUserId.
// ═══════════════════════════════════════════════════════════════════

interface ExerciseInput {
  bankId?: string;
  name?: string;
  muscle?: string;
  equipment?: string;
  level?: string;
  sets?: number;
  reps?: number;
  restSec?: number;
}

interface AddBody {
  dayIndex?: number;
  planId?: string;
  exercises?: ExerciseInput[];
}

const LEVELS = ["مبتدئ", "متوسط", "متقدم"];
const clampInt = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(Math.max(Math.round(n), min), max) : fallback;
};

export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }

  const body = (await req.json().catch(() => ({}))) as AddBody;
  const dayIndex = Math.round(Number(body.dayIndex));
  if (!Number.isInteger(dayIndex) || dayIndex < 1 || dayIndex > 5) {
    return NextResponse.json(
      { error: { code: 400, message: "اليوم لازم يكون من 1 لحد 5" } },
      { status: 400 }
    );
  }
  const items = Array.isArray(body.exercises) ? body.exercises.slice(0, 20) : [];
  if (items.length === 0) {
    return NextResponse.json(
      { error: { code: 400, message: "اختار تمرين واحد على الأقل من بنك التمارين" } },
      { status: 400 }
    );
  }

  // الخطة الحالية = أحدث خطة للمستخدم (أو اللي طلبها صراحةً لو ملكه)
  let plan = await db.workoutPlan.findFirst({
    where: { userId: uid },
    orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
  });
  if (body.planId) {
    const wanted = await db.workoutPlan.findUnique({ where: { id: String(body.planId) } });
    if (wanted && wanted.userId === uid) plan = wanted;
  }
  if (!plan) {
    plan = await db.workoutPlan.create({ data: { userId: uid, title: "خطة التمارين" } });
  }

  // ترجمة عناصر الإضافة: من البنك (bankId) أو اسم حر — مع تحقق الملكية
  // (البنك عام للكل، فمفيش ملكية — لكن المدخلات بتتقص وتتتحقق)
  const resolved: {
    name: string;
    muscle: string;
    equipment: string;
    level: string;
    sets: number;
    reps: number;
    restSec: number;
  }[] = [];
  for (const item of items) {
    if (item.bankId) {
      const bankEx = await db.workoutBankExercise.findUnique({ where: { id: String(item.bankId) } });
      if (!bankEx) continue; // تم حذفه من البنك — نتخطاه بأمان
      resolved.push({
        name: bankEx.name,
        muscle: bankEx.muscle,
        equipment: bankEx.equipment,
        level: LEVELS.includes(bankEx.level) ? bankEx.level : "متوسط",
        sets: clampInt(item.sets, 1, 20, 3),
        reps: clampInt(item.reps, 1, 100, 10),
        restSec: clampInt(item.restSec, 0, 600, 60),
      });
    } else {
      const name = String(item.name ?? "").trim().slice(0, 120);
      if (!name) continue;
      resolved.push({
        name,
        muscle: String(item.muscle ?? "عام").trim().slice(0, 40) || "عام",
        equipment: String(item.equipment ?? "—").trim().slice(0, 40) || "—",
        level: LEVELS.includes(String(item.level)) ? String(item.level) : "متوسط",
        sets: clampInt(item.sets, 1, 20, 3),
        reps: clampInt(item.reps, 1, 100, 10),
        restSec: clampInt(item.restSec, 0, 600, 60),
      });
    }
  }
  if (resolved.length === 0) {
    return NextResponse.json(
      { error: { code: 400, message: "التمارين المختارة مش موجودة في البنك" } },
      { status: 400 }
    );
  }

  // نقطة ٦٣: الترقيم بيكمل بعد أعلى seqId موجود في خطة المستخدم (كله)
  const maxAgg = await db.workoutExercise.aggregate({
    where: { plan: { userId: uid } },
    _max: { seqId: true },
  });
  let nextSeqId = (maxAgg._max.seqId ?? 0) + 1;

  // ترتيب اليوم بيكمل بعد آخر عنصر في نفس اليوم
  const dayMax = await db.workoutExercise.aggregate({
    where: { planId: plan.id, dayIndex },
    _max: { orderInDay: true },
  });
  let nextOrder = (dayMax._max.orderInDay ?? 0) + 1;

  const created = await db.workoutExercise.createMany({
    data: resolved.map((r) => ({
      planId: plan.id,
      dayIndex,
      orderInDay: nextOrder++,
      seqId: nextSeqId++,
      ...r,
    })),
  });

  // لمسة الخطة (updatedAt) عشان تفضل هي «الحالية»
  await db.workoutPlan.update({ where: { id: plan.id }, data: { title: plan.title } });

  // رجّع الصفوف الجديدة كاملة (بالترقيم الحقيقي) للواجهة
  const rows = await db.workoutExercise.findMany({
    where: { planId: plan.id, dayIndex },
    orderBy: { orderInDay: "asc" },
  });

  return NextResponse.json(
    {
      added: created.count,
      dayIndex,
      planId: plan.id,
      planTitle: plan.title,
      exercises: rows.map((e) => ({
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
      messageAr:
        created.count === 1
          ? "التمرين اتضاف لجدول اليوم"
          : `${created.count} تمارين اتضافوا لجدول اليوم`,
    },
    { status: 201 }
  );
}
