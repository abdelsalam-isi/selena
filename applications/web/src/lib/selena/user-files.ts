// ═══════════════════════════════════════════════════════════════════
// نظام ملفات المستخدم — User-scoped persistent filesystem (أمر المالك):
//
//   FILES_ROOT/
//     <userId>/
//       uploads/     ← كل اللي المستخدم بيرفعه من الشات/الصفحات
//       generated/   ← كل ما بيتولد ليه (صور/فيديو/تقارير/ملفات الوكيل)
//       library/     ← نسخ المكتبة الدايمة (أصول مرتبطة بالحساب)
//       downloads/   ← مخارج جاهزة للتنزيل (تقارير/تحويلات)
//
// File Path Contract (نقطة ٦ من أمر المالك): أي Agent داخل الشات بيعرف
// CURRENT_USER_ID + كل الجذور بتاعته ديناميكيًا من النظام — مش hardcoded.
//
// العزل: كل عملية READ/WRITE/LIST بتتحقق من ملكية userId — User A
// عمره ما يوصل لملف User B (no path guessing, no cross-user IDs).
// ═══════════════════════════════════════════════════════════════════
import { promises as fs } from "fs";
import path from "path";
import { execFile } from "child_process";
import { db } from "@/lib/db";
import { Prisma } from "@prisma/client";
import {
  buildFileMeta,
  parseFileMeta,
  deriveFileStatus,
  classifyContentKind,
  extractionDecision,
  extractDocxText,
  FILE_TEXT_MAX_CHARS,
  FILE_RAW_IMAGE_MAX_BYTES,
  FILE_RAW_PDF_MAX_BYTES,
  type ContentKind,
  type ExtractionStatus,
  type FileMeta,
  type FileStatus,
  type UnifiedFilePayload,
} from "./file-contract";

export type { ContentKind, ExtractionStatus, FileMeta, FileStatus, UnifiedFilePayload };

export const FILES_ROOT =
  process.env.SELENA_FILES_ROOT ||
  process.env.SELENA_USER_FILES_ROOT ||
  path.join(process.cwd(), "files");

export type FileCategory = "uploads" | "generated" | "library" | "downloads";
const CATEGORIES: FileCategory[] = ["uploads", "generated", "library", "downloads"];

/** تعقيم اسم الملف — بدون مسارات/نقاط تسلسلية */
export function sanitizeFileName(name: string): string {
  const base = String(name || "file")
    .replace(/[\\/]+/g, "_")
    .replace(/\.\.+/g, "_")
    .replace(/[^\p{L}\p{N}\-_. ()\[\]]/gu, "_")
    .trim()
    .slice(0, 180);
  return base || "file";
}

