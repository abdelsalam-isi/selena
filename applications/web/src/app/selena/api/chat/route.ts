import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { rateLimit, rateKey, tooMany, LIMITS } from "@/lib/selena/rate-limit";
import { reserveBillable, billingDeniedResponse, welcomeRemaining, WELCOME_MESSAGES, type BillableAction } from "@/lib/selena/credits";
import { runTurn } from "@/lib/selena/engine";
import { ensureFilesReadable } from "@/lib/selena/user-files";
import { isProdBackend, THINKING_LEVELS as KNOWN_THINKING, isThinkingLevel, type ThinkingLevel } from "@/lib/selena/llm";
import { effectiveHermesCookie } from "@/lib/selena/hermes-agent";
// Track 5 — multi-message: planModel انتقل لـ turn-dispatch.ts (مطابق
// بايتًا للنسخة الحية)؛ إعادة تصديره من هنا عشان مسارات /api/v1/chat
// (بتستورده من هذا الملف) تفضل شغالة بلا تغيير. تشغيل الدور (فوترة +
// runTurn) مفصول في turn-dispatch.ts؛ الطابور في turn-queue.ts؛ كشف
// التبعية والمسار السريع في multi-message.ts.
import { planModel } from "@/lib/selena/turn-dispatch";
export { planModel } from "@/lib/selena/turn-dispatch";
// PHASE1-FAST (2026-11-10) — المسار السريع عبر Phase 1 (مشترك مع
// /api/v1/chat عبر @/lib/selena/phase1 — مش نسخة تانية).
import { isPhase1Eligible } from "@/lib/selena/phase1-eligibility";
import { exchangePhase1Token, runPhase1Turn } from "@/lib/selena/phase1";
import { enqueueTurn, ensurePump, ensureStaleSweep, hasPendingQueued, newQueueId } from "@/lib/selena/turn-queue";
import { detectDependency, isFastReply, type PriorMessage } from "@/lib/selena/multi-message";
import { fastForbiddenBody } from "@/lib/selena/fast-gate";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

interface ChatBody {
  sessionId?: string | null;
  message?: string;
  content?: string;
  model?: string | null;
  // T5 — مزوّد هيرمس المختار مع الموديل (كتالوج هيرمس الحقيقي)
  modelProvider?: string | null;
  // PARITY-B4 (§1): ثلاث تجارب — chat | fast | work
  mode?: "chat" | "fast" | "work";
  thinking?: string; // V26 — زرار التفكير جوه الصندوق (أي مستخدم)
  attachments?: { name: string; mime: string; dataBase64: string }[];
  // V35 (§8) — ملفات مكتبة مختارة (IDs): نطاق المهمة
  fileIds?: string[];
  // Track 5 — رد صريح على رسالة معينة (threading)
  replyToMessageId?: string | null;
  // TRACK-G (2026-11-18) — إعادة استخدام صف رسالة مستخدم محفوظ أصلًا
  // (دور حي انتهى بلا رد — live-commit كتب الصف؛ يُعاد استخدامه بدل
  // صف مكرر). يُتحقق منه بعد حلّ الجلسة أدناه.
  existingUserMessageId?: string | null;
}

// PARITY-RESET — المستويات الحقيقية الثمانية بتاعة هيرمس (لاhive من llm.ts)
const THINKING_LEVELS: ThinkingLevel[] = KNOWN_THINKING;

// Track 5 (rebase) — planModel يعيش الآن في @/lib/selena/turn-dispatch.ts
// (نفس الكود الحي حرفيًا) ويُعاد تصديره من هنا أعلاه؛ startTurn هناك
// يعكس مقطع التنفيذ الحي (بوابات الفوترة + runTurn) للمضخة.

