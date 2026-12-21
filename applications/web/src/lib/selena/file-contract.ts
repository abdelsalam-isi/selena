// ═══════════════════════════════════════════════════════════════════
// عقد الملفات الموحّد — PROMPT3-FINAL / الملحق 4 (البندان 4 و5)
// Pure module (no DB, no imports from the app): safe to unit-test with
// bun/node and safe for any engine/bridge to consume later.
//
// المشكلة الجذرية التي يعالجها هذا العقد:
//  - FileAsset لم يكن يحمل أي حالة: ظهور الملف في القائمة كان يُقرأ
//    ضمنيًا على أنه "جاهز"، مع أن بايتاته قد تكون ممسوحة من القرص،
//    أو استخراج نصه قد فشل بصمت، أو رفعه لم يكتمل أصلًا.
//  - readFileForAI كان يرجّع ok:true حتى عند فشل الاستخراج ("PDF ثنائي
//    — تعذر استخراج النص")، فكان الفشل يمرّ كنص عادي في السياق.
//  - DOCX لم يكن له مستخرج أصلًا (كان يسقط في فرع "ملف ثنائي").
//  - لا OCR للصور: وصف الرؤية (vision) ليس OCR، وكانا يُخلطان.
//  - لا ربط صريح بين الملف والمحادثة في سجل الملف نفسه.
//
// القاعدة الجديدة (بدون تغيير مخطط قاعدة البيانات — ممنوع):
//  الحالة تُحفظ داخل FileAsset.meta (JSON نصي موجود أصلًا) بالحقول
//  أدناه فقط، وباقي مفاتيح meta القديمة تُحفظ كما هي (merge لا overwrite).
//  `ready` لا تعني "موجود في القائمة" بل "بايتاته قابلة للاسترجاع
//  فعلًا (قرص أو بديل قاعدة البيانات)".
// ═══════════════════════════════════════════════════════════════════
import { inflateRawSync, deflateRawSync } from "node:zlib";

export type FileStatus =
  | "uploading" // العميل أعلن بدء الرفع ولم يكتمل الحفظ بعد
  | "uploaded" // بايتات محفوظة لكن لم تُفحص جاهزيتها بعد
  | "ready" // بايتات قابلة للاسترجاع (قرص أو DB fallback)
  | "processed" // جاهز + استخراج نص/محتوى ناجح (أو وصف رؤية للصور)
  | "failed"; // غير قابل للاستخدام — ومعه extractionError يشرح السبب

export type ExtractionStatus =
  | "pending" // لم تُحاوَل بعد
  | "ok" // محتوى حقيقي وُصل (نص/تفريغ/وصف رؤية/OCR)
  | "failed" // حُاول وفشل — error يشرح السبب
  | "skipped"; // لا مستخرج لهذا النوع (ثنائي) أو تخطي بسبب الحجم

export type ContentKind =
  | "text"
  | "pdf"
  | "docx"
  | "image"
  | "audio"
  | "video"
  | "binary";

/** الحقول التي تُحفظ داخل FileAsset.meta — كلها اختيارية للتوافق الخلفي. */
export interface FileMeta {
  status?: FileStatus;
  extraction?: ExtractionStatus;
  extractionError?: string;
  conversationId?: string;
  messageId?: string;
  extractedChars?: number;
  extractedAt?: string;
  via?: string;
  sessionId?: string;
  [key: string]: unknown;
}

export interface UnifiedFilePayload {
  fileId: string;
  name: string;
  mime: string;
  size: number;
  status: FileStatus;
  /** جاهز للاستخدام فعلًا — ليس مجرد ظهور في القائمة. */
  ready: boolean;
  contentKind: ContentKind;
  extraction: ExtractionStatus;
  extractionError?: string;
  /** نص مستخرج/وصف (مقطوع عند السقف) — null عند غياب محتوى حقيقي. */
  text: string | null;
  /** بايتات أصلية (base64) للصورة/PDF فقط وضمن السقوف — null لغيرهما. */
  dataBase64: string | null;
  /** OCR (نص الصورة) عند توفره — مستقل عن وصف الرؤية. */
  ocr?: { available: boolean; text?: string; error?: string };
  conversationId?: string;
  downloadUrl: string;
}

// ─── السقوف — مرجع واحد لجانب الملفات ─────────────────────────────
// تطابق سقوف الجسر المعلنة في engine.ts (صورة ≤5MB، PDF ≤20MB) حتى لا
// يبني كل محرك سقفًا مختلفًا لنفس الملف. تغييرها هنا قرار معلن، لا
// تعديل صامت في كل مسار على حدة.
export const FILE_TEXT_MAX_CHARS = 60000;
export const FILE_EXTRACTION_MAX_BYTES = 50 * 1024 * 1024;
export const FILE_RAW_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const FILE_RAW_PDF_MAX_BYTES = 20 * 1024 * 1024;
export const FILE_META_MAX_CHARS = 4000;

