// ═══════════════════════════════════════════════════════════════════
// V2-BUILD — فيديوهات الشرح (تكامل video-forge v8.1) — طبقة سيلينا فقط.
// خدمة video-forge نفسها لا تُعدَّل أبدًا، ولا تُستدعى من المتصفح أبدًا.
// تصحيح مهم موثّق: video-forge لا يستخدم Remotion إطلاقًا (صفر إشارة
// في كوده) — ممرّره الحقيقي: HTML → لقطة Chromium بـPlaywright →
// ffmpeg. هذا التكامل يحافظ على الممرّر كما هو ولا يهاجر منه.
// أمان: لا يُكشف للعميل أبدًا: رابط forge، ولا معرّف forge، ولا أي مسار
// مطلق من forge، ولا src_text. كل الردود معقّمة (sanitizeForgeStatus).
// حالة الشغلانات: JSON sidecar لكل شغلانة تحت شجرة المستخدم نفسه
// generated/video-jobs/ — بلا أي Migration (قاعدة البيانات بلا جدول جديد).
// عند done: تُنسخ المخرجات فقط إلى generated/ كـ FileAsset + LibraryItem
// وتُعرض النسخ المملوكة فقط — لا يُعرض دليل forge أبدًا كمصدر.
// ═══════════════════════════════════════════════════════════════════
import * as fs from "fs";
import * as path from "path";
import { execFile } from "child_process";
import { promisify } from "util";
import { db } from "@/lib/db";
import {
  ensureUserTree,
  safeUserId,
  saveUserFileWithStatus,
  getFileForUser,
  readFileBytes,
  readFileForAI,
  userFilesRoot,
} from "./user-files";

const run = promisify(execFile);

export const VIDEO_FORGE_BASE =
  process.env.VIDEO_FORGE_BASE_URL || process.env.VIDEO_FORGE_URL || "http://127.0.0.1:3104";

export const VIDEO_VOICES = [
  "nadine", "tabitha", "bram", "gareth", "noelle",
  "meredith", "sabrina", "lucian", "weston", "vincent",
] as const;

export const VIDEO_MAX_PDF_PAGES = 30;
export const VIDEO_MAX_TEXT_CHARS = 40 * 700; // 40 chunk × 700 حرف كما في forge

// P0-GATE 2C (review-decided, Phase 3): a non-terminal job with no Forge
// progress change for longer than this is a silent stall, not a slow job.
// Env-overridable for tests; never below 5 minutes so a misconfigured
// bound cannot nuke live jobs. Default 90 = ~15x the slowest legit job
// observed (PDF, ~6 min). Applied: the 90-minute bound is accepted
// because stall→error is recoverable via the existing resume affordance
// (resume re-attaches to a still-running Forge job, or flips a finished
// job to done on the next poll), and the last stage/step is preserved
// in the error message for diagnosis.
export const VIDEO_JOB_STALL_MS =
  Math.max(5, Number(process.env.VIDEO_JOB_STALL_MINUTES || 90)) * 60 * 1000;

export type VideoJobState = "queued" | "running" | "done" | "error" | "cancelled";

export interface VideoJobArtifacts {
  video?: string;
  poster?: string;
  srt?: string;
  mp3?: string;
  companion?: string;
}

