// ═══════════════════════════════════════════════════════════════════
// محرك الشات — الحلقة الوكيلية المفتوحة + استمرار الخلفية:
// POST /selena/api/chat يبدأ الدور على السيرفر ويكمله لوحده حتى لو
// المستخدم قفل المتصفح؛ العميل بيشترك SSE بس للاستقبال الحي.
// الوضعان: "chat" (سريع — أدوات خفيفة) و "work" (شات الشغل — كل
// القدرات + MoA + محرك الملفات + مهارة عبدالسلام) بأمر المالك.
// ═══════════════════════════════════════════════════════════════════
import { db } from "@/lib/db";
import { llmComplete, isProdBackend, isContextOverflowError, type ThinkingLevel } from "./llm";
import {
  SELENA_SYSTEM, WORK_SYSTEM, FAST_SYSTEM, parseSelenaMeta, parseToolCalls, toolResultBlock, nameAddressLine,
  fileEngineBlock, TOOL_TAG, type ToolCall,
} from "./persona";
import { sanitizeAssistantOutput, addressNameFrom } from "./output-sanitize"; // SESSION-AUDIT 2026-11-16 — P-H4/P-H5/P-H6 deterministic filter
import { detectToolIntent, executeTool, type ToolEvent, type ToolUserContext } from "./tools";
import {
  createStream, appendDelta, pushEvent, finishStream, failStream,
  waitStream, resumeStream, cancelStream, isCancelRequested, clearCancel, requestCancel,
  getStream, replaceText, type TurnStream,
} from "./buffer";
// LAST100 — coded turn errors + in-memory turn timing (no schema change).
import { codeTurnError, classifyTurnError } from "./turn-error";
// LAST200 — file-path stage tracker + failure-write shape (no schema change).
import {
  createFileStageTracker,
  markFileStageReached,
  recordFileStage,
  resolveTurnFailure,
  codedFailureData,
  fileStageSummary,
  type FileStageTracker,
} from "./file-stage";
import { recordTurnStart, resetTurnStart, finishTurn, resetStreamTelemetry, consumeStreamTelemetry } from "./turn-timing";
// WORKER-C (last200 §10 item 4) — cancel reason + response time.
import {
  cancelPinFields,
  terminalTimingFields,
  terminalTimingWithWall,
  isWatchdogError,
  reasonForRaceCatch,
  type CancelReason,
} from "./cancel-reason";
// V29-PET — أحداث البتكس على نفس خط SSE بتاع الرسالة الشغالة (نقاط ٤٣-٤٤)
import { emitPetState } from "./pet-events";
import type { ChatMessage } from "./types";

const MAX_TOOL_ROUNDS_CHAT = 3;
const MAX_TOOL_ROUNDS_WORK = 24; // شات الشغل: سلاسل أدوات طويلة جدًا (فحص ملفات + متصفح + ترمنال متتالي)
const MAX_CALLS_PER_ROUND_CHAT = 3;
const MAX_CALLS_PER_ROUND_WORK = 6;
// ── V29/V30 (أمر المالك — Critical Repair): دورة انتظار الوكيل ──
// WAITING مصدرها الوحيد نداء الأداة المنظّمة wait_continue (بروتوكول
// [[SELENA_TOOL]]) — قرار الوكيل عبر بروتوكول الآلات، مش تحليل نص
// كلامه. الكلام العادي (زي كلمة «هستنى») عمره ما بيدخل انتظار.
const MAX_WAIT_CYCLES = 3; // حد دورات الانتظار (بعدها الإجابة تتسلم زي ما هي)
const WAIT_DELAY_MS = 25_000; // مهلة الاستكمال التلقائي لكل دورة انتظار
const WAIT_SCHEDULED = new Set<string>(); // idempotency — واحد timer لكل رسالة
// V28 إصلاح جذري (أمر المالك نقطة ٥/٨): كان محرك الملفات بيشتغل بس
// لما يكون في ملفين أو أكتر — الملف الوحيد كان بيتخزن والـAI مش
// بيوصله خالص («اقرأ الملف ده» كان بيفشل). دلوقتي أي ملف مرفوع
// (حتى واحد) بيدخل سياق الدور فورًا + موجود في filesystem المستخدم.
const FILE_ENGINE_MIN_FILES = 1;

// ── السياق الضخم (أمر المالك V26) ──
// «خلي السياق بتاع شات الشغل ٢-٣ مليون توكن… ولو حد وقف بسبب السياق
// خلص التاني يكمل بعده علطول وينقذ الموقف» + «السياق بتاع الشات العادي
// مليون توكن».
// التنفيذ: ميزانية توكن افتراضية لكل وضع + سجل كامل في الداتابيز +
// ملخص دوّار (ضغط تلقائي) للرسايل اللي عدت الميزانية + إنقاذ فوري
// (لو موديل وقف بسبب السياق: ضغط أقوى + تبديل للموديل التالي في
// السلسلة — نفس لحظة).
const CONTEXT_BUDGET_CHAT = 1_000_000; // الشات الكامل: مليون توكن
const CONTEXT_BUDGET_WORK = 3_000_000; // شات الشغل: ٣ مليون توكن
// PARITY-B4 (§1): الوضع السريع — سياق صغير (آخر المحادثة جوه نافذة
// خفيفة) عشان الرد يطلع فوري وبدون تكلفة سياق ضخمة.
const CONTEXT_BUDGET_FAST = 150_000;
// سقف صفوف الرسايل للوضع السريع (قراءة أسرع + نافذة أخيرة فقط)
const FAST_ROW_CAP = 120;
const CONTEXT_HARD_ROW_CAP = 4000; // سقف صفوف آمن للقراءة
const SUMMARY_SOFT_RATIO = 0.7; // ابدأ الضغط عند ٧٠٪ من الميزانية

/** تقدير التوكنات (عربي ≈ ٣ حروف/توكن — تقدير محافظ) */
function estTokens(s: string): number {
  return Math.ceil((s || "").length / 3);
}

// PARITY-B4 (§1 — فصل Chat/Fast/Work): ثلاث تجارب تنفيذية منفصلة.
// chat = المساعد الكامل (أدوات خفيفة + سياق ضخم) · fast = مسار السرعة
// (نداء واحد مباشر — بلا حلقة أدوات/ملفات/ذاكرة/MoA) · work = الوكيل
// الكامل (سلاسل أدوات طويلة + MoA).
export type ChatMode = "chat" | "fast" | "work";

interface RunTurnOptions {
  sessionId: string;
  userText: string;
  model?: string | null;
  // T5 — مزوّد هيرمس المختار مع الموديل (كتالوج هيرمس الحقيقي):
  // بيستخدمه جسر الوكيل في session.create — null = هيرمس يحل بنفسه
  modelProvider?: string | null;
  // PARITY-B4-FIX (20261002): الاختيار الصريح من المنتقي — الجسر بيركبه
  // على كل prompt.submit كـoverride لكل دور (chat/fast) · مسار work
  // بيمرر موديل التعيين دايمًا. false = فولباك الفئات (يفضل على
  // افتراضي المسار السريع).
  modelExplicit?: boolean;
  cookie?: string;
  mode?: ChatMode;
  thinking?: ThinkingLevel; // V26 — زرار التفكير جوه الصندوق
  attachments?: { name: string; mime: string; dataBase64: string }[];
  // V35 (§8) — ملفات مكتبة مختارة صراحةً (IDs): بيتحقق ملكيتها هنا،
  // بترتبط بالرسالة كمرفقات، ومحتواها بيدخل سياق المهمة — والملفات
  // دي هي الوحيدة في النطاق (بدل بلوك كل ملفات المستخدم).
  fileIds?: string[];
  userId?: string | null; // V27 — مالك الأصول (مكتبة المستخدم)
  displayName?: string | null; // NAME-ADDRESS 2026-11-15 — اسم العرض من الجلسة (resolveUser)؛ null = غير معروف → سؤال مرة واحدة.
  /** DAILY-TOKEN: دور ترحيبي (WELCOME-50) — لا يُخصم من الميزانية */
  skipBudgetCharge?: boolean;
  user?: ToolUserContext; // V32 — سياق الفوترة (باقة/دور/رصيد) لأدوات الوكيلة
  // Track 5 — رد صريح على رسالة معينة (threading): يُحفظ على رسالة
  // المستخدم عشان الرد (parentMessageId) يتربط بيها والواجهة تعرض
  // «ردًا على…» — بلا أي أثر على سياق الدور (السياق كامل كما هو).
  replyToMessageId?: string;
  // (WORK-CREDIT-FALLBACK) شات الشغل اتحوّل لموديل مجاني (المستخدم مش دافع)
  freeFallback?: boolean;
  // BOTS-ROOM MVP — bot persona, forwarded to the Hermes bridge only.
  botPersona?: string | null;
  /**
   * MMWAIT-20261115 — id صف رسالة مستخدم محفوظ أصلًا عند الإدخال
   * (طابور مؤجل): يُعاد استخدامه بدل إنشاء صف مكرر — الصف بيتحوّل
   * من "queued" لـ"done" عند بدء الدور، والمرفقات/الملفات بتتربط
   * بيه زي ما كانت. غيابه = السلوك القديم (إنشاء صف جديد).
   */
  existingUserMessageId?: string;
}

// رمز الخطأ الخاص بالإلغاء — بيطلع من حلقة التوليد عند نقطة أمان
export class TurnCancelledError extends Error {
  constructor() {
    super("تم إلغاء المهمة بواسطة المستخدم");
    this.name = "TurnCancelledError";
  }
}