const STATUSES: FileStatus[] = ["uploading", "uploaded", "ready", "processed", "failed"];
const EXTRACTIONS: ExtractionStatus[] = ["pending", "ok", "failed", "skipped"];

/** تحليل meta بأمان: JSON تالف = {} (لا يكسر القراءة أبدًا). */
export function parseFileMeta(raw: string | null | undefined): FileMeta {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    const out: FileMeta = {};
    if (typeof v.status === "string" && STATUSES.includes(v.status as FileStatus)) out.status = v.status as FileStatus;
    if (typeof v.extraction === "string" && EXTRACTIONS.includes(v.extraction as ExtractionStatus)) out.extraction = v.extraction as ExtractionStatus;
    if (typeof v.extractionError === "string") out.extractionError = v.extractionError.slice(0, 200);
    if (typeof v.conversationId === "string") out.conversationId = v.conversationId.slice(0, 80);
    if (typeof v.messageId === "string") out.messageId = v.messageId.slice(0, 80);
    if (typeof v.sessionId === "string") out.sessionId = v.sessionId.slice(0, 80);
    if (typeof v.extractedChars === "number" && Number.isFinite(v.extractedChars)) out.extractedChars = v.extractedChars;
    if (typeof v.extractedAt === "string") out.extractedAt = v.extractedAt.slice(0, 40);
    if (typeof v.via === "string") out.via = v.via.slice(0, 40);
    // باقي المفاتيح القديمة تُحفظ كما هي (توافق خلفي).
    for (const [k, val] of Object.entries(v)) {
      if (!(k in out)) out[k] = val;
    }
    return out;
  } catch {
    return {};
  }
}

/** دمج patch في meta القديمة دون مسح مفاتيحها، مع سقف الحجم القديم. */
export function buildFileMeta(existing: string | null | undefined, patch: FileMeta): string {
  const merged: Record<string, unknown> = { ...parseFileMeta(existing), ...patch };
  return JSON.stringify(merged).slice(0, FILE_META_MAX_CHARS);
}

/**
 * اشتقاق الحالة الموثوقة من meta + توفر البايتات فعلًا.
 * القواعد (بالترتيب):
 *  - failed في meta يبقى failed (لا يُجمَّل).
 *  - processed يتطلب بايتات؛ بلا بايتات يتحول failed (bytes_unavailable).
 *  - uploaded/ready + بايتات = ready.
 *  - بلا بايتات وبلا failed صريح = failed (bytes_unavailable)، إلا
 *    uploading فيبقى uploading (الرفع لم ينتهِ أصلًا).
 */
export function deriveFileStatus(
  meta: FileMeta,
  bytesAvailable: boolean
): { status: FileStatus; ready: boolean; error?: string } {
  if (meta.status === "failed") {
    return { status: "failed", ready: false, error: meta.extractionError ?? "file_failed" };
  }
  if (!bytesAvailable) {
    if (meta.status === "uploading") return { status: "uploading", ready: false };
    return { status: "failed", ready: false, error: "bytes_unavailable" };
  }
  if (meta.status === "processed") return { status: "processed", ready: true };
  return { status: "ready", ready: true };
}

export function isFileReady(status: FileStatus): boolean {
  return status === "ready" || status === "processed";
}

export function classifyContentKind(mime: string, name: string): ContentKind {
  const m = String(mime || "").toLowerCase();
  const n = String(name || "").toLowerCase();
  if (m.startsWith("image/") || /\.(png|jpe?g|gif|webp|avif|bmp)$/.test(n)) return "image";
  if (m === "application/pdf" || /\.pdf$/.test(n)) return "pdf";
  if (m === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" || /\.docx$/.test(n)) return "docx";
  if (m.startsWith("audio/") || /\.(mp3|wav|webm|ogg|m4a|aac|opus|amr)$/.test(n)) return "audio";
  if (m.startsWith("video/") || /\.(mp4|webm|mov|mkv)$/.test(n)) return "video";
  if (/text|json|csv|markdown|plain|javascript|xml|html/.test(m) || /\.(txt|md|csv|json|xml|html?|js|ts|py)$/.test(n)) return "text";
  return "binary";
}

/** قرار الاستخراج قبل أي عمل مكلف — قابل للاختبار دون قرص. */
export function extractionDecision(
  kind: ContentKind,
  sizeBytes: number
): { action: "extract" | "skip"; reason?: string } {
  if (sizeBytes > FILE_EXTRACTION_MAX_BYTES) {
    return { action: "skip", reason: "too_large_for_extraction" };
  }
  if (kind === "binary" || kind === "video") {
    return { action: "skip", reason: "no_text_extractor_for_type" };
  }
  return { action: "extract" };
}

/** التحقق من base64 (للرفع): يرفض الفارغ والتالف بدل 500 غامض. */
export function validateBase64(input: string): { ok: true; bytes: number } | { ok: false; reason: string } {
  const s = String(input || "").replace(/\s+/g, "");
  if (!s) return { ok: false, reason: "empty_file" };
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(s) || s.length % 4 === 1) {
    return { ok: false, reason: "invalid_base64" };
  }
  const bytes = Math.floor((s.length * 3) / 4) - (s.endsWith("==") ? 2 : s.endsWith("=") ? 1 : 0);
  if (bytes <= 0) return { ok: false, reason: "empty_file" };
  return { ok: true, bytes };
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d: string) => {
      const cp = Number(d);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h: string) => {
      const cp = parseInt(h, 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
    })
    .replace(/&amp;/g, "&");
}