export interface VideoJob {
  id: string;
  userId: string;
  sourceFileId: string | null;
  sourceName: string;
  title: string | null;
  voice: string;
  quizSize: number | null;
  forgeJobId: string;
  state: VideoJobState;
  stage: string | null;
  step: string | null;
  progress: number;
  durationSec: number | null;
  sizeBytes: number | null;
  error: string | null;
  detail: string | null;
  errorKind: "quota" | "service" | "input" | null;
  artifacts: VideoJobArtifacts;
  truncated: boolean;
  truncatedNote: string | null;
  stale: boolean;
  // P0-GATE 2C: last time Forge reported a changed stage/step/
  // progress/state for this job. Absent on pre-patch sidecars (fallback:
  // createdAt). Never advanced by a stale/unreachable poll.
  lastActivityAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

function jobsDir(uid: string): string {
  return path.join(userFilesRoot(uid), "generated", "video-jobs");
}

async function ensureJobsDir(uid: string): Promise<string> {
  await ensureUserTree(uid);
  const dir = jobsDir(uid);
  await fs.promises.mkdir(dir, { recursive: true });
  return dir;
}

function jobPath(uid: string, id: string): string {
  const safe = String(id).replace(/[^A-Za-z0-9_-]/g, "");
  return path.join(jobsDir(uid), `${safe}.json`);
}

export async function writeVideoJob(job: VideoJob): Promise<void> {
  const dir = await ensureJobsDir(job.userId);
  const tmp = path.join(dir, `.${job.id}.tmp`);
  await fs.promises.writeFile(tmp, JSON.stringify(job, null, 2), "utf8");
  await fs.promises.rename(tmp, jobPath(job.userId, job.id));
}

export async function readVideoJob(uid: string, id: string): Promise<VideoJob | null> {
  try {
    const raw = await fs.promises.readFile(jobPath(uid, id), "utf8");
    const job = JSON.parse(raw) as VideoJob;
    if (job.userId !== uid || job.id !== id) return null;
    return job;
  } catch {
    return null;
  }
}

export async function listVideoJobs(uid: string): Promise<VideoJob[]> {
  try {
    const dir = await ensureJobsDir(uid);
    const files = (await fs.promises.readdir(dir)).filter((f) => f.endsWith(".json")).sort().reverse();
    const out: VideoJob[] = [];
    for (const f of files) {
      try {
        const job = JSON.parse(await fs.promises.readFile(path.join(dir, f), "utf8")) as VideoJob;
        if (job.userId === uid) out.push(job);
      } catch {
        // sidecar تالف واحد لا يكسر القائمة كلها
      }
    }
    out.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    return out;
  } catch {
    return [];
  }
}

export async function deleteVideoJob(uid: string, id: string): Promise<boolean> {
  const job = await readVideoJob(uid, id);
  if (!job) return false;
  // حذف النسخ المملوكة (FileAsset) — بلا لمس لدليل forge إطلاقًا
  for (const fileId of Object.values(job.artifacts)) {
    if (!fileId) continue;
    try {
      const row = await getFileForUser(uid, fileId);
      if (row) {
        await db.fileAsset.delete({ where: { id: fileId } }).catch(() => undefined);
        await db.libraryItem.deleteMany({ where: { userId: uid, fileId } }).catch(() => undefined);
        await fs.promises.rm(row.path, { force: true }).catch(() => undefined);
      }
    } catch {
      // أفضل جهد — السجل نفسه سيُحذف أدناه
    }
  }
  await fs.promises.rm(jobPath(uid, id), { force: true }).catch(() => undefined);
  return true;
}

/** الرد العام للعميل — بلا forgeJobId ولا مسارات ولا نصوص محاضرة. */
export function publicVideoJob(job: VideoJob): Record<string, unknown> {
  const { forgeJobId: _forge, userId: _uid, lastActivityAt: _act, ...rest } = job as VideoJob & { forgeJobId: string; userId: string };
  void _forge;
  void _uid;
  void _act;
  const artifacts = (Object.keys(job.artifacts) as (keyof VideoJobArtifacts)[])
    .filter((k) => job.artifacts[k])
    .map((k) => ({ kind: k, downloadUrl: `/selena/api/video-lectures/${job.id}/artifact/${k}` }));
  return { ...rest, artifacts };
}

export function classifyForgeError(text: string): VideoJob["errorKind"] {
  const m = (text || "").toLowerCase();
  if (m.includes("429") || m.includes("quota") || m.includes("rate limit") || m.includes("heygen") || m.includes("النطق"))
    return "quota";
  return "service";
}

export function forgeErrorMessageAr(kind: VideoJob["errorKind"], detail: string): string {
  if (kind === "quota")
    return "فشل النطق: حصة HeyGen المجانية اليومية انتهت أو مضغوطة — الفيديو لم يُنتَج، ولم يُحذَف طلبك. أعد المحاولة بعد تجديد الحصة (زر الاستئناف).";
  return detail ? `خطأ من محرك الفيديو: ${detail.slice(0, 400)}` : "خطأ من محرك الفيديو أثناء التنفيذ.";
}

interface ForgeStatusRaw {
  state?: unknown;
  stage?: unknown;
  step?: unknown;
  progress?: unknown;
  detail?: unknown;
  error?: unknown;
  title_ar?: unknown;
  duration_sec?: unknown;
  size_bytes?: unknown;
  n_pages?: unknown;
  n_scenes?: unknown;
  n_quizzes?: unknown;
  outputs?: Record<string, unknown> | null;
  video_path?: unknown;
  poster_path?: unknown;
}

/** تعقيم رد forge — نأخذ الحقول الآمنة فقط، ونرمي المسارات وsrc_text. */
export function sanitizeForgeStatus(raw: ForgeStatusRaw): {
  state: string;
  stage: string | null;
  step: string | null;
  progress: number;
  detail: string | null;
  error: string | null;
  titleAr: string | null;
  durationSec: number | null;
  sizeBytes: number | null;
  nPages: number | null;
  nScenes: number | null;
  nQuizzes: number | null;
  outputs: { video: string | null; poster: string | null; srt: string | null; mp3: string | null; companion: string | null };
} {
  const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.slice(0, 400) : null);
  const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const out = raw.outputs ?? {};
  const pickPath = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
  return {
    state: typeof raw.state === "string" ? raw.state : "queued",
    stage: str(raw.stage),
    step: str(raw.step),
    progress: num(raw.progress) ?? 0,
    detail: str(raw.detail),
    error: str(raw.error),
    titleAr: str(raw.title_ar),
    durationSec: num(raw.duration_sec),
    sizeBytes: num(raw.size_bytes),
    nPages: num(raw.n_pages),
    nScenes: num(raw.n_scenes),
    nQuizzes: num(raw.n_quizzes),
    outputs: {
      video: pickPath(out.video ?? raw.video_path),
      poster: pickPath(out.poster ?? raw.poster_path),
      srt: pickPath(out.srt),
      mp3: pickPath(out.mp3),
      companion: pickPath(out.companion),
    },
  };
}

