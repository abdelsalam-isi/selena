// ═══════════════════════════════════════════════════════════════════
// B5-PATCH (١) — تحليل الفيديو متعدد الوسائط: Vision + Audio معًا
//
// الفيديو ملف بصري وصوتي في نفس الوقت — مش «ملف ثنائي». المسار ده:
//   Vision : استخراج لقطات تمثيلية بـffmpeg (بطوابع زمنية) → وصف كل
//            لقطة عبر visionText (Gemini إنتاج / ZAI معاينة).
//   Audio  : استخراج المسار الصوتي → تقسيم لمقاطع بطوابع زمنية →
//            تفريغ كل مقطع عبر transcribe (سلسلة Google STT الحالية).
//   Combined : القناتين معًا في سياق واحد — الـAI بيربط اللي بيتشاف
//            باللي بيتقول بطوابع زمنية مشتركة.
//
// الصمود (قناة واحدة تفشل مش بيفشل التحليل كله):
//   - مفيش صوت → بصري بس · مفيش كلام واضح → بصري + ملاحظة ·
//   - ffmpeg ناقص → ملاحظة صادقة (نفس سلوك الملف الثنائي القديم).
//
// كل النداءات بتستخدم قدرات المشروع القائمة (visionText + transcribe
// من tts.ts) — مفيش معمارية مكررة.
// ═══════════════════════════════════════════════════════════════════
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

export interface VideoFrameDesc {
  tSec: number;
  desc: string;
}

export interface VideoAnalysisResult {
  ok: boolean; // قناة واحدة على الألا اشتغلت
  durationSec: number | null;
  hasAudio: boolean;
  frames: VideoFrameDesc[];
  transcript: string | null; // بطوابع زمنية تقريبية لكل مقطع
  notes: string[]; // ملاحظات صادقة عن القنوات الناقصة
}

const MAX_FRAMES = 5; // لقطات تمثيلية كفاية للوصف الزمني
const FRAME_MAX_WIDTH = 640; // تصغير كافٍ لوصف دقيق بدون تكلفة tokens
const AUDIO_CHUNK_SEC = 45; // تقسيم التفريغ → طابع زمني تقريبي لكل مقطع
const FFMPEG_TIMEOUT_MS = 120_000;
const VIDEO_MAX_BYTES = 48 * 1024 * 1024; // سقف معقول لمعالجة السيرفر

const VIDEO_EXT = /\.(mp4|mov|avi|mkv|webm|3gp|m4v|flv|wmv|mpg|mpeg|ts)$/i;

export function looksLikeVideoMime(mime: string, name = ""): boolean {
  return String(mime || "").startsWith("video/") || VIDEO_EXT.test(name || "");
}

/** امتداد آمن للاستخراج على القرص (من الـmime أو الاسم) */
function videoExt(mime: string, name: string): string {
  const fromName = path.extname(name || "").toLowerCase();
  if (/^\.(mp4|mov|avi|mkv|webm|3gp|m4v|flv|wmv|mpg|mpeg|ts)$/.test(fromName)) {
    return fromName;
  }
  const m = /video\/([a-z0-9]+)/i.exec(mime || "");
  const sub = m?.[1]?.toLowerCase();
  if (sub === "mp4" || sub === "m4v") return ".mp4";
  if (sub === "quicktime") return ".mov";
  if (sub === "webm") return ".webm";
  if (sub === "x-matroska" || sub === "matroska") return ".mkv";
  if (sub === "3gpp") return ".3gp";
  if (sub === "mpeg") return ".mpg";
  return ".mp4"; // الحاوية الافتراضية الأوسع توافقًا مع ffmpeg
}

function runCmd(
  cmd: string,
  args: string[],
  timeoutMs = FFMPEG_TIMEOUT_MS
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    try {
      const p = spawn(cmd, args, { timeout: timeoutMs });
      let stdout = "";
      let stderr = "";
      p.stdout?.on("data", (d: Buffer) => {
        stdout += d.toString();
      });
      p.stderr?.on("data", (d: Buffer) => {
        stderr += d.toString();
      });
      p.on("error", (e) => resolve({ code: -1, stdout, stderr: String(e?.message ?? e) }));
      p.on("close", (code) => resolve({ code: code ?? -1, stdout, stderr }));
    } catch (e) {
      resolve({ code: -1, stdout: "", stderr: String(e) });
    }
  });
}

/** mm:ss من الثواني */
export function formatTs(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

async function probeVideo(
  file: string
): Promise<{ durationSec: number | null; hasAudio: boolean }> {
  const r = await runCmd("ffprobe", [
    "-v", "quiet",
    "-print_format", "json",
    "-show_format",
    "-show_streams",
    file,
  ], 30_000);
  if (r.code !== 0) return { durationSec: null, hasAudio: false };
  try {
    const j = JSON.parse(r.stdout) as {
      format?: { duration?: string };
      streams?: { codec_type?: string }[];
    };
    const dur = Number.parseFloat(j.format?.duration ?? "");
    return {
      durationSec: Number.isFinite(dur) && dur > 0 ? dur : null,
      hasAudio: (j.streams ?? []).some((s) => s.codec_type === "audio"),
    };
  } catch {
    return { durationSec: null, hasAudio: false };
  }
}

/** لقطات موزّعة على مدة الفيديو (أول لقطة بعد ~7% مش الصفر تمامًا) */
function frameTimestamps(durationSec: number | null, total: number): number[] {
  if (!durationSec) return [0];
  const n = Math.min(total, Math.max(1, Math.ceil(durationSec / 15)));
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = durationSec * ((i + 0.5) / n);
    out.push(Math.max(0, Math.min(durationSec - 0.1, t)));
  }
  return out;
}