// The full turn — runs detached; DB persistence happens regardless of client
export async function runTurn(opts: RunTurnOptions): Promise<string> {
  const { sessionId, userText } = opts;
  const mode: ChatMode =
    opts.mode === "work" ? "work" : opts.mode === "fast" ? "fast" : "chat";

  // 1) persist the user message (Track 5 — replyToMessageId threading)
  // MMWAIT-20261115 — إعادة استخدام صف محفوظ عند الإدخال (طابور
  // مؤجل) بدل صف مكرر؛ دفاعيًا: الصف لازم يكون لنفس المحادثة
  // وrole=user، وإلا إنشاء جديد (نفس سلوك المسار المباشر).
  let userMsg: { id: string };
  if (opts.existingUserMessageId) {
    const existing = await db.message
      .findFirst({
        where: { id: opts.existingUserMessageId, sessionId, role: "user" },
        select: { id: true },
      })
      .catch(() => null);
    if (existing) {
      await db.message
        .update({ where: { id: existing.id }, data: { status: "done" } })
        .catch(() => undefined);
      userMsg = existing;
    } else {
      userMsg = await db.message.create({
        data: {
          sessionId,
          role: "user",
          content: userText,
          model: opts.model ?? null,
          status: "done",
          mode,
          ...(opts.replyToMessageId ? { replyToMessageId: opts.replyToMessageId } : {}),
        },
      });
    }
  } else {
    userMsg = await db.message.create({
      data: {
        sessionId,
        role: "user",
        content: userText,
        model: opts.model ?? null,
        status: "done",
        mode,
        ...(opts.replyToMessageId ? { replyToMessageId: opts.replyToMessageId } : {}),
      },
    });
  }
  // SURVEY-REPLY-TO-CHAT — رد المستخدم الصريح على رسالة رد الاستطلاع
  // بيرجع لخيط الاستطلاع في صندوق المالك (بلا أي أثر على الدور نفسه —
  // best-effort: أي فشل هنا لا يوقف الدور ولا يغير رده).
  if (opts.replyToMessageId) {
    const replyToId = opts.replyToMessageId;
    void (async () => {
      try {
        const { findSurveyDeliveryByMessageId, recordSurveyUserReply } = await import("./survey-db");
        const delivery = await findSurveyDeliveryByMessageId(replyToId);
        if (!delivery) return;
        const owned = await db.chatSession
          .findFirst({ where: { id: sessionId, userId: delivery.userId }, select: { id: true } })
          .catch(() => null);
        if (!owned) return;
        await recordSurveyUserReply({
          surveyResponseId: delivery.surveyResponseId,
          userId: delivery.userId,
          messageId: userMsg.id,
          text: userText,
        });
      } catch {
        // تجاهل صامت — خيط الاستطلاع إضافة، مش جزء من الدور.
      }
    })();
  }
  // LAST200 — file-path stage tracker: travels with the turn into the
  // bridge; records markers only (mime category + byte length + stage
  // + outcome), never names, contents, or user text. Created before
  // file prep so even a pre-dispatch failure carries its stage.
  const fileStage: FileStageTracker = createFileStageTracker();
  // LAST200 — pre-dispatch safety net (the `try` span below is
  // intentionally left at its old indentation to keep this diff
  // reviewable): file prep used to abort runTurn with NO assistant
  // row whenever a prep write threw, so the failure was invisible in
  // Message stats. The catch at the end of the span fails the turn
  // honestly on a row carrying its stage code + engine + model.
  // NOTE: the file arrays are declared OUTSIDE the try on purpose —
  // dispatch (after the span) reads them, and block-scoped consts
  // declared inside the try would not survive it.
  const selectedFiles: { name: string; mime: string; dataBase64: string }[] = [];
  const hermesSelectedFiles: { name: string; mime: string; dataBase64: string }[] = [];
  const selectedFileFailures: Array<{ name: string; reason: string }> = [];
  const HERMES_RAW_IMAGE_MAX = 5 * 1024 * 1024;
  const HERMES_RAW_PDF_MAX = 20 * 1024 * 1024;
  try {
  if (opts.attachments?.length) {
    for (const a of opts.attachments) { // (QUOTA-LOCKS-REMOVAL 2026-11-18 — استكمال 2026-11-10) بلا سقف 10 لحفظ مرفقات الدفعة
      // V28 — Upload Pipeline (نقطة ٧): الملف بيتخزن في user-scoped
      // persistent filesystem + record بالملكية + المرفق بيتربط بالـID
      // عشان الـAI يوصله بأدوات الملفات في أي دور جاي.
      const { saveUserFile } = await import("./user-files");
      // LAST200 — saveUserFile returns null (never throws) on storage
      // failure, so an upload-persistence failure used to be fully
      // silent: no marker anywhere, and the turn proceeded as if the
      // file were persisted. Record it on the tracker (the turn still
      // proceeds — the in-memory base64 still reaches the model — but
      // the failure is now visible in the turn record instead of lost).
      const savedFile = opts.userId
        ? await saveUserFile({
            userId: opts.userId,
            category: "uploads",
            origin: "upload",
            name: a.name,
            mime: a.mime,
            dataBase64: a.dataBase64,
            meta: { sessionId, messageId: userMsg.id, via: "chat-upload" },
          }).catch(() => null)
        : null;
      if (opts.userId) {
        recordFileStage(
          fileStage,
          "file-upload",
          savedFile ? "ok" : "failed",
          a.mime,
          Math.ceil((a.dataBase64.length * 3) / 4),
          savedFile ? undefined : "upload_failed",
        );
      }
      // DBLWRITE-20261116 (fix #1 — stop the double-write): the blob is
      // stored ONCE, in LibraryItem (via saveAssetToLibrary). The
      // Attachment row becomes a metadata pointer (fileId + "" blob).
      // Order matters: the library write is awaited FIRST, and the
      // Attachment blob is blanked ONLY when both guards hold —
      // (a) the library write returned a row id, and (b) the disk
      // FileAsset exists (savedFile?.id), so the fileId pointer chain
      // is intact. If either guard fails, the Attachment keeps its
      // inline blob, so at least one durable copy always exists.
      // V27 — مزامنة الشات↔المكتبة: كل ملف بيترفع بيدخل مكتبة المستخدم
      // فورًا (بيفضل موجود بعد انتهاء الشات ومربوط بحسابه)
      const { saveAssetToLibrary } = await import("./assets");
      const libraryId = await saveAssetToLibrary({
        userId: opts.userId ?? null,
        origin: "upload",
        name: a.name,
        mime: a.mime,
        dataBase64: a.dataBase64,
        fileId: savedFile?.id ?? null,
        meta: { sessionId, messageId: userMsg.id, via: "chat-upload" },
      });
      await db.attachment.create({
        data: {
          messageId: userMsg.id,
          sessionId,
          name: a.name.slice(0, 200),
          mime: a.mime.slice(0, 100),
          size: Math.ceil((a.dataBase64.length * 3) / 4),
          dataBase64:
            libraryId && savedFile?.id
              ? ""
              : a.dataBase64.slice(0, 10 * 1024 * 1024),
          fileId: savedFile?.id ?? null,
        },
      });
    }
  }

  // V35 (§8) — ملفات المكتبة المختارة: حل الملكية هنا (المستخدم ما
  // يقدرش يشير لملف غيره — نفس الرد = مش موجود)، اربطها بالرسالة كمرفقات
  // (fileId-linked بلا تكرار dataBase64)، وجهّز محتواها لسياق المهمة.
  // PROMPT3-FINAL — نسخة Hermes من الملفات المختارة + فشلها المُبلَّغ:
  // الصورة/PDF المختارة تُمرَّر ببايتاتها الأصلية (عبر readFileBytes
  // المقيّد بالملكية) حتى يربطها الجسر native بدل وصف نصي فقط،
  // وذلك ضمن نفس حدود الجسر (صورة ≤5MB، PDF ≤20MB — مطابقة
  // لثوابت hermes-agent.ts). ما عدا ذلك يبقى على محتوى readFileForAI
  // كما قبل. ملف غير موجود/غير مقروء لا يُتخطى بصمت في مسار Hermes:
  // يُسجَّل في selectedFileFailures ليُبلَّغ للمستخدم.
  // (Arrays + caps are declared above the try — see the NOTE there.)
  if (opts.fileIds?.length && opts.userId) {
    const { getFileForUser } = await import("./user-files");
    for (const fid of opts.fileIds) { // (QUOTA-LOCKS-REMOVAL 2026-11-18 — استكمال 2026-11-10) بلا سقف 8 لملفات المكتبة المختارة
      const row = await getFileForUser(opts.userId, fid).catch(() => null);
      if (!row) {
        // مش موجود أو مش بتاعك — للمحلي يُتخطى كما قبل؛ لـ Hermes
        // يُبلَّغ بلا كشف ملكية (نفس الرسالة للحالتين).
        selectedFileFailures.push({ name: String(fid).slice(0, 60), reason: codeTurnError("file-context", "file_missing", "الملف المختار غير متاح (غير موجود أو غير متاح لهذا الحساب) فلم يُمرَّر") });
        // LAST200 — context-stage marker (no id, no name: the tracker
        // stores only that a context lookup failed, never which id).
        recordFileStage(fileStage, "file-context", "failed", "", 0, "file_missing");
        continue;
      }
      // LAST100 — ROOT FIX (PDF file-turns): the old code ignored
      // readFileForAI().ok, so a PDF whose pdftotext extraction failed
      // entered the turn as base64(apology text) — the model was told
      // the file's "content" was an apology, while the Hermes bridge
      // then decoded that text as a non-PDF inline block. Extraction
      // failure is now NON-FATAL and HONEST: (a) the local path gets
      // a metadata-only failure note (never apology-as-content);
      // (b) the Hermes path gets the native raw bytes when they are
      // available within cap (pdf.attach still works — extraction
      // failure does not block a native attach); (c) only when both
      // fail is a coded attach failure reported — the turn itself is
      // never aborted by a file stage.
      let dataBase64 = "";
      let extractionFailed: { extractionError?: string } | null = null;
      try {
        const { readFileForAI } = await import("./user-files");
        const r = await readFileForAI(opts.userId, { fileId: fid });
        if (r.ok) {
          dataBase64 = Buffer.from(r.content || "", "utf8").toString("base64");
        } else {
          extractionFailed = r;
        }
      } catch {
        dataBase64 = "";
        extractionFailed = { extractionError: "read_failed" };
      }
      if (extractionFailed) {
        // Honest metadata-only context for the local path: the note
        // says extraction failed and names the code — it is never
        // presented as extracted content.
        const note = `⚠️ استخراج نص الملف «${row.name}» فشل (${extractionFailed.extractionError ?? "extraction_failed"}) — لا نص مستخرج في هذا الدور؛ البايتات الأصلية متاحة للربط الأصلي/التنزيل.`;
        selectedFiles.push({ name: row.name, mime: row.mime || "application/octet-stream", dataBase64: Buffer.from(note, "utf8").toString("base64") });
        // LAST200 — extraction-stage marker (category + size only).
        recordFileStage(fileStage, "file-extract", "failed", row.mime || "", row.size ?? 0, "extraction_failed");
      } else {
        selectedFiles.push({ name: row.name, mime: row.mime || "application/octet-stream", dataBase64 });
        recordFileStage(fileStage, "file-extract", "ok", row.mime || "", row.size ?? 0);
      }
      // نسخة Hermes: بايتات أصلية للصورة/PDF ضمن الحد، وإلا المحتوى
      // النصي/الوصف كما قبل (فلا يضيع الملف كليًا بتجاوز الحد).
      // عند فشل الاستخراج: النص الاعتذاري لا يدخل هنا أبدًا — إما
      // البايتات الأصلية (إنقاذ) أو فشل مبلَّغ مكدَّد.
      let hermesEntry = extractionFailed
        ? { name: row.name, mime: row.mime || "application/octet-stream", dataBase64: "" }
        : { name: row.name, mime: row.mime || "application/octet-stream", dataBase64 };
      let rawRescued = false;
      try {
        const mime0 = row.mime || "";
        const cap = mime0.startsWith("image/") ? HERMES_RAW_IMAGE_MAX : mime0 === "application/pdf" ? HERMES_RAW_PDF_MAX : 0;
        if (cap > 0) {
          const { readFileBytes } = await import("./user-files");
          const raw = await readFileBytes(opts.userId, fid).catch(() => null);
          if (raw && raw.buf.length > 0 && raw.buf.length <= cap) {
            hermesEntry = { name: raw.name, mime: raw.mime || mime0, dataBase64: raw.buf.toString("base64") };
            rawRescued = true;
          }
        }
      } catch {
        // الرجوع للمحتوى النصي/الوصف — لا كسر ولا صمت إضافي.
      }
      if (extractionFailed && !rawRescued) {
        selectedFileFailures.push({ name: row.name, reason: codeTurnError("file-extract", "extraction_failed", `تعذر استخراج نص الملف المختار (${extractionFailed.extractionError ?? "extraction_failed"}) فلم يُمرَّر نصه؛ جرّب الربط الأصلي أو أعد الرفع`) });
        // LAST200 — context assembly also failed (no raw bytes rescued).
        recordFileStage(fileStage, "file-context", "failed", row.mime || "", row.size ?? 0, "extraction_failed");
      } else if (!hermesEntry.dataBase64) {
        selectedFileFailures.push({ name: row.name, reason: codeTurnError("file-context", "file_missing", "تعذرت قراءة الملف المختار فلم يُمرَّر") });
        recordFileStage(fileStage, "file-context", "failed", row.mime || "", row.size ?? 0, "file_missing");
      } else {
        hermesSelectedFiles.push(hermesEntry);
        recordFileStage(fileStage, "file-context", "ok", row.mime || "", row.size ?? 0);
      }
      await db.attachment.create({
        data: {
          messageId: userMsg.id,
          sessionId,
          name: row.name.slice(0, 200),
          mime: (row.mime || "application/octet-stream").slice(0, 100),
          size: row.size ?? 0,
          dataBase64: "", // الأصل موجود على القرص — المرفق مرتبط بالـfileId
          fileId: row.id,
        },
      }).catch(() => undefined);
    }
  }
  } catch (err) {
    // LAST200 — pre-dispatch safety net (see the `try` above): fail the
    // turn honestly on a row instead of aborting with no row at all.
    // TurnCancelledError is never swallowed (it is not a failure).
    if (err instanceof TurnCancelledError) throw err;
    const rawPre = (err as Error).message || "خطأ غير معروف في تجهيز ملفات الدور";
    const preCode = resolveTurnFailure(
      rawPre,
      fileStage.failedAt ?? (opts.fileIds?.length ? "file-context" : "file-upload"),
      fileStage,
    );
    const preMsg = codeTurnError(preCode.stage, preCode.cls, rawPre);
    const failedRow = await db.message.create({
      data: {
        sessionId,
        role: "assistant",
        content: "",
        status: "failed",
        error: preMsg.slice(0, 500),
        engine: "local-engine",
        model: opts.model ?? null,
        mode,
        runId: crypto.randomUUID(),
        parentMessageId: userMsg.id,
        userId: opts.userId ?? null,
      },
    }).catch(() => null);
    if (failedRow) return failedRow.id;
    throw err;
  }

  // 2) create the assistant message row (streaming) + buffer
  // V29 — هوية الدور الكاملة (أمر المالك نقطة ١٤): runId مشترك لكل
  // دورات الانتظار + parentMessageId بيربط الرد بطلبه + userId للعزل.
  const runId = crypto.randomUUID();
  const assistantMsg = await db.message.create({
    data: {
      sessionId,
      role: "assistant",
      content: "",
      status: "streaming",
      model: opts.model ?? null,
      mode,
      runId,
      parentMessageId: userMsg.id,
      userId: opts.userId ?? null,
    },
  });
  const st: TurnStream = createStream(assistantMsg.id, sessionId);
  pushEvent(st, { type: "turn.start", messageId: assistantMsg.id });
  // LAST100 — turn wall-time starts at dispatch (assistant row creation),
  // so the scheduler sweep can settle CreditUsage.latencyMs from the
  // finished value instead of leaving it NULL forever.
  recordTurnStart(assistantMsg.id);

  // PARITY-RESET — جسر وكيل هيرمس الحقيقي: في الإنتاج (أو وضع التطوير
  // SELENA_HERMES_DEV) الدور بيتنفذ على وكيل هيرمس نفسه (مهارات/أدوات/
  // MCP حية) عبر /api/ws. chat=مسار live السريع · work=الوكيل الكامل.
  // المعاينة (بدون جسر) بتفضل على المحرك المحلي زي ما هي.
  const { hermesAgentActive, generateAndPersistViaHermes, effectiveHermesCookie } =
    await import("./hermes-agent");
  const hermesCookie = effectiveHermesCookie(opts.cookie);
  // LAST200 — dispatch attempted from here (bridge or local path):
  // the turn reached the model stage. Marked after the assistant row
  // exists, so a pre-dispatch failure can never claim model stage.
  if (fileStage.hasFiles) markFileStageReached(fileStage, "file-model");
  if (hermesAgentActive() && hermesCookie) {
    const sessionTitleRow = await db.chatSession.findUnique({
      where: { id: sessionId },
      select: { title: true },
    }).catch(() => null);
    const sessionTitle =
      sessionTitleRow?.title || userText.replace(/\s+/g, " ").slice(0, 42) || "محادثة سيلينا";
    // T4 — الجسر بياخد مرفقات الكومبوزر + ملفات المكتبة المختارة معًا
    // (selected-files-only: اللي المستخدم اختاره صراحةً بس — مفيش بلوك
    // لكل ملفات المستخدم). الصور/PDF native RPCs والنصوص inline جوّه
    // البرومبت (قرار STEP 0 في hermes-agent.ts).
    // (QUOTA-LOCKS-REMOVAL 2026-11-18 — استكمال 2026-11-10) أُلغي سقف
    // الـ 8 ملفات للدور الواحد (كومبوزر + مختارة معًا): كل المرفقات
    // تُمرَّر، وميزانية التوكنات هي الحاكم. الملفات المختارة هنا
    // بنسختها الأصلية (hermesSelectedFiles) لا بنسخة الوصف النصي وحدها.
    const combinedBridgeAttachments = [
      ...(opts.attachments ?? []),
      ...hermesSelectedFiles,
    ];
    const bridgeAttachments = combinedBridgeAttachments;
    const bridgeAttachFailures: Array<{ name: string; reason: string }> = [
      ...selectedFileFailures,
    ];
    // P7 (20261004): turn watchdog for conversational modes — the bridge's
    // recovery machinery can stall without a terminal event (observed: live-
    // fallback re-submit after a repetition-loop truncation hung while the
    // SSE consumer blocked on heartbeats forever). Whatever happens upstream,
    // the user's stream MUST close before the SSE route's 300s maxDuration.
    // Work mode stays uncapped: legitimate long tasks + SSE replay.
    const turnDeadlineMs = mode === "work" ? Infinity : 290_000;
    // THINKING-DEFAULT-HIGHEST (2026-11-15 · owner order «الديفولت بتاع التفكير يكون اعلي حاجة», option 1 — keep C1 speed):
    // The C1 gate already ran upstream (route.ts / turn-dispatch.ts) on the RAW thinking value, so a turn that reaches
    // runTurn is Phase-1-ineligible by construction. Only here, on the gateway-dispatch path, is a default ("none")
    // effort raised to the highest level ("ultra"). An explicitly-picked level is never overridden.
    // NOTE — an explicitly-picked "none" is indistinguishable from the default: the client sends only the level
    // (store.ts:1027, no explicitness marker) and UserSettings stores only the level, so a user who picked
    // «مطفي / رد سريع» and whose turn is gateway-bound also thinks at ultra (known limitation;
    // Phase-1-eligible turns are unaffected — they never reach runTurn). The stored default stays "none" everywhere;
    // the C1 gate input is untouched. Local fallback (generateAndPersist below) is unchanged — gateway path only.
    const requestedThinking: ThinkingLevel = opts.thinking ?? "none";
    const gatewayThinking: ThinkingLevel = requestedThinking === "none" ? "ultra" : requestedThinking;
    console.log(`[thinking-default] gateway turn msg=${assistantMsg.id} session=${sessionId} mode=${mode} requested=${requestedThinking} effective=${gatewayThinking}`);
    const hermesTurn = generateAndPersistViaHermes({
      sessionId,
      assistantMessageId: assistantMsg.id,
      userText,
      model: opts.model ?? null,
      modelProvider: opts.modelProvider ?? null, // T5 — المزوّد الصريح
      modelExplicit: opts.modelExplicit === true, // PARITY-B4-FIX — الاختيار الصريح بيقود الدور
      mode,
      thinking: gatewayThinking,
      cookie: hermesCookie,
      title: sessionTitle,
      ...(bridgeAttachments.length ? { attachments: bridgeAttachments } : {}),
      userId: opts.userId ?? null,
      botPersona: opts.botPersona ?? null,
      freeFallback: opts.freeFallback === true,
      ...(bridgeAttachFailures.length ? { attachFailures: bridgeAttachFailures } : {}),
      // LAST200 — the file-stage tracker travels into the bridge so
      // Hermes-turn records (moaMeta) carry the same stage evidence.
      fileStageTracker: fileStage,
    });
    hermesTurn.catch(() => undefined); // P7: the losing side of the race never goes unhandled
    // DAILY-TOKEN — خصم الدور من الميزانية المشتركة عند اكتماله:
    // نقطة القياس الوحيدة (chat/work/scheduled كلها تمرّ هنا).
    // يُخصم من توكنات المزوّد المبلّغ عنها (turn_usage) بعد الوزن
    // — لا يُفشل الدور أبدًا (الدور سُلّم فعلًا)، وفشل الخصم
    // يُسجَّل فقط (انظر chargeModelUsage). دور بلا usage (مسار
    // قديم) لا يُخصم — فجوة موثّقة، لا رقم مخترع.
    // TOKEN-COUNTING (owner order 2026-11-07): counting runs for EVERY
    // delivered DONE turn — superadmin/admin turns are exempt from
    // DEDUCTION (no limits, standing rule) and welcome turns are free,
    // but their true token count is still recorded. Only the budget
    // deduct is skipped for them (see chargeModelUsage `deduct`).
    const budgetExempt =
      opts.skipBudgetCharge === true ||
      opts.user?.role === "admin" ||
      opts.user?.role === "superadmin";
    if (opts.userId) {
      void hermesTurn.then(async (out) => {
        try {
          // FIX3-BRIDGE-RETURN: generateAndPersistViaHermes now returns its
          // TurnOutcome on the DONE branch only, and null on every other
          // terminal branch (cancelled/failed/empty/exception) — so a defined
          // outcome here MEANS a delivered DONE turn, and only DONE turns
          // charge. The ok check is belt-and-braces for that invariant.
          const outObj = out as unknown as { ok?: unknown; usage?: Record<string, unknown> | null } | null;
          if (!outObj?.ok) return;
          const u = outObj.usage ?? null;
          if (!u) return;
          console.log("[daily-budget] charge outcome received (messageId=" + assistantMsg.id + ", input=" + String(u.input ?? u.input_tokens ?? "?") + ", output=" + String(u.output ?? u.output_tokens ?? "?") + ")");
          const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
          // LOUD-SKIP (hardening): a DONE turn carrying a usage object but no
          // token keys in either spelling must never again skip charging
          // silently (the E-gate failure mode). Log-only: never fails the
          // turn, never fires for usage-bearing stub turns.
          if (num(u.input_tokens ?? u.input) == null && num(u.output_tokens ?? u.output) == null && num(u.reasoning_tokens ?? u.reasoning) == null) {
            console.warn("[daily-budget] DONE turn with usage object but no token keys - no charge (messageId=" + assistantMsg.id + ")");
          }
          const { chargeModelUsage } = await import("./plan-quota");
          await chargeModelUsage(
            opts.userId as string,
            {
              model: (typeof u.model === "string" ? u.model : null) ?? opts.model ?? null,
              // FIX-CHARGE: Hermes turn_usage keys are input/output/reasoning;
              // the recovery path uses input_tokens/output_tokens/reasoning_tokens.
              // Accept both spellings (canonical first). Bridge shape and
              // moaMeta/bubble display are untouched.
              inputTokens: num(u.input_tokens ?? u.input),
              outputTokens: num(u.output_tokens ?? u.output),
              reasoningTokens: num(u.reasoning_tokens ?? u.reasoning),
            },
            assistantMsg.id,
            { deduct: !budgetExempt },
          );
        } catch { /* خصم الدور لا يُفشل الدور أبدًا */ }
      }).catch(() => undefined);
    }
    void Promise.race([
      hermesTurn,
      ...(turnDeadlineMs === Infinity ? [] : [
        new Promise<never>((_, reject) => {
          setTimeout(() => reject(new Error(
            "P7-WATCHDOG: انتهت مهلة الدور (٥ دقايق) — الدور اتقفل لحمايتك من دور معلّق. جرّب تاني | Turn watchdog: the turn was closed after 5 minutes to protect you from a stuck turn. Try again"
          )), turnDeadlineMs);
        }),
      ]),
    ]).catch(async (err) => {
      // WORKER-C — cancel reason for the race catch. Priority (see
      // reasonForRaceCatch): a user press wins over a concurrent
      // watchdog expiry; a watchdog-only expiry is a timeout cancel
      // (previously mislabelled "failed"); any other error is not a
      // cancel and falls through to the failed path below. The pin
      // is guarded to streaming/waiting only — a terminal state that
      // already won (done/failed/cancelled) is never overwritten.
      const rawRaceErr = (err as Error).message ?? "";
      const raceReason = reasonForRaceCatch({
        watchdogFired: isWatchdogError(rawRaceErr),
        userCancelRequested: isCancelRequested(assistantMsg.id),
      });
      const rowBefore = await db.message.findUnique({
        where: { id: assistantMsg.id },
        select: { status: true },
      }).catch(() => null);
      if (raceReason && (rowBefore?.status === "streaming" || rowBefore?.status === "waiting")) {
        finishTurn(assistantMsg.id);
        await db.message.update({
          where: { id: assistantMsg.id },
          data: {
            ...cancelPinFields(raceReason, assistantMsg.createdAt),
            ...consumeStreamTelemetry(assistantMsg.id, { includeTail: true }),
            // Timeout keeps the watchdog text in `error` so the user
            // still sees WHY the turn closed; user-pressed carries
            // no error (a stop is not a failure).
            ...(raceReason === "timeout" ? { error: rawRaceErr.slice(0, 500) } : {}),
          },
        }).catch(() => undefined);
        await emitPetState(st, opts.userId, "idle");
        cancelStream(st);
        clearCancel(assistantMsg.id);
        return;
      }
      if (rowBefore?.status === "cancelled") {
        cancelStream(st);
        return;
      }
      // PROMPT3-P1: the watchdog's "failed" must not overwrite a user
      // cancellation that landed while the race was settling.
      const { friendlyTurnError } = await import("./hermes-agent");
      // LAST100 — this race catch is a turn-failure write path: it used
      // to store the generic message with NO engine attribution, which
      // is exactly how failed turns ended up engine-NULL in the
      // last-100 cohort. Now: coded error + hermes-agent attribution.
      // LAST200 — resolve through the file-stage tracker: a generic
      // downstream failure after a recorded file-stage failure now
      // carries the file stage instead of a generic hermes code.
      const rawErr = (err as Error).message ?? "خطأ غير معروف في جسر هيرمس";
      const hermesErrClass = resolveTurnFailure(rawErr, "hermes-stream", fileStage);
      const msg = codeTurnError(hermesErrClass.stage, hermesErrClass.cls, friendlyTurnError(rawErr, {
        model: opts.model ?? null,
        provider: opts.modelProvider ?? null,
      }));
      // PROMPT3-FINAL — فحص ثانٍ بعد الـ await: إلغاء Hermes الحقيقي
      // قد يكون ثبّت cancelled أثناء انتظار الاستيراد أعلاه؛ كتابة
      // failed هنا فوقه ستعيد النتيجة إلى failed. لا كتابة فوق cancelled.
      const rowNow = await db.message.findUnique({
        where: { id: assistantMsg.id },
        select: { status: true },
      }).catch(() => null);
      if (rowNow?.status === "cancelled") {
        cancelStream(st);
        return;
      }
      await emitPetState(st, opts.userId, "error");
      failStream(st, msg);
      const raceWallMs = finishTurn(assistantMsg.id);
      // LAST200 — the failure write also records the requested model
      // explicitly (codedFailureData omits it when unknown, so the
      // dispatch-time value is never clobbered to null).
      await db.message.update({
        where: { id: assistantMsg.id },
        // WORKER-C — response time on the failed row too.
        data: { ...codedFailureData({ stage: hermesErrClass.stage, cls: hermesErrClass.cls, message: msg, engine: "hermes-agent", model: opts.model ?? null }), ...terminalTimingWithWall(raceWallMs, assistantMsg.createdAt), ...consumeStreamTelemetry(assistantMsg.id, { includeTail: true }) },
      }).catch(() => undefined);
    });
    return assistantMsg.id;
  }

  // fire-and-forget — the route returns immediately
  void generateAndPersist({
    sessionId,
    assistantMessageId: assistantMsg.id,
    userText,
    model: opts.model ?? null,
    cookie: opts.cookie,
    mode,
    thinking: opts.thinking ?? "none",
    attachments: opts.attachments,
    selectedFiles: selectedFiles.length ? selectedFiles : undefined,
    userId: opts.userId ?? null,
    displayName: opts.displayName ?? null, // NAME-ADDRESS 2026-11-15 (R3 fix): thread to buildContextWindow via GenerateArgs
    // V34 — حقن sessionId في سياق الأدوات: حارس منع تضاعف المهام المجدولة
    // (تشغيلة مهمة بتعرف إنها تشغيلة من جلستها = sessionId بتاع المهمة)
    user: { ...(opts.user ?? { userId: opts.userId ?? null }), sessionId },
    st,
    runId,
  }).catch(async (err) => {
    if (err instanceof TurnCancelledError) {
      // V29 — الإلغاء حالة نهائية قانونية (مش فشل)
      // WORKER-C — user-pressed + response time + in-process wall.
      finishTurn(assistantMsg.id);
      await db.message.update({
        where: { id: assistantMsg.id },
        data: { ...cancelPinFields("user-pressed", assistantMsg.createdAt), ...consumeStreamTelemetry(assistantMsg.id, { includeTail: true }) },
      }).catch(() => undefined);
      // V29-PET — الدور قفل → البتكس يرجع idle (قبل قفل الستريم عشان
      // الحدث يوصل للمشتركين الحيين قبل الـdone/cancelled)
      await emitPetState(st, opts.userId, "idle");
      cancelStream(st);
      clearCancel(assistantMsg.id);
      return;
    }
    // POST-LIVEFIX3: ?? لا يغطي رسالة فارغة "" — والفارغة كانت
    // تُخزَّن error="" فيُنتج فشلًا بلا تفاصيل لاحقًا. || يغطيها.
    // LAST100 — coded error + local-engine attribution (same
    // engine-NULL root cause as the Hermes race catch above).
    // LAST200 — resolve through the file-stage tracker (see above).
    const rawLocalErr = (err as Error).message || "خطأ غير معروف";
    const localErrClass = resolveTurnFailure(rawLocalErr, "engine", fileStage);
    const msg = codeTurnError(localErrClass.stage, localErrClass.cls, rawLocalErr);
    // V29-PET — غلطة → البتكس زعلان (قبل failStream بنفس السبب)
    await emitPetState(st, opts.userId, "error");
    failStream(st, msg);
    const localWallMs = finishTurn(assistantMsg.id);
    // LAST200 — local failure rows also carry the Hermes-turn evidence
    // record (fileStage) in moaMeta, so the file stage is provable for
    // local turns exactly as for bridge turns; model recorded when known.
    await db.message.update({
      where: { id: assistantMsg.id },
      data: {
        ...codedFailureData({ stage: localErrClass.stage, cls: localErrClass.cls, message: msg, engine: "local-engine", model: opts.model ?? null }),
        ...(fileStage.hasFiles || fileStage.failedAt
          ? { moaMeta: JSON.stringify({ fileStage: fileStageSummary(fileStage) }) }
          : {}),
        // WORKER-C — response time on the failed row too.
        ...terminalTimingWithWall(localWallMs, assistantMsg.createdAt),
        ...consumeStreamTelemetry(assistantMsg.id, { includeTail: true }),
      },
    }).catch(() => undefined);
  });

  return assistantMsg.id;
}