async function forgeFetch(p: string, init?: RequestInit, timeoutMs = 30000): Promise<Response> {
  return fetch(`${VIDEO_FORGE_BASE}${p}`, { ...init, signal: AbortSignal.timeout(timeoutMs) });
}

export async function forgeSubmit(body: Record<string, unknown>): Promise<{ jobId: string } | { error: string; status: number }> {
  let res: Response;
  try {
    res = await forgeFetch("/explain", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }, 30000);
  } catch (err) {
    return { error: `خدمة الفيديو غير متاحة الآن (${(err as Error).message?.slice(0, 120) ?? "اتصال"})`, status: 502 };
  }
  const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const msg = typeof j.error === "string" ? j.error : `خدمة الفيديو رفضت الطلب (حالة ${res.status})`;
    return { error: msg.slice(0, 400), status: res.status };
  }
  if (typeof j.job_id !== "string") return { error: "خدمة الفيديو رجّعت ردًا غير مفهوم", status: 502 };
  return { jobId: j.job_id };
}

export async function forgeStatus(forgeJobId: string): Promise<{ ok: true; status: ReturnType<typeof sanitizeForgeStatus> } | { ok: false; status: number; error: string }> {
  let res: Response;
  try {
    res = await forgeFetch(`/status/${encodeURIComponent(forgeJobId)}`, undefined, 15000);
  } catch (err) {
    return { ok: false, status: 502, error: `خدمة الفيديو غير متاحة الآن (${(err as Error).message?.slice(0, 120) ?? "اتصال"})` };
  }
  if (res.status === 404) return { ok: false, status: 404, error: "تعذّر الوصول لشغلانة الفيديو بعد إعادة تشغيل الخدمة" };
  if (!res.ok) return { ok: false, status: res.status, error: `خدمة الفيديو رجّعت حالة ${res.status}` };
  const raw = (await res.json().catch(() => ({}))) as ForgeStatusRaw;
  return { ok: true, status: sanitizeForgeStatus(raw) };
}

