// ═══════════════════════════════════════════════════════════════════
// Turn dispatch (Track 5 — six-ideas) — تشغيل دور واحد (فوترة + runTurn).
// REBASED 2026-11-07 على النسخة الحية: planModel مطابق بايتًا للنسخة
// الحية في route.ts (نُقل هنا وتُعاد تصديره من هناك)؛ وstartTurn
// يعكس مقطع التنفيذ الحي حرفيًا (سقف مرفقات 10 + فحص سقف الدفعة
// حسب الباقة + بوابة F1 لجاهزية الملفات + skipBudgetCharge للترحيبي)
// مع تكييفه للمضخة فقط (كوكي نصًا بدل NextRequest + نتيجة مهيكلة).
// يُنادى من مسارين:
//   1) مضخة الطابور (turn-queue) للرسائل المؤجلة — بلا NextRequest،
//      فالكوكي بيتمرر نصًا والفوترة بتاخد req شكلي (headers فقط —
//      reserveBillable/authorizeBillable لا يقرآن من req غير الكوكي).
//   2) (لا شيء آخر — المسار الفوري في POST يبقى مضمّنًا في route.ts
//      كما في النسخة الحية؛ startTurn هنا للطابور فقط.)
// الفحوصات المسبقة الحية (503 لعدّاد ترحيبي غير مقروء + فحص الميزانية
// اليومية قبل إنشاء الجلسة) تبقى في POST فقط — المضخة تعتمد على
// reserveBillable نفسه وقت التشغيل (نفس البوابة، بلا فحص مبكر).
// ═══════════════════════════════════════════════════════════════════
import type { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { reserveBillable, billingDeniedResponse, WELCOME_MESSAGES, type BillableAction } from "@/lib/selena/credits";
import { runTurn } from "@/lib/selena/engine";
import { MODEL_ROSTER } from "@/lib/selena/models";
import { THINKING_LEVELS as KNOWN_THINKING, isThinkingLevel, isOpenAIDirectModel, isRooyaModelId, pinProviderFor, type ThinkingLevel } from "@/lib/selena/llm";
import { effectiveHermesCookie } from "@/lib/selena/hermes-agent";
import { isPhase1Eligible } from "@/lib/selena/phase1-eligibility";
import { exchangePhase1Token, runPhase1Turn } from "@/lib/selena/phase1";
import { detectDependency, type PriorMessage } from "@/lib/selena/multi-message";
import {
  findAvailableCatalogModel,
  getHermesCatalog,
  isCatalogProviderSlug,
  resolveProviderForModel,
} from "@/lib/selena/hermes-catalog";
import type { PlatformUser } from "@/lib/selena/types";

export type ChatMode = "chat" | "fast" | "work";

export interface ChatBodyInput {
  sessionId?: string | null;
  message?: string;
  content?: string;
  model?: string | null;
  modelProvider?: string | null;
  mode?: "chat" | "fast" | "work";
  thinking?: string;
  attachments?: { name: string; mime: string; dataBase64: string }[];
  fileIds?: string[];
  /** Track 5 — رد صريح على رسالة معينة (threading) */
  replyToMessageId?: string | null;
  /**
   * MMWAIT-20261115 — الوضع الأصلي قبل effectiveMode في الطابور
   * (route.ts بيحوّل السريعة لـmode:"fast"). Phase 1 مسموح في
   * chat فقط، فالمضخة بتحتاج الأصل مش الفعّال.
   */
  origMode?: "chat" | "fast" | "work";
}

export interface DispatchInput {
  user: PlatformUser;
  uid: string | null;
  /** كوكي الجلسة (نص خام — يُمرر للفوترة/الجسر فقط، ولا يُسجَّل) */
  cookie: string;
  sessionId: string;
  body: ChatBodyInput;
  /** عدد الرسائل الترحيبية المتبقية (لحساب شارة الواجهة) — 0 = غير ترحيبية */
  welcomeLeft: number;
  /**
   * MMWAIT-20261115 — id صف رسالة مستخدم محفوظ أصلًا عند الإدخال
   * (طابور مؤجل): يُمرَّر لـrunTurn عشان يعيد استخدامه بدل صف مكرر.
   * غيابه = السلوك القديم (إنشاء صف جديد).
   */
  userMessageId?: string | null;
}

export type DispatchResult =
  | { ok: true; messageId: string; sessionId: string; welcome?: { total: number; remaining: number } }
  | { ok: false; status: number; body: unknown };

/** req شكلي للفوترة — لا يقرأ منه غير headers.get("cookie") */
export function cookieOnlyRequest(cookie: string): NextRequest {
  return { headers: new Headers(cookie ? { cookie } : {}) } as unknown as NextRequest;
}

// ── planModel (منقول حرفيًا من route.ts) ───────────────────────────
const THINKING_LEVELS: ThinkingLevel[] = KNOWN_THINKING;

// ── موديلات الفئات (أمر المالك V26): «اقدر اختار موديل معين للمستخدمين
// المجانين… وموديل للناس اللي دافعه — وكدا كدا شات الشغل هيبقي عند
// الاثنين موحد» — الأدمن بيثبت موديل المجانين وموديل المدفوعين،
// والتدوير التلقائي فوول باك (سلسلة الصمود في llm.ts) لو أي موديل وقع.
//
// T5 — المزوّد مع الموديل: السوبر أدمن اختياره الصريح (model +
// modelProvider من كتالوج هيرمس) · المستخدم العادي اختياره لازم يكون
// مدخلًا متاحًا فعلًا في كتالوجه (نفس overlay الـ/models — تحقق
// سيرفر-سايد) وإلا موديل فئته المثبّت (السلوك القديم بالظبط).
export interface PlanModelResult {
  model: string | null;
  modelProvider: string | null;
  // PARITY-B4-FIX (20261002 · شكوى المالك «لما بغير موديل الشات السريع مش
  // بيتغير»): هل الموديل ده اختيار صريح من المستخدم (منتقي الشات) ولا
  // فولباك الفئات؟ الاختيار الصريح لازم يقود الدور فعليًا (بيركب كل
  // prompt.submit كب override لكل دور) — فولباك الفئات بيفضل على افتراضي
  // المسار السريع زي ما هو.
  explicit: boolean;
  // (WORK-CREDIT-FALLBACK 2026-10-06) المستخدم مش دافع (مجاني أو رصيده خلص)
  // → شات الشغل اتحوّل لموديل مجاني + الجسر بيضيف إشعار التحويل.
  switchedToFree?: boolean;
}

export async function planModel(
  user: { role: string; paying: boolean; plan: string },
  // PARITY-B4 (§1): fast بياخد نفس مسار الشات (موديل الفئة — الأدمن
  // هو اللي بيثبت موديل المجانين/المدفوعين؛ الشغل له موديله المنفصل)
  mode: "chat" | "fast" | "work",
  requested: string | null,
  requestedProvider: string | null,
  cookie: string,
  uid: string = ""
): Promise<PlanModelResult> {
  // السوبر أدمن: اختياره الخاص (التشكيلة/المخصصة/أي ID سليم) + المزوّد
  if (user.role === "superadmin") {
    if (typeof requested === "string" && requested) {
      const { getCustomModels } = await import("@/lib/selena/openrouter");
      const custom = await getCustomModels().catch(() => []);
      const entry = MODEL_ROSTER.find((m) => m.id === requested || m.key === requested);
      const customEntry = custom.find((m) => m.id === requested);
      let model: string | null = null;
      if (entry?.id) model = entry.id;
      else if (customEntry) model = customEntry.id;
      else if (/^[a-z0-9][a-z0-9\/.:-]{2,160}$/i.test(requested)) model = requested;
      if (model) {
        // المزوّد: الصريح لو slug صالح من الكتالوج · وإلا محلول من
        // الكتالوج (المزوّد الحالي أولًا) · وإلا التثبيت الافتراضي
        // (openai مباشر / رؤية / openrouter — ROOYA-ONLY 2026-10-19).
        const catalog = await getHermesCatalog(cookie);
        let provider = requestedProvider;
        if (provider && !isCatalogProviderSlug(provider, catalog)) provider = pinProviderFor(model);
        if (!provider) provider = resolveProviderForModel(model, catalog) ?? pinProviderFor(model);
        // ISO-MODELS: جي بي تي مباشر بيفضل openai حتى لو الافتراضي openrouter
        if (isOpenAIDirectModel(model) && provider === "openrouter") provider = "openai";
        // ROOYA-ONLY (أمر المالك): موديل رؤية بيفضل مزوّد رؤية دايمًا
        if (isRooyaModelId(model) && provider === "openrouter") provider = "rooya";
        // V23 (أمر المالك): الموديل اللي السوبر أدمن يختاره لنفسه هو
        // نفسه موديل كل الباقات المدفوعة — بنثبته عشان كل مستخدم
        // دافع ياخده أوتوماتيك من غير ما يختار.
        await db.setting
          .upsert({
            where: { key: "models.paidUser" },
            create: { key: "models.paidUser", value: model },
            update: { value: model },
          })
          .catch(() => undefined);
        return { model, modelProvider: provider, explicit: true };
      }
    }
    return { model: null, modelProvider: null, explicit: false };
  }
  // T5 — المستخدم العادي (والأدمن): الاختيار من كتالوج هيرمس بس لو
  // متاح فعلًا ليه (نفس قواعد التوفّر في /models) — وإلا فولباك الفئات.
  if (requested) {
    const catalog = await getHermesCatalog(cookie);
    if (catalog) {
      const entry = findAvailableCatalogModel(catalog, user, requested, requestedProvider);
      if (entry?.available) {
        return { model: entry.id, modelProvider: entry.provider, explicit: true };
      }
    }
  }
  // شات الشغل موحد للاثنين — موديل الشغل المثبت أو التدوير الذكي
  if (mode === "work") {
    const row = await db.setting.findUnique({ where: { key: "models.workUser" } }).catch(() => null);
    // explicit:false — التعيين مش اختيار المستخدم، بس مسار work بيمرره
    // برضه كل دور (البوابة بتطبقه كب override) عشان الجلسات المفتوحة
    // تتبع التعيين الحالي بدل موديل الإنشاء القديم للأبد.
    // P3 provider pin (restored 20261004 — lost in a later source edit that
    // was never rebuilt): the work model resolves through catalog lookup by
    // model id, and deepseek-v4-flash is carried by MULTIPLE providers — the
    // catalog walk picked nous (portal out of credits -> every work turn 404
    // «requires available credits»). Pin the work branch to the platform's
    // canonical paid-model route: OpenRouter (verified live in P3: provider
    // openrouter -> work turns complete; nous -> 404).
    const workModel = row?.value || null;
    // (WORK-CREDIT-FALLBACK 2026-10-06 · أمر المالك) شات الشغل بياخد الموديل
    // المدفوع اللي المالك محدده للناس الدافعة. اللي مش دافع (مجاني، أو دافع
    // ورصيده خلص فاتحوّل free بالأوتوستوب) → مينفعش ياخد المدفوع: ننزّله على
    // موديل مجاني فورًا + إشعار «تم تحويلك للموديلات المجانية» (بدل ما الموديل
    // المدفوع يرفضه برسالة رصيد إنجليزي مبهمة).
    if (workModel && !user.paying) {
      // (WORK-FIRST-PAID 2026-10-06 · أمر المالك) المجاني: أول مهمة في اليوم
      // على الموديل المدفوع المحدد، وبعدها التدوير الذكي (موديلات مجانية) + إشعار.
      const { localQuotaUsed } = await import("@/lib/selena/credits");
      const usedToday = uid ? await localQuotaUsed(uid, "work").catch(() => 0) : 0;
      // FREE-SAME-MODEL (أمر المالك 2026-10-07): المستخدم المجاني بياخد
      // **نفس موديل المدفوعين** (DeepSeek 4.1 Flash) في كل مرة — مفيش تحويل
      // لموديلات مجانية ضعيفة ولا إشعار «تم تحويلك». الحد:
      // فاصل الرسايل (١٠ دقايق) + الحصة اليومية لـ«الشغل» (quota.local.work).
      void usedToday;
      // ROOYA-ONLY: التثبيت الذكي (رؤية/جي بي تي/أوبنروتر) بدل openrouter الصلب
      return { model: workModel, modelProvider: pinProviderFor(workModel), explicit: false, switchedToFree: false };
    }
    return { model: workModel, modelProvider: workModel ? pinProviderFor(workModel) : null, explicit: false };
  }
  // الشات العادي: موديل المدفوعين (اللي السوبر أدمن اختاره) أو المجانين.
  const key = user.paying ? "models.paidUser" : "models.freeUser";
  const row = await db.setting.findUnique({ where: { key } }).catch(() => null);
  // V23 (أمر المالك): الباقات المجانية بتسحب موديلات مجانية بس
  // (تكلفة صفر) — لو الإعداد فيه موديل مدفوع بنستبدله بمجاني.
  if (!user.paying) {
    // V23 (أمر المالك): لو الأدمن حدّد موديل للمجانين بنفسه → نحترمه زي ما
    // هو (حتى لو مدفوع — هو صاحب القرار). لو مفيش تحديد → نسيب الموديل
    // null عشان «التدوير الذكي» (ModelEntry rotation=1 من صفحة الموديلات)
    // يشتغل زي ما هو شغال أصلًا، بلا أي تدخل مننا.
    const configured = String(row?.value ?? "").trim();
    // PROVIDER-PIN (ROOYA-ONLY): تثبيت ذكي — رؤية أولاً (أمر المالك
    // 2026-10-19)، جي بي تي مباشر، وإلا openrouter (نفس سبب أمر 2026-10-07:
    // منع حل المزوّد على بورتال رصيده خلص).
    if (configured) return { model: configured, modelProvider: pinProviderFor(configured), explicit: false };
    return { model: null, modelProvider: null, explicit: false };
  }
  // PROVIDER-PIN (ROOYA-ONLY): نفس التثبيت الذكي للمدفوعين.
  return { model: row?.value || null, modelProvider: row?.value ? pinProviderFor(row.value) : null, explicit: false };
}

// ── تشغيل دور واحد: فوترة (FIX-C) + runTurn + ربط الاستخدام ────────
// (يعكس مقطع التنفيذ في POST الحي — نفس الترتيب والرسائل والبوابات؛
// الفرق الوحيد: يأخذ sessionId جاهزًا وcookie نصًا بدل NextRequest،
// ويرجع نتيجة مهيكلة بدل NextResponse عشان المضخة تقدر تسجّل.
// الفحوصات المسبقة في POST — 503 العدّاد + فحص الميزانية اليومية —
// لا تتكرر هنا؛ reserveBillable يفرضها وقت التشغيل.)
export async function startTurn(input: DispatchInput): Promise<DispatchResult> {
  const { user, uid, cookie, sessionId } = input;
  const body = input.body;
  const text = String(body.message ?? body.content ?? "").trim();
  if (!text) {
    return { ok: false, status: 400, body: { error: { code: 400, message: "الرسالة فاضية" } } };
  }
  const mode: ChatMode = body.mode === "work" ? "work" : body.mode === "fast" ? "fast" : "chat";

  const modelProviderRaw =
    typeof body.modelProvider === "string" && /^[a-z0-9-]{1,40}$/.test(body.modelProvider)
      ? body.modelProvider
      : null;
  const { model, modelProvider, explicit: modelExplicit, switchedToFree } = await planModel(
    user,
    mode,
    typeof body.model === "string" ? body.model : null,
    modelProviderRaw,
    effectiveHermesCookie(cookie),
    uid ?? ""
  );

  const thinking: ThinkingLevel = isThinkingLevel(body.thinking) ? body.thinking : "none";

  const req = cookieOnlyRequest(cookie);
  const isAdmin = user.role === "admin" || user.role === "superadmin";
  const paidModelChosen = !isAdmin && mode !== "work" && user.paying;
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
  // (QUOTA-LOCKS-REMOVAL 2026-11-10) — أُلغي سقف ملفات المكتبة (8)
  // المنفصل (القرار 5): بلا حد عددي، وميزانية التوكنات هي الحاكم.
  const fileIds = Array.isArray(body.fileIds)
    ? body.fileIds.filter((f) => typeof f === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(f))
    : [];
  const docCount =
    attachments.filter(
      (a) =>
        !String(a.mime || "").startsWith("image/") &&
        !String(a.mime || "").startsWith("audio/") &&
        !String(a.mime || "").startsWith("video/")
    ).length + fileIds.length;
  // F1-GATE (live) — جاهزية ملفات المكتبة المختارة قبل أي حجز فوترة.
  if (fileIds.length > 0 && uid) {
    const { ensureFilesReadable } = await import("./user-files");
    const gate = await ensureFilesReadable(uid, fileIds);
    if (!gate.ok) {
      return {
        ok: false,
        status: 400,
        body: {
          error: {
            code: "file_not_ready",
            message: `الملف «${gate.failures[0]?.name ?? "?"}» غير جاهز للدور (${gate.failures[0]?.reason === "file_missing" ? "غير موجود أو غير متاح لهذا الحساب" : "بايتاته غير قابلة للاسترجاع"}) — أعد الرفع أو اختر ملفًا آخر`,
            data: { failures: gate.failures },
          },
        },
      };
    }
  }
  if (docCount > 0) {
    const docReserve = await reserveBillable({ user, req, action: "doc", n: docCount });
    if (!docReserve.ok) {
      const denied = billingDeniedResponse(docReserve);
      return { ok: false, status: denied.status, body: denied.body };
    }
  }
  const reserve = await reserveBillable({ user, req, action, n: 1 });
  if (!reserve.ok) {
    const denied = billingDeniedResponse(reserve);
    return { ok: false, status: denied.status, body: denied.body };
  }

  // SUBSEC-LEAN-WORK (2026-11-15) — mirror of the PHASE1-FAST block in
  // POST /selena/api/chat: plain chat (chat or work) runs the lean
  // engine; anything else falls through to runTurn/gateway. Same
  // reservation, same billing link, same return shape. The queued
  // path previously had NO fast branch at all — queued plain chat
  // always paid the gateway price.
  if ((mode === "chat" || mode === "work") && thinking === "none") {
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
      const phase1Token = await exchangePhase1Token(effectiveHermesCookie(cookie));
      if (phase1Token) {
        // mode is "chat" | "work" here (the guarded block above); the
        // ternary is for the type checker, which cannot carry the
        // narrowing into this separate block.
        const leanMode: "chat" | "work" = mode === "work" ? "work" : "chat";
        const fastMessageId = await runPhase1Turn({
          sessionId,
          userId: uid,
          userText: text.slice(0, 4000),
          token: phase1Token,
          budgetExempt: reserve.welcome === true || isAdmin,
          mode: leanMode,
          // PHASE1-409 (2026-11-15) — D2: thread the display name + role
          // (see the direct path in route.ts); the pump's PlatformUser
          // carries both (captured at enqueue).
          displayName: input.user.displayName ?? null,
          role: input.user.role ?? null,
          // SUBSEC-REBASE (2026-11-15) — MMWAIT user-row reuse: a queued
          // turn already has a persisted user row (input.userMessageId);
          // reuse it instead of creating a duplicate (same spread as the
          // runTurn call below).
          ...(input.userMessageId ? { existingUserMessageId: input.userMessageId } : {}),
        });
        if (reserve.usageId && fastMessageId) {
          await db.creditUsage
            .update({ where: { id: reserve.usageId }, data: { messageId: fastMessageId } })
            .catch(() => undefined);
        }
        return {
          ok: true,
          messageId: fastMessageId,
          sessionId,
          ...(reserve.welcome
            ? { welcome: { total: WELCOME_MESSAGES, remaining: Math.max(0, input.welcomeLeft - 1) } }
            : {}),
        };
      }
      console.warn("[phase1] exchange failed — gateway fallback (same reservation, counted)");
    }
  }

  const assistantMessageId = await runTurn({
    sessionId,
    userText: text.slice(0, 20000),
    model,
    modelProvider,
    modelExplicit,
    freeFallback: switchedToFree === true,
    mode,
    thinking,
    cookie,
    attachments,
    fileIds,
    // MMWAIT-20261115 — إعادة استخدام صف المستخدم المحفوظ عند الإدخال.
    ...(input.userMessageId ? { existingUserMessageId: input.userMessageId } : {}),
    replyToMessageId:
      typeof body.replyToMessageId === "string" && body.replyToMessageId ? body.replyToMessageId : undefined,
    // DAILY-TOKEN (live): الدور الترحيبي لا يُخصم من الميزانية (كما كان
    // يتجاوز البوابات)؛ غيره يُخصم بعد اكتماله في engine.ts.
    skipBudgetCharge: reserve.welcome === true,
    userId: uid,
    user: {
      userId: uid,
      plan: user.plan,
      role: user.role,
      credits: user.credits ?? null,
    },
  });

  if (reserve.usageId && assistantMessageId) {
    await db.creditUsage
      .update({ where: { id: reserve.usageId }, data: { messageId: assistantMessageId } })
      .catch(() => undefined);
  }

  return {
    ok: true,
    messageId: assistantMessageId,
    sessionId,
    ...(reserve.welcome
      ? { welcome: { total: WELCOME_MESSAGES, remaining: Math.max(0, input.welcomeLeft - 1) } }
      : {}),
  };
}