async function extractFrame(
  file: string,
  tSec: number,
  outJpg: string
): Promise<boolean> {
  const r = await runCmd("ffmpeg", [
    "-hide_banner", "-loglevel", "error",
    "-ss", String(Math.max(0, tSec)),
    "-i", file,
    "-frames:v", "1",
    "-vf", `scale='min(${FRAME_MAX_WIDTH},iw)':-2`,
    "-q:v", "5",
    "-y", outJpg,
  ]);
  return r.code === 0;
}

/** استخراج مسار صوتي واحد مدمج (mono 16k mp3 — صغير وبيوصل لكل مزودي STT) */
async function extractAudio(file: string, outMp3: string): Promise<boolean> {
  const r = await runCmd("ffmpeg", [
    "-hide_banner", "-loglevel", "error",
    "-i", file,
    "-vn",
    "-ac", "1",
    "-ar", "16000",
    "-b:a", "48k",
    "-y", outMp3,
  ]);
  return r.code === 0;
}

/** مقطع صوتي واحد بحدود زمنية (للتقسيم بطوابع تقريبية) */
async function cutAudioChunk(
  mp3: string,
  startSec: number,
  durSec: number,
  outMp3: string
): Promise<boolean> {
  const r = await runCmd("ffmpeg", [
    "-hide_banner", "-loglevel", "error",
    "-ss", String(Math.max(0, startSec)),
    "-t", String(durSec),
    "-i", mp3,
    "-c", "copy",
    "-y", outMp3,
  ]);
  return r.code === 0;
}

/**
 * التحليل الكامل — القناتين معًا، صمود جزئي، ملاحظات صادقة.
 * بيرجع نصسياق جاهز أو نتيجة ok:false لو ffmpeg/القناتين مش متاحين.
 */