interface GenerateArgs {
  sessionId: string;
  assistantMessageId: string;
  userText: string;
  model: string | null;
  cookie?: string;
  mode: ChatMode;
  thinking: ThinkingLevel;
  attachments?: { name: string; mime: string; dataBase64: string }[];
  // V35 (§8) — الملفات المختارة صراحةً من مكتبة المستخدم: لو موجودة،
  // نطاق المهمة بيقتصر عليها (محتوى + ميتاداتا) — بدل بلوك كل الملفات.
  selectedFiles?: { name: string; mime: string; dataBase64: string }[];
  userId?: string | null;
  // NAME-ADDRESS 2026-11-15 (deploy-time fix R3): displayName threaded from
  // runTurn so buildContextWindow can build the name line (was `opts.*`
  // inside buildContextWindow, where no `opts` exists — tsc error).
  displayName?: string | null;
  user?: ToolUserContext; // V32 — سياق الفوترة لأدوات الوسائط (نفس حصص المسارات)
  st: TurnStream;
  runId?: string | null; // V29 — هوية الدور (idempotency + تتبع)
  waitCount?: number; // V29 — دورات الانتظار المستهلكة قبل كده
  continuation?: boolean; // V29 — الدور ده استكمال تلقائي لمهمة منتظرة
  priorText?: string; // V29 — آخر ما قاله الوكيل قبل الانتظار (سياق الاستكمال)
  waitReason?: string; // V30 — سبب آخر وقفة (كسر حلقة التكرار الحتمية)
}

// ── بناء السياق الضخم: نافذة توكن + ملخص دوّار ──
// بيقرأ السجل (لحد ٤٠٠٠ رسالة) وياخد من الآخر لحد الميزانية، ولو
// الرسايل القديمة عدت الميزانية بيتولّد/بيتجدد ملخص مضغوط بيتحقن
// فوق الرسايل — فالمحادثة بتفضل فاكرا كل حاجة جوه ميزانية ضخمة
// (١M للشات / ٣M للشغل) بلا ما أي موديل يقع.
async function buildContextWindow(
  sessionId: string,
  mode: ChatMode,
  excludeId: string,
  onEvent: (ev: ToolEvent) => void,
  // NAME-ADDRESS 2026-11-15 (deploy-time fix R3): name inputs for the system
  // message; optional so resume paths (no displayName in scope) still compile.
  displayName?: string | null,
  userId?: string | null
): Promise<{ messages: ChatMessage[]; contextTokens: number; compacted: boolean }> {
  const session = await db.chatSession.findUnique({ where: { id: sessionId } }).catch(() => null);
  const all = await db.message.findMany({
    where: { sessionId, NOT: { id: excludeId }, status: { not: "failed" } },
    orderBy: { createdAt: "asc" },
    // PARITY-B4 (§1): الوضع السريع بياخد آخر المحادثة بس (سقف صفوف
    // صغير — نافذة خفيفة فورية) · الشات/الشغل سقفهم الكامل.
    take: mode === "fast" ? FAST_ROW_CAP : CONTEXT_HARD_ROW_CAP,
  });
  const budget =
    mode === "work" ? CONTEXT_BUDGET_WORK : mode === "fast" ? CONTEXT_BUDGET_FAST : CONTEXT_BUDGET_CHAT;

  // نافذة من الآخر ضمن الميزانية
  let used = 0;
  let cutAt = all.length; // أول رسالة داخل النافذة
  for (let i = all.length - 1; i >= 0; i--) {
    const t = estTokens(all[i].content);
    if (used + t > budget) break;
    used += t;
    cutAt = i;
  }
  const kept = all.slice(cutAt);
  const older = all.slice(0, cutAt);

  // الملخص الدوّار — بيتجدد لما رسايل جديدة تعدي الميزانية
  let summary = session?.summary ?? null;
  const summaryUpTo = session?.summaryUpTo ?? null;
  let compacted = false;
  if (older.length) {
    const lastOlderAt = new Date(older[older.length - 1].createdAt);
    if (!summaryUpTo || summaryUpTo < lastOlderAt) {
      const newlyOlder = older.filter((m) => !summaryUpTo || m.createdAt > summaryUpTo);
      if (newlyOlder.length) {
        onEvent({
          tool: "context_compact",
          status: "running",
          labelAr: "ضغط السياق الذكي",
          detail: `${newlyOlder.length} رسالة قديمة → ملخص محفوظ`,
        });
        summary = await refreshRollingSummary(summary, newlyOlder, mode);
        await db.chatSession
          .update({ where: { id: sessionId }, data: { summary, summaryUpTo: lastOlderAt } })
          .catch(() => undefined);
        compacted = true;
        onEvent({
          tool: "context_compact",
          status: "done",
          labelAr: "ضغط السياق الذكي",
          detail: "المحادثة فاكرا كل حاجة — السياق اتضغط ومكملش",
        });
      }
    }
  }

  // NAME-ADDRESS 2026-11-15: سطر الاسم المحقون في كل دور (معروف → ناديه بيه؛
  // غير معروف → اسألي مرة واحدة). displayName بييجي من الجلسة (resolveUser).
  const system: ChatMessage = {
    role: "system",
    content:
      (mode === "work" ? WORK_SYSTEM : mode === "fast" ? FAST_SYSTEM : SELENA_SYSTEM) +
      "\n\n" +
      nameAddressLine(displayName ?? null, userId ?? null),
  };
  const messages: ChatMessage[] = [system];
  if (summary && summary.trim()) {
    messages.push({
      role: "system",
      content: `ملخص الجزء القديم من المحادثة (ضغط تلقائي — المضمون محفوظ، كمّلي منه كأنه حصل):
${summary.slice(0, 24000)}`,
    });
  }
  for (const m of kept) {
    messages.push({
      role: (m.role === "assistant" ? "assistant" : "user") as ChatMessage["role"],
      content: m.content.split("[[SELENA_META]]")[0].split("[[TOOL_RESULT]]")[0].trim(),
    });
  }
  return { messages, contextTokens: used + estTokens(summary ?? ""), compacted };
}