export async function forgeResume(forgeJobId: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await forgeFetch("/explain", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ resume: forgeJobId }),
    }, 30000);
    if (!res.ok) {
      const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      return { ok: false, error: typeof j.error === "string" ? j.error.slice(0, 400) : `الاستئناف فشل (حالة ${res.status})` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: `خدمة الفيديو غير متاحة الآن (${(err as Error).message?.slice(0, 120) ?? "اتصال"})` };
  }
}

const TERMINAL_VIDEO_STATES = new Set<VideoJobState>(["done", "error", "cancelled"]);

/**
 * P0-GATE 2C: poll Forge for one non-terminal job and persist the result.
 * This is the exact sync previously embedded in the detail route, extracted
 * so the list route can use it too. Returns the stored job unchanged when
 * there is nothing to sync (terminal state, or no Forge job id yet).
 * `stale` is true only when Forge was unreachable and the last-known state
 * is being returned; callers must not treat an unchanged job as progress.
 * P0-GATE 2C patch 3 (applied, Phase 3): a non-terminal job with no Forge
 * progress change for longer than VIDEO_JOB_STALL_MS is marked `error`
 * with the last stage/step preserved in the message and its Forge job id
 * kept in the sidecar for diagnosis, with resume as recovery. This does
 * NOT auto-delete, auto-resume, or rewrite history: it only converts
 * silence into a visible, diagnosable, resumable error.
 */