export async function analyzeVideo(
  dataBase64: string,
  mime: string,
  name = ""
): Promise<VideoAnalysisResult> {
  const notes: string[] = [];
  const res: VideoAnalysisResult = {
    ok: false,
    durationSec: null,
    hasAudio: false,
    frames: [],
    transcript: null,
    notes,
  };
  const b64 = String(dataBase64 || "").replace(/^data:[^,]+,/, "").replace(/\s+/g, "");
  const buf = Buffer.from(b64, "base64");
  if (!buf.length || buf.length > VIDEO_MAX_BYTES) {
    notes.push(buf.length ? "الفيديو أكبر من حد المعالجة" : "الفيديو فاضي");
    return res;
  }

  // ffmpeg متاح؟ (المعاينة والإنتاج الاتنين فيه — لكن صادقين لو ناقص)
  const v = await runCmd("ffmpeg", ["-version"], 10_000);
  if (v.code !== 0) {
    notes.push("ffmpeg مش متاح على البيئة — التحليل متعذر");
    return res;
  }

  const dir = await mkdtemp(path.join(tmpdir(), "selena-video-"));
  try {
    const src = path.join(dir, `input${videoExt(mime, name)}`);
    await writeFile(src, buf);

    const probe = await probeVideo(src);
    res.durationSec = probe.durationSec;
    res.hasAudio = probe.hasAudio;
    if (!probe.hasAudio) notes.push("الفيديو من غير مسار صوتي — التحليل بصري");

    // ── القناة البصرية: لقطات تمثيلية → visionText ──
    // (نداء واحد + إعادة محاولة واحدة بتأخير — 429s العابرة من المزوّد
    // بتتحل ببساطة؛ الإخفاق الدائم بيتسجل ملاحظة صادقة ومابيوقفش القناة التانية)
    const stamps = frameTimestamps(probe.durationSec, MAX_FRAMES);
    const { visionText } = await import("./tts");
    const describeFrame = async (b64f: string, q: string): Promise<string | null> => {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const desc = await visionText(b64f, q);
          if (desc && desc.trim()) return desc.trim();
          return null;
        } catch (e) {
          if (attempt === 0) {
            await new Promise((r) => setTimeout(r, 4000)); // backoff قصير للـ429 العابرة
            continue;
          }
          throw e;
        }
      }
      return null;
    };
    for (let i = 0; i < stamps.length; i++) {
      const jpg = path.join(dir, `f${i}.jpg`);
      try {
        const got = await extractFrame(src, stamps[i], jpg);
        if (!got) {
          notes.push(`تعذر استخراج اللقطة عند ${formatTs(stamps[i])}`);
          continue;
        }
        const b64f = (await readFile(jpg)).toString("base64");
        const q =
          `وصف مشهد الفيديو عند اللحظة ${formatTs(stamps[i])} بالتفصيل: العناصر والأشخاص والأحداث وأي نص ظاهر على الشاشة.`;
        const desc = await describeFrame(b64f, q);
        if (desc) {
          res.frames.push({ tSec: stamps[i], desc: desc.slice(0, 1200) });
        }
      } catch (e) {
        notes.push(
          `فشل وصف اللقطة ${formatTs(stamps[i])} (${String((e as Error)?.message ?? "سبب مجهول").slice(0, 90)})`
        );
      }
    }

    // ── القناة الصوتية: استخراج → مقاطع → transcribe بطوابع تقريبية ──
    if (probe.hasAudio) {
      try {
        const mp3 = path.join(dir, "audio.mp3");
        const gotAudio = await extractAudio(src, mp3);
        if (!gotAudio) {
          notes.push("تعذر استخراج المسار الصوتي");
        } else {
          const { transcribe } = await import("./tts");
          const dur = probe.durationSec ?? 0;
          const chunkSec = AUDIO_CHUNK_SEC;
          const chunks = dur > 0 ? Math.max(1, Math.ceil(dur / chunkSec)) : 1;
          const parts: string[] = [];
          // AUDIT-D FIX: فشل المقطع كان يُبتلع بـcatch فارغ بلا
          // عدّاد ولا ملاحظة — فلو فشلت كل المقاطع كان التقرير
          // يكذب «مفيش كلام واضح» كأنها صمت، ولو فشل بعضها كان
          // التفريغ يبدو كاملًا وهو جزئي. الآن الفشل يُعدّ ويُصرَّح
          // به، مع بقاء صمود القناة (مقطع فاشل لا يسقط التحليل).
          let failedChunks = 0;
          for (let c = 0; c < chunks; c++) {
            const start = c * chunkSec;
            const len = Math.min(chunkSec, dur ? dur - start : chunkSec);
            let audioB64: string;
            if (chunks === 1) {
              audioB64 = (await readFile(mp3)).toString("base64");
            } else {
              const piece = path.join(dir, `a${c}.mp3`);
              const ok = await cutAudioChunk(mp3, start, len, piece);
              if (!ok) { failedChunks++; continue; }
              audioB64 = (await readFile(piece)).toString("base64");
            }
            try {
              const text = await transcribe(audioB64, "audio/mpeg");
              const clean = (text ?? "").trim();
              if (clean) {
                parts.push(chunks > 1 ? `[${formatTs(start)}] ${clean}` : clean);
              }
            } catch {
              failedChunks++;
            }
          }
          if (parts.length) {
            res.transcript = parts.join("\n").slice(0, 6000);
            if (failedChunks) notes.push(`تفريغ جزئي: تعذر تفريغ ${failedChunks} من ${chunks} مقطع صوتي`);
          } else if (failedChunks) {
            notes.push(`تفريغ الصوت فشل في ${failedChunks} من ${chunks} مقطع — ليس صمتًا ولا غياب كلام`);
          } else {
            notes.push("الصوت موجود بس مفيش كلام واضح اتفرّغ");
          }
        }
      } catch (e) {
        notes.push(`فشل تفريغ الصوت (${String((e as Error)?.message ?? "سبب مجهول").slice(0, 90)})`);
      }
    }

    res.ok = res.frames.length > 0 || Boolean(res.transcript);
    if (!res.ok && !notes.length) notes.push("تعذر تحليل الفيديو");
    return res;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** تنسيق سياق التحليل الموحّد — نفس الشكل في المحرك المحلي وجسر هيرمس */
export function formatVideoAnalysisBlock(name: string, r: VideoAnalysisResult): string {
  if (!r.ok) {
    const why = r.notes.filter(Boolean).slice(0, 2).join(" · ");
    return `ملف رقم — ${name} (فيديو): تعذر تحليل الفيديو${why ? ` (${why})` : ""} — الملف نفسه محفوظ في المكتبة لو المحتوى لازم يتراجع يدويًا.`;
  }
  const lines: string[] = [];
  lines.push(`فيديو: ${name}`);
  if (r.durationSec) lines.push(`⏱ المدة: ${formatTs(r.durationSec)}${r.hasAudio ? " · قنوات: بصري + صوتي" : " · قنوات: بصري فقط (بلا صوت)"}`);
  if (r.frames.length) {
    lines.push("── اللقطات البصرية (بطابعها الزمني) ──");
    for (const f of r.frames) lines.push(`[${formatTs(f.tSec)}] ${f.desc}`);
  }
  if (r.transcript) {
    lines.push("── الكلام المسموع (تفريغ بطابع تقريبي) ──");
    lines.push(r.transcript);
  }
  if (r.notes.length) {
    lines.push(`── ملاحظات ── ${r.notes.filter(Boolean).slice(0, 3).join(" · ")}`);
  }
  lines.push("(التحليل متعدد الوسائط: اربطي الأحداث البصرية بالكلام المسموع بنفس الطابع الزمني وقت الإجابة.)");
  return lines.join("\n");
}