/** تعقيم userId قبل ما يتلمس في المسار (defense in depth) */
export function safeUserId(userId: string): string {
  const u = String(userId || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
  return u || "anon";
}

/** جذر ملفات المستخدم — <FILES_ROOT>/<userId> */
export function userFilesRoot(userId: string): string {
  return path.join(FILES_ROOT, safeUserId(userId));
}

export function categoryRoot(userId: string, category: FileCategory): string {
  return path.join(userFilesRoot(userId), category);
}

/** إنشاء شجرة المستخدم (أول استخدام) — idempotent */
export async function ensureUserTree(userId: string): Promise<void> {
  const root = userFilesRoot(userId);
  await Promise.all(
    CATEGORIES.map((c) => fs.mkdir(path.join(root, c), { recursive: true }))
  );
}

/** عقد المسارات (File Path Contract) — النص اللي بيتحقن في سياق الـAgent */
export function filePathContract(userId: string): {
  CURRENT_USER_ID: string;
  USER_FILES_ROOT: string;
  USER_UPLOADS_ROOT: string;
  USER_LIBRARY_ROOT: string;
  USER_GENERATED_ROOT: string;
  USER_DOWNLOADS_ROOT: string;
} {
  const root = userFilesRoot(userId);
  return {
    CURRENT_USER_ID: safeUserId(userId),
    USER_FILES_ROOT: root,
    USER_UPLOADS_ROOT: path.join(root, "uploads"),
    USER_LIBRARY_ROOT: path.join(root, "library"),
    USER_GENERATED_ROOT: path.join(root, "generated"),
    USER_DOWNLOADS_ROOT: path.join(root, "downloads"),
  };
}

// ─── حفظ ملف (Bytes on disk + DB record + ownership) ─────────────
export interface SaveFileInput {
  userId: string;
  category?: FileCategory;
  origin?: string; // upload | generated | agent | task | live | chat
  name: string;
  mime?: string;
  dataBase64: string; // بدون data: prefix
  meta?: Record<string, unknown>;
  /** ربط صريح بالمحادثة/الرسالة — يُحفظ في meta (لا عمود جديد). */
  conversationId?: string;
  messageId?: string;
}

export interface SavedFile {
  id: string;
  name: string;
  mime: string;
  size: number;
  category: string;
  origin: string;
  downloadUrl: string;
  /** عقد الملفات الموحّد — حالة صريحة بدل الاستنتاج من الظهور. */
  status: FileStatus;
  ready: boolean;
  extraction: ExtractionStatus;
  conversationId?: string;
}

/**
 * حفظ مع سبب فشل صريح (PROMPT3-FINAL): النسخة القديمة saveUserFile
 * كانت تبتلع الخطأ وترجّع null، فيفقد المتصل معرف الملف دون أن يعرف
 * لماذا. المسارات الجديدة (POST /files) تستخدم هذه النسخة؛ والمتصلون
 * القدامى (engine) ما زالوا على الغلاف المتوافق أدناه لأن تغيير
 * توقيعهم خارج نطاق هذه المهمة (engine لزميل آخر).
 */
export async function saveUserFileWithStatus(
  input: SaveFileInput
): Promise<{ ok: true; file: SavedFile } | { ok: false; error: string; reason: string }> {
  try {
    const uid = safeUserId(input.userId);
    const category: FileCategory = CATEGORIES.includes(input.category as FileCategory)
      ? (input.category as FileCategory)
      : "uploads";
    await ensureUserTree(uid);
    const clean = sanitizeFileName(input.name);
    // اسم فريد: <ts>-<rand>-<name>
    const unique = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}-${clean}`;
    const abs = path.join(FILES_ROOT, uid, category, unique);
    const buf = Buffer.from(input.dataBase64, "base64");
    if (buf.length === 0) {
      return { ok: false, error: "الملف فارغ بعد فك الترميز", reason: "empty_file" };
    }
    await fs.writeFile(abs, buf);
    const metaPatch: FileMeta = {
      status: "uploaded",
      extraction: "pending",
      via: input.origin ?? "upload",
      ...(input.conversationId ? { conversationId: input.conversationId.slice(0, 80) } : {}),
      ...(input.messageId ? { messageId: input.messageId.slice(0, 80) } : {}),
    };
    const meta = buildFileMeta(input.meta ? JSON.stringify(input.meta) : null, metaPatch);
    const row = await db.fileAsset.create({
      data: {
        userId: uid,
        category,
        origin: input.origin ?? "upload",
        name: clean,
        mime: String(input.mime || "application/octet-stream").slice(0, 100),
        size: buf.length,
        path: abs,
        meta,
      },
    });
    return {
      ok: true,
      file: {
        id: row.id,
        name: row.name,
        mime: row.mime,
        size: row.size,
        category,
        origin: row.origin,
        downloadUrl: `/selena/api/files/${row.id}/download`,
        status: "uploaded",
        ready: true,
        extraction: "pending",
        ...(input.conversationId ? { conversationId: input.conversationId } : {}),
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: `تعذر حفظ الملف (${(err as Error).message?.slice(0, 120) || "خطأ غير معروف"})`,
      reason: "storage_failed",
    };
  }
}

export async function saveUserFile(input: SaveFileInput): Promise<SavedFile | null> {
  const r = await saveUserFileWithStatus(input);
  return r.ok ? r.file : null; // توافق خلفي للمتصلين القدامى
}

// ─── قوائم وقراءات (كلها ownership-checked) ───────────────────────
export interface FileListEntry {
  id: string;
  name: string;
  mime: string;
  size: number;
  category: string;
  origin: string;
  createdAt: string;
  downloadUrl: string;
  /** عقد موحّد: حالة صريحة + جاهزية مثبتة بالفحص، لا بالظهور. */
  status: FileStatus;
  ready: boolean;
  extraction: ExtractionStatus;
  extractionError?: string;
  conversationId?: string;
}

/** فحص توفر البايتات فعلًا: قرص داخل جذر المستخدم، أو بديل DB. */
export async function probeFileAvailability(
  userId: string,
  row: { id: string; path: string }
): Promise<{ available: boolean; source: "disk" | "db" | "none" }> {
  const root = path.resolve(userFilesRoot(userId));
  const resolved = path.resolve(row.path);
  if (resolved === root || resolved.startsWith(root + path.sep)) {
    try {
      await fs.access(resolved);
      return { available: true, source: "disk" };
    } catch {
      /* سقط للبديل */
    }
  }
  const inDb = await probeDbFallbackExists(row.id);
  return inDb ? { available: true, source: "db" } : { available: false, source: "none" };
}

async function probeDbFallbackExists(fileId: string): Promise<boolean> {
  // DBLWRITE-20261116: a row merely existing is NOT proof of bytes any
  // more — post-fix Attachment rows keep their fileId with an emptied
  // blob (""). Only a row whose blob is actually non-empty counts as a
  // DB fallback (a LibraryItem row deleted by the user leaves an empty
  // Attachment twin behind, which must not report "available"). The
  // length() test runs inside SQLite, so no blob is ever loaded.
  try {
    const rows = await db
      .$queryRaw<{ one: number }[]>(
        Prisma.sql`SELECT 1 AS one FROM "Attachment" WHERE "fileId" = ${fileId} AND length("dataBase64") > 0 LIMIT 1`
      )
      .catch(() => null);
    if (rows && rows.length > 0) return true;
  } catch {
    /* ignore */
  }
  try {
    const rows = await db
      .$queryRaw<{ one: number }[]>(
        Prisma.sql`SELECT 1 AS one FROM "LibraryItem" WHERE "fileId" = ${fileId} AND length("dataBase64") > 0 LIMIT 1`
      )
      .catch(() => null);
    if (rows && rows.length > 0) return true;
  } catch {
    /* ignore */
  }
  return false;
}

export async function listUserFiles(
  userId: string,
  opts?: { category?: FileCategory; query?: string; take?: number }
): Promise<FileListEntry[]> {
  const uid = safeUserId(userId);
  const where: Record<string, unknown> = { userId: uid };
  if (opts?.category && CATEGORIES.includes(opts.category)) where.category = opts.category;
  if (opts?.query) where.name = { contains: opts.query };
  const rows = await db.fileAsset.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: Math.min(opts?.take ?? 100, 500),
  });
  const probes = await Promise.all(rows.map((r) => probeFileAvailability(uid, r).catch(() => ({ available: false as const, source: "none" as const }))));
  return rows.map((r, i) => {
    const meta = parseFileMeta(r.meta);
    const derived = deriveFileStatus(meta, probes[i].available);
    return {
      id: r.id,
      name: r.name,
      mime: r.mime,
      size: r.size,
      category: r.category,
      origin: r.origin,
      createdAt: r.createdAt.toISOString(),
      downloadUrl: `/selena/api/files/${r.id}/download`,
      status: derived.status,
      ready: derived.ready,
      extraction: meta.extraction ?? "pending",
      ...(derived.error ? { extractionError: derived.error } : meta.extractionError ? { extractionError: meta.extractionError } : {}),
      ...(meta.conversationId ? { conversationId: meta.conversationId } : {}),
    };
  });
}

/** تحديث حالة ملف (ملكية محققة) — دمج في meta دون مسح حقولها. */
export async function updateFileStatus(
  userId: string,
  fileId: string,
  patch: FileMeta
): Promise<boolean> {
  const row = await getFileForUser(userId, fileId);
  if (!row) return false;
  try {
    await db.fileAsset.update({ where: { id: row.id }, data: { meta: buildFileMeta(row.meta, patch) } });
    return true;
  } catch {
    return false;
  }
}

/** ربط ملف بمحادثة/رسالة بعد إنشائه (لإصلاح فقدان المعرف دون لمس engine). */
export async function linkFileToConversation(
  userId: string,
  fileId: string,
  conversationId: string,
  messageId?: string
): Promise<boolean> {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(conversationId)) return false;
  return updateFileStatus(userId, fileId, {
    conversationId,
    ...(messageId ? { messageId: messageId.slice(0, 80) } : {}),
  });
}

/** حالة ملف واحد كاملة — المصدر الذي يجب أن تقرأه الواجهة بدل القائمة. */
export async function getFileStatus(userId: string, fileId: string): Promise<{
  id: string;
  name: string;
  mime: string;
  size: number;
  category: string;
  origin: string;
  createdAt: string;
  status: FileStatus;
  ready: boolean;
  extraction: ExtractionStatus;
  extractionError?: string;
  conversationId?: string;
  downloadUrl: string;
} | null> {
  const row = await getFileForUser(userId, fileId);
  if (!row) return null;
  const meta = parseFileMeta(row.meta);
  const probe = await probeFileAvailability(userId, row).catch(() => ({ available: false as const, source: "none" as const }));
  const derived = deriveFileStatus(meta, probe.available);
  return {
    id: row.id,
    name: row.name,
    mime: row.mime,
    size: row.size,
    category: row.category,
    origin: row.origin,
    createdAt: row.createdAt.toISOString(),
    status: derived.status,
    ready: derived.ready,
    extraction: meta.extraction ?? "pending",
    ...(derived.error ? { extractionError: derived.error } : meta.extractionError ? { extractionError: meta.extractionError } : {}),
    ...(meta.conversationId ? { conversationId: meta.conversationId } : {}),
    downloadUrl: `/selena/api/files/${row.id}/download`,
  };
}

/** جلب ملف مع تحقق الملكية — القاعدة الذهبية للعزل */
export async function getFileForUser(userId: string, fileId: string) {
  const uid = safeUserId(userId);
  const row = await db.fileAsset.findUnique({ where: { id: fileId } });
  if (!row || row.userId !== uid) return null; // مش موجود أو مش بتاعك = نفس الرد
  return row;
}

/** البحث بالاسم (للأدوات — الـAgent ممكن يذكر الاسم مش الـID) */
export async function findFileByName(
  userId: string,
  nameQuery: string
) {
  const uid = safeUserId(userId);
  const q = String(nameQuery || "").trim().toLowerCase();
  if (!q) return null;
  const rows = await db.fileAsset.findMany({
    where: { userId: uid },
    orderBy: { createdAt: "desc" },
    take: 300,
  });
  return (
    rows.find((r) => r.name.toLowerCase() === q) ??
    rows.find((r) => r.name.toLowerCase().includes(q)) ??
    rows.find((r) => q.includes(r.name.toLowerCase())) ??
    null
  );
}

function execFileAsync(cmd: string, args: string[], timeoutMs = 20000): Promise<{ code: number; out: string; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 12 * 1024 * 1024 }, (err, stdout, stderr) => {
      // NOTE: out keeps its historical stdout-or-stderr shape so the
      // other callers (OCR probe, which probe) are byte-identical in
      // behaviour; PDF extraction below must use stdout only.
      resolve({ code: err ? (err as { code?: number }).code ?? 1 : 0, out: String(stdout || stderr || ""), stdout: String(stdout || ""), stderr: String(stderr || "") });
    });
  });
}

const TEXTY = /text|json|csv|md|javascript|xml|html|markdown|plain|\.txt$|\.md$|\.csv$|\.json$|\.xml$|\.html$|\.js$|\.ts$|\.py$/i;

export interface FileContentResult {
  ok: boolean;
  name: string;
  mime: string;
  size: number;
  content: string;
  truncated?: boolean;
  /** عقد موحّد — حقول جديدة إضافية (لا تكسر المتصلين القدامى). */
  fileId?: string;
  contentKind?: ContentKind;
  status?: FileStatus;
  extraction?: ExtractionStatus;
  extractionError?: string;
  ocr?: { available: boolean; text?: string; error?: string };
}

/** استخراج PDF عبر pdftotext من ملف مؤقت داخل مساحة المستخدم ثم مسحه. */
async function extractPdfText(uid: string, buf: Buffer): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  const tmp = path.join(FILES_ROOT, uid, "downloads", `._tmp_${Date.now()}.pdf`);
  try {
    await fs.writeFile(tmp, buf);
    const r = await execFileAsync("pdftotext", ["-layout", tmp, "-"], 25000);
    // PDF-FIX: poppler writes diagnostics (e.g. "Syntax Error: ...") to
    // STDERR, never to stdout. The old code read out (stdout or
    // stderr), so a malformed PDF whose pdftotext printed ONLY syntax
    // errors was recorded as extraction SUCCESS with the error text as
    // content. Only stdout is extracted text, ever.
    const text = r.stdout;
    if (text.trim()) return { ok: true, text };
    // No stdout text: honest failure. A nonzero exit and/or stderr
    // diagnostics mean the file is malformed/broken; a clean empty run
    // (blank page: stdout is only a form feed) keeps the existing empty
    // error so downstream coding is unchanged.
    if (r.code !== 0 || r.stderr.trim()) return { ok: false, error: "pdf_extraction_failed" };
    return { ok: false, error: "pdf_text_extraction_empty" };
  } catch (err) {
    return { ok: false, error: `pdf_extraction_failed:${(err as Error).message?.slice(0, 80) || "unknown"}` };
  } finally {
    await fs.unlink(tmp).catch(() => undefined);
  }
}

/**
 * B-FIX-2 (2026-11-18): PDF text extraction from in-memory base64 bytes
 * (chat-upload attachments) — the same pdftotext path as readFileForAI,
 * without a library fileId. Returns the honest ok/error pair; callers must
 * never present the failure as extracted content (LAST100 rule).
 */
export async function extractPdfTextFromBase64(
  uid: string,
  dataBase64: string
): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  let buf: Buffer;
  try {
    buf = Buffer.from(String(dataBase64 || "").replace(/\s+/g, ""), "base64");
  } catch {
    return { ok: false, error: "pdf_extraction_failed:invalid_base64" };
  }
  if (!buf.length || buf.subarray(0, 5).toString("latin1") !== "%PDF-") {
    return { ok: false, error: "pdf_extraction_failed:not_a_pdf" };
  }
  await ensureUserTree(uid).catch(() => undefined);
  return extractPdfText(uid, buf);
}

/**
 * OCR للصور عبر tesseract إن وُجد على السيرفر، وإلا تقرير صريح بعدم
 * التوفر — لا يُدَّعى OCR أبدًا من وصف الرؤية (vision ≠ OCR).
 * tesseract غير مثبّت في بيئة التطوير الحالية، لذا المسار الحي
 * المتوقع هو ocr.available=false مع السبب، لا فشل صامت.
 */
export async function extractImageOcr(
  uid: string,
  buf: Buffer,
  ext: string
): Promise<{ available: boolean; text?: string; error?: string }> {
  const safeExt = /^(png|jpg|jpeg|gif|webp|bmp)$/.test(ext) ? ext : "png";
  const tmp = path.join(FILES_ROOT, uid, "downloads", `._ocr_${Date.now()}.${safeExt}`);
  try {
    await ensureUserTree(uid);
    await fs.writeFile(tmp, buf);
    const probe = await execFileAsync("which", ["tesseract"], 5000);
    if (probe.code !== 0) return { available: false, error: "ocr_unavailable" };
    const r = await execFileAsync("tesseract", [tmp, "stdout", "--psm", "6"], 30000);
    if (r.code !== 0 || !r.out.trim()) {
      return { available: true, error: r.out.trim() ? undefined : "ocr_text_empty", text: r.out.trim() || undefined };
    }
    return { available: true, text: r.out.trim() };
  } catch {
    return { available: false, error: "ocr_failed" };
  } finally {
    await fs.unlink(tmp).catch(() => undefined);
  }
}

/**
 * قراءة محتوى ملف للمستخدم (نقطة ٨ — AI File Access):
 * نص → نصه · صورة → وصف رؤية (+ OCR إن توفر) · PDF → pdftotext ·
 * DOCX → مستخرج ZIP الداخلي · صوت → تفريغ · غيره → تخطي صريح.
 * الملكية بتتحقق قبل أي قراءة.
 *
 * تصحيح سلوكي (PROMPT3-FINAL): الفشل كان يُرجَّع ok:true مع نص اعتذار
 * ("PDF ثنائي — تعذر…") فيُعامل كمحتوى. الآن ok:false مع extraction
 * وextractionError صريحين، وcontent ما زال نصًا بشريًا للتوافق الخلفي
 * مع المتصلين الذين يقرؤون content فقط — لكن أي متصل جديد يجب أن
 * يفحص ok/extraction قبل تمرير المحتوى لأي محرك.
 */
export async function readFileForAI(
  userId: string,
  ref: { fileId?: string; name?: string }
): Promise<FileContentResult> {
  const uid = safeUserId(userId);
  const row = ref.fileId
    ? await getFileForUser(uid, ref.fileId)
    : ref.name
      ? await findFileByName(uid, ref.name)
      : null;
  if (!row) {
    return {
      ok: false,
      name: String(ref.name || ref.fileId || "غير معروف"),
      mime: "",
      size: 0,
      content: "الملف غير موجود في مساحة ملفاتك — استخدم file_list الأول لعرض ملفاتك المتاحة.",
      contentKind: "binary",
      status: "failed",
      extraction: "failed",
      extractionError: "file_not_found",
    };
  }
  const name = row.name;
  const kind = classifyContentKind(row.mime, name);
  const finish = async (
    result: Omit<FileContentResult, "name" | "mime" | "size" | "fileId" | "contentKind">
  ): Promise<FileContentResult> => {
    // تحديث حالة الملف بأفضل جهد — فشل التحديث لا يكسر القراءة.
    // LAST100 — STALE-STATE FIX (repeat failures): the old rule set
    // status "failed" on ANY extraction failure, even though the bytes
    // were retrievable. deriveFileStatus() then reported that file as
    // failed everywhere (list/status), and any prepareFileForAI caller
    // refuses a non-ready file — so one failed PDF extraction poisoned
    // every follow-up turn that touched the file. Per the contract,
    // ready means "bytes retrievable", processed means "extraction
    // succeeded": an extraction failure with bytes present is now
    // status "ready" + extraction "failed" + extractionError (the
    // failure stays VISIBLE, it just stops blocking the file). Only
    // bytes_unavailable keeps status "failed" (nothing retrievable).
    await updateFileStatus(uid, row.id, {
      status: result.ok ? "processed" : result.extraction === "skipped" ? "ready" : result.extractionError === "bytes_unavailable" ? "failed" : "ready",
      extraction: result.extraction ?? (result.ok ? "ok" : "failed"),
      ...(result.extractionError ? { extractionError: result.extractionError } : {}),
      ...(result.content && result.ok ? { extractedChars: result.content.length, extractedAt: new Date().toISOString() } : {}),
    }).catch(() => undefined);
    return { name, mime: row.mime, size: row.size, fileId: row.id, contentKind: kind, ...result };
  };
  try {
    // البايتات عبر المسار الموثوق (قرص + بديل DB) بدل readFile المباشر
    // على path المخزّن — قراءة مباشرة كانت تفشل عند مسح القرص رغم
    // وجود الأصل في DB (سياسة 24 ساعة المزعومة).
    const bytes = await readFileBytes(uid, row.id);
    if (!bytes) {
      return finish({
        ok: false,
        content: "تعذر استرجاع بايتات الملف (القرص ممسوح ولا بديل في قاعدة البيانات).",
        status: "failed",
        extraction: "failed",
        extractionError: "bytes_unavailable",
      });
    }
    const buf = bytes.buf;
    const decision = extractionDecision(kind, buf.length);
    if (decision.action === "skip") {
      return finish({
        ok: false,
        content: `ملف (${(row.size / 1024).toFixed(1)}KB) — نوعه ${row.mime}. لا مستخرج نصي لهذا النوع أو حجمه يتجاوز حد الاستخراج (${decision.reason}) — متاح للتنزيل كبيانات.`,
        status: "ready",
        extraction: "skipped",
        extractionError: decision.reason,
      });
    }
    if (kind === "image") {
      const { visionText } = await import("./tts");
      const desc = await visionText(buf.toString("base64"), `وصف محتوى الصورة دي بالتفصيل للتحليل.`);
      const ext = (name.split(".").pop() || "png").toLowerCase();
      const ocr = await extractImageOcr(uid, buf, ext).catch(() => ({ available: false, error: "ocr_failed" as const }));
      return finish({
        ok: true,
        content: `وصف الصورة:\n${desc.slice(0, 4000)}`,
        status: "processed",
        extraction: "ok",
        ocr,
      });
    }
    // V32 — AI Capability Parity: الوكيلة بتسمع الصوتيات (نفس محرك التفريغ)
    if (kind === "audio") {
      const { transcribe } = await import("./tts");
      try {
        const text = await transcribe(buf.toString("base64"), row.mime || "audio/webm");
        if (!text.trim()) {
          return finish({
            ok: false,
            content: "التفريغ رجع فاضي (مفيش كلام واضح في التسجيل).",
            status: "failed",
            extraction: "failed",
            extractionError: "transcript_empty",
          });
        }
        return finish({
          ok: true,
          content: `تفريغ الصوت:\n${text.slice(0, 30000)}`,
          truncated: text.length > 30000,
          status: "processed",
          extraction: "ok",
        });
      } catch (err) {
        return finish({
          ok: false,
          content: `تعذر تفريغ الصوت (${(err as Error).message?.slice(0, 120)}) — الملف متاح للتنزيل.`,
          status: "failed",
          extraction: "failed",
          extractionError: "transcript_failed",
        });
      }
    }
    if (kind === "pdf") {
      const r = await extractPdfText(uid, buf);
      if (!r.ok) {
        return finish({
          ok: false,
          content: "PDF — تعذر استخراج النص (pdftotext رجّع فاضي أو فشل). الملف متاح للتنزيل كبايتات أصلية.",
          status: "failed",
          extraction: "failed",
          extractionError: r.error,
        });
      }
      return finish({
        ok: true,
        content: r.text.slice(0, FILE_TEXT_MAX_CHARS),
        truncated: r.text.length > FILE_TEXT_MAX_CHARS,
        status: "processed",
        extraction: "ok",
      });
    }
    if (kind === "docx") {
      const r = extractDocxText(buf);
      if (!r.ok) {
        return finish({
          ok: false,
          content: "DOCX — تعذر استخراج النص. الملف متاح للتنزيل كبايتات أصلية.",
          status: "failed",
          extraction: "failed",
          extractionError: r.error,
        });
      }
      return finish({
        ok: true,
        content: r.text.slice(0, FILE_TEXT_MAX_CHARS),
        truncated: r.text.length > FILE_TEXT_MAX_CHARS,
        status: "processed",
        extraction: "ok",
      });
    }
    if (kind === "text") {
      const text = buf.toString("utf8");
      if (!text.trim()) {
        return finish({
          ok: false,
          content: "الملف النصي فارغ.",
          status: "failed",
          extraction: "failed",
          extractionError: "text_empty",
        });
      }
      return finish({
        ok: true,
        content: text.slice(0, FILE_TEXT_MAX_CHARS),
        truncated: text.length > FILE_TEXT_MAX_CHARS,
        status: "processed",
        extraction: "ok",
      });
    }
    return finish({
      ok: false,
      content: `ملف ثنائي (${(row.size / 1024).toFixed(1)}KB) — نوعه ${row.mime}. متاح للتنزيل والمعالجة كبيانات.`,
      status: "ready",
      extraction: "skipped",
      extractionError: "no_text_extractor_for_type",
    });
  } catch (err) {
    return finish({
      ok: false,
      content: `تعذر قراءة الملف من التخزين (${(err as Error).message?.slice(0, 100)}).`,
      status: "failed",
      extraction: "failed",
      extractionError: "read_failed",
    });
  }
}

/**
 * تجهيز ملف للمحركات بعقد موحّد واحد (PROMPT3-FINAL):
 * نص/وصف + بايتات أصلية للصورة/PDF ضمن السقوف فقط. هذا هو ما يجب أن
 * يستهلكه أي محرك (محلي أو Hermes) بدل أن يعيد كل واحد اشتقاق الصيغة
 * بنفسه — اختلاف الصيغة بين المحركات كان أحد أسباب ضياع المرفقات.
 * لا يرسل شيئًا لأي محرك بنفسه (الجسر لزميل آخر)؛ يجهّز الحمولة فقط.
 * ملف غير جاهز = ready:false مع سبب — لا حمولة مزيّفة.
 */
export async function prepareFileForAI(
  userId: string,
  ref: { fileId?: string; name?: string }
): Promise<UnifiedFilePayload | null> {
  const uid = safeUserId(userId);
  const row = ref.fileId
    ? await getFileForUser(uid, ref.fileId)
    : ref.name
      ? await findFileByName(uid, ref.name)
      : null;
  if (!row) return null;
  const meta = parseFileMeta(row.meta);
  const probe = await probeFileAvailability(uid, row).catch(() => ({ available: false as const, source: "none" as const }));
  const derived = deriveFileStatus(meta, probe.available);
  const kind = classifyContentKind(row.mime, row.name);
  const base: UnifiedFilePayload = {
    fileId: row.id,
    name: row.name,
    mime: row.mime,
    size: row.size,
    status: derived.status,
    ready: derived.ready,
    contentKind: kind,
    extraction: meta.extraction ?? "pending",
    ...(derived.error ? { extractionError: derived.error } : meta.extractionError ? { extractionError: meta.extractionError } : {}),
    text: null,
    dataBase64: null,
    ...(meta.conversationId ? { conversationId: meta.conversationId } : {}),
    downloadUrl: `/selena/api/files/${row.id}/download`,
  };
  if (!derived.ready) return base;
  const content = await readFileForAI(uid, { fileId: row.id });
  base.extraction = content.extraction ?? base.extraction;
  if (content.extractionError) base.extractionError = content.extractionError;
  base.status = content.status ?? base.status;
  if (content.ok) {
    base.status = "processed";
    base.text = content.content;
  }
  if (content.ocr) base.ocr = content.ocr;
  // بايتات أصلية للصورة/PDF فقط وضمن السقوف — غير ذلك null صريح.
  const cap = kind === "image" ? FILE_RAW_IMAGE_MAX_BYTES : kind === "pdf" ? FILE_RAW_PDF_MAX_BYTES : 0;
  if (cap > 0 && row.size <= cap) {
    const raw = await readFileBytes(uid, row.id).catch(() => null);
    if (raw && raw.buf.length > 0 && raw.buf.length <= cap) base.dataBase64 = raw.buf.toString("base64");
  }
  return base;
}

/** قراءة بايتات ملف (للتنزيل) — ownership-checked.
 *
 * (UPLOAD-POLICY 2026-10-05 · أمر المالك) سياسة الـ24 ساعة: البايتات على
 * السيرفر بتتشال بعد 24h، لكن الأصل بيفضل في الداتابيز (Attachment.dataBase64
 * أو LibraryItem.dataBase64) عشان المستخدم يفضل يشوف/ينزّل الملف من الشات
 * ومن صفحة ملفاته. فلو القرص ممسوح → نرجّع من الداتابيز (fallback).
 */
export async function readFileBytes(userId: string, fileId: string): Promise<{ buf: Buffer; name: string; mime: string } | null> {
  const row = await getFileForUser(userId, fileId);
  if (!row) return null;
  // FIXES-8-9 (defence in depth): getFileForUser already checks
  // ownership, but the stored path itself was trusted verbatim. Now
  // the resolved path must still be under this user's root; a row
  // whose path was tampered with (or migrated) outside the root is
  // refused instead of read, even though the owner check passed.
  const root = path.resolve(userFilesRoot(userId));
  const resolved = path.resolve(row.path);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) return null;
  try {
    const buf = await fs.readFile(resolved);
    return { buf, name: row.name, mime: row.mime };
  } catch {
    // القرص ممسوح (انتهت الـ24 ساعة) — نرجع من الداتابيز
    const fromDb = await readFileBytesFromDb(row.id).catch(() => null);
    if (fromDb) return { buf: fromDb, name: row.name, mime: row.mime };
    return null;
  }
}

/** fallback: بايتات الأصل من الداتابيز (Attachment أو LibraryItem) بالـ fileId. */
async function readFileBytesFromDb(fileId: string): Promise<Buffer | null> {
  try {
    const att = await db.attachment.findFirst({
      where: { fileId },
      select: { dataBase64: true },
      orderBy: { createdAt: "desc" },
    }).catch(() => null);
    if (att?.dataBase64) return Buffer.from(att.dataBase64.replace(/^data:[^,]+,/, ""), "base64");
  } catch {
    /* ignore */
  }
  try {
    const lib = await db.libraryItem.findFirst({
      where: { fileId },
      select: { dataBase64: true },
      orderBy: { createdAt: "desc" },
    }).catch(() => null);
    if (lib?.dataBase64) return Buffer.from(lib.dataBase64.replace(/^data:[^,]+,/, ""), "base64");
  } catch {
    /* ignore */
  }
  return null;
}

/** حذف ملف المستخدم (من القرص + سجل FileAsset) — مالكه بس.
 * بترجع false لو الملف مش موجود أو مش بتاع المستخدم (نفس الرد بدون تسريب). */
// ── F1-GATE — فحص جاهزية ملفات الدور قبل حجز الفوترة ───────────
// الغرض الضيق فقط: رفض الدور قبل إنشاء أي رسالة وقبل أي حجز فوترة
// عندما يكون الملف غير قابل للاستخدام أصلًا (غير موجود/غير مملوك،
// أو بايتاته غير قابلة للاسترجاع لا من القرص ولا من الداتابيز).
// ما لا يفعله عمدًا: لا يعيد تشغيل الاستخراج (readFileForAI يعيد
// الاستخراج كل مرة — للصور نداء رؤية مكلف)، ولا يرفض ملفًا فشل
// استخراجه لكن بايتاته موجودة (حلقة الدور نفسها تنقذه بالبايتات
// الأصلية ضمن السقف، وفشل الاستخراج غير قاتل بقرار LAST100).
// ملف بحالة extraction:pending لم يُقرأ بعد — حلقة الدور تقرأه
// تزامنيًا قبل إنشاء صف المساعد، فلا معنى لحجبه هنا.
export interface FileReadinessFailure {
  fileId: string;
  name: string;
  reason: "file_missing" | "bytes_unavailable";
}
export async function ensureFilesReadable(
  userId: string,
  fileIds: string[]
): Promise<{ ok: boolean; failures: FileReadinessFailure[] }> {
  const failures: FileReadinessFailure[] = [];
  // (QUOTA-LOCKS-REMOVAL 2026-11-18 — استكمال 2026-11-10) بلا سقف 8:
  // البوابة تفحص كل الملفات المختارة، لا أول 8 فقط.
  for (const fid of fileIds) {
    const row = await getFileForUser(userId, fid).catch(() => null);
    if (!row) {
      failures.push({ fileId: fid, name: String(fid).slice(0, 60), reason: "file_missing" });
      continue;
    }
    const raw = await readFileBytes(userId, fid).catch(() => null);
    if (!raw || raw.buf.length === 0) {
      failures.push({ fileId: fid, name: row.name, reason: "bytes_unavailable" });
    }
  }
  return { ok: failures.length === 0, failures };
}

export async function deleteUserFile(userId: string, fileId: string): Promise<boolean> {
  const row = await getFileForUser(userId, fileId);
  if (!row) return false;
  // AUDIT-SYNTHESIS: same resolved-path containment readFileBytes already
  // enforces — a tampered row path outside the user's root must never be
  // unlinked, even though the owner check passed.
  const root = path.resolve(userFilesRoot(userId));
  const resolved = path.resolve(row.path);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) return false;
  try {
    await fs.unlink(resolved).catch(() => undefined);
    await db.fileAsset.delete({ where: { id: row.id } });
    return true;
  } catch {
    return false;
  }
}

/** كتلة سياق الـAgent: العقد + قائمة الملفات الحالية (بتتحدث كل دور) */
export async function fileContextBlock(userId: string): Promise<string> {
  const uid = safeUserId(userId);
  const c = filePathContract(uid);
  const files = await listUserFiles(uid, { take: 40 }).catch(() => []);
  const lines = files.length
    ? files
        .map(
          (f) =>
            `- ${f.name} · ${f.mime} · ${(f.size / 1024).toFixed(1)}KB · id=${f.id} · ${f.category} · ${f.origin} · ${f.ready ? "جاهز" : `غير جاهز (${f.status}${f.extractionError ? ` — ${f.extractionError}` : ""})`}`
        )
        .join("\n")
    : "- (لا ملفات حاليًا)";
  return `📁 **عقد ملفاتك (File Path Contract) — دي مساحتك الدايمة على السيرفر:**
CURRENT_USER_ID: ${c.CURRENT_USER_ID}
USER_FILES_ROOT: ${c.USER_FILES_ROOT}
USER_UPLOADS_ROOT: ${c.USER_UPLOADS_ROOT}
USER_LIBRARY_ROOT: ${c.USER_LIBRARY_ROOT}
USER_GENERATED_ROOT: ${c.USER_GENERATED_ROOT}
USER_DOWNLOADS_ROOT: ${c.USER_DOWNLOADS_ROOT}

ملفاتك المتاحة دلوقتي (الاسم · النوع · الحجم · المعرف):
${lines}

أدوات الملفات بتاعتك (ندها بـ[[SELENA_TOOL]]):
- file_list {"query":"جزء من الاسم","category":"uploads|generated|library|downloads"} — عرض ملفاتك
- file_read {"name":"اسم الملف"} أو file_read {"id":"معرف الملف"} — قراءة محتوى ملف (نص/PDF/صورة/بيانات)
- file_metadata {"name":"..."} أو {"id":"..."} — بيانات وصفية لملف
- library_search {"query":"..."} — بحث في مكتبتك
- library_read {"id":"..."} — قراءة عنصر من مكتبتك
- library_write {"name":"ملخص.txt","content":"..."} — حفظ ملف نصي حقيقي في مكتبتك (بيرجّع المعرف والحجم)
الملفات دي ملفات المستخدم الحالي بس — متاحة ليك للقراءة والتحليل فورًا.`;
}
