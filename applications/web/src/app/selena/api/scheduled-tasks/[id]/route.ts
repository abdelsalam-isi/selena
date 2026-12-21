import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import {
  computeNextRun,
  specOf,
  executeScheduledTask,
  saveScheduledTaskFiles,
  clearScheduledTaskFiles,
  type ScheduledDbLike,
} from "@/lib/selena/scheduler";
import { normalizeScheduledFileIds } from "@/lib/selena/scheduled-context";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

type Params = { params: Promise<{ id: string }> };

// ─── عمليات المهمة الواحدة (معزولة بالملكية) ────────────────────────
// PATCH — تعديل / تفعيل / إيقاف · DELETE — حذف · POST — تشغيل فوري

async function ownedTask(req: NextRequest, id: string) {
  const user = await resolveUser(req);
  if (!user.authenticated) return { error: 401 as const };
  const uid = ownerFilterUserId(user);
  if (!uid) return { error: 401 as const };
  const task = await db.scheduledTask.findUnique({ where: { id } });
  if (!task || task.userId !== uid) return { error: 404 as const };
  return { task };
}

export async function PATCH(req: NextRequest, { params }: Params) {
  const { id } = await params;
  const owned = await ownedTask(req, id);
  if ("error" in owned) {
    return NextResponse.json(
      { error: { code: owned.error, message: owned.error === 401 ? "سجّل الدخول الأول" : "المهمة مش موجودة" } },
      { status: owned.error }
    );
  }
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const data: Record<string, unknown> = {};
  if (typeof body.name === "string" && body.name.trim()) data.name = body.name.trim().slice(0, 120);
  if (typeof body.prompt === "string" && body.prompt.trim()) data.prompt = body.prompt.trim().slice(0, 4000);
  if (body.mode === "work" || body.mode === "chat") data.mode = body.mode;
  if (typeof body.scheduleKind === "string" && ["interval", "daily", "weekly", "monthly"].includes(body.scheduleKind)) {
    data.scheduleKind = body.scheduleKind;
  }
  if (Number.isFinite(Number(body.intervalMinutes))) {
    data.intervalMinutes = Math.min(Math.max(Number(body.intervalMinutes), 1), 60 * 24 * 30);
  }
  if (typeof body.atTime === "string") data.atTime = /^\d{1,2}:\d{2}$/.test(body.atTime) ? body.atTime : null;
  if (typeof body.atDays === "string") data.atDays = body.atDays.slice(0, 40) || null;
  if (typeof body.enabled === "boolean") data.enabled = body.enabled;
  // PROMPT3-FINAL — تعديل اختيار الملفات: تحقق ملكية كامل، ثم حفظ؛
  // [] صريح = إفراغ الاختيار. غياب المفتاح = بلا تغيير.
  let newFileIds: string[] | null = null;
  if ("fileIds" in body) {
    newFileIds = normalizeScheduledFileIds(body.fileIds);
    if (Array.isArray(body.fileIds) && body.fileIds.length > 0 && newFileIds.length === 0) {
      return NextResponse.json({ error: { code: 400, message: "معرّفات الملفات المختارة غير صالحة" } }, { status: 400 });
    }
    if (newFileIds.length) {
      const { getFileForUser } = await import("@/lib/selena/user-files");
      for (const fid of newFileIds) {
        const row = await getFileForUser(owned.task.userId, fid).catch(() => null);
        if (!row) {
          return NextResponse.json({ error: { code: 400, message: "ملف مختار غير موجود أو مش بتاعك — التعديل متطبقش" } }, { status: 400 });
        }
      }
    }
  }
  // إعادة حساب القادم بعد أي تعديل جدولة أو تفعيل
  // (V28-fix: تغيير scheduleKind لازم يعدّل kind بتاعة المواصفة — كان بيفضل
  // النوع القديم فـnextRunAt بيتحسب بالجدولة القديمة بعد التعديل)
  const oldSpec = specOf(owned.task);
  const merged = {
    ...oldSpec,
    ...(data as Record<string, unknown>),
    kind: typeof data.scheduleKind === "string" ? data.scheduleKind : oldSpec.kind,
  } as ReturnType<typeof specOf>;
  const next = computeNextRun(merged);
  if (next) data.nextRunAt = next;
  else if (data.enabled === true) return NextResponse.json({ error: { code: 400, message: "الجدولة غير صالحة" } }, { status: 400 });
  const updated = await db.scheduledTask.update({ where: { id }, data });
  if (newFileIds !== null) {
    const dbLike = db as unknown as ScheduledDbLike;
    if (newFileIds.length) {
      await saveScheduledTaskFiles(dbLike, id, owned.task.userId, newFileIds);
    } else {
      await clearScheduledTaskFiles(dbLike, id);
    }
  }
  return NextResponse.json({
    task: {
      id: updated.id,
      name: updated.name,
      enabled: updated.enabled,
      nextRunAt: updated.nextRunAt?.toISOString() ?? null,
      scheduleKind: updated.scheduleKind,
      ...(newFileIds !== null ? { fileIds: newFileIds } : {}),
    },
    messageAr: body.enabled === true ? "المهمة اتفعّلت" : body.enabled === false ? "المهمة اتوقفت" : "المهمة اتعدّلت",
  });
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const { id } = await params;
  const owned = await ownedTask(req, id);
  if ("error" in owned) {
    return NextResponse.json(
      { error: { code: owned.error, message: owned.error === 401 ? "سجّل الدخول الأول" : "المهمة مش موجودة" } },
      { status: owned.error }
    );
  }
  await db.scheduledTask.delete({ where: { id } });
  // اختيار الملفات + تتبّع التشغيلة يُمسحان مع المهمة (Setting)؛
  // جلسة المهمة (سجلها) بتفضل موجودة للتاريخ — بتنمسح مع رسايلها؟
  // لا: نسيبها — سجل التشغيل جزء من بيانات المستخدم
  await clearScheduledTaskFiles(db as unknown as ScheduledDbLike, id);
  await db.setting.delete({ where: { key: `scheduled-task.run.${id}` } }).catch(() => undefined);
  return NextResponse.json({ deleted: true });
}

// POST — تشغيل فوري (Run Now) — بينفذ فعليًا فورًا
export async function POST(req: NextRequest, { params }: Params) {
  const { id } = await params;
  const owned = await ownedTask(req, id);
  if ("error" in owned) {
    return NextResponse.json(
      { error: { code: owned.error, message: owned.error === 401 ? "سجّل الدخول الأول" : "المهمة مش موجودة" } },
      { status: owned.error }
    );
  }
  if (owned.task.lastStatus === "running") {
    return NextResponse.json({ error: { code: 409, message: "المهمة شغالة دلوقتي" } }, { status: 409 });
  }
  const r = await executeScheduledTask(id);
  return NextResponse.json({
    ran: r.ok,
    running: r.running ?? false,
    messageId: r.messageId ?? null,
    error: r.error ?? null,
    messageAr: r.alreadyRunning
      ? "المهمة شغالة أصلًا — التشغيل التاني اترفض بلا تكرار"
      : r.running
        ? "المهمة لسه شغالة في الخلفية (عدّت مهلة الانتظار) — الناتج هيظهر في تفاصيلها أول ما الدور يخلص، والحالة دي مش نجاح"
      : r.ok
        ? "المهمة اتنفذت فعليًا — الناتج محفوظ في جلسة المهمة وفي تفاصيلها"
        : `المهمة رجعت فشل حقيقي: ${r.error ?? "غير معروف"}`,
  });
}