/** تجديد الملخص الدوّار: الملخص القديم + الرسايل اللي عدت النافذة → ملخص واحد */
async function refreshRollingSummary(
  prevSummary: string | null,
  newlyOlder: { role: string; content: string }[],
  mode: ChatMode
): Promise<string | null> {
  if (!newlyOlder.length && prevSummary) return prevSummary;
  const lines = newlyOlder
    .slice(-160) // دفعة آمنة للتلخيص
    .map((m) => `${m.role === "assistant" ? "سيلينا" : "المستخدم"}: ${m.content.split("[[SELENA_META]]")[0].slice(0, 1200)}`)
    .join("\n");
  const system =
    "إنتِ مضغّط محادثات. حوّل المحادثة دي لملخص كثيف بكل الحقايق المهمة (أسماء/أرقام/قرارات/مهام/أكواد/نتايج) بدون أي رأي. رد بالملخص بس — نقاط قصيرة.";
  try {
    const out = await llmComplete({
      messages: [
        { role: "system", content: system },
        {
          role: "user",
          content: `${prevSummary ? `الملخص القديم (حدّثيه ودمّجيه):
${prevSummary.slice(0, 12000)}

` : ""}الرسايل الجديدة اللي محتاجة تندمج:
${lines.slice(0, 60000)}`,
        },
      ],
      thinking: mode === "work" ? "low" : "none",
    });
    const clean = out.split("[[")[0].trim();
    if (clean) return clean.slice(0, 24000);
  } catch {
    // التلخيص فشل — نكمل بالملخص القديم + لقطة نصية مختصرة
  }
  const fallback = `${prevSummary ? prevSummary.slice(0, 12000) + "\n\n" : ""}${lines.slice(0, 40000)}`;
  return fallback || null;
}

/** إنقاذ السياق (لو موديل وقف بسبب السياق): قص نصي فوري عنيف —
 * نحتفظ بالنظام + الملخص + آخر شوية رسايل — والموديل التالي يكمل */
function rescueCompact(messages: ChatMessage[]): ChatMessage[] {
  const system = messages.filter((m) => m.role === "system").slice(0, 2);
  const tail = messages.filter((m) => m.role !== "system").slice(-6);
  return [...system, ...tail];
}

// ---- محرك الملفات: استخراج سياق المرفقات (نصوص + وصف الصور) ----
async function buildAttachmentContext(
  attachments: { name: string; mime: string; dataBase64: string }[],
  onEvent: (ev: ToolEvent) => void,
  // B-FIX-2 (2026-11-18): the owner's uid, so the PDF branch below can
  // extract text via pdftotext (temp file under the user's own tree).
  // Null keeps the old binary-note behaviour for callers without a user.
  uid?: string | null
): Promise<string> {
  const parts: string[] = [];
  const label = "محرك الملفات";
  onEvent({ tool: "file_engine", status: "running", labelAr: label, detail: `${attachments.length} ملفات` });
  for (let i = 0; i < attachments.length; i++) {
    const a = attachments[i];
    try {
      // B5-PATCH (١) — الفيديو قناتين معًا: لقطات بصرية (visionText
      // بطوابع زمنية) + تفريغ الصوت (سلسلة STT الحالية) في سياق واحد
      // يربط المشاهد بالكلام. فشل قناة واحدة مش بيسقط التحليل.
      if (a.mime.startsWith("video/") || /\.(mp4|mov|avi|mkv|webm|3gp|m4v)$/i.test(a.name)) {
        const { analyzeVideo, formatVideoAnalysisBlock } = await import("./video-analysis");
        const va = await analyzeVideo(a.dataBase64, a.mime, a.name);
        parts.push(`ملف رقم ${i + 1} — ${a.name} (فيديو — تحليل متعدد الوسائط):\n${formatVideoAnalysisBlock(a.name, va)}`);
      } else if (a.mime.startsWith("image/")) {
        const { visionText } = await import("./tts");
        const desc = await visionText(a.dataBase64, `وصف محتوى الصورة دي بالتفصيل للتحليل.`);
        parts.push(`ملف رقم ${i + 1} — ${a.name} (صورة):\n${desc.slice(0, 2000)}`);
      } else if (a.mime.startsWith("audio/") || /\.(mp3|wav|webm|ogg|m4a|aac|opus|amr)$/i.test(a.name)) {
        // V32 — AI Capability Parity: الصوتيات بتتفترغ بنفس محرك ASR —
        // الوكيلة بتسمع الفويس نوت المرفق (قبل كده كانت بتتزار كثنائي)
        try {
          const { transcribe } = await import("./tts");
          const text = await transcribe(a.dataBase64, a.mime || "audio/webm");
          parts.push(`ملف رقم ${i + 1} — ${a.name} (صوت — تفريغ كامل):\n${text.slice(0, 4000) || "(مفيش كلام واضح في التسجيل)"}`);
        } catch (err) {
          parts.push(`ملف رقم ${i + 1} — ${a.name} (صوت): تعذر التفريغ (${(err as Error).message?.slice(0, 80)}) — جربي transcribe_audio بعدين.`);
        }
      } else if (
        /text|json|csv|md|javascript|xml|html|markdown|plain|\.txt|\.md|\.csv|\.json/i.test(a.mime) ||
        /\.(txt|md|csv|json|xml|html|js|ts|py)$/i.test(a.name)
      ) {
        const text = Buffer.from(a.dataBase64, "base64").toString("utf8");
        parts.push(`ملف رقم ${i + 1} — ${a.name} (نص):\n${text.slice(0, 14000)}`);
      } else if (
        (a.mime === "application/pdf" || /\.pdf$/i.test(a.name)) &&
        uid
      ) {
        // B-FIX-2 (2026-11-18): the local engine used to see a PDF as
        // "ملف ثنائي — محتاج معالجة خاصة" — zero content — so any
        // local-engine turn with a PDF was file-blind by construction.
        // Extract the text layer with pdftotext, like the library path.
        // A malformed PDF yields an honest failure note, never
        // apology-as-content (LAST100 rule).
        const { extractPdfTextFromBase64 } = await import("./user-files");
        const r = await extractPdfTextFromBase64(uid, a.dataBase64);
        if (r.ok) {
          const text = r.text.slice(0, 14000);
          parts.push(
            `ملف رقم ${i + 1} — ${a.name} (PDF — نص مستخرج):\n${text}${r.text.length > text.length ? "\n…[اقتطاع — النص الكامل أطول من حد السياق]" : ""}`
          );
        } else {
          parts.push(
            `ملف رقم ${i + 1} — ${a.name} (PDF): تعذر استخراج النص — الملف قد يكون تالفًا أو بلا طبقة نصية قابلة للقراءة؛ اطلب من المستخدم إعادة إرساله أو إعادة تصديره من مصدره.`
          );
        }
      } else {
        parts.push(`ملف رقم ${i + 1} — ${a.name} (${a.mime || "نوع مجهول"}): ملف ثنائي (${Math.ceil(a.dataBase64.length * 3 / 4 / 1024)}KB) — محتاج معالجة خاصة لو محتاج تحليله.`);
      }
    } catch (err) {
      parts.push(`ملف رقم ${i + 1} — ${a.name}: تعذر استخراج المحتوى (${(err as Error).message?.slice(0, 80)}).`);
    }
  }
  onEvent({ tool: "file_engine", status: "done", labelAr: label, detail: "تمت الفهرسة" });
  return `${fileEngineBlock(attachments.map((a) => a.name))}\n\nمحتوى الملفات المفهرسة:\n\n${parts.join("\n\n")}`;
}

// ---- MoA (شات الشغل): مخطط → منفذ → دمج + مدقق (الخلطة اللي المالك
// بيحددها ويغيّرها بنفسه من منتقي MoA — أمر V24) ----
async function moaPlan(
  userText: string,
  plannerModel: string | null,
  _cookie?: string
): Promise<string> {
  const plan = await llmComplete({
    model: plannerModel || null,
    messages: [
      {
        role: "system",
        content:
          "إنتِ «المخطط» في خلطة وكلاء (MoA). مهمتك: خطة تنفيذ مختصر (٣-٦ نقاط) للمهمة دي — الخطوات والأدوات المطلوبة بس، بدون تنفيذ. رد بالعربي وبنقاط قصيرة.",
      },
      { role: "user", content: userText.slice(0, 4000) },
    ],
  });
  return plan.split("[[")[0].trim().slice(0, 1500);
}

function looksLikeBigTask(text: string): boolean {
  if (text.length >= 240) return true;
  return /مهمة|مشروع|خطة|ابحث و|حلل|لخص|اعمل تقرير|قارن|دراسة|implement|build|design/i.test(text);
}

// ── V29: دورة الانتظار — الحفظ + المجدول ─────────────────────────
// الوكيل قرر يستنى: بنحفظ رده بحالة waiting (مش done!)، بنبلّغ الـSSE،
// وبنجدول استكمال تلقائي detached — المستخدم يقفل التطبيق براحته.
interface WaitingArgs extends GenerateArgs {
  finalText: string;
  waitCount: number;
  waitReason?: string; // V30 — سبب الوقفة من args أداة wait_continue المنظّمة
}

async function enterWaitingCycle(args: WaitingArgs): Promise<void> {
  const { assistantMessageId, st, finalText, waitCount } = args;
  // النص الظاهر بس (بدون بلوك الميتا) — نفس معاملة الحفظ النهائي
  const parsed = parseToolCalls(finalText);
  const visible = parsed.content
    .split("[[SELENA_META]]")[0]
    .split("[[TOOL_RESULT]]")[0]
    .trim();
  const savedContent = visible || "شغالة على المهمة في الخلفية - الاستكمال التلقائي شغال.";
  const reason = (args.waitReason || visible).replace(/\s+/g, " ").slice(0, 200);

  // ١) الحفظ بحالة waiting — الدور لسه شغال (مش COMPLETED)
  await db.message.update({
    where: { id: assistantMessageId },
    data: {
      content: savedContent.slice(0, 4000),
      status: "waiting",
      waitCount: waitCount + 1,
      waitReason: reason,
    },
  }).catch(() => undefined);

  // ٢) إشعار الواجهة: المؤشر بيفضل ظاهر بحالة «شغالة في الخلفية»
  replaceText(st, savedContent);
  pushEvent(st, {
    type: "tool",
    tool: "run_waiting",
    status: "running",
    labelAr: "المهمة شغالة في الخلفية",
    detail: "سيلينا هتكمل لوحدها — مش محتاج تعمل حاجة",
  });
  waitStream(st, reason);
  await emitPetState(st, args.userId, "waiting"); // V29-PET — مستني مهمة في الخلفية

  // ٣) idempotency — تايمر واحد بس لكل رسالة
  if (WAIT_SCHEDULED.has(assistantMessageId)) return;
  WAIT_SCHEDULED.add(assistantMessageId);
  setTimeout(() => {
    WAIT_SCHEDULED.delete(assistantMessageId);
    // V30 — الفشل بيتسجل مش بيبتلع: لو الاستكمال نفسه رمى، الشفاء
    // الدوري في المجدول هيعيد الجدولة (مش رسالة منتظرة أبدية).
    void resumeWaitingTurn(assistantMessageId).catch((e) => {
      console.error("[V30-waiting] فشل جدولة استكمال الدور المنتظر:", (e as Error)?.message ?? e);
    });
  }, WAIT_DELAY_MS);
}

// ── V29: استكمال الدور المنتظر ──────────────────────────────
// بينفذ بعد المهلة (أو بعد restart — نفس الدالة بيتنادى من الاسترجاع).
// Idempotency: مفيش استكمال غير لو الرسالة لسه waiting في الداتابيز.
export async function resumeWaitingTurn(assistantMessageId: string): Promise<void> {
  // إلغاء مطلوب أثناء الانتظار → حالة نهائية فورًا
  // WORKER-C — user-pressed + response time; guarded to
  // streaming/waiting so a terminal state that already won is kept.
  const earlyMsg = await db.message
    .findUnique({ where: { id: assistantMessageId }, select: { userId: true, status: true, createdAt: true } })
    .catch(() => null);
  if (isCancelRequested(assistantMessageId)) {
    if (earlyMsg && earlyMsg.status !== "streaming" && earlyMsg.status !== "waiting") {
      clearCancel(assistantMessageId);
      return;
    }
    finishTurn(assistantMessageId);
    await db.message.update({
      where: { id: assistantMessageId },
      data: { ...cancelPinFields("user-pressed", earlyMsg?.createdAt ?? null), ...consumeStreamTelemetry(assistantMessageId, { includeTail: true }) },
    }).catch(() => undefined);
    const st = getStream(assistantMessageId);
    if (st) {
      await emitPetState(st, earlyMsg?.userId ?? null, "idle"); // V29-PET — قبل القفل
      cancelStream(st);
    }
    clearCancel(assistantMessageId);
    return;
  }

  // جلب الرسالة + التحقق من الملكية والحالة (idempotency)
  const msg = await db.message.findUnique({ where: { id: assistantMessageId } }).catch(() => null);
  if (!msg || msg.status !== "waiting" || msg.role !== "assistant") return;

  // البفر: لو مينفعش نلاقي بفر حي (server restart) → واحد جديد
  let st = getStream(assistantMessageId);
  if (!st) st = createStream(assistantMessageId, msg.sessionId);
  // تصفير نص البث قبل الاستكمال — الرسالة بتتحول للإجابة النهائية
  // (نفس سلوك reset جولات الأدوات: بداية نظيفة للنص الجديد)
  st.text = "";
  st.full = "";
  resumeStream(st);
  // LAST100 — resumed turn gets its own wall-time window for latency.
  resetTurnStart(assistantMessageId);
  resetStreamTelemetry(assistantMessageId);
  const petResumeUserId = msg.userId ?? null; // V29-PET — الدور رجع شغال
  void emitPetState(st, petResumeUserId, "thinking");
  pushEvent(st, { type: "reset" });
  pushEvent(st, {
    type: "tool",
    tool: "run_resumed",
    status: "running",
    labelAr: "كمّلت المهمة لوحدي",
    detail: "بنفذ الخطوات الجاية دلوقتي",
  });

  // الدور بيرجع RUNNING في الداتابيز + الواجهة
  await db.message.update({
    where: { id: assistantMessageId },
    data: { status: "streaming" },
  }).catch(() => undefined);

  const session = await db.chatSession.findUnique({ where: { id: msg.sessionId } }).catch(() => null);
  const mode: ChatMode = (msg.mode as ChatMode) === "work" ? "work" : "chat";

  try {
    await generateAndPersist({
      sessionId: msg.sessionId,
      assistantMessageId,
      userText: "", // النص الأصلي موجود في السجل — ده استكمال مش دور جديد
      model: msg.model ?? null,
      mode,
      thinking: "none",
      st,
      runId: msg.runId ?? null,
      waitCount: msg.waitCount,
      continuation: true,
      priorText: msg.content ?? "",
      waitReason: msg.waitReason ?? undefined,
      userId: msg.userId ?? (session?.userId ?? null),
      user: { userId: msg.userId ?? (session?.userId ?? null), sessionId: msg.sessionId }, // V32 — الفوترة بالهوية · V34 — sessionId لحارس تضاعف المهام
    });
  } catch (err) {
    if (err instanceof TurnCancelledError) {
      // WORKER-C — user-pressed + response time.
      finishTurn(assistantMessageId);
      await db.message.update({
        where: { id: assistantMessageId },
        data: { ...cancelPinFields("user-pressed", msg.createdAt), ...consumeStreamTelemetry(assistantMessageId, { includeTail: true }) },
      }).catch(() => undefined);
      await emitPetState(st, msg.userId ?? (session?.userId ?? null), "idle"); // V29-PET — قبل القفل
      cancelStream(st);
      clearCancel(assistantMessageId);
      return;
    }
    // POST-LIVEFIX3: || بدل ?? — رسالة فارغة "" لا تُخزَّن كـerror="".
    // LAST100 — coded error + local-engine attribution (resume path
    // is a turn-failure write path too, not just the main catch).
    // LAST200 — same single failure-write shape (model recorded when
    // known; no tracker exists on the resume path, so classify stands).
    const rawResumeErr = (err as Error).message || "خطأ غير معروف";
    const resumeErrClass = classifyTurnError(rawResumeErr, "engine");
    const errMsg = codeTurnError(resumeErrClass.stage, resumeErrClass.cls, rawResumeErr);
    await emitPetState(st, msg.userId ?? (session?.userId ?? null), "error"); // V29-PET — قبل الفشل
    failStream(st, errMsg);
    const resumeWallMs = finishTurn(assistantMessageId);
    await db.message.update({
      where: { id: assistantMessageId },
      // WORKER-C — response time on the failed row too.
      data: { ...codedFailureData({ stage: resumeErrClass.stage, cls: resumeErrClass.cls, message: errMsg, engine: "local-engine", model: msg.model ?? null }), ...terminalTimingWithWall(resumeWallMs, msg.createdAt), ...consumeStreamTelemetry(assistantMessageId, { includeTail: true }) },
    }).catch(() => undefined);
  }
}

