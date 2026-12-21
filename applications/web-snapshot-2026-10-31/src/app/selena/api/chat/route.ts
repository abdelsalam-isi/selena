import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { rateLimit, rateKey, tooMany, LIMITS } from "@/lib/selena/rate-limit";
import { reserveBillable, billingDeniedResponse, welcomeRemaining, WELCOME_MESSAGES, type BillableAction } from "@/lib/selena/credits";
import { checkMessageInterval, intervalTooSoon } from "@/lib/selena/plan-limits";
import { runTurn } from "@/lib/selena/engine";
import { MODEL_ROSTER } from "@/lib/selena/models";
import { isProdBackend, THINKING_LEVELS as KNOWN_THINKING, isThinkingLevel, isOpenAIDirectModel, isRooyaModelId, pinProviderFor, type ThinkingLevel } from "@/lib/selena/llm";
import { effectiveHermesCookie } from "@/lib/selena/hermes-agent";
import {
  findAvailableCatalogModel,
  getHermesCatalog,
  isCatalogProviderSlug,
  resolveProviderForModel,
} from "@/lib/selena/hermes-catalog";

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
}

// PARITY-RESET — المستويات الحقيقية الثمانية بتاعة هيرمس (لاhive من llm.ts)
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

// POST — يبدأ الدور على السيرفر ويكمل لوحده حتى لو المتصفح اتقفل
export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json(
      { error: { code: 401, message: "سجّل الدخول الأول" } },
      { status: 401 }
    );
  }
  // P0.32: حد تطبيقي على إرسال الرسايل (حماية الإنفاق)
  const rlUid = ownerFilterUserId(user);
  const v = rateLimit(`chat:${rateKey(req, rlUid)}`, LIMITS.chat.limit, LIMITS.chat.windowMs);
  if (!v.ok) return tooMany(v);
  // PLAN-INTERVAL (أمر المالك 2026-10-07 «طبق النظام اللي قولنا برمجيًا»):
  // فاصل الرسايل حسب الباقة — برو كل ٤٥ث · ماكس كل ١٠ث · ألترا بلا انتظار.
  // WELCOME-50 (أمر المالك 2026-10-19): «مفيش عليها أي ليمت أو قيود» —
  // الرسايل الترحيبية بتعدي من غير فاصل انتظار (الأدمن بلا فاصل أصلًا).
  const isAdminUser = user.role === "admin" || user.role === "superadmin";
  const welcomeLeft = isAdminUser
    ? 0
    : await welcomeRemaining(rlUid ?? "").catch(() => 0);
  if (welcomeLeft <= 0) {
    const iv = checkMessageInterval(rlUid ?? "", user.plan);
    if (!iv.ok) return intervalTooSoon(iv);
  }
  const body = (await req.json().catch(() => ({}))) as ChatBody;
  const text = String(body.message ?? body.content ?? "").trim();
  if (!text) {
    return NextResponse.json(
      { error: { code: 400, message: "الرسالة فاضية" } },
      { status: 400 }
    );
  }
  // PARITY-B4 (§1): الوضع بياخد قيمة التجربة نفسها — chat | fast | work
  const mode = body.mode === "work" ? "work" : body.mode === "fast" ? "fast" : "chat";

  const uid = ownerFilterUserId(user);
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

  // block concurrent turns per session (one streaming turn at a time)
  // ── إصلاح «توقف الـAgent» الجذري رقم ٢: الدور الميت كان بيقفل
  // المحادثة للأبد (409 لكل رسالة) — دلوقتي بيتشافى فورًا والمحادثة
  // بترجع تقبل الرسائل. الحاجز الحقيقي بس (stream حي في الذاكرة).
  // V29: حالة waiting = BACKGROUND ACTIVE — مش حاجز. المستخدم يقدر
  // يبعت مهمة جديدة والمهمة المنتظرة بتكمل لوحدها في الخلفية.
  const streaming = await db.message.findFirst({
    where: { sessionId, role: "assistant", status: "streaming" },
  });
  if (streaming) {
    const { healStuckStreams } = await import("@/lib/selena/turn-recovery");
    await healStuckStreams(sessionId);
    const stillStreaming = await db.message.findFirst({
      where: { sessionId, role: "assistant", status: "streaming" },
    });
    if (stillStreaming) {
      return NextResponse.json(
        { error: { code: 409, message: "فيه رد لسه بيولد في المحادثة دي — استنى يخلص الأول" } },
        { status: 409 }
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
  const attachments = Array.isArray(body.attachments)
    ? body.attachments
        .filter((a) => a && typeof a.dataBase64 === "string" && a.dataBase64.length < 11 * 1024 * 1024)
        .slice(0, 4)
    : [];
  // V35 (§8) — اختيار ملفات المكتبة صراحةً: نطاق المهمة = الملفات المختارة
  // بس. IDs بيتحقق ملكيتها على السيرفر (getFileForUser) — المستخدم ما
  // يقدرش يحقن ملف مستخدم تاني، والملفات دي هي الوحيدة اللي محتواها
  // وميتاداتا بتدخل سياق المهمة.
  const fileIds = Array.isArray(body.fileIds)
    ? body.fileIds
        .filter((f) => typeof f === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(f))
        .slice(0, 8)
    : [];
  const docCount = attachments.filter((a) => !String(a.mime || "").startsWith("image/") && !String(a.mime || "").startsWith("audio/") && !String(a.mime || "").startsWith("video/")).length
    // V35 (§8): ملفات المكتبة المختارة = مستندات في سياق المهمة — نفس
    // حصة المستندات بتتنطبق (عدالة الفوترة مع مسار الرفع).
    + fileIds.length;
  // مستندات مرفقة → حصة doc منفصلة (نفس محرك المنصة)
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
    cookie: req.headers.get("cookie") ?? "",
    attachments,
    fileIds,
    userId: uid, // V27 — مالك الأصول لمكتبة المستخدم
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
