import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import {
  computeNextRun,
  specOf,
  schedulerTick,
  saveScheduledTaskFiles,
  loadScheduledTaskFiles,
  type ScheduledDbLike,
} from "@/lib/selena/scheduler";
import { normalizeScheduledFileIds } from "@/lib/selena/scheduled-context";

export const dynamic = "force-dynamic";

// ═══════════════════════════════════════════════════════════════════
// المهام المجدولة (أمر المالك نقطة ٤) — صفحة/عملية لكل المستخدمين
// مع عزل كامل بالملكية. GET = القايمة · POST = إنشاء · PATCH-style
// عمليات التبديل/التشغيل الفوري في [id]/route.ts.
// ═══════════════════════════════════════════════════════════════════

interface TaskBody {
  name?: string;
  prompt?: string;
  mode?: string;
  scheduleKind?: string;
  intervalMinutes?: number;
  atTime?: string;
  atDays?: string;
  // PROMPT3-FINAL — ملفات مكتبة مختارة للمهمة (اختياري): تُتحقق
  // ملكيتها هنا، وتُحفظ مع المهمة (Setting — بلا ترحيل مخطط)،
  // ويعيد التنفيذ التحقق منها قبل تمريرها لـrunTurn. بلا fileIds:
  // المهمة تعمل بعقد ملفات المالك العام كما قبل — بلا ادعاء اختيار.
  fileIds?: unknown;
}