export async function refreshVideoJob(job: VideoJob): Promise<{ job: VideoJob; stale: boolean }> {
  if (TERMINAL_VIDEO_STATES.has(job.state)) return { job, stale: false };
  // A non-terminal job that never reached Forge must not sit `queued`
  // forever either. Bound applies to its age.
  if (!job.forgeJobId) {
    const ageMs = Date.now() - Date.parse(job.createdAt);
    if (Number.isFinite(ageMs) && ageMs > VIDEO_JOB_STALL_MS) {
      job.state = "error";
      job.error = "تعذّرت متابعة شغلانة الفيديو: بقيت في الانتظار بلا تقدّم (لم تصل لخدمة الفيديو أصلًا) — أعد إرسالها كشغلانة جديدة.";
      job.errorKind = "service";
      job.updatedAt = new Date().toISOString();
      await writeVideoJob(job);
    }
    return { job, stale: false };
  }
  let res = await forgeStatus(job.forgeJobId);
  if (!res.ok && res.status === 404) {
    // إعادة تشغيل forge تنسي الشغلانات الحية — الاستئناف هو الجسر الوحيد
    const resumed = await forgeResume(job.forgeJobId);
    if (resumed.ok) res = await forgeStatus(job.forgeJobId);
    if (!res.ok && res.status === 404) {
      job.state = "error";
      job.error = "تعذّر الوصول لشغلانة الفيديو بعد إعادة تشغيل الخدمة — جرّب الاستئناف";
      job.errorKind = "service";
      job.updatedAt = new Date().toISOString();
      await writeVideoJob(job);
      return { job, stale: false };
    }
  }
  if (!res.ok) {
    job.stale = true;
    // An unreachable Forge does not advance lastActivityAt, but a
    // prolonged outage must still converge to an explicit error instead
    // of a permanent `stale` display: if the job has already been idle
    // past the bound, this read converts it. The message says Forge was
    // unreachable (it does not pretend the job itself failed), and
    // resume stays available for recovery.
    const base = job.lastActivityAt ?? job.createdAt;
    const idleMs = Date.now() - Date.parse(base);
    if (Number.isFinite(idleMs) && idleMs > VIDEO_JOB_STALL_MS) {
      const lastStage = job.stage ?? "غير معروفة";
      const lastStep = job.step ?? "غير معروف";
      job.state = "error";
      job.error = `تعذّرت متابعة شغلانة الفيديو: خدمة الفيديو غير متاحة ولا تقدّم منذ فترة طويلة (آخر مرحلة: ${lastStage} / ${lastStep}) — حالتك محفوظة، وجرّب الاستئناف عندما تعود الخدمة.`;
      job.errorKind = "service";
    }
    await writeVideoJob(job);
    // If this read converted the job to a stall error, report the error,
    // not a stale display (the next read short-circuits on terminal state).
    return { job, stale: job.state !== "error" };
  }
  const st = res.status;
  job.stale = false;
  const prevSig = [job.stage, job.step, job.progress, job.state].join("|");
  job.stage = st.stage;
  job.step = st.step;
  job.progress = Math.max(0, Math.min(100, st.progress));
  job.durationSec = st.durationSec;
  job.sizeBytes = st.sizeBytes;
  job.detail = st.detail;
  if (st.state === "done") {
    job.state = "done";
    job.progress = 100;
    job.artifacts = await copyForgeArtifacts(job, st.outputs);
  } else if (st.state === "error") {
    job.state = "error";
    const rawErr = st.error || st.detail || "خطأ من محرك الفيديو";
    job.errorKind = classifyForgeError(rawErr);
    job.error = forgeErrorMessageAr(job.errorKind, rawErr);
  } else {
    job.state = st.state === "running" ? "running" : "queued";
  }
  const nextSig = [job.stage, job.step, job.progress, job.state].join("|");
  const nowIso = new Date().toISOString();
  if (nextSig !== prevSig) {
    // Real Forge movement: the job is alive; reset the stall clock.
    job.lastActivityAt = nowIso;
  } else {
    if (!job.lastActivityAt) job.lastActivityAt = job.createdAt;
    const idleMs = Date.now() - Date.parse(job.lastActivityAt);
    if (Number.isFinite(idleMs) && idleMs > VIDEO_JOB_STALL_MS) {
      // Silent stall — surface it, do not hide it: keep the last
      // stage/step in the message and keep forgeJobId in the sidecar
      // so resume/diagnosis still work.
      const lastStage = job.stage ?? "غير معروفة";
      const lastStep = job.step ?? "غير معروف";
      job.state = "error";
      job.error = `تعذّرت متابعة شغلانة الفيديو: لا تقدّم من خدمة الفيديو منذ فترة طويلة (آخر مرحلة: ${lastStage} / ${lastStep}) — حالتك محفوظة، وجرّب الاستئناف أو أعد الإرسال.`;
      job.errorKind = "service";
    }
  }
  job.updatedAt = new Date().toISOString();
  await writeVideoJob(job);
  return { job, stale: false };
}

/** عد صفحات PDF من بايتات الملف (pdfinfo ثم pdftotext كبديل). */
export async function countPdfPages(buf: Buffer): Promise<number | null> {
  const tmp = `/tmp/vl-pdf-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.pdf`;
  try {
    await fs.promises.writeFile(tmp, buf);
    try {
      const { stdout } = await run("pdfinfo", [tmp], { timeout: 15000, maxBuffer: 1024 * 1024 });
      const m = /Pages:\s*(\d+)/.exec(stdout);
      if (m) return parseInt(m[1], 10);
    } catch {
      // بديل: pdftotext — عدد فواصل الصفحات + ١
    }
    try {
      const { stdout } = await run("pdftotext", ["-layout", tmp, "-"], { timeout: 20000, maxBuffer: 8 * 1024 * 1024 });
      const pages = (stdout.match(/\f/g) || []).length + (stdout.trim() ? 1 : 0);
      return pages || null;
    } catch {
      return null;
    }
  } finally {
    await fs.promises.rm(tmp, { force: true }).catch(() => undefined);
  }
}