// POST — يبدأ الدور على السيرفر ويكمل لوحده حتى لو المتصفح اتقفل
export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json(
      { error: { code: 401, message: "سجّل الدخول الأول" } },
      { status: 401 }
    );
  }
  // REWORK C2 (2026-11-15): sweep stale QueuedTurn rows once per process,
  // on the first authenticated chat request after boot — the direct path
  // never calls ensurePump, so the pump hook alone would miss the case
  // where the first post-restart message runs directly (200, no queue).
  ensureStaleSweep();
  // P0.32: حد تطبيقي على إرسال الرسايل (حماية الإنفاق)
  const rlUid = ownerFilterUserId(user);
  const v = rateLimit(`chat:${rateKey(req, rlUid)}`, LIMITS.chat.limit, LIMITS.chat.windowMs);
  if (!v.ok) return tooMany(v);
  // PLANS: فاصل الانتظار أُلغي فعلًا (intervalSec = 0 لكل الباقات —
  // التصميم §ب-1/4). الحماية من الإساءة عبر حد المعدل أعلاه فقط.
  const isAdminUser = user.role === "admin" || user.role === "superadmin";
  // BILLING-INTEGRITY FIX (2026-11-04) — fail-closed: the old
  // .catch(() => 0) turned an unreadable welcome counter into
  // "50 welcome left", skipping the 503 pre-check below entirely.
  // An unreadable counter now blocks before any session/model call.
  let welcomeLeft: number;
  if (isAdminUser) {
    welcomeLeft = 0;
  } else {
    try {
      welcomeLeft = await welcomeRemaining(rlUid ?? "");
    } catch {
      return NextResponse.json(
        { error: { code: 503, type: "quota_unavailable", messageAr: "خدمة الحصص غير متاحة مؤقتًا — لا يمكن بدء إجراء جديد حتى تعود، ولن يُخصم منك شيء عن هذه المحاولة. جرّب بعد قليل." }, quota: { used: 0, limit: 0, source: "local" } },
        { status: 503 }
      );
    }
  }
  const body = (await req.json().catch(() => ({}))) as ChatBody;
  // C4 — fast server-side: mode:"fast" للسوبر أدمن فقط (fail-closed —
  // قبل أي فوترة أو إنشاء جلسة أو دور). إخفاء الواجهة وحده لا يكفي.
  if (body.mode === "fast" && user.role !== "superadmin") {
    return NextResponse.json(fastForbiddenBody(), { status: 403 });
  }
  // PLANS + القرار 5 (ملف بلا نص): نص فارغ مع ملفات مرفقة/مختارة =
  // دور مقبول بموجّه افتراضي ثابت يُعرض كرسالة المستخدم. نص فارغ
  // بلا ملفات يبقى مرفوضًا 400 كما هو.
  const hasFilesEarly =
    (Array.isArray(body.attachments) && body.attachments.length > 0) ||
    (Array.isArray(body.fileIds) && body.fileIds.length > 0);
  let text = String(body.message ?? body.content ?? "").trim();
  if (!text) {
    if (!hasFilesEarly) {
      return NextResponse.json(
        { error: { code: 400, message: "الرسالة فاضية" } },
        { status: 400 }
      );
    }
    text = "لخّص هذا الملف واشرح أهم ما فيه";
  }
  // PARITY-B4 (§1): الوضع بياخد قيمة التجربة نفسها — chat | fast | work
  const mode = body.mode === "work" ? "work" : body.mode === "fast" ? "fast" : "chat";

  const uid = ownerFilterUserId(user);
  // PLANS DAILY-BUDGET pre-check (قبل أي كتابة DB): الميزانية
  // اليومية المشتركة — لا دور عند نفادها، ورسالة الخدمة الصريحة
  // عند فشل العدّاد (fail-closed). لا دور يُنشأ ولا تعليق ولا
  // نجاح كاذب. الترحيب يتجاوز الفحص (يُحسم في reserveBillable).
  // الخصم الفعلي بعد اكتمال الدور في engine.ts (chargeModelUsage)
  // من توكنات المزوّد المبلّغ عنها — لا عدّ رسائل.
  // UNLIMITED-OFFER-20261115: الترحيب يتجاوز الفحص إلا للمجاني بعد
  // النافذة (القطع يشمل رسائل الترحيب)؛ وداخل النافذة pre.unlimited
  // فيُسمح رغم نفاد المتبقّي العددي. بعدها المجاني remaining = 0
  // فيُرفض برسالة الاشتراك أدناه.
  if (!isAdminUser) {
    const { resolveUserPlanId, dailyBudgetRemaining } = await import("@/lib/selena/plan-quota");
    const { combinedOverLimitMessage, isFreeCutoffActive } = await import("@/lib/selena/plans");
    const effPlan = await resolveUserPlanId(uid, user.plan);
    if (welcomeLeft <= 0 || isFreeCutoffActive(effPlan)) {
      const pre = await dailyBudgetRemaining(uid ?? "", effPlan);
      if (pre.unavailable) {
        return NextResponse.json(
          { error: { code: 503, type: "quota_unavailable", messageAr: "خدمة الحصص غير متاحة مؤقتًا — لا يمكن بدء إجراء جديد حتى تعود، ولن يُخصم منك شيء عن هذه المحاولة. جرّب بعد قليل." }, quota: { used: 0, limit: pre.budget, source: "local" } },
          { status: 503 }
        );
      }
      if (!pre.unlimited && pre.remaining <= 0) {
        return NextResponse.json(
          { error: { code: 429, type: "quota_exceeded", messageAr: combinedOverLimitMessage(effPlan, pre.used, pre.budget, pre.bank ?? 0) }, quota: { used: pre.used, limit: pre.budget, remaining: 0, bank: pre.bank ?? 0, bankCap: pre.bankCap ?? 0, source: "local" } },
          { status: 429 }
        );
      }
    }
  }
  // اختيار الموديل: سوبر أدمن → اختياره + مزوّده · غيره → المتاح من
  // كتالوجه أو موديل فئته (مجاني/مدفوع)
  const modelProviderRaw =
    typeof body.modelProvider === "string" && /^[a-z0-9-]{1,40}$/.test(body.modelProvider)
      ? body.modelProvider
      : null;
  const { model, modelProvider, explicit: modelExplicit, switchedToFree } = await planModel(
    user,
    mode,
    typeof body.model === "string" ? body.model : null,
    modelProviderRaw,
    effectiveHermesCookie(req.headers.get("cookie")),
    uid ?? ""
  );

  // مستوى التفكير (زرار التفكير — أي مستخدم)
  const thinking: ThinkingLevel = isThinkingLevel(body.thinking)
    ? body.thinking
    : "none";

  // session: reuse owned or create new
  let sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
  if (sessionId) {
    const session = await db.chatSession.findUnique({ where: { id: sessionId } });
    if (!session || (session.userId ? session.userId !== uid : isProdBackend())) {
      sessionId = "";
    }
  }
  if (!sessionId) {
    const created = await db.chatSession.create({
      data: {
        title: text.replace(/\s+/g, " ").slice(0, 42) || "محادثة جديدة",
        mode,
        userId: uid,
      },
    });
    sessionId = created.id;
  }

  // TRACK-G (2026-11-18): live user-only follow-up — reuse an already
  // saved user row instead of creating a duplicate (live-commit already
  // wrote it; runTurn/runPhase1Turn reuse it via existingUserMessageId).
  // Defensive, same pattern as engine.ts/phase1.ts: must be a user-role
  // row in this same session (session ownership was just enforced
  // above), else ignored and the normal path creates a fresh row.
  let existingUserMessageId: string | null = null;
  if (typeof body.existingUserMessageId === "string" && body.existingUserMessageId) {
    const existing = await db.message
      .findFirst({ where: { id: body.existingUserMessageId, sessionId, role: "user" }, select: { id: true } })
      .catch(() => null);
    if (existing) existingUserMessageId = existing.id;
  }

  // block concurrent turns per session (one streaming turn at a time)
  // ── إصلاح «توقف الـAgent» الجذري رقم ٢: الدور الميت كان بيقفل
  // المحادثة للأبد (409 لكل رسالة) — دلوقتي بيتشافى فورًا والمحادثة
  // بترجع تقبل الرسائل. الحاجز الحقيقي بس (stream حي في الذاكرة).
  // V29: حالة waiting = BACKGROUND ACTIVE — مش حاجز. المستخدم يقدر
  // يبعت مهمة جديدة والمهمة المنتظرة بتكمل لوحدها في الخلفية.
  const streaming = await db.message.findFirst({
    where: { sessionId, role: "assistant", status: "streaming" },
  });
  // P409-20261115 — فجوة الترتيب: بعد ما الدور النشط يخلص وقبل ما
  // المضخة تشغّل اللي بعده، مفيش صف streaming ظاهر — فالرسالة
  // الجديدة كانت بتتخطى الطابور وتشتغل مباشر (وتخلص قبل رسائل
  // أقدم منها — مثبت في staging: الرسالة العاشرة أخدت 200 مباشر
  // وخلصت تالتة). لو فيه طابور مؤجل للمحادثة، لازم تتأجل هي كمان.
  const queuePending = hasPendingQueued(sessionId);
  // TRACK-C-20261118 (D3) — late delivery: a turn that failed with a
  // recovery timeout may have finished on Hermes afterwards (F2: the
  // 38.8-min turn completed 8.8 min after the client gave up). Check
  // BEFORE the new turn starts — and even with no streaming row (the
  // failed row is status failed, not streaming). Best-effort: never
  // blocks the new message.
  try {
    const { deliverLateRecoveredTurns } = await import("@/lib/selena/turn-recovery");
    await deliverLateRecoveredTurns(sessionId, req.headers.get("cookie") ?? "");
  } catch { /* late delivery never blocks the new message */ }
  if (streaming || queuePending) {
    const { healStuckStreams } = await import("@/lib/selena/turn-recovery");
    if (streaming) await healStuckStreams(sessionId);
    const stillStreaming = await db.message.findFirst({
      where: { sessionId, role: "assistant", status: "streaming" },
    });
    if (stillStreaming || queuePending) {
      // Track 5 — multi-message: دور نشط → الطابور (202) بدل 409.
      // P409: طابور مؤجل موجود → الطابور برضه (202) بدل التخطي.
      // ملاحظة ترتيب (مقصودة — نفس ترتيب النسخة الحية): فحص الميزانية
      // اليومية + planModel أعلاه يشتغلان قبل الفرع ده، فالرسالة
      // المؤجلة تخضع لهما كما تخضع لهما الرسالة الفورية؛ الفوترة
      // نفسها (reserveBillable) لا تُحجز إلا وقت التشغيل في المضخة.
      // replyTo لازم تكون رسالة من نفس المحادثة (وإلا تُتجاهل — بلا
      // كشف ملكية: نفس الرد للموجود/غير الموجود خارج الجلسة).
      let replyTo: string | null = null;
      if (typeof body.replyToMessageId === "string" && body.replyToMessageId) {
        const target = await db.message
          .findFirst({ where: { id: body.replyToMessageId, sessionId }, select: { id: true } })
          .catch(() => null);
        if (target) replyTo = target.id;
      }
      const priorRows = await db.message
        .findMany({
          where: { sessionId },
          orderBy: { createdAt: "asc" },
          take: 20,
          select: { id: true, role: true, content: true },
        })
        .catch(() => [] as { id: string; role: string; content: string }[]);
      const prior: PriorMessage[] = priorRows
        .slice(-20)
        .map((m) => ({
          id: m.id,
          role: m.role === "assistant" ? ("assistant" as const) : ("user" as const),
          content: String(m.content ?? "").slice(0, 2000),
        }));
      const dep = detectDependency(text, prior, replyTo);
      const hasAttachments = Array.isArray(body.attachments) && body.attachments.length > 0;
      const hasLibraryFiles = Array.isArray(body.fileIds) && body.fileIds.length > 0;
      const fast = isFastReply(text, { mode, hasAttachments, hasLibraryFiles });
      // القصيرة المستقلة تشتغل على مسار fast (نداء واحد — سياق خفيف)
      // حتى وهي مؤجلة؛ الطويلة/الشغل يبقوا على وضعهم.
      const effectiveMode = fast.fast ? "fast" : mode;
      // MMWAIT-20261115 — الحفظ عند الإدخال: صف رسالة المستخدم
      // (status "queued" — الواجهة بتعرضه بشارة الانتظار من السيرفر
      // نفسه) + صف QueuedTurn لحالة الطابور، قبل enqueueTurn في
      // الذاكرة. أي فشل هنا بيرجع للسلوك القديم (ذاكرة فقط) مع
      // تحذير في اللوج — الإدخال نفسه مبيتفشلش بسبب الحفظ.
      // REWORK C1 (2026-11-15): الخطان منفصلتان — لو إنشاء صف
      // QueuedTurn فشل بعد نجاح صف المستخدم، userMessageId بيفضل
      // محفوظًا (المضخة بتعيد استخدام صف المستخدم بدل صف مكرر)؛
      // QueuedTurn للتدقيق فقط وغيابه لا يمنع التشغيل. لو إنشاء صف
      // المستخدم نفسه فشل، الـid بيفضل null (ذاكرة فقط).
      // bodyJson بلا مرفقات (base64 مبيتحفظش في DB) — الاستئناف
      // بعد إعادة تشغيل لرسالة بمرفقات محتاج إعادة إرسال (انظر
      // turn-queue.ts). userMessageId بيرجع في الـ202 عشان العميل
      // يربط الرسالة المتفائلة بالصف الحقيقي.
      // TRACK-G: صف محفوظ أصلًا (existingUserMessageId — متابعة دور
      // حي بلا رد) يُعاد استخدامه هنا أيضًا بدل صف مكرر؛ المضخة
      // بتمرّره لـrunTurn/runPhase1Turn كما في المسار المباشر.
      let userMessageId: string | null = existingUserMessageId;
      let queueId = newQueueId();
      if (!userMessageId) {
        try {
          const userRow = await db.message.create({
            data: {
              sessionId,
              role: "user",
              content: text,
              model: model ?? null,
              status: "queued",
              mode: effectiveMode,
              ...(replyTo ? { replyToMessageId: replyTo } : {}),
            },
          });
          userMessageId = userRow.id;
        } catch (err) {
          console.warn(`[mmwait] persist-at-enqueue user row failed, memory-only queue: ${String((err as Error)?.message ?? err).slice(0, 120)}`);
        }
      }
      if (userMessageId) {
        try {
          await db.queuedTurn.create({
            data: {
              id: queueId,
              sessionId,
              userId: uid ?? null,
              userMessageId,
              status: "queued",
              isFast: fast.fast,
              dependsOnJson: JSON.stringify(dep.dependsOnUserMessageIds),
              bodyJson: JSON.stringify({
                message: text,
                mode: effectiveMode,
                origMode: mode,
                thinking: body.thinking ?? null,
                model: body.model ?? null,
                modelProvider: body.modelProvider ?? null,
                replyToMessageId: replyTo ?? null,
                fileIds: Array.isArray(body.fileIds) ? body.fileIds : [],
              }),
              enqueuedAt: new Date(),
            },
          });
        } catch (err) {
          // REWORK C1: keep userMessageId — the pump reuses the user
          // row (engine.ts / phase1.ts existingUserMessageId); the
          // QueuedTurn row is audit-only, its absence must not orphan
          // the user row or duplicate it.
          console.warn(`[mmwait] persist-at-enqueue QueuedTurn failed, user row kept: ${String((err as Error)?.message ?? err).slice(0, 120)}`);
        }
      }
      const { queueId: returnedQueueId, position } = enqueueTurn({
        queueId,
        sessionId,
        user,
        uid,
        cookie: req.headers.get("cookie") ?? "",
        body: { ...body, mode: effectiveMode, origMode: mode, replyToMessageId: replyTo ?? undefined },
        dependsOnUserMessageIds: dep.dependsOnUserMessageIds,
        isFast: fast.fast,
        enqueuedAt: Date.now(),
        userMessageId,
      });
      queueId = returnedQueueId;
      ensurePump(sessionId);
      return NextResponse.json(
        {
          queued: true,
          queueId,
          queuePosition: position,
          sessionId,
          userMessageId,
          dependsOn: dep.dependsOnUserMessageIds,
          dependencyReason: dep.reason,
          isFast: fast.fast,
          fastReason: fast.reason,
        },
        { status: 202 }
      );
    }
  }

  // ═══ FIX-C (نقاط ١٧-١٨): بوابة الفوترة قبل أي تنفيذ ═══
  // authorize(entitlement) → credits(402) → quota(consume ذري 429)
  // النوع: شغل → work · دافع → chat_paid (نفس تقسيم محرك المنصة:
  // paid.chat_per_day=300) · مجاني → chat_free (200/يوم).
  // المستخدم العادي ما بيبعتش موديل بنفسه خالص — planModel بيبعتله
  // موديل فئته (المثبت أدمنيًا)، فالتصنيف على الباقة مش على هوية
  // الموديل (إصلاح misfire: موديل المجانيين المثبت كان بيتقري paidOnly
  // فكان بيرفض المجانين بـ403 غلط).
  const isAdmin = user.role === "admin" || user.role === "superadmin";
  const paidModelChosen = !isAdmin && mode !== "work" && user.paying;
  // PARITY-B4 (§1): fast = نفس حصة الشات (رسالة سريعة عادية — بلا أدوات)
  const action: BillableAction = mode === "work" ? "work" : paidModelChosen ? "chat_paid_model" : "chat";
  // (QUOTA-LOCKS-REMOVAL 2026-11-10 · أمر المالك) — أُلغي سقف عدد
  // مرفقات الدفعة (attachmentsAtOnce 3/5/10/10): الدفعة بلا حد عددي.
  // الباقي الوحيد هو سقف الطلب الواحد (200MB إجمالي المرفقات في
  // الرسالة — نفس حارس الرفع الوحيد): تُقبل المرفقات بالترتيب حتى
  // استنفاد الميزانية، وما زاد عنها يُسقط صامتًا (كما كان فلتر
  // الـ 11MB الصامت قبله) بلا رفض للدور كله.
  const rawAttachments = Array.isArray(body.attachments)
    ? body.attachments.filter((a) => a && typeof a.dataBase64 === "string")
    : [];
  const attachments: typeof rawAttachments = [];
  {
    const UPLOAD_MAX_BYTES = 200 * 1024 * 1024;
    let totalBytes = 0;
    for (const a of rawAttachments) {
      const b = Math.floor((a.dataBase64.length * 3) / 4);
      if (totalBytes + b > UPLOAD_MAX_BYTES) continue;
      totalBytes += b;
      attachments.push(a);
    }
  }
  // V35 (§8) — اختيار ملفات المكتبة صراحةً: نطاق المهمة = الملفات المختارة
  // بس. IDs بيتحقق ملكيتها على السيرفر (getFileForUser) — المستخدم ما
  // يقدرش يحقن ملف مستخدم تاني، والملفات دي هي الوحيدة اللي محتواها
  // وميتاداتا بتدخل سياق المهمة.
  // (QUOTA-LOCKS-REMOVAL 2026-11-10) — أُلغي سقف ملفات المكتبة (8)
  // المنفصل (القرار 5): بلا حد عددي، وميزانية التوكنات هي الحاكم.
  const fileIds = Array.isArray(body.fileIds)
    ? body.fileIds.filter((f) => typeof f === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(f))
    : [];
  const docCount = attachments.filter((a) => !String(a.mime || "").startsWith("image/") && !String(a.mime || "").startsWith("audio/") && !String(a.mime || "").startsWith("video/")).length
    // V35 (§8): ملفات المكتبة المختارة = مستندات في سياق المهمة — نفس
    // حصة المستندات بتتنطبق (عدالة الفوترة مع مسار الرفع).
    + fileIds.length;
  // F1-GATE — جاهزية ملفات المكتبة المختارة قبل أي حجز فوترة:
  // ملف غير موجود أو بايتاته غير قابلة للاسترجاع يُرفض الآن بكود
  // صريح (لا دور يُنشأ، لا فوترة تُستهلك). ملف فشل استخراجه لكن
  // بايتاته موجودة يمرّ (حلقة الدور تنقذه بالبايتات الأصلية)،
  // وملف pending تُحلّه حلقة الدور نفسها بالقراءة التزامنية.
  if (fileIds.length > 0 && uid) {
    const gate = await ensureFilesReadable(uid, fileIds);
    if (!gate.ok) {
      return NextResponse.json(
        {
          error: {
            code: "file_not_ready",
            message: `الملف «${gate.failures[0]?.name ?? "?"}» غير جاهز للدور (${gate.failures[0]?.reason === "file_missing" ? "غير موجود أو غير متاح لهذا الحساب" : "بايتاته غير قابلة للاسترجاع"}) — أعد الرفع أو اختر ملفًا آخر`,
            data: { failures: gate.failures },
          },
        },
        { status: 400 }
      );
    }
  }
  // DAILY-TOKEN REVISION: لا حصة مستندات عدّية بعد اليوم — فهم
  // الملفات يُخصم ضمن توكنات الدور نفسه (engine charge). حجز doc
  // هنا بقي لمحرك المنصة فقط (فحص المنصة + التسوية)، بلا عدّاد
  // باقة عدّي.
  if (docCount > 0) {
    const docReserve = await reserveBillable({ user, req, action: "doc", n: docCount });
    if (!docReserve.ok) {
      const denied = billingDeniedResponse(docReserve);
      return NextResponse.json(denied.body, { status: denied.status });
    }
  }
  const reserve = await reserveBillable({ user, req, action, n: 1 });
  if (!reserve.ok) {
    const denied = billingDeniedResponse(reserve);
    return NextResponse.json(denied.body, { status: denied.status });
  }

  // Track 5 — رد صريح على رسالة معينة: نفس تحقق المسار المؤجل (رسالة
  // من نفس المحادثة وإلا تُتجاهل — بلا كشف ملكية). المسار المباشر كان
  // بيسقط replyToMessageId تمامًا فلا يصل لـrunTurn؛ SURVEY-REPLY-TO-CHAT
  // بيعتمد عليه عشان رد المستخدم على رسالة رد الاستطلاع يرجع لخيطه.
  let replyTo: string | null = null;
  if (typeof body.replyToMessageId === "string" && body.replyToMessageId) {
    const target = await db.message
      .findFirst({ where: { id: body.replyToMessageId, sessionId }, select: { id: true } })
      .catch(() => null);
    if (target) replyTo = target.id;
  }

  // PHASE1-FAST (2026-11-10; SUBSEC-LEAN-WORK 2026-11-15) — المسار
  // السريع عبر Phase 1: شات نصي عادي بس (بلا مرفقات/ملفات/رد/أدوات/
  // تفكير) — MAP §3b. الوضعان chat و work مؤهلان؛ الـwork العادي
  // (بلا نية أدوات) ياخد المسار السريع، وأي حاجة محتاجة أدوات بتفضل
  // على البوابة عبر isPhase1Eligible.
  // التبادل (exchange) فشل → المسار العادي (gateway) بنفس الحجز
  // أعلاه — بلا أي أثر فوترة إضافي. أي فشل بعد بدء الدور يُفشَّل
  // الصف ببطاقة عربية صريحة وبلا إعادة تشغيل صامتة (§3c).
  let phase1Token: string | null = null;
  if ((mode === "chat" || mode === "work") && thinking === "none") {
    const priorRows = await db.message
      .findMany({
        where: { sessionId },
        orderBy: { createdAt: "asc" },
        take: 20,
        select: { id: true, role: true, content: true },
      })
      .catch(() => [] as { id: string; role: string; content: string }[]);
    const priorForPhase1: PriorMessage[] = priorRows
      .slice(-20)
      .map((m) => ({
        id: m.id,
        role: m.role === "assistant" ? ("assistant" as const) : ("user" as const),
        content: String(m.content ?? "").slice(0, 2000),
      }));
    const dep = detectDependency(text, priorForPhase1, replyTo);
    const elig = isPhase1Eligible({
      text,
      mode,
      thinking,
      attachmentCount: attachments.length,
      fileIdCount: fileIds.length,
      hasImage: attachments.some((a) => String(a.mime || "").startsWith("image/")),
      replyToMessageId: replyTo,
      hasDependency: dep.dependsOnUserMessageIds.length > 0,
      botPersona: null,
    });
    if (elig.eligible) {
      phase1Token = await exchangePhase1Token(effectiveHermesCookie(req.headers.get("cookie")));
      if (!phase1Token) {
        console.warn("[phase1] exchange failed — gateway fallback (same reservation, counted)");
      }
    }
  }
  if (phase1Token) {
    // mode is "chat" | "work" here (phase1Token is only set inside the
    // guarded block above); the ternary is for the type checker, which
    // cannot carry the narrowing into this separate block.
    const leanMode: "chat" | "work" = mode === "work" ? "work" : "chat";
    const fastMessageId = await runPhase1Turn({
      sessionId,
      userId: uid,
      userText: text.slice(0, 4000),
      token: phase1Token,
      budgetExempt: reserve.welcome === true || isAdmin,
      mode: leanMode,
      // PHASE1-409 (2026-11-15) — D2: the fast path never received the
      // display name before, so every greeting asked for it. Thread the
      // authenticated session's name + role (resolveAddressName in
      // phase1.ts: superadmin -> "عبدالسلام", real name -> itself).
      displayName: user.displayName ?? null,
      role: user.role ?? null,
      // TRACK-G: reuse a pre-saved user row (live user-only follow-up).
      existingUserMessageId: existingUserMessageId ?? undefined,
    });
    if (reserve.usageId && fastMessageId) {
      await db.creditUsage
        .update({ where: { id: reserve.usageId }, data: { messageId: fastMessageId } })
        .catch(() => undefined);
    }
    return NextResponse.json({
      messageId: fastMessageId,
      sessionId,
      ...(reserve.welcome
        ? { welcome: { total: WELCOME_MESSAGES, remaining: Math.max(0, welcomeLeft - 1) } }
        : {}),
    });
  }

  const assistantMessageId = await runTurn({
    sessionId,
    userText: text.slice(0, 20000),
    model,
    modelProvider, // T5 — مزوّد هيرمس المختار (يشتغل في جسر الوكيل)
    // PARITY-B4-FIX (20261002): الاختيار الصريح بيقود الدور (بيركب كل
    // prompt.submit) — شكوى «بغير الموديل ومش بيتغير» اتحلت من الجذر.
    modelExplicit,
    freeFallback: switchedToFree === true,
    mode,
    thinking,
    // Track 5 — رد صريح على رسالة معينة (نفس تحقق المسار المؤجل).
    replyToMessageId: replyTo ?? undefined,
    // TRACK-G: reuse a pre-saved user row (live user-only follow-up).
    existingUserMessageId: existingUserMessageId ?? undefined,
    cookie: req.headers.get("cookie") ?? "",
    attachments,
    fileIds,
    // DAILY-TOKEN: الدور الترحيبي لا يُخصم من الميزانية (كما كان
    // يتجاوز البوابات)؛ غيره يُخصم بعد اكتماله في engine.ts.
    skipBudgetCharge: reserve.welcome === true,
    userId: uid, // V27 — مالك الأصول لمكتبة المستخدم
    displayName: user.displayName, // NAME-ADDRESS 2026-11-15 — اسم العرض من الجلسة (resolveUser)
    user: {
      // V32 — سياق الفوترة لأدوات الوكيلة: نفس الباقة/الدور/الرصيد اللي
      // اتحقق منه هنا — أدوات الوسائط جوه الدور بتدفع من نفس الحصص
      userId: uid,
      plan: user.plan,
      role: user.role,
      credits: user.credits ?? null,
    },
  });

  // صف الاستخدام بفضل حالة executed مع مرجع الرسالة — التسوية النهائية
  // (succeeded/failed) من حالة الرسالة نفسها في حلقة الـscheduler
  // (settleBillableUsageSweep) — مصدر الحقيقة هو حالة الرسالة.
  if (reserve.usageId && assistantMessageId) {
    await db.creditUsage
      .update({ where: { id: reserve.usageId }, data: { messageId: assistantMessageId } })
      .catch(() => undefined);
  }

  return NextResponse.json({
    messageId: assistantMessageId,
    sessionId,
    // WELCOME-50 — المتبقي للواجهة (شارة الرسايل الترحيبية)
    ...(reserve.welcome
      ? { welcome: { total: WELCOME_MESSAGES, remaining: Math.max(0, welcomeLeft - 1) } }
      : {}),
  });
}