// ═══ MMWAIT-20261115 — تشغيل موازٍ على Phase 1 ═════════════════════
// startPhase1Turn: نسخة المضخة من فرع Phase 1 في POST المباشر
// (route.ts) — نفس الفوترة (reserveBillable قبل التنفيذ، وربط
// usageId برسالة المساعد بعدها)، ونفس الشحن بعد الإنجاز (داخل
// runPhase1Turn عبر chargeModelUsage)، ونفس سياسة الفشل المغلق:
//   • exchange فشل (لا توكن) → {ok:false, reason:"phase1-down"}
//     والمضخة تُبقي الرسالة في الطابور التسلسلي (بلا فشل للرسالة،
//     وبلا إعادة تشغيل صامتة).
//   • 409 من خدمة Phase 1 (دور Phase 1 تاني شغال على نفس الجلسة)
//     → PHASE1-409 (2026-11-15): بيتعاد داخل المضخة نفسها
//     (pumpPhase1Turn: طابور FIFO + إعادة محاولة محدودة) بدل ما
//     يفشّل الصف — فالمضخة بتشوفه {ok:true} ودورًا مكتملًا، مش
//     "phase1-down" ولا "dispatch-failed".
//   • أي فشل بعد بدء الدور يُفشَّل الصف ببطاقة عربية صريحة داخل
//     runPhase1Turn نفسه (بلا إعادة تشغيل على البوابة — منعًا
//     للشحن/التسليم المزدوج)، فالمضخة تعلّم الرسالة failed.
// يُنادى من المضخة فقط، لرسائل اجتازت isPhase1Eligible وقت التشغيل
// (فحص ثانٍ دفاعي — الأهلية اتحسبت وقت الإدخال أصلًا، لكن النص/
// الوضع ممكن يكون اتغيّر في الطابور). بلا أدوات/ملفات/تفكير/
// رد/تبعية — فلا doc reserve ولا F1-gate هنا (غير مؤهلة أصلًا).
export type Phase1DispatchResult =
  | { ok: true; messageId: string; sessionId: string; welcome?: { total: number; remaining: number } }
  | { ok: false; status: number; body: unknown; reason: "phase1-down" | "phase1-ineligible" | "dispatch-failed" };