/**
 * استخراج نص DOCX دون اعتماديات جديدة: DOCX ملف ZIP؛ نمرّ على
 * Local File Headers (PK\x03\x04)، ونفك ضغط word/document.xml
 * (stored أو deflate)، ثم نجمع محتوى <w:t> مع فواصل الفقرات.
 * أي بنية تالفة = { ok:false } صريح، لا نص فارغ يُمرَّر على أنه نجاح.
 */
export function extractDocxText(buf: Buffer): { ok: true; text: string } | { ok: false; error: string } {
  try {
    let offset = 0;
    let documentXml: string | null = null;
    while (offset + 4 <= buf.length) {
      if (buf.readUInt32LE(offset) !== 0x04034b50) break; // ليس PK\x03\x04
      if (offset + 30 > buf.length) break;
      const flags = buf.readUInt16LE(offset + 6);
      const method = buf.readUInt16LE(offset + 8);
      let compSize = buf.readUInt32LE(offset + 18);
      const nameLen = buf.readUInt16LE(offset + 26);
      const extraLen = buf.readUInt16LE(offset + 28);
      const nameStart = offset + 30;
      const nameEnd = nameStart + nameLen;
      if (nameEnd > buf.length) break;
      const name = buf.toString("utf8", nameStart, nameEnd);
      const dataStart = nameEnd + extraLen;
      // bit 3 = أحجام في data descriptor بعد البيانات: لا يمكن الوثوق
      // بـ compSize هنا؛ في هذه الحالة نتوقف (ملف غير مدعوم) بدل تخمين.
      if (flags & 0x08) return { ok: false, error: "docx_data_descriptor_unsupported" };
      if (dataStart + compSize > buf.length) break;
      if (name === "word/document.xml") {
        const raw = buf.subarray(dataStart, dataStart + compSize);
        if (method === 0) documentXml = raw.toString("utf8");
        else if (method === 8) documentXml = inflateRawSync(raw).toString("utf8");
        else return { ok: false, error: "docx_compression_unsupported" };
        break;
      }
      offset = dataStart + compSize;
    }
    if (documentXml === null) return { ok: false, error: "docx_document_xml_not_found" };
    const withBreaks = documentXml
      .replace(/<\/w:p>/g, "\n")
      .replace(/<w:tab[^>]*\/>/g, "\t")
      .replace(/<w:br[^>]*\/>/g, "\n");
    const runs = [...withBreaks.matchAll(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g)].map((m) => decodeXmlEntities(m[1]));
    const text = runs.join("").replace(/\n{3,}/g, "\n\n").trim();
    if (!text) return { ok: false, error: "docx_text_empty" };
    return { ok: true, text };
  } catch {
    return { ok: false, error: "docx_parse_failed" };
  }
}

/** بناء ملف DOCX أدنى صالح — للاختبارات فقط (zip محلي + deflate). */
export function buildMinimalDocxForTest(paragraphs: string[]): Buffer {
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const xml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    paragraphs.map((p) => `<w:p><w:r><w:t>${esc(p)}</w:t></w:r></w:p>`).join("") +
    `</w:document>`;
  const name = Buffer.from("word/document.xml", "utf8");
  const data = deflateRawSync(Buffer.from(xml, "utf8"));
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(0, 6);
  header.writeUInt16LE(8, 8);
  header.writeUInt16LE(0, 10);
  header.writeUInt16LE(0, 12);
  header.writeUInt32LE(0, 14);
  header.writeUInt32LE(data.length, 18);
  header.writeUInt32LE(xml.length, 22);
  header.writeUInt16LE(name.length, 26);
  header.writeUInt16LE(0, 28);
  return Buffer.concat([header, name, data]);
}