// ── P2: استكمال الدور المقطوع بإعادة تشغيل العملية ────────────────
// A streaming assistant row whose process died mid-turn used to end
// failed (healStuckStreams) and the user had to press Retry — the turn
// did NOT survive. This re-runs the generation on the SAME assistant
// row, from the saved user message (parentMessageId), so the turn
// completes with a full reply and no user action.
//
// Same billing shape as the V29 waiting-resume (the approved pattern):
// no new reservation — the original turn's reservation already exists
// and only DONE turns charge; the usage sweep settles from the row
// status. No cookie is needed (local generateAndPersist path, like
// resumeWaitingTurn). Attachments stored on the user message are
// re-read (composer base64 + library fileIds re-resolved best-effort).
//
// The partial text generated before the restart is NOT continued
// byte-for-byte: the buffer is reset and the reply is regenerated
// whole from the conversation (the user message + history are intact
// in the DB). "Survival" = the turn completes with a complete reply.
export async function resumeInterruptedTurn(assistantMessageId: string): Promise<boolean> {
  const msg = await db.message.findUnique({ where: { id: assistantMessageId } }).catch(() => null);
  if (!msg || msg.role !== "assistant" || msg.status !== "streaming") return false;

  // Cancel requested while dead → terminal cancelled, like resumeWaitingTurn.
  if (isCancelRequested(assistantMessageId)) {
    finishTurn(assistantMessageId);
    await db.message
      .update({
        where: { id: assistantMessageId },
        data: { ...cancelPinFields("user-pressed", msg.createdAt), ...consumeStreamTelemetry(assistantMessageId, { includeTail: true }) },
      })
      .catch(() => undefined);
    const st0 = getStream(assistantMessageId);
    if (st0) {
      await emitPetState(st0, msg.userId ?? null, "idle");
      cancelStream(st0);
    }
    clearCancel(assistantMessageId);
    return false;
  }

  // The original user text is the regeneration input.
  const parent = msg.parentMessageId
    ? await db.message.findUnique({ where: { id: msg.parentMessageId } }).catch(() => null)
    : null;
  const userText = parent && parent.role === "user" ? String(parent.content ?? "").trim() : "";
  if (!userText) {
    // Nothing to regenerate from — fail honestly (guarded to streaming).
    const bailRaw = "تعذّر استكمال الدور بعد إعادة التشغيل — جرّب تاني";
    const bailCls = classifyTurnError(bailRaw, "engine");
    const bailMsg = codeTurnError(bailCls.stage, bailCls.cls, bailRaw);
    const bailSt = getStream(assistantMessageId);
    if (bailSt) failStream(bailSt, bailMsg);
    await db.message
      .update({
        where: { id: assistantMessageId },
        data: { ...codedFailureData({ stage: bailCls.stage, cls: bailCls.cls, message: bailMsg, engine: "local-engine", model: msg.model ?? null }), ...terminalTimingWithWall(finishTurn(assistantMessageId), msg.createdAt) },
      })
      .catch(() => undefined);
    return false;
  }

  // Buffer: reuse the one claimed by recoverInterruptedTurns (or make one).
  let st = getStream(assistantMessageId);
  if (!st) st = createStream(assistantMessageId, msg.sessionId);
  st.text = "";
  st.full = "";
  resumeStream(st);
  resetTurnStart(assistantMessageId);
  resetStreamTelemetry(assistantMessageId);

  const session = await db.chatSession.findUnique({ where: { id: msg.sessionId } }).catch(() => null);
  const mode: ChatMode = msg.mode === "work" ? "work" : msg.mode === "fast" ? "fast" : "chat";
  const userId = msg.userId ?? (session?.userId ?? null);

  // Re-read the turn's files from the stored user-message attachments.
  let attachments: { name: string; mime: string; dataBase64: string }[] = [];
  let selectedFiles: { name: string; mime: string; dataBase64: string }[] = [];
  try {
    const rows = await db.attachment.findMany({
      where: { messageId: parent!.id },
      select: { name: true, mime: true, dataBase64: true, fileId: true },
    });
    for (const r of rows) {
      if (r.dataBase64) {
        attachments.push({ name: r.name, mime: r.mime, dataBase64: r.dataBase64 });
      } else if (r.fileId && userId) {
        // Library file: re-resolve its content best-effort (never fatal).
        try {
          const { readFileForAI } = await import("./user-files");
          const rr = await readFileForAI(userId, { fileId: r.fileId });
          if (rr.ok) {
            selectedFiles.push({
              name: r.name,
              mime: r.mime || "application/octet-stream",
              dataBase64: Buffer.from(rr.content || "", "utf8").toString("base64"),
            });
          }
        } catch { /* file skipped — the turn still completes */ }
      }
    }
  } catch { /* attachments unavailable — the turn still completes */ }

  pushEvent(st, { type: "reset" });
  pushEvent(st, {
    type: "tool",
    tool: "run_resumed",
    status: "running",
    labelAr: "كمّلت الرد لوحدي",
    detail: "الدور اتقطع بإعادة تشغيل — بكمّل الرد دلوقتي",
  });

  try {
    await generateAndPersist({
      sessionId: msg.sessionId,
      assistantMessageId,
      userText,
      model: msg.model ?? null,
      mode,
      thinking: "none",
      st,
      runId: msg.runId ?? null,
      waitCount: msg.waitCount,
      continuation: false,
      userId,
      user: { userId, sessionId: msg.sessionId },
      attachments: attachments.length ? attachments : undefined,
      selectedFiles: selectedFiles.length ? selectedFiles : undefined,
    });
    return true;
  } catch (err) {
    if (err instanceof TurnCancelledError) {
      finishTurn(assistantMessageId);
      await db.message
        .update({
          where: { id: assistantMessageId },
          data: { ...cancelPinFields("user-pressed", msg.createdAt), ...consumeStreamTelemetry(assistantMessageId, { includeTail: true }) },
        })
        .catch(() => undefined);
      await emitPetState(st, userId, "idle");
      cancelStream(st);
      clearCancel(assistantMessageId);
      return false;
    }
    const rawResumeErr = (err as Error).message || "خطأ غير معروف";
    const resumeErrClass = classifyTurnError(rawResumeErr, "engine");
    const errMsg = codeTurnError(resumeErrClass.stage, resumeErrClass.cls, rawResumeErr);
    await emitPetState(st, userId, "error");
    failStream(st, errMsg);
    const resumeWallMs = finishTurn(assistantMessageId);
    await db.message
      .update({
        where: { id: assistantMessageId },
        data: { ...codedFailureData({ stage: resumeErrClass.stage, cls: resumeErrClass.cls, message: errMsg, engine: "local-engine", model: msg.model ?? null }), ...terminalTimingWithWall(resumeWallMs, msg.createdAt), ...consumeStreamTelemetry(assistantMessageId, { includeTail: true }) },
      })
      .catch(() => undefined);
    return false;
  }
}

// ── V29: استرجاع الدورات المنتظرة بعد restart ──────────────
// أي رسالة waiting ملهاش بفر حي في الذاكرة = السيرفر اتعاد تشغيله
// أثناء الانتظار → بنجدول استكمالها فورًا (نقطة ١٩: Restart Recovery).
export async function recoverWaitingTurns(): Promise<number> {
  const waiting = await db.message.findMany({
    where: { role: "assistant", status: "waiting" },
    take: 50,
  }).catch(() => []);
  let resumed = 0;
  for (const m of waiting) {
    if (getStream(m.id)) continue; // لسه حي — الاستكمال الأصلي مجدول
    const age = Date.now() - new Date(m.createdAt).getTime();
    const delay = Math.max(0, WAIT_DELAY_MS - age);
    setTimeout(() => {
      void resumeWaitingTurn(m.id).catch((e) => {
        console.error("[V30-recovery] فشل استكمال دور منتظر:", (e as Error)?.message ?? e);
      });
    }, delay);
    resumed += 1;
  }
  return resumed;
}

// ── V29: إلغاء دور (زرار الإيقاف في الواجهة) ────────
// لو الوكيل شغال: بينتطلب الإلغاء وبيتنفذ في أقرب نقطة أمان.
// لو منتظر: بينتقل للحالة النهائية فورًا.
// PROMPT3-FINAL — زر الإيقاف يستدعي الآن مسار الإلغاء الحقيقي
// نفسه (cancelHermesTurn) أولًا، لا علامة محلية فقط: إن كان هناك
// دور Hermes حي مطابق للرسالة، يُوقف وكلاؤه الفرعيون ويُغلق WS
// الخاص به وتُثبَّت cancelled فورًا فيُرجع "cancelled". إن لم يكن
// هناك دور حي (محرك محلي، أو دور انتهى/لم يُسجَّل بعد)، يعود
// المسار للعلامة المحلية القديمة ("requested") ولحارس الترسيخ.
// فشل استدعاء Hermes نفسه لا يمنع الإلغاء المحلي أبدًا.
export interface CancelTurnResult {
  result: "cancelled" | "requested";
  /** توقّف الدور فعليًا داخل Hermes (رد interrupted) — حتى لو فشل تثبيت الحالة. */
  hermesCancelled: boolean;
  /** اكتمل تثبيت الحالة النهائية cancelled على صف الرسالة. */
  pinCompleted: boolean;
}
export async function cancelTurn(
  assistantMessageId: string,
  // WORKER-C — cancel reason. Default "user-pressed": the chat stop
  // route. Room orchestration passes "system" (cancelRoomTurns) —
  // the room system cancels the turn, not the turn's own stop button.
  // "timeout" is never passed here; only the watchdog branch pins it.
  opts?: { reason?: CancelReason },
): Promise<CancelTurnResult> {
  const reason: CancelReason = opts?.reason ?? "user-pressed";
  const msg = await db.message.findUnique({ where: { id: assistantMessageId } }).catch(() => null);
  if (!msg || msg.role !== "assistant") throw new Error("الرسالة مش موجودة");
  if (msg.status !== "streaming" && msg.status !== "waiting") {
    throw new Error("المهمة دي مش شغالة أصلاً");
  }

  // PHASE1-FAST (2026-11-10): a Phase 1 turn owns this message, not
  // Hermes — cancel the Phase 1 run + pin interrupted, BEFORE the
  // Hermes path (which would find nothing live and leave "requested").
  try {
    const { tryCancelPhase1Turn } = await import("./phase1");
    const p1 = await tryCancelPhase1Turn(assistantMessageId, reason);
    if (p1.handled) {
      return { result: "cancelled", hermesCancelled: false, pinCompleted: p1.pinCompleted };
    }
  } catch {
    // Phase 1 cancel is best-effort — the Hermes/local path below still runs.
  }

  if (msg.status === "waiting") {
    // منتظر — إلغاء فوري (مفيش توليد شغال). محاولة Hermes بأفضل
    // جهد أولًا (دور منتظر على Hermes غير متوقع، لكن إن وُجد يُغلق).
    let hermesCancelled = false;
    try {
      const { cancelHermesTurn } = await import("./hermes-agent");
      const h = await cancelHermesTurn(msg.sessionId, assistantMessageId, reason);
      hermesCancelled = !!h?.hermesCancelled;
    } catch {
      // الإلغاء المحلي يكمل مهما كان.
    }
    clearCancel(assistantMessageId);
    finishTurn(assistantMessageId);
    await db.message.update({
      where: { id: assistantMessageId },
      data: { ...cancelPinFields(reason, msg.createdAt), ...consumeStreamTelemetry(assistantMessageId, { includeTail: true }) },
    });
    const st = getStream(assistantMessageId);
    if (st) {
      await emitPetState(st, msg.userId ?? null, "idle"); // V29-PET — إلغاء بإرادة المستخدم (قبل القفل)
      cancelStream(st);
    }
    return { result: "cancelled", hermesCancelled, pinCompleted: true };
  }

  // شغال — مسار Hermes الحقيقي أولًا.
  try {
    const { cancelHermesTurn } = await import("./hermes-agent");
    const hermes = await cancelHermesTurn(msg.sessionId, assistantMessageId, reason);
    if (hermes.live) {
      if (hermes.messagePinned) return { result: "cancelled", hermesCancelled: true, pinCompleted: true };
      // CANCEL-409-FIX: دور حي أُوقف داخل Hermes فعلًا
      // (hermesCancelled=true — رد interrupted وصل) لكن تثبيت الحالة
      // النهائية فشل لأن الرسالة لم تعد قابلة للإلغاء (انتهت في
      // الأثناء). قبل هذا الإصلاح كان المسار يرمي 409 رغم نجاح
      // الإيقاف الداخلي، فيظن العميل أن شيئًا لم يُلغَ. الآن يُرجع
      // cancelled مع pinCompleted=false بصراحة، والمسار يرد 200.
      if (hermes.hermesCancelled) {
        return { result: "cancelled", hermesCancelled: true, pinCompleted: false };
      }
      // دور حي لكن لا إيقاف داخلي ولا تثبيت — انتهى فعلًا قبل
      // الإلغاء → 409 حقيقي (مفيش حاجة تتلغي).
      throw new Error("المهمة دي مش شغالة أصلاً");
    }
  } catch (err) {
    if (String((err as Error)?.message ?? "") === "المهمة دي مش شغالة أصلاً") throw err;
    // أي فشل آخر في مسار Hermes → الرجوع للعلامة المحلية أدناه.
  }
  // لا دور Hermes حي — علامة الإلغاء بينتظر أقرب نقطة أمان في حلقة
  // التوليد (المحرك المحلي)، وحارس الترسيخ يمنع done/failed بعدها.
  requestCancel(assistantMessageId);
  return { result: "requested", hermesCancelled: false, pinCompleted: false };
}

