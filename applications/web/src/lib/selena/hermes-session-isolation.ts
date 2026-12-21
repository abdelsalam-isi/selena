// ═══════════════════════════════════════════════════════════════════
// عزل جلسة Hermes بعد الإلغاء + سجل تشخيصي مستقل لكل خطوة إلغاء
// (POST-LIVEFIX3 — 2026-10-31، بلا نشر، بلا تغيير ملفات الإنتاج)
//
// المشكلة المثبتة حيًا (LIVE-FIX-3 فشل):
//   • session.close مرفوض على جسر Selena، ولم يصل session.interrupt
//     للجسر، فالدور الملغى قد يستمر في التوليد خلف الكواليس
//     (close_on_disconnect:false).
//   • الدور التالي كان يعمل session.resume لنفس hermesSid، فوصل
//     ناتج الدور الملغى إلى الدور الجديد (20,601 حرفًا عن الموضوع
//     الملغى بدل سطر واحد مطلوب).
// الحل (من جانب Selena فقط، بلا تغيير في جسر Hermes):
//   طبقة 0 — إغلاق WS الخاص بالدور الملغى وحذف جسري التحكم الحي:
//     أحداث WS القديمة لا تصل أصلًا إلى معالج WS الجديد (كائن
//     مختلف، إغلاق مختلف) — لكن هذا وحده لا يكفي، لأن التلوث كان
//     عبر استئناف جلسة Hermes نفسها، لا عبر WS.
//   طبقة 1 (الأساسية، دائمة) — مسح ربط ChatSession.hermesSid في
//     DB عند الإلغاء: الدور التالي لا يجد storedSid فيُنشئ جلسة
//     Hermes جديدة تمامًا (session.create) ولا يستأنف القديمة أبدًا.
//     استمرارية المحادثة لا تضيع: الجلسة الجديدة تُبنى سياقها من
//     سجلات Selena نفسها (آخر 12 رسالة + ذاكرة — انظر
//     loadHermesContextText للجلسات الجديدة)، لا من تاريخ Hermes.
//   طبقة 2 (في الذاكرة، لسباق مسح DB) — سجل الجلسات المهجورة هنا:
//     إن فشل مسح DB أو سبق الدور التالي اكتماله، فالدور التالي
//     يتجاهل storedSid المهجور وينشئ جلسة جديدة رغم ذلك. السجل
//     في الذاكرة يُفقد بإعادة تشغيل العملية — لذلك طبقة DB هي
//     الأساس، وهذا السجل طبقة ثانية فقط، وفشل مسح DB يُسجَّل
//     بصوت عالٍ (console.error + خطوة تشخيصية) لا بصمت.
//   قيد صادق لا يُخفى (مصحح AUDIT-B): الإيقاف الداخلي المدعوم على
//     سطح WS هو session.interrupt بـ {session_id} وحده (prompt.cancel
//     canonical-only وليس ميثود WS، وsession.close ليس في allowlist
//     المستخدم العادي). إن نجح interrupt توقفت الجلسة داخليًا؛ وإن
//     فشل/لم يتوفر يبقى البديل من جانب Selena فقط: إغلاق WS + مسح
//     الربط + هجر الجلسة، فلا تستأنفها Selena ولا تقرأ منها ولا توجّه
//     إليها أي دور لاحق، ومخرجاتها لا تصل إلى أي رسالة جديدة.
//
// السجل التشخيصي: كل خطوة إلغاء تُسجَّل في إدخال مستقل خاص بها،
// ولا يمحو أي إدخال إدخالًا سابقًا أبدًا (العيب السابق: حقل
// hermesCancelError واحد كان يُستبدل في (2a) ثم في (2b)، فتضيع
// أثر الخطوة الأولى). الدوال هنا نقية وقابلة للاختبار الوحدوي؛
// cancelHermesTurn يستخدمها ويطبع كل خطوة على سطر مستقل.
// ═══════════════════════════════════════════════════════════════════

/** خطوة تشخيصية واحدة من خطوات الإلغاء — لا تُستبدل ولا تُمحى. */
export interface HermesCancelStep {
  step: string;
  attempted: boolean;
  ok: boolean;
  /** تفصيل مختصر (نتيجة/رسالة خطأ/سبب عدم المحاولة) — بلا أسرار. */
  detail: string;
}

/** سجل تشخيصي كامل لمحاولة إلغاء واحدة. */
export interface HermesCancelDiagnostics {
  steps: HermesCancelStep[];
}

/** ينشئ سجلًا فارغًا. */
export function createCancelDiagnostics(): HermesCancelDiagnostics {
  return { steps: [] };
}

/**
 * يسجّل خطوة — إلحاق فقط، لا استبدال أبدًا. إدخالان بنفس الاسم
 * (مثل session.interrupt المباشر وعبر events.since) يبقيان معًا
 * بتمييز في الاسم، فيُرى أثر كل محاولة على حدة.
 */
export function recordCancelStep(
  diag: HermesCancelDiagnostics,
  step: string,
  attempted: boolean,
  ok: boolean,
  detail: string,
): HermesCancelStep {
  const entry: HermesCancelStep = {
    step,
    attempted,
    ok,
    detail: String(detail ?? "").slice(0, 300),
  };
  diag.steps.push(entry);
  return entry;
}