/** استخراج نص PPTX (شرائح XML) — عبر python3 zipfile إن توفر، وإلا رفض صريح. */
export async function extractPptxText(buf: Buffer): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  const tmp = `/tmp/vl-pptx-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.pptx`;
  try {
    await fs.promises.writeFile(tmp, buf);
    const script = [
      "import zipfile, re, sys",
      "z = zipfile.ZipFile(sys.argv[1])",
      "names = sorted([n for n in z.namelist() if n.startswith('ppt/slides/slide') and n.endswith('.xml')])",
      "out = []",
      "for n in names:",
      "    xml = z.read(n).decode('utf-8', 'ignore')",
      "    texts = re.findall(r'<a:t>(.*?)</a:t>', xml, re.S)",
      "    out.append(' '.join(t.strip() for t in texts if t.strip()))",
      "print('\\n'.join(out))",
    ].join("\n");
    const { stdout } = await run("python3", ["-c", script, tmp], { timeout: 20000, maxBuffer: 8 * 1024 * 1024 });
    const text = String(stdout || "").trim();
    if (!text) return { ok: false, error: "لم يُستخرج نص من العرض التقديمي (شرائح بلا نص؟)" };
    return { ok: true, text };
  } catch {
    return { ok: false, error: "تعذر استخراج نص PPTX على هذا السيرفر (لا يوجد مستخرج متاح)" };
  } finally {
    await fs.promises.rm(tmp, { force: true }).catch(() => undefined);
  }
}

/** تجهيز مدخل forge من ملف مملوك: PDF بالمسار، أو نص مستخرج لغيره. */
export async function prepareForgeInput(
  uid: string,
  fileId: string
): Promise<
  | { kind: "path"; path: string; sourceName: string; note: string | null; pages: number }
  | { kind: "text"; text: string; sourceName: string; note: string | null; truncated: boolean }
  | { kind: "error"; error: string }
> {
  const row = await getFileForUser(uid, fileId);
  if (!row) return { kind: "error", error: "الملف غير موجود أو مش بتاعك" };
  const name = row.name;
  const lower = name.toLowerCase();
  const isPdf = row.mime === "application/pdf" || lower.endsWith(".pdf");
  if (isPdf) {
    // مسار forge المسموح: يجب أن يبدأ ببادئة من قائمة forge — ملفات
    // المستخدم تحت FILES_ROOT، والتحقق دفاعيًا هنا قبل أي إرسال.
    const allowed = ["/home/z/", "/srv/selena-data/", "/home/selena/", "/tmp/", "/opt/"];
    const abs = path.resolve(row.path);
    if (!allowed.some((pre) => abs.startsWith(pre))) {
      return { kind: "error", error: "مسار الملف خارج نطاق خدمة الفيديو المسموح — بلّغ الإدارة" };
    }
    const bytes = await readFileBytes(uid, fileId);
    if (!bytes) return { kind: "error", error: "تعذر قراءة بايتات الملف" };
    const pages = await countPdfPages(bytes.buf);
    if (pages === null) return { kind: "error", error: "تعذر عدّ صفحات PDF — جرّب ملفًا آخر أو نصًا ملصوقًا" };
    if (pages > VIDEO_MAX_PDF_PAGES) {
      return { kind: "error", error: `المحاضرة طويلة (${pages} صفحة) — الحد في النسخة دي ${VIDEO_MAX_PDF_PAGES} صفحة. اختار أهم ${VIDEO_MAX_PDF_PAGES} صفحة أو قسّمها.` };
    }
    return { kind: "path", path: abs, sourceName: name, note: null, pages };
  }
  if (lower.endsWith(".pptx")) {
    const bytes = await readFileBytes(uid, fileId);
    if (!bytes) return { kind: "error", error: "تعذر قراءة بايتات الملف" };
    const r = await extractPptxText(bytes.buf);
    if (!r.ok) return { kind: "error", error: r.error };
    const truncated = r.text.length > VIDEO_MAX_TEXT_CHARS;
    return {
      kind: "text",
      text: truncated ? r.text.slice(0, VIDEO_MAX_TEXT_CHARS) : r.text,
      sourceName: name,
      note: "تم استخراج النص من العرض التقديمي — الفيديو مبني على النص المستخرج.",
      truncated,
    };
  }
  // DOCX / نصوص: المستخرج الموجود في سيلينا
  const res = await readFileForAI(uid, { fileId });
  if (!res.ok || !res.content?.trim()) {
    return { kind: "error", error: "تعذر استخراج نص من الملف — جرّب PDF أو نصًا ملصوقًا" };
  }
  const text = res.content;
  const truncated = text.length > VIDEO_MAX_TEXT_CHARS;
  const note = lower.endsWith(".docx") || res.contentKind === "docx"
    ? "تم استخراج النص من مستند وورد — الفيديو مبني على النص المستخرج."
    : null;
  return { kind: "text", text: truncated ? text.slice(0, VIDEO_MAX_TEXT_CHARS) : text, sourceName: name, note, truncated };
}