export async function startPhase1Turn(input: DispatchInput): Promise<Phase1DispatchResult> {
  const { user, uid, cookie, sessionId } = input;
  const body = input.body;
  const text = String(body.message ?? body.content ?? "").trim();
  if (!text) {
    return { ok: false, status: 400, body: { error: { code: 400, message: "الرسالة فاضية" } }, reason: "dispatch-failed" };
  }
  // الوضع الأصلي (قبل effectiveMode="fast" في الطابور): Phase 1
  // مسموح في chat و work (isPhase1Eligible بيرفض fast فقط — SUBSEC 2026-11-15).
  const origMode = input.body.origMode;
  const mode: ChatMode = origMode === "work" ? "work" : origMode === "fast" ? "fast" : origMode === "chat" ? "chat" : body.mode === "work" ? "work" : body.mode === "fast" ? "fast" : "chat";
  const thinking: ThinkingLevel = isThinkingLevel(body.thinking) ? body.thinking : "none";
  const { isPhase1Eligible } = await import("./phase1-eligibility");
  const { exchangePhase1Token, runPhase1Turn } = await import("./phase1");
  const hasAttachments = Array.isArray(body.attachments) && body.attachments.length > 0;
  const hasLibraryFiles = Array.isArray(body.fileIds) && body.fileIds.length > 0;
  const elig = isPhase1Eligible({
    text,
    mode,
    thinking,
    attachmentCount: hasAttachments ? body.attachments!.length : 0,
    fileIdCount: hasLibraryFiles ? body.fileIds!.length : 0,
    hasImage: hasAttachments && body.attachments!.some((a) => String(a.mime || "").startsWith("image/")),
    replyToMessageId:
      typeof body.replyToMessageId === "string" && body.replyToMessageId ? body.replyToMessageId : null,
    // التبعية اتفحصت في pickParallelFast (dependsOn فارغة/منتهية)؛
    // هنا نمرر false لأن أي تبعية غير منتهية كانت منعت الاختيار أصلًا.
    hasDependency: false,
    botPersona: null,
  });
  if (!elig.eligible) {
    return {
      ok: false,
      status: 409,
      body: { error: { code: "phase1-ineligible", message: `غير مؤهلة للمسار السريع (${elig.reason})` } },
      reason: "phase1-ineligible",
    };
  }
  const req = cookieOnlyRequest(cookie);
  const isAdmin = user.role === "admin" || user.role === "superadmin";
  // MMWAIT — الترتيب هنا معكوس عن المسار المباشر عمدًا: التبادل أولًا
  // ثم الحجز. المسار المباشر بيحجز أولًا لأنه بيعيد استخدام نفس الحجز
  // في فولباك البوابة؛ هنا مفيش فولباك داخل النداء (الرسالة بتبقى
  // في الطابور للمسار التسلسلي اللي هيحجز هو) فتبادل فاشل بعد حجز
  // كان هيخلّف حجزًا يتيمًا بلا رسالة. التبادل بلا أي أثر جانبي.
  const token = await exchangePhase1Token(effectiveHermesCookie(cookie));
  if (!token) {
    // بلا توكن = بلا دور سريع وبلا حجز — المضخة تُبقي الرسالة للمسار التسلسلي.
    console.warn("[phase1][mmwait] exchange failed in pump — leaving queued for gateway turn");
    return {
      ok: false,
      status: 503,
      body: { error: { code: "phase1-unavailable", message: "الرد السريع مش متاح دلوقتي" } },
      reason: "phase1-down",
    };
  }
  const paidModelChosen = !isAdmin && mode !== "work" && user.paying;
  const action: BillableAction = mode === "work" ? "work" : paidModelChosen ? "chat_paid_model" : "chat";
  const reserve = await reserveBillable({ user, req, action, n: 1 });
  if (!reserve.ok) {
    const denied = billingDeniedResponse(reserve);
    return { ok: false, status: denied.status, body: denied.body, reason: "dispatch-failed" };
  }
  // SUBSEC-REBASE (2026-11-15) — mode label carried onto the Message
  // rows (same leanMode pattern as the direct + startTurn paths); without
  // this, pump-run work turns would be stored as mode="chat" (default).
  const leanMode: "chat" | "work" = mode === "work" ? "work" : "chat";
  let fastMessageId: string;
  try {
    fastMessageId = await runPhase1Turn({
      sessionId,
      userId: uid,
      userText: text.slice(0, 4000),
      token,
      budgetExempt: reserve.welcome === true || isAdmin,
      mode: leanMode,
      // PHASE1-409 (2026-11-15) — D2: thread the display name + role
      // (see the direct path in route.ts); the pump's PlatformUser
      // carries both (captured at enqueue).
      displayName: input.user.displayName ?? null,
      role: input.user.role ?? null,
      ...(input.userMessageId ? { existingUserMessageId: input.userMessageId } : {}),
    });
  } catch (err) {
    // runPhase1Turn نفسه بيفشّل الصف ببطاقة صريحة في كل مساراته بعد
    // إنشاء الصف (المضخة الداخلية)؛ الوصول هنا يعني فشل قبل إنشاء
    // الصف (DB) — نعلّمها failed بلا إعادة تشغيل صامتة (نفس سياسة
    // المسار المباشر). الحجز أعلاه بيتسوّى عبر الـsweep (مربوط بحالة
    // الرسالة — لم يُنشأ دور، فلا خصم نهائي).
    console.warn(`[phase1][mmwait] runPhase1Turn threw: ${String((err as Error)?.message ?? err).slice(0, 120)}`);
    return {
      ok: false,
      status: 502,
      body: { error: { code: "phase1-failed", message: "الرد السريع مش متاح دلوقتي — جرّب تاني بعد شوية" } },
      reason: "dispatch-failed",
    };
  }
  if (reserve.usageId && fastMessageId) {
    await db.creditUsage
      .update({ where: { id: reserve.usageId }, data: { messageId: fastMessageId } })
      .catch(() => undefined);
  }
  return {
    ok: true,
    messageId: fastMessageId,
    sessionId,
    ...(reserve.welcome
      ? { welcome: { total: WELCOME_MESSAGES, remaining: Math.max(0, input.welcomeLeft - 1) } }
      : {}),
  };
}