// GET — قايمة مهام المستخدم (معزولة)
export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const tasks = await db.scheduledTask.findMany({
    where: { userId: uid },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  // اختيار الملفات المحفوظ (مالك فقط — القايمة أصلًا مفلترة بالمالك)
  const filesByTask = new Map<string, string[]>();
  for (const t of tasks) {
    const stored = await loadScheduledTaskFiles(db as unknown as ScheduledDbLike, t.id).catch(() => null);
    if (stored && stored.ownerUserId === uid) filesByTask.set(t.id, stored.fileIds);
  }
  return NextResponse.json(
    {
      tasks: tasks.map((t) => ({
        id: t.id,
        name: t.name,
        prompt: t.prompt,
        mode: t.mode,
        scheduleKind: t.scheduleKind,
        intervalMinutes: t.intervalMinutes,
        atTime: t.atTime,
        atDays: t.atDays,
        enabled: t.enabled,
        lastRunAt: t.lastRunAt?.toISOString() ?? null,
        lastStatus: t.lastStatus,
        lastResult: t.lastResult,
        runCount: t.runCount,
        failCount: t.failCount,
        nextRunAt: t.nextRunAt?.toISOString() ?? null,
        createdAt: t.createdAt.toISOString(),
        fileIds: filesByTask.get(t.id) ?? [],
        sessionUrl: `/selena/?session=${t.id}`,
      })),
      total: tasks.length,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

// POST — إنشاء مهمة جديدة (حقيقية — بتنفذ فعليًا بالوكيل)
export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const body = (await req.json().catch(() => ({}))) as TaskBody;
  const name = String(body.name ?? "").trim().slice(0, 120);
  const prompt = String(body.prompt ?? "").trim().slice(0, 4000);
  if (!name || !prompt) {
    return NextResponse.json(
      { error: { code: 400, message: "الاسم والأمر مطلوبين" } },
      { status: 400 }
    );
  }
  const scheduleKind = ["once", "interval", "daily", "weekly", "monthly"].includes(String(body.scheduleKind))
    ? String(body.scheduleKind)
    : "interval";
  // V34 — «مرة واحدة»: intervalMinutes هنا = تأخير بالدقايق (أو atTime وقت مطلق)
  const intervalMinutes = Math.min(Math.max(Number(body.intervalMinutes) || (scheduleKind === "once" ? 5 : 60), 1), 60 * 24 * 30);
  const atTime = /^\d{1,2}:\d{2}$/.test(String(body.atTime ?? "")) ? String(body.atTime) : null;
  const atDays = String(body.atDays ?? "").slice(0, 40) || null;
  const spec = { kind: scheduleKind as "once", intervalMinutes, atTime, atDays };
  const nextRunAt = computeNextRun(spec);
  if (!nextRunAt) {
    return NextResponse.json(
      { error: { code: 400, message: "الجدولة غير صالحة (الأيام/الوقت)" } },
      { status: 400 }
    );
  }
  // اختيار الملفات: تطبيع ثم تحقق ملكية كل ملف — أي ملف غير موجود
  // أو لمالك آخر يرفض الإنشاء كله (لا حفظ جزئي مبهم).
  const fileIds = normalizeScheduledFileIds(body.fileIds);
  if (Array.isArray(body.fileIds) && body.fileIds.length > 0 && fileIds.length === 0) {
    return NextResponse.json(
      { error: { code: 400, message: "معرّفات الملفات المختارة غير صالحة" } },
      { status: 400 }
    );
  }
  if (fileIds.length) {
    const { getFileForUser } = await import("@/lib/selena/user-files");
    for (const fid of fileIds) {
      const row = await getFileForUser(uid, fid).catch(() => null);
      if (!row) {
        return NextResponse.json(
          { error: { code: 400, message: "ملف مختار غير موجود أو مش بتاعك — المهمة متعملتش" } },
          { status: 400 }
        );
      }
    }
  }
  // PLANS: سقف المهام المجدولة النشطة (3/10/30/100) — قبل الإنشاء.
  if (user.role !== "admin" && user.role !== "superadmin") {
    const { resolveUserPlanId, activeScheduledCount } = await import("@/lib/selena/plan-quota");
    const { planDef, upgradeHint, isUnlimitedWindow } = await import("@/lib/selena/plans");
    const effPlan = await resolveUserPlanId(uid, user.plan);
    // UNLIMITED-OFFER-20261115: سقف المهام النشطة مرفوع داخل النافذة.
    // ملاحظة: مهام أُنشئت في النافذة تبقى بعدها، لكن تشغيلها يُحجب
    // للمجاني بعد النافذة عبر بوابة التشغيل (scheduler run gate).
    const cap = isUnlimitedWindow() ? Number.POSITIVE_INFINITY : planDef(effPlan).scheduledActive;
    let active: number;
    try {
      active = await activeScheduledCount(uid);
    } catch {
      return NextResponse.json(
        { error: { code: 503, type: "quota_unavailable", messageAr: "خدمة الحصص غير متاحة مؤقتًا — لا يمكن بدء إجراء جديد حتى تعود، ولن يخصم منك شيء عن هذه المحاولة. جرّب بعد قليل." } },
        { status: 503 }
      );
    }
    if (active >= cap) {
      const hint = upgradeHint(effPlan);
      return NextResponse.json(
        { error: { code: 403, type: "plan_limit", messageAr: hint
          ? `وصلت حد المهام المجدولة النشطة لباقتك (${active} من ${cap}). أوقف أو احذف مهمة قديمة قبل إنشاء جديدة، أو رقِّ إلى ${hint} من صفحة الاشتراكات.`
          : `وصلت حد المهام المجدولة النشطة لباقتك (${active} من ${cap}). سقوفك هي الأعلى — أوقف أو احذف مهمة قديمة قبل إنشاء جديدة.` } },
        { status: 403 }
      );
    }
  }
  const task = await db.scheduledTask.create({
    data: {
      userId: uid,
      name,
      prompt,
      mode: body.mode === "work" ? "work" : "chat",
      scheduleKind,
      intervalMinutes,
      atTime,
      atDays,
      enabled: true,
      nextRunAt,
    },
  });
  if (fileIds.length) {
    // حفظ الاختيار مع المهمة — لو فشل الحفظ، المهمة نفسها تتمسح
    // بدل مهمة بلا ملفاتها المختارة بصمت (لا نجاح جزئي).
    try {
      await saveScheduledTaskFiles(db as unknown as ScheduledDbLike, task.id, uid, fileIds);
    } catch {
      await db.scheduledTask.delete({ where: { id: task.id } }).catch(() => undefined);
      return NextResponse.json(
        { error: { code: 500, message: "تعذر حفظ اختيار الملفات — المهمة متعملتش، جرّب تاني" } },
        { status: 500 }
      );
    }
  }
  return NextResponse.json(
    {
      task: {
        id: task.id,
        name: task.name,
        enabled: task.enabled,
        nextRunAt: task.nextRunAt?.toISOString() ?? null,
        fileIds,
      },
      messageAr: `المهمة اتعملت — أول تشغيل ${task.nextRunAt?.toLocaleString("ar-EG") ?? ""}`,
    },
    { status: 201 }
  );
}

// PATCH (on collection) — tick يدوي للمحرك (اختبار أن الجدولة بتنفذ)
// AUDIT-C: كان أي مستخدم مسجّل يقدر يطلق tick عامًا ينفّذ مهام كل
// المستخدمين المستحقة (التنفيذ نفسه معزول بالمالك، لكن إطلاقه كان
// بلا حدود إدارية، والمسار المخصص بالنبضة الخارجية محمي أصلًا بسر
// CRON_SECRET). الآن: الإدارة فقط. التشغيل الفوري لمهمة المالك نفسه
// يبقى متاحًا له عبر POST /scheduled-tasks/[id] (Run Now، بتحقق ملكية).
export async function PATCH(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  if (user.role !== "admin" && user.role !== "superadmin") {
    return NextResponse.json({ error: { code: 403, message: "النبضة العامة للمجدول للإدارة بس — لتشغيل مهمتك استخدم «تشغيل فوري» من صفحتها" } }, { status: 403 });
  }
  const r = await schedulerTick();
  return NextResponse.json({ tick: r });
}