/** ملخص نصي لكل الفشل — للتوافق مع hermesCancelError القديم، لكن
 *  كتجميع لكل الخطوات الفاشلة لا كآخر خطأ فقط. */
export function summarizeCancelDiagnostics(diag: HermesCancelDiagnostics): string | null {
  const failed = diag.steps.filter((s) => s.attempted && !s.ok);
  if (!failed.length) return null;
  return failed.map((s) => `${s.step}: ${s.detail}`).join(" · ").slice(0, 900);
}

/** هل أُثبت أي إيقاف داخلي في أي خطوة؟ */
export function anyCancelStepOk(diag: HermesCancelDiagnostics, steps: string[]): boolean {
  return diag.steps.some((s) => steps.includes(s.step) && s.attempted && s.ok);
}

// ─── سجل الجلسات المهجورة (طبقة الذاكرة الثانية) ──────────────────

export interface AbandonedHermesSession {
  chatSessionId: string;
  /** معرّف Hermes القديم الذي يجب ألا يُستأنف أبدًا. */
  oldSid: string;
  /**
   * POST-LIVEFIX3-CORRECTION (مثبت حيًا 2026-10-31): معرّف التشغيل
   * الحي (session_id من session.create) يختلف عن المعرّف المخزّن
   * (stored_session_id المكتوب في ChatSession.hermesSid) — مثال حي:
   * runtime=5f01753f مقابل stored=20261031_182346_2d0a57 لنفس
   * الجلسة. الاستئناف يستخدم المخزّن، فتسجيل الحي وحده لا يكفي
   * لطبقة الذاكرة: يجب تسجيل المخزّن أيضًا، والمطابقة على أيٍّ
   * منهما. طبقة قاعدة البيانات (المسح) هي الأساس وظلت صحيحة؛
   * هذا يصلح الطبقة الثانية فقط.
   */
  oldStoredSid?: string | null;
  cancelledMessageId: string;
  abandonedAt: number;
}

const abandonedSessions: Map<string, AbandonedHermesSession> =
  ((globalThis as unknown as { __selenaAbandonedHermesSessions?: Map<string, AbandonedHermesSession> })
    .__selenaAbandonedHermesSessions ??= new Map());

/** يهجر جلسة Hermes لجلسة شات بعد إلغاء — ويُرجع السجل المكتوب.
 *  oldStoredSid (إن عُرف) يُسجَّل مع الحي، لأن الاستئناف يطابق
 *  المخزّن لا الحي. */
export function abandonHermesSession(
  chatSessionId: string,
  oldSid: string | null,
  cancelledMessageId: string,
  oldStoredSid?: string | null,
): AbandonedHermesSession | null {
  if (!oldSid && !oldStoredSid) return null;
  const rec: AbandonedHermesSession = {
    chatSessionId,
    oldSid: oldSid ?? oldStoredSid ?? "",
    oldStoredSid: oldStoredSid ?? null,
    cancelledMessageId,
    abandonedAt: Date.now(),
  };
  abandonedSessions.set(chatSessionId, rec);
  return rec;
}

/** يرجع سجل الهجر لجلسة الشات إن وُجد (دون استهلاكه). */
export function getAbandonedHermesSession(chatSessionId: string): AbandonedHermesSession | null {
  return abandonedSessions.get(chatSessionId) ?? null;
}

/**
 * قرار الدور التالي (نقي): هل storedSid مهجور فيجب تجاهله وإنشاء
 * جلسة جديدة؟ true = أنشئ جديدًا ولا تستأنف. false = استئناف عادي.
 */
export function shouldCreateFreshSession(
  storedSid: string | null,
  abandoned: AbandonedHermesSession | null,
): boolean {
  if (!storedSid || !abandoned) return false;
  return abandoned.oldSid === storedSid || abandoned.oldStoredSid === storedSid;
}

/**
 * يستهلك سجل الهجر بعد أن حمى دورًا واحدًا (الدور الجديد أنشأ
 * جلسة جديدة وكتب ربطًا جديدًا في DB، فالسجل القديم لم يعد
 * مطلوبًا). يُستدعى فقط بعد إنشاء جلسة جديدة فعلًا.
 */
export function consumeAbandonedHermesSession(chatSessionId: string): AbandonedHermesSession | null {
  const rec = abandonedSessions.get(chatSessionId) ?? null;
  if (rec) abandonedSessions.delete(chatSessionId);
  return rec;
}

/**
 * حارس الأحداث المتأخرة (نقي): هل هذا الحدث/النداء ينتمي إلى
 * جلسة Hermes مهجورة لجلسة الشات هذه؟ إن كان كذلك يجب تجاهله
 * تمامًا وعدم تمريره إلى أي رسالة جديدة.
 */
export function isEventFromAbandonedSession(
  sid: string | null | undefined,
  abandoned: AbandonedHermesSession | null,
): boolean {
  if (!sid || !abandoned) return false;
  return sid === abandoned.oldSid || sid === abandoned.oldStoredSid;
}

/** ثقب اختبار فقط — يمسح سجل الهجر في الذاكرة. */
export function __resetAbandonedHermesSessionsForTests(): void {
  abandonedSessions.clear();
}