async function generateAndPersist(args: GenerateArgs): Promise<void> {
  const { sessionId, assistantMessageId, userText, model, cookie, attachments, st } = args;
  const mode: ChatMode = args.mode;
  const thinking: ThinkingLevel = args.thinking ?? "none";
  const work = mode === "work";
  // PARITY-B4 (§1): الوضع السريع — مسار سرعة بلا أدوات/ملفات/ذاكرة/MoA
  const fast = mode === "fast";
  const waitCount = args.waitCount ?? 0;
  const MAX_TOOL_ROUNDS = work ? MAX_TOOL_ROUNDS_WORK : MAX_TOOL_ROUNDS_CHAT;
  const MAX_CALLS_PER_ROUND = work ? MAX_CALLS_PER_ROUND_WORK : MAX_CALLS_PER_ROUND_CHAT;

  // V29-PET — بداية الدور (أو الاستكمال): البتكس بيفكر (نقطة ٤٣)
  void emitPetState(st, args.userId, "thinking");

  // V29-PET — مصب أحداث الأدوات: أي أداة بتشتغل → البتكس «شغال على مهمة»
  const toolSink = (ev: ToolEvent) => {
    pushEvent(st, { type: "tool", ...ev });
    if (ev.status === "running") void emitPetState(st, args.userId, "working");
  };

  // ── السياق الضخم (V26): نافذة توكن (١M شات / ٣M شغل) + ملخص دوّار ──
  // (الرسالة الحالية محفوظة خلاص — آخر صف، مش بنضيفها تاني)
  const ctx = await buildContextWindow(sessionId, mode, assistantMessageId, toolSink, args.displayName ?? null, args.userId ?? null);
  const messages: ChatMessage[] = ctx.messages;

  // V30 — استكمال تلقائي لمهمة منتظرة: توجيه صريح إن ده مش دور جديد —
  // نفس المهمة اللي الوكيل عمل فيها وقفة wait_continue + آخر ما قاله.
  if (args.continuation) {
    const remaining = Math.max(0, MAX_WAIT_CYCLES - waitCount);
    messages.push({
      role: "system",
      content:
        `دي استكمال تلقائي بعد وقفة wait_continue (الوقفة خلصت خلاص). المهمة الأصلية وآخر ما قلتيه:\n«${(args.priorText ?? "").slice(0, 600)}»\n\nعملتي قبل كده ${waitCount} وقفة/وقفات لنفس المهمة (بآخر سبب: «${(args.waitReason ?? "").slice(0, 120)}») — تكرار الوقفة بنفس السبب ملوش أي فايدة.\n\nالافتراض دلوقتي هو التسليم: كمّلي أي خطوات تنفيذية ناقصة بأدواتك الحقيقية فورًا وبعدين سلّمي الإجابة النهائية الكاملة للمستخدم. ممنوع تكرار نداء wait_continue لنفس الوقفة اللي حصلت — الوقفة خلصت. لو ظهرت خطوة تنفيذية جديدة فعلًا محتاجة وقفة تانية (مش تكرار) → نادي ${TOOL_TAG} wait_continue {"reason":"..."} (باقي لك ${remaining} من أصل ${MAX_WAIT_CYCLES} دورات). لو محتاجة حاجة من المستخدم (رد/ملف/تأكيد) → اسأليها في ردك وسلّمي عادي.`,
    });
  }

  // ── V28: عقد مسارات المستخدم (File Path Contract — نقطة ٦) ──
  // كل دور بياخد معاه مساحة ملفات المستخدم + قائمة ملفاته الحالية —
  // الـAgent بيعرف فين يلاقي الملفات وبيعرف أدواته (file_list/file_read…).
  // ── V35 (§8): لو المستخدم اختار ملفات مكتبة صراحةً → النطاق بيقتصر
  // عليها هي بس (ميتاداتا ومحتوى) — باقي ملفاته مش جزء من المهمة دي
  // إلا لو طلب صراحةً «ابحثي في مكتبتي / استخدمي كل الملفات». ──
  // PARITY-B4 (§1): الوضع السريع بيتخطى عقد الملفات كله — مسار سرعة.
  if (args.userId && !fast) {
    const { fileContextBlock } = await import("./user-files");
    if (args.selectedFiles?.length) {
      const scoped = [
        "📁 نطاق ملفات المهمة دي (اختيار المستخدم الصريح):",
        ...args.selectedFiles.map((f) => `- ${f.name} (${f.mime || "نص"}${f.dataBase64 ? ` · ${Math.ceil((f.dataBase64.length * 3) / 4 / 1024)}KB` : " · تعذر قراءة المحتوى"})`),
        "",
        "الملفات دي هي الوحيدة في نطاق المهمة. ملفاتك التانية في مكتبتك مش في النطاق إلا لو المستخدم طلب صراحةً (مثلاً «ابحثي في مكتبتي» أو «استخدمي كل الملفات»). أدوات file_read/file_list متاحة لو المحتوى المعروض مش كافي.",
      ].join("\n");
      messages.push({ role: "system", content: scoped });
    } else {
      const block = await fileContextBlock(args.userId).catch(() => null);
      if (block) messages.push({ role: "system", content: block });
    }
  }

  // ── V32: الذاكرة الدايمة — بتحقن آخر ملاحظات الوكيلة عن المستخدم ──
  // (نفس نمط عقد الملفات: الوكيلة فاكرا معلوماتها الشخصية في كل دور)
  // PARITY-B4 (§1): الوضع السريع بيتخطى حقن الذاكرة — مسار سرعة.
  if (args.userId && !fast) {
    const { memoryContextBlock } = await import("./memory");
    // PROMPT3-P4: مرّر نص المستخدم ليُرتَّب الاسترجاع بالصلة لا
    // بالأحدث فقط (الاستكمال بنص فارغ يرجع تلقائيًا للأحدث).
    const memBlock = await memoryContextBlock(args.userId, userText);
    if (memBlock) messages.push({ role: "system", content: memBlock });
  }

  // P0-PRIVACY / CALENDAR-TRUTH — same ground-truth block as the
  // Hermes context text, for local-engine turns (all modes, including
  // fast: a fast turn must not be exempt from capability truth).
  // This block states only what exists; it creates no integration.
  messages.push({
    role: "system",
    content:
      `═══ حقيقة القدرات (ملزمة — لا تدّعِ غيرها) ═══\n` +
      `- لا يوجد تكامل تقويم في سيلينا: لا Google Calendar ولا Outlook Calendar ولا نافذة تصريح OAuth ولا أداة تقويم.\n` +
      `- لا يوجد حساب سحابي مربوط عبر سيلينا افتراضيًا: لا Gmail ولا Google Drive كاتصال حساب. لا تذكر أي عنوان بريد إلا إذا كان في سجل حساب المستخدم نفسه أو ذكره المستخدم في هذه المحادثة.\n` +
      `- أنواع اتصالات الحسابات الموجودة في سيلينا فقط: WhatsApp و Telegram.`,
  });

  // ── محرك الملفات (تلقائي — أكتر من ملف مرفوع في الشاتين) ──
  // PARITY-B4 (§1): الوضع السريع مفيش عليه محرك ملفات — الرد المباشر بس.
  // B5-PATCH (١): استثناء الفيديو — رفع فيديو في السريع معناه نية تحليل
  // صريحة (نفس سلوك الإنتاج: الجسر بيوجّه مرفقاته في كل الأوضاع) —
  // القناة دي بتشتغل والمحرك بيتخطى الباقي في السريع زي ما هو.
  const hasVideoAttach = (attachments ?? []).some(
    (a) => a.mime.startsWith("video/") || /\.(mp4|mov|avi|mkv|webm|3gp|m4v)$/i.test(a.name)
  );
  if (attachments && attachments.length >= FILE_ENGINE_MIN_FILES && (!fast || hasVideoAttach)) {
    const ctx = await buildAttachmentContext(attachments, toolSink, args.userId ?? null);
    messages.push({ role: "system", content: ctx });
  }

  // ── V35 (§8): محتوى الملفات المختارة صراحةً — اختيار واحد كفاية
  // (اختيار المستخدم = نية صريحة، مش محتاجة حد الحد الأدنى التلقائي) ──
  // PARITY-B4 (§1): الوضع السريع بيتخطى محتوى الملفات — مسار سرعة.
  if (args.selectedFiles?.length && !fast) {
    const withContent = args.selectedFiles.filter((f) => f.dataBase64);
    if (withContent.length) {
      const ctx = await buildAttachmentContext(withContent, toolSink, args.userId ?? null);
      messages.push({
        role: "system",
        content: `ملفات المكتبة المختارة للمهمة (نطاق صريح — المستخدم اختارها بنفسه):\n\n${ctx}`,
      });
    }
  }

  // ═══ V35 (§20-22): MoA التعاوني الحقيقي — التلاتة في نفس المهمة ═══
  // مش بايبلاين متسلسل (مخطط → منفذ → مدقق): الحالة المشتركة دي هي
  // المهمة نفسها — كل وكيل بيساهم فيها وبيشوف مساهمات الباقيين:
  //  · المخطط (Decision)  → الاستراتيجية + تعديل المسار في منتصف المهمة
  //  · المنفذ (Execution) → موديل الدور الفعلي (moa.executor — كان
  //    مخزّن وغير مستخدم خالص قبل V35) + الأدوات الحقيقية
  //  · المدقق (Review)    → بيفحص الشغل الجاري كل جولتين ويساهم
  //    بتصحيحات بتتضن في سياق الجولة الجاية (مش في الآخر بس)
  // كل نداء موديل MoA بيتسجل (CreditUsage) — عدّ صادق بلا ازدواج رسوم.
  let moaCfg: { enabled: boolean; planner: string | null; executor: string | null; verifier: string | null } | null = null;
  let moaState: {
    taskId: string;
    objective: string;
    plan: string;
    contributions: { agent: string; role: string; round: number; text: string; ts: string }[];
    toolSummaries: string[];
    calls: { agent: string; model: string | null; round: number; ok: boolean }[];
  } | null = null;
  const recordMoaCall = async (agent: string, role: string, mdl: string | null, ok: boolean) => {
    if (!moaState || !args.userId) return;
    moaState.calls.push({ agent, model: mdl, round: moaState.calls.length, ok });
    // §23 — سجل حسابي صادق لكل نداء إضافي (بدون خصم حصة إضافي: حصة
    // الرسالة الواحدة اتحجزت مرة في المسار — الصفوف دي للرؤية فقط)
    try {
      const { db: dbx } = await import("@/lib/db");
      await dbx.creditUsage.create({
        data: {
          userId: args.userId,
          action: "moa_role",
          quotaKind: null,
          quotaCharged: 0,
          status: ok ? "succeeded" : "failed",
          messageId: assistantMessageId,
          detail: `MoA ${role} (${agent}) · ${mdl ?? "default"}`,
        },
      });
    } catch {
      // التسجيل أفضل-جهد — مش بيكسر الدور
    }
  };
  if (work) {
    const { getMoaConfig } = await import("./openrouter");
    moaCfg = await getMoaConfig().catch(() => null);
    if (moaCfg?.enabled && looksLikeBigTask(userText)) {
      moaState = {
        taskId: args.runId ?? assistantMessageId,
        objective: userText.slice(0, 2000),
        plan: "",
        contributions: [],
        toolSummaries: [],
        calls: [],
      };
      // (١) المخطط — قرار الاستراتيجية (مساهمة تتضمن في الحالة المشتركة)
      pushEvent(st, { type: "tool", tool: "moa_planner", status: "running", labelAr: "MoA — المخطط (القرار) بيبني الاستراتيجية" });
      void emitPetState(st, args.userId, "working");
      try {
        const plan = await moaPlan(userText, moaCfg.planner, cookie);
        moaState.plan = plan;
        moaState.contributions.push({ agent: "planner", role: "قرار", round: 0, text: plan, ts: new Date().toISOString() });
        messages.push({
          role: "system",
          content: `📋 خطة المخطط (MoA — قرار مشترك):\n${plan}\n\nدي خطة المهمة المشتركة: التنفيذ عليها، والمدقق بيراقب التقدم ضدها ويصحح المسار.`,
        });
        pushEvent(st, { type: "tool", tool: "moa_planner", status: "done", labelAr: "MoA — المخطط سلّم الاستراتيجية", detail: plan.slice(0, 90) });
        await recordMoaCall("planner", "قرار/استراتيجية", moaCfg.planner, true);
      } catch {
        pushEvent(st, { type: "tool", tool: "moa_planner", status: "failed", labelAr: "MoA — المخطط فشل", detail: "كمّلين بدون خطة" });
        await recordMoaCall("planner", "قرار/استراتيجية", moaCfg.planner, false);
      }
      // (٢) المنفذ — موديل الدور نفسه بيتحول لموديل التنفيذ المختار
      // (moa.executor كان مخزّن ومستخدم-صفر قبل V35 — دي الجوهري)
      if (moaCfg.executor) {
        messages.push({
          role: "system",
          content: `🛠️ إنتِ «المنفذ» في خلطة وكلاء (MoA) شغالة على نفس المهمة. المخطط سلّم الخطة فوق والمدقق بيراقب تقدمك وبيساهم بتصحيحات — مساهماتهم جزء من سياق المهمة. نفّذي بالأدوات الحقيقية وسلّمي الناتج النهائي الكامل.`,
        });
      }
    }
  }
  // موديل الدور: MoA شغال → موديل المنفذ · غير كده → الموديل المثبت
  const turnModel = moaState?.calls && moaCfg?.executor ? moaCfg.executor : model;

  // bootstrap tool intent (fast path before the model even thinks)
  // PARITY-B4 (§1): الوضع السريع بلا أدوات أصلًا — مفيش كشف نية أدوات.
  const pendingTool: ToolCall | null = fast ? null : detectToolIntent(userText, mode);
  const executedTools: ToolEvent[] = [];
  let imageResult: { base64: string; mime: string } | null = null;
  let loginReport: string | null = null; // تقرير محاولة الدخول الحقيقي (بيتزلق في الرد النهائي)
  let finalText = "";

  // ── V33 (إصلاح فجوة إلغاء التوليد الأحادي): الجيل الطويل بلا أدوات
  // عمره ما بيعدي على نقطة الفحص بين الجولات (السطر اللي فوق) — فحص
  // خنق جوه مسار الدلتات نفسه (كل ~٥٠٠مللي): لو المستخدم طلب الإلغاء
  // → رمي نفس TurnCancelledError بتاع مسار الإلغاء القائم (الحالة
  // cancelled + cancelledAt + بث الحقيقة للعميل) وقطع الستريم فورًا.
  let lastCancelProbe = 0;
  const onDelta = (d: string) => {
    const now = Date.now();
    if (now - lastCancelProbe > 500) {
      lastCancelProbe = now;
      if (isCancelRequested(assistantMessageId)) throw new TurnCancelledError();
    }
    appendDelta(st, d);
  };

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    // V29 — إلغاء المستخدم بينينفذ في أقرب نقطة أمان (بين الجولات)
    if (isCancelRequested(assistantMessageId)) throw new TurnCancelledError();
    let raw: string;

    // ═══ PARITY-B4 (§1): تجربة «السريع» — نداء واحد مباشر ═══
    // بلا حلقة أدوات وبلا انتظار: أصغر سياق (اتبنى فوق بميزانية النافذة
    // السريعة) + رد مختصر فوري. الإلغاء شغال جوه الدلتات (onDelta فوق)
    // وإنقاذ السياق بيشتغل هنا كمان لو الموديل وقف (ضغط + سلسلة الصمود).
    if (fast) {
      try {
        raw = await llmComplete({
          messages,
          model: turnModel,
          // مسار السرعة: التفكير مقفول — الرد الفوري هو المنتج هنا
          thinking: "none",
          handlers: { onDelta },
        });
      } catch (err) {
        if (!isContextOverflowError(err)) throw err;
        pushEvent(st, {
          type: "tool",
          tool: "context_rescue",
          status: "running",
          labelAr: "إنقاذ السياق",
          detail: "الموديل وقف بسبب السياق — ضغط وتبديل فوري",
        });
        const compacted = rescueCompact(messages);
        messages.length = 0;
        messages.push(...compacted);
        st.text = "";
        pushEvent(st, { type: "reset" });
        raw = await llmComplete({
          messages,
          model: null, // الموديل التاني في سلسلة الصمود (جوا llmComplete)
          thinking: "none",
          handlers: { onDelta },
        });
        pushEvent(st, {
          type: "tool",
          tool: "context_rescue",
          status: "done",
          labelAr: "إنقاذ السياق تم — الرد كمّل بموديل بديل",
        });
      }
      finalText = raw;
      break;
    }

    // ── إنقاذ السياق (أمر المالك: «لو حد وقف بسبب السياق خلص التاني
    // يكمل بعده علطول وينقذ الموقف»): موديل وقف بسبب السياق → ضغط
    // عنيف + الموديل التالي في السلسلة يكمل نفس اللحظة.
    let rescued = false;
    try {
      if (round === 0 && pendingTool) {
        // execute the bootstrap tool immediately — result lands right after
        // the (already-in-history) user message
        const out = await executeTool(pendingTool, toolSink, cookie, mode, args.userId ?? null, args.user);
        executedTools.push(out.event);
        if (out.image) imageResult = out.image;
        if (out.loginReport) loginReport = out.loginReport;
        messages.push({
          role: "system",
          content: toolResultBlock(pendingTool.tool, out.result),
        });
        // continue to model call with the tool result injected
        raw = await llmComplete({ messages, model: turnModel, thinking, handlers: { onDelta } });
      } else {
        raw = await llmComplete({ messages, model: turnModel, thinking, handlers: { onDelta } });
      }
    } catch (err) {
      if (!isContextOverflowError(err)) throw err;
      rescued = true;
      pushEvent(st, {
        type: "tool",
        tool: "context_rescue",
        status: "running",
        labelAr: "إنقاذ السياق",
        detail: "الموديل وقف بسبب السياق — ضغط وتبديل فوري",
      });
      void emitPetState(st, args.userId, "working"); // V29-PET
      const compacted = rescueCompact(messages);
      messages.length = 0;
      messages.push(...compacted);
      st.text = "";
      pushEvent(st, { type: "reset" });
      raw = await llmComplete({
        messages,
        model: null, // الموديل التاني في سلسلة الصمود (جوا llmComplete)
        thinking,
        handlers: { onDelta },
      });
      pushEvent(st, {
        type: "tool",
        tool: "context_rescue",
        status: "done",
        labelAr: "إنقاذ السياق",
        detail: "الموديل التالي كمّل بعد ضغط السياق — الموقف اتنقذ",
      });
    }
    if (rescued && !raw.trim()) throw new Error("الموديل رجّع رد فاضي بعد إنقاذ السياق");

    // the model may request tools itself (open autonomy)
    const { content, calls } = parseToolCalls(raw);

    // ── V30 (Critical Repair — أمر المالك): وقفة الاستكمال المنظّمة ──
    // wait_continue هي القناة الوحيدة لدخول WAITING: قرار الوكيل عبر
    // بروتوكول الأدوات المنظّم — تحليل نص كلام الوكيل (regex على كلمات
    // زي «هستنى») عمره ما بيدخل انتظار. لو دورات الانتظار خلصت →
    // النداء بيتتجاهل والدور بيكمل لحد الإجابة النهائية.
    const waitCall = calls.find((c) => c.tool === "wait_continue");
    if (waitCall && waitCount < MAX_WAIT_CYCLES) {
      await enterWaitingCycle({
        ...args,
        finalText: raw,
        waitCount,
        waitReason: waitCall.args?.reason ? String(waitCall.args.reason).slice(0, 200) : undefined,
      });
      return; // الدور مش خلص — الاستكمال مجدول (متاح كمان للاستكمال نفسه لحد حد الدورات)
    }

    // V30 — دورات الوقفة خلصت والموديل لسه بينادي wait_continue: جولة
    // إجبارية واحدة أخيرة بتوجيه صريح (نفس نمط حد الأدوات) — بدل تسليم
    // نص مبتور فيه نداء الأداة نفسه كإجابة نهائية.
    if (waitCall && waitCount >= MAX_WAIT_CYCLES) {
      pushEvent(st, {
        type: "tool",
        tool: "wait_limit",
        status: "done",
        labelAr: "خلصت دورات الوقفة",
        detail: `${MAX_WAIT_CYCLES} دورات وقفة خلصت — التسليم النهائي إجباري دلوقتي`,
      });
      messages.push({ role: "assistant", content: content.slice(0, 2000) });
      messages.push({
        role: "system",
        content:
          "خلصت دورات الوقفة التلقائية المسموحة للدور ده — wait_continue مش متاحة خالص الآن. اكتبي الإجابة النهائية الكاملة للمستخدم فورًا من كل اللي اتنفذ فوق، بدون أي نداءات أدوات.",
      });
      st.text = "";
      pushEvent(st, { type: "reset" });
      raw = await llmComplete({ messages, model: turnModel, thinking, handlers: { onDelta } });
      const forced = parseToolCalls(raw);
      if (forced.calls.length) raw = forced.content.trim() || raw;
      // V30 — محاولة تسليم مبسطة أخيرة: الموديل الضعيف ممكن يفضل يكرر
      // النداء فاضي — جولة أخيرة بسيطة بدون أي سياق أدوات تكسر التثبيت.
      // الشرط على المحتوى المنظّف (مش الخام — الخام فيه نص النداء نفسه).
      if (!parseToolCalls(raw).content.trim()) {
        pushEvent(st, {
          type: "tool",
          tool: "wait_limit",
          status: "running",
          labelAr: "تسليم إجباري أخير",
          detail: "جولة مبسطة بدون أدوات",
        });
        // طلب المستخدم الأصلي من السياق (في الاستكمال userText فاضي)
        const originUser = messages.find((m) => m.role === "user")?.content ?? userText;
        raw = await llmComplete({
          messages: [
            { role: "system", content: "اكتبي الآن الإجابة النهائية النصية الكاملة للمستخدم عن طلبه. نص عربي مباشر فقط — ممنوع نهائيًا أي علامات مربعة [[ أو نداءات أدوات." },
            { role: "user", content: originUser.slice(0, 2000) },
            { role: "assistant", content: (args.priorText ?? "").slice(0, 500) },
            { role: "system", content: "كمّلي من النص فوق وسلّمي الإجابة النهائية للمستخدم الآن." },
          ],
          model: turnModel,
          thinking,
          handlers: { onDelta },
        });
        const forced2 = parseToolCalls(raw);
        if (forced2.calls.length) raw = forced2.content.trim() || raw;
      }
    }

    // wait_continue مش أداة تنفيذية — بتتشال من مسار التنفيذ العام
    const execCalls = calls.filter((c) => c.tool !== "wait_continue");
    if (execCalls.length && round < MAX_TOOL_ROUNDS) {
      for (const call of execCalls.slice(0, MAX_CALLS_PER_ROUND)) {
        const out = await executeTool(call, toolSink, cookie, mode, args.userId ?? null, args.user);
        executedTools.push(out.event);
        if (out.image) imageResult = out.image;
        if (out.loginReport) loginReport = out.loginReport;
        messages.push({ role: "assistant", content: content.slice(0, 4000) });
        messages.push({
          role: "system",
          content: toolResultBlock(call.tool, out.result),
        });
        // V35 (§21) — الحالة المشتركة: نتيجة الأداة جزء من سياق المهمة
        if (moaState) moaState.toolSummaries.push(`${call.tool}: ${String(out.result).slice(0, 200)}`);
      }

      // ── V35 (§20): نقاط تفتيش MoA داخل المهمة — الأدوار التانية
      // بتساهم والمنفذ بيشوف المساهمات في الجولة الجاية (تعاون حقيقي
      // مش تدقيق في الآخر). Fail-open: أي فشل بيكمل بدون مساهمة. ──
      if (moaState && moaCfg) {
        const lastTools = moaState.toolSummaries.slice(-3).join("\n").slice(0, 1200);
        const progress = content.slice(0, 800);
        // (أ) المدقق (Review) كل جولتين بعد أول جولة أدوات
        if (moaCfg.verifier && round >= 1 && round % 2 === 1) {
          pushEvent(st, { type: "tool", tool: "moa_reviewer", status: "running", labelAr: `MoA — المدقق بيفحص التقدم (جولة ${round + 1})` });
          try {
            const finding = await llmComplete({
              model: moaCfg.verifier,
              messages: [
                {
                  role: "system",
                  content:
                    "إنتِ «المدقق» جوّه خلطة وكلاء شغالة على نفس المهمة. بصي على الخطة وأحدث تنفيذ ونتائج الأدوات، وساهمي بمراجعة جارية: لو فيه انحراف عن الخطة أو غلطة محسوسة → اكتبي «تصحيح: …» بنقطة واحدة قصيرة قابلة للتنفيذ. لو التقدم سليم ومطابق للخطة → اكتبي «سليم» وبس.",
                },
                {
                  role: "user",
                  content: `المهمة: ${moaState.objective}\n\nالخطة:\n${moaState.plan || "(بلا خطة)"}\n\nأحدث تنفيذ للمنفذ:\n${progress || "(بدأ للتو)"}\n\nآخر نتائج أدوات:\n${lastTools || "(لسه مفيش نتائج)"}`,
                },
              ],
            });
            const clean = finding.split("[[")[0].trim();
            if (clean && !/^سليم\.?$/u.test(clean)) {
              moaState.contributions.push({ agent: "reviewer", role: "مراجعة", round, text: clean.slice(0, 500), ts: new Date().toISOString() });
              messages.push({
                role: "system",
                content: `🔎 مساهمة المدقق (MoA — بتتضمن في سياق المهمة المشترك):\n${clean.slice(0, 500)}\n\nخديها في الاعتبار في الجولة الجاية وكمّلي التنفيذ.`,
              });
              pushEvent(st, { type: "tool", tool: "moa_reviewer", status: "done", labelAr: "MoA — المدقق ساهم بتصحيح", detail: clean.slice(0, 90) });
            } else {
              pushEvent(st, { type: "tool", tool: "moa_reviewer", status: "done", labelAr: "MoA — المدقق راجع: التقدم سليم", detail: "مطابق للخطة" });
            }
            await recordMoaCall("reviewer", "مراجعة جارية", moaCfg.verifier, true);
          } catch {
            await recordMoaCall("reviewer", "مراجعة جارية", moaCfg.verifier, false);
          }
        }
        // (ب) المخطط (Decision) في منتصف المهمة — تعديل مسار لو التقدم فشل
        if (moaCfg.planner && round === Math.max(1, Math.floor(MAX_TOOL_ROUNDS / 2))) {
          pushEvent(st, { type: "tool", tool: "moa_planner", status: "running", labelAr: "MoA — المخطط بيراجع الاستراتيجية (منتصف المهمة)" });
          try {
            const steer = await llmComplete({
              model: moaCfg.planner,
              messages: [
                {
                  role: "system",
                  content:
                    "إنتِ «المخطط/القرار» جوّه خلطة وكلاء شغالة على نفس المهمة — دي نقطة مراجعة منتصف المهمة. لو الاستراتيجية نفسها محتاجة تعديل بناءً على التقدم → اكتبي «تعديل مسار: …» في نقطة واحدة. لو الاستراتيجية سارية → اكتبي «استمري» وبس.",
                },
                {
                  role: "user",
                  content: `المهمة: ${moaState.objective}\n\nالخطة الأصلية:\n${moaState.plan || "(بلا خطة)"}\n\nالتقدم والنتائج:\n${progress || "(بداية فقط)"}\n${lastTools}`,
                },
              ],
            });
            const clean = steer.split("[[")[0].trim();
            if (clean && !/^استمري\.?$/u.test(clean)) {
              moaState.contributions.push({ agent: "planner", role: "قرار منتصف المهمة", round, text: clean.slice(0, 500), ts: new Date().toISOString() });
              messages.push({
                role: "system",
                content: `🧭 تعديل مسار من المخطط (MoA — قرار منتصف المهمة):\n${clean.slice(0, 500)}\n\nكمّلي التنفيذ وفق المسار المعدّل.`,
              });
              pushEvent(st, { type: "tool", tool: "moa_planner", status: "done", labelAr: "MoA — المخطط عدّل المسار", detail: clean.slice(0, 90) });
            } else {
              pushEvent(st, { type: "tool", tool: "moa_planner", status: "done", labelAr: "MoA — المخطط: استمري على الخطة", detail: "الاستراتيجية سارية" });
            }
            await recordMoaCall("planner", "قرار منتصف المهمة", moaCfg.planner, true);
          } catch {
            await recordMoaCall("planner", "قرار منتصف المهمة", moaCfg.planner, false);
          }
        }
      }

      // reset the streamed text for the final answer pass + tell clients
      st.text = "";
      pushEvent(st, { type: "reset" });
      continue; // next round: model answers with tool results
    }

    // ── إصلاح «توقف الـAgent أثناء المهام الطويلة» (السبب الجذري رقم ١):
    // لما عدد جولات الأدوات يوصل الحد والموديل لسه طالب أدوات، كان
    // بيتحفظ نص استدعاء الأداة نفسه كإجابة نهائية → الوكيل «بيقول هكمّل»
    // ومفيش تنفيذ فعلي، والمستخدم بيقوله «كمل» والنموذج بيرد «كنت منتظرة
    // نتيجة الأداة». الحل الصحيح: نزرع تعليمات الإجابة النهائية + جولة
    // أخيرة إجبارية بدون أدوات — المهمة بتتكمل للآخر من غير تدخل.
    if (execCalls.length && round >= MAX_TOOL_ROUNDS) {
      pushEvent(st, {
        type: "tool",
        tool: "tool_limit",
        status: "done",
        labelAr: "تكملة تلقائية بعد حد الأدوات",
        detail: `${MAX_TOOL_ROUNDS} جولة أدوات خلصت — بيجمع الإجابة النهائية دلوقتي`,
      });
      messages.push({ role: "assistant", content: content.slice(0, 2000) });
      messages.push({
        role: "system",
        content:
          "وصلتي للحد الأقصى لجولات الأدوات في الدور ده. سيبي طلبات الأدوات الجديدة نهائيًا واكتبي الإجابة النهائية الكاملة للمستخدم حالًا من كل النتائج اللي جمعتيها فوق — بدون [[SELENA_TOOL]] وبدون ما تقولي إنك هتكمل بعدين.",
      });
      st.text = "";
      pushEvent(st, { type: "reset" });
      raw = await llmComplete({ messages, model: turnModel, thinking, handlers: { onDelta } });
      // لو الموديل عنيد وطلب أدوات تاني رغم التعليمات → خدي النص المتنقي بس
      const forced = parseToolCalls(raw);
      if (forced.calls.length) raw = forced.content.trim() || raw;
    }

    finalText = raw;
    break;
  }

  if (!finalText) throw new Error("الموديل رجّع رد فاضي");

  // ── V30 (Critical Repair): WAITING اتقررت فوق جوّه الحلقة عبر أداة
  // wait_continue المنظّمة بس — مفيش أي فحص لنص الوكيل هنا. لو وصلنا
  // للسطر ده يبقى الدور بيسلّم إجابته النهائية (completed) مهما كان
  // فيه كلام زي «هستنى» جوّه النص — الكلام مش دليل انتظار.

  // ═══ V35 (§20-22): مراجعة MoA الختامية + الدمج من الحالة المشتركة ═══
  // الملاحظات بتتجمع في متغيرات وتتضاف بعد التنظيف — اكتشاف V35: الإضافة
  // على finalText كانت بتقع بعد سطر [[SELENA_META]] الإجباري فبيتم إسقاطها
  // في parseSelenaMeta (عيب قديم من جيل MoA السابق كان بيسقط ملاحظات المدقق).
  let moaVerifierNote: string | null = null;
  let moaSummaryLine: string | null = null;
  // (المهمات الصغيرة اللي MoA مش شغال عليها: نفس سلوك التدقيق القديم)
  if (work && moaCfg?.enabled && moaCfg.verifier && !moaState) {
    pushEvent(st, { type: "tool", tool: "moa_verifier", status: "running", labelAr: "خلطة الوكلاء (MoA) — تدقيق" });
    void emitPetState(st, args.userId, "working");
    try {
      const verdict = await llmComplete({
        model: moaCfg.verifier,
        messages: [
          {
            role: "system",
            content:
              "إنتِ «المدقق» في خلطة وكلاء (MoA). راجعي الرد ده للمستخدم في سطر واحد: لو سليم اكتبي «سليم» وبس، ولو فيه غلطة محسوسة اكتبي «تنبيه: …» بنقطة واحدة. بدون أي حاجة تانية.",
          },
          { role: "user", content: `طلب المستخدم: ${userText.slice(0, 600)}\n\nالرد: ${finalText.split("[[")[0].slice(0, 1500)}` },
        ],
      });
      const clean = verdict.split("[[")[0].trim();
      if (clean && !/^سليم\.?$/u.test(clean)) {
        moaVerifierNote = `🔎 **مدقق الخلطة:** ${clean.slice(0, 400)}`;
      }
      pushEvent(st, { type: "tool", tool: "moa_verifier", status: "done", labelAr: "خلطة الوكلاء (MoA) — التدقيق تم" });
    } catch {
      pushEvent(st, { type: "tool", tool: "moa_verifier", status: "failed", labelAr: "خلطة الوكلاء (MoA) — المدقق فشل", detail: "سُلّم بدون تدقيق" });
    }
  }
  if (moaState && moaCfg?.verifier) {
    // جلسة MoA تعاونية كاملة: المراجعة الختامية من الحالة المشتركة كلها
    pushEvent(st, { type: "tool", tool: "moa_verifier", status: "running", labelAr: "MoA — المدقق بدمج الحالة المشتركة للتسليم" });
    void emitPetState(st, args.userId, "working");
    try {
      const contribSummary = moaState.contributions
        .map((c) => `- [${c.role} · جولة ${c.round}] ${c.text.slice(0, 160)}`)
        .join("\n")
        .slice(0, 1800);
      const verdict = await llmComplete({
        model: moaCfg.verifier,
        messages: [
          {
            role: "system",
            content:
              "إنتِ «المدقق» في خلطة وكلاء تعاونية شغالة على نفس المهمة — دي المراجعة الختامية قبل التسليم. عندك الخطة وكل المساهمات المتداولة والناتج النهائي. راجعي في سطرين: لو الناتج سليم ومغطي المهمة → اكتبي «سليم» وبس. لو فيه فجوة/غلطة → اكتبي «تنبيه: …» بنقطة أو نقطتين قابلتين للتنفيذ فورًا.",
          },
          {
            role: "user",
            content: `المهمة: ${moaState.objective}\n\nالخطة:\n${moaState.plan || "(بلا خطة)"}\n\nالمساهمات المتداولة أثناء التنفيذ:\n${contribSummary || "(مفيش مساهمات وسيطة)"}\n\nالناتج النهائي:\n${finalText.split("[[")[0].slice(0, 2000)}`,
          },
        ],
      });
      const clean = verdict.split("[[")[0].trim();
      moaState.contributions.push({ agent: "reviewer", role: "مراجعة ختامية", round: -1, text: clean.slice(0, 400), ts: new Date().toISOString() });
      await recordMoaCall("reviewer", "مراجعة ختامية", moaCfg.verifier, true);
      if (clean && !/^سليم\.?$/u.test(clean)) {
        moaVerifierNote = `🔎 **مدقق الخلطة:** ${clean.slice(0, 400)}`;
      }
      pushEvent(st, { type: "tool", tool: "moa_verifier", status: "done", labelAr: "MoA — المراجعة الختامية تمت", detail: clean.slice(0, 90) });
    } catch {
      await recordMoaCall("reviewer", "مراجعة ختامية", moaCfg.verifier, false);
      pushEvent(st, { type: "tool", tool: "moa_verifier", status: "failed", labelAr: "MoA — المدقق فشل", detail: "سُلّم بدون تدقيق ختامي" });
    }
  }
  // ── V35 (§22): الدليل — ملخص التعاون بيتسجل في الرسالة نفسها
  // (moaMeta) وبيتعرض للمستخدم بصدق (أدوار فعلية + مساهمات + نداءات)
  if (moaState) {
    const plannerC = moaState.contributions.filter((c) => c.agent === "planner").length;
    const reviewerC = moaState.contributions.filter((c) => c.agent === "reviewer").length;
    const roles = [
      moaCfg?.planner ? `المخطط (قرار): ${plannerC} مساهمة` : null,
      `المنفذ (تنفيذ + أدوات): ${moaState.toolSummaries.length} أداة`,
      moaCfg?.verifier ? `المدقق (مراجعة): ${reviewerC} مساهمة` : null,
    ].filter(Boolean).join(" · ");
    moaSummaryLine = `🤝 **خلطة الوكلاء (MoA) — تعاون فعلي:** ${roles} · ${moaState.calls.length} نداء موديل إضافي — نفس المهمة والمهمة ID: ${moaState.taskId.slice(0, 12)}`;
    // الدليل المنظّم على الرسالة (يقرأه التقرير/التدقيق لاحقًا)
    await db.message
      .update({
        where: { id: assistantMessageId },
        data: {
          moaMeta: JSON.stringify({
            taskId: moaState.taskId,
            objective: moaState.objective,
            plan: moaState.plan,
            contributions: moaState.contributions,
            toolSummaries: moaState.toolSummaries.slice(0, 40),
            calls: moaState.calls,
            models: { planner: moaCfg?.planner ?? null, executor: moaCfg?.executor ?? null, verifier: moaCfg?.verifier ?? null },
          }).slice(0, 60000),
        },
      })
      .catch(() => undefined);
  }

  // strip meta for persistence + capture emotion + نظّف أي تسريب لعلامات
  // النتائج اللي الموديل ممكن يرددها حرفيًا في رده
  // V30 — Critical Repair: التنظيف ببروتوكول كامل (شيل النداء كاملًا:
  // التاج + الاسم + JSON) — مش التاج بس اللي كان بيسيّب JSON يتيمة.
  const cleaned = parseToolCalls(finalText).content
    .replace(/\[\[TOOL_RESULT\]\][^\n]*/g, "")
    .replace(/\n{3,}/g, "\n\n");
  // SESSION-AUDIT 2026-11-16 (P-H4/P-H5/P-H6): deterministic
  // filter on the final text before parseSelenaMeta/persist.
  // The empty-answer guard below already fails a turn whose
  // cleaned answer is empty (reasoning-only reply).
  finalText = sanitizeAssistantOutput(cleaned, { addressName: addressNameFrom(args.displayName ?? null, args.userId ?? null) });

  // تقرير محاولة الدخول الحقيقي بيتزلق في الرد — مضمون يوصل للمستخدم
  // بالظبط زي ما المتصفح رجّعه (أمر المالك: «عاوزن بس يقولي انه دخل ولقي
  // كلمة السر غلط» — النتيجة الفعلية هي الإجابة)
  if (loginReport) {
    // الموديل الضعيف أحيانًا بيلفق «تكملة سيناريو» على شكل JSON بأسماء
    // عناصر متخيلة، أو بيردد ناتج الأداة الخام — بيتشالوا خالص، الحقيقة
    // المختصرة فوق كافية وبتوصل مضمونة
    let stripped = finalText
      .replace(/```json[\s\S]*?```/g, "")
      .replace(/\{\s*"(?:status|elements|url|message|title)"[\s\S]*?\n\}/g, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    // لو ردد ناتج الأداة نفسه («محاولة دخول حقيقية…»/«جربت https…») →
    // قص من أول ترديد — التقرير المختصر فوق هو الإجابة الرسمية
    const echoIdx = stripped.search(/محاولة دخول حقيقية اتنفذت|\(browser_login\)|جربت https?:\/\//);
    if (echoIdx > 0) stripped = stripped.slice(0, echoIdx).trim();
    else if (echoIdx === 0) stripped = "";
    const modelPart = stripped.slice(0, 2000);
    finalText = `🔍 ${loginReport}${modelPart ? `\n\n---\n\n${modelPart}` : ""}`;
  }
  const { content, meta } = parseSelenaMeta(finalText);

  // V35 (§22): ملاحظة المدقق + ملخص تعاون MoA بيتضافوا بعد التنظيف —
  // قبل كده كانت بتتضاف على finalText بعد سطر [[SELENA_META]] فبيتم
  // إسقاطها في parseSelenaMeta (المستخدم عمره ما شاف ملاحظة المدقق).
  const moaExtras = [moaVerifierNote, moaSummaryLine].filter(Boolean).join("\n\n");
  const persistedContent = moaExtras
    ? `${(content || finalText).trim()}\n\n---\n${moaExtras}`.trim()
    : content || finalText;

  // V30 (Critical Repair — نقطة ١٦): حارس الإجابة الفارغة — ممنوع حفظ
  // رد فاضي/بروتوكول خام كإجابة نهائية. لو التنظيف أكل النص كله →
  // الدور بيتقفل "failed" برسالة صريحة بدل رسالة فاضية صامتة.
  // LAST200 — empty-done guard, shared rule: only the cleaned
  // answer (content = finalText minus the trailing [[SELENA_META]]
  // block) counts as output. The previous condition passed when a
  // verifier/MoA note alone made persistedContent non-blank while
  // the answer itself was empty — a note is not an answer. No
  // automatic retry: the throw routes to the failed branch, as before.
  if (!content.trim()) {
    throw new Error("الإجابة النهائية طلعت فاضية بعد التنظيف — الدور بيتسجل فشل بدل حفظ رسالة فاضية");
  }

  // PROMPT3-P1 (local cancelled→done race): the loop probes for cancel
  // each round and on deltas, but final text processing runs after the
  // last probe — a stop pressed in that window must still win. Throwing
  // here routes through the existing TurnCancelledError catch, which
  // writes "cancelled" (never "done").
  if (isCancelRequested(assistantMessageId)) throw new TurnCancelledError();
  // LAST100 — local-engine attribution on success too: previously the
  // local done branch never set Message.engine, so every local turn
  // (done or failed) read as engine-NULL in analytics. The Hermes
  // success branch already sets "hermes-agent"; this is its local
  // counterpart — no behaviour change, only attribution.
  const doneWallMs = finishTurn(assistantMessageId);
  // WORKER-C — response time on the done row: prefer the in-process
  // wall, fall back to the row's createdAt (covers process restarts).
  const doneRow = await db.message.findUnique({
    where: { id: assistantMessageId },
    select: { createdAt: true },
  }).catch(() => null);
  await db.message.update({
    where: { id: assistantMessageId },
    data: {
      content: persistedContent,
      status: "done",
      // PHASE2-CONT (F1 stale-error wart): same rule as the Hermes
      // done branch — a row that reaches done carries no error string.
      // The stale-stream recovery in the conversation-detail route can
      // mark this row failed + error while the turn is still running;
      // Prisma leaves an omitted field untouched, so the late done
      // write must clear it explicitly. Safe for the same reason: this
      // branch runs only after the cancel probes pass and the final
      // text is verified non-empty, and genuine failures write through
      // the separate failed branches, never here. No status guard is
      // added — the winning terminal state is unchanged, only the
      // done row is made self-consistent.
      error: null,
      engine: "local-engine",
      // WORKER-C — response time on the done row too.
      ...terminalTimingWithWall(doneWallMs, doneRow?.createdAt ?? null),
      ...consumeStreamTelemetry(assistantMessageId),
      waitReason: null, // خلص فعلاً — مفيش انتظار
      thinking: executedTools.length
        ? JSON.stringify(executedTools)
        : null,
      emotion: meta?.emotion ?? null,
      gesture: meta?.gesture ?? null,
      gaze: meta?.gaze ?? null,
      intensity: meta?.intensity ?? null,
    },
  });

  // attach the generated image to the message (data URL in content marker)
  if (imageResult) {
    // V28 — الصورة المتولدة بتتخزن كمان في generated/ بتاعة المستخدم
    const { saveUserFile } = await import("./user-files");
    const genFile = args.userId
      ? await saveUserFile({
          userId: args.userId,
          category: "generated",
          origin: "generated",
          name: `صورة متولدة — ${userText.slice(0, 40)}.png`,
          mime: imageResult.mime,
          dataBase64: imageResult.base64,
          meta: { sessionId, messageId: assistantMessageId, via: "chat-image-generate" },
        })
      : null;
    // DBLWRITE-20261116 (fix #1): same single-store rule as the chat
    // upload — the library copy is awaited first, and the Attachment
    // blob is blanked only when the library row exists AND the disk
    // FileAsset exists AND the bytes fit the library's 10 MB cap
    // (this path stores the FULL base64 in the Attachment, while the
    // library truncates at 10 MB — blanking a >10 MB image would lose
    // bytes, so those keep both copies; see DESIGN.md §5).
    const { saveAssetToLibrary } = await import("./assets");
    const genLibraryId = await saveAssetToLibrary({
      userId: args.userId ?? null,
      origin: "generated",
      name: `صورة متولدة — ${userText.slice(0, 40)}`,
      mime: imageResult.mime,
      dataBase64: imageResult.base64,
      fileId: genFile?.id ?? null,
      meta: { sessionId, messageId: assistantMessageId, via: "chat-image-generate" },
    });
    await db.attachment.create({
      data: {
        messageId: assistantMessageId,
        sessionId,
        name: "generated.png",
        mime: imageResult.mime,
        size: Math.ceil((imageResult.base64.length * 3) / 4),
        dataBase64:
          genLibraryId && genFile?.id && imageResult.base64.length <= 10 * 1024 * 1024
            ? ""
            : imageResult.base64,
        fileId: genFile?.id ?? null,
      },
    }).catch(() => undefined);
    pushEvent(st, { type: "image.ready", messageId: assistantMessageId });
  }

  // title the session from the first exchange
  const count = await db.message.count({ where: { sessionId } });
  if (count <= 2) {
    const title = userText.replace(/\s+/g, " ").trim().slice(0, 42);
    await db.chatSession.update({
      where: { id: sessionId },
      data: { title: title || "محادثة جديدة" },
    }).catch(() => undefined);
  }

  // V29-PET — الرد خلص فعلاً: البتكس فرحان (نقطة ٤٣) — قبل finishStream
  // عشان الحدث (+PET_SPEAK لو الصوت مفعّل) يوصل للمشتركين الحيين
  await emitPetState(st, args.userId, "happy");
  // V30 — آخر استبدال للنص المتدفق: نفس النص المحفوظ بالظبط (بدون أي
  // بروتوكول/ميتا) — حدث done بيبعت نص البفر فيلازم يكون مطابق.
  // V35: شامل ملاحظات المدقق وملخص MoA (نفس المحفوظ بالظبط).
  replaceText(st, persistedContent || finalText);
  finishStream(st);
}