/** نسخ مخرجات forge المكتملة إلى شجرة المستخدم + FileAsset/LibraryItem. */
export async function copyForgeArtifacts(
  job: VideoJob,
  outputs: { video: string | null; poster: string | null; srt: string | null; mp3: string | null; companion: string | null }
): Promise<VideoJobArtifacts> {
  const artifacts: VideoJobArtifacts = { ...job.artifacts };
  const base = (job.title || job.sourceName || "lecture").replace(/[^\w\u0600-\u06FF .-]+/g, "_").slice(0, 80);
  const kinds: { key: keyof VideoJobArtifacts; path: string | null; name: string; mime: string; libType: string }[] = [
    { key: "video", path: outputs.video, name: `${base}-video.mp4`, mime: "video/mp4", libType: "video" },
    { key: "poster", path: outputs.poster, name: `${base}-poster.jpg`, mime: "image/jpeg", libType: "image" },
    { key: "srt", path: outputs.srt, name: `${base}-subtitles.srt`, mime: "text/plain", libType: "file" },
    { key: "mp3", path: outputs.mp3, name: `${base}-audio.mp3`, mime: "audio/mpeg", libType: "audio" },
    { key: "companion", path: outputs.companion, name: `${base}-companion.pdf`, mime: "application/pdf", libType: "file" },
  ];
  for (const k of kinds) {
    if (!k.path || artifacts[k.key]) continue;
    try {
      const buf = await fs.promises.readFile(k.path);
      if (!buf.length) continue;
      const saved = await saveUserFileWithStatus({
        userId: job.userId,
        category: "generated",
        origin: "generated",
        name: k.name,
        mime: k.mime,
        dataBase64: buf.toString("base64"),
        meta: { via: "video-lectures", videoJobId: job.id },
      });
      if (!saved.ok) continue;
      artifacts[k.key] = saved.file.id;
      await db.libraryItem.create({
        data: {
          userId: job.userId,
          origin: "generated",
          type: k.libType,
          name: k.name,
          mime: k.mime,
          size: buf.length,
          fileId: saved.file.id,
          meta: JSON.stringify({ via: "video-lectures", videoJobId: job.id }),
        },
      }).catch(() => undefined);
    } catch {
      // مخرج واحد فشل نسخه لا يلغي باقي المخرجات — يُعاد نسخه في الاستطلاع التالي
    }
  }
  return artifacts;
}
